import { beforeEach, describe, expect, it, vi } from 'vitest';

const submit = vi.hoisted(() => vi.fn());
const findRecipients = vi.hoisted(() => vi.fn());
const saveLog = vi.hoisted(() => vi.fn());
const updateLog = vi.hoisted(() => vi.fn());
vi.mock('../services/whatsapp-cloud-api', () => ({ submitWhatsAppTemplate: submit }));
vi.mock('../config/data-source', () => ({ AppDataSource: { getRepository: () => ({ find: findRecipients, save: saveLog, update: updateLog }) } }));
vi.mock('../entities/work-finance.entities', () => ({
  WhatsAppNotificationLog: class WhatsAppNotificationLog {},
  WhatsAppNotificationRecipient: class WhatsAppNotificationRecipient {},
  WhatsAppNotificationStatus: { PENDING: 'PENDING', SENT: 'SENT', FAILED: 'FAILED' },
}));

import { sendWhatsAppTest } from '../controllers/whatsapp-test.controller';

async function invoke() {
  const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const next = vi.fn();
  const req = { auth: { id: 'admin-id', roles: ['master_admin'] } };
  await (sendWhatsAppTest as unknown as (req: unknown, res: unknown, next: unknown) => Promise<void>)(req, response, next);
  return { response, next };
}

describe('admin WhatsApp test send', () => {
  beforeEach(() => {
    submit.mockReset();
    findRecipients.mockReset().mockResolvedValue([
      { phoneE164: '+1 202-555-0144', isActive: true },
      { phoneE164: '+1 202-555-0166', isActive: true },
    ]);
    saveLog.mockReset().mockImplementation(async (_input: unknown) => ({ id: `log-${saveLog.mock.calls.length}` }));
    updateLog.mockReset().mockResolvedValue({ affected: 1 });
  });

  it('sends to configured recipients, logs outcomes, and reports acceptance without claiming delivery', async () => {
    submit.mockResolvedValueOnce({ kind: 'accepted', messageId: 'wamid.test' })
      .mockResolvedValueOnce({ kind: 'failed', error: 'Meta API HTTP 400: test rejection' });
    const { response, next } = await invoke();

    expect(submit.mock.calls.map(call => call[0])).toEqual(['12025550144', '12025550166']);
    expect(saveLog).toHaveBeenCalledTimes(2);
    expect(updateLog).toHaveBeenCalledTimes(2);
    expect(response.status).toHaveBeenCalledWith(207);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      success: false,
      message: expect.stringContaining('delivery requires WhatsApp status confirmation'),
      data: [
        expect.objectContaining({ status: 'ACCEPTED', whatsappMessageId: 'wamid.test', deliveryConfirmed: false }),
        expect.objectContaining({ status: 'FAILED', error: 'Meta API HTTP 400: test rejection', deliveryConfirmed: false }),
      ],
    }));
    expect(next).not.toHaveBeenCalled();
  });

  it('does not send when no active recipients are configured', async () => {
    findRecipients.mockResolvedValue([]);
    const { next } = await invoke();
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409, message: 'No active WhatsApp notification recipients are configured' });
    expect(submit).not.toHaveBeenCalled();
  });
});
