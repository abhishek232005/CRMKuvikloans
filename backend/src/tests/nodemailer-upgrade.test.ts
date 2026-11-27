import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createTransport, sendMail, repositories } = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
  repositories: {} as Record<string, Record<string, ReturnType<typeof vi.fn>>>,
}));

vi.mock('nodemailer', () => ({ default: { createTransport } }));
vi.mock('../config/data-source', () => ({
  AppDataSource: {
    getRepository: (entity: { name: string }) => repositories[entity.name],
  },
}));
vi.mock('../entities/access.entities', () => ({
  Permission: class Permission {},
  Role: class Role {},
  RolePermission: class RolePermission {},
  User: class User {},
  UserRole: class UserRole {},
}));
vi.mock('../entities/auth.entities', () => ({
  AuthSession: class AuthSession {},
  PasswordResetToken: class PasswordResetToken {},
}));
vi.mock('../entities/work-finance.entities', () => ({ AuditLog: class AuditLog {} }));

import { env } from '../config/env';
import { requestPasswordReset } from '../services/auth.service';

describe('Nodemailer 10 password reset compatibility', () => {
  const user = { id: 'user-1', email: 'admin@example.test', status: 'active' };

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(repositories, {
      User: { findOneBy: vi.fn().mockResolvedValue(user) },
      UserRole: { findBy: vi.fn().mockResolvedValue([{ roleId: 'role-1' }]) },
      Role: { findBy: vi.fn().mockResolvedValue([{ code: 'super_admin' }]) },
      PasswordResetToken: {
        update: vi.fn().mockResolvedValue({ affected: 1 }),
        save: vi.fn().mockResolvedValue({}),
      },
    });
    createTransport.mockReturnValue({ sendMail });
    sendMail.mockResolvedValue({ messageId: 'mock-message-id' });
  });

  it('keeps SMTP transport settings, reset template, and database recipient', async () => {
    await requestPasswordReset(user.email);

    expect(createTransport).toHaveBeenCalledWith({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: false,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
    });
    expect(sendMail).toHaveBeenCalledOnce();
    const message = sendMail.mock.calls[0][0];
    expect(message).toMatchObject({
      from: env.SMTP_FROM,
      to: user.email,
      subject: 'Reset your Kuvik CRM password',
    });
    const resetUrl = new URL(message.text.match(/https?:\/\/\S+/)?.[0]);
    expect(resetUrl.origin).toBe(env.FRONTEND_URL);
    expect(resetUrl.pathname).toBe('/reset-password');
    expect(resetUrl.searchParams.get('token')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
