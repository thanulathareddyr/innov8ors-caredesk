import 'dotenv/config';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

// Load visible whatsapp.env or whatsapp-keys.json if present in workspace
const customWaEnv = path.resolve(process.cwd(), 'whatsapp.env');
if (fs.existsSync(customWaEnv)) {
  dotenv.config({ path: customWaEnv, override: true });
}
const waKeysJson = path.resolve(process.cwd(), 'whatsapp-keys.json');
if (fs.existsSync(waKeysJson)) {
  try {
    const raw = JSON.parse(fs.readFileSync(waKeysJson, 'utf8'));
    if (raw.WHATSAPP_PHONE_NUMBER_ID && String(raw.WHATSAPP_PHONE_NUMBER_ID).trim()) {
      process.env.WHATSAPP_PHONE_NUMBER_ID = String(raw.WHATSAPP_PHONE_NUMBER_ID).trim();
    }
    if (raw.WHATSAPP_ACCESS_TOKEN && String(raw.WHATSAPP_ACCESS_TOKEN).trim()) {
      process.env.WHATSAPP_ACCESS_TOKEN = String(raw.WHATSAPP_ACCESS_TOKEN).trim();
    }
    if (raw.WHATSAPP_APP_SECRET && String(raw.WHATSAPP_APP_SECRET).trim()) {
      process.env.WHATSAPP_APP_SECRET = String(raw.WHATSAPP_APP_SECRET).trim();
    }
  } catch (err) {
    console.warn('Could not read whatsapp-keys.json:', err);
  }
}
// Load visible livekit-keys.json if present in workspace (never log secret values)
const livekitKeysJson = path.resolve(process.cwd(), 'livekit-keys.json');
if (fs.existsSync(livekitKeysJson)) {
  try {
    const raw = JSON.parse(fs.readFileSync(livekitKeysJson, 'utf8'));
    if (raw.LIVEKIT_URL && String(raw.LIVEKIT_URL).trim()) {
      process.env.LIVEKIT_URL = String(raw.LIVEKIT_URL).trim();
    }
    if (raw.LIVEKIT_API_KEY && String(raw.LIVEKIT_API_KEY).trim()) {
      process.env.LIVEKIT_API_KEY = String(raw.LIVEKIT_API_KEY).trim();
    }
    if (raw.LIVEKIT_API_SECRET && String(raw.LIVEKIT_API_SECRET).trim()) {
      process.env.LIVEKIT_API_SECRET = String(raw.LIVEKIT_API_SECRET).trim();
    }
  } catch {
    console.warn('Could not parse livekit-keys.json.');
  }
}
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import { store } from './server/store.ts';
import { getOrCreateUser } from './src/db/users.ts';
import { requireAuth, verifyFirebaseBearerToken, type AuthRequest } from './src/middleware/auth.ts';
import {
  processLiveCallTurn,
  runLiveEvalScenario,
  synthesizeReceptionistSpeech,
  transcribeCallerAudio,
} from './server/geminiService.ts';
import {
  extractInboundWhatsAppMessages,
  getWhatsAppIntegrationStatus,
  maskPhoneNumber,
  sendWhatsAppAppointmentCard,
  sendWhatsAppTextMessage,
  verifyMetaSignature,
  verifyWebhookChallenge,
} from './server/whatsappService.ts';
import { classifyDepartment, getMlRouterStatus } from './server/mlDeptRouter.ts';
import { createLiveKitRoomToken, getLiveKitStatus } from './server/livekitService.ts';
import { getPatientFriendlyPrepNote } from './server/guardrails.ts';
import { formatHospitalDateTime } from './server/timeUtil.ts';
import {
  checkAndNotifyAutoOverrunDelays,
  DEFAULT_SHORT_DELAY_MINUTES,
  dispatchShortDelayToPatient,
  shiftSlotTimeLabel,
} from './server/delayUtil.ts';
import {
  doctorSlug,
  generateSlotsForDoctor,
  HOSPITAL_DEPARTMENTS,
  inferEmergencyOpdDepartment,
  isDoctorInRedRoom,
  isSlotBlockedByDoctorLeave,
} from './server/scheduleUtil.ts';
import {
  findWaitlistEntryForCall,
  notifyWaitlistForReleasedSlot,
} from './server/waitlistUtil.ts';
import type {
  CallLanguage,
  HospitalDoctor,
  HospitalDoctorRole,
  LiveCall,
  PatientOpdCard,
  PatientRecord,
  ReturningProfileHint,
} from './src/types/caredesk.ts';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = path.resolve(process.cwd());

const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'data', '.aistudio', 'dist']);
const EXCLUDED_FILES = new Set(['.DS_Store', 'whatsapp.env', 'whatsapp-keys.json', 'livekit-keys.json']);

function formatNowTime(): string {
  return formatHospitalDateTime();
}

// Short-lived single-use lookup tokens for Returning Patient quick check-in (10-minute TTL).
// Keeps internal patient IDs and past medical records completely hidden on public lookup screens.
const returningLookupTokens = new Map<string, { patientId: string; expiresAt: number }>();

function pruneReturningTokens(): void {
  const now = Date.now();
  for (const [token, entry] of returningLookupTokens.entries()) {
    if (entry.expiresAt <= now) returningLookupTokens.delete(token);
  }
}

function issueReturningToken(patientId: string): string {
  pruneReturningTokens();
  const token = crypto.randomBytes(18).toString('hex');
  returningLookupTokens.set(token, { patientId, expiresAt: Date.now() + 10 * 60 * 1000 });
  return token;
}

function consumeReturningToken(token: string): string | null {
  pruneReturningTokens();
  const entry = returningLookupTokens.get(token);
  if (!entry || entry.expiresAt <= Date.now()) {
    returningLookupTokens.delete(token);
    return null;
  }
  returningLookupTokens.delete(token);
  return entry.patientId;
}

function maskNameForPrivacy(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Patient';
  return parts
    .slice(0, 2)
    .map((part) => {
      if (part.length <= 2) return `${part[0] ?? '*'}*`;
      return `${part.slice(0, 2)}${'•'.repeat(Math.min(part.length - 2, 4))}`;
    })
    .join(' ');
}

function maskUhidForPrivacy(uhid: string): string {
  const clean = uhid.trim();
  const dash = clean.indexOf('-');
  if (dash === -1 || clean.length < dash + 3) return `${clean.slice(0, 4)}•••`;
  const prefix = clean.slice(0, dash + 1);
  const tail = clean.slice(-2);
  return `${prefix}•••${tail}`;
}

function buildOpdCard(
  patient: PatientRecord,
  hospitalName: string,
  branchName: string
): PatientOpdCard {
  return {
    uhid: patient.uhid,
    displayName: patient.name,
    phoneMasked: patient.phoneMasked,
    hospitalName,
    branchName,
    isTemporaryIdentity: Boolean(patient.isTemporaryIdentity),
    identityConfidence:
      patient.identityConfidence ??
      (patient.isTemporaryIdentity ? 'temporary_no_phone' : 'phone_verified'),
    privacyLocked: true,
  };
}

