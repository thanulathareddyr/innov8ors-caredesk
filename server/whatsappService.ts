import crypto from 'crypto';
import type { WhatsAppConfirmation, WhatsAppIntegrationStatus } from '../src/types/caredesk.ts';

export interface WhatsAppSendResult {
  sent: boolean;
  deliveryMode: 'meta_cloud_api' | 'not_configured' | 'failed';
  metaMessageId?: string;
  error?: string;
}

export interface WhatsAppInboundMessage {
  fromPhone: string;
  senderName: string;
  text: string;
  metaMessageId: string;
  buttonReplyId?: string;
}

export function getWhatsAppConfig() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim() || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim() || '';
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() || '';
  const graphVersion = (process.env.WHATSAPP_GRAPH_VERSION?.trim() || 'v21.0').replace(/[^a-zA-Z0-9.]/g, '');

  return {
    accessToken,
    phoneNumberId,
    verifyToken,
    appSecret,
    graphVersion: /^v\d+\.\d+$/.test(graphVersion) ? graphVersion : 'v21.0',
    configured: Boolean(accessToken && phoneNumberId),
  };
}

export function getWhatsAppIntegrationStatus(): WhatsAppIntegrationStatus {
  const cfg = getWhatsAppConfig();
  return {
    configured: cfg.configured,
    phoneNumberIdConfigured: Boolean(cfg.phoneNumberId),
    accessTokenConfigured: Boolean(cfg.accessToken),
    verifyTokenConfigured: Boolean(cfg.verifyToken),
    appSecretConfigured: Boolean(cfg.appSecret),
    graphVersion: cfg.graphVersion,
    webhookPath: '/api/whatsapp/webhook',
  };
}

export function maskPhoneNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 4) return '+91 •••• ••';
  const cc = digits.length > 10 ? `+${digits.slice(0, digits.length - 10)} ` : '+91 ';
  const local = digits.slice(-10);
  return `${cc}${local.slice(0, 2)}••• •••${local.slice(-2)}`;
}

export function sanitizeRecipientPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 15);
  // Auto-normalize 10-digit Indian mobile numbers (e.g. 9876543210 -> 919876543210)
  if (digits.length === 10) {
    return `91${digits}`;
  }
  // Auto-normalize 0-prefixed 10-digit numbers (e.g. 09876543210 -> 919876543210)
  if (digits.length === 11 && digits.startsWith('0')) {
    return `91${digits.slice(1)}`;
  }
  return digits;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyWebhookChallenge(
  mode: unknown,
  token: unknown,
  challenge: unknown
): { ok: boolean; challenge?: string } {
  const { verifyToken } = getWhatsAppConfig();
  if (!verifyToken) return { ok: false };
  if (mode === 'subscribe' && typeof token === 'string' && typeof challenge === 'string') {
    if (safeEqual(token, verifyToken)) {
      return { ok: true, challenge };
    }
  }
  return { ok: false };
}

export function verifyMetaSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined): boolean {
  const { appSecret } = getWhatsAppConfig();
  // Require HMAC verification whenever WHATSAPP_APP_SECRET is configured
  if (!appSecret) return true;
  if (!rawBody || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return safeEqual(signatureHeader, expected);
}

export function extractInboundWhatsAppMessages(payload: unknown): WhatsAppInboundMessage[] {
  const results: WhatsAppInboundMessage[] = [];
  if (!payload || typeof payload !== 'object') return results;

  const entries = (payload as { entry?: unknown[] }).entry;
  if (!Array.isArray(entries)) return results;

  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] }).changes;
    if (!Array.isArray(changes)) continue;

    for (const change of changes) {
      const value = (change as { value?: Record<string, unknown> }).value;
      if (!value || typeof value !== 'object') continue;

      const contacts = Array.isArray(value.contacts)
        ? (value.contacts as Array<{ wa_id?: string; profile?: { name?: string } }>)
        : [];
      const contactNameMap = new Map<string, string>();
      for (const c of contacts) {
        if (c.wa_id && c.profile?.name) {
          contactNameMap.set(c.wa_id, c.profile.name.slice(0, 60));
        }
      }

      const messages = Array.isArray(value.messages)
        ? (value.messages as Array<Record<string, unknown>>)
        : [];

      for (const msg of messages) {
        const from = typeof msg.from === 'string' ? sanitizeRecipientPhone(msg.from) : '';
        const metaMessageId = typeof msg.id === 'string' ? msg.id : `wa-${Date.now()}`;
        if (!from) continue;

        let text = '';
        let buttonReplyId: string | undefined;
        const msgType = typeof msg.type === 'string' ? msg.type : '';

        if (msgType === 'text') {
          const body = (msg.text as { body?: unknown } | undefined)?.body;
          text = typeof body === 'string' ? body.trim() : '';
        } else if (msgType === 'interactive') {
          const interactive = msg.interactive as {
            button_reply?: { id?: string; title?: string };
            list_reply?: { id?: string; title?: string };
          };
          buttonReplyId = interactive?.button_reply?.id || interactive?.list_reply?.id;
          text =
            interactive?.button_reply?.title ||
            interactive?.list_reply?.title ||
            buttonReplyId ||
            '';
        } else if (msgType === 'button') {
          const btn = msg.button as { text?: string; payload?: string } | undefined;
          buttonReplyId = btn?.payload;
          text = btn?.text || btn?.payload || '';
        }

        if (!text) continue;

        results.push({
          fromPhone: from,
          senderName: contactNameMap.get(from) || `Patient ${from.slice(-4)}`,
          text: text.slice(0, 1000),
          metaMessageId,
          buttonReplyId,
        });
      }
    }
  }

  return results;
}

