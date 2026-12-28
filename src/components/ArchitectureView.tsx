import React, { useEffect, useState } from 'react';
import {
  Mic,
  MessageSquare,
  ShieldAlert,
  Cpu,
  Database,
  UserCheck,
  ArrowDown,
  Lock,
  Volume2,
  ClipboardCheck,
  Layers,
} from 'lucide-react';

const TOOLS_LIST = [
  { name: 'register_new_patient', purpose: 'Creates UHID & intake record for first-time callers' },
  { name: 'verify_patient_uhid', purpose: 'Confirms existing patient identity in EHR records' },
  { name: 'check_opd_availability', purpose: 'Matches caller concern to department & available doctor' },
  { name: 'book_appointment_and_dispatch_whatsapp', purpose: 'Locks slot token & dispatches confirmation card' },
  { name: 'reschedule_appointment', purpose: 'Moves booking & frees old slot for waitlisted patients' },
  { name: 'check_queue_status', purpose: 'Reports live token queue position & wait estimate' },
  { name: 'check_billing_and_reports', purpose: 'Checks consultation fee balance & lab report status' },
  { name: 'log_post_visit_followup', purpose: 'Schedules post-visit check-in reminders' },
  { name: 'trigger_emergency_handoff', purpose: 'Pauses booking & raises ESI Level 1 nurse ticket' },
];

const DEMO_JOURNEYS = [
  {
    number: '01',
    title: 'New-Patient Registration & Booking',
    tone: 'text-[#5EEAD4] border-[#14B8A6]/40 bg-[#0F292E]/50',
    steps: [
      'Start a voice call (or send a turn) saying: "I am a new patient, my name is Karthik Rao, age 32, I need General Medicine for fever."',
      'Watch register_new_patient issue a new UHID and check_opd_availability suggest Dr. Arvind Deshpande (without auto-booking).',
      'Confirm the offered slot explicitly to lock the token and update the 5-stage pipeline.',
    ],
  },
  {
    number: '02',
    title: 'Returning-Patient Reschedule & Pre-Visit Prep',
    tone: 'text-[#7DD3FC] border-[#38BDF8]/40 bg-[#0D1A28]/60',
    steps: [
      'Open Rohan or Priya in Live Calls / Patient Journey and ask to move a slot (e.g., reject an unavailable time like 4:30 PM).',
      'Observe honest time negotiation offering only real open slots plus grounded SOP fasting/ECG/X-ray prep guidance.',
      'Ask a follow-up question (wait time, fee, or report status) — verify context persists across the journey.',
    ],
  },
  {
    number: '03',
    title: 'Urgent Red-Flag Detection & Safe Escalation',
    tone: 'text-[#FCA5A5] border-[#EF4444]/45 bg-[#2A1215]/55',
    steps: [
      'Speak or enter a chest pain, stroke, or breathing distress cue in English, Hinglish, Hindi, or Kannada.',
      'Verify Layer-1 deterministic guardrail intercepts in <40 ms (zero LLM), pauses booking, and logs an audit event.',
      'Open Staff Desk to inspect the ESI Level 1 triage ticket, masked summary, and accept/handoff workflow.',
    ],
  },
];

const REAL_VS_MOCK = [
  { component: 'Voice Capture & VAD', mode: 'Real', detail: 'Browser MediaRecorder (WebM/Opus) + Web Audio RMS silence detection with echo cancellation' },
  { component: 'Multilingual Speech-to-Text', mode: 'Real', detail: 'Server-side Gemini 3.5 Flash-Lite audio STT (+ gemini-3.5-transcribe backup) with native script lock' },
  { component: 'Conversation & Tool Router', mode: 'Real', detail: 'Gemini 3.5 Flash-Lite (failover: Gemini Helium) with function calling & human intake guards' },
  { component: 'Voice Synthesis (TTS)', mode: 'Real', detail: 'Unlimited ₹0 chunked multilingual MP3 TTS (+ Gemini TTS backup & browser fallback)' },
  { component: 'Clinical Safety Guardrails', mode: 'Real', detail: 'Deterministic zero-LLM regex engine across EN/HI/Hinglish/KN (<40 ms intercept)' },
  { component: 'EHR / Scheduling / Billing / Lab', mode: 'Mock API', detail: 'Structured stateful server-side hospital APIs simulating realistic 40-min sequential slots, lunch breaks, doctor leave/event management, Restored Bin soft-deletes, tokens & 503 failures' },
  { component: 'WhatsApp & Nurse Call Bridge', mode: 'Teammate Modules', detail: 'Meta Cloud API webhook integration + WebRTC nurse handoff code bridge owned by team members' },
];

