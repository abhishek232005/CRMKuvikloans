import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Customer } from './crm.entities';
import { Team, User } from './access.entities';
import { CallingCampaignScope, CallingCampaignStatus, CallingConnectionResult, CallingImportBatchStatus, CallingImportRowStatus, CallingInterestStatus, CallingWorkflowStatus } from './calling.enums';
export { CallingCampaignScope, CallingCampaignStatus, CallingConnectionResult, CallingImportBatchStatus, CallingImportRowStatus, CallingInterestStatus, CallingWorkflowStatus } from './calling.enums';

@Entity('calling_campaigns')
@Index('UQ_calling_campaigns_code', ['code'], { unique: true })
@Index('IDX_calling_campaigns_status_dates', ['status', 'startsOn', 'endsOn'])
export class CallingCampaign {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt!: Date;
  @Column({ name: 'deleted_at', type: 'datetime', precision: 6, nullable: true }) deletedAt?: Date | null;
  @Column({ length: 100 }) code!: string;
  @Column({ length: 160 }) name!: string;
  @Column({ type: 'text', nullable: true }) description?: string | null;
  @Column({ name: 'loan_type', length: 80 }) loanType!: string;
  @Column({ name: 'starts_on', type: 'date', nullable: true }) startsOn?: string | null;
  @Column({ name: 'ends_on', type: 'date', nullable: true }) endsOn?: string | null;
  @Column({ type: 'enum', enum: CallingCampaignStatus, default: CallingCampaignStatus.DRAFT }) status!: CallingCampaignStatus;
  @Column({ name: 'scope_type', type: 'enum', enum: CallingCampaignScope, default: CallingCampaignScope.ORGANIZATION }) scopeType!: CallingCampaignScope;
  @Column({ name: 'created_by_id', type: 'varchar', length: 36, nullable: true }) createdById?: string | null;
  @Column({ name: 'updated_by_id', type: 'varchar', length: 36, nullable: true }) updatedById?: string | null;
  @ManyToOne(() => User) @JoinColumn({ name: 'created_by_id' }) createdBy?: User;
  @ManyToOne(() => User) @JoinColumn({ name: 'updated_by_id' }) updatedBy?: User;
}

@Entity('calling_campaign_teams')
@Unique('UQ_calling_campaign_teams_campaign_team', ['campaignId', 'teamId'])
export class CallingCampaignTeam {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt!: Date;
  @Column({ name: 'campaign_id', type: 'varchar', length: 36 }) campaignId!: string;
  @Column({ name: 'team_id', type: 'varchar', length: 36 }) teamId!: string;
  @Column({ name: 'added_by_id', type: 'varchar', length: 36, nullable: true }) addedById?: string | null;
  @ManyToOne(() => CallingCampaign) @JoinColumn({ name: 'campaign_id' }) campaign!: CallingCampaign;
  @ManyToOne(() => Team) @JoinColumn({ name: 'team_id' }) team!: Team;
  @ManyToOne(() => User) @JoinColumn({ name: 'added_by_id' }) addedBy?: User;
}

@Entity('calling_campaign_admins')
@Index('UQ_calling_campaign_admins_one_active', ['activeCampaignAdminId', 'activeAdminUserId'], { unique: true })
export class CallingCampaignAdmin {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @Column({ name: 'campaign_id', type: 'varchar', length: 36 }) campaignId!: string;
  @Column({ name: 'admin_user_id', type: 'varchar', length: 36 }) adminUserId!: string;
  @Column({ name: 'granted_by_id', type: 'varchar', length: 36, nullable: true }) grantedById?: string | null;
  @Column({ name: 'revoked_by_id', type: 'varchar', length: 36, nullable: true }) revokedById?: string | null;
  @Column({ name: 'granted_at', type: 'datetime', precision: 6, default: () => 'CURRENT_TIMESTAMP(6)' }) grantedAt!: Date;
  @Column({ name: 'revoked_at', type: 'datetime', precision: 6, nullable: true }) revokedAt?: Date | null;
  @Column({ name: 'active_campaign_admin_id', type: 'varchar', length: 36, nullable: true, asExpression: 'CASE WHEN revoked_at IS NULL THEN campaign_id END', generatedType: 'STORED', insert: false, update: false, select: false }) activeCampaignAdminId?: string | null;
  @Column({ name: 'active_admin_user_id', type: 'varchar', length: 36, nullable: true, asExpression: 'CASE WHEN revoked_at IS NULL THEN admin_user_id END', generatedType: 'STORED', insert: false, update: false, select: false }) activeAdminUserId?: string | null;
  @ManyToOne(() => CallingCampaign) @JoinColumn({ name: 'campaign_id' }) campaign!: CallingCampaign;
  @ManyToOne(() => User) @JoinColumn({ name: 'admin_user_id' }) adminUser!: User;
  @ManyToOne(() => User) @JoinColumn({ name: 'granted_by_id' }) grantedBy?: User;
  @ManyToOne(() => User) @JoinColumn({ name: 'revoked_by_id' }) revokedBy?: User;
}

