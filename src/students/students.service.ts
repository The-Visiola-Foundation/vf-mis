import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EntityManager, EntityTarget, QueryFailedError, Repository } from 'typeorm';

import { CreateStudentDto } from './dto/create-student.dto';
import { UpdateStudentDto } from './dto/update-student.dto';
import { Student } from './entities/student.entity';
import { StudentEvents } from './events/student.events';
import {
  extractAscgParticipation,
  extractCbcParticipation,
  extractScParticipation,
} from './student.utils';
import { AscgParticipation } from 'src/ascg-participation/entities/ascg-participation.entity';
import { CbcParticipation } from 'src/cbc-participation/entities/cbc-participation.entity';
import { ScParticipation } from 'src/sc-participation/entities/sc-participation.entity';
import { AscgProfile } from 'src/ascg-profile/entities/ascg-profile.entity';
import { CbcProfile } from 'src/cbc-profile/entities/cbc-profile.entity';
import { Program } from 'src/common/enum';
import { School } from 'src/schools/entities/school.entity';
import { Track } from 'src/tracks/entities/track.entity';

// ---------------------------------------------------------------------------
// Helpers / config
// ---------------------------------------------------------------------------

/** DTO plus the optional legacy fields the old code read via `as any`. */
type StudentInput = CreateStudentDto & {
  program?: string;
  year?: number | string;
};

interface ProgramConfig {
  /** Pulls the program-specific fields out of the big DTO. */
  extract: (dto: CreateStudentDto) => Record<string, any>;
  participation: EntityTarget<any>;
  profile?: EntityTarget<any>;
  /** Event emitted when an EXISTING student is added to this program. */
  event: string;
}

const ASCG_CONFIG: ProgramConfig = {
  extract: extractAscgParticipation,
  participation: AscgParticipation,
  profile: AscgProfile,
  event: StudentEvents.ASCG_STUDENT_CREATED,
};

/** Adding a new program = adding one entry here. */
const PROGRAM_CONFIG: Record<string, ProgramConfig> = {
  ascg: ASCG_CONFIG,
  outreach: ASCG_CONFIG,
  cbc: {
    extract: extractCbcParticipation,
    participation: CbcParticipation,
    profile: CbcProfile,
    event: StudentEvents.CBC_STUDENT_CREATED,
  },
  sc: {
    extract: extractScParticipation,
    participation: ScParticipation,
    event: StudentEvents.SC_STUDENT_CREATED,
  },
};

/** Postgres unique constraint violations. */
function isUniqueViolation(err: unknown): boolean {
  if (!(err instanceof QueryFailedError)) return false;
  const driverError = (err as any).driverError;
  return (
    driverError?.code === '23505' ||
    !!driverError?.message?.includes('duplicate key') ||
    !!driverError?.message?.includes('unique constraint')
  );
}

