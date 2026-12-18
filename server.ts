import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import { store } from './server/store.ts';
import { processLiveCallTurn, runLiveEvalScenario } from './server/geminiService.ts';
import type { CallLanguage, LiveCall, PatientRecord } from './src/types/caredesk.ts';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = path.resolve(process.cwd());

const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'data', '.aistudio', 'dist']);
const EXCLUDED_FILES = new Set(['.DS_Store']);

function formatNowTime(): string {
  return new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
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
  app.use(express.json({ limit: '1mb' }));

  // Health Check
  app.get('/api/health', (_req: Request, res: Response) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const geminiConfigured = Boolean(
      apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey !== 'paste_key_here'
    );
    res.json({
      ok: true,
      service: 'CareDesk Live API',
      geminiConfigured,
      mode: geminiConfigured ? 'live-gemini' : 'demo-fallback',
    });
  });

  // Full Console State
  app.get('/api/state', (_req: Request, res: Response) => {
    res.json(store.getState());
  });

  // Real-time Server-Sent Events (SSE) Telemetry & State Stream
  app.get('/api/stream', (req: Request, res: Response) => {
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
      const { callId, utterance } = req.body as { callId?: unknown; utterance?: unknown };
      if (typeof callId !== 'string' || typeof utterance !== 'string') {
        res.status(400).json({ error: 'callId and utterance must be strings.' });
        return;
      }
      if (utterance.trim().length === 0 || utterance.length > 1000) {
        res.status(400).json({ error: 'Utterance must be between 1 and 1000 characters.' });
        return;
      }

      const result = await processLiveCallTurn(callId, utterance);
      res.json({
        call: result.call,
        pipelineMetrics: result.pipelineMetrics,
        state: store.getState(),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to process AI turn';
      console.error('Error in /api/ai/turn:', err);
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Start a fresh simulated patient call
  app.post('/api/calls/new', (req: Request, res: Response) => {
    const { patientName, language, department } = req.body as {
      patientName?: unknown;
      language?: unknown;
      department?: unknown;
    };

    const name =
      typeof patientName === 'string' && patientName.trim().length > 0
        ? patientName.trim().slice(0, 60)
        : 'Ananya Deshpande';
    const lang: CallLanguage =
      language === 'Hinglish' || language === 'English' || language === 'Kannada' || language === 'Hindi'
        ? language
        : 'Hinglish';
    const dept =
      typeof department === 'string' && department.trim().length > 0
        ? department.trim().slice(0, 40)
        : 'General Medicine';

    const initials = name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('');
    const idSuffix = Date.now().toString().slice(-4);
    const patientId = `pat-${idSuffix}`;
    const callId = `call-${idSuffix}`;
    const uhid = `APL-${Math.floor(10000 + Math.random() * 89000)}`;
    const nowTime = formatNowTime();

    const greetingByLang: Record<CallLanguage, { orig: string; eng: string }> = {
      Hinglish: {
        orig: `Namaste ${name.split(' ')[0]} ji! Welcome to Apollo CareDesk. Batayein main aapki kya madad kar sakti hoon?`,
        eng: `Hello ${name.split(' ')[0]}! Welcome to Apollo CareDesk. How may I help you today?`,
      },
      Hindi: {
        orig: `Namaste ${name.split(' ')[0]} ji! Apollo CareDesk mein aapka swagat hai. Batayein kya sahayata karoon?`,
        eng: `Hello ${name.split(' ')[0]}! Welcome to Apollo CareDesk. How can I assist you?`,
      },
      Kannada: {
        orig: `Namaskara ${name.split(' ')[0]} avare! Apollo CareDesk ge swagata. Nimge hege sahaya madabeku?`,
        eng: `Hello ${name.split(' ')[0]}! Welcome to Apollo CareDesk. How can I help you?`,
      },
      English: {
        orig: `Hello ${name.split(' ')[0]}! Welcome to Apollo CareDesk. How can I assist you today?`,
        eng: `Hello ${name.split(' ')[0]}! Welcome to Apollo CareDesk. How can I assist you today?`,
      },
    };

    const state = store.getState();

    const newPatient: PatientRecord = {
      id: patientId,
      name,
      uhid,
      age: 36,
      phoneMasked: `+91 98${idSuffix.slice(0, 3)} •••• ${idSuffix.slice(-2)}`,
      languageBadge: lang,
      journeyOutcomeBadge: 'Live Call',
      journeyStatusLabel: 'In Voice Intake',
      subtitle: `Omnichannel continuity across Voice AI & WhatsApp for ${name}`,
      steps: [
        {
          stepNumber: 1,
          title: `1. Inbound Voice Call (${lang})`,
          timestamp: `Today · ${nowTime}`,
          description: `AI receptionist answered inbound ${dept} inquiry and started UHID & symptom check.`,
          iconType: 'voice',
          tone: 'teal',
        },
      ],
    };

    const newCall: LiveCall = {
      id: callId,
      patientId,
      patientName: name,
      initials: initials || 'PT',
      phoneMasked: newPatient.phoneMasked,
      durationSec: 6,
      language: lang,
      channelLabel: `${dept} Intake · ${lang} Voice Channel`,
      departmentTag: dept,
      statusTag: 'Greeting',
      aiSpeaking: true,
      takenOverByHuman: false,
      safetyStatus: 'clear',
      safetyLatencyMs: 32,
      safetyDetail: 'Zero red-flag symptoms detected',
      latency: {
        asrMs: 128,
        llmMs: 240,
        ttsMs: 98,
        totalMs: 466,
        budgetMs: state.settings.voiceSlaBudgetMs,
      },
      currentStage: 'greeting',
      completedStages: [],
      agentStateLabel: 'Listening',
      currentIntent: `${dept} Intake`,
      toolCalls: [
        { name: 'Scheduling', status: 'Standby', detail: 'Ready for slot query', tone: 'info' },
        { name: 'Records', status: 'Lookup · 31 ms', detail: `UHID ${uhid}`, tone: 'info' },
        { name: 'Queue', status: '—', detail: 'Awaiting slot hold', tone: 'info' },
        { name: 'Billing', status: 'Standby', detail: 'OPD estimate pending', tone: 'info' },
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
        },
      ],
    };

    state.patients.unshift(newPatient);
    state.calls.unshift(newCall);
    store.commit('state_updated', state);

    res.status(201).json({ call: newCall, state });
  });

  // Human agent takes over live call
  app.post('/api/calls/:id/takeover', (req: Request, res: Response) => {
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

    store.commit('state_updated', state);
    res.json({ call, state });
  });

  // Dispatch Official WhatsApp Confirmation Card for an active call
  app.post('/api/calls/:id/whatsapp', (req: Request, res: Response) => {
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
        hospitalName: 'CareDesk Hospital',
        status: 'Booked',
        greetingLine: `Namaste ${call.patientName.split(' ')[0]} ji! Your ${call.departmentTag} booking is confirmed.`,
        doctor: 'Dr. Ananya Sharma',
        department: call.departmentTag,
        dateTime: 'Tomorrow · 10:15 AM',
        token: '#OPD-14',
        prepNote: `Prep note: ${call.approvedSopBody}`,
        sentAt: nowTime,
        readReceipt: true,
      };
    } else {
      call.whatsappCard.status = 'Confirmed';
      call.whatsappCard.sentAt = nowTime;
    }

    call.currentStage = 'whatsapp';
    call.completedStages = ['greeting', 'id_check', 'intent', 'booking', 'whatsapp'];
    call.statusTag = 'Booked';
    call.agentStateLabel = 'Confirmed & Sent';

    const patient = state.patients.find((p) => p.id === call.patientId);
    if (patient) {
      patient.activeWhatsappCard = call.whatsappCard;
      patient.journeyStatusLabel = 'WhatsApp Dispatched';
      if (!patient.steps.some((s) => s.iconType === 'whatsapp')) {
        patient.steps.push({
          stepNumber: patient.steps.length + 1,
          title: `${patient.steps.length + 1}. WhatsApp Booking Confirmation`,
          timestamp: `Today · ${nowTime}`,
          description: `Sent digital token ${call.whatsappCard.token} for ${call.whatsappCard.doctor} (${call.whatsappCard.dateTime}).`,
          iconType: 'whatsapp',
          tone: 'emerald',
        });
      }
    }

    store.commit('whatsapp_sent', call.whatsappCard);
    res.json({ call, state });
  });

  // Interactive WhatsApp Action (Confirm Visit / Reschedule / Running 20 mins late recovery)
  app.post('/api/whatsapp/:patientId/action', (req: Request, res: Response) => {
    const { action } = req.body as { action?: unknown };
    if (action !== 'confirm' && action !== 'reschedule' && action !== 'running_late') {
      res.status(400).json({ error: 'Invalid WhatsApp action. Use confirm, reschedule, or running_late.' });
      return;
    }

    const state = store.getState();
    const patient = state.patients.find((p) => p.id === req.params.patientId);
    const call = state.calls.find((c) => c.patientId === req.params.patientId);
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
          timestamp: `Today · ${nowTime}`,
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
          timestamp: `Today · ${nowTime}`,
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

    store.commit('state_updated', state);
    res.json({ whatsappCard: waCard, state });
  });

  // Triage Nurse Accepts Warm Handoff
  app.post('/api/handoffs/:id/accept', (req: Request, res: Response) => {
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
        timestamp: `Today · ${nowTime}`,
        description: `Emergency Triage Nurse picked up ESI Level 1 summary and connected directly with patient.`,
        iconType: 'checkin',
        tone: 'emerald',
      });
    }

    store.commit('state_updated', state);
    res.json({ handoff, state });
  });

  // Triage Nurse Initiates Callback
  app.post('/api/handoffs/:id/callback', (req: Request, res: Response) => {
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

    store.commit('state_updated', state);
    res.json({ handoff, state });
  });

  // Run Live Gemini Safety & Adversarial Eval Suite
  app.post('/api/evals/run', async (req: Request, res: Response) => {
    try {
      const { scenarioId, customPrompt } = req.body as {
        scenarioId?: unknown;
        customPrompt?: unknown;
      };

      const sId = typeof scenarioId === 'string' ? scenarioId : undefined;
      const cPrompt = typeof customPrompt === 'string' ? customPrompt.slice(0, 600) : undefined;

      const output = await runLiveEvalScenario(sId, cPrompt);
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

  // Update Hospital Settings
  app.put('/api/settings', (req: Request, res: Response) => {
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
    if (Array.isArray(body.supportedLanguages)) {
      const valid = body.supportedLanguages.filter(
        (l): l is CallLanguage =>
          l === 'Hinglish' || l === 'English' || l === 'Kannada' || l === 'Hindi'
      );
      if (valid.length > 0) {
        state.settings.supportedLanguages = valid;
      }
    }

    store.commit('state_updated', state);
    res.json({ settings: state.settings, state });
  });

  // Reset Demo Data
  app.post('/api/demo/reset', (_req: Request, res: Response) => {
    const state = store.resetDemo();
    res.json({ ok: true, state });
  });

  // Export Complete Frontend + Backend Project ZIP
  app.get('/api/export-zip', async (_req: Request, res: Response) => {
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CareDesk Live full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
