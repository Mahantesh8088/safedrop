import crypto from 'node:crypto';

export type WhatsAppProviderMode = 'meta' | 'twilio' | 'simulated';

export type WhatsAppDeliveryStatus =
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'simulated';

export interface WhatsAppPublicStatus {
  provider: WhatsAppProviderMode;
  live_enabled: boolean;
  configured: boolean;
  safe_test_recipient_configured: boolean;
  safe_test_recipient_masked: string | null;
  webhook_path: string;
  template_name: string | null;
  webhook_signature_enforced: boolean;
}

export interface SendWhatsAppRequest {
  toPhone: string;
  bodyText: string;
  orderId: string;
  customerName: string;
  isPrepaidRequest?: boolean;
  payableAmountInr?: number;
  orderValueInr?: number;
  fetchImpl?: typeof fetch;
}

export interface SendWhatsAppResult {
  provider: WhatsAppProviderMode;
  is_simulated: boolean;
  delivery_status: WhatsAppDeliveryStatus;
  provider_message_id: string;
  recipient_phone_masked: string;
  error_message?: string;
}

export interface ParsedWebhookStatusEvent {
  kind: 'status';
  provider: 'meta' | 'twilio';
  providerMessageId: string;
  status: WhatsAppDeliveryStatus;
  raw: unknown;
}

export interface ParsedWebhookReplyEvent {
  kind: 'reply';
  provider: 'meta' | 'twilio';
  fromPhoneDigits: string;
  replyText: string;
  parsedDecision: 'confirmed' | 'declined' | 'unknown';
  referencedOrderId: string | null;
  providerMessageId?: string;
  raw: unknown;
}

export type ParsedWebhookEvent = ParsedWebhookStatusEvent | ParsedWebhookReplyEvent;

/**
 * Normalizes an Indian or E.164 phone string into digits-only international format (e.g. 919820451290).
 */
export function normalizeWhatsAppPhone(phone: string): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function maskPhoneNumber(phone: string): string {
  const digits = normalizeWhatsAppPhone(phone);
  if (digits.length < 4) return 'Masked';
  return `+${digits.slice(0, 2)} ******${digits.slice(-4)}`;
}

export function getWhatsAppProviderMode(): WhatsAppProviderMode {
  const explicit = process.env.WHATSAPP_PROVIDER?.trim().toLowerCase();
  if (explicit === 'meta') return isMetaConfigured() ? 'meta' : 'simulated';
  if (explicit === 'twilio') return isTwilioConfigured() ? 'twilio' : 'simulated';
  if (explicit === 'simulated') return 'simulated';

  if (isMetaConfigured()) return 'meta';
  if (isTwilioConfigured()) return 'twilio';
  return 'simulated';
}

export function isMetaConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() &&
      process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
  );
}

export function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_WHATSAPP_FROM?.trim()
  );
}

export function getSafeTestRecipient(): string | null {
  const raw = process.env.WHATSAPP_SAFE_TEST_RECIPIENT?.trim();
  if (!raw) return null;
  const norm = normalizeWhatsAppPhone(raw);
  return norm.length >= 10 ? norm : null;
}

export function getWhatsAppPublicStatus(): WhatsAppPublicStatus {
  const provider = getWhatsAppProviderMode();
  const safeTest = getSafeTestRecipient();
  const liveEnabled = provider !== 'simulated';

  return {
    provider,
    live_enabled: liveEnabled,
    configured: liveEnabled,
    safe_test_recipient_configured: Boolean(safeTest),
    safe_test_recipient_masked: safeTest ? maskPhoneNumber(safeTest) : null,
    webhook_path: '/api/webhooks/whatsapp',
    template_name: process.env.WHATSAPP_TEMPLATE_NAME?.trim() || null,
    webhook_signature_enforced:
      provider === 'meta'
        ? Boolean(process.env.WHATSAPP_APP_SECRET?.trim())
        : provider === 'twilio'
          ? Boolean(process.env.TWILIO_AUTH_TOKEN?.trim())
          : false,
  };
}

