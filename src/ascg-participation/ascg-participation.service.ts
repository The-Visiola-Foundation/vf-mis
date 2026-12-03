import { Injectable } from '@nestjs/common';
import { CreateAscgParticipationDto } from './dto/create-ascg-participation.dto';
import { UpdateAscgParticipationDto } from './dto/update-ascg-participation.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { AscgParticipation } from './entities/ascg-participation.entity';
import { Repository } from 'typeorm';
import { Program } from 'src/common/enum';
import { School } from 'src/schools/entities/school.entity';
import { Student } from 'src/students/entities/student.entity';
import { AscgProfile } from 'src/ascg-profile/entities/ascg-profile.entity';

@Injectable()
export class AscgParticipationService {

  constructor(
    @InjectRepository(AscgParticipation) private readonly ascgParticipationRepository: Repository<AscgParticipation>
  ) { }

  async create(createAscgParticipationDto: CreateAscgParticipationDto) {
    const participation = this.ascgParticipationRepository.create({
      ...createAscgParticipationDto,
      type: createAscgParticipationDto.type ?? Program.ASCG,
    });

    return this.ascgParticipationRepository.save(participation);
  }

  async findWithFilters(requestParams: {
    search?: string;
    schoolId?: string;
    year?: number;
    page: number;
    limit: number;
  }) {
    const { search, schoolId, year, page, limit } = requestParams;

    const safePage = Math.max(Number(page) || 1, 1);
    const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);

    const queryBuilder = this.ascgParticipationRepository
      .createQueryBuilder('participation')
      .leftJoin(Student, 'student', 'student.id = participation.studentId')
      .leftJoin(School, 'school', 'school.id = participation.schoolId')
      .leftJoin(
        AscgProfile,
        'profile',
        'profile.studentId = student.id AND profile.schoolId = participation.schoolId',
      );

    if (search?.trim()) {
      queryBuilder.andWhere(
        `(student.firstName ILIKE :search
        OR student.lastName ILIKE :search)`,
        { search: `%${search.trim()}%` },
      );
    }

    if (schoolId) {
      queryBuilder.andWhere('participation.schoolId = :schoolId', { schoolId });
    }

    if (year !== undefined && !Number.isNaN(year)) {
      queryBuilder.andWhere('participation.year = :year', { year });
    }

    const totalCount = await queryBuilder.getCount();

    const rows = await queryBuilder
      .select('participation.id', 'id')
      .addSelect('participation.studentId', 'studentId')
      .addSelect('student.firstName', 'firstName')
      .addSelect('student.lastName', 'lastName')
      .addSelect('student.dateOfBirth', 'dateOfBirth')
      .addSelect('school.school', 'school')
      .addSelect('participation.year', 'year')
      .addSelect('profile.parentalConsent', 'parentalConsent')
      .orderBy('participation.id', 'DESC')
      .offset((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .getRawMany();

    const data = rows.map((row) => ({
      id: String(row.id),
      studentId: row.studentId,
      firstName: row.firstName,
      lastName: row.lastName,
      dateOfBirth: row.dateOfBirth,
      school: row.school,
      year: Number(row.year),
      parentalConsent: row.parentalConsent ?? null,
    }));

    return {
      data,
      totalCount,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(totalCount / safeLimit) || 1,
    };
  }

  async findAll() {
    return await this.ascgParticipationRepository.find();
  }

  async findOne(id: number) {
    return await this.ascgParticipationRepository.findOneByOrFail({ id });
  }

  async update(id: number, updateAscgParticipationDto: UpdateAscgParticipationDto) {
    await this.ascgParticipationRepository.update(id, updateAscgParticipationDto as any);
    return await this.findOne(id);
  }

  async remove(id: number) {
    await this.ascgParticipationRepository.delete(id);
    return { success: true };
  }
}