function calculateAge(dateOfBirth?: string | Date | null): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;

  const today = new Date();
  const hadBirthdayThisYear =
    today.getMonth() > dob.getMonth() ||
    (today.getMonth() === dob.getMonth() && today.getDate() >= dob.getDate());

  return today.getFullYear() - dob.getFullYear() - (hadBirthdayThisYear ? 0 : 1);
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class StudentsService {
  private readonly logger = new Logger(StudentsService.name);

  constructor(
    @InjectRepository(Student) private readonly studentRepository: Repository<Student>,
    private readonly eventEmitter: EventEmitter2,
  ) { }

  private toValidYear(value: unknown, fieldName: string): number {
    const parsed = Number(value);

    if (!Number.isFinite(parsed)) {
      throw new BadRequestException(`${fieldName} must be a valid year`);
    }

    return parsed;
  }

  // -------------------------------------------------------------------------
  // Create
  // -------------------------------------------------------------------------

  async create(createStudentDto: CreateStudentDto) {
    // Normalise on a copy so the DB row AND the emitted events see the same data,
    // without mutating the caller's object.
    const input = {
      ...createStudentDto,
      email: createStudentDto.email?.trim() || undefined,
    } as StudentInput;
    // Single source of truth for the program (old code mixed programId / program).
    const programId = input.programId ?? input.program;

    try {
      const student = await this.studentRepository.manager.transaction((manager) =>
        this.createStudentWithParticipations(manager, input, programId),
      );

      // Emit only after the transaction has committed.
      this.eventEmitter.emit(StudentEvents.STUDENT_CREATED, {
        ...input,
        studentId: student.id,
      });

      return student;
    } catch (error) {
      // Student already exists -> treat as "add existing student to a program".
      if (isUniqueViolation(error)) {
        const result = await this.addToExistingStudent(input, programId);
        if (result) return result;
      }

      this.logger.error(
        `Failed to create student ${input.firstName} ${input.lastName}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /** Happy path: ensure the generic participation exists before any specific participation. */
  private async createStudentWithParticipations(
    manager: EntityManager,
    input: StudentInput,
    programId?: string,
  ) {
    const yearJoined = this.toValidYear(input.yearJoined, 'yearJoined');

    const student = await manager.save(
      manager.create(Student, {
        ...input,
        email: input.email?.trim() || undefined, // '' -> undefined so it's stored as null
        yearJoined,
      } as any),
    );

    if (!programId) return student;

    const config = PROGRAM_CONFIG[programId];
    if (config) {
      await this.ensureSpecificParticipation(manager, config, student.id, input, yearJoined);
    }

    return student;
  }

  private async ensureSpecificParticipation(
    manager: EntityManager,
    config: ProgramConfig,
    studentId: string,
    input: StudentInput,
    yearJoined: number,
  ) {
    const normalizedProgramId = (input.programId ?? input.program ?? '').toString().toLowerCase();
    const programType = normalizedProgramId === 'outreach' ? Program.OUTREACH : Program.ASCG;
    const extracted: Record<string, any> = {
      ...config.extract(input),
      ...(config.participation === AscgParticipation ? { type: programType } : {}),
    };
    const year = this.toValidYear(extracted['year'] ?? yearJoined, 'year');

    const where: Record<string, any> = { studentId, year };
    if (config.participation === AscgParticipation) {
      where.type = programType;
    }
    for (const [key, value] of Object.entries(extracted)) {
      if (value == null) continue;
      if (['track', 'school', 'studentId', 'year', 'type'].includes(key)) continue;
      where[key] = value;
    }

    const existing = await manager.findOne(config.participation as any, { where });

    if (existing) {
      if (config.profile) {
        const existingProfile = await manager.findOne(config.profile as any, {
          where: { studentId },
        });

        if (!existingProfile) {
          await manager.save(
            manager.create(config.profile, { ...input, studentId } as any),
          );
        }
      }

      return existing;
    }

    const created = await manager.save(
      manager.create(config.participation, {
        ...extracted,
        studentId,
        year,
        ...(config.participation === AscgParticipation ? { type: programType } : {}),
      }),
    );

    if (config.profile) {
      const existingProfile = await manager.findOne(config.profile as any, {
        where: { studentId },
      });

      if (!existingProfile) {
        await manager.save(
          manager.create(config.profile, { ...input, studentId } as any),
        );
      }
    }

    return created;
  }

  /** Duplicate-student path. Returns null if the existing student can't be found. */
  private async addToExistingStudent(input: StudentInput, programId?: string) {
    const student = await this.studentRepository.findOne({
      where: {
        firstName: input.firstName,
        lastName: input.lastName,
        dateOfBirth: new Date(input.dateOfBirth),
      },
    });

    if (!student) return null;

    const yearJoined = this.toValidYear(input.yearJoined, 'yearJoined');

    await this.studentRepository.manager.transaction(async (manager) => {
      if (programId) {
        const config = PROGRAM_CONFIG[programId];
        if (config) {
          await this.ensureSpecificParticipation(manager, config, student.id, input, yearJoined);
        }
      }
    });

    this.eventEmitter.emit(StudentEvents.STUDENT_CREATED, {
      ...input,
      studentId: student.id,
    });

    const config = programId ? PROGRAM_CONFIG[programId] : undefined;
    if (config) {
      this.eventEmitter.emit(config.event, {
        ...config.extract(input),
        studentId: student.id,
        programId,
      });
    }

    return { msg: 'Participations Added' };
  }

  async createMany(createStudentDtos: CreateStudentDto[]) {
    const results: any[] = [];
    const skipped: CreateStudentDto[] = [];
    const failed: { index: number; dto: CreateStudentDto; error: string }[] = [];

    // Sequential on purpose: each student is its own transaction, and a bad row
    // must not abort the rest of the batch.
    for (const [index, dto] of createStudentDtos.entries()) {
      try {
        results.push(await this.create(dto));
      } catch (error) {
        if (isUniqueViolation(error)) {
          skipped.push(dto);
        } else {
          const message = error instanceof Error ? error.message : String(error);
          failed.push({ index, dto, error: message });
        }
      }
    }

    // create() returns { msg } for students that already existed, a Student otherwise.
    const existing = results.filter((r) => r && 'msg' in r).length;

    const summary = {
      total: createStudentDtos.length,
      created: results.length - existing,
      existing,
      skipped: skipped.length,
      failed: failed.length,
    };

    this.logger.log(`createMany finished: ${JSON.stringify(summary)}`);

    return { summary, results, skipped, failed };
  }

  // -------------------------------------------------------------------------
  // Read
  // -------------------------------------------------------------------------

  private toSearchResult(student: Student) {
    return {
      id: student.id,
      firstName: student.firstName,
      lastName: student.lastName,
      dateOfBirth: student.dateOfBirth,
      yearJoined: student.yearJoined,
      age: calculateAge(student.dateOfBirth),
      email: student.email,
      phone: student.phone,
      country: student.country,
      school: student.cbcProfile?.school || student.ascgProfile?.school?.school || null,
      parentalConsent: student.ascgProfile?.parentalConsent || null
    };
  }

  async findAll(
    name?: string,
    page = 1,
    limit = 20,
  ) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const skip = (safePage - 1) * safeLimit;

    const qb = this.studentRepository
      .createQueryBuilder('student')
      .leftJoinAndSelect('student.ascgProfile', 'ascgProfile')
      .leftJoinAndSelect('ascgProfile.school', 'school')
      .leftJoinAndSelect('student.cbcProfile', 'cbcProfile')
      .leftJoinAndSelect('student.ascgParticipation', 'ascgParticipation')
      .leftJoinAndSelect('student.cbcParticipation', 'cbcParticipation')
      .leftJoinAndSelect('student.scParticipation', 'scParticipation');

    const trimmedName = name?.trim();


    if (trimmedName) {
      const parts = trimmedName.toLowerCase().split(/\s+/).filter(Boolean);

      if (parts.length > 1) {
        // Match "first last" in either order.
        qb.andWhere(
          '((LOWER(student.firstName) LIKE :firstToken AND LOWER(student.lastName) LIKE :lastToken) OR ' +
          '(LOWER(student.firstName) LIKE :lastToken AND LOWER(student.lastName) LIKE :firstToken))',
          {
            firstToken: `%${parts[0]}%`,
            lastToken: `%${parts[parts.length - 1]}%`,
          },
        );
      } else {
        qb.andWhere(
          '(LOWER(student.firstName) LIKE :nameTerm OR LOWER(student.lastName) LIKE :nameTerm)',
          { nameTerm: `%${parts[0]}%` },
        );
      }
    }

    const [students, totalCount] = await qb
      .skip(skip)
      .take(safeLimit)
      .getManyAndCount();

    // const totalCount = await this.studentRepository.count()


    return {
      data: students.map((student) => this.toSearchResult(student)),
      totalCount,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(totalCount / safeLimit) || 1,
    };
  }

  async findOne(id: string) {
    const student = await this.studentRepository
      .createQueryBuilder('student')
      .leftJoinAndSelect('student.ascgProfile', 'ascgProfile')
      .leftJoinAndSelect('student.cbcProfile', 'cbcProfile')
      .leftJoinAndSelect('student.ascgParticipation', 'ascgParticipation')
      .leftJoinAndMapOne(
        'ascgParticipation.school',
        School,
        'school',
        'school.id = ascgParticipation.schoolId',
      )
      .leftJoinAndSelect('student.cbcParticipation', 'cbcParticipation')
      .leftJoinAndMapOne(
        'cbcParticipation.track',
        Track,
        'track',
        '"track"."id" = CAST("cbcParticipation"."trackId" AS INTEGER)',
      )
      .leftJoinAndSelect('student.scParticipation', 'scParticipation')
      .where('student.id = :id', { id })
      .getOneOrFail();

    student.ascgParticipation = student.ascgParticipation?.map((p) => {
      const { school, ...rest } = p as typeof p & { school: School };

      return {
        ...rest,
        schoolName: school?.school ?? null,
      };
    }) as typeof student.ascgParticipation;

    student.cbcParticipation = student.cbcParticipation?.map((p) => {
      const { track, ...rest } = p as typeof p & { track: Track };

      return {
        ...rest,
        track: track?.track ?? null,
      };
    }) as typeof student.cbcParticipation;

    return student;
  }

  // -------------------------------------------------------------------------
  // Update / delete
  // -------------------------------------------------------------------------

  async update(id: string, updateStudentDto: UpdateStudentDto) {
    await this.studentRepository.update(id, updateStudentDto);
    return await this.findOne(id);
  }

  async remove(id: string) {
    await this.studentRepository.delete(id);
    return { success: true };
  }

  async deleteAll() {
    await this.studentRepository.deleteAll();
    return { success: true };
  }
}