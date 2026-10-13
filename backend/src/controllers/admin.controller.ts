import bcrypt from "bcrypt";
import type { RequestHandler } from "express";
import { z } from "zod";
import { AppDataSource } from "../config/data-source";
import {
  Permission,
  Role,
  RolePermission,
  User,
  UserRole,
} from "../entities/access.entities";
import { RecordStatus } from "../constants/enums";
import { AppError } from "../middleware/error-handler";
import { In, IsNull, type Repository } from "typeorm";
import { Customer, Lead } from "../entities/crm.entities";
import { LoanApplication } from "../entities/lifecycle.entities";
import { AuditAction } from "../constants/enums";
import { AuditLog } from "../entities/work-finance.entities";
import { AuthSession } from "../entities/auth.entities";
import { formatRoleCode, isReservedRoleCode } from "../utils/role-code";

const userInput = z.object({
  email: z.string().email(),
  firstName: z.string().min(1),
  lastName: z.string().optional(),
  mobile: z.string().trim().max(20).optional().nullable(),
  password: z.string().min(12).optional(),
  roleIds: z.array(z.string().uuid()).min(1, 'Select at least one role').default([]),
  status: z.nativeEnum(RecordStatus).optional(),
});
const roleInput = z.object({
  code: z
    .string()
    .min(3)
    .max(80)
    .regex(/^[A-Za-z_ ]+$/),
  name: z.string().min(3).max(120),
  permissionIds: z.array(z.string().uuid()).default([]),
  status: z.nativeEnum(RecordStatus).optional(),
});
const enrichUsers = async () => {
  const users = await AppDataSource.getRepository(User).find();
  const memberships = await AppDataSource.getRepository(UserRole).find();
  const roles = await AppDataSource.getRepository(Role).find();
  const lookup = new Map(roles.map((role) => [role.id, role]));
  return users.map((user) => ({
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName ?? null,
    mobile: user.mobile ?? null,
    status: user.status,
    roleIds: memberships
      .filter((item) => item.userId === user.id)
      .map((item) => item.roleId),
    roles: memberships
      .filter((item) => item.userId === user.id)
      .map((item) => lookup.get(item.roleId)?.name)
      .filter(Boolean),
  }));
};
export const listUsers: RequestHandler = async (_req, res) =>
  res.json({ success: true, data: await enrichUsers() });
export const createUser: RequestHandler = async (req, res, next) => {
  try {
    const data = userInput.parse(req.body);
    if (!data.password)
      throw new AppError(400, "A password is required when creating a user");
    if (await AppDataSource.getRepository(User).findOneBy({ email: data.email.toLowerCase() }))
      throw new AppError(409, "A user with this email already exists");
    const roles = data.roleIds.length ? await AppDataSource.getRepository(Role).findBy({ id: In(data.roleIds), status: RecordStatus.ACTIVE }) : [];
    if (roles.length !== new Set(data.roleIds).size) throw new AppError(400, "One or more selected roles are invalid or inactive");
    const passwordHash = await bcrypt.hash(data.password, 12);
    const user = await AppDataSource.transaction(async manager => {
      const created = await manager.getRepository(User).save({ email: data.email.toLowerCase(), firstName: data.firstName, lastName: data.lastName, mobile: data.mobile || undefined, passwordHash, status: data.status ?? RecordStatus.ACTIVE });
      if (data.roleIds.length) await manager.getRepository(UserRole).insert(data.roleIds.map(roleId => ({ userId: created.id, roleId })));
      return created;
    });
    res
      .status(201)
      .json({
        success: true,
        message: "User created successfully",
        data: { id: user.id },
      });
  } catch (error) {
    next(error);
  }
};
export const updateUser: RequestHandler = async (req, res, next) => {
  try {
    const data = userInput.partial().parse(req.body);
    if (data.password && !req.auth?.roles.includes('super_admin')) throw new AppError(403, 'Only an admin can reset an employee password');
    const repository = AppDataSource.getRepository(User);
    const user = await repository.findOneBy({ id: String(req.params.id) });
    if (!user) throw new AppError(404, "User not found");
    if (data.email && data.email.toLowerCase() !== user.email && await repository.findOneBy({ email: data.email.toLowerCase() })) throw new AppError(409, "A user with this email already exists");
    if (data.roleIds) {
      const roles = data.roleIds.length ? await AppDataSource.getRepository(Role).findBy({ id: In(data.roleIds), status: RecordStatus.ACTIVE }) : [];
      if (roles.length !== new Set(data.roleIds).size) throw new AppError(400, "One or more selected roles are invalid or inactive");
    }
    if (data.password) user.passwordHash = await bcrypt.hash(data.password, 12);
    Object.assign(user, {
      email: data.email?.toLowerCase() ?? user.email,
      firstName: data.firstName ?? user.firstName,
      lastName: data.lastName ?? user.lastName,
      mobile: data.mobile === null ? null : data.mobile ?? user.mobile,
      status: data.status ?? user.status,
    });
    await AppDataSource.transaction(async manager => {
      await manager.getRepository(User).save(user);
      if (data.password || data.status === RecordStatus.INACTIVE) await manager.getRepository(AuthSession).update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: new Date() });
      if (data.roleIds) {
        await manager.getRepository(UserRole).delete({ userId: user.id });
        if (data.roleIds.length) await manager.getRepository(UserRole).insert(data.roleIds.map(roleId => ({ userId: user.id, roleId })));
      }
    });
    res.json({ success: true, message: "User updated successfully" });
  } catch (error) {
    next(error);
  }
};
const employeePasswordInput = z.object({ email: z.string().email(), currentPassword: z.string().min(1) });
async function employeeWithValidPassword(email: string, currentPassword: string) {
  const user = await AppDataSource.getRepository(User).findOneBy({ email: email.trim().toLowerCase(), status: RecordStatus.ACTIVE });
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) throw new AppError(400, 'Employee email or current password is incorrect');
  const memberships = await AppDataSource.getRepository(UserRole).findBy({ userId: user.id });
  const roles = memberships.length ? await AppDataSource.getRepository(Role).findBy({ id: In(memberships.map(item => item.roleId)), status: RecordStatus.ACTIVE }) : [];
  if (roles.some(role => role.code === 'super_admin')) throw new AppError(400, 'Select an employee account');
  return user;
}