@Entity('calling_import_batches')
@Index('UQ_calling_import_batches_idempotency', ['campaignId', 'idempotencyKey'], { unique: true })
@Index('UQ_calling_import_batches_checksum', ['campaignId', 'fileChecksumSha256'], { unique: true })
@Unique('UQ_calling_import_batches_id_campaign', ['id', 'campaignId'])
export class CallingImportBatch {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt!: Date;
  @Column({ name: 'campaign_id', type: 'varchar', length: 36 }) campaignId!: string;
  @Column({ name: 'uploaded_by_id', type: 'varchar', length: 36, nullable: true }) uploadedById?: string | null;
  @Column({ name: 'original_file_name', length: 255 }) originalFileName!: string;
  @Column({ name: 'file_checksum_sha256', type: 'char', length: 64 }) fileChecksumSha256!: string;
  @Column({ name: 'idempotency_key', length: 100 }) idempotencyKey!: string;
  @Column({ type: 'enum', enum: CallingImportBatchStatus, default: CallingImportBatchStatus.UPLOADED }) status!: CallingImportBatchStatus;
  @Column({ name: 'total_rows', type: 'int', unsigned: true, default: 0 }) totalRows!: number;
  @Column({ name: 'valid_rows', type: 'int', unsigned: true, default: 0 }) validRows!: number;
  @Column({ name: 'invalid_rows', type: 'int', unsigned: true, default: 0 }) invalidRows!: number;
  @Column({ name: 'matched_rows', type: 'int', unsigned: true, default: 0 }) matchedRows!: number;
  @Column({ name: 'new_rows', type: 'int', unsigned: true, default: 0 }) newRows!: number;
  @Column({ name: 'duplicate_rows', type: 'int', unsigned: true, default: 0 }) duplicateRows!: number;
  @Column({ name: 'imported_rows', type: 'int', unsigned: true, default: 0 }) importedRows!: number;
  @Column({ name: 'reuse_existing', type: 'boolean', default: false }) reuseExisting!: boolean;
  @Column({ name: 'column_mapping', type: 'json', nullable: true }) columnMapping?: Record<string, string> | null;
  @Column({ name: 'reused_rows', type: 'int', unsigned: true, default: 0 }) reusedRows!: number;
  @Column({ name: 'created_rows', type: 'int', unsigned: true, default: 0 }) createdRows!: number;
  @Column({ name: 'skipped_rows', type: 'int', unsigned: true, default: 0 }) skippedRows!: number;
  @Column({ name: 'failed_rows', type: 'int', unsigned: true, default: 0 }) failedRows!: number;
  @Column({ name: 'completed_at', type: 'datetime', precision: 6, nullable: true }) completedAt?: Date | null;
  @ManyToOne(() => CallingCampaign) @JoinColumn({ name: 'campaign_id' }) campaign!: CallingCampaign;
  @ManyToOne(() => User) @JoinColumn({ name: 'uploaded_by_id' }) uploadedBy?: User;
}

