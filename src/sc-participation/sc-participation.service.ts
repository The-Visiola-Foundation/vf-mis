import { Injectable } from '@nestjs/common';
import { CreateImpactMetricDto, CreateScParticipationDto } from './dto/create-sc-participation.dto';
import { UpdateImpactMetricDto, UpdateScParticipationDto } from './dto/update-sc-participation.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { ScParticipation } from './entities/sc-participation.entity';
import { Repository } from 'typeorm';
import { CampType } from 'src/common/enum';
import { SCMetric } from './entities/sc-report.entity';
import { Student } from 'src/students/entities/student.entity';

@Injectable()
export class ScParticipationService {
  constructor(
    @InjectRepository(ScParticipation) private readonly scParticipationRepository: Repository<ScParticipation>,
    @InjectRepository(SCMetric) private readonly scMetricRepository: Repository<SCMetric>
  ) { }

  async create(createScParticipationDto: CreateScParticipationDto) {
    const participation = this.scParticipationRepository.create(createScParticipationDto);
    return await this.scParticipationRepository.save(participation);
  }

  async findAll(year: number | undefined) {
    const query = this.scParticipationRepository
      .createQueryBuilder('p')
      .select('COUNT(*)', 'total')
      .addSelect(
        `COUNT(CASE WHEN p.type = :ssc THEN 1 END)`,
        'sscCount',
      )
      .addSelect(
        `COUNT(CASE WHEN p.type = :dsc THEN 1 END)`,
        'dscCount',
      )
      .addSelect(`COUNT(DISTINCT p.studentId)`, 'uniqueStudentCount')
      .setParameters({
        ssc: CampType.SSC,
        dsc: CampType.DSC,
      });

    if (year) {
      query.where('p.year = :year', { year });
    }

    const records = await query.getRawOne();

    let metrics: SCMetric[];
    if (year) {
      metrics = await this.scMetricRepository.find({ where: { year } });
    } else {
      const latest = await this.scMetricRepository.find({
        order: { year: 'DESC' },
        take: 1,
      });
      const currentYear = latest[0]?.year;
      metrics =
        currentYear !== undefined
          ? await this.scMetricRepository.find({ where: { year: currentYear } })
          : [];
    }

    return {
      year: year ?? 0,
      total: Number(records.total),
      sscCount: Number(records.sscCount),
      dscCount: Number(records.dscCount),
      uniqueStudentCount: Number(records.uniqueStudentCount),
      metrics,
    };
  }

  async findWithFilters(requestParams: {
    search?: string;
    year?: number;
    type?: string;
    theme?: string;
    page: number;
    limit: number;
  }) {
    const { search, year, type, theme, page, limit } = requestParams;
    const safePage = Math.max(Number(page) || 1, 1);
    const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);

    const queryBuilder = this.scParticipationRepository
      .createQueryBuilder('participation')
      .leftJoin(Student, 'student', 'student.id = participation.studentId');

    if (search?.trim()) {
      queryBuilder.andWhere(
        `(student.firstName ILIKE :search OR student.lastName ILIKE :search)`,
        { search: `%${search.trim()}%` },
      );
    }

    if (year !== undefined && !Number.isNaN(year)) {
      queryBuilder.andWhere('participation.year = :year', { year });
    }

    if (type) {
      queryBuilder.andWhere('participation.type = :type', { type });
    }

    if (theme) {
      queryBuilder.andWhere('participation.theme ILIKE :theme', { theme: `%${theme}%` });
    }

    const totalCount = await queryBuilder.getCount();

    const rows = await queryBuilder
      .select('participation.id', 'id')
      .addSelect('participation.studentId', 'studentId')
      .addSelect('student.firstName', 'firstName')
      .addSelect('student.lastName', 'lastName')
      .addSelect('student.dateOfBirth', 'dateOfBirth')
      .addSelect('participation.year', 'year')
      .addSelect('participation.type', 'type')
      .addSelect('participation.theme', 'theme')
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
      school: null,
      year: Number(row.year),
      type: row.type,
      theme: row.theme ?? null,
    }));

    return {
      data,
      totalCount,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(totalCount / safeLimit) || 1,
    };
  }

  async findOne(id: number) {
    return await this.scParticipationRepository.findOneByOrFail({ id });
  }

  async update(id: number, updateScParticipationDto: UpdateScParticipationDto) {
    await this.scParticipationRepository.update(id, updateScParticipationDto as any);
    return await this.findOne(id);
  }

  async remove(id: number) {
    await this.scParticipationRepository.delete(id);
    return { success: true };
  }

  // Add Metrics data

  async addMetric(data: CreateImpactMetricDto) {
    const metric = this.scMetricRepository.create(data);
    await this.scMetricRepository.save(metric)
  }

  async getMetric(id: number) {
    return await this.scMetricRepository.findOne({ where: { id } })
  }

  async editMetric(id: number, data: UpdateImpactMetricDto) {
    try {
      console.log(typeof id)
      await this.scMetricRepository.update(id, data);
      return await this.getMetric(id)
    } catch (error) {
      console.log(error)
    }
  }

  async deleteSingleMetric(id: number) {
    await this.scMetricRepository.delete(id)
    return { success: true }
  }

  async deleteMetric() {
    await this.scMetricRepository.deleteAll()
    return { success: true }
  }


}