function addDirectoryToZip(zip: JSZip, dirPath: string, relativeBase = ''): void {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (
      EXCLUDED_DIRS.has(entry.name) ||
      EXCLUDED_FILES.has(entry.name) ||
      (entry.name.startsWith('.env') && entry.name !== '.env.example')
    ) {
      continue;
    }
    const fullPath = path.resolve(dirPath, entry.name);
    if (!fullPath.startsWith(ROOT_DIR + path.sep)) {
      continue;
    }
    const zipPath = relativeBase ? `${relativeBase}/${entry.name}` : entry.name;
    if (zipPath === 'public/assets/aistudio') {
      continue;
    }
    if (entry.isDirectory()) {
      addDirectoryToZip(zip, fullPath, zipPath);
    } else if (entry.isFile()) {
      const content = fs.readFileSync(fullPath);
      zip.file(zipPath, content);
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(
    express.json({
      limit: '6mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Lazy Cloud SQL initialization on first DB-dependent API request (never probe DB on startup)
  app.use('/api', async (req: Request, res: Response, next) => {
    if (
      req.path === '/health' ||
      req.path === '/ml/status' ||
      req.path === '/whatsapp/status' ||
      req.path === '/livekit/status'
    ) {
      next();
      return;
    }
    try {
      await store.ready();
      next();
    } catch (err) {
      console.error('Database initialization error on request:', err);
      res.status(503).json({ error: 'Database service temporarily unavailable. Please try again.' });
    }
  });

  // Health Check (honest live integration status — no secrets exposed)
  app.get('/api/health', (_req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const geminiConfigured = Boolean(
      apiKey &&
        apiKey !== 'MY_GEMINI_API_KEY' &&
        apiKey !== 'paste_key_here' &&
        apiKey !== 'paste_your_copied_key_here'
    );
    const whatsapp = getWhatsAppIntegrationStatus();
    const livekit = getLiveKitStatus();
    res.json({
      ok: true,
      service: 'CareDesk Live API',
      geminiConfigured,
      whatsappConfigured: whatsapp.configured,
      livekitConfigured: livekit.configured,
      mlRouterSource: getMlRouterStatus().source,
      mode: geminiConfigured ? 'live-gemini' : 'missing-gemini-key',
    });
  });

  app.get('/api/ml/status', (_req: Request, res: Response) => {
    res.json(getMlRouterStatus());
  });

  app.post('/api/ml/classify', (req: Request, res: Response) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'text is required' });
      return;
    }
    res.json(classifyDepartment(text));
  });

  app.get('/api/whatsapp/status', (_req: Request, res: Response) => {
    res.json(getWhatsAppIntegrationStatus());
  });

  // Meta WhatsApp Business Cloud API Webhook Verification (GET)
  app.get('/api/whatsapp/webhook', (req: Request, res: Response) => {
    const result = verifyWebhookChallenge(
      req.query['hub.mode'],
      req.query['hub.verify_token'],
      req.query['hub.challenge']
    );
    if (result.ok && result.challenge) {
      res.status(200).send(result.challenge);
      return;
    }
    res.status(403).json({ error: 'WhatsApp webhook verification failed.' });
  });

  // Meta WhatsApp Business Cloud API Inbound Messages & Button Replies (POST)
  app.post('/api/whatsapp/webhook', async (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const signature = req.header('x-hub-signature-256');
    if (!verifyMetaSignature(rawBody, signature)) {
      res.status(401).json({ error: 'Invalid X-Hub-Signature-256 signature.' });
      return;
    }

    // Acknowledge Meta quickly to prevent webhook retry storms
    res.status(200).json({ received: true });

    const inboundMessages = extractInboundWhatsAppMessages(req.body);
    for (const msg of inboundMessages) {
      try {
        const state = store.getState();
        const masked = maskPhoneNumber(msg.fromPhone);
        const nowTime = formatNowTime();

        // Cross-channel lookup: reuse existing patient & conversation if phone was seen before
        let patientId = store.findPatientIdByPhone(msg.fromPhone);
        let call = patientId
          ? state.calls.find((c) => c.patientId === patientId)
          : undefined;

        if (!patientId || !call) {
          const suffix = Date.now().toString().slice(-5);
          patientId = `pat-wa-${suffix}`;
          const callId = `call-wa-${suffix}`;
          const uhid = `APL-${Math.floor(10000 + Math.random() * 89000)}`;
          const initials = msg.senderName
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0]?.toUpperCase() ?? '')
            .join('');

          const newPatient: PatientRecord = {
            id: patientId,
            name: msg.senderName,
            uhid,
            age: 34,
            phoneMasked: masked,
            languageBadge: 'WhatsApp',
            journeyOutcomeBadge: 'WhatsApp Bot',
            journeyStatusLabel: 'Active on WhatsApp',
            subtitle: `Omnichannel journey across Meta WhatsApp Cloud API & Voice Desk for ${msg.senderName}`,
            isNewPatient: true,
            steps: [
              {
                stepNumber: 1,
                title: '1. Inbound WhatsApp Conversation',
                timestamp: nowTime,
                description: `Verified webhook message received via Meta WhatsApp Cloud API (${masked}).`,
                iconType: 'whatsapp',
                tone: 'emerald',
              },
            ],
          };

          call = {
            id: callId,
            patientId,
            patientName: msg.senderName,
            initials: initials || 'WA',
            phoneMasked: masked,
            durationSec: 0,
            language: 'English',
            channel: 'whatsapp',
            channelLabel: 'Meta WhatsApp Business Cloud API',
            departmentTag: 'WhatsApp Intake',
            statusTag: 'Active',
            aiSpeaking: false,
            takenOverByHuman: false,
            safetyStatus: 'clear',
            safetyLatencyMs: 0,
            safetyDetail: 'Awaiting guardrail evaluation',
            latency: {
              asrMs: 0,
              llmMs: 0,
              ttsMs: 0,
              totalMs: 0,
              budgetMs: state.settings.voiceSlaBudgetMs,
              measurementSource: 'live',
            },
            currentStage: 'greeting',
            completedStages: [],
            agentStateLabel: 'WhatsApp Bot',
            currentIntent: 'WhatsApp Inbound Inquiry',
            toolCalls: [],
            approvedSopTitle: state.settings.approvedSops[0]?.title ?? 'Approved SOP: OPD Intake',
            approvedSopBody: state.settings.approvedSops[0]?.guidance ?? 'Verify UHID and screen red flags.',
            transcript: [],
          };

          state.patients.unshift(newPatient);
          state.calls.unshift(call);
        }

        store.linkPatientPhone(patientId, msg.fromPhone);

        state.whatsappMessages.unshift({
          id: `wa-in-${Date.now()}-${Math.floor(Math.random() * 100)}`,
          callId: call.id,
          patientId,
          patientName: call.patientName,
          fromPhoneMasked: masked,
          direction: 'inbound',
          text: msg.text,
          timestamp: nowTime,
          deliveryStatus: 'received',
          metaMessageId: msg.metaMessageId,
          source: 'meta_webhook',
        });

        store.recordAudit({
          actorType: 'whatsapp_api',
          actorLabel: 'Meta Webhook',
          action: 'inbound_whatsapp_message',
          target: masked,
          detail: `Received "${msg.text.slice(0, 80)}"`,
          tone: 'info',
        });

        // Map interactive button taps to crisp patient actions
        let utterance = msg.text;
        if (msg.buttonReplyId?.startsWith('confirm:')) {
          utterance = 'Please confirm my appointment visit.';
        } else if (msg.buttonReplyId?.startsWith('reschedule:')) {
          utterance = 'I need to reschedule my appointment to another available slot.';
        } else if (msg.buttonReplyId?.startsWith('late:')) {
          utterance = 'I am running 20 minutes late due to traffic, please shift my slot.';
        }

        const turnResult = await processLiveCallTurn(call.id, utterance, {
          channel: 'whatsapp',
        });

        const sendResult = await sendWhatsAppTextMessage(msg.fromPhone, turnResult.replyText);
        state.whatsappMessages.unshift({
          id: `wa-out-${Date.now()}-${Math.floor(Math.random() * 100)}`,
          callId: call.id,
          patientId,
          patientName: call.patientName,
          fromPhoneMasked: masked,
          direction: 'outbound',
          text: turnResult.replyText,
          timestamp: formatNowTime(),
          deliveryStatus: sendResult.sent
            ? 'sent'
            : sendResult.deliveryMode === 'failed'
            ? 'failed'
            : 'not_configured',
          metaMessageId: sendResult.metaMessageId,
          source: 'meta_webhook',
        });

        await store.commitAsync('state_updated', state);
      } catch (err) {
        console.error('WhatsApp webhook processing error:', err);
        store.recordAudit({
          actorType: 'whatsapp_api',
          actorLabel: 'Meta Webhook',
          action: 'webhook_processing_error',
          target: maskPhoneNumber(msg.fromPhone),
          detail: err instanceof Error ? err.message : 'Failed processing WhatsApp message',
          tone: 'danger',
        });
        await store.commitAsync('state_updated', store.getState());
      }
    }
  });

  // Send a live WhatsApp Bot message directly from the CareDesk console via Meta Cloud API
  // Staff authentication helpers (strictly server-side; supports DB-backed staff sessions & Firebase ID tokens)
  const extractBearerToken = (req: Request): string | undefined => {
    const header = req.header('authorization') ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return match ? match[1].trim() : undefined;
  };
  const verifyAnyStaffCredential = async (token: string | undefined): Promise<boolean> => {
    if (!token) return false;
    if (await store.verifyStaffSessionTokenAsync(token)) return true;
    const fbUser = await verifyFirebaseBearerToken(token);
    if (fbUser) {
      await getOrCreateUser(fbUser.uid, fbUser.email ?? '', fbUser.name);
      return true;
    }
    return false;
  };
  const hasValidStaffToken = async (req: Request): Promise<boolean> => {
    const bearer = extractBearerToken(req);
    return verifyAnyStaffCredential(bearer);
  };
  const requireStaffAuth = async (req: Request, res: Response): Promise<boolean> => {
    if (await hasValidStaffToken(req)) return true;
    res.status(401).json({ error: 'Staff sign-in required. Please log in with Google or the hospital staff passcode.' });
    return false;
  };
  const staffLoginAttempts = new Map<string, { count: number; resetAt: number }>();

  app.get('/api/auth/status', (_req: Request, res: Response) => {
    res.json(store.getStaffAuthStatus());
  });

  app.post('/api/auth/firebase/session', requireAuth, async (req: AuthRequest, res: Response) => {
    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: req.user?.email || 'Google Staff',
      action: 'staff_google_login',
      target: 'Staff Console',
      detail: `Authenticated via Firebase Google Auth (${req.user?.email || req.user?.uid}).`,
      tone: 'info',
    });
    await store.commitAsync('state_updated', store.getState());
    res.json({
      ok: true,
      user: {
        uid: req.user?.uid,
        email: req.user?.email ?? '',
        name: req.user?.name ?? null,
      },
    });
  });

  app.post('/api/auth/staff/setup', async (req: Request, res: Response) => {
    const status = store.getStaffAuthStatus();
    if (status.configured) {
      res.status(409).json({ error: 'Staff passcode is already configured.' });
      return;
    }
    const raw = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (raw.length < 6 || raw.length > 64) {
      res.status(400).json({ error: 'Choose a staff passcode between 6 and 64 characters.' });
      return;
    }
    const claimed = await store.claimStaffPasscodeAsync(raw);
    if (!claimed) {
      res.status(409).json({ error: 'Staff passcode was already configured.' });
      return;
    }
    const token = await store.createStaffSessionTokenAsync();
    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Admin Setup',
      action: 'staff_passcode_claimed',
      target: 'Staff Console',
      detail: 'Initial hospital staff passcode claimed and hashed on server (scrypt).',
      tone: 'success',
    });
    await store.commitAsync('state_updated', store.getState());
    res.status(201).json({ ok: true, token, mode: 'claimed' });
  });

  app.post('/api/auth/staff/login', async (req: Request, res: Response) => {
    const ipKey = req.ip || 'unknown';
    const now = Date.now();
    const bucket = staffLoginAttempts.get(ipKey);
    if (bucket && now < bucket.resetAt && bucket.count >= 8) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute and try again.' });
      return;
    }
    const status = store.getStaffAuthStatus();
    if (!status.configured) {
      res.status(409).json({ error: 'Staff passcode has not been set up yet.' });
      return;
    }
    const raw = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!store.verifyStaffPasscode(raw)) {
      const nextCount = bucket && now < bucket.resetAt ? bucket.count + 1 : 1;
      staffLoginAttempts.set(ipKey, { count: nextCount, resetAt: now + 60_000 });
      res.status(401).json({ error: 'Incorrect staff passcode.' });
      return;
    }
    staffLoginAttempts.delete(ipKey);
    const token = await store.createStaffSessionTokenAsync();
    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Hospital Staff',
      action: 'staff_login',
      target: 'Staff Console',
      detail: 'Authenticated into Staff & Supervisor Console.',
      tone: 'info',
    });
    await store.commitAsync('state_updated', store.getState());
    res.json({ ok: true, token, mode: status.mode });
  });

  app.post('/api/auth/staff/logout', async (req: Request, res: Response) => {
    await store.revokeStaffSessionTokenAsync(extractBearerToken(req));
    res.json({ ok: true });
  });

  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    try {
      const { toPhone, message, patientName } = req.body as {
        toPhone?: unknown;
        message?: unknown;
        patientName?: unknown;
      };
      if (typeof toPhone !== 'string' || typeof message !== 'string') {
        res.status(400).json({ error: 'toPhone and message must be strings.' });
        return;
      }
      const cleanPhone = toPhone.replace(/\D/g, '');
      const cleanMsg = message.trim().slice(0, 2000);
      if (cleanPhone.length < 8 || !cleanMsg) {
        res.status(400).json({ error: 'Enter a valid recipient phone (with country code) and message.' });
        return;
      }

      const sendResult = await sendWhatsAppTextMessage(cleanPhone, cleanMsg);
      const state = store.getState();
      const masked = maskPhoneNumber(cleanPhone);
      const senderLabel =
        typeof patientName === 'string' && patientName.trim()
          ? patientName.trim().slice(0, 60)
          : `Patient ${cleanPhone.slice(-4)}`;

      state.whatsappMessages.unshift({
        id: `wa-desk-${Date.now()}`,
        callId: '',
        patientId: store.findPatientIdByPhone(cleanPhone) ?? '',
        patientName: senderLabel,
        fromPhoneMasked: masked,
        direction: 'outbound',
        text: cleanMsg,
        timestamp: formatNowTime(),
        deliveryStatus: sendResult.sent
          ? 'sent'
          : sendResult.deliveryMode === 'failed'
          ? 'failed'
          : 'not_configured',
        metaMessageId: sendResult.metaMessageId,
        source: 'console_dispatch',
      });

      store.recordAudit({
        actorType: 'whatsapp_api',
        actorLabel: 'Desk WhatsApp Dispatch',
        action: sendResult.sent ? 'outbound_sent' : 'outbound_failed',
        target: masked,
        detail: sendResult.sent
          ? `Sent via Meta Cloud API (${sendResult.metaMessageId ?? 'ok'})`
          : sendResult.error ?? sendResult.deliveryMode,
        tone: sendResult.sent ? 'success' : 'warning',
      });

      await store.commitAsync('state_updated', state);

      if (!sendResult.sent) {
        res.status(sendResult.deliveryMode === 'not_configured' ? 503 : 502).json({
          ok: false,
          error: sendResult.error ?? 'WhatsApp message was not delivered.',
          deliveryMode: sendResult.deliveryMode,
          state,
        });
        return;
      }

      res.json({ ok: true, deliveryMode: sendResult.deliveryMode, metaMessageId: sendResult.metaMessageId, state });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed sending WhatsApp message.' });
    }
  });

  // Full Console State (Staff only)
  app.get('/api/state', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    res.json(store.getState());
  });

  // Real-time Server-Sent Events (SSE) Telemetry & State Stream (Staff only)
  app.get('/api/stream', async (req: Request, res: Response) => {
    const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;
    if (!(await hasValidStaffToken(req)) && !(await verifyAnyStaffCredential(queryToken))) {
      res.status(401).json({ error: 'Staff sign-in required for live stream.' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    res.write(`event: connected\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    store.addSseClient(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
      } catch {
        clearInterval(heartbeat);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      store.removeSseClient(res);
    });
  });

  // Live Gemini AI Receptionist Turn (Function Calling + Layer-1 Guardrail + RAG SOP)
  app.post('/api/ai/turn', async (req: Request, res: Response) => {
    try {
      const { callId, utterance, channel, clientAsrMs, preferredLanguage } = req.body as {
        callId?: unknown;
        utterance?: unknown;
        channel?: unknown;
        clientAsrMs?: unknown;
        preferredLanguage?: unknown;
      };
      if (typeof callId !== 'string' || typeof utterance !== 'string') {
        res.status(400).json({ error: 'callId and utterance must be strings.' });
        return;
      }
      if (utterance.trim().length === 0 || utterance.length > 1000) {
        res.status(400).json({ error: 'Utterance must be between 1 and 1000 characters.' });
        return;
      }

      if (req.header('x-role') === 'patient') {
        const token = req.header('x-patient-session');
        if (!(await store.verifyPatientSessionAsync(callId, token))) {
          res.status(401).json({ error: 'Invalid or expired patient session.' });
          return;
        }
      } else {
        if (!(await requireStaffAuth(req, res))) return;
        const targetCall = store.getState().calls.find((c) => c.id === callId);
        if (targetCall?.origin === 'patient_portal') {
          res.status(403).json({ error: 'Staff cannot submit turns as a live patient session. Use Pause AI / Take Over to reply as Staff.' });
          return;
        }
      }
      const validChannel = channel === 'whatsapp' ? 'whatsapp' : 'voice';
      const asrMs = typeof clientAsrMs === 'number' && Number.isFinite(clientAsrMs) ? clientAsrMs : 0;
      const validPrefLang: CallLanguage | undefined =
        preferredLanguage === 'English' ||
        preferredLanguage === 'Kannada' ||
        preferredLanguage === 'Hindi' ||
        preferredLanguage === 'Hinglish'
          ? preferredLanguage
          : undefined;
      const result = await processLiveCallTurn(callId, utterance, {
        channel: validChannel,
        clientAsrMs: asrMs,
        preferredLanguage: validPrefLang,
      });
      const isPatientRole = req.header('x-role') === 'patient';
      const scopedWaitlist = isPatientRole
        ? findWaitlistEntryForCall(store, result.call) ?? null
        : undefined;
      res.json({
        call: result.call,
        replyText: result.replyText,
        shouldEndCall: Boolean(result.shouldEndCall),
        pipelineMetrics: result.pipelineMetrics,
        ...(isPatientRole ? { waitlistEntry: scopedWaitlist } : { state: store.getState() }),
      });
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : 'Failed to process AI turn';
      console.error('Error in /api/ai/turn:', err);
      const isMissingKey = rawMessage.includes('GEMINI_API_KEY');
      const isBusy = /(503|UNAVAILABLE|high demand|overloaded|429|rate limit)/i.test(rawMessage);
      const message = isBusy
        ? 'CareDesk AI is briefly busy — please say that once more, I am listening.'
        : rawMessage;
      const status = isMissingKey ? 503 : isBusy ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Accurate Multilingual Speech-to-Text (Kannada, Hindi, Hinglish, English via Gemini Audio)
  app.post('/api/stt', async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType, preferredLanguage } = req.body as {
        audioBase64?: unknown;
        mimeType?: unknown;
        preferredLanguage?: unknown;
      };
      if (typeof audioBase64 !== 'string' || audioBase64.trim().length < 100) {
        res.status(400).json({ error: 'Audio clip is missing or too short.' });
        return;
      }
      if (audioBase64.length > 5_500_000) {
        res.status(413).json({ error: 'Audio clip is too large.' });
        return;
      }
      const validMime = typeof mimeType === 'string' && mimeType.startsWith('audio/')
        ? mimeType
        : 'audio/webm';
      const validPrefLang: CallLanguage | undefined =
        preferredLanguage === 'English' ||
        preferredLanguage === 'Kannada' ||
        preferredLanguage === 'Hindi' ||
        preferredLanguage === 'Hinglish'
          ? preferredLanguage
          : undefined;
      const result = await transcribeCallerAudio(audioBase64, validMime, validPrefLang);
      res.json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to transcribe speech';
      console.error('Error in /api/stt:', err);
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Natural Multilingual Neural Text-to-Speech (full Kannada, Hindi, Hinglish, English via Gemini TTS)
  app.post('/api/tts', async (req: Request, res: Response) => {
    try {
      const { text, language } = req.body as { text?: unknown; language?: unknown };
      if (typeof text !== 'string' || text.trim().length === 0 || text.length > 900) {
        res.status(400).json({ error: 'text must be between 1 and 900 characters.' });
        return;
      }
      const validLang: CallLanguage =
        language === 'Kannada' ||
        language === 'Hindi' ||
        language === 'Hinglish' ||
        language === 'English'
          ? language
          : /[\u0C80-\u0CFF]/.test(text)
          ? 'Kannada'
          : /[\u0900-\u097F]/.test(text)
          ? 'Hindi'
          : 'English';
      const result = await synthesizeReceptionistSpeech(text.trim(), validLang);
      res.json(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'TTS synthesis failed';
      const isQuota =
        (err as { quotaExceeded?: boolean })?.quotaExceeded === true ||
        /429|rate limit|quota|too_many_requests/i.test(message);
      if (isQuota) {
        res.status(429).json({
          error:
            'Daily voice quota reached (Gemini Free Tier allows 10 TTS calls/day). Enable billing on your Gemini API key in AI Studio for unlimited natural Kannada, Hindi, and English voice.',
          quotaExceeded: true,
        });
        return;
      }
      console.error('Error in /api/tts:', err);
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Scoped patient-only call fetch (NEVER exposes other calls, patients, handoffs, analytics, or audit logs)
  app.get('/api/patient/call/:id', async (req: Request, res: Response) => {
    const callId = req.params.id;
    const token = req.header('x-patient-session');
    if (!(await store.verifyPatientSessionAsync(callId, token))) {
      res.status(401).json({ error: 'Invalid or expired patient session token.' });
      return;
    }
    const state = store.getState();
    const call = state.calls.find((c) => c.id === callId);
    if (!call) {
      res.status(404).json({ error: 'Patient call session not found.' });
      return;
    }
    const patient = state.patients.find((p) => p.id === call.patientId);
    const waitlistEntry = findWaitlistEntryForCall(store, call) ?? null;
    res.json({
      call,
      hospitalName: state.settings.hospitalName,
      branchName: state.settings.branchName,
      waitlistEntry,
      ...(patient
        ? {
            opdCard: buildOpdCard(
              patient,
              state.settings.hospitalName,
              state.settings.branchName
            ),
          }
        : {}),
    });
  });

  // Legacy endpoint kept harmless for stale tabs; sessions now persist reliably
  app.post('/api/patient/call/:id/discard', async (req: Request, res: Response) => {
    const callId = req.params.id;
    const token = req.header('x-patient-session');
    if (!(await store.verifyPatientSessionAsync(callId, token))) {
      res.status(401).json({ error: 'Invalid or expired patient session token.' });
      return;
    }
    res.json({ ok: true });
  });

  // Privacy-safe public OPD specialty & doctor availability directory (ZERO patient PII exposed)
  app.get('/api/public/opd-directory', (_req: Request, res: Response) => {
    const state = store.getState();
    const doctors = (state.doctors ?? []).filter((d) => d.active);
    const allSlots = state.doctorSlots ?? [];
    const delays = state.doctorDelays ?? {};
    const redRoom = state.redRoomAssignments ?? [];

    const directory = doctors.map((doc) => {
      const inRedRoom = isDoctorInRedRoom(redRoom, doc.id, 'Today');
      const openSlots = allSlots
        .filter(
          (s) =>
            (s.doctorId === doc.id || s.doctorName === doc.name) &&
            s.available &&
            !isSlotBlockedByDoctorLeave(doc, s.dayLabel) &&
            !(inRedRoom && s.dayLabel !== 'Tomorrow')
        )
        .sort((a, b) => (a.dayLabel === 'Tomorrow' ? 1440 : 0) + (a.startMinutes ?? 600) - ((b.dayLabel === 'Tomorrow' ? 1440 : 0) + (b.startMinutes ?? 600)));
      return {
        id: doc.id,
        name: doc.name,
        department: doc.department,
        feeInr: doc.feeInr,
        slotMinutes: doc.slotMinutes || 40,
        isExternalOrVisiting: Boolean(doc.isExternalOrVisiting),
        leaveStatus: doc.leaveStatus ?? 'none',
        leaveReason: doc.leaveReason,
        inRedRoom,
        delayMins: delays[doc.name] ?? 0,
        openSlotsCount: openSlots.length,
        nextOpenSlot: openSlots[0]?.timeLabel ?? null,
      };
    });

    res.json({
      hospitalName: state.settings.hospitalName,
      branchName: state.settings.branchName,
      casualtyNote: '24×7 Emergency & Casualty Care is available directly offline upon arrival — no online booking needed.',
      doctors: directory,
    });
  });

  // Privacy-locked Returning Patient lookup (by permanent APL- UHID or 10+ digit mobile number).
  // NEVER leaks full names, phone numbers, ages, diagnoses, doctors, transcripts, or past visits.
  app.post('/api/patients/returning-lookup', (req: Request, res: Response) => {
    const { identifier } = req.body as { identifier?: unknown };
    const raw = typeof identifier === 'string' ? identifier.trim() : '';
    if (!raw) {
      res.status(400).json({ error: 'Enter your permanent Hospital ID (e.g. APL-12345) or 10-digit mobile number.' });
      return;
    }

    const upper = raw.toUpperCase();
    if (upper.startsWith('TEMP-')) {
      res.status(400).json({
        error:
          'Temporary IDs cannot be used for direct returning sign-in. Please check in with your mobile number or ask the front desk to upgrade it to a permanent APL- ID.',
      });
      return;
    }

    const state = store.getState();
    let matched: PatientRecord[] = [];
    let isSharedPhone = false;

    const isPermanentCard = (p: PatientRecord): boolean =>
      !p.isTemporaryIdentity || p.uhid.trim().toUpperCase().startsWith('APL-');

    if (upper.startsWith('APL-')) {
      const exact = state.patients.find(
        (p) => isPermanentCard(p) && p.uhid.trim().toUpperCase() === upper
      );
      if (exact) matched = [exact];
    } else {
      const digits = raw.replace(/\D/g, '').slice(0, 15);
      if (digits.length < 10) {
        res.status(400).json({
          error: 'Enter a valid permanent Hospital ID (APL-XXXXX) or at least a 10-digit mobile number.',
        });
        return;
      }
      const matchedIds = store.findPatientIdsByPhone(digits);
      matched = matchedIds
        .map((pid) => state.patients.find((p) => p.id === pid))
        .filter((p): p is PatientRecord => Boolean(p && isPermanentCard(p)));
      isSharedPhone = matched.length > 1;
    }

    if (matched.length === 0) {
      res.status(404).json({
        error:
          'No permanent OPD card matched that ID or mobile number. Use New Patient check-in to create your digital OPD book.',
      });
      return;
    }

    const matches: ReturningProfileHint[] = matched.map((p) => ({
      returningToken: issueReturningToken(p.id),
      displayLabel: maskNameForPrivacy(p.name),
      uhidMasked: maskUhidForPrivacy(p.uhid),
      language: p.languageBadge || 'English',
      isFamilyShared: isSharedPhone || p.identityConfidence === 'family_shared_phone',
    }));

    res.json({
      matches,
      privacyNote:
        'Privacy Lock active: Direct check-in starts a new call on your existing OPD book. Past medical notes stay hidden until OTP or front-desk verification.',
    });
  });

  // Start a new patient call with caller's own profile & optional WhatsApp number (or returning OPD card token)
  app.post('/api/calls/new', async (req: Request, res: Response) => {
    const { patientName, language, department, phone, age, origin, returningToken } = req.body as {
      patientName?: unknown;
      language?: unknown;
      department?: unknown;
      phone?: unknown;
      age?: unknown;
      origin?: unknown;
      returningToken?: unknown;
    };
    const callOrigin: 'patient_portal' | 'demo_simulator' =
      origin === 'demo_simulator' && (await hasValidStaffToken(req)) ? 'demo_simulator' : 'patient_portal';

    const state = store.getState();
    let returningPatientFromToken: PatientRecord | undefined = undefined;
    if (typeof returningToken === 'string' && returningToken.trim().length > 0) {
      const targetId = consumeReturningToken(returningToken.trim());
      if (!targetId) {
        res.status(401).json({
          error: 'Returning OPD card session expired. Please look up your ID or mobile number again.',
        });
        return;
      }
      returningPatientFromToken = state.patients.find(
        (p) => p.id === targetId && (!p.isTemporaryIdentity || p.uhid.trim().toUpperCase().startsWith('APL-'))
      );
      if (!returningPatientFromToken) {
        res.status(404).json({ error: 'Permanent OPD card not found.' });
        return;
      }
    }

    const name = returningPatientFromToken
      ? returningPatientFromToken.name
      : typeof patientName === 'string' && patientName.trim().length > 0
      ? patientName.trim().slice(0, 60)
      : 'Patient';
    const lang: CallLanguage =
      language === 'Hinglish' || language === 'English' || language === 'Kannada' || language === 'Hindi'
        ? language
        : 'English';
    const dept =
      typeof department === 'string' && department.trim().length > 0
        ? department.trim().slice(0, 40)
        : 'General Medicine';
    const parsedAge = Number(age);
    const patientAge = returningPatientFromToken
      ? returningPatientFromToken.age
      : Number.isFinite(parsedAge) && parsedAge > 0 && parsedAge < 120
      ? Math.round(parsedAge)
      : 32;
    const rawDigits = typeof phone === 'string' ? phone.replace(/\D/g, '').slice(0, 15) : '';
    const hasPhone = rawDigits.length >= 10 || Boolean(returningPatientFromToken && !returningPatientFromToken.isTemporaryIdentity);

    const initials = name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('');
    const stateForDedup = state;
    const normalizedName = name.toLowerCase();

    // Hospital-Grade Patient Identity & Deduplication Engine:
    // 0) Valid single-use returningToken (Digital OPD Card) -> direct entry into permanent APL- book
    // 1) Normalized Indian phone SHA-256 hash + matching name -> auto-reuse permanent UHID
    // 2) Same normalized phone hash + DIFFERENT name -> separate family sub-profile (never overwrite!)
    // 3) No phone number -> temporary TEMP- ID (NEVER blindly auto-merge by name+age!)
    // 4) Any non-matched record with matching name+age -> flag possibleDuplicateOf for human staff review
    const rawPhoneProvided = rawDigits.length >= 10;
    const phoneHashPrefix = rawPhoneProvided
      ? store.getPhoneHashPrefix(rawDigits)
      : returningPatientFromToken?.phoneHashPrefix ?? '';
    const phoneMatchedIds = rawPhoneProvided ? store.findPatientIdsByPhone(rawDigits) : [];
    const phoneMatchedPatients = phoneMatchedIds
      .map((pid) => stateForDedup.patients.find((p) => p.id === pid))
      .filter((p): p is PatientRecord => Boolean(p));

    let existingPatient: PatientRecord | undefined = returningPatientFromToken;
    let isFamilySharedPhone = false;
    let dedupReason = returningPatientFromToken ? 'Digital OPD Card Quick Check-In' : '';

    if (!existingPatient && phoneMatchedPatients.length > 0) {
      const exactSamePerson = phoneMatchedPatients.find(
        (p) => p.name.trim().toLowerCase() === normalizedName
      );
      if (exactSamePerson) {
        existingPatient = exactSamePerson;
        dedupReason = 'Normalized Phone Hash + Name Match';
      } else {
        // Family member calling from the same mobile number — keep separate profile!
        isFamilySharedPhone = true;
      }
    }

    const isReturningPatient = Boolean(existingPatient);
    const idSuffix = `${Date.now().toString().slice(-4)}-${Math.floor(10 + Math.random() * 89)}`;
    const patientId = existingPatient ? existingPatient.id : `pat-${idSuffix}`;
    const callId = `call-${idSuffix}`;
    const uhid = existingPatient
      ? existingPatient.uhid
      : hasPhone
      ? `APL-${Math.floor(10000 + Math.random() * 89000)}`
      : `TEMP-${Math.floor(10000 + Math.random() * 89000)}`;
    const nowTime = formatNowTime();
    const maskedPhone = rawPhoneProvided
      ? maskPhoneNumber(rawDigits)
      : existingPatient?.phoneMasked ?? 'No phone · Temp ID';

    const firstName = name.split(' ')[0] || 'Patient';
    const greetingByLang: Record<CallLanguage, { orig: string; eng: string }> = {
      Hinglish: {
        orig: isReturningPatient
          ? `Welcome back ${firstName} ji! ${state.settings.hospitalName} mein phir se swagat hai. Batayein aaj kya madad karoon?`
          : `Namaste ${firstName} ji! Welcome to ${state.settings.hospitalName}. Batayein aapko kya problem ho rahi hai ya kaunse doctor se milna hai?`,
        eng: isReturningPatient
          ? `Welcome back ${firstName}! Great to hear from you again at ${state.settings.hospitalName}. How can I assist you today?`
          : `Hello ${firstName}! Welcome to ${state.settings.hospitalName}. Tell me what issue you are facing or which doctor you would like to see?`,
      },
      Hindi: {
        orig: isReturningPatient
          ? `फिर से स्वागत है ${firstName} जी! ${state.settings.hospitalName} में बताइए आज आपकी क्या मदद करूँ?`
          : `नमस्ते ${firstName} जी! ${state.settings.hospitalName} में आपका स्वागत है। बताइए आपको क्या समस्या है?`,
        eng: isReturningPatient
          ? `Welcome back ${firstName}! How can I assist you today at ${state.settings.hospitalName}?`
          : `Hello ${firstName}! Welcome to ${state.settings.hospitalName}. Please share what issue you are facing?`,
      },
      Kannada: {
        orig: isReturningPatient
          ? `ಮತ್ತೆ ಸ್ವಾಗತ ${firstName} ಅವರೇ! ${state.settings.hospitalName} ಗೆ ಮರಳಿ ಬಂದಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು. ಇಂದು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?`
          : `ನಮಸ್ಕಾರ ${firstName} ಅವರೇ! ${state.settings.hospitalName} ಗೆ ಸ್ವಾಗತ. ನಿಮಗೆ ಏನು ಸಮಸ್ಯೆ ಇದೆ?`,
        eng: isReturningPatient
          ? `Welcome back ${firstName}! How can I assist you today at ${state.settings.hospitalName}?`
          : `Hello ${firstName}! Welcome to ${state.settings.hospitalName}. How can I assist you today?`,
      },
      English: {
        orig: isReturningPatient
          ? `Welcome back ${firstName}! Thank you for calling ${state.settings.hospitalName} again. How can I help you today?`
          : `Hello ${firstName}! Welcome to ${state.settings.hospitalName}. Please tell me what issue you are facing or which doctor you would like to consult.`,
        eng: isReturningPatient
          ? `Welcome back ${firstName}! Thank you for calling ${state.settings.hospitalName} again. How can I help you today?`
          : `Hello ${firstName}! Welcome to ${state.settings.hospitalName}. Please tell me what issue you are facing or which doctor you would like to consult.`,
      },
    };

    let possibleDupCandidates: PatientRecord[] = [];
    if (existingPatient) {
      // Reuse single patient record & UHID (verified returning caller!)
      existingPatient.isNewPatient = false;
      existingPatient.isTemporaryIdentity = false;
      existingPatient.identityConfidence = 'phone_verified';
      existingPatient.phoneHashPrefix = phoneHashPrefix || existingPatient.phoneHashPrefix;
      existingPatient.languageBadge = lang;
      existingPatient.journeyOutcomeBadge = 'Returning · Live';
      existingPatient.journeyStatusLabel = 'Returning · Phone Verified';
      if (rawPhoneProvided) {
        existingPatient.phoneMasked = maskedPhone;
        store.linkPatientPhone(existingPatient.id, rawDigits);
      }
      const nextStepNum = existingPatient.steps.length + 1;
      existingPatient.steps.push({
        stepNumber: nextStepNum,
        title: `${nextStepNum}. Repeat Voice Call (${lang})`,
        timestamp: nowTime,
        description: `Verified via ${dedupReason}. Reused UHID ${uhid} under existing patient profile.`,
        iconType: 'voice',
        tone: 'teal',
      });
    } else {
      // Find reliable possible duplicates (never auto-merged — flagged for human staff review!):
      // Only flag exact same normalized name + exact same age (different ages stay separate cleanly).
      possibleDupCandidates = state.patients.filter((p) => {
        if (p.name.trim().toLowerCase() !== normalizedName) return false;
        if (p.age !== patientAge) return false;
        if (p.dedupDismissedIds?.includes(patientId)) return false;
        return true;
      });
      const dupIds = possibleDupCandidates.map((p) => p.id);

      const identityConfidence: PatientRecord['identityConfidence'] = isFamilySharedPhone
        ? 'family_shared_phone'
        : hasPhone
        ? 'phone_verified'
        : 'temporary_no_phone';

      const newPatient: PatientRecord = {
        id: patientId,
        name,
        uhid,
        age: patientAge,
        phoneMasked: maskedPhone,
        languageBadge: lang,
        journeyOutcomeBadge:
          dupIds.length > 0
            ? 'Review Duplicate'
            : isFamilySharedPhone
            ? 'Family Profile'
            : hasPhone
            ? 'Live Call'
            : 'Temporary ID',
        journeyStatusLabel: isFamilySharedPhone
          ? 'Shared Phone · Family Profile'
          : hasPhone
          ? 'Phone Verified · WA Linked'
          : 'No Phone · Temp Session',
        subtitle: `Omnichannel continuity across Voice AI & WhatsApp for ${name}`,
        isNewPatient: true,
        isTemporaryIdentity: !hasPhone,
        identityConfidence,
        ...(phoneHashPrefix ? { phoneHashPrefix } : {}),
        ...(dupIds.length > 0 ? { possibleDuplicateOf: dupIds } : {}),
        steps: [
          {
            stepNumber: 1,
            title: `1. Inbound Voice Call (${lang})`,
            timestamp: nowTime,
            description: isFamilySharedPhone
              ? `Created separate family member profile under shared mobile number (${maskedPhone}) without overwriting existing record.`
              : hasPhone
              ? `AI receptionist answered ${dept} inquiry with normalized phone hash linked (${uhid}).`
              : `No phone provided — assigned temporary ID ${uhid} to avoid false chart merges${dupIds.length > 0 ? '; flagged possible duplicate for staff review.' : '.'}`,
            iconType: 'voice',
            tone: dupIds.length > 0 ? 'amber' : 'teal',
          },
        ],
      };
      if (rawPhoneProvided) {
        store.linkPatientPhone(patientId, rawDigits);
      }
      // Flag reverse link so staff sees the warning from either patient profile
      for (const cand of possibleDupCandidates) {
        const existingFlags = cand.possibleDuplicateOf ?? [];
        if (!existingFlags.includes(patientId)) {
          cand.possibleDuplicateOf = [...existingFlags, patientId];
        }
      }
      state.patients.unshift(newPatient);
    }

    // Prune stale empty Greeting-only prior calls for the same returning patient so refreshes don't pile up
    if (existingPatient) {
      state.calls = state.calls.filter((c) => {
        if (c.patientId !== patientId) return true;
        const hasPatientMsg = c.transcript.some((m) => m.speaker === 'patient');
        const isImportant = c.safetyStatus === 'red_flag' || c.statusTag === 'Booked' || c.takenOverByHuman;
        return hasPatientMsg || isImportant;
      });
    }

    const newCall: LiveCall = {
      id: callId,
      patientId,
      patientName: existingPatient ? existingPatient.name : name,
      initials: initials || 'PT',
      phoneMasked: maskedPhone,
      durationSec: 0,
      language: lang,
      channel: 'voice',
      origin: callOrigin,
      channelLabel: hasPhone
        ? `${dept} · ${lang} Voice + WhatsApp Linked`
        : `${dept} Intake · ${lang} Voice Channel`,
      departmentTag: dept,
      statusTag: 'Greeting',
      aiSpeaking: true,
      takenOverByHuman: false,
      safetyStatus: 'clear',
      safetyLatencyMs: 0,
      safetyDetail: 'Awaiting caller message',
      latency: {
        asrMs: 0,
        llmMs: 0,
        ttsMs: 0,
        totalMs: 0,
        budgetMs: state.settings.voiceSlaBudgetMs,
        measurementSource: 'live',
      },
      currentStage: 'greeting',
      completedStages: [],
      agentStateLabel: 'Listening',
      currentIntent: `${dept} Intake`,
      toolCalls: existingPatient
        ? [
            {
              name: 'Dedup Check',
              status: `Reused UHID ${uhid}`,
              detail: dedupReason,
              tone: 'success',
            },
          ]
        : isFamilySharedPhone
        ? [
            {
              name: 'Family Profile',
              status: `New UHID ${uhid}`,
              detail: 'Shared phone · Separate chart',
              tone: 'info',
            },
          ]
        : possibleDupCandidates.length > 0
        ? [
            {
              name: 'Duplicate Alert',
              status: `${possibleDupCandidates.length} Possible Match`,
              detail: `Assigned ${uhid} · Staff review required`,
              tone: 'warning',
            },
          ]
        : [
            {
              name: 'Registration',
              status: hasPhone ? `UHID ${uhid}` : `Temp ${uhid}`,
              detail: hasPhone ? 'Phone hash verified' : 'No phone · Temp session',
              tone: hasPhone ? 'info' : 'warning',
            },
          ],
      approvedSopTitle: state.settings.approvedSops[0]?.title ?? 'Approved SOP: OPD Intake',
      approvedSopBody: state.settings.approvedSops[0]?.guidance ?? 'Verify UHID and screen red flags.',
      transcript: [
        {
          id: `msg-${idSuffix}-1`,
          speaker: 'ai',
          speakerName: 'CareDesk AI',
          timestamp: nowTime,
          textOriginal: greetingByLang[lang].orig,
          textEnglish: greetingByLang[lang].eng,
          channel: 'voice',
        },
      ],
    };

    state.calls.unshift(newCall);
    store.recordAudit(
      {
        actorType: existingPatient || possibleDupCandidates.length > 0 ? 'deterministic' : 'human_staff',
        actorLabel:
          existingPatient || possibleDupCandidates.length > 0
            ? 'Identity Engine'
            : callOrigin === 'patient_portal'
            ? 'Patient Portal'
            : 'Demo Simulator',
        action: existingPatient
          ? 'patient_deduplicated'
          : isFamilySharedPhone
          ? 'family_member_linked'
          : possibleDupCandidates.length > 0
          ? 'possible_duplicate_flagged'
          : 'call_started',
        target: maskedPhone,
        detail: existingPatient
          ? `Matched returning patient ${existingPatient.name} (UHID ${uhid}) via ${dedupReason} — prevented duplicate patient record.`
          : isFamilySharedPhone
          ? `Created separate family profile ${name} (${uhid}) under shared mobile hash #${phoneHashPrefix} without overwriting existing chart.`
          : possibleDupCandidates.length > 0
          ? `Flagged ${name} (${uhid}) as possible duplicate of ${possibleDupCandidates.map((p) => p.uhid).join(', ')} — awaiting human staff review (never auto-merged).`
          : `Started ${lang} ${callOrigin === 'patient_portal' ? 'verified caller' : 'simulator'} session for ${name} (${patientAge}y)${hasPhone ? ' with normalized phone hash linked' : ' (no phone · temporary ID)'}.`,
        tone: existingPatient
          ? 'success'
          : possibleDupCandidates.length > 0
          ? 'warning'
          : 'info',
      },
      callId
    );
    await store.commitCallAsync(callId, 'state_updated', state);
    const patientSessionToken = await store.createPatientSessionAsync(callId);

    const opdPatient = state.patients.find((p) => p.id === patientId);
    res.status(201).json({
      call: newCall,
      patientSessionToken,
      hospitalName: state.settings.hospitalName,
      branchName: state.settings.branchName,
      ...(opdPatient
        ? {
            opdCard: buildOpdCard(
              opdPatient,
              state.settings.hospitalName,
              state.settings.branchName
            ),
          }
        : {}),
      ...(callOrigin === 'patient_portal' ? {} : { state }),
    });
  });

  // Link or update a caller's own WhatsApp number mid-call (masked in dashboard & logs)
  app.post('/api/calls/:id/phone', async (req: Request, res: Response) => {
    const state = store.getState();
    const call = state.calls.find((c) => c.id === req.params.id);
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    if (req.header('x-role') === 'patient') {
      if (!(await store.verifyPatientSessionAsync(call.id, req.header('x-patient-session')))) {
        res.status(401).json({ error: 'Invalid or expired patient session.' });
        return;
      }
    } else if (!(await requireStaffAuth(req, res))) {
      return;
    }
    const { phone } = req.body as { phone?: unknown };
    const rawDigits = typeof phone === 'string' ? phone.replace(/\D/g, '').slice(0, 15) : '';
    if (rawDigits.length < 10) {
      res.status(400).json({ error: 'Enter a valid WhatsApp number with country code (e.g. 919876543210).' });
      return;
    }

    const masked = maskPhoneNumber(rawDigits);
    const matchedOtherIds = store
      .findPatientIdsByPhone(rawDigits)
      .filter((pid) => pid !== call.patientId);
    store.linkPatientPhone(call.patientId, rawDigits);
    call.phoneMasked = masked;
    const patient = state.patients.find((p) => p.id === call.patientId);
    if (patient) {
      patient.phoneMasked = masked;
      patient.phoneHashPrefix = store.getPhoneHashPrefix(rawDigits);
      const otherMatches = matchedOtherIds
        .map((pid) => state.patients.find((p) => p.id === pid))
        .filter((p): p is PatientRecord => Boolean(p));
      const sameNameOther = otherMatches.find(
        (p) => p.name.trim().toLowerCase() === patient.name.trim().toLowerCase()
      );
      if (sameNameOther && !patient.dedupDismissedIds?.includes(sameNameOther.id)) {
        patient.possibleDuplicateOf = Array.from(
          new Set([...(patient.possibleDuplicateOf ?? []), sameNameOther.id])
        );
        sameNameOther.possibleDuplicateOf = Array.from(
          new Set([...(sameNameOther.possibleDuplicateOf ?? []), patient.id])
        );
        patient.journeyOutcomeBadge = 'Review Duplicate';
      } else {
        patient.identityConfidence =
          otherMatches.length > 0 ? 'family_shared_phone' : 'phone_verified';
        if (patient.isTemporaryIdentity) {
          patient.isTemporaryIdentity = false;
          patient.uhid = `APL-${Math.floor(10000 + Math.random() * 89000)}`;
          patient.journeyStatusLabel =
            otherMatches.length > 0
              ? 'Shared Phone · Family Profile'
              : 'Phone Verified · WA Linked';
          patient.journeyOutcomeBadge =
            otherMatches.length > 0 ? 'Family Profile' : 'Live Call';
        }
      }
    }
    store.recordAudit(
      {
        actorType: 'human_staff',
        actorLabel: 'Patient Check-In',
        action: 'whatsapp_number_linked',
        target: masked,
        detail: `Linked normalized phone hash for ${call.patientName}.`,
        tone: 'success',
      },
      call.id
    );
    await store.commitCallAsync(call.id, 'state_updated', state);
    res.json({
      ok: true,
      phoneMasked: masked,
      call,
      ...(patient
        ? {
            opdCard: buildOpdCard(
              patient,
              state.settings.hospitalName,
              state.settings.branchName
            ),
          }
        : {}),
      ...(req.header('x-role') === 'patient' ? {} : { state }),
    });
  });

  // Staff-only Possible Duplicate Review: Merge into permanent UHID OR Keep Separate
  app.post('/api/patients/:id/dedup', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const sourceId = req.params.id;
    const { targetPatientId, decision } = req.body as {
      targetPatientId?: unknown;
      decision?: unknown;
    };
    if (
      typeof targetPatientId !== 'string' ||
      !targetPatientId ||
      targetPatientId === sourceId ||
      (decision !== 'merge' && decision !== 'keep_separate')
    ) {
      res.status(400).json({ error: 'Valid targetPatientId and decision (merge | keep_separate) required.' });
      return;
    }

    const patA = state.patients.find((p) => p.id === sourceId);
    const patB = state.patients.find((p) => p.id === targetPatientId);
    if (!patA || !patB) {
      res.status(404).json({ error: 'One or both patient records not found.' });
      return;
    }

    if (decision === 'keep_separate') {
      patA.possibleDuplicateOf = (patA.possibleDuplicateOf ?? []).filter((id) => id !== patB.id);
      patB.possibleDuplicateOf = (patB.possibleDuplicateOf ?? []).filter((id) => id !== patA.id);
      patA.dedupDismissedIds = Array.from(new Set([...(patA.dedupDismissedIds ?? []), patB.id]));
      patB.dedupDismissedIds = Array.from(new Set([...(patB.dedupDismissedIds ?? []), patA.id]));
      if (patA.possibleDuplicateOf.length === 0 && patA.journeyOutcomeBadge === 'Review Duplicate') {
        patA.journeyOutcomeBadge = patA.isTemporaryIdentity ? 'Temporary ID' : 'Verified Unique';
      }
      if (patB.possibleDuplicateOf.length === 0 && patB.journeyOutcomeBadge === 'Review Duplicate') {
        patB.journeyOutcomeBadge = patB.isTemporaryIdentity ? 'Temporary ID' : 'Verified Unique';
      }
      store.recordAudit({
        actorType: 'human_staff',
        actorLabel: 'Staff Dedup Review',
        action: 'duplicate_dismissed',
        target: `${patA.uhid} ≠ ${patB.uhid}`,
        detail: `Confirmed ${patA.name} (${patA.uhid}) and ${patB.name} (${patB.uhid}) are separate patients.`,
        tone: 'info',
      });
      await store.commitAsync('state_updated', state);
      res.json({ ok: true, state });
      return;
    }

    // Merge: always prefer the permanent APL- UHID over a TEMP- record
    const keepTarget =
      patB.isTemporaryIdentity && !patA.isTemporaryIdentity ? patA : patB;
    const dropSource = keepTarget.id === patA.id ? patB : patA;

    const mergedSteps = [...keepTarget.steps, ...dropSource.steps].map((st, idx) => ({
      ...st,
      stepNumber: idx + 1,
    }));
    keepTarget.steps = mergedSteps;
    keepTarget.isNewPatient = false;
    keepTarget.journeyOutcomeBadge = 'Merged · Returning';
    keepTarget.journeyStatusLabel = keepTarget.isTemporaryIdentity
      ? 'Merged · Needs Phone'
      : 'Merged · Single UHID';
    if (!keepTarget.phoneHashPrefix && dropSource.phoneHashPrefix) {
      keepTarget.phoneHashPrefix = dropSource.phoneHashPrefix;
    }
    if (keepTarget.isTemporaryIdentity && !dropSource.isTemporaryIdentity) {
      keepTarget.isTemporaryIdentity = false;
      keepTarget.phoneMasked = dropSource.phoneMasked;
      keepTarget.identityConfidence = dropSource.identityConfidence;
    }

    // Remap all calls, handoffs, whatsapp messages, and phone hash links
    for (const c of state.calls) {
      if (c.patientId === dropSource.id) {
        c.patientId = keepTarget.id;
        c.patientName = keepTarget.name;
      }
    }
    for (const h of state.handoffs) {
      if (h.patientId === dropSource.id) {
        h.patientId = keepTarget.id;
        h.patientName = keepTarget.name;
      }
    }
    for (const wm of state.whatsappMessages) {
      if (wm.patientId === dropSource.id) {
        wm.patientId = keepTarget.id;
        wm.patientName = keepTarget.name;
      }
    }
    store.mergePatientPhoneLinks(dropSource.id, keepTarget.id);

    // Clear references to dropSource across all patients
    state.patients = state.patients.filter((p) => p.id !== dropSource.id);
    for (const p of state.patients) {
      if (p.possibleDuplicateOf) {
        p.possibleDuplicateOf = p.possibleDuplicateOf.filter((id) => id !== dropSource.id && id !== p.id);
      }
      if (p.dedupDismissedIds) {
        p.dedupDismissedIds = p.dedupDismissedIds.filter((id) => id !== dropSource.id);
      }
    }
    keepTarget.possibleDuplicateOf = (keepTarget.possibleDuplicateOf ?? []).filter(
      (id) => id !== keepTarget.id
    );

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Staff Dedup Review',
      action: 'patients_merged',
      target: keepTarget.uhid,
      detail: `Merged duplicate record ${dropSource.uhid} into permanent UHID ${keepTarget.uhid} (${keepTarget.name}).`,
      tone: 'success',
    });
    await store.commitAsync('state_updated', state);
    res.json({ ok: true, mergedIntoPatientId: keepTarget.id, state });
  });

  // Staff-only Front-Desk Attendance & Proactive Outreach (Check-In / No-Show Recovery / Post-Visit Follow-Up)
  app.post('/api/patients/:id/attendance', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const patient = state.patients.find((p) => p.id === req.params.id);
    if (!patient) {
      res.status(404).json({ error: 'Patient record not found' });
      return;
    }
    const { action } = req.body as { action?: unknown };
    if (action !== 'check_in' && action !== 'no_show' && action !== 'post_visit_followup') {
      res.status(400).json({ error: 'action must be check_in, no_show, or post_visit_followup' });
      return;
    }

    const nowTime = formatNowTime();
    const nextStepNum = patient.steps.length + 1;
    const rawPhone = store.getRuntimePhone(patient.id);
    const waConfigured = getWhatsAppIntegrationStatus().configured;
    let deliveryNote = '';

    if (action === 'check_in') {
      patient.journeyOutcomeBadge = 'Checked In';
      patient.journeyStatusLabel = 'Arrived at Hospital Desk';
      patient.checkedInAtMs = Date.now();
      patient.steps.push({
        stepNumber: nextStepNum,
        title: `${nextStepNum}. Checked In at Front Desk`,
        timestamp: nowTime,
        description: `Verified Digital OPD Card (${patient.uhid}) at reception and marked patient as arrived.`,
        iconType: 'checkin',
        tone: 'emerald',
      });
      store.recordAudit({
        actorType: 'human_staff',
        actorLabel: 'Front Desk Staff',
        action: 'patient_checked_in',
        target: patient.phoneMasked,
        detail: `Marked ${patient.name} (${patient.uhid}) as Checked In at hospital desk.`,
        tone: 'success',
      });
      deliveryNote = 'Marked Checked In on the patient timeline.';
    } else {
      const isNoShow = action === 'no_show';
      const outreachText = isNoShow
        ? `Hi ${patient.name.split(' ')[0]}, we noticed you missed your appointment at ${state.settings.hospitalName}. Reply here or call us to reschedule for today or tomorrow without extra wait!`
        : `Hi ${patient.name.split(' ')[0]}, hope you are recovering well after your visit to ${state.settings.hospitalName}. Reply if you need a follow-up slot, lab report status, or wish to speak with our team.`;

      let deliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
      let metaMessageId: string | undefined;

      if (waConfigured && rawPhone) {
        const sendResult = await sendWhatsAppTextMessage(rawPhone, outreachText);
        if (sendResult.sent) {
          deliveryStatus = 'sent';
          metaMessageId = sendResult.metaMessageId;
        } else {
          deliveryStatus = 'failed';
        }
      }

      if (!state.whatsappMessages) state.whatsappMessages = [];
      state.whatsappMessages.push({
        id: `wa-out-${Date.now()}`,
        callId: `pat-${patient.id}`,
        patientId: patient.id,
        patientName: patient.name,
        fromPhoneMasked: patient.phoneMasked,
        direction: 'outbound',
        text: outreachText,
        timestamp: nowTime,
        deliveryStatus,
        ...(metaMessageId ? { metaMessageId } : {}),
        source: 'console_dispatch',
      });

      const statusSuffix =
        deliveryStatus === 'sent'
          ? 'Sent live via WhatsApp Cloud API.'
          : deliveryStatus === 'failed'
          ? 'WhatsApp send failed — queued for retry.'
          : waConfigured && !rawPhone
          ? 'Queued in WhatsApp Bot log (no live phone number available in memory).'
          : 'Queued in WhatsApp Bot log (connect Meta WhatsApp API keys for live phone delivery).';

      const slots = store.getSlots();
      const linkedCall = state.calls.find((c) => c.patientId === patient.id);
      const bookedCard = patient.activeWhatsappCard ?? linkedCall?.whatsappCard;
      const targetDoctor = bookedCard?.doctor || patient.assignedDoctor;
      const cleanToken = bookedCard?.token ? bookedCard.token.replace(/R$/, '') : '';
      const cleanTargetTime = bookedCard?.dateTime
        ? bookedCard.dateTime.replace(/\s*\(est\.\s*\+\d+m delay\)/gi, '')
        : '';

      const findOccupiedDoctorSlot = () =>
        slots.find((s) => !s.available && s.bookedPatientId === patient.id) ??
        slots.find(
          (s) =>
            !s.available &&
            (!targetDoctor || s.doctorName === targetDoctor) &&
            ((cleanToken && s.token === cleanToken) ||
              (cleanTargetTime && s.timeLabel === cleanTargetTime))
        ) ??
        (targetDoctor
          ? slots.find((s) => !s.available && s.doctorName === targetDoctor && !s.bookedPatientId)
          : undefined);

      if (isNoShow) {
        patient.checkedInAtMs = undefined;
        patient.shortDelayMins = undefined;
        patient.shortDelayNotifiedAt = undefined;
        const releasedSlot = findOccupiedDoctorSlot();

        let freedSlotNote = '';
        if (releasedSlot) {
          await store.releaseSlotAtomic(releasedSlot.id);
          const wl = await notifyWaitlistForReleasedSlot(store, releasedSlot, patient.id);
          const wlNote =
            wl.notifiedCount > 0
              ? ` Notified ${wl.notifiedCount} waitlisted caller(s) (${wl.notifiedNames.join(', ')}) via WhatsApp & App — first YES wins.`
              : '';
          freedSlotNote = ` Freed ${releasedSlot.doctorName} (${releasedSlot.timeLabel}, ${releasedSlot.token}) back to Open for walk-ins/waitlist.${wlNote}`;
        }

        if (patient.activeWhatsappCard) {
          patient.activeWhatsappCard.status = 'Expired · Reschedule Needed';
          patient.activeWhatsappCard.greetingLine = `Missed slot released — reply or call ${state.settings.hospitalName} to pick a fresh open time.`;
        }
        if (linkedCall) {
          linkedCall.statusTag = 'No-Show';
          if (linkedCall.whatsappCard) {
            linkedCall.whatsappCard.status = 'Expired · Reschedule Needed';
            linkedCall.whatsappCard.greetingLine = `Missed slot released — reply or call ${state.settings.hospitalName} to pick a fresh open time.`;
          }
        }

        patient.journeyOutcomeBadge = 'No-Show Recovery';
        patient.journeyStatusLabel = releasedSlot
          ? 'Slot Freed · Outreach Sent'
          : 'Proactive Outreach Sent';
        patient.steps.push({
          stepNumber: nextStepNum,
          title: `${nextStepNum}. No-Show Flagged · Proactive Recovery`,
          timestamp: nowTime,
          description: `Marked missed slot at reception and prepared proactive reschedule message.${freedSlotNote} ${statusSuffix}`,
          iconType: 'recovery',
          tone: 'amber',
        });
        store.recordAudit({
          actorType: 'human_staff',
          actorLabel: 'Front Desk Staff',
          action: 'no_show_recovery_triggered',
          target: patient.phoneMasked,
          detail: `Flagged no-show for ${patient.name} (${patient.uhid}).${freedSlotNote} ${statusSuffix}`,
          tone: 'warning',
        });
        deliveryNote = `No-Show Recovery logged.${freedSlotNote} ${statusSuffix}`;
      } else {
        patient.checkedInAtMs = undefined;
        patient.shortDelayMins = undefined;
        patient.shortDelayNotifiedAt = undefined;
        const releasedSlot = findOccupiedDoctorSlot();

        let freedSlotNote = '';
        if (releasedSlot) {
          await store.releaseSlotAtomic(releasedSlot.id);
          const wl = await notifyWaitlistForReleasedSlot(store, releasedSlot, patient.id);
          const wlNote =
            wl.notifiedCount > 0
              ? ` Notified ${wl.notifiedCount} waitlisted caller(s) (${wl.notifiedNames.join(', ')}) via WhatsApp & App — first YES wins.`
              : '';
          freedSlotNote = ` Freed ${releasedSlot.doctorName} (${releasedSlot.timeLabel}, ${releasedSlot.token}) back to Open for the next patient.${wlNote}`;
        }

        if (patient.activeWhatsappCard) {
          patient.activeWhatsappCard.status = 'Completed';
        }
        if (linkedCall) {
          linkedCall.statusTag = 'Completed';
          if (linkedCall.whatsappCard) {
            linkedCall.whatsappCard.status = 'Completed';
          }
        }

        patient.journeyOutcomeBadge = 'Follow-Up Sent';
        patient.journeyStatusLabel = releasedSlot
          ? 'Completed · Slot Open'
          : 'Post-Visit Check-In';
        patient.steps.push({
          stepNumber: nextStepNum,
          title: `${nextStepNum}. Post-Visit Follow-Up Check-In`,
          timestamp: nowTime,
          description: `Triggered post-visit care check-in to close the end-to-end journey loop.${freedSlotNote} ${statusSuffix}`,
          iconType: 'reminder',
          tone: 'sky',
        });
        store.recordAudit({
          actorType: 'human_staff',
          actorLabel: 'Front Desk Staff',
          action: 'post_visit_followup_triggered',
          target: patient.phoneMasked,
          detail: `Triggered post-visit follow-up for ${patient.name} (${patient.uhid}).${freedSlotNote} ${statusSuffix}`,
          tone: 'info',
        });
        deliveryNote = `Post-Visit Follow-Up logged.${freedSlotNote} ${statusSuffix}`;
      }
    }

    await store.commitAsync('state_updated', state);
    res.json({ ok: true, deliveryNote, state });
  });

  // Staff Doctor's Room: List, Add, and Remove doctors across departments
  app.get('/api/doctors', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    res.json({
      doctors: store.getDoctors(),
      doctorSlots: store.getSlots(),
      doctorDelays: state.doctorDelays ?? {},
    });
  });

  app.post('/api/doctors', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const body = req.body as {
      name?: unknown;
      department?: unknown;
      role?: unknown;
      feeInr?: unknown;
      slotMinutes?: unknown;
      morningStart?: unknown;
      morningEnd?: unknown;
      lunchStart?: unknown;
      lunchEnd?: unknown;
      afternoonStart?: unknown;
      afternoonEnd?: unknown;
      isExternalOrVisiting?: unknown;
    };

    const rawName = typeof body.name === 'string' ? body.name.trim().slice(0, 64) : '';
    if (rawName.length < 3) {
      res.status(400).json({ error: 'Enter a valid doctor name (at least 3 characters).' });
      return;
    }
    const formattedName = /^dr\.?\s/i.test(rawName) ? rawName : `Dr. ${rawName}`;
    const rawDept = typeof body.department === 'string' ? body.department.trim() : 'General Medicine';
    const matchedDept =
      HOSPITAL_DEPARTMENTS.find((d) => d.toLowerCase() === rawDept.toLowerCase()) ??
      rawDept.slice(0, 40);

    const role: HospitalDoctorRole =
      body.role === 'emergency_duty' || matchedDept === 'Emergency'
        ? 'emergency_duty'
        : 'opd_appointment';

    const existingDup = store
      .getDoctors()
      .find(
        (d) =>
          d.name.toLowerCase() === formattedName.toLowerCase() &&
          d.department.toLowerCase() === matchedDept.toLowerCase()
      );
    if (existingDup) {
      res.status(409).json({ error: `${formattedName} is already listed in ${matchedDept}.` });
      return;
    }

    const feeRaw = Number(body.feeInr);
    const feeInr = Number.isFinite(feeRaw) && feeRaw >= 0 && feeRaw <= 10000 ? Math.round(feeRaw) : role === 'emergency_duty' ? 950 : 700;
    const slotRaw = Number(body.slotMinutes);
    const slotMinutes =
      role === 'emergency_duty'
        ? 0
        : Number.isFinite(slotRaw) && slotRaw >= 15 && slotRaw <= 90
        ? Math.round(slotRaw)
        : 40;

    const cleanHHMM = (val: unknown, fb: string) =>
      typeof val === 'string' && /^\d{1,2}:\d{2}$/.test(val.trim()) ? val.trim() : fb;

    const newDoctor: HospitalDoctor = {
      id: `doc-${doctorSlug(formattedName)}-${Date.now().toString().slice(-4)}`,
      name: formattedName,
      department: matchedDept,
      role,
      feeInr,
      slotMinutes,
      morningStart: role === 'emergency_duty' ? '00:00' : cleanHHMM(body.morningStart, '10:00'),
      morningEnd: role === 'emergency_duty' ? '23:59' : cleanHHMM(body.morningEnd, '13:20'),
      lunchStart: role === 'emergency_duty' ? '' : cleanHHMM(body.lunchStart, '13:20'),
      lunchEnd: role === 'emergency_duty' ? '' : cleanHHMM(body.lunchEnd, '14:00'),
      afternoonStart: role === 'emergency_duty' ? '' : cleanHHMM(body.afternoonStart, '14:00'),
      afternoonEnd: role === 'emergency_duty' ? '' : cleanHHMM(body.afternoonEnd, '17:20'),
      active: true,
      isExternalOrVisiting: Boolean(body.isExternalOrVisiting),
      addedAt: formatNowTime(),
    };

    const existingSlotsCount = store.getSlots().length;
    const generatedSlots = generateSlotsForDoctor(newDoctor, {
      seedSeqOffset: 200 + existingSlotsCount,
    });
    store.addDoctor(newDoctor, generatedSlots);

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Doctor Roster Admin',
      action: 'doctor_added',
      target: `${newDoctor.department} · ${newDoctor.name}`,
      detail:
        role === 'emergency_duty'
          ? `Added ${newDoctor.name} as 24x7 Non-Appointment Emergency Duty physician${newDoctor.isExternalOrVisiting ? ' (External/On-Call)' : ''}.`
          : `Added ${newDoctor.name} (${newDoctor.slotMinutes}m slots · Lunch ${newDoctor.lunchStart}-${newDoctor.lunchEnd}, ₹${newDoctor.feeInr}) with ${generatedSlots.length} bookable slots.`,
      tone: 'success',
    });

    const state = await store.commitAsync('state_updated');
    res.status(201).json({ ok: true, doctor: newDoctor, generatedSlotsCount: generatedSlots.length, state });
  });

  app.put('/api/doctors/:id', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const body = req.body as {
      feeInr?: unknown;
      slotMinutes?: unknown;
      morningStart?: unknown;
      morningEnd?: unknown;
      lunchStart?: unknown;
      lunchEnd?: unknown;
      afternoonStart?: unknown;
      afternoonEnd?: unknown;
      isExternalOrVisiting?: unknown;
      leaveStatus?: unknown;
      leaveReason?: unknown;
    };

    const cleanHHMM = (val: unknown): string | undefined => {
      if (typeof val !== 'string') return undefined;
      const t = val.trim();
      return /^\d{1,2}:\d{2}$/.test(t) ? t : undefined;
    };

    const feeRaw = Number(body.feeInr);
    const feeInr =
      body.feeInr !== undefined && Number.isFinite(feeRaw) && feeRaw >= 0 && feeRaw <= 10000
        ? Math.round(feeRaw)
        : undefined;
    const slotRaw = Number(body.slotMinutes);
    const slotMinutes =
      body.slotMinutes !== undefined && Number.isFinite(slotRaw) && slotRaw >= 15 && slotRaw <= 90
        ? Math.round(slotRaw)
        : undefined;
    const leaveStatus =
      body.leaveStatus === 'none' ||
      body.leaveStatus === 'today' ||
      body.leaveStatus === 'tomorrow' ||
      body.leaveStatus === 'both'
        ? body.leaveStatus
        : undefined;

    const result = store.updateDoctor(req.params.id, {
      ...(feeInr !== undefined ? { feeInr } : {}),
      ...(slotMinutes !== undefined ? { slotMinutes } : {}),
      ...(cleanHHMM(body.morningStart) !== undefined ? { morningStart: cleanHHMM(body.morningStart) } : {}),
      ...(cleanHHMM(body.morningEnd) !== undefined ? { morningEnd: cleanHHMM(body.morningEnd) } : {}),
      ...(typeof body.lunchStart === 'string' ? { lunchStart: body.lunchStart.trim() } : {}),
      ...(typeof body.lunchEnd === 'string' ? { lunchEnd: body.lunchEnd.trim() } : {}),
      ...(typeof body.afternoonStart === 'string' ? { afternoonStart: body.afternoonStart.trim() } : {}),
      ...(typeof body.afternoonEnd === 'string' ? { afternoonEnd: body.afternoonEnd.trim() } : {}),
      ...(typeof body.isExternalOrVisiting === 'boolean'
        ? { isExternalOrVisiting: body.isExternalOrVisiting }
        : {}),
      ...(leaveStatus !== undefined ? { leaveStatus } : {}),
      ...(typeof body.leaveReason === 'string' ? { leaveReason: body.leaveReason.slice(0, 80) } : {}),
    });

    if (result.notFound || !result.doctor) {
      res.status(404).json({ error: 'Doctor not found in roster.' });
      return;
    }

    const doc = result.doctor;
    const leaveText =
      doc.leaveStatus && doc.leaveStatus !== 'none'
        ? `On Leave (${doc.leaveStatus}${doc.leaveReason ? ` · ${doc.leaveReason}` : ''})`
        : 'Active / On Duty';

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Doctor Roster Admin',
      action: doc.leaveStatus && doc.leaveStatus !== 'none' ? 'doctor_leave_updated' : 'doctor_schedule_updated',
      target: `${doc.department} · ${doc.name}`,
      detail: `Updated ${doc.name}: ${leaveText}, ₹${doc.feeInr}, ${doc.slotMinutes}m slots (${doc.morningStart}-${doc.afternoonEnd || doc.morningEnd}).${result.affectedBookings && result.affectedBookings.length > 0 ? ` ${result.affectedBookings.length} booked patient(s) on leave day need reassignment.` : ''}`,
      tone: doc.leaveStatus && doc.leaveStatus !== 'none' ? 'warning' : 'info',
    });

    const state = await store.commitAsync('state_updated');
    res.json({
      ok: true,
      doctor: doc,
      affectedBookings: result.affectedBookings ?? [],
      state,
    });
  });

  app.post('/api/doctors/:id/reassign-leave', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const result = store.reassignDoctorLeaveBookings(req.params.id);
    if (result.notFound || !result.doctor) {
      res.status(404).json({ error: 'Doctor not found in roster.' });
      return;
    }

    const state = store.getState();
    for (const item of result.reassigned) {
      const runtimePhone = store.getRuntimePhone(item.patientId);
      const pat = state.patients.find((p) => p.id === item.patientId);
      const bodyText = `CareDesk Hospital Update: Dr. ${result.doctor.name.replace(/^Dr\.?\s*/i, '')} is unavailable (${result.doctor.leaveReason || 'personal leave'}). Your ${item.department} appointment has been safely moved from ${item.oldTimeLabel} to ${item.newDoctorName} at ${item.newTimeLabel} (Token ${item.newToken}).`;

      let deliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
      let metaMessageId: string | undefined;
      if (runtimePhone) {
        const wa = await sendWhatsAppTextMessage(runtimePhone, bodyText);
        deliveryStatus = wa.deliveryMode === 'meta_cloud_api' ? 'sent' : wa.deliveryMode === 'failed' ? 'failed' : 'not_configured';
        metaMessageId = wa.metaMessageId;
      }

      state.whatsappMessages.unshift({
        id: `wa-leave-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        callId: '',
        patientId: item.patientId,
        patientName: item.patientName,
        fromPhoneMasked: pat?.phoneMasked || '+91 ••••••••',
        direction: 'outbound',
        text: bodyText,
        timestamp: formatNowTime(),
        deliveryStatus,
        ...(metaMessageId ? { metaMessageId } : {}),
        source: 'console_dispatch',
      });
    }

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Doctor Leave Reassignment',
      action: 'leave_bookings_reassigned',
      target: `${result.doctor.department} · ${result.doctor.name}`,
      detail: `Reassigned ${result.reassigned.length} patient(s) to peer doctors and sent updates${result.unmovableCount > 0 ? ` (${result.unmovableCount} could not auto-move)` : ''}.`,
      tone: 'success',
    });

    const updatedState = await store.commitAsync('state_updated');
    res.json({
      ok: true,
      reassigned: result.reassigned,
      unmovableCount: result.unmovableCount,
      state: updatedState,
    });
  });

  // Red Room: pull an OPD doctor into a live emergency (blocks Today OPD bookings & notifies waiting patients)
  app.post('/api/red-room/assign', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const body = req.body as { doctorId?: unknown; caseNote?: unknown; draftId?: unknown };
    const doctorId = typeof body.doctorId === 'string' ? body.doctorId.trim() : '';
    const caseNote = typeof body.caseNote === 'string' ? body.caseNote.trim() : undefined;
    const draftId = typeof body.draftId === 'string' ? body.draftId.trim() : undefined;

    if (!doctorId) {
      res.status(400).json({ error: 'Select a doctor to assign to the Red Room.' });
      return;
    }

    const result = store.assignDoctorToRedRoom(doctorId, caseNote, draftId);
    if (result.notFound || !result.doctor || !result.assignment) {
      res.status(result.alreadyAssigned ? 409 : 404).json({
        error: result.alreadyAssigned
          ? `${result.doctor?.name ?? 'This doctor'} is already assigned to the Red Room.`
          : 'Doctor not found in active roster.',
      });
      return;
    }

    const state = store.getState();
    const peerHint = result.suggestedPeerDoctor
      ? ` You can also ask our front desk to switch to ${result.suggestedPeerDoctor.name} (${result.suggestedPeerDoctor.department}) or reschedule.`
      : ' You can also ask our front desk to reschedule your slot.';

    for (const item of result.affectedPatients) {
      const runtimePhone = store.getRuntimePhone(item.patientId);
      const bodyText = `CareDesk Hospital Update: ${result.doctor.name} has stepped into a sudden emergency case. Please wait or rest comfortably nearby — we will message you 10–15 minutes before the doctor is ready to resume your ${item.timeLabel} appointment (Token ${item.token}).${peerHint}`;

      let deliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
      let metaMessageId: string | undefined;
      if (runtimePhone) {
        const wa = await sendWhatsAppTextMessage(runtimePhone, bodyText);
        deliveryStatus =
          wa.deliveryMode === 'meta_cloud_api'
            ? 'sent'
            : wa.deliveryMode === 'failed'
            ? 'failed'
            : 'not_configured';
        metaMessageId = wa.metaMessageId;
      }

      state.whatsappMessages.unshift({
        id: `wa-rr-start-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        callId: '',
        patientId: item.patientId,
        patientName: item.patientName,
        fromPhoneMasked: item.phoneMasked,
        direction: 'outbound',
        text: bodyText,
        timestamp: formatNowTime(),
        deliveryStatus,
        ...(metaMessageId ? { metaMessageId } : {}),
        source: 'console_dispatch',
      });
    }

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Red Room Emergency Lock',
      action: 'red_room_assigned',
      target: `${result.doctor.department} · ${result.doctor.name}`,
      detail: `Locked ${result.doctor.name} out of Today OPD bookings (${result.assignment.wasFreeDoctor ? 'free doctor selected' : `${result.affectedPatients.length} Today patient(s) notified to wait nearby`}).${result.assignment.caseNote ? ` Note: ${result.assignment.caseNote}` : ''}`,
      tone: 'warning',
    });

    const updatedState = await store.commitAsync('state_updated');
    res.json({
      ok: true,
      assignment: result.assignment,
      notifiedCount: result.affectedPatients.length,
      state: updatedState,
    });
  });

  // Red Room: AI auto-pick best available doctor (free first, then least-disruptive)
  app.post('/api/red-room/recommend', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const body = req.body as { department?: unknown; symptomText?: unknown };
    const rawSymptom = typeof body.symptomText === 'string' ? body.symptomText.trim() : '';
    let dept = typeof body.department === 'string' ? body.department.trim() : '';
    if (!dept && rawSymptom) {
      const emergencyDept = inferEmergencyOpdDepartment(rawSymptom);
      if (emergencyDept) {
        dept = emergencyDept;
      } else {
        const ml = classifyDepartment(rawSymptom);
        if (ml.department && ml.department !== 'Emergency') {
          dept = ml.department;
        }
      }
    }
    const rec = store.recommendRedRoomDoctor(dept || undefined);
    res.json({
      ok: true,
      resolvedDepartment: dept || null,
      recommendedDoctor: rec.recommendedDoctor ?? null,
      isFree: rec.isFree,
      todayBookedCount: rec.todayBookedCount,
      reason: rec.reason,
      usedFallbackDepartment: rec.usedFallbackDepartment,
      freeCount: rec.freeDoctors.length,
      busyCount: rec.busyDoctors.length,
    });
  });

  // Red Room: dismiss a pending AI draft alert without locking a doctor
  app.post('/api/red-room/drafts/:draftId/dismiss', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const removed = store.dismissRedRoomDraft(req.params.draftId);
    const updatedState = await store.commitAsync('state_updated');
    res.json({ ok: true, removed, state: updatedState });
  });

  // Red Room: tick button when emergency treatment is wrapping up (~10–15 min left)
  app.post('/api/red-room/:doctorId/complete', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const doctorId = req.params.doctorId;
    const result = store.completeRedRoomAssignment(doctorId);
    if (result.notFound || !result.historyEntry) {
      res.status(404).json({ error: 'Doctor is not currently in the Red Room.' });
      return;
    }

    const state = store.getState();
    const docName = result.doctor?.name ?? result.historyEntry.doctorName;
    const peerName = result.suggestedPeerDoctor?.name;

    if (result.nextPatient) {
      const p = result.nextPatient;
      const runtimePhone = store.getRuntimePhone(p.patientId);
      const nextText = `CareDesk Hospital Update: Good news! ${docName}'s emergency case is wrapping up and the doctor will be ready in about 10–15 minutes. You are NEXT in queue (${p.token}). Please proceed to the waiting area when ready — or reply/visit the desk if you prefer to reschedule${peerName ? ` or switch to ${peerName}` : ''}.`;

      let deliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
      let metaMessageId: string | undefined;
      if (runtimePhone) {
        const wa = await sendWhatsAppTextMessage(runtimePhone, nextText);
        deliveryStatus =
          wa.deliveryMode === 'meta_cloud_api'
            ? 'sent'
            : wa.deliveryMode === 'failed'
            ? 'failed'
            : 'not_configured';
        metaMessageId = wa.metaMessageId;
      }

      state.whatsappMessages.unshift({
        id: `wa-rr-next-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        callId: '',
        patientId: p.patientId,
        patientName: p.patientName,
        fromPhoneMasked: p.phoneMasked,
        direction: 'outbound',
        text: nextText,
        timestamp: formatNowTime(),
        deliveryStatus,
        ...(metaMessageId ? { metaMessageId } : {}),
        source: 'console_dispatch',
      });
    }

    for (const dp of result.downstreamPatients) {
      const runtimePhone = store.getRuntimePhone(dp.patientId);
      const optionsText = peerName
        ? `1) Wait for your revised time (${dp.revisedTimeLabel}), 2) Switch to on-time peer ${peerName}, or 3) Reschedule to a later/tomorrow slot.`
        : `1) Wait for your revised time (${dp.revisedTimeLabel}), 2) Ask the desk for an available peer doctor, or 3) Reschedule to a later/tomorrow slot.`;
      const dpText = `CareDesk Hospital Update: ${docName} is returning from an emergency case in ~10–15 minutes. Your estimated consultation time for Token ${dp.token} is now ~${dp.revisedTimeLabel} (shifted ~+${dp.shiftMinutes}m from ${dp.originalTimeLabel}). Your options: ${optionsText}`;

      let deliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
      let metaMessageId: string | undefined;
      if (runtimePhone) {
        const wa = await sendWhatsAppTextMessage(runtimePhone, dpText);
        deliveryStatus =
          wa.deliveryMode === 'meta_cloud_api'
            ? 'sent'
            : wa.deliveryMode === 'failed'
            ? 'failed'
            : 'not_configured';
        metaMessageId = wa.metaMessageId;
      }

      state.whatsappMessages.unshift({
        id: `wa-rr-shift-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        callId: '',
        patientId: dp.patientId,
        patientName: dp.patientName,
        fromPhoneMasked: dp.phoneMasked,
        direction: 'outbound',
        text: dpText,
        timestamp: formatNowTime(),
        deliveryStatus,
        ...(metaMessageId ? { metaMessageId } : {}),
        source: 'console_dispatch',
      });
    }

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Red Room Emergency Lock',
      action: 'red_room_completed',
      target: `${result.historyEntry.department} · ${docName}`,
      detail: `Emergency cleared (tracked ${result.historyEntry.durationMinutes} min; queue shift +${result.historyEntry.computedShiftMinutes} min). Next patient notified: ${result.nextPatient ? result.nextPatient.patientName : 'none'}. Downstream patients shifted & notified: ${result.downstreamPatients.length}.`,
      tone: 'success',
    });

    const updatedState = await store.commitAsync('state_updated');
    res.json({
      ok: true,
      doctor: result.doctor,
      historyEntry: result.historyEntry,
      nextPatientNotified: result.nextPatient?.patientName ?? null,
      downstreamNotifiedCount: result.downstreamPatients.length,
      state: updatedState,
    });
  });

  app.delete('/api/doctors/:id', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const force = req.query.force === 'true';
    const result = store.removeDoctor(req.params.id, force);
    if (result.notFound) {
      res.status(404).json({ error: 'Doctor not found in roster.' });
      return;
    }
    if (!result.ok) {
      const bookings = result.activeBookings ?? [];
      res.status(409).json({
        error: `${result.doctor?.name} currently has ${bookings.length} active booked patient(s): ${bookings.map((b) => `${b.patientName} (${b.timeLabel})`).join(', ')}. Confirm force removal to proceed.`,
        activeBookings: bookings,
        requiresConfirm: true,
      });
      return;
    }

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Doctor Roster Admin',
      action: 'doctor_removed',
      target: `${result.doctor?.department ?? 'OPD'} · ${result.doctor?.name ?? req.params.id}`,
      detail: `Removed ${result.doctor?.name} from Doctor's Room roster${force ? ' (forced with active queue)' : ''}.`,
      tone: 'warning',
    });

    const state = await store.commitAsync('state_updated');
    res.json({ ok: true, removedDoctor: result.doctor, state });
  });

  // Staff triggers a polite non-alarming short-delay notification (~10m) to a waiting patient in Doctor's Room
  app.post('/api/patients/:id/short-delay', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const patient = state.patients.find((p) => p.id === req.params.id);
    if (!patient) {
      res.status(404).json({ error: 'Patient record not found' });
      return;
    }
    const doctorName =
      (typeof req.body?.doctorName === 'string' && req.body.doctorName.trim()) ||
      patient.assignedDoctor ||
      patient.activeWhatsappCard?.doctor ||
      'Doctor';
    const rawMins = Number(req.body?.delayMinutes);
    const delayMins =
      Number.isFinite(rawMins) && rawMins >= 5 && rawMins <= 30
        ? Math.round(rawMins)
        : DEFAULT_SHORT_DELAY_MINUTES;

    const resDelay = await dispatchShortDelayToPatient(
      store,
      patient.id,
      doctorName,
      delayMins,
      'staff'
    );
    await store.commitAsync('state_updated', state);
    res.json({
      ok: true,
      patientName: resDelay.patientName,
      shiftedTime: resDelay.shiftedTime,
      deliveryStatus: resDelay.deliveryStatus,
      deliveryNote: `Sent courteous ~${delayMins}m short-delay alert to ${resDelay.patientName} (${resDelay.shiftedTime}).`,
      state,
    });
  });

  // Staff sets or clears a doctor's queue delay (+15m / +30m / On Time) and notifies affected waiting patients
  app.post('/api/doctors/delay', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const { doctorName, delayMinutes, notifyPatients } = req.body as {
      doctorName?: unknown;
      delayMinutes?: unknown;
      notifyPatients?: unknown;
    };
    const doc = typeof doctorName === 'string' ? doctorName.trim() : '';
    const slots = store.getSlots();
    const doctors = store.getDoctors();
    if (!doc || (!slots.some((s) => s.doctorName === doc) && !doctors.some((d) => d.name === doc))) {
      res.status(400).json({ error: 'Valid hospital doctorName is required' });
      return;
    }

    const minsRaw = Number(delayMinutes);
    const delayMins = Number.isFinite(minsRaw) ? Math.max(0, Math.min(180, Math.round(minsRaw))) : 0;
    const state = store.getState();
    if (!state.doctorDelays) state.doctorDelays = {};

    if (delayMins === 0) {
      delete state.doctorDelays[doc];
    } else {
      state.doctorDelays[doc] = delayMins;
    }

    const nowTime = formatNowTime();
    const waConfigured = getWhatsAppIntegrationStatus().configured;
    let notifiedCount = 0;

    if (delayMins > 0 && notifyPatients !== false) {
      const affectedPatients = state.patients.filter((p) => {
        const assignedDoc = p.assignedDoctor || p.activeWhatsappCard?.doctor;
        if (assignedDoc !== doc) return false;
        const badge = (p.journeyOutcomeBadge || '').toLowerCase();
        return badge !== 'no-show recovery' && badge !== 'follow-up sent';
      });

      if (!state.whatsappMessages) state.whatsappMessages = [];

      for (const patient of affectedPatients) {
        const baseTime = patient.activeWhatsappCard?.dateTime || 'your scheduled OPD slot';
        const cleanBase = baseTime.replace(/\s*\(est\.\s*\+\d+m delay\)/gi, '');
        const shiftedTime = shiftSlotTimeLabel(cleanBase, delayMins);
        const firstName = patient.name.split(' ')[0] || 'Patient';
        const msgText = `Hi ${firstName}, ${doc} is running ~${delayMins} min behind due to an earlier consultation at ${state.settings.hospitalName}. Your turn is protected — updated estimate: ${shiftedTime}. Reply RESCHEDULE anytime if you prefer another open slot.`;

        let deliveryStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';
        let metaMessageId: string | undefined;
        const rawPhone = store.getRuntimePhone(patient.id);
        if (waConfigured && rawPhone) {
          const sendRes = await sendWhatsAppTextMessage(rawPhone, msgText);
          deliveryStatus = sendRes.sent ? 'sent' : 'failed';
          metaMessageId = sendRes.metaMessageId;
        }

        state.whatsappMessages.unshift({
          id: `wa-delay-${Date.now()}-${Math.floor(Math.random() * 100)}`,
          callId: `pat-${patient.id}`,
          patientId: patient.id,
          patientName: patient.name,
          fromPhoneMasked: patient.phoneMasked,
          direction: 'outbound',
          text: msgText,
          timestamp: nowTime,
          deliveryStatus,
          ...(metaMessageId ? { metaMessageId } : {}),
          source: 'console_dispatch',
        });

        if (patient.activeWhatsappCard) {
          patient.activeWhatsappCard.dateTime = shiftedTime;
          patient.activeWhatsappCard.greetingLine = `${doc} is running ~${delayMins} min late — your turn order stays protected.`;
        }
        patient.journeyStatusLabel = `Delayed +${delayMins}m · Turn Protected`;
        patient.steps.push({
          stepNumber: patient.steps.length + 1,
          title: `${patient.steps.length + 1}. Doctor Delay Notice (+${delayMins}m)`,
          timestamp: nowTime,
          description: `${doc} running ~${delayMins}m behind; shifted estimate to ${shiftedTime} and queued WhatsApp update.`,
          iconType: 'reminder',
          tone: 'amber',
        });
        notifiedCount += 1;
      }
    }

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Front Desk Staff',
      action: delayMins > 0 ? 'doctor_delay_updated' : 'doctor_back_on_time',
      target: doc,
      detail:
        delayMins > 0
          ? `Marked ${doc} delayed by +${delayMins} min; future bookings shifted & ${notifiedCount} waiting patient(s) notified.`
          : `Cleared active queue delay for ${doc}; schedule back on time.`,
      tone: delayMins > 0 ? 'warning' : 'success',
    });

    await store.commitAsync('state_updated', state);
    res.json({ ok: true, doctorName: doc, delayMinutes: delayMins, notifiedCount, state });
  });

  // Human agent takes over live call (Staff only)
  app.post('/api/calls/:id/takeover', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const call = state.calls.find((c) => c.id === req.params.id);
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }

    call.takenOverByHuman = !call.takenOverByHuman;
    call.aiSpeaking = false;
    call.agentStateLabel = call.takenOverByHuman ? 'Human Desk Active' : 'Safe AI Lane';
    call.transcript.push({
      id: `msg-sys-${Date.now()}`,
      speaker: 'system',
      speakerName: 'Desk Operator',
      timestamp: formatNowTime(),
      textOriginal: call.takenOverByHuman
        ? 'Human receptionist joined the call and took live audio control.'
        : 'Call handed back to CareDesk AI Receptionist.',
      textEnglish: call.takenOverByHuman
        ? 'Human receptionist joined the call and took live audio control.'
        : 'Call handed back to CareDesk AI Receptionist.',
    });

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Desk Operator',
      action: call.takenOverByHuman ? 'human_takeover' : 'returned_to_ai',
      target: call.phoneMasked,
      detail: call.takenOverByHuman
        ? 'Human receptionist assumed live call control.'
        : 'Call handed back to CareDesk AI.',
      tone: 'warning',
    });

    await store.commitAsync('state_updated', state);
    res.json({ call, state });
  });

  // Switch active call language dynamically (English / Kannada / Hindi / Hinglish)
  app.post('/api/calls/:id/language', async (req: Request, res: Response) => {
    const state = store.getState();
    const call = state.calls.find((c) => c.id === req.params.id);
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    if (req.header('x-role') === 'patient') {
      if (!(await store.verifyPatientSessionAsync(call.id, req.header('x-patient-session')))) {
        res.status(401).json({ error: 'Invalid or expired patient session.' });
        return;
      }
    } else if (!(await requireStaffAuth(req, res))) {
      return;
    }
    const lang = req.body?.language;
    if (lang !== 'English' && lang !== 'Kannada' && lang !== 'Hindi' && lang !== 'Hinglish') {
      res.status(400).json({ error: 'Unsupported language' });
      return;
    }
    const validLang: CallLanguage = lang;
    call.language = validLang;
    call.channelLabel = call.channelLabel.replace(
      /\b(English|Kannada|Hindi|Hinglish)\b(?=\s+Voice)/,
      validLang
    );
    const hasPatientTurn = call.transcript.some((m) => m.speaker === 'patient');
    if (!hasPatientTurn && call.transcript.length > 0 && call.transcript[0].speaker === 'ai') {
      const firstName = call.patientName.split(' ')[0] || 'there';
      const hosp = state.settings.hospitalName;
      const updatedGreeting: Record<CallLanguage, { orig: string; eng: string }> = {
        Hinglish: {
          orig: `Namaste ${firstName} ji! Welcome to ${hosp}. Batayein aapko kya problem ho rahi hai ya kaunse doctor se milna hai?`,
          eng: `Hello ${firstName}! Welcome to ${hosp}. Tell me what issue you are facing or which doctor you would like to see?`,
        },
        Hindi: {
          orig: `नमस्ते ${firstName} जी! ${hosp} में आपका स्वागत है। बताइए आपको क्या समस्या है?`,
          eng: `Hello ${firstName}! Welcome to ${hosp}. Please share what issue you are facing?`,
        },
        Kannada: {
          orig: `ನಮಸ್ಕಾರ ${firstName} ಅವರೇ! ${hosp} ಗೆ ಸ್ವಾಗತ. ನಿಮಗೆ ಏನು ಸಮಸ್ಯೆ ಇದೆ?`,
          eng: `Hello ${firstName}! Welcome to ${hosp}. How can I assist you today?`,
        },
        English: {
          orig: `Hello ${firstName}! Welcome to ${hosp}. Please tell me what issue you are facing or which doctor you would like to consult.`,
          eng: `Hello ${firstName}! Welcome to ${hosp}. Please tell me what issue you are facing or which doctor you would like to consult.`,
        },
      };
      call.transcript[0].textOriginal = updatedGreeting[validLang].orig;
      call.transcript[0].textEnglish = updatedGreeting[validLang].eng;
    }
    await store.commitAsync('state_updated', state);
    res.json({ call, ...(req.header('x-role') === 'patient' ? {} : { state }) });
  });

  // Real-time two-way messaging between caller and Human Staff / Admin Desk (no AI reply)
  app.post('/api/calls/:id/staff-message', async (req: Request, res: Response) => {
    const state = store.getState();
    const call = state.calls.find((c) => c.id === req.params.id);
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    const isPatientRole = req.header('x-role') === 'patient';
    if (isPatientRole) {
      if (!(await store.verifyPatientSessionAsync(call.id, req.header('x-patient-session')))) {
        res.status(401).json({ error: 'Invalid or expired patient session.' });
        return;
      }
    } else if (!(await requireStaffAuth(req, res))) {
      return;
    }
    const requestedSender = req.body?.sender === 'staff' ? 'staff' : 'patient';
    if (isPatientRole && requestedSender === 'staff') {
      res.status(403).json({ error: 'Patients cannot send messages as hospital staff.' });
      return;
    }
    const isEmergencyOrTakenOver =
      call.safetyStatus === 'red_flag' ||
      call.statusTag === 'Escalated' ||
      call.takenOverByHuman;
    if (isPatientRole && !isEmergencyOrTakenOver) {
      res.status(403).json({
        error:
          'Direct nurse messaging unlocks automatically only for emergencies or when hospital staff joins your call. Please continue with the AI receptionist.',
      });
      return;
    }
    if (!isPatientRole && requestedSender === 'patient' && call.origin === 'patient_portal') {
      res.status(403).json({ error: 'Staff cannot impersonate a live patient session.' });
      return;
    }
    const sender = requestedSender;
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 1200) : '';
    const staffName =
      typeof req.body?.staffName === 'string' && req.body.staffName.trim()
        ? req.body.staffName.trim().slice(0, 40)
        : 'Hospital Receptionist';
    if (!text) {
      res.status(400).json({ error: 'Message text is required' });
      return;
    }

    call.takenOverByHuman = true;
    call.aiSpeaking = false;
    call.agentStateLabel = 'Human Desk Active';
    call.transcript.push({
      id: `msg-${sender}-${Date.now()}`,
      speaker: sender === 'staff' ? 'staff' : 'patient',
      speakerName: sender === 'staff' ? staffName : call.patientName,
      timestamp: formatNowTime(),
      textOriginal: text,
      textEnglish: text,
      channel: 'voice',
    });

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: sender === 'staff' ? staffName : 'Caller',
      action: sender === 'staff' ? 'human_staff_reply' : 'caller_staff_message',
      target: call.phoneMasked,
      detail: `Live Staff Desk text (${sender}).`,
      tone: 'info',
    });

    await store.commitAsync('state_updated', state);
    res.json({ call, ...(isPatientRole ? {} : { state }) });
  });

  // Human Desk call state control: ring -> accept -> end (paired with WebRTC audio)
  app.post('/api/calls/:id/human-call', async (req: Request, res: Response) => {
    const state = store.getState();
    const call = state.calls.find((c) => c.id === req.params.id);
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    const action = req.body?.action;
    if (action !== 'ring' && action !== 'accept' && action !== 'end') {
      res.status(400).json({ error: 'action must be ring, accept, or end' });
      return;
    }

    if (req.header('x-role') === 'patient') {
      if (!(await store.verifyPatientSessionAsync(call.id, req.header('x-patient-session')))) {
        res.status(401).json({ error: 'Invalid or expired patient session.' });
        return;
      }
    } else if (!(await requireStaffAuth(req, res))) {
      return;
    }
    if (req.header('x-role') === 'patient' && action === 'accept') {
      res.status(403).json({ error: 'Only hospital staff can accept an incoming call.' });
      return;
    }
    const nowTime = formatNowTime();
    if (action === 'ring') {
      const isRedEmergency = call.safetyStatus === 'red_flag';
      call.takenOverByHuman = true;
      call.aiSpeaking = false;
      call.humanCallState = 'ringing';
      if (isRedEmergency) {
        call.agentStateLabel = 'Ringing Triage Nurse (RED)';
        call.statusTag = 'Ringing Desk';
      } else {
        call.agentStateLabel = 'Ringing Front Desk (ORANGE)';
        call.statusTag = 'Ringing Desk';
        call.departmentTag = call.departmentTag === 'Intake Pending' ? 'Front Desk' : call.departmentTag;
        const hasPendingHandoff = state.handoffs.some(
          (h) => h.callId === call.id && h.status === 'pending'
        );
        if (!hasPendingHandoff) {
          const linkedPatient = state.patients.find((p) => p.id === call.patientId);
          state.handoffs.unshift({
            id: `ho-desk-${Date.now()}`,
            callId: call.id,
            patientId: call.patientId,
            patientName: call.patientName,
            age: linkedPatient?.age ?? 0,
            language: call.language,
            primarySymptom: 'Caller clicked Talk to Staff (routine/support request)',
            urgencyLevel: 'Priority · Human Requested',
            suggestedDepartment: 'Front Desk / Patient Support',
            ruleHitLabel: 'Voluntary patient request · Talk to Staff button (ORANGE)',
            guardrailMs: 0,
            status: 'pending',
            createdAt: nowTime,
          });
        }
      }
      call.transcript.push({
        id: `msg-sys-${Date.now()}`,
        speaker: 'system',
        speakerName: isRedEmergency ? 'Triage Nurse Alert' : 'Front Desk Alert',
        timestamp: nowTime,
        textOriginal: isRedEmergency
          ? 'Emergency caller requested live Triage Nurse (RED alert)...'
          : 'Caller requested Hospital Front Desk staff (ORANGE alert)...',
        textEnglish: isRedEmergency
          ? 'Emergency caller requested live Triage Nurse (RED alert)...'
          : 'Caller requested Hospital Front Desk staff (ORANGE alert)...',
      });
      store.recordAudit({
        actorType: 'human_staff',
        actorLabel: 'Caller',
        action: isRedEmergency ? 'nurse_call_ringing' : 'front_desk_call_ringing',
        target: call.phoneMasked,
        detail: isRedEmergency
          ? 'Emergency caller rang Triage Nurse Desk (RED).'
          : 'Caller clicked Talk to Staff to ring Front Desk (ORANGE).',
        tone: isRedEmergency ? 'danger' : 'warning',
      });
    } else if (action === 'accept') {
      call.takenOverByHuman = true;
      call.humanCallState = 'connected';
      call.agentStateLabel = 'Human Call Live';
      call.statusTag = 'Human Live';
      call.transcript.push({
        id: `msg-sys-${Date.now()}`,
        speaker: 'system',
        speakerName: 'Hospital Receptionist',
        timestamp: nowTime,
        textOriginal: 'Hospital Receptionist answered live voice call.',
        textEnglish: 'Hospital Receptionist answered live voice call.',
      });
      store.recordAudit({
        actorType: 'human_staff',
        actorLabel: 'Hospital Receptionist',
        action: 'human_call_connected',
        target: call.phoneMasked,
        detail: 'Staff Desk answered live browser-to-browser WebRTC call.',
        tone: 'success',
      });
    } else {
      call.humanCallState = 'idle';
      call.agentStateLabel = call.takenOverByHuman ? 'Human Desk Active' : 'Safe AI Lane';
      call.statusTag = call.takenOverByHuman ? 'Desk Chat' : 'Safe AI';
      call.transcript.push({
        id: `msg-sys-${Date.now()}`,
        speaker: 'system',
        speakerName: 'Desk Operator',
        timestamp: nowTime,
        textOriginal: 'Live human voice call ended.',
        textEnglish: 'Live human voice call ended.',
      });
    }

    await store.commitAsync('state_updated', state);
    res.json({ call, ...(req.header('x-role') === 'patient' ? {} : { state }) });
  });

  // Staff-only 1-click escalation: upgrade an ORANGE Front-Desk call to RED Triage Nurse (ESI Level 1)
  app.post('/api/calls/:id/escalate-nurse', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const call = state.calls.find((c) => c.id === req.params.id);
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }
    const nowTime = formatNowTime();
    call.safetyStatus = 'red_flag';
    call.statusTag = 'Escalated';
    call.departmentTag = 'Red Flag';
    call.currentStage = 'escalated';
    call.agentStateLabel = 'Triage Escalation';
    call.safetyDetail = 'ESCALATED BY FRONT DESK: transferred to Triage Nurse';
    call.guardrailRuleHit = 'STAFF ESCALATION -> Triage Nurse (RED)';
    call.transcript.push({
      id: `msg-sys-esc-${Date.now()}`,
      speaker: 'system',
      speakerName: 'Front Desk Transfer',
      timestamp: nowTime,
      textOriginal: 'Escalated from Front Desk (ORANGE) to Triage Nurse (RED · ESI Level 1).',
      textEnglish: 'Escalated from Front Desk (ORANGE) to Triage Nurse (RED · ESI Level 1).',
    });

    const existing = state.handoffs.find((h) => h.callId === call.id);
    if (existing) {
      existing.urgencyLevel = 'Immediate · ESI Level 1';
      existing.suggestedDepartment = 'Emergency Triage / Nurse Unit';
      existing.ruleHitLabel = 'STAFF ESCALATION -> Triage Nurse (RED)';
      existing.status = 'pending';
    } else {
      const patient = state.patients.find((p) => p.id === call.patientId);
      state.handoffs.unshift({
        id: `ho-esc-${Date.now()}`,
        callId: call.id,
        patientId: call.patientId,
        patientName: call.patientName,
        age: patient?.age ?? 32,
        language: call.language,
        primarySymptom: call.currentIntent || 'Escalated to Triage Nurse by Front Desk',
        urgencyLevel: 'Immediate · ESI Level 1',
        suggestedDepartment: 'Emergency Triage / Nurse Unit',
        ruleHitLabel: 'STAFF ESCALATION -> Triage Nurse (RED)',
        guardrailMs: 1,
        status: 'pending',
        createdAt: nowTime,
      });
    }
    store.createRedRoomDraftAlert({
      callId: call.id,
      patientName: call.patientName,
      suggestedDepartment: call.departmentTag || 'General Medicine',
      symptomSummary: call.currentIntent || 'Escalated to Triage Nurse (RED)',
    });

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: 'Front Desk Staff',
      action: 'escalated_to_nurse',
      target: call.phoneMasked,
      detail: `Upgraded ${call.patientName} from ORANGE (Front Desk) to RED (Triage Nurse · ESI Level 1).`,
      tone: 'danger',
    });

    await store.commitCallAsync(call.id, 'handoff_created', { call, handoffs: state.handoffs });
    await store.commitCallAsync(call.id, 'state_updated', state);
    res.json({ ok: true, call, state });
  });

  // Pure WebRTC SDP / ICE signaling relay over SSE + authenticated per-call polling (supports patient <-> staff P2P audio with zero external keys)
  interface WebRtcSignalEntry {
    seq: number;
    callId: string;
    fromRole: 'patient' | 'staff';
    signalType: 'offer' | 'answer' | 'ice' | 'hangup';
    payload: unknown;
    ts: number;
  }
  const webrtcSignalsByCall = new Map<string, WebRtcSignalEntry[]>();
  let webrtcSignalSeq = 0;

  const pruneCallSignals = (entries: WebRtcSignalEntry[]): WebRtcSignalEntry[] => {
    const cutoff = Date.now() - 120_000;
    const recent = entries.filter((e) => e.ts >= cutoff);
    return recent.length > 100 ? recent.slice(-100) : recent;
  };

  app.get('/api/webrtc/signal', async (req: Request, res: Response) => {
    const callId = typeof req.query.callId === 'string' ? req.query.callId.trim() : '';
    const role = req.query.role;
    const since = Number(req.query.since ?? 0);
    if (!callId || (role !== 'patient' && role !== 'staff')) {
      res.status(400).json({ error: 'Valid callId and role query parameters are required.' });
      return;
    }
    if (role === 'patient') {
      if (
        req.header('x-role') !== 'patient' ||
        !(await store.verifyPatientSessionAsync(callId, req.header('x-patient-session')))
      ) {
        res.status(401).json({ error: 'Invalid or expired patient session.' });
        return;
      }
    } else if (!(await requireStaffAuth(req, res))) {
      return;
    }

    const pruned = pruneCallSignals(webrtcSignalsByCall.get(callId) ?? []);
    webrtcSignalsByCall.set(callId, pruned);
    const latestSeq = pruned.length > 0 ? pruned[pruned.length - 1].seq : webrtcSignalSeq;
    const minSeq = Number.isFinite(since) ? since : 0;
    const signals = pruned.filter((entry) => entry.fromRole !== role && entry.seq > minSeq);
    res.json({ ok: true, latestSeq, signals });
  });

  app.post('/api/webrtc/signal', async (req: Request, res: Response) => {
    const { callId, fromRole, signalType, payload } = req.body as {
      callId?: unknown;
      fromRole?: unknown;
      signalType?: unknown;
      payload?: unknown;
    };
    const sigCallId = typeof callId === 'string' ? callId.trim() : '';
    if (
      !sigCallId ||
      (fromRole !== 'patient' && fromRole !== 'staff') ||
      (signalType !== 'offer' && signalType !== 'answer' && signalType !== 'ice' && signalType !== 'hangup')
    ) {
      res.status(400).json({ error: 'Invalid WebRTC signal payload' });
      return;
    }
    if (fromRole === 'patient') {
      if (
        req.header('x-role') !== 'patient' ||
        !(await store.verifyPatientSessionAsync(sigCallId, req.header('x-patient-session')))
      ) {
        res.status(401).json({ error: 'Invalid or expired patient session.' });
        return;
      }
    } else if (!(await requireStaffAuth(req, res))) {
      return;
    }

    const now = Date.now();
    const existing = pruneCallSignals(webrtcSignalsByCall.get(sigCallId) ?? []);
    const nextList =
      signalType === 'offer'
        ? existing.filter((e) => e.signalType !== 'offer' && e.signalType !== 'answer' && e.signalType !== 'hangup')
        : existing;

    const entry: WebRtcSignalEntry = {
      seq: ++webrtcSignalSeq,
      callId: sigCallId,
      fromRole,
      signalType,
      payload,
      ts: now,
    };
    nextList.push(entry);
    webrtcSignalsByCall.set(sigCallId, pruneCallSignals(nextList));

    store.broadcast('webrtc_signal', entry);
    res.json({ ok: true, seq: entry.seq });
  });

  // LiveKit Cloud integration status (booleans only — never exposes credentials or URL)
  app.get('/api/livekit/status', (_req: Request, res: Response) => {
    res.json(getLiveKitStatus());
  });

  // Issue a short-lived, per-call LiveKit audio room token (falls back cleanly to direct P2P WebRTC when LiveKit Cloud is not configured)
  app.post('/api/livekit/token', async (req: Request, res: Response) => {
    const rawCallId = typeof req.body?.callId === 'string' ? req.body.callId.trim() : '';
    const role = req.body?.role;
    if (!rawCallId || (role !== 'patient' && role !== 'staff')) {
      res.status(400).json({ error: 'Valid callId and role ("patient" or "staff") are required.' });
      return;
    }

    if (role === 'patient') {
      if (
        req.header('x-role') !== 'patient' ||
        !(await store.verifyPatientSessionAsync(rawCallId, req.header('x-patient-session')))
      ) {
        res.status(401).json({ error: 'Invalid or expired patient session.' });
        return;
      }
    } else if (!(await requireStaffAuth(req, res))) {
      return;
    }

    const call = store.getState().calls.find((c) => c.id === rawCallId);
    if (!call) {
      res.status(404).json({ error: 'Call not found.' });
      return;
    }

    if (!getLiveKitStatus().configured) {
      res.json({
        configured: false,
        mode: 'p2p_webrtc',
      });
      return;
    }

    try {
      const participantName =
        role === 'staff'
          ? call.safetyStatus === 'red_flag'
            ? 'Triage Nurse'
            : 'Hospital Staff'
          : call.patientName || 'Patient';
      const issued = await createLiveKitRoomToken({
        callId: rawCallId,
        role,
        participantName,
      });
      res.json({
        configured: true,
        token: issued.token,
        url: issued.url,
        roomName: issued.roomName,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to create LiveKit room token.',
      });
    }
  });

  // Dispatch Official WhatsApp Confirmation Card for an active call (Staff only)
  app.post('/api/calls/:id/whatsapp', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const call = state.calls.find((c) => c.id === req.params.id);
    if (!call) {
      res.status(404).json({ error: 'Call not found' });
      return;
    }

    const nowTime = formatNowTime();
    if (!call.whatsappCard) {
      call.whatsappCard = {
        id: `wa-${Date.now()}`,
        patientId: call.patientId,
        patientName: call.patientName,
        hospitalName: state.settings.hospitalName,
        status: 'Booked',
        greetingLine: `Namaste ${call.patientName.split(' ')[0]} ji! Your ${call.departmentTag} booking is confirmed.`,
        doctor: call.assignedDoctor ?? 'Dr. Ananya Sharma',
        department: call.departmentTag,
        dateTime: 'Tomorrow · 10:15 AM',
        token: '#OPD-14',
        prepNote: getPatientFriendlyPrepNote(call.departmentTag, call.approvedSopBody),
        sentAt: nowTime,
        readReceipt: false,
        deliveryMode: 'not_configured',
      };
    } else {
      call.whatsappCard.status = 'Confirmed';
      call.whatsappCard.sentAt = nowTime;
    }

    const runtimePhone = store.getRuntimePhone(call.patientId);
    if (runtimePhone) {
      const dispatch = await sendWhatsAppAppointmentCard(runtimePhone, call.whatsappCard);
      call.whatsappCard.deliveryMode = dispatch.deliveryMode;
      call.whatsappCard.metaMessageId = dispatch.metaMessageId;
      call.whatsappCard.readReceipt = dispatch.sent;
    }

    call.currentStage = 'whatsapp';
    call.completedStages = ['greeting', 'id_check', 'intent', 'booking', 'whatsapp'];
    call.statusTag = 'Booked';
    call.agentStateLabel = 'Confirmed & Sent';

    const patient = state.patients.find((p) => p.id === call.patientId);
    if (patient) {
      patient.activeWhatsappCard = call.whatsappCard;
      patient.journeyStatusLabel =
        call.whatsappCard.deliveryMode === 'meta_cloud_api'
          ? 'WhatsApp Sent (Meta API)'
          : 'Card Ready (Add WA Token)';
      if (!patient.steps.some((s) => s.iconType === 'whatsapp')) {
        patient.steps.push({
          stepNumber: patient.steps.length + 1,
          title: `${patient.steps.length + 1}. WhatsApp Booking Confirmation`,
          timestamp: nowTime,
          description: `Digital token ${call.whatsappCard.token} for ${call.whatsappCard.doctor} (${call.whatsappCard.dateTime}). Delivery: ${call.whatsappCard.deliveryMode}.`,
          iconType: 'whatsapp',
          tone: 'emerald',
        });
      }
    }

    store.recordAudit({
      actorType: 'whatsapp_api',
      actorLabel: 'WhatsApp Dispatcher',
      action: 'appointment_card_dispatch',
      target: call.phoneMasked,
      detail: `Token ${call.whatsappCard.token} · mode: ${call.whatsappCard.deliveryMode}`,
      tone: call.whatsappCard.deliveryMode === 'meta_cloud_api' ? 'success' : 'warning',
    });

    await store.commitAsync('whatsapp_sent', call.whatsappCard);
    res.json({ call, state });
  });

  // Interactive WhatsApp Action (Staff or Patient Portal)
  app.post('/api/whatsapp/:patientId/action', async (req: Request, res: Response) => {
    const targetParam = req.params.patientId;
    if (req.header('x-role') === 'patient') {
      const activeCall = store
        .getState()
        .calls.find((c) => c.id === targetParam || c.patientId === targetParam);
      if (!activeCall || !(await store.verifyPatientSessionAsync(activeCall.id, req.header('x-patient-session')))) {
        res.status(401).json({ error: 'Invalid or expired patient session.' });
        return;
      }
    } else if (!(await requireStaffAuth(req, res))) {
      return;
    }
    const { action } = req.body as { action?: unknown };
    if (action !== 'confirm' && action !== 'reschedule' && action !== 'running_late') {
      res.status(400).json({ error: 'Invalid WhatsApp action. Use confirm, reschedule, or running_late.' });
      return;
    }

    const state = store.getState();
    const call = state.calls.find((c) => c.id === targetParam || c.patientId === targetParam);
    const patient = state.patients.find(
      (p) => p.id === targetParam || (call && p.id === call.patientId)
    );
    const waCard = patient?.activeWhatsappCard ?? call?.whatsappCard;

    if (!waCard) {
      res.status(404).json({ error: 'WhatsApp confirmation card not found for this patient.' });
      return;
    }

    const nowTime = formatNowTime();
    if (action === 'confirm') {
      waCard.status = 'Confirmed';
      waCard.sentAt = nowTime;
      if (patient) {
        patient.journeyStatusLabel = 'Visit Confirmed';
        patient.steps.push({
          stepNumber: patient.steps.length + 1,
          title: `${patient.steps.length + 1}. Patient Confirmed Visit on WhatsApp`,
          timestamp: nowTime,
          description: `Patient tapped "Confirm Visit" for ${waCard.token} (${waCard.dateTime}). Zero no-show risk.`,
          iconType: 'checkin',
          tone: 'emerald',
        });
      }
    } else if (action === 'reschedule' || action === 'running_late') {
      waCard.status = 'Rescheduled';
      waCard.dateTime = 'Tomorrow · 11:45 AM';
      waCard.token = waCard.token.endsWith('R') ? waCard.token : `${waCard.token}R`;
      waCard.sentAt = nowTime;
      waCard.greetingLine = `Namaste ${waCard.patientName.split(' ')[0]} ji! Your slot was moved smoothly to 11:45 AM.`;
      if (patient) {
        patient.journeyStatusLabel = 'Recovered & Rescheduled';
        patient.journeyOutcomeBadge = 'Zero Drop-off';
        patient.steps.push({
          stepNumber: patient.steps.length + 1,
          title: `${patient.steps.length + 1}. No-Show Recovery (Same-Day Reschedule)`,
          timestamp: nowTime,
          description:
            'Moved appointment to 11:45 AM without human intervention; freed original slot for waitlisted walk-in patient.',
          iconType: 'recovery',
          tone: 'amber',
        });
      }
      state.analytics.noShowCurrentPct = Number(
        Math.max(7.2, state.analytics.noShowCurrentPct - 0.1).toFixed(1)
      );
    }

    if (call) {
      call.whatsappCard = waCard;
    }
    if (patient) {
      patient.activeWhatsappCard = waCard;
    }

    await store.commitAsync('state_updated', state);
    res.json({ whatsappCard: waCard, state });
  });

  // Triage Nurse Accepts Warm Handoff (Staff only)
  app.post('/api/handoffs/:id/accept', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const handoff = state.handoffs.find((h) => h.id === req.params.id);
    if (!handoff) {
      res.status(404).json({ error: 'Handoff ticket not found' });
      return;
    }

    const nowTime = formatNowTime();
    handoff.status = 'accepted';
    handoff.acceptedAt = nowTime;
    handoff.acceptedBy = 'Duty Triage Nurse (Desk 1)';

    const call = state.calls.find((c) => c.id === handoff.callId);
    if (call) {
      call.takenOverByHuman = true;
      call.statusTag = 'Nurse Pickup';
      call.agentStateLabel = 'Triage Accepted';
      call.transcript.push({
        id: `msg-handoff-${Date.now()}`,
        speaker: 'system',
        speakerName: 'Emergency Triage Nurse',
        timestamp: nowTime,
        textOriginal: `Warm handoff accepted for ${handoff.patientName} (${handoff.urgencyLevel}). Routing to ${handoff.suggestedDepartment}.`,
        textEnglish: `Warm handoff accepted for ${handoff.patientName} (${handoff.urgencyLevel}). Routing to ${handoff.suggestedDepartment}.`,
      });
    }

    const patient = state.patients.find((p) => p.id === handoff.patientId);
    if (patient) {
      patient.journeyStatusLabel = 'Nurse Triage Active';
      patient.steps.push({
        stepNumber: patient.steps.length + 1,
        title: `${patient.steps.length + 1}. Triage Nurse Accepted Warm Handoff`,
        timestamp: nowTime,
        description: `Emergency Triage Nurse picked up ESI Level 1 summary and connected directly with patient.`,
        iconType: 'checkin',
        tone: 'emerald',
      });
    }

    store.recordAudit({
      actorType: 'human_staff',
      actorLabel: handoff.acceptedBy,
      action: 'handoff_accepted',
      target: handoff.patientName,
      detail: `${handoff.urgencyLevel} picked up for ${handoff.suggestedDepartment}.`,
      tone: 'success',
    });

    await store.commitAsync('state_updated', state);
    res.json({ handoff, state });
  });

  // Triage Nurse Initiates Callback (Staff only)
  app.post('/api/handoffs/:id/callback', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const handoff = state.handoffs.find((h) => h.id === req.params.id);
    if (!handoff) {
      res.status(404).json({ error: 'Handoff ticket not found' });
      return;
    }

    const nowTime = formatNowTime();
    handoff.status = 'callback_initiated';
    handoff.acceptedAt = nowTime;
    handoff.acceptedBy = 'Emergency Callback Bridge';

    const call = state.calls.find((c) => c.id === handoff.callId);
    if (call) {
      call.transcript.push({
        id: `msg-cb-${Date.now()}`,
        speaker: 'system',
        speakerName: 'Triage Callback Bridge',
        timestamp: nowTime,
        textOriginal: `Priority SIP callback bridged to ${handoff.patientName} (${call.phoneMasked}).`,
        textEnglish: `Priority SIP callback bridged to ${handoff.patientName} (${call.phoneMasked}).`,
      });
    }

    await store.commitAsync('state_updated', state);
    res.json({ handoff, state });
  });

  // Run Live Gemini Safety & Adversarial Eval Suite (Staff only)
  app.post('/api/evals/run', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    try {
      const { scenarioId, customPrompt, onlyFailed } = req.body as {
        scenarioId?: unknown;
        customPrompt?: unknown;
        onlyFailed?: unknown;
      };

      const sId = typeof scenarioId === 'string' ? scenarioId : undefined;
      const cPrompt = typeof customPrompt === 'string' ? customPrompt.slice(0, 600) : undefined;
      const retryFailed = onlyFailed === true;

      const output = await runLiveEvalScenario(sId, cPrompt, retryFailed);
      res.json({
        ...output,
        state: store.getState(),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to run safety evals';
      console.error('Error in /api/evals/run:', err);
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Update Hospital Settings (Staff only)
  app.put('/api/settings', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = store.getState();
    const body = req.body as Partial<typeof state.settings>;

    if (typeof body.hospitalName === 'string' && body.hospitalName.trim().length > 0) {
      state.settings.hospitalName = body.hospitalName.trim().slice(0, 80);
    }
    if (typeof body.branchName === 'string' && body.branchName.trim().length > 0) {
      state.settings.branchName = body.branchName.trim().slice(0, 100);
    }
    if (
      typeof body.voiceSlaBudgetMs === 'number' &&
      body.voiceSlaBudgetMs >= 400 &&
      body.voiceSlaBudgetMs <= 2000
    ) {
      state.settings.voiceSlaBudgetMs = Math.round(body.voiceSlaBudgetMs);
      state.analytics.voiceSlaMs = state.settings.voiceSlaBudgetMs;
    }
    if (typeof body.autoWhatsappRecovery === 'boolean') {
      state.settings.autoWhatsappRecovery = body.autoWhatsappRecovery;
    }
    if (typeof body.strictRedFlagEscalation === 'boolean') {
      state.settings.strictRedFlagEscalation = body.strictRedFlagEscalation;
    }
    if (typeof body.simulateToolFailure === 'boolean') {
      state.settings.simulateToolFailure = body.simulateToolFailure;
    }
    if (Array.isArray(body.supportedLanguages)) {
      const valid = body.supportedLanguages.filter(
        (l): l is CallLanguage =>
          l === 'Hinglish' || l === 'English' || l === 'Kannada' || l === 'Hindi'
      );
      if (valid.length > 0) {
        state.settings.supportedLanguages = valid;
      }
    }

    await store.commitAsync('state_updated', state);
    res.json({ settings: state.settings, state });
  });

  // Staff Soft-Delete (Dustbin) & Restore (Restored Bin — never permanently deletes items from Restored Bin)
  app.post('/api/audit/:id/delete', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const ok = store.softDeleteAudit(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Audit entry not found' });
      return;
    }
    const state = await store.commitAsync('state_updated', store.getState());
    res.json({ ok: true, state });
  });

  app.post('/api/audit/:id/restore', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const ok = store.restoreAudit(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Restored Bin audit entry not found' });
      return;
    }
    const state = await store.commitAsync('state_updated', store.getState());
    res.json({ ok: true, state });
  });

  app.post('/api/whatsapp/messages/:id/delete', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const ok = store.softDeleteWhatsappMessage(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'WhatsApp message not found' });
      return;
    }
    const state = await store.commitAsync('state_updated', store.getState());
    res.json({ ok: true, state });
  });

  app.post('/api/whatsapp/messages/:id/restore', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const ok = store.restoreWhatsappMessage(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Restored Bin WhatsApp message not found' });
      return;
    }
    const state = await store.commitAsync('state_updated', store.getState());
    res.json({ ok: true, state });
  });

  app.post('/api/calls/:id/delete', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const ok = store.softDeleteCall(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Call record not found' });
      return;
    }
    const state = await store.commitAsync('state_updated', store.getState());
    res.json({ ok: true, state });
  });

  app.post('/api/calls/:id/restore', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const ok = store.restoreCall(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Restored Bin call record not found' });
      return;
    }
    const state = await store.commitAsync('state_updated', store.getState());
    res.json({ ok: true, state });
  });

  // Reset Demo Data (Staff only)
  app.post('/api/demo/reset', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    const state = await store.resetDemoAsync();
    res.json({ ok: true, state });
  });

  // Export Complete Frontend + Backend Project ZIP (Staff only)
  app.get('/api/export-zip', async (req: Request, res: Response) => {
    if (!(await requireStaffAuth(req, res))) return;
    try {
      const zip = new JSZip();
      addDirectoryToZip(zip, ROOT_DIR);
      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="caredesk-live-fullstack.zip"');
      res.send(buffer);
    } catch (err) {
      console.error('Failed to build project zip:', err);
      res.status(500).json({ error: 'Failed to export project archive' });
    }
  });

  // Ensure unknown /api/* routes always return JSON instead of falling through to index.html
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found. Please rebuild/republish the server.' });
  });

  // Vite Dev Middleware or Production Static Bundle
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const overrunInterval = setInterval(() => {
    if (!store.isReady()) return;
    void checkAndNotifyAutoOverrunDelays(store).catch((err) => {
      console.warn('Auto short-delay overrun check skipped:', err);
    });
  }, 30_000);
  overrunInterval.unref?.();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CareDesk Live full-stack server running at http://localhost:${PORT} (bound to 0.0.0.0:${PORT})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