@Entity('calling_import_rows')
@Unique('UQ_calling_import_rows_batch_row', ['batchId', 'rowNumber'])
export class CallingImportRow {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt!: Date;
  @Column({ name: 'batch_id', type: 'varchar', length: 36 }) batchId!: string;
  @Column({ name: 'row_number', type: 'int', unsigned: true }) rowNumber!: number;
  @Column({ type: 'enum', enum: CallingImportRowStatus, default: CallingImportRowStatus.VALID }) status!: CallingImportRowStatus;
  @Column({ name: 'mobile_match_hash', type: 'char', length: 64, nullable: true, select: false }) mobileMatchHash?: string | null;
  @Column({ name: 'mapped_data_encrypted', type: 'text', select: false }) mappedDataEncrypted!: string;
  @Column({ type: 'json', nullable: true }) errors?: Array<{ field?: string; code: string }> | null;
  @Column({ name: 'customer_id', type: 'varchar', length: 36, nullable: true }) customerId?: string | null;
  @Column({ name: 'payload_purged_at', type: 'datetime', precision: 6, nullable: true }) payloadPurgedAt?: Date | null;
  @ManyToOne(() => CallingImportBatch) @JoinColumn({ name: 'batch_id' }) batch!: CallingImportBatch;
  @ManyToOne(() => Customer) @JoinColumn({ name: 'customer_id' }) customer?: Customer;
}

@Entity('calling_campaign_customers')
@Unique('UQ_calling_campaign_customers_campaign_customer', ['campaignId', 'customerId'])
@Unique('UQ_calling_campaign_customers_id_campaign', ['id', 'campaignId'])
@Unique('UQ_calling_campaign_customers_id_customer', ['id', 'customerId'])
export class CallingCampaignCustomer {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt!: Date;
  @Column({ name: 'campaign_id', type: 'varchar', length: 36 }) campaignId!: string;
  @Column({ name: 'customer_id', type: 'varchar', length: 36 }) customerId!: string;
  @Column({ name: 'first_import_batch_id', type: 'varchar', length: 36, nullable: true }) firstImportBatchId?: string | null;
  @Column({ name: 'workflow_status', type: 'enum', enum: CallingWorkflowStatus, default: CallingWorkflowStatus.PENDING }) workflowStatus!: CallingWorkflowStatus;
  @Column({ name: 'completed_at', type: 'datetime', precision: 6, nullable: true }) completedAt?: Date | null;
  @ManyToOne(() => CallingCampaign) @JoinColumn({ name: 'campaign_id' }) campaign!: CallingCampaign;
  @ManyToOne(() => Customer) @JoinColumn({ name: 'customer_id' }) customer!: Customer;
  @ManyToOne(() => CallingImportBatch) @JoinColumn([{ name: 'first_import_batch_id', referencedColumnName: 'id' }, { name: 'campaign_id', referencedColumnName: 'campaignId' }]) firstImportBatch?: CallingImportBatch;
}

@Entity('calling_assignments')
@Index('UQ_calling_assignments_one_active', ['activeCampaignCustomerId'], { unique: true })
@Unique('UQ_calling_assignments_id_customer_employee', ['id', 'campaignCustomerId', 'employeeId'])
export class CallingAssignment {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @Column({ name: 'campaign_customer_id', type: 'varchar', length: 36 }) campaignCustomerId!: string;
  @Column({ name: 'employee_id', type: 'varchar', length: 36 }) employeeId!: string;
  @Column({ name: 'assigned_by_id', type: 'varchar', length: 36, nullable: true }) assignedById?: string | null;
  @Column({ name: 'previous_assignment_id', type: 'varchar', length: 36, nullable: true }) previousAssignmentId?: string | null;
  @Column({ name: 'ended_by_id', type: 'varchar', length: 36, nullable: true }) endedById?: string | null;
  @Column({ type: 'varchar', length: 500, nullable: true }) reason?: string | null;
  @Column({ name: 'assigned_at', type: 'datetime', precision: 6, default: () => 'CURRENT_TIMESTAMP(6)' }) assignedAt!: Date;
  @Column({ name: 'ended_at', type: 'datetime', precision: 6, nullable: true }) endedAt?: Date | null;
  @Column({ name: 'active_campaign_customer_id', type: 'varchar', length: 36, nullable: true, asExpression: 'CASE WHEN ended_at IS NULL THEN campaign_customer_id ELSE NULL END', generatedType: 'STORED', insert: false, update: false, select: false }) activeCampaignCustomerId?: string | null;
  @ManyToOne(() => CallingCampaignCustomer) @JoinColumn({ name: 'campaign_customer_id' }) campaignCustomer!: CallingCampaignCustomer;
  @ManyToOne(() => User) @JoinColumn({ name: 'employee_id' }) employee!: User;
  @ManyToOne(() => User) @JoinColumn({ name: 'assigned_by_id' }) assignedBy?: User;
  @ManyToOne(() => CallingAssignment) @JoinColumn({ name: 'previous_assignment_id' }) previousAssignment?: CallingAssignment;
  @ManyToOne(() => User) @JoinColumn({ name: 'ended_by_id' }) endedBy?: User;
}

