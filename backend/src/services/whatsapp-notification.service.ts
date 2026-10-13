import { createHash } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { RecordStatus } from '../constants/enums';
import { AppDataSource } from '../config/data-source';
import { env } from '../config/env';
import { User, UserRole } from '../entities/access.entities';
import { AuditLog, WhatsAppNotificationLog, WhatsAppNotificationRecipient, WhatsAppNotificationStatus as Status } from '../entities/work-finance.entities';
import { normalizeConfiguredWhatsAppRecipients } from '../utils/whatsapp-number';
import { submitWhatsAppTemplate } from './whatsapp-cloud-api';

type EventInput = { module: 'Customer' | 'Lead' | 'Application'; entityId: string; action: string; performedById: string; customerName: string; audit: AuditLog; details?: Record<string, unknown> };
const safe = (value: unknown) => String(value ?? '').replace(/[\r\n]/g, ' ').slice(0, 300);

async function actorInfo(manager: EntityManager, id: string) {
  const actor = await manager.getRepository(User).findOne({ where: { id, status: RecordStatus.ACTIVE } });
  if (!actor) throw new Error('Authenticated actor is no longer active');
  const roleLinks = await manager.getRepository(UserRole).find({ where: { userId: id }, relations: { role: true } });
  const roles = roleLinks.map(link => link.role).filter(role => role?.status === RecordStatus.ACTIVE).map(role => role.name);
  return { actor, role: roles.join(', ') || 'User' };
}

async function recipients(manager: EntityManager) {
  const configured = await manager.getRepository(WhatsAppNotificationRecipient).find();
  return normalizeConfiguredWhatsAppRecipients(configured);
}

export async function queueWhatsAppEvent(manager: EntityManager, event: EventInput): Promise<void> {
  try {
    const [{ actor, role }, targets] = await Promise.all([actorInfo(manager, event.performedById), recipients(manager)]);
    const at = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' });
    const lines = [
      env.WHATSAPP_CRM_NAME, `${event.module} ${event.action}`, `ID: ${event.entityId}`,
      `Customer: ${safe(event.customerName)}`, `Performed By: ${safe(`${actor.firstName} ${actor.lastName ?? ''}`)} (${safe(role)})`, `Date/Time: ${at}`,
      ...Object.entries(event.details ?? {}).map(([key, value]) => `${safe(key)}: ${safe(value)}`),
    ];
    // The approved template should have one body variable; stay within Cloud API's
    // template text parameter limit while retaining the event's key identifiers.
    const message = lines.join('\n').slice(0, 900);
    const repo = manager.getRepository(WhatsAppNotificationLog);
    if (!targets.length) {
      const dedupeKey = createHash('sha256').update(`${event.module}|${event.entityId}|${event.audit.id}|no-recipient`).digest('hex');
      await repo.createQueryBuilder().insert().values({ module: event.module, entityId: event.entityId, action: event.action, performedById: actor.id, recipient: '', message, status: Status.FAILED, error: 'No active WhatsApp notification recipients are configured', dedupeKey }).orIgnore().execute();
      return;
    }
    await repo.createQueryBuilder().insert().values(targets.map(recipient => ({ module: event.module, entityId: event.entityId, action: event.action, performedById: actor.id, recipient, message, status: Status.PENDING, dedupeKey: createHash('sha256').update(`${event.module}|${event.entityId}|${event.audit.id}|${recipient}`).digest('hex') }))).orIgnore().execute();
  } catch (error) {
    // The outbox must not be allowed to roll back a valid CRM transaction.
    console.error('WhatsApp outbox enqueue failed', error);
  }
}

async function sendOne(item: WhatsAppNotificationLog): Promise<void> {
  const repository = AppDataSource.getRepository(WhatsAppNotificationLog);
  const result = await submitWhatsAppTemplate(item.recipient, item.message, {
    accessToken: env.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
    apiVersion: env.WHATSAPP_API_VERSION,
    templateName: env.WHATSAPP_TEMPLATE_NAME,
    templateLanguage: env.WHATSAPP_TEMPLATE_LANGUAGE,
  });
  if (result.kind === 'accepted') {
    await repository.update(item.id, { status: Status.SENT, whatsappMessageId: result.messageId, sentAt: new Date(), error: undefined, lockedUntil: null });
    return;
  }
  const mayRetry = result.kind === 'retry' && item.attemptCount < 5;
  await repository.update(item.id, {
    status: mayRetry ? Status.PENDING : Status.FAILED,
    error: result.error,
    nextAttemptAt: mayRetry ? new Date(Date.now() + (result.retryAfterMs ?? Math.min(300000, 10000 * item.attemptCount))) : null,
    lockedUntil: null,
  });
}

let timer: NodeJS.Timeout | undefined;
let busy = false;
export function startWhatsAppWorker(): void {
  if (timer) return;
  timer = setInterval(async () => {
    if (busy || !AppDataSource.isInitialized) return;
    busy = true;
    try {
      const repo = AppDataSource.getRepository(WhatsAppNotificationLog);
      const rows = await repo.createQueryBuilder('log')
        .where('log.status = :status', { status: Status.PENDING })
        .andWhere('(log.next_attempt_at IS NULL OR log.next_attempt_at <= NOW())')
        .andWhere('(log.locked_until IS NULL OR log.locked_until <= NOW())')
        .orderBy('log.created_at', 'ASC').take(20).getMany();
      for (const row of rows.filter(item => item.recipient)) {
        const claimed = await repo.createQueryBuilder().update().set({ lockedUntil: new Date(Date.now() + 60000), attemptCount: () => 'attempt_count + 1' }).where('id = :id AND status = :status AND (locked_until IS NULL OR locked_until < NOW())', { id: row.id, status: Status.PENDING }).execute();
        if (claimed.affected) await sendOne({ ...row, attemptCount: row.attemptCount + 1 });
      }
    } catch (error) { console.error('WhatsApp worker polling failed', error); }
    finally { busy = false; }
  }, env.WHATSAPP_WORKER_POLL_MS);
  timer.unref();
}
export function stopWhatsAppWorker(): void { if (timer) clearInterval(timer); timer = undefined; }