export const verifyEmployeePassword: RequestHandler = async (req, res, next) => {
  try {
    const { email, currentPassword } = employeePasswordInput.parse(req.body);
    await employeeWithValidPassword(email, currentPassword);
    res.json({ success: true, message: 'Employee verified.' });
  } catch (error) { next(error); }
};

export const changeEmployeePassword: RequestHandler = async (req, res, next) => {
  try {
    const { email, currentPassword, newPassword } = employeePasswordInput.extend({ newPassword: z.string().min(12) }).parse(req.body);
    const employee = await employeeWithValidPassword(email, currentPassword);
    if (await bcrypt.compare(newPassword, employee.passwordHash)) throw new AppError(400, 'Choose a different password');
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await AppDataSource.transaction(async manager => {
      await manager.getRepository(User).update({ id: employee.id }, { passwordHash });
      await manager.getRepository(AuthSession).update({ userId: employee.id, revokedAt: IsNull() }, { revokedAt: new Date() });
    });
    await AppDataSource.getRepository(AuditLog).save({ userId: req.auth?.id, action: AuditAction.UPDATE, module: 'users', entityType: 'User', entityId: employee.id, newValue: { passwordChangedByAdmin: true } });
    res.json({ success: true, message: 'Employee password changed successfully.' });
  } catch (error) { next(error); }
};

export const assignRecord: RequestHandler = async (req, res, next) => {
  try {
    const { userId, entityType, recordId } = z.object({ userId: z.string().uuid(), entityType: z.enum(['customer', 'lead', 'application']), recordId: z.string().uuid() }).parse(req.body);
    const user = await AppDataSource.getRepository(User).findOneBy({ id: userId });
    if (!user || user.status !== RecordStatus.ACTIVE) throw new AppError(400, 'Assignee must be an active user');
    const repo: Repository<any> = entityType === 'customer' ? AppDataSource.getRepository(Customer) : entityType === 'lead' ? AppDataSource.getRepository(Lead) : AppDataSource.getRepository(LoanApplication);
    const assignmentField = entityType === 'lead' ? 'assignedToId' : 'assignedRmId';
    const module = entityType === 'customer' ? 'customers' : entityType === 'lead' ? 'leads' : 'applications';
    const entity = await repo.findOneBy({ id: recordId } as never);
    if (!entity) throw new AppError(404, `${entityType} not found`);
    const previous = (entity as unknown as Record<string, unknown>)[assignmentField];
    (entity as unknown as Record<string, unknown>)[assignmentField] = userId;
    await AppDataSource.transaction(async manager => {
      await manager.getRepository(repo.target).save(entity as never);
      await manager.getRepository(AuditLog).save({ userId: req.auth?.id, action: AuditAction.ASSIGN, module, entityType, entityId: recordId, oldValue: { assignedToId: previous }, newValue: { assignedToId: userId } });
      if (entityType === 'customer' && (entity as Customer).intakeLeadId) {
        const intakeLead = await manager.getRepository(Lead).findOneBy({ id: (entity as Customer).intakeLeadId! });
        if (intakeLead) {
          const previousLeadAssignee = intakeLead.assignedToId;
          intakeLead.assignedToId = userId;
          await manager.getRepository(Lead).save(intakeLead);
          await manager.getRepository(AuditLog).save({ userId: req.auth?.id, action: AuditAction.ASSIGN, module: 'leads', entityType: 'Lead', entityId: intakeLead.id, oldValue: { assignedToId: previousLeadAssignee }, newValue: { assignedToId: userId, assignedWithCustomerId: recordId } });
        }
      }
    });
    res.json({ success: true, message: `${entityType} assigned successfully` });
  } catch (error) { next(error); }
};
export const listRoles: RequestHandler = async (_req, res) => {
  const roles = await AppDataSource.getRepository(Role).find();
  const mappings = await AppDataSource.getRepository(RolePermission).find();
  res.json({
    success: true,
    data: roles.map((role) => ({
      ...role,
      permissionIds: mappings
        .filter((item) => item.roleId === role.id)
        .map((item) => item.permissionId),
    })),
  });
};
export const createRole: RequestHandler = async (req, res, next) => {
  try {
    const data = roleInput.parse({ ...req.body, code: typeof req.body?.code === 'string' ? formatRoleCode(req.body.code) : req.body?.code });
    if (await AppDataSource.getRepository(Role).createQueryBuilder('role').where('LOWER(role.code) = LOWER(:code)', { code: data.code }).getOne()) throw new AppError(409, "A role with this code already exists");
    const permissions = data.permissionIds.length ? await AppDataSource.getRepository(Permission).findBy({ id: In(data.permissionIds) }) : [];
    if (permissions.length !== new Set(data.permissionIds).size) throw new AppError(400, "One or more selected permissions are invalid");
    const role = await AppDataSource.transaction(async manager => {
      const created = await manager.getRepository(Role).save({ code: data.code, name: data.name, status: data.status ?? RecordStatus.ACTIVE });
      if (data.permissionIds.length) await manager.getRepository(RolePermission).insert(data.permissionIds.map(permissionId => ({ roleId: created.id, permissionId })));
      return created;
    });
    res.status(201).json({ success: true, data: role });
  } catch (error) {
    next(error);
  }
};
export const updateRole: RequestHandler = async (req, res, next) => {
  try {
    const role = await AppDataSource.getRepository(Role).findOneBy({
      id: String(req.params.id),
    });
    if (!role) throw new AppError(404, "Role not found");
    const data = roleInput.partial().parse({ ...req.body, code: typeof req.body?.code === 'string' ? formatRoleCode(req.body.code, role.code) : req.body?.code });
    if (data.code && isReservedRoleCode(role.code) && data.code !== role.code) throw new AppError(400, "Built-in role codes cannot be changed");
    if (role.code === "super_admin" && data.status === RecordStatus.INACTIVE)
      throw new AppError(400, "The Super Admin role cannot be deactivated");
    if (data.code && data.code.toLowerCase() !== role.code.toLowerCase() && await AppDataSource.getRepository(Role).createQueryBuilder('role').where('LOWER(role.code) = LOWER(:code)', { code: data.code }).getOne()) throw new AppError(409, "A role with this code already exists");
    if (data.permissionIds) {
      const permissions = data.permissionIds.length ? await AppDataSource.getRepository(Permission).findBy({ id: In(data.permissionIds) }) : [];
      if (permissions.length !== new Set(data.permissionIds).size) throw new AppError(400, "One or more selected permissions are invalid");
    }
    Object.assign(
      role,
      data.code ? { code: data.code } : {},
      data.name ? { name: data.name } : {},
      data.status ? { status: data.status } : {},
    );
    await AppDataSource.transaction(async manager => {
      await manager.getRepository(Role).save(role);
      if (data.permissionIds) {
        await manager.getRepository(RolePermission).delete({ roleId: role.id });
        if (data.permissionIds.length) await manager.getRepository(RolePermission).insert(data.permissionIds.map(permissionId => ({ roleId: role.id, permissionId })));
      }
    });
    res.json({ success: true, message: "Role updated successfully" });
  } catch (error) {
    next(error);
  }
};
export const listPermissions: RequestHandler = async (_req, res) =>
  res.json({
    success: true,
    data: await AppDataSource.getRepository(Permission).find({
      order: { module: "ASC", code: "ASC" },
    }),
  });