/**
 * Resolves the safe recipient phone number for an order.
 * Prevents live WhatsApp sends to random phone numbers on synthetic demo orders unless
 * WHATSAPP_SAFE_TEST_RECIPIENT or an explicit overridePhone is configured.
 */
export function resolveSafeRecipientPhone(params: {
  orderPhone: string;
  isSynthetic: boolean;
  overridePhone?: string;
  provider?: WhatsAppProviderMode;
}): {
  ok: true;
  recipientDigits: string;
  routedToTestRecipient: boolean;
} | {
  ok: false;
  code: string;
  message: string;
} {
  const provider = params.provider ?? getWhatsAppProviderMode();
  const explicitOverride = params.overridePhone ? normalizeWhatsAppPhone(params.overridePhone) : '';

  if (explicitOverride) {
    if (explicitOverride.length < 10) {
      return {
        ok: false,
        code: 'INVALID_RECIPIENT_PHONE',
        message: 'Override WhatsApp phone number must contain at least 10 digits.',
      };
    }
    return {
      ok: true,
      recipientDigits: explicitOverride,
      routedToTestRecipient: true,
    };
  }

  if (params.isSynthetic && provider !== 'simulated') {
    const safeTest = getSafeTestRecipient();
    if (!safeTest) {
      return {
        ok: false,
        code: 'SYNTHETIC_PHONE_BLOCKED',
        message:
          'Safety block: synthetic demo orders have generated phone numbers. Set WHATSAPP_SAFE_TEST_RECIPIENT in .env or enter a Test WhatsApp Number in the UI to send a live test message safely.',
      };
    }
    return {
      ok: true,
      recipientDigits: safeTest,
      routedToTestRecipient: true,
    };
  }

  const normalized = normalizeWhatsAppPhone(params.orderPhone);
  if (normalized.length < 10) {
    return {
      ok: false,
      code: 'INVALID_RECIPIENT_PHONE',
      message: 'Customer phone number is missing or invalid for WhatsApp delivery.',
    };
  }

  return {
    ok: true,
    recipientDigits: normalized,
    routedToTestRecipient: false,
  };
}

