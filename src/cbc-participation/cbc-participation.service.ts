import { Injectable, Logger } from '@nestjs/common';
import { CreateCbcParticipationDto } from './dto/create-cbc-participation.dto';
import { UpdateCbcParticipationDto } from './dto/update-cbc-participation.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { CbcParticipation } from './entities/cbc-participation.entity';
import { CbcProfile } from 'src/cbc-profile/entities/cbc-profile.entity';
import { Repository } from 'typeorm';
import { Cohort } from 'src/common/enum';
import { Track } from 'src/tracks/entities/track.entity';
import { Student } from 'src/students/entities/student.entity';

export interface FindAllResult {
  year: number;
  total: number;
  uniqueCount: number;
  tracks: { trackId: string; trackName: string; studentCount: number }[];
  cohortsBreakdown?: { cohort: Cohort; studentCount: number }[];
  countryBreakdown?: { country: string; studentCount: number }[];
}

@Injectable()
export class CbcParticipationService {

  constructor(
    @InjectRepository(CbcParticipation) private readonly participation: Repository<CbcParticipation>,
    @InjectRepository(CbcProfile) private readonly profile: Repository<CbcProfile>,
  ) { }

  async create(createCbcParticipationDto: CreateCbcParticipationDto) {
    const part = this.participation.create(createCbcParticipationDto as any);
    return await this.participation.save(part);
  }

  async findWithFilters(requestParams: {
    search?: string;
    year?: number;
    cohort?: string;
    trackId?: string;
    page: number;
    limit: number;
  }) {
    const { search, year, cohort, trackId, page, limit } = requestParams;
    const safePage = Math.max(Number(page) || 1, 1);
    const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);

    const queryBuilder = this.participation
      .createQueryBuilder('participation')
      .leftJoin(Student, 'student', 'student.id = participation.studentId')
      .leftJoin(CbcProfile, 'profile', 'profile.studentId = participation.studentId')
      .leftJoin(Track, 'track', 'CAST(track.id AS VARCHAR) = participation.trackId');

    if (search?.trim()) {
      queryBuilder.andWhere(
        `(student.firstName ILIKE :search OR student.lastName ILIKE :search)`,
        { search: `%${search.trim()}%` },
      );
    }

    if (year !== undefined && !Number.isNaN(year)) {
      queryBuilder.andWhere('participation.year = :year', { year });
    }

    if (cohort) {
      queryBuilder.andWhere('participation.cohort = :cohort', { cohort });
    }

    if (trackId) {
      queryBuilder.andWhere('participation.trackId = :trackId', { trackId });
    }

    const totalCount = await queryBuilder.getCount();

    const rows = await queryBuilder
      .select('participation.id', 'id')
      .addSelect('participation.studentId', 'studentId')
      .addSelect('student.firstName', 'firstName')
      .addSelect('student.lastName', 'lastName')
      .addSelect('student.dateOfBirth', 'dateOfBirth')
      .addSelect('student.country', 'country')
      .addSelect('participation.year', 'year')
      .addSelect('participation.cohort', 'cohort')
      .addSelect('participation.trackId', 'trackId')
      .addSelect('track.track', 'trackName')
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
      country: row.country ?? null,
      year: Number(row.year),
      cohort: row.cohort,
      trackId: row.trackId,
      trackName: row.trackName ?? null,
    }));

    // Country breakdown query
    const countryQuery = this.participation
      .createQueryBuilder('participation')
      .leftJoin(Student, 'student', 'student.id = participation.studentId')
      .select('student.country', 'country')
      .addSelect('COUNT(DISTINCT participation.studentId)', 'studentCount')
      .groupBy('student.country');

    if (cohort) {
      countryQuery.andWhere('participation.cohort = :cohort', { cohort });
    }

    if (trackId) {
      countryQuery.andWhere('participation.trackId = :trackId', { trackId });
    }

    if (year !== undefined && !Number.isNaN(year)) {
      countryQuery.andWhere('participation.year = :year', { year });
    }

    if (search?.trim()) {
      countryQuery.andWhere(
        `(student.firstName ILIKE :search OR student.lastName ILIKE :search)`,
        { search: `%${search.trim()}%` },
      );
    }

    const countryRows = await countryQuery
      .orderBy('student.country', 'ASC')
      .getRawMany();

    const countryTotals = new Map<string, number>();

    for (const row of countryRows) {
      const country = row.country?.trim() || 'Unknown';
      countryTotals.set(country, (countryTotals.get(country) ?? 0) + Number(row.studentCount));
    }

    const countries = Array.from(countryTotals, ([country, studentCount]) => ({
      country,
      studentCount,
    })).sort((a, b) => b.studentCount - a.studentCount || a.country.localeCompare(b.country));

    return {
      data,
      totalCount,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(totalCount / safeLimit) || 1,
      countryBreakdown: countries,
    };
  }

  async findAll(year?: number) {
    // 1. Get total participation and unique student counts
    const summaryQuery = this.participation
      .createQueryBuilder('participation')
      .select('COUNT(*)', 'total')
      .addSelect(
        'COUNT(DISTINCT participation.studentId)',
        'uniqueCount',
      );

    if (year) {
      summaryQuery.where('participation.year = :year', { year });
    }

    const summary = await summaryQuery.getRawOne();

    // 2. Get participation counts and actual track names
    const tracksQuery = this.participation
      .createQueryBuilder('participation')
      .leftJoin(
        Track,
        'track',
        'CAST(track.id AS VARCHAR) = participation.trackId',
      )
      .select('participation.trackId', 'trackId')
      .addSelect(
        "COALESCE(track.track, CONCAT('Track ', participation.trackId))",
        'trackName',
      )
      .addSelect('COUNT(*)', 'studentCount')
      .groupBy('participation.trackId')
      .addGroupBy('track.track');

    if (year) {
      tracksQuery.where('participation.year = :year', { year });
    }

    const trackRecords = await tracksQuery.getRawMany();

    // 3. Build the result
    const result: FindAllResult = {
      year: year ?? 0,
      total: Number(summary.total),
      uniqueCount: Number(summary.uniqueCount),
      tracks: trackRecords.map((track) => ({
        trackId: track.trackId,
        trackName: track.trackName,
        studentCount: Number(track.studentCount),
      })),
    };

    // 4. Get student participation breakdown by cohort
    if (year) {
      const cohorts = await this.participation
        .createQueryBuilder('participation')
        .select('participation.cohort', 'cohort')
        .addSelect('COUNT(*)', 'studentCount')
        .where('participation.year = :year', { year })
        .groupBy('participation.cohort')
        .getRawMany();

      result.cohortsBreakdown = cohorts.map((item) => ({
        cohort: item.cohort,
        studentCount: Number(item.studentCount),
      }));
    }

    // 5. Get profile columns (for future use)
    const excludedFields = new Set(['id', 'studentId', 'school']);

    const profileColumns = this.profile.metadata.columns
      .filter((col) => !excludedFields.has(col.propertyName))
      .map((col) => col.propertyName);

    return result;
  }


  async findOne(id: number) {
    return `await this.participation.findOneByOrFail({ id })`;
  }

  async update(id: number, updateCbcParticipationDto: UpdateCbcParticipationDto) {
    await this.participation.update(id, updateCbcParticipationDto as any);
    return await this.findOne(id);
  }

  async remove(id: number) {
    await this.participation.delete(id);
    return { success: true };
  }
}
