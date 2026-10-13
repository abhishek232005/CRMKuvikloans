import { createHash, randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { env } from '../config/env';
import { AppDataSource } from '../config/data-source';
import { WhatsAppNotificationLog, WhatsAppNotificationRecipient, WhatsAppNotificationStatus } from '../entities/work-finance.entities';
import { AppError } from '../middleware/error-handler';
import { submitWhatsAppTemplate } from '../services/whatsapp-cloud-api';
import { normalizeConfiguredWhatsAppRecipients } from '../utils/whatsapp-number';

export const sendWhatsAppTest: RequestHandler = async (req, res, next) => {
  try {
    if (!req.auth) throw new AppError(401, 'Authentication required');

    const actorRole = req.auth.roles.find(role => role === 'super_admin' || role === 'master_admin')!;
    const requestedAt = new Date().toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium',
    });
    const message = `${env.WHATSAPP_CRM_NAME}\nWhatsApp test message\nRequested by: ${actorRole}\nDate/Time: ${requestedAt}`;
    const configured = await AppDataSource.getRepository(WhatsAppNotificationRecipient).find();
    const recipients = normalizeConfiguredWhatsAppRecipients(configured);
    if (!recipients.length) throw new AppError(409, 'No active WhatsApp notification recipients are configured');
    const logRepository = AppDataSource.getRepository(WhatsAppNotificationLog);
    const results = [];
    for (const recipient of recipients) {
      const eventId = randomUUID();
      const log = await logRepository.save({
        module: 'WhatsApp', entityId: eventId, action: 'Test Message', performedById: req.auth.id,
        recipient, message, status: WhatsAppNotificationStatus.PENDING, attemptCount: 1,
        dedupeKey: createHash('sha256').update(`whatsapp-test|${eventId}|${recipient}`).digest('hex'),
      });
      const result = await submitWhatsAppTemplate(recipient, message, {
        accessToken: env.WHATSAPP_ACCESS_TOKEN,
        phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
        apiVersion: env.WHATSAPP_API_VERSION,
        templateName: env.WHATSAPP_TEMPLATE_NAME,
        templateLanguage: env.WHATSAPP_TEMPLATE_LANGUAGE,
      });
      if (result.kind === 'accepted') {
        await logRepository.update(log.id, { status: WhatsAppNotificationStatus.SENT, whatsappMessageId: result.messageId, sentAt: new Date(), lockedUntil: null });
        results.push({ recipient: `••••${recipient.slice(-4)}`, status: 'ACCEPTED', whatsappMessageId: result.messageId, deliveryConfirmed: false });
      } else {
        await logRepository.update(log.id, { status: WhatsAppNotificationStatus.FAILED, error: result.error, lockedUntil: null });
        results.push({ recipient: `••••${recipient.slice(-4)}`, status: 'FAILED', error: result.error, deliveryConfirmed: false });
      }
    }
    const allAccepted = results.every(result => result.status === 'ACCEPTED');
    res.status(allAccepted ? 200 : 207).json({ success: allAccepted, message: 'ACCEPTED means Meta accepted the request; delivery requires WhatsApp status confirmation.', data: results });
  } catch (error) { next(error); }
};
