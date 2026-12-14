import { Entity, Column, CreateDateColumn, PrimaryColumn } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';

@Entity('audit_log')
export class AuditLog {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 50 })
  action: 'LOGIN' | 'LOGOUT' | 'SEARCH' | 'VIEW' | 'CREATE' | 'UPDATE' | 'DELETE';

  @Column({ type: 'varchar', length: 50, nullable: true })
  entityType: 'USER' | 'STUDENT' | 'SC_CAMP' | 'ACADEMIC' | 'PROGRAM' | 'SCHOOL' | 'TRACK' | string | null;

  @Column({ type: 'uuid', nullable: true })
  entityId: string | null;

  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ type: 'jsonb', nullable: true })
  details: any;

  @Column({ type: 'timestamp', default: 'now()' })
  createdAt: Date;
}