@Entity('calling_attempts')
@Unique('UQ_calling_attempts_submission_key', ['submissionKey'])
@Check('CHK_calling_attempts_result_pair', '(connection_result IS NULL AND interest_status IS NULL AND result_saved_at IS NULL) OR (connection_result IS NOT NULL AND interest_status IS NOT NULL AND result_saved_at IS NOT NULL)')
@Check('CHK_calling_attempts_callback_required', "interest_status IS NULL OR interest_status <> 'CALLBACK_REQUIRED' OR callback_at IS NOT NULL")
export class CallingAttempt {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @Column({ name: 'campaign_customer_id', type: 'varchar', length: 36 }) campaignCustomerId!: string;
  @Column({ name: 'assignment_id', type: 'varchar', length: 36 }) assignmentId!: string;
  @Column({ name: 'customer_id', type: 'varchar', length: 36 }) customerId!: string;
  @Column({ name: 'employee_id', type: 'varchar', length: 36 }) employeeId!: string;
  @Column({ name: 'submission_key', length: 100 }) submissionKey!: string;
  @Column({ name: 'call_initiated_at', type: 'datetime', precision: 6 }) callInitiatedAt!: Date;
  @Column({ name: 'result_saved_at', type: 'datetime', precision: 6, nullable: true }) resultSavedAt?: Date | null;
  @Column({ name: 'connection_result', type: 'enum', enum: CallingConnectionResult, nullable: true }) connectionResult?: CallingConnectionResult | null;
  @Column({ name: 'interest_status', type: 'enum', enum: CallingInterestStatus, nullable: true }) interestStatus?: CallingInterestStatus | null;
  @Column({ name: 'remarks_encrypted', type: 'text', nullable: true, select: false }) remarksEncrypted?: string | null;
  @Column({ name: 'callback_at', type: 'datetime', precision: 6, nullable: true }) callbackAt?: Date | null;
  @ManyToOne(() => CallingCampaignCustomer) @JoinColumn([{ name: 'campaign_customer_id', referencedColumnName: 'id' }, { name: 'customer_id', referencedColumnName: 'customerId' }]) campaignCustomer!: CallingCampaignCustomer;
  @ManyToOne(() => CallingAssignment) @JoinColumn([{ name: 'assignment_id', referencedColumnName: 'id' }, { name: 'campaign_customer_id', referencedColumnName: 'campaignCustomerId' }, { name: 'employee_id', referencedColumnName: 'employeeId' }]) assignment!: CallingAssignment;
  @ManyToOne(() => Customer) @JoinColumn({ name: 'customer_id' }) customer!: Customer;
  @ManyToOne(() => User) @JoinColumn({ name: 'employee_id' }) employee!: User;
}

@Entity('calling_employee_progress')
@Unique('UQ_calling_employee_progress_campaign_employee', ['campaignId', 'employeeId'])
export class CallingEmployeeProgress {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt!: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt!: Date;
  @Column({ name: 'campaign_id', type: 'varchar', length: 36 }) campaignId!: string;
  @Column({ name: 'employee_id', type: 'varchar', length: 36 }) employeeId!: string;
  @Column({ name: 'current_campaign_customer_id', type: 'varchar', length: 36, nullable: true }) currentCampaignCustomerId?: string | null;
  @Column({ name: 'paused_at', type: 'datetime', precision: 6, nullable: true }) pausedAt?: Date | null;
  @Column({ name: 'last_resumed_at', type: 'datetime', precision: 6, nullable: true }) lastResumedAt?: Date | null;
  @ManyToOne(() => CallingCampaign) @JoinColumn({ name: 'campaign_id' }) campaign!: CallingCampaign;
  @ManyToOne(() => User) @JoinColumn({ name: 'employee_id' }) employee!: User;
  @ManyToOne(() => CallingCampaignCustomer) @JoinColumn([{ name: 'current_campaign_customer_id', referencedColumnName: 'id' }, { name: 'campaign_id', referencedColumnName: 'campaignId' }]) currentCustomer?: CallingCampaignCustomer;
}
