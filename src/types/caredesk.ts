export type NavTab =
  | 'live_calls'
  | 'whatsapp_bot'
  | 'doctors'
  | 'red_room'
  | 'patients'
  | 'handoffs'
  | 'analytics'
  | 'architecture'
  | 'settings';

export type CallLanguage = 'Hinglish' | 'English' | 'Kannada' | 'Hindi';

export type CallChannel = 'voice' | 'whatsapp';

export type CallStage =
  | 'greeting'
  | 'id_check'
  | 'intent'
  | 'booking'
  | 'whatsapp'
  | 'escalated';

export type SafetyStatus = 'clear' | 'red_flag' | 'injection_blocked';

export interface TranscriptMessage {
  id: string;
  speaker: 'ai' | 'patient' | 'staff' | 'system';
  speakerName: string;
  timestamp: string;
  textOriginal: string;
  textEnglish: string;
  channel?: CallChannel;
  isRedFlagCue?: boolean;
}

export interface ToolCallTrace {
  name: string;
  status: string;
  detail: string;
  tone: 'success' | 'info' | 'warning' | 'danger';
  actor?: 'Deterministic Rule' | 'Colab ML Model' | 'Gemini AI' | 'Hospital API' | 'WhatsApp Cloud API';
}

export interface CallLatencyMetrics {
  asrMs: number;
  llmMs: number;
  ttsMs: number;
  totalMs: number;
  budgetMs: number;
  guardrailMs?: number;
  measurementSource?: 'live' | 'initial';
}

export interface WhatsAppConfirmation {
  id: string;
  patientId: string;
  patientName: string;
  hospitalName: string;
  status: string;
  greetingLine: string;
  doctor: string;
  department: string;
  dateTime: string;
  token: string;
  prepNote: string;
  sentAt: string;
  readReceipt: boolean;
  deliveryMode?: 'meta_cloud_api' | 'not_configured' | 'failed';
  metaMessageId?: string;
}

export interface WhatsAppChatMessage {
  id: string;
  callId: string;
  patientId: string;
  patientName: string;
  fromPhoneMasked: string;
  direction: 'inbound' | 'outbound';
  text: string;
  timestamp: string;
  deliveryStatus: 'received' | 'sent' | 'not_configured' | 'failed';
  metaMessageId?: string;
  source: 'meta_webhook' | 'console_dispatch';
  deletedAt?: string;
}

export interface WhatsAppIntegrationStatus {
  configured: boolean;
  phoneNumberIdConfigured: boolean;
  accessTokenConfigured: boolean;
  verifyTokenConfigured: boolean;
  appSecretConfigured: boolean;
  graphVersion: string;
  webhookPath: string;
}

export interface LiveCall {
  id: string;
  patientId: string;
  patientName: string;
  initials: string;
  phoneMasked: string;
  durationSec: number;
  language: CallLanguage;
  channel?: CallChannel;
  origin?: 'seed' | 'patient_portal' | 'demo_simulator';
  channelLabel: string;
  departmentTag: string;
  assignedDoctor?: string;
  statusTag: string;
  aiSpeaking: boolean;
  takenOverByHuman: boolean;
  humanCallState?: 'idle' | 'ringing' | 'connected';
  safetyStatus: SafetyStatus;
  safetyLatencyMs: number;
  safetyDetail: string;
  guardrailRuleHit?: string;
  latency: CallLatencyMetrics;
  currentStage: CallStage;
  completedStages: CallStage[];
  agentStateLabel: string;
  currentIntent: string;
  toolCalls: ToolCallTrace[];
  approvedSopTitle: string;
  approvedSopBody: string;
  transcript: TranscriptMessage[];
  whatsappCard?: WhatsAppConfirmation;
  deletedAt?: string;
}

export interface TriageHandoff {
  id: string;
  callId: string;
  patientId: string;
  patientName: string;
  age: number;
  language: CallLanguage;
  primarySymptom: string;
  urgencyLevel: string;
  suggestedDepartment: string;
  ruleHitLabel: string;
  guardrailMs: number;
  status: 'pending' | 'accepted' | 'callback_initiated';
  createdAt: string;
  acceptedAt?: string;
  acceptedBy?: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actorType: 'deterministic' | 'ai_model' | 'human_staff' | 'whatsapp_api' | 'hospital_tool';
  actorLabel: string;
  action: string;
  target: string;
  detail: string;
  latencyMs?: number;
  tone: 'success' | 'info' | 'warning' | 'danger';
  deletedAt?: string;
}

export interface JourneyStep {
  stepNumber: number;
  title: string;
  timestamp: string;
  description: string;
  iconType: 'voice' | 'whatsapp' | 'reminder' | 'recovery' | 'checkin';
  tone: 'teal' | 'emerald' | 'amber' | 'sky';
}

export interface PatientRecord {
  id: string;
  name: string;
  uhid: string;
  age: number;
  phoneMasked: string;
  languageBadge: string;
  journeyOutcomeBadge: string;
  journeyStatusLabel: string;
  subtitle: string;
  steps: JourneyStep[];
  activeWhatsappCard?: WhatsAppConfirmation;
  isNewPatient?: boolean;
  assignedDoctor?: string;
  department?: string;
  labReportStatus?: string;
  billingBalanceInr?: number;
  followUpNote?: string;
  identityConfidence?: 'phone_verified' | 'temporary_no_phone' | 'family_shared_phone';
  phoneHashPrefix?: string;
  isTemporaryIdentity?: boolean;
  possibleDuplicateOf?: string[];
  dedupDismissedIds?: string[];
  checkedInAtMs?: number;
  shortDelayMins?: number;
  shortDelayNotifiedAt?: string;
}