export async function sendWhatsAppTextMessage(
  toPhone: string,
  bodyText: string
): Promise<WhatsAppSendResult> {
  const cfg = getWhatsAppConfig();
  const recipient = sanitizeRecipientPhone(toPhone);
  if (!cfg.configured || !recipient) {
    return {
      sent: false,
      deliveryMode: 'not_configured',
      error: !cfg.configured
        ? 'WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are not configured in .env.'
        : 'Missing recipient phone number.',
    };
  }

  const endpoint = `https://graph.facebook.com/${cfg.graphVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'text',
        text: {
          preview_url: false,
          body: bodyText.slice(0, 4000),
        },
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: {
        message?: string;
        code?: number;
        error_data?: { details?: string };
      };
    };

    if (!resp.ok) {
      const baseMsg = data.error?.message || `Meta Graph API returned HTTP ${resp.status}`;
      const details = data.error?.error_data?.details?.trim();
      const fullError =
        details && !baseMsg.toLowerCase().includes(details.toLowerCase())
          ? `${baseMsg} — ${details}`
          : baseMsg;
      return {
        sent: false,
        deliveryMode: 'failed',
        error: fullError,
      };
    }

    return {
      sent: true,
      deliveryMode: 'meta_cloud_api',
      metaMessageId: data.messages?.[0]?.id,
    };
  } catch (err) {
    return {
      sent: false,
      deliveryMode: 'failed',
      error: err instanceof Error ? err.message : 'Network error calling Meta WhatsApp Cloud API',
    };
  }
}

export async function sendWhatsAppAppointmentCard(
  toPhone: string,
  card: WhatsAppConfirmation
): Promise<WhatsAppSendResult> {
  const cfg = getWhatsAppConfig();
  const recipient = sanitizeRecipientPhone(toPhone);
  if (!cfg.configured || !recipient) {
    return {
      sent: false,
      deliveryMode: 'not_configured',
      error: !cfg.configured
        ? 'Configure WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env to send live WhatsApp cards.'
        : 'Missing recipient phone number.',
    };
  }

  const endpoint = `https://graph.facebook.com/${cfg.graphVersion}/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
  const body = [
    `*${card.hospitalName} · ${card.status}*`,
    card.greetingLine,
    '',
    `Doctor: ${card.doctor}`,
    `Department: ${card.department}`,
    `Date & Time: ${card.dateTime}`,
    `Token: ${card.token}`,
    '',
    card.prepNote,
  ].join('\n');

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: body.slice(0, 1024) },
          action: {
            buttons: [
              { type: 'reply', reply: { id: `confirm:${card.patientId}`, title: 'Confirm Visit' } },
              { type: 'reply', reply: { id: `reschedule:${card.patientId}`, title: 'Reschedule' } },
              { type: 'reply', reply: { id: `late:${card.patientId}`, title: 'Running 20m Late' } },
            ],
          },
        },
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: {
        message?: string;
        code?: number;
        error_data?: { details?: string };
      };
    };

    if (!resp.ok) {
      const baseMsg = data.error?.message || `Meta Graph API returned HTTP ${resp.status}`;
      const details = data.error?.error_data?.details?.trim();
      const fullError =
        details && !baseMsg.toLowerCase().includes(details.toLowerCase())
          ? `${baseMsg} — ${details}`
          : baseMsg;
      return {
        sent: false,
        deliveryMode: 'failed',
        error: fullError,
      };
    }

    return {
      sent: true,
      deliveryMode: 'meta_cloud_api',
      metaMessageId: data.messages?.[0]?.id,
    };
  } catch (err) {
    return {
      sent: false,
      deliveryMode: 'failed',
      error: err instanceof Error ? err.message : 'Network error sending WhatsApp interactive card',
    };
  }
}