export async function sendWhatsAppMessage(
  req: SendWhatsAppRequest
): Promise<SendWhatsAppResult> {
  const provider = getWhatsAppProviderMode();
  const toDigits = normalizeWhatsAppPhone(req.toPhone);
  const fetchFn = req.fetchImpl ?? fetch;

  if (provider === 'simulated') {
    return {
      provider: 'simulated',
      is_simulated: true,
      delivery_status: 'simulated',
      provider_message_id: `sim_${crypto.randomBytes(6).toString('hex')}`,
      recipient_phone_masked: maskPhoneNumber(toDigits || req.toPhone),
    };
  }

  if (provider === 'meta') {
    const token = process.env.WHATSAPP_ACCESS_TOKEN!.trim();
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID!.trim();
    const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || 'v21.0';
    const templateName = process.env.WHATSAPP_TEMPLATE_NAME?.trim();
    const templateLang = process.env.WHATSAPP_TEMPLATE_LANG?.trim() || 'en';

    const endpoint = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;

    const payload = templateName
      ? {
          messaging_product: 'whatsapp',
          to: toDigits,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLang },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: req.customerName },
                  { type: 'text', text: req.orderId },
                  {
                    type: 'text',
                    text: `₹${Math.round(req.payableAmountInr ?? req.orderValueInr ?? 0).toLocaleString('en-IN')}`,
                  },
                ],
              },
            ],
          },
        }
      : {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toDigits,
          type: 'interactive',
          interactive: {
            type: 'button',
            body: { text: req.bodyText.slice(0, 1024) },
            action: {
              buttons: [
                {
                  type: 'reply',
                  reply: {
                    id: `CONFIRM_${req.orderId}`,
                    title: 'Confirm Order',
                  },
                },
                {
                  type: 'reply',
                  reply: {
                    id: `CANCEL_${req.orderId}`,
                    title: 'Cancel Order',
                  },
                },
              ],
            },
          },
        };

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string; code?: number };
    };

    if (!res.ok) {
      throw new Error(
        `META_WHATSAPP_ERROR: ${json.error?.message ?? `HTTP ${res.status} from Meta Graph API`}`
      );
    }

    const msgId = json.messages?.[0]?.id || `wamid_${crypto.randomBytes(8).toString('hex')}`;
    return {
      provider: 'meta',
      is_simulated: false,
      delivery_status: 'sent',
      provider_message_id: msgId,
      recipient_phone_masked: maskPhoneNumber(toDigits),
    };
  }

  // Twilio WhatsApp REST API
  const accountSid = process.env.TWILIO_ACCOUNT_SID!.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN!.trim();
  const fromRaw = process.env.TWILIO_WHATSAPP_FROM!.trim();
  const fromFormatted = fromRaw.startsWith('whatsapp:') ? fromRaw : `whatsapp:+${normalizeWhatsAppPhone(fromRaw)}`;
  const toFormatted = `whatsapp:+${toDigits}`;

  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
  const contentSid = process.env.TWILIO_CONTENT_SID?.trim();
  const amountDisplay = `₹${Math.round(req.payableAmountInr ?? req.orderValueInr ?? 0).toLocaleString('en-IN')}`;
  const formBody = contentSid
    ? new URLSearchParams({
        From: fromFormatted,
        To: toFormatted,
        ContentSid: contentSid,
        ContentVariables: JSON.stringify({
          '1': `${req.orderId} (${req.customerName})`,
          '2': amountDisplay,
        }),
      })
    : new URLSearchParams({
        From: fromFormatted,
        To: toFormatted,
        Body: req.bodyText,
      });

  const authHeader = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authHeader}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: formBody.toString(),
  });

  const json = (await res.json().catch(() => ({}))) as {
    sid?: string;
    status?: string;
    code?: number;
    message?: string;
  };

  if (!res.ok) {
    const hint =
      json.code === 21654 || String(json.message ?? '').includes('ContentSid')
        ? ' Set TWILIO_CONTENT_SID="HX..." in .env using a Content Template SID from Twilio Console → Messaging → Try it out → Send a WhatsApp message.'
        : '';
    throw new Error(
      `TWILIO_WHATSAPP_ERROR: ${json.message ?? `HTTP ${res.status} from Twilio API`}${hint}`
    );
  }

  return {
    provider: 'twilio',
    is_simulated: false,
    delivery_status: json.status === 'queued' ? 'queued' : 'sent',
    provider_message_id: json.sid || `SM${crypto.randomBytes(8).toString('hex')}`,
    recipient_phone_masked: maskPhoneNumber(toDigits),
  };
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const providedHex = signatureHeader.slice('sha256='.length).trim();
  const expectedHex = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');

  const a = Buffer.from(providedHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyTwilioWebhookSignature(
  fullUrl: string,
  params: Record<string, string>,
  signatureHeader: string | undefined,
  authToken: string
): boolean {
  if (!signatureHeader) return false;
  const sortedKeys = Object.keys(params).sort();
  let data = fullUrl;
  for (const k of sortedKeys) {
    data += k + (params[k] ?? '');
  }
  const expectedB64 = crypto
    .createHmac('sha1', authToken)
    .update(data)
    .digest('base64');

  const a = Buffer.from(signatureHeader.trim());
  const b = Buffer.from(expectedB64);
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function interpretCustomerReply(text: string): {
  decision: 'confirmed' | 'declined' | 'unknown';
  orderId: string | null;
} {
  const trimmed = String(text ?? '').trim();
  const upper = trimmed.toUpperCase();
  const orderMatch = /\b(SD-(?:IMP-)?[A-Z0-9-]{3,20})\b/i.exec(trimmed);
  const orderId = orderMatch ? orderMatch[1].toUpperCase() : null;

  if (
    upper.startsWith('CONFIRM_') ||
    /\b(CONFIRM|CONFIRMED|YES|OK|PROCEED|APPROVE|ACCEPT)\b/.test(upper)
  ) {
    return { decision: 'confirmed', orderId };
  }
  if (
    upper.startsWith('CANCEL_') ||
    /\b(CANCEL|CANCELLED|DECLINE|DECLINED|NO|REJECT|STOP)\b/.test(upper)
  ) {
    return { decision: 'declined', orderId };
  }
  return { decision: 'unknown', orderId };
}

function mapProviderStatus(rawStatus: string): WhatsAppDeliveryStatus {
  const s = rawStatus.toLowerCase();
  if (s === 'delivered') return 'delivered';
  if (s === 'read') return 'read';
  if (s === 'failed' || s === 'undelivered') return 'failed';
  if (s === 'queued' || s === 'accepted') return 'queued';
  return 'sent';
}

/**
 * Parses incoming webhook payloads from both Meta WhatsApp Cloud API and Twilio WhatsApp.
 */
export function parseWhatsAppWebhookEvents(body: Record<string, unknown>): ParsedWebhookEvent[] {
  const events: ParsedWebhookEvent[] = [];

  // 1. Meta WhatsApp Cloud API webhook payload
  if (Array.isArray(body.entry)) {
    for (const entry of body.entry as Record<string, unknown>[]) {
      const changes = Array.isArray(entry.changes)
        ? (entry.changes as Record<string, unknown>[])
        : [];
      for (const ch of changes) {
        const val = (ch.value ?? {}) as Record<string, unknown>;

        const statuses = Array.isArray(val.statuses)
          ? (val.statuses as Record<string, unknown>[])
          : [];
        for (const st of statuses) {
          if (typeof st.id === 'string' && typeof st.status === 'string') {
            events.push({
              kind: 'status',
              provider: 'meta',
              providerMessageId: st.id,
              status: mapProviderStatus(st.status),
              raw: st,
            });
          }
        }

        const messages = Array.isArray(val.messages)
          ? (val.messages as Record<string, unknown>[])
          : [];
        for (const msg of messages) {
          const fromDigits = normalizeWhatsAppPhone(String(msg.from ?? ''));
          let replyText = '';
          if (msg.type === 'text') {
            replyText = String((msg.text as { body?: string } | undefined)?.body ?? '');
          } else if (msg.type === 'button') {
            const btn = msg.button as { payload?: string; text?: string } | undefined;
            replyText = String(btn?.payload || btn?.text || '');
          } else if (msg.type === 'interactive') {
            const inter = msg.interactive as {
              button_reply?: { id?: string; title?: string };
              list_reply?: { id?: string; title?: string };
            } | undefined;
            replyText = String(
              inter?.button_reply?.id ||
                inter?.button_reply?.title ||
                inter?.list_reply?.id ||
                inter?.list_reply?.title ||
                ''
            );
          }

          if (fromDigits && replyText) {
            const interp = interpretCustomerReply(replyText);
            events.push({
              kind: 'reply',
              provider: 'meta',
              fromPhoneDigits: fromDigits,
              replyText,
              parsedDecision: interp.decision,
              referencedOrderId: interp.orderId,
              providerMessageId: typeof msg.id === 'string' ? msg.id : undefined,
              raw: msg,
            });
          }
        }
      }
    }
    return events;
  }

  // 2. Twilio WhatsApp webhook payload (MessageSid + MessageStatus or From + Body)
  if (typeof body.MessageSid === 'string' || typeof body.SmsSid === 'string') {
    const sid = String(body.MessageSid ?? body.SmsSid ?? '');
    if (typeof body.MessageStatus === 'string' && !body.Body) {
      events.push({
        kind: 'status',
        provider: 'twilio',
        providerMessageId: sid,
        status: mapProviderStatus(body.MessageStatus),
        raw: body,
      });
    } else if (typeof body.Body === 'string' && typeof body.From === 'string') {
      const fromDigits = normalizeWhatsAppPhone(body.From);
      const replyText = body.Body;
      const interp = interpretCustomerReply(replyText);
      events.push({
        kind: 'reply',
        provider: 'twilio',
        fromPhoneDigits: fromDigits,
        replyText,
        parsedDecision: interp.decision,
        referencedOrderId: interp.orderId,
        providerMessageId: sid || undefined,
        raw: body,
      });
    }
  }

  return events;
}
