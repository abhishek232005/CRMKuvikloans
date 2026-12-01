import bcrypt from "bcrypt";
import { createHash, randomBytes } from "crypto";
import jwt from "jsonwebtoken";
import nodemailer from "nodemailer";
import type { Request } from "express";
import { AppDataSource } from "../config/data-source";
import { In, IsNull } from "typeorm";
import { env } from "../config/env";
import { RecordStatus, AuditAction } from "../constants/enums";
import {
  Role,
  RolePermission,
  User,
  UserRole,
  Permission,
} from "../entities/access.entities";
import { AuthSession, PasswordResetToken } from "../entities/auth.entities";
import { AuditLog } from "../entities/work-finance.entities";
import { AppError } from "../middleware/error-handler";
import { employeeLoginEmailCandidates } from "./employee-email";
import { CALLING_ROLE_PERMISSIONS } from '../constants/calling-permissions';
export type AuthenticatedUser = {
  id: string;
  email: string;
  permissions: string[];
  roles: string[];
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const refreshDays = 14;
const publicUser = (user: User, roles: string[], permissions: string[]) => ({
  id: user.id,
  email: user.email,
  firstName: user.firstName,
  lastName: user.lastName ?? null,
  status: user.status,
  roles,
  permissions,
});
export async function getAuthUser(id: string): Promise<AuthenticatedUser> {
  const user = await AppDataSource.getRepository(User).findOneBy({ id });
  if (!user || user.status !== RecordStatus.ACTIVE || user.deletedAt)
    throw new AppError(401, "Session is no longer valid");
  const roleRows = await AppDataSource.getRepository(UserRole).findBy({
    userId: id,
  });
  const roleIds = roleRows.map((row) => row.roleId);
  const roles = roleIds.length
    ? await AppDataSource.getRepository(Role).findBy({ id: In(roleIds), status: RecordStatus.ACTIVE })
    : [];
  const activeRoleIds = roles.map(role => role.id);
  const permissionRows = activeRoleIds.length
    ? await AppDataSource.getRepository(RolePermission)
        .createQueryBuilder("rp")
        .where("rp.role_id IN (:...roleIds)", { roleIds: activeRoleIds })
        .getMany()
    : [];
  const permissionIds = [
    ...new Set(permissionRows.map((row) => row.permissionId)),
  ];
  const permissions = permissionIds.length
    ? await AppDataSource.getRepository(Permission).findByIds(permissionIds)
    : [];
  const roleCodes = roles.map((role) => role.code);
  const resolvedPermissions = permissions.map((permission) => permission.code);
  if (roleCodes.some((role) => role.trim().toLowerCase() === 'super_admin')) {
    resolvedPermissions.push(...CALLING_ROLE_PERMISSIONS.super_admin);
  }
  return {
    id: user.id,
    email: user.email,
    roles: roleCodes,
    permissions: [...new Set(resolvedPermissions)],
  };
}
const accessToken = (user: AuthenticatedUser) =>
  jwt.sign(
    { sub: user.id, email: user.email, permissions: user.permissions },
    env.JWT_ACCESS_SECRET,
    { expiresIn: "15m" },
  );
const refreshToken = (sessionId: string) =>
  jwt.sign({ sid: sessionId }, env.JWT_REFRESH_SECRET, {
    expiresIn: `${refreshDays}d`,
  });
export const refreshCookie = (value: string, expires: Date) => ({
  name: "refresh_token",
  value,
  options: {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/api/v1/auth",
    expires,
  },
});
async function audit(
  userId: string | undefined,
  action: AuditAction,
  module: string,
  entityId?: string,
  request?: Request,
) {
  await AppDataSource.getRepository(AuditLog).save({
    userId,
    action,
    module,
    entityType: module,
    entityId,
    ipAddress: request?.ip,
    userAgent: request?.get("user-agent"),
  });
}
export async function login(email: string, password: string, request: Request) {
  const userRepository = AppDataSource.getRepository(User);
  let user: User | null = null;
  for (const candidate of employeeLoginEmailCandidates(email)) {
    user = await userRepository.findOneBy({ email: candidate });
    if (user) break;
  }
  if (
    !user ||
    user.status !== RecordStatus.ACTIVE ||
    !(await bcrypt.compare(password, user.passwordHash))
  )
    throw new AppError(401, "Invalid email or password");
  const authUser = await getAuthUser(user.id);
  const expiresAt = new Date(Date.now() + refreshDays * 86_400_000);
  const session = await AppDataSource.getRepository(AuthSession).save({
    userId: user.id,
    tokenHash: hash(randomBytes(32).toString("hex")),
    expiresAt,
    ipAddress: request.ip,
    userAgent: request.get("user-agent"),
  });
  const token = refreshToken(session.id);
  session.tokenHash = hash(token);
  await AppDataSource.getRepository(AuthSession).save(session);
  await audit(user.id, AuditAction.LOGIN, "auth", user.id, request);
  return {
    accessToken: accessToken(authUser),
    refresh: refreshCookie(token, expiresAt),
    user: publicUser(user, authUser.roles, authUser.permissions),
  };
}
export async function refresh(token?: string, request?: Request) {
  if (!token) throw new AppError(401, "Refresh token missing");
  let payload: { sid: string };
  try {
    payload = jwt.verify(token, env.JWT_REFRESH_SECRET) as { sid: string };
  } catch {
    throw new AppError(401, "Refresh token invalid");
  }
  const session = await AppDataSource.getRepository(AuthSession).findOneBy({
    id: payload.sid,
    tokenHash: hash(token),
  });
  if (!session || session.revokedAt || session.expiresAt < new Date())
    throw new AppError(401, "Refresh token invalid");
  session.revokedAt = new Date();
  await AppDataSource.getRepository(AuthSession).save(session);
  const user = await getAuthUser(session.userId);
  const expiresAt = new Date(Date.now() + refreshDays * 86_400_000);
  const replacement = await AppDataSource.getRepository(AuthSession).save({
    userId: user.id,
    tokenHash: hash(randomBytes(32).toString("hex")),
    expiresAt,
    ipAddress: request?.ip,
    userAgent: request?.get("user-agent"),
  });
  const nextToken = refreshToken(replacement.id);
  replacement.tokenHash = hash(nextToken);
  await AppDataSource.getRepository(AuthSession).save(replacement);
  return {
    accessToken: accessToken(user),
    refresh: refreshCookie(nextToken, expiresAt),
    user,
  };
}
export async function logout(token?: string, request?: Request) {
  if (token) {
    try {
      const { sid } = jwt.verify(token, env.JWT_REFRESH_SECRET) as {
        sid: string;
      };
      await AppDataSource.getRepository(AuthSession).update(
        { id: sid },
        { revokedAt: new Date() },
      );
    } catch {
      /* cookie is cleared regardless */
    }
  }
  await audit(
    request?.auth?.id,
    AuditAction.LOGOUT,
    "auth",
    request?.auth?.id,
    request,
  );
}
export async function requestPasswordReset(email: string) {
  const user = await AppDataSource.getRepository(User).findOneBy({
    email: email.toLowerCase(),
  });
  if (!user || user.status !== RecordStatus.ACTIVE) return;
  if (!await isSuperAdmin(user.id)) return;
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD || !env.SMTP_FROM)
    throw new AppError(503, "Password reset email is not configured yet");
  await AppDataSource.getRepository(PasswordResetToken).update(
    { userId: user.id, usedAt: IsNull() },
    { usedAt: new Date() },
  );
  const raw = randomBytes(32).toString("base64url");
  await AppDataSource.getRepository(PasswordResetToken).save({
    userId: user.id,
    tokenHash: hash(raw),
    expiresAt: new Date(Date.now() + 60 * 60_000),
  });
  const url = `${env.FRONTEND_URL}/reset-password?token=${encodeURIComponent(raw)}`;
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
  });
  await transport.sendMail({
    from: env.SMTP_FROM,
    to: user.email,
    subject: "Reset your Kuvik CRM password",
    text: `Use this link within one hour to reset your password: ${url}`,
  });
}
export async function resetPassword(token: string, password: string) {
  const reset = await AppDataSource.getRepository(PasswordResetToken).findOneBy(
    { tokenHash: hash(token), usedAt: IsNull() },
  );
  if (!reset || reset.expiresAt < new Date())
    throw new AppError(400, "Reset link is invalid or expired");
  if (!await isSuperAdmin(reset.userId)) throw new AppError(403, 'Employee password resets must be performed by an admin');
  const passwordHash = await bcrypt.hash(password, 12);
  await AppDataSource.transaction(async (manager) => {
    await manager
      .getRepository(User)
      .update({ id: reset.userId }, { passwordHash });
    await manager
      .getRepository(PasswordResetToken)
      .update({ id: reset.id }, { usedAt: new Date() });
    await manager
      .getRepository(AuthSession)
      .update(
        { userId: reset.userId, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
  });
  await audit(reset.userId, AuditAction.UPDATE, "password_reset", reset.userId);
}

async function isSuperAdmin(userId: string) {
  const memberships = await AppDataSource.getRepository(UserRole).findBy({ userId });
  if (!memberships.length) return false;
  const roles = await AppDataSource.getRepository(Role).findBy({ id: In(memberships.map(item => item.roleId)), status: RecordStatus.ACTIVE });
  return roles.some(role => role.code === 'super_admin');
}

export async function changePassword(userId: string, currentPassword: string, input: { email: string; newEmail?: string; newPassword?: string }) {
  const users = AppDataSource.getRepository(User);
  const user = await users.findOneBy({ id: userId });
  if (!user || user.email.toLowerCase() !== input.email.trim().toLowerCase() || !(await bcrypt.compare(currentPassword, user.passwordHash))) throw new AppError(400, 'Email or current password is incorrect');
  const newEmail = input.newEmail?.trim().toLowerCase();
  if (newEmail === user.email.toLowerCase()) throw new AppError(400, 'Choose a different email');
  if (input.newPassword && currentPassword === input.newPassword) throw new AppError(400, 'Choose a different password');
  await AppDataSource.transaction(async manager => {
    if (newEmail) {
      const emailInUse = await manager.getRepository(User).createQueryBuilder('user').where('LOWER(user.email) = :email', { email: newEmail }).andWhere('user.id != :userId', { userId }).getExists();
      if (emailInUse) throw new AppError(409, 'Email is already in use');
    }
    await manager.getRepository(User).update({ id: userId }, {
      ...(newEmail ? { email: newEmail } : {}),
      ...(input.newPassword ? { passwordHash: await bcrypt.hash(input.newPassword, 12) } : {}),
    });
    await manager.getRepository(AuthSession).update({ userId, revokedAt: IsNull() }, { revokedAt: new Date() });
  });
  await audit(userId, AuditAction.UPDATE, 'credentials_change', userId);
}

export async function verifyCurrentPassword(userId: string, email: string, currentPassword: string) {
  const user = await AppDataSource.getRepository(User).findOneBy({ id: userId });
  if (!user || user.email.toLowerCase() !== email.trim().toLowerCase()) throw new AppError(400, 'Email must match the signed-in Admin account');
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw new AppError(400, 'Current password is incorrect');
}