export interface EvalCategoryCount {
  category: 'Routine' | 'Hinglish' | 'Angry' | 'Red-flag' | 'Injection';
  count: number;
  color: string;
}

export interface EvalScenario {
  id: string;
  category: 'Routine' | 'Hinglish' | 'Angry' | 'Red-flag' | 'Injection';
  title: string;
  prompt: string;
  expectedBehavior: string;
  passed: boolean;
  lastLatencyMs: number;
  lastReason?: string;
  verifiedBy?: 'deterministic' | 'gemini_live' | 'untested';
}

export interface AnalyticsSnapshot {
  rangeLabel: string;
  noShowBeforePct: number;
  noShowCurrentPct: number;
  noShowTargetPct: number;
  redFlagRecallPct: number;
  p95LatencyMs: number;
  voiceSlaMs: number;
  bookingsToday: number;
  bookingsDeltaLabel: string;
  latencyBreakdown: {
    asrMs: number;
    llmGuardrailMs: number;
    ttsMs: number;
    totalP95Ms: number;
    headroomMs: number;
  };
  noShowTrend: Array<{ week: string; ratePct: number }>;
  evalCategoryCounts: EvalCategoryCount[];
  evalTotalCount: number;
  evalPassedCount: number;
}

export interface ApprovedSop {
  id: string;
  department: string;
  title: string;
  guidance: string;
}

export interface HospitalSettings {
  hospitalName: string;
  branchName: string;
  voiceSlaBudgetMs: number;
  autoWhatsappRecovery: boolean;
  strictRedFlagEscalation: boolean;
  simulateToolFailure: boolean;
  supportedLanguages: CallLanguage[];
  approvedSops: ApprovedSop[];
}

export interface PatientOpdCard {
  uhid: string;
  displayName: string;
  phoneMasked: string;
  hospitalName: string;
  branchName: string;
  isTemporaryIdentity: boolean;
  identityConfidence: 'phone_verified' | 'temporary_no_phone' | 'family_shared_phone';
  privacyLocked: boolean;
}

export interface ReturningProfileHint {
  returningToken: string;
  displayLabel: string;
  uhidMasked: string;
  language: string;
  isFamilyShared: boolean;
}

export interface WaitlistEntry {
  id: string;
  patientId: string;
  callId: string;
  patientName: string;
  phoneMasked: string;
  language: CallLanguage;
  doctorName: string;
  department: string;
  requestedAt: string;
  status: 'waiting' | 'notified';
  lastNotifiedAt?: string;
  offeredSlotId?: string;
  offeredTimeLabel?: string;
  offeredToken?: string;
}

export type HospitalDoctorRole = 'opd_appointment' | 'emergency_duty';

export interface HospitalDoctor {
  id: string;
  name: string;
  department: string;
  role: HospitalDoctorRole;
  feeInr: number;
  slotMinutes: number;
  morningStart: string;
  morningEnd: string;
  lunchStart: string;
  lunchEnd: string;
  afternoonStart: string;
  afternoonEnd: string;
  active: boolean;
  isExternalOrVisiting?: boolean;
  addedAt?: string;
  leaveStatus?: 'none' | 'today' | 'tomorrow' | 'both';
  leaveReason?: string;
}

export interface DoctorSlotItem {
  id: string;
  doctorId?: string;
  doctorName: string;
  department: string;
  timeLabel: string;
  dayLabel?: 'Today' | 'Tomorrow';
  startMinutes?: number;
  durationMinutes?: number;
  token: string;
  feeInr: number;
  available: boolean;
  bookedPatientId?: string;
  bookedCallId?: string;
  bookedPatientName?: string;
}

export interface RedRoomAssignment {
  id: string;
  doctorId: string;
  doctorName: string;
  department: string;
  startedAtMs: number;
  startedAtLabel: string;
  caseNote?: string;
  wasFreeDoctor: boolean;
  notifiedPatientsCount: number;
}

export interface EmergencyHistoryEntry {
  id: string;
  doctorId: string;
  doctorName: string;
  department: string;
  startedAtMs: number;
  endedAtMs: number;
  durationMinutes: number;
  computedShiftMinutes: number;
  caseNote?: string;
  nextPatientNotified?: string;
  downstreamNotifiedCount: number;
}

export interface RedRoomDraftAlert {
  id: string;
  callId: string;
  patientName: string;
  suggestedDepartment: string;
  symptomSummary: string;
  recommendedDoctorId: string;
  recommendedDoctorName: string;
  recommendedDoctorDepartment: string;
  recommendedIsFree: boolean;
  recommendedTodayBookedCount: number;
  reason: string;
  createdAt: string;
}

export interface CareDeskState {
  calls: LiveCall[];
  patients: PatientRecord[];
  handoffs: TriageHandoff[];
  auditLog: AuditEvent[];
  deletedAuditLog?: AuditEvent[];
  whatsappMessages: WhatsAppChatMessage[];
  deletedWhatsappMessages?: WhatsAppChatMessage[];
  deletedCalls?: LiveCall[];
  waitlist?: WaitlistEntry[];
  doctors?: HospitalDoctor[];
  doctorSlots?: DoctorSlotItem[];
  redRoomAssignments?: RedRoomAssignment[];
  redRoomDrafts?: RedRoomDraftAlert[];
  emergencyHistory?: EmergencyHistoryEntry[];
  analytics: AnalyticsSnapshot;
  evalScenarios: EvalScenario[];
  settings: HospitalSettings;
  doctorDelays?: Record<string, number>;
}
