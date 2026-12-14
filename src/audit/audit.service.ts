import { Injectable, Logger } from '@nestjs/common';
import { DataSource, QueryRunner } from 'typeorm';
import { AuditLog } from './entities/audit.entity';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly dataSource: DataSource) {}

  async log(auditData: {
    action: 'LOGIN' | 'LOGOUT' | 'SEARCH' | 'VIEW' | 'CREATE' | 'UPDATE' | 'DELETE';
    entityType: string;
    entityId: string | null;
    userId: string | null;
    details?: any;
  }): Promise<AuditLog> {
    const queryRunner: QueryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();

    await queryRunner.startTransaction();

    try {
      const auditLogRepository = queryRunner.manager.getRepository(AuditLog);

      const auditLog = auditLogRepository.create({
        id: crypto.randomUUID(),
        action: auditData.action,
        entityType: auditData.entityType,
        entityId: auditData.entityId,
        userId: auditData.userId,
        details: auditData.details,
      });

      await queryRunner.manager.save(auditLog);

      await queryRunner.commitTransaction();
      this.logger.verbose(`Audit logged: ${auditData.action} - ${auditData.entityType}`);

      return auditLog;
    } catch (error) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Failed to audit log: ${error.message}`);
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async findLogs(filters: {
    action?: 'LOGIN' | 'LOGOUT' | 'SEARCH' | 'VIEW' | 'CREATE' | 'UPDATE' | 'DELETE';
    entityType?: string;
    userId?: string;
    startDate?: Date;
    endDate?: Date;
  }): Promise<AuditLog[]> {
    const query = this.dataSource.getRepository(AuditLog).createQueryBuilder('log');

    if (filters.action) {
      query.andWhere('log.action = :action', { action: filters.action });
    }
    if (filters.entityType) {
      query.andWhere('log.entityType = :entityType', { entityType: filters.entityType });
    }
    if (filters.userId) {
      query.andWhere('log.userId = :userId', { userId: filters.userId });
    }
    if (filters.startDate) {
      query.andWhere('log.createdAt >= :startDate', { startDate: filters.startDate });
    }
    if (filters.endDate) {
      query.andWhere('log.createdAt <= :endDate', { endDate: filters.endDate });
    }

    return query.orderBy('log.createdAt', 'DESC').getMany();
  }

  async getStats(filters?: {
    startDate?: Date;
    endDate?: Date;
  }): Promise<{
    total: number;
    byAction: Record<string, number>;
    byEntityType: Record<string, number>;
    daily: Array<{ date: string; count: number }>;
  }> {
    const now = new Date();
    const start = filters?.startDate || new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = filters?.endDate || now;

    // Get total count using raw query to avoid TypeORM where syntax issues
    const totalRows = await this.dataSource
      .getRepository(AuditLog)
      .query('SELECT COUNT(*) as count FROM audit_log WHERE createdAt >= $1 AND createdAt <= $2', [start, end]);
    const total = parseInt(totalRows[0].count as string, 10);

    // Get counts by action using raw query
    const byActionRows = await this.dataSource
      .getRepository(AuditLog)
      .query(
        'SELECT log.action as action, COUNT(*) as count FROM audit_log log WHERE log.createdAt >= $1 AND log.createdAt <= $2 GROUP BY log.action',
        [start, end],
      );

    const byAction: Record<string, number> = {};
    byActionRows.forEach((row: any) => {
      byAction[row.action] = parseInt(row.count as string, 10);
    });

    // Get counts by entityType using raw query
    const byEntityTypeRows = await this.dataSource
      .getRepository(AuditLog)
      .query(
        'SELECT log.entityType as entityType, COUNT(*) as count FROM audit_log log WHERE log.createdAt >= $1 AND log.createdAt <= $2 GROUP BY log.entityType',
        [start, end],
      );

    const byEntityType: Record<string, number> = {};
    byEntityTypeRows.forEach((row: any) => {
      byEntityType[row.entityType] = parseInt(row.count as string, 10);
    });

    // Get daily counts using raw query
    const dailyRows = await this.dataSource
      .getRepository(AuditLog)
      .query(
        'SELECT DATE(createdAt) as date, COUNT(*) as count FROM audit_log WHERE createdAt >= $1 AND createdAt <= $2 GROUP BY DATE(createdAt) ORDER BY date DESC',
        [start, end],
      );

    const daily: Array<{ date: string; count: number }> = dailyRows.map(
      (r: any) => ({
        date: r.date,
        count: parseInt(r.count as string, 10),
      }),
    );

    return {
      total,
      byAction,
      byEntityType,
      daily,
    };
  }
}