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
import { In } from "typeorm";

const userInput = z.object({
  email: z.string().email(),
  firstName: z.string().min(1),
  lastName: z.string().optional(),
  password: z.string().min(12).optional(),
  roleIds: z.array(z.string().uuid()).default([]),
  status: z.nativeEnum(RecordStatus).optional(),
});
const roleInput = z.object({
  code: z
    .string()
    .min(3)
    .max(80)
    .regex(/^[a-z_]+$/),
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
      const created = await manager.getRepository(User).save({ email: data.email.toLowerCase(), firstName: data.firstName, lastName: data.lastName, passwordHash, status: data.status ?? RecordStatus.ACTIVE });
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
      status: data.status ?? user.status,
    });
    await AppDataSource.transaction(async manager => {
      await manager.getRepository(User).save(user);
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
    const data = roleInput.parse(req.body);
    if (await AppDataSource.getRepository(Role).findOneBy({ code: data.code })) throw new AppError(409, "A role with this code already exists");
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
    const data = roleInput.partial().parse(req.body);
    const role = await AppDataSource.getRepository(Role).findOneBy({
      id: String(req.params.id),
    });
    if (!role) throw new AppError(404, "Role not found");
    if (role.code === "super_admin" && data.status === RecordStatus.INACTIVE)
      throw new AppError(400, "The Super Admin role cannot be deactivated");
    if (data.code && data.code !== role.code && await AppDataSource.getRepository(Role).findOneBy({ code: data.code })) throw new AppError(409, "A role with this code already exists");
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
