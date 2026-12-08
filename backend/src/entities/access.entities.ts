import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  Unique,
} from "typeorm";

import { RecordStatus } from "../constants/enums";
import { SoftDeleteEntity, UuidEntity } from "./base.entity";

@Entity("roles")
export class Role extends SoftDeleteEntity {
  @Index({ unique: true })
  @Column({ type: "varchar", length: 80 })
  code!: string;

  @Column({ type: "varchar", length: 120 })
  name!: string;

  @Column({
    type: "enum",
    enum: RecordStatus,
    default: RecordStatus.ACTIVE,
  })
  status!: RecordStatus;
}

@Entity("permissions")
export class Permission extends SoftDeleteEntity {
  @Index({ unique: true })
  @Column({ type: "varchar", length: 120 })
  code!: string;

  @Column({ type: "varchar", length: 80 })
  module!: string;

  @Column({ type: "varchar", length: 160 })
  name!: string;
}

@Entity("branches")
export class Branch extends SoftDeleteEntity {
  @Index({ unique: true })
  @Column({ type: "varchar", length: 30 })
  code!: string;

  @Column({ type: "varchar", length: 160 })
  name!: string;

  @Column({
    type: "varchar",
    length: 100,
    nullable: true,
  })
  city?: string;

  @Column({
    type: "enum",
    enum: RecordStatus,
    default: RecordStatus.ACTIVE,
  })
  status!: RecordStatus;
}

@Entity("teams")
export class Team extends SoftDeleteEntity {
  @Column({ type: "varchar", length: 160 })
  name!: string;

  @Column({
    name: "branch_id",
    type: "char",
    length: 36,
    nullable: true,
  })
  branchId?: string;

  @Index()
  @Column({ name: "manager_user_id", type: "char", length: 36, nullable: true })
  managerUserId?: string;

  @ManyToOne(() => Branch)
  @JoinColumn({ name: "branch_id" })
  branch?: Branch;

  @ManyToOne(() => User)
  @JoinColumn({ name: "manager_user_id" })
  /** Kept as any to avoid decorator metadata evaluating User before its declaration. */
  manager?: any;
}

@Entity("users")
export class User extends SoftDeleteEntity {
  @Index({ unique: true })
  @Column({ type: "varchar", length: 180 })
  email!: string;

  @Column({
    name: "password_hash",
    type: "varchar",
    length: 255,
  })
  passwordHash!: string;

  @Column({
    name: "first_name",
    type: "varchar",
    length: 80,
  })
  firstName!: string;

  @Column({
    name: "last_name",
    type: "varchar",
    length: 80,
    nullable: true,
  })
  lastName?: string;

  @Column({
    type: "varchar",
    length: 20,
    nullable: true,
  })
  mobile?: string;

  @Column({
    type: "enum",
    enum: RecordStatus,
    default: RecordStatus.ACTIVE,
  })
  status!: RecordStatus;

  @Column({
    name: "branch_id",
    type: "char",
    length: 36,
    nullable: true,
  })
  branchId?: string;

  @Column({
    name: "team_id",
    type: "char",
    length: 36,
    nullable: true,
  })
  teamId?: string;

  @ManyToOne(() => Branch)
  @JoinColumn({ name: "branch_id" })
  branch?: Branch;

  @ManyToOne(() => Team)
  @JoinColumn({ name: "team_id" })
  team?: Team;
}

/** Monthly, employee-specific goals. A missing row deliberately means no target. */
@Entity("employee_monthly_targets")
@Unique(["userId", "month"])
export class EmployeeMonthlyTarget extends UuidEntity {
  @Index() @Column({ name: "user_id", type: "char", length: 36 }) userId!: string;
  @Index() @Column({ type: "date" }) month!: string;
  @Column({ name: "customer_target", type: "int", unsigned: true, default: 0 }) customerTarget!: number;
  @Column({ name: "lead_target", type: "int", unsigned: true, default: 0 }) leadTarget!: number;
  @Column({ name: 'amount_target', type: 'decimal', precision: 15, scale: 2, unsigned: true, default: 0 }) amountTarget!: string;
  @ManyToOne(() => User) @JoinColumn({ name: "user_id" }) user!: User;
}

@Entity('branch_monthly_targets')
@Unique(['branchId', 'month'])
export class BranchMonthlyTarget extends UuidEntity {
  @Index() @Column({ name: 'branch_id', type: 'char', length: 36 }) branchId!: string;
  @Index() @Column({ type: 'date' }) month!: string;
  @Column({ name: 'disbursement_target', type: 'decimal', precision: 15, scale: 2, unsigned: true, default: 0 }) disbursementTarget!: string;
  @ManyToOne(() => Branch) @JoinColumn({ name: 'branch_id' }) branch!: Branch;
}

/** Singleton-style configuration for the active lead-generation campaign. */
@Entity('performance_campaign_settings')
export class PerformanceCampaignSetting extends UuidEntity {
  @Column({ name: 'starts_at', type: 'date' }) startsAt!: string;
  @Column({ name: 'ends_at', type: 'date' }) endsAt!: string;
  @Column({ name: 'lead_target', type: 'int', unsigned: true, default: 0 }) leadTarget!: number;
  @Column({ name: 'amount_target', type: 'decimal', precision: 15, scale: 2, unsigned: true, default: 0 }) amountTarget!: string;
}

/** Idempotency ledger: one recognition notification per employee/week/type. */
@Entity('performance_weekly_notifications')
@Unique(['userId', 'weekStart', 'kind'])
export class PerformanceWeeklyNotification extends UuidEntity {
  @Index() @Column({ name: 'user_id', type: 'char', length: 36 }) userId!: string;
  @Column({ name: 'week_start', type: 'date' }) weekStart!: string;
  @Column({ type: 'varchar', length: 32 }) kind!: string;
  @ManyToOne(() => User) @JoinColumn({ name: 'user_id' }) user!: User;
}

/** Exactly-once recognition ledger for configured individual target completion. */
@Entity('performance_achievement_notifications')
@Unique(['userId', 'periodKey', 'kind'])
export class PerformanceAchievementNotification extends UuidEntity {
  @Index() @Column({ name: 'user_id', type: 'char', length: 36 }) userId!: string;
  @Column({ name: 'period_key', type: 'varchar', length: 32 }) periodKey!: string;
  @Column({ type: 'varchar', length: 32 }) kind!: string;
  @ManyToOne(() => User) @JoinColumn({ name: 'user_id' }) user!: User;
}

@Entity("user_roles")
@Unique(["userId", "roleId"])
export class UserRole extends UuidEntity {
  @Column({
    name: "user_id",
    type: "char",
    length: 36,
  })
  userId!: string;

  @Column({
    name: "role_id",
    type: "char",
    length: 36,
  })
  roleId!: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: "user_id" })
  user!: User;

  @ManyToOne(() => Role)
  @JoinColumn({ name: "role_id" })
  role!: Role;
}

@Entity("role_permissions")
@Unique(["roleId", "permissionId"])
export class RolePermission extends UuidEntity {
  @Column({
    name: "role_id",
    type: "char",
    length: 36,
  })
  roleId!: string;

  @Column({
    name: "permission_id",
    type: "char",
    length: 36,
  })
  permissionId!: string;

  @ManyToOne(() => Role)
  @JoinColumn({ name: "role_id" })
  role!: Role;

  @ManyToOne(() => Permission)
  @JoinColumn({ name: "permission_id" })
  permission!: Permission;
}