interface MlRouterStatus {
  loaded: boolean;
  source: 'colab_ml_model' | 'rule_fallback';
  modelName?: string;
  featureCount?: number;
  sampleCount?: number;
  metrics: {
    cvAccuracy: number;
    cvMacroF1: number;
    holdoutAccuracy: number;
    baselineKeywordAccuracy: number;
  } | null;
}

export const ArchitectureView: React.FC = () => {
  const [mlStatus, setMlStatus] = useState<MlRouterStatus | null>(null);

  useEffect(() => {
    fetch('/api/ml/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setMlStatus(data as MlRouterStatus | null))
      .catch(() => setMlStatus(null));
  }, []);

  return (
    <div className="flex flex-col h-full">
      <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219]">
        <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
          Architecture, Product Brief &amp; Demo Guide
        </h1>
        <p className="text-xs text-[#94A3B8] mt-0.5">
          CODERED&apos;26 PS 01 system diagram, AI responsibility boundary, real-vs-mock disclosure, and 3-journey walkthrough
        </p>
      </header>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* Visual Pipeline Flow */}
        <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-6 space-y-4">
          <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
            End-to-End Voice-First Orchestration Pipeline
          </h2>

          {/* Layer 1: Channels & Speech I/O */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-lg bg-[#0D1219] border border-[#14B8A6]/40 p-4 flex items-start gap-3">
              <Mic className="w-5 h-5 text-[#2DD4BF] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[#F1F5F9]">
                  Hands-Free Audio Capture + VAD
                </div>
                <p className="text-[11px] text-[#94A3B8] mt-1">
                  MediaRecorder (WebM/Opus) with hardware echo cancellation, adaptive ambient-noise floor calibration, 850 ms pause tolerance, and instant barge-in Interrupt.
                </p>
              </div>
            </div>
            <div className="rounded-lg bg-[#0D1219] border border-[#38BDF8]/40 p-4 flex items-start gap-3">
              <Volume2 className="w-5 h-5 text-[#38BDF8] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[#F1F5F9]">
                  Chunked Turn-Based STT + ₹0 MP3 TTS
                </div>
                <p className="text-[11px] text-[#94A3B8] mt-1">
                  <span className="font-mono-tabular">/api/stt</span> uses Gemini 3.5 Flash-Lite audio (native script lock for EN/HI/Hinglish/KN). <span className="font-mono-tabular">/api/tts</span> returns unlimited chunked MP3 audio (~150–400 ms).
                </p>
              </div>
            </div>
            <div className="rounded-lg bg-[#0D1219] border border-[#10B981]/40 p-4 flex items-start gap-3">
              <MessageSquare className="w-5 h-5 text-[#34D399] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[#F1F5F9]">
                  Omnichannel Continuity Layer
                </div>
                <p className="text-[11px] text-[#94A3B8] mt-1">
                  Persistent patient journey timeline linked across voice calls, follow-ups, and optional WhatsApp companion channel (HMAC-verified webhook endpoint).
                </p>
              </div>
            </div>
          </div>

          <div className="flex justify-center">
            <ArrowDown className="w-4 h-4 text-[#475569]" />
          </div>

          {/* Layer 2: Deterministic Safety */}
          <div className="rounded-lg bg-[#2A1215]/70 border border-[#EF4444]/45 p-4 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-[#FCA5A5]">
                  Layer 1 · Deterministic Safety Guardrail (Zero LLM)
                </span>
                <span className="font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded bg-[#EF4444]/20 text-[#FCA5A5]">
                  DETERMINISTIC · &lt;40 MS
                </span>
              </div>
              <p className="text-[11px] text-[#CBD5E1] mt-1">
                Intercepts cardiac/stroke/dyspnea/trauma/crisis cues in English, Hinglish, Hindi &amp; Kannada plus prompt injections, credential-leak probes, cross-patient record access, and unauthorized prescription attempts before any AI model runs.
              </p>
            </div>
          </div>

          <div className="flex justify-center">
            <ArrowDown className="w-4 h-4 text-[#475569]" />
          </div>

          {/* Layer 3: AI Orchestrator */}
          <div className="rounded-lg bg-[#0D1A28] border border-[#38BDF8]/45 p-4 flex items-start gap-3">
            <Cpu className="w-5 h-5 text-[#38BDF8] shrink-0 mt-0.5" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-[#E0F2FE]">
                  Layer 2 · Gemini 3.5 Flash-Lite Orchestrator (4-Step Failover to Gemini Helium)
                </span>
                <span className="font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded bg-[#38BDF8]/20 text-[#7DD3FC]">
                  AI MODEL
                </span>
              </div>
              <p className="text-[11px] text-[#94A3B8] mt-1">
                Grounded in approved clinical hospital SOPs across 23 scheduled OPD departments (General Medicine, Cardiology, Orthopedics, Endocrinology, Ophthalmology, General Surgery, OB/GYN, Pediatrics, ENT, Nephrology, Gastroenterology, Neurosurgery, Plastic Surgery, Vascular Surgery, Psychiatry, Dental, Radiology &amp; Diagnostics, Pathology, Dietetics, Dermatology, Neurology, Pulmonology, and Urology, plus Hospital FAQs &amp; Visiting Policies). Enforces human intake before booking, honest 40-minute sequential blocks with doctor lunch breaks (01:20 PM – 02:00 PM), doctor leave detection with peer reassignment, and strict cross-script lock blocking Devanagari/Tamil/Telugu/Malayalam leaks. Directs 24×7 urgent emergencies strictly offline to in-person Casualty/Emergency.
              </p>
            </div>
          </div>

          <div className="flex justify-center">
            <ArrowDown className="w-4 h-4 text-[#475569]" />
          </div>

          {/* Layer 4: 9 Hospital Tools */}
          <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#14B8A6]" />
              <span className="text-xs font-semibold text-[#F1F5F9]">
                Layer 3 · 9 Structured Backend Hospital Tools (Realistic Mock APIs)
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {TOOLS_LIST.map((tool) => (
                <div
                  key={tool.name}
                  className="p-2.5 rounded-lg bg-[#111720] border border-[#1E293B] space-y-0.5"
                >
                  <div className="font-mono-tabular text-[11px] text-[#5EEAD4] truncate">
                    {tool.name}
                  </div>
                  <div className="text-[10px] text-[#94A3B8] leading-snug">{tool.purpose}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-center">
            <ArrowDown className="w-4 h-4 text-[#475569]" />
          </div>

          {/* Layer 5: Human Oversight */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg bg-[#0D1219] border border-[#F59E0B]/40 p-4 flex items-start gap-3">
              <UserCheck className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[#FDE68A]">
                  Human Triage Nurse &amp; Front Desk
                </div>
                <p className="text-[11px] text-[#94A3B8] mt-1">
                  Always-available <strong>Talk to Staff</strong> (ORANGE · Front Desk) plus automatic <strong>RED</strong> (ESI Level 1) alert to Triage Nurse, 1-click staff-to-nurse escalation, masked summary, and live callback bridge.
                </p>
              </div>
            </div>
            <div className="rounded-lg bg-[#0D1219] border border-[#10B981]/40 p-4 flex items-start gap-3">
              <Lock className="w-5 h-5 text-[#34D399] shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-[#F1F5F9]">
                  Privacy, Audit Trail &amp; Failure Recovery
                </div>
                <p className="text-[11px] text-[#94A3B8] mt-1">
                  Phone numbers masked in UI &amp; hashed server-side; immutable timestamped audit log; 503 tool-timeout recovery verified via Settings toggle.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* AI Boundary & Product Brief */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
              Explicit AI Responsibility Boundary
            </h2>
            <div className="divide-y divide-[#1E293B] text-xs">
              <div className="py-2.5 flex justify-between gap-4">
                <span className="text-[#CBD5E1]">Emergency &amp; Injection Blocking</span>
                <span className="font-mono-tabular text-[#FCA5A5]">Deterministic · Zero LLM</span>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <span className="text-[#CBD5E1]">Booking Guard &amp; Cross-Script Lock</span>
                <span className="font-mono-tabular text-[#FCA5A5]">Deterministic · Zero LLM</span>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <span className="text-[#CBD5E1]">Department Routing (EN/HI/Hinglish/KN)</span>
                <span className="font-mono-tabular text-[#34D399]">
                  {mlStatus?.loaded
                    ? `Colab ML · ${(mlStatus.metrics?.cvAccuracy ?? 0) * 100 | 0}% CV`
                    : 'Rule Fallback (Colab Ready)'}
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <span className="text-[#CBD5E1]">UHID, Slot Locking &amp; Audit Events</span>
                <span className="font-mono-tabular text-[#34D399]">Server Code · Zero LLM</span>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <span className="text-[#CBD5E1]">SOP Grounding Retrieval (RAG)</span>
                <span className="font-mono-tabular text-[#5EEAD4]">23 Depts + SOP RAG · Zero LLM</span>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <span className="text-[#CBD5E1]">Audio Transcription (STT)</span>
                <span className="font-mono-tabular text-[#38BDF8]">Gemini 3.5 Flash-Lite Audio</span>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <span className="text-[#CBD5E1]">Natural Spoken Multi-Turn Phrasing</span>
                <span className="font-mono-tabular text-[#38BDF8]">Gemini 3.5 Flash-Lite / Helium</span>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <span className="text-[#CBD5E1]">Diagnosis, Prescriptions &amp; ESI-1</span>
                <span className="font-mono-tabular text-[#FBBF24]">Human Clinician Only</span>
              </div>
            </div>
            <div className="pt-2 border-t border-[#1E293B] text-[11px] text-[#94A3B8] leading-relaxed">
              {mlStatus?.loaded && mlStatus.metrics ? (
                <>
                  <strong className="text-[#34D399]">Colab ML Model Active:</strong>{' '}
                  {mlStatus.sampleCount} multilingual samples · {mlStatus.featureCount} char n-gram features · CV F1{' '}
                  {(mlStatus.metrics.cvMacroF1 * 100).toFixed(1)}% vs keyword baseline{' '}
                  {(mlStatus.metrics.baselineKeywordAccuracy * 100).toFixed(1)}%.
                </>
              ) : (
                <>
                  <strong className="text-[#FDE68A]">Colab Training Pipeline Ready:</strong> Run{' '}
                  <span className="font-mono-tabular text-[#CBD5E1]">ml/caredesk_dept_classifier.ipynb</span> on{' '}
                  <span className="font-mono-tabular text-[#CBD5E1]">ml/training_data.csv</span> and place{' '}
                  <span className="font-mono-tabular text-[#CBD5E1]">dept_classifier_model.json</span> in{' '}
                  <span className="font-mono-tabular text-[#CBD5E1]">server/</span> to switch live routing to trained ML weights.
                </>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#2DD4BF]" />
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Product Brief &amp; Deployment Model
              </h2>
            </div>

            <div className="space-y-2.5 text-xs text-[#94A3B8] leading-relaxed">
              <div>
                <div className="text-[#E2E8F0] font-semibold">Target Users</div>
                <p>Multi-specialty OPD front-desk teams managing 23 clinical departments, triage nurses managing clinical escalations, doctors managing 40-minute patient queues and leave status, hospital administrators monitoring no-show/queue KPIs, and patients calling in English, Hindi, Hinglish, or Kannada.</p>
              </div>
              <div>
                <div className="text-[#E2E8F0] font-semibold">Deployment Model &amp; Cost Strategy</div>
                <p>Single full-stack Node/Express + React web service running on zero-billing demo infrastructure (free-tier Gemini Flash-Lite STT/chat + unlimited chunked MP3 TTS) so unlimited judge demos run without quota lockouts.</p>
              </div>
              <div>
                <div className="text-[#E2E8F0] font-semibold">Measured Latency Targets</div>
                <p className="font-mono-tabular text-[11px] text-[#CBD5E1]">
                  Guardrail: &lt;40 ms (observed ~4–6 ms) · STT: ~1.1–3.2 s · LLM Turn: ~0.9–4.5 s · TTS MP3: ~130–400 ms
                </p>
              </div>
              <div>
                <div className="text-[#E2E8F0] font-semibold">Production Hardening Roadmap</div>
                <p>Swap stateful mock store with PostgreSQL + Redis TTL slot locks, connect HL7 FHIR / ABDM hospital EHR records, add Exotel/SIP telephony trunks for PSTN phone calls, and enforce RBAC staff auth with encrypted audit storage &amp; immutable Restored Bin.</p>
              </div>
            </div>
          </div>
        </section>

        {/* Real vs Mock Disclosure Table */}
        <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
            Honest Real vs Mock Integration Disclosure
          </h2>
          <div className="overflow-x-auto rounded-lg border border-[#1E293B]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#0D1219] text-[#64748B] border-b border-[#1E293B]">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Subsystem</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold">Implementation Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {REAL_VS_MOCK.map((item) => (
                  <tr key={item.component} className="hover:bg-[#141B24]/60">
                    <td className="py-2.5 px-3 font-medium text-[#F1F5F9] whitespace-nowrap">
                      {item.component}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`font-mono-tabular text-[11px] font-semibold ${
                          item.mode === 'Real'
                            ? 'text-[#34D399]'
                            : item.mode === 'Mock API'
                            ? 'text-[#FBBF24]'
                            : 'text-[#38BDF8]'
                        }`}
                      >
                        {item.mode}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[#94A3B8]">{item.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 3-Journey Demo Guide (Deliverable #02) */}
        <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#2DD4BF]" />
            <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
              3-Journey Finale Demo Script (PS 01 Deliverable #02)
            </h2>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {DEMO_JOURNEYS.map((journey) => (
              <div
                key={journey.number}
                className={`rounded-xl border p-4 space-y-2.5 ${journey.tone}`}
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono-tabular text-xs font-bold opacity-80">
                    {journey.number}
                  </span>
                  <h3 className="font-display text-xs font-semibold text-[#F1F5F9]">
                    {journey.title}
                  </h3>
                </div>
                <ol className="space-y-1.5 text-[11px] text-[#CBD5E1] list-decimal list-inside leading-relaxed">
                  {journey.steps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

