import { Injectable, NotFoundException } from '@nestjs/common';
import { CreateCbcProfileDto } from './dto/create-cbc-profile.dto';
import { UpdateCbcProfileDto } from './dto/update-cbc-profile.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { CbcProfile } from './entities/cbc-profile.entity';
import { Repository } from 'typeorm';
import { CbcOutcome, TechEngagement } from 'src/common/enum';

@Injectable()
export class CbcProfileService {

  constructor(
    @InjectRepository(CbcProfile) private readonly cbcProfileRepository: Repository<CbcProfile>
  ) { }

  async create(createCbcProfileDto: CreateCbcProfileDto) {
    const profile = this.cbcProfileRepository.create(createCbcProfileDto as any);
    return await this.cbcProfileRepository.save(profile);

  }

  async getStats() {
    const employmentOutcomes = [
      CbcOutcome.EMPLOYED_FULL_TIME,
      CbcOutcome.EMPLOYED_PART_TIME,
      CbcOutcome.FREELANCE,
      CbcOutcome.INTERNSHIP,
    ];

    const stats = await this.cbcProfileRepository
      .createQueryBuilder('profile')
      .select('COUNT(*)', 'totalEnrolled')
      .addSelect(
        `COUNT(*) FILTER (WHERE "profile"."completedProgram" = true)`,
        'completedProgram',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE "profile"."outcomeAt6Months"::text IN (:...employmentOutcomes))`,
        'employedAt6Months',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE "profile"."outcomeAt12Months"::text IN (:...employmentOutcomes))`,
        'employedAt12Months',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE "profile"."outcomeAt12Months"::text = :unemployed)`,
        'unemployedAt12Months',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE "profile"."outcomeAt6Months"::text = :furtherEducation)`,
        'furtherEducation',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE "profile"."techEngagementLevel" = :fullyEngaged)`,
        'fullyEngagedInTech',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE "profile"."techEngagementLevel" = :partiallyEngaged)`,
        'partiallyEngagedInTech',
      )
      .setParameters({
        employmentOutcomes,
        unemployed: CbcOutcome.UNEMPLOYED,
        furtherEducation: CbcOutcome.FURTHER_EDUCATION,
        fullyEngaged: TechEngagement.FULLY_ENGAGED,
        partiallyEngaged: TechEngagement.PARTIALLY_ENGAGED,
      })
      .getRawOne();

    const toNumber = (value: string | number) => Number(value ?? 0);

    const totalEnrolled = toNumber(stats.totalEnrolled);
    const completedProgram = toNumber(stats.completedProgram);

    const percentage = (count: number, denominator: number) =>
      denominator ? Number(((count / denominator) * 100).toFixed(1)) : 0;

    const employedAt6Months = toNumber(stats.employedAt6Months);
    const employedAt12Months = toNumber(stats.employedAt12Months);
    const unemployedAt12Months = toNumber(stats.unemployedAt12Months);

    const furtherEducation = toNumber(
      stats.furtherEducation,
    );


    const fullyEngagedInTech = toNumber(stats.fullyEngagedInTech);
    const partiallyEngagedInTech = toNumber(stats.partiallyEngagedInTech);

    return {
      totalEnrolled,

      completedProgram: {
        count: completedProgram,
        percentage: percentage(completedProgram, totalEnrolled),
      },

      employedAt6Months: {
        count: employedAt6Months,
        percentage: percentage(employedAt6Months, completedProgram),
      },

      employedAt12Months: {
        count: employedAt12Months,
        percentage: percentage(employedAt12Months, completedProgram),
      },

      unemployedAt12Months: {
        count: unemployedAt12Months,
        percentage: percentage(unemployedAt12Months, completedProgram),
      },

      furtherEducation: {
        count: furtherEducation,
        percentage: percentage(furtherEducation, completedProgram),
      },

      techEngagement: {
        fullyEngaged: {
          count: fullyEngagedInTech,
          percentage: percentage(fullyEngagedInTech, completedProgram),
        },
        partiallyEngaged: {
          count: partiallyEngagedInTech,
          percentage: percentage(partiallyEngagedInTech, completedProgram),
        },
      },

      medianTimeToFirstRole: null,
    };
  }

  async findAll() {
    return await this.cbcProfileRepository.find();
  }

  async findOne(id: string) {
    return await this.cbcProfileRepository.findOneByOrFail({ id });
  }

  async update(id: string, updateCbcProfileDto: UpdateCbcProfileDto) {
    await this.cbcProfileRepository.update(id, updateCbcProfileDto as any);
    return await this.findOne(id);
  }

  async remove(id: string) {
    await this.cbcProfileRepository.delete(id);
    return { success: true };
  }
}
