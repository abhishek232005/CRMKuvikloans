import type { RequestHandler } from 'express';
import { z } from 'zod';
import { AppDataSource } from '../config/data-source';
import { AuditAction } from '../constants/enums';
import { WhatsAppNotificationRecipient, AuditLog } from '../entities/work-finance.entities';
import { AppError } from '../middleware/error-handler';
import { normalizeWhatsAppNumber } from '../utils/whatsapp-number';

const recipientInput = z.object({ phoneNumber: z.string().trim().min(8).max(30) });

export const listWhatsAppRecipients: RequestHandler = async (_req, res, next) => {
  try {
    const rows = await AppDataSource.getRepository(WhatsAppNotificationRecipient).find({ order: { createdAt: 'ASC' } });
    res.json({ success: true, data: rows.map(row => ({ id: row.id, phoneNumber: row.phoneE164, isActive: row.isActive, createdAt: row.createdAt })) });
  } catch (error) { next(error); }
};

export const addWhatsAppRecipient: RequestHandler = async (req, res, next) => {
  try {
    const input = recipientInput.parse(req.body);
    const normalizedNumber = normalizeWhatsAppNumber(input.phoneNumber);
    if (!normalizedNumber) throw new AppError(400, 'Enter a valid international phone number');
    const phoneE164 = `+${normalizedNumber}`;
    const repository = AppDataSource.getRepository(WhatsAppNotificationRecipient);
    let recipient = await repository.findOneBy({ phoneE164 });
    const oldValue = recipient ? { phoneNumber: recipient.phoneE164, isActive: recipient.isActive } : undefined;
    if (recipient) {
      recipient.isActive = true;
    } else {
      recipient = repository.create({ phoneE164, isActive: true });
    }
    try {
      recipient = await repository.save(recipient);
    } catch (error) {
      // A concurrent admin add can win the unique key; re-enable that row rather
      // than creating a duplicate recipient or failing a valid request.
      const duplicate = await repository.findOneBy({ phoneE164 });
      if (!duplicate) throw error;
      duplicate.isActive = true; 
      recipient = await repository.save(duplicate);
    }
    await AppDataSource.getRepository(AuditLog).save({
      userId: req.auth!.id,
      action: oldValue ? AuditAction.UPDATE : AuditAction.CREATE,
      module: 'whatsapp', entityType: 'WhatsAppNotificationRecipient', entityId: recipient.id,
      ...(oldValue ? { oldValue } : {}), newValue: { phoneNumber: phoneE164, isActive: true },
    });
    res.status(oldValue ? 200 : 201).json({ success: true, data: { id: recipient.id, phoneNumber: recipient.phoneE164, isActive: recipient.isActive } });
  } catch (error) { next(error); }
};

export const disableWhatsAppRecipient: RequestHandler = async (req, res, next) => {
  try {
    const id = z.string().uuid().parse(req.params.id);
    const repository = AppDataSource.getRepository(WhatsAppNotificationRecipient);
    const recipient = await repository.findOneBy({ id });
    if (!recipient) throw new AppError(404, 'WhatsApp recipient not found');
    if (recipient.isActive) {
      recipient.isActive = false;
      await repository.save(recipient);
      await AppDataSource.getRepository(AuditLog).save({
        userId: req.auth!.id, action: AuditAction.DELETE, module: 'whatsapp',
        entityType: 'WhatsAppNotificationRecipient', entityId: recipient.id,
        oldValue: { phoneNumber: recipient.phoneE164, isActive: true }, newValue: { isActive: false },
      });
    }
    res.json({ success: true, data: { id: recipient.id, phoneNumber: recipient.phoneE164, isActive: false } });
  } catch (error) { next(error); }
};
