# CODERED'26 · Cassette Labs / PS 01 — The Autonomous Hospital Receptionist

Saved reference checklist for **Team Innov8ors** (Offline Finale: **28–29 Dec 2026 · BMSIT&M, Bengaluru**).

## Required Capabilities
- [x] **01 Live voice interface**: Mic capture (WebM/Opus), VAD (`850 ms` pause), barge-in Interrupt, Gemini audio STT, and multilingual MP3 TTS. *(Disclosed honestly as chunked turn-based audio rather than raw token streaming.)*
- [x] **02 Patient-journey state machine**: Persistent 5-stage pipeline (`Greeting → ID Check → Intent → Booking → WhatsApp`), `APL-` permanent / `TEMP-` temporary UHIDs, returning patient check-in with Privacy Lock, and Digital OPD Card.
- [x] **03 Hospital tool integrations**: 9 server-side mock hospital APIs (`register_new_patient`, `verify_patient_uhid`, `check_opd_availability`, `book_appointment_and_dispatch_whatsapp`, `reschedule_appointment`, `check_queue_status`, `check_billing_and_reports`, `log_post_visit_followup`, `trigger_emergency_handoff`) + `503` failure simulation toggle.
- [x] **04 Grounded hospital knowledge**: 6 approved SOPs (Cardiology, Endocrinology, Orthopedics, Ophthalmology, General Medicine, plus Hospital FAQs, Insurance & Visiting Hours) with no-hallucination slot/department limits.
- [x] **05 Clinical-safety and escalation layer**: Deterministic zero-LLM guardrails (`<40 ms`) blocking diagnosis/prescriptions, prompt injections, privacy probes, and immediately escalating red flags across EN/HI/Hinglish/KN.
- [x] **06 Human handoff mechanism**: Two-tier **RED (Triage Nurse · ESI Level 1)** vs **ORANGE (Front Desk · Human Request / Distress)** with summary, urgency, reason, and 1-click **Escalate to Nurse (RED)** on the staff side.
- [x] **07 Multilingual support**: English, Hindi, Hinglish (code-switching), and Kannada.
- [x] **08 Supervisor dashboard**: Live calls, extracted state, tool calls, global RED/ORANGE alert banner + chime, audit log, duplicate review (`Dup?`), and Quick Front-Desk Check-In & Outreach queue.

## Scope, Safety & Technical Rules
- [x] **Always provide an obvious path to a human staff member**: `Talk to Staff` (ORANGE Front Desk) is always clickable on the patient screen; clinical red flags automatically escalate to `Talk to Human Nurse` (RED).
- [x] **Minimal sensitive data exposure**: Phone numbers masked in UI and SHA-256 hashed server-side; Privacy Lock on returning patient lookup; staff console passcode-gated.
- [x] **Audit trail**: Timestamped log of deterministic hits, tool calls, escalations, dedup reviews, and desk check-ins.
- [x] **Disclose AI boundary & mock systems**: Explicit table in **Architecture** separating deterministic rules, Colab ML / fallback router, Gemini AI models, and realistic mock hospital APIs.
- [x] **Failure & fallback behavior**: `503` simulated tool failure recovery toggle + multi-model Gemini failover.

## Optional Bonus Features
- [x] **Proactive outreach**: One-click `Mark No-Show · Recover` and `Post-Visit Follow-Up` actions in Staff → Patients (queued honestly until live Meta WhatsApp API keys are configured).
- [x] **Beyond-voice channels**: Web companion + Digital OPD Card PNG + WhatsApp Cloud API webhook & confirmation card.
- [x] **Deeper multilingual coverage**: Kannada + Hinglish code-switching.
- [x] **Workflow analytics**: Live card derived from real call/patient/handoff history (language split, escalation split, department load, attendance/no-show counts) alongside projected no-show model.

## Deliverables
- [x] **01 Working end-to-end prototype**
- [x] **02 Journey demo** (3 journeys documented in Architecture tab)
- [x] **03 Supervisor/staff dashboard**
- [x] **04 Architecture diagram**
- [x] **05 Evaluation report** — **50 / 50 passed (100%)**, **100% Red-Flag Recall (7/7)**, Avg 1571 ms / P95 4450 ms / Guardrail 1 ms; ready to export via **Report (.md)** and **JSON**.
- [x] **06 Product brief** (in Architecture tab)

## Pending External Merges / Deployment
- [ ] Merge teammate's **LiveKit 2-way nurse voice call** (unique room per `callId`) + **live WhatsApp Meta Cloud API** keys (exclude `.env`).
- [x] Add trained Colab `server/dept_classifier_model.json` so router switches from `rule_fallback` to `colab_ml_model` (loaded: 180 samples, 3,500 features, 84.4% holdout accuracy).
- [ ] Deploy merged build to Render (with env vars) and wrap HTTPS URL into APK with microphone permission.
