import { describe, expect, it, vi } from 'vitest';
import { submitWhatsAppTemplate } from '../services/whatsapp-cloud-api';
import { normalizeWhatsAppNumber, normalizeConfiguredWhatsAppRecipients } from '../utils/whatsapp-number';

describe('WhatsApp recipient normalization', () => {
  it('normalizes punctuation while preserving the country code digits', () => {
    expect(normalizeWhatsAppNumber('+1 202-555-0144')).toBe('12025550144');
  });

  it('rejects missing, short, and invalid leading-zero numbers', () => {
    expect(normalizeWhatsAppNumber(undefined)).toBeUndefined();
    expect(normalizeWhatsAppNumber('12345')).toBeUndefined();
    expect(normalizeWhatsAppNumber('0123456789')).toBeUndefined();
  });

  it('normalizes, deduplicates, and excludes inactive configured recipients', () => {
    const recipients = normalizeConfiguredWhatsAppRecipients([
      { phoneE164: '+1 202-555-0144', isActive: true },
      { phoneE164: '12025550144', isActive: true },
      { phoneE164: '+1 202-555-0166', isActive: false },
      { phoneE164: '12345', isActive: true },
    ]);
    expect(recipients).toEqual(['12025550144']);
  });
});

describe('WhatsApp Cloud API template submission', () => {
  const config = { accessToken: 'test-secret-token', phoneNumberId: 'test-phone-id', apiVersion: 'v23.0', templateName: 'crm_notice', templateLanguage: 'en' };

  it('sends the configured template with one body parameter and returns Meta acceptance ID', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ messages: [{ id: 'wamid.test' }] }), { status: 200 }));
    const result = await submitWhatsAppTemplate('12025550144', 'Customer Created\nExample', config, request);
    expect(result).toEqual({ kind: 'accepted', messageId: 'wamid.test' });
    expect(request).toHaveBeenCalledOnce();
    const [url, init] = request.mock.calls[0];
    expect(String(url)).toBe('https://graph.facebook.com/v23.0/test-phone-id/messages');
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer test-secret-token');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      messaging_product: 'whatsapp', to: '12025550144', type: 'template',
      template: { name: 'crm_notice', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Customer Created\nExample' }] }] },
    });
  });

  it('rejects a display-language label instead of guessing the approved template locale', async () => {
    const request = vi.fn<typeof fetch>();
    expect(await submitWhatsAppTemplate('12025550144', 'Message', { ...config, templateLanguage: 'English' }, request)).toMatchObject({ kind: 'failed', error: expect.stringContaining('approved Meta locale code') });
    expect(request).not.toHaveBeenCalled();
  });

  it('stores a sanitized Meta rejection without leaking the access token', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Invalid token test-secret-token', code: 190, error_subcode: 123 } }), { status: 400 }));
    const result = await submitWhatsAppTemplate('12025550144', 'Message', config, request);
    expect(result.kind).toBe('failed');
    if (result.kind === 'accepted') throw new Error('Unexpected acceptance');
    expect(result.error).toContain('HTTP 400');
    expect(result.error).toContain('190/123');
    expect(result.error).toContain('[REDACTED]');
    expect(result.error).not.toContain(config.accessToken);
  });

  it('preserves Meta error_data details for future failed-send diagnosis', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Invalid parameter', code: 100, error_data: { details: 'Recipient is not eligible' } } }), { status: 400 }));
    const result = await submitWhatsAppTemplate('12025550144', 'Message', config, request);
    expect(result).toMatchObject({ kind: 'failed', error: expect.stringContaining('Recipient is not eligible') });
  });

  it('retries only explicit 429 rejections and honors Retry-After', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 429, headers: { 'retry-after': '3' } }));
    expect(await submitWhatsAppTemplate('12025550144', 'Message', config, request)).toMatchObject({ kind: 'retry', retryAfterMs: 3000 });
  });

  it('fails safely on ambiguous network outcomes and incomplete configuration', async () => {
    const timeout = vi.fn<typeof fetch>().mockRejectedValue(new Error('network timeout'));
    expect(await submitWhatsAppTemplate('12025550144', 'Message', config, timeout)).toMatchObject({ kind: 'failed', error: expect.stringContaining('outcome is unknown') });
    const noRequest = vi.fn<typeof fetch>();
    expect(await submitWhatsAppTemplate('12025550144', 'Message', { ...config, accessToken: '' }, noRequest)).toMatchObject({ kind: 'failed', error: expect.stringContaining('configuration is incomplete') });
    expect(noRequest).not.toHaveBeenCalled();
  });
});
