export type WhatsAppTemplateConfig = {
  accessToken?: string;
  phoneNumberId?: string;
  apiVersion?: string;
  templateName?: string;
  templateLanguage?: string;
};

export type WhatsAppSubmission =
  | { kind: 'accepted'; messageId: string }
  | { kind: 'failed' | 'retry'; error: string; retryAfterMs?: number };

type MetaErrorPayload = {
  error?: {
    message?: string;
    error_user_msg?: string;
    error_user_title?: string;
    code?: number;
    error_subcode?: number;
    error_data?: { details?: string };
  };
};

function retryAfterMs(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

function templateLanguageCode(value?: string): string | undefined {
  const language = value?.trim() || 'en';
  // Do not guess the locale from display labels: Meta templates are keyed by the
  // exact approved locale, such as en or en_US.
  return /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) ? language : undefined;
}

function responseError(status: number, payload: MetaErrorPayload, token: string): string {
  const details = payload.error;
  const code = details?.code === undefined ? '' : ` code ${details.code}${details.error_subcode === undefined ? '' : `/${details.error_subcode}`}`;
  const message = ([details?.error_user_title, details?.error_user_msg, details?.message, details?.error_data?.details]
    .filter((part, index, all): part is string => Boolean(part) && all.indexOf(part) === index)
    .join(' — ') || 'No error details returned')
    .replaceAll(token, '[REDACTED]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/[\r\n\t]/g, ' ')
    .slice(0, 400);
  return `Meta API HTTP ${status}${code}: ${message}`;
}

/** Submit one approved template message. A 2xx response means accepted by Meta, not delivered. */
export async function submitWhatsAppTemplate(
  recipient: string,
  message: string,
  config: WhatsAppTemplateConfig,
  request: typeof fetch = fetch,
): Promise<WhatsAppSubmission> {
  if (!config.accessToken?.trim() || !config.phoneNumberId?.trim() || !config.templateName?.trim()) {
    return { kind: 'failed', error: 'WhatsApp configuration is incomplete (access token, phone number ID, and template name are required)' };
  }
  const languageCode = templateLanguageCode(config.templateLanguage);
  if (!languageCode) return { kind: 'failed', error: 'WHATSAPP_TEMPLATE_LANGUAGE must be the approved Meta locale code (for example, en or en_US)' };
  const version = config.apiVersion?.trim() || 'v23.0';
  const endpoint = `https://graph.facebook.com/${version}/${encodeURIComponent(config.phoneNumberId.trim())}/messages`;
  try {
    const response = await request(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.accessToken.trim()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'template',
        template: {
          name: config.templateName.trim(),
          language: { code: languageCode },
          components: [{ type: 'body', parameters: [{ type: 'text', text: message }] }],
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const payload = await response.json().catch(() => ({})) as MetaErrorPayload & { messages?: Array<{ id?: string }> };
    const messageId = payload.messages?.[0]?.id;
    if (response.ok && messageId) return { kind: 'accepted', messageId };
    const error = responseError(response.status, payload, config.accessToken);
    if (response.status === 429) return { kind: 'retry', error, retryAfterMs: retryAfterMs(response.headers.get('retry-after')) };
    return { kind: 'failed', error };
  } catch {
    // The provider may have accepted a request before a network timeout; do not resend automatically.
    return { kind: 'failed', error: 'WhatsApp request outcome is unknown; automatic retry suppressed' };
  }
}
