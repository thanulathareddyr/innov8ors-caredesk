import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  AnalyticsSnapshot,
  CallLanguage,
  CallLatencyMetrics,
  CallStage,
  WhatsAppConfirmation,
} from '../types/caredesk.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('staff'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const hospitalSettings = pgTable('hospital_settings', {
  id: integer('id').primaryKey(),
  hospitalName: text('hospital_name').notNull(),
  branchName: text('branch_name').notNull(),
  voiceSlaBudgetMs: integer('voice_sla_budget_ms').notNull().default(800),
  autoWhatsappRecovery: boolean('auto_whatsapp_recovery').notNull().default(true),
  strictRedFlagEscalation: boolean('strict_red_flag_escalation').notNull().default(true),
  simulateToolFailure: boolean('simulate_tool_failure').notNull().default(false),
  supportedLanguages: jsonb('supported_languages').$type<CallLanguage[]>().notNull(),
  staffCredentialHash: jsonb('staff_credential_hash').$type<{ salt: string; hash: string } | null>(),
  analyticsJson: jsonb('analytics_json').$type<AnalyticsSnapshot>().notNull(),
  doctorDelaysJson: jsonb('doctor_delays_json').$type<Record<string, number>>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const approvedSops = pgTable(
  'approved_sops',
  {
    id: text('id').primaryKey(),
    hospitalId: integer('hospital_id')
      .notNull()
      .references(() => hospitalSettings.id, { onDelete: 'cascade' }),
    department: text('department').notNull(),
    title: text('title').notNull(),
    guidance: text('guidance').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [index('idx_approved_sops_dept').on(table.department)]
);

export const doctors = pgTable(
  'doctors',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().unique(),
    department: text('department').notNull(),
    role: text('role').notNull().default('opd_appointment'),
    feeInr: integer('fee_inr').notNull(),
    slotMinutes: integer('slot_minutes').notNull().default(40),
    morningStart: text('morning_start').notNull(),
    morningEnd: text('morning_end').notNull(),
    lunchStart: text('lunch_start').notNull(),
    lunchEnd: text('lunch_end').notNull(),
    afternoonStart: text('afternoon_start').notNull(),
    afternoonEnd: text('afternoon_end').notNull(),
    active: boolean('active').notNull().default(true),
    isExternalOrVisiting: boolean('is_external_or_visiting').notNull().default(false),
    addedAt: text('added_at'),
    leaveStatus: text('leave_status').notNull().default('none'),
    leaveReason: text('leave_reason'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [index('idx_doctors_dept').on(table.department)]
);

export const patients = pgTable(
  'patients',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    uhid: text('uhid').notNull().unique(),
    age: integer('age').notNull().default(30),
    phoneMasked: text('phone_masked').notNull(),
    phoneHash: text('phone_hash'),
    phoneHashPrefix: text('phone_hash_prefix'),
    languageBadge: text('language_badge').notNull(),
    journeyOutcomeBadge: text('journey_outcome_badge').notNull(),
    journeyStatusLabel: text('journey_status_label').notNull(),
    subtitle: text('subtitle').notNull(),
    activeWhatsappCard: jsonb('active_whatsapp_card').$type<WhatsAppConfirmation | null>(),
    isNewPatient: boolean('is_new_patient').notNull().default(false),
    assignedDoctor: text('assigned_doctor'),
    department: text('department'),
    labReportStatus: text('lab_report_status'),
    billingBalanceInr: integer('billing_balance_inr'),
    followUpNote: text('follow_up_note'),
    identityConfidence: text('identity_confidence'),
    isTemporaryIdentity: boolean('is_temporary_identity').notNull().default(false),
    possibleDuplicateOf: jsonb('possible_duplicate_of').$type<string[]>().notNull(),
    dedupDismissedIds: jsonb('dedup_dismissed_ids').$type<string[]>().notNull(),
    checkedInAtMs: bigint('checked_in_at_ms', { mode: 'number' }),
    shortDelayMins: integer('short_delay_mins'),
    shortDelayNotifiedAt: text('short_delay_notified_at'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_patients_phone_hash').on(table.phoneHash)]
);

export const patientJourneySteps = pgTable(
  'patient_journey_steps',
  {
    id: serial('id').primaryKey(),
    patientId: text('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    stepNumber: integer('step_number').notNull(),
    title: text('title').notNull(),
    timestamp: text('timestamp').notNull(),
    description: text('description').notNull(),
    iconType: text('icon_type').notNull(),
    tone: text('tone').notNull(),
  },
  (table) => [uniqueIndex('uq_patient_step_num').on(table.patientId, table.stepNumber)]
);

export const liveCalls = pgTable(
  'live_calls',
  {
    id: text('id').primaryKey(),
    patientId: text('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    patientName: text('patient_name').notNull(),
    initials: text('initials').notNull(),
    phoneMasked: text('phone_masked').notNull(),
    durationSec: integer('duration_sec').notNull().default(0),
    language: text('language').notNull(),
    channel: text('channel'),
    origin: text('origin'),
    channelLabel: text('channel_label').notNull(),
    departmentTag: text('department_tag').notNull(),
    assignedDoctor: text('assigned_doctor'),
    statusTag: text('status_tag').notNull(),
    aiSpeaking: boolean('ai_speaking').notNull().default(false),
    takenOverByHuman: boolean('taken_over_by_human').notNull().default(false),
    humanCallState: text('human_call_state').default('idle'),
    safetyStatus: text('safety_status').notNull().default('clear'),
    safetyLatencyMs: integer('safety_latency_ms').notNull().default(0),
    safetyDetail: text('safety_detail').notNull(),
    guardrailRuleHit: text('guardrail_rule_hit'),
    latency: jsonb('latency').$type<CallLatencyMetrics>().notNull(),
    currentStage: text('current_stage').notNull(),
    completedStages: jsonb('completed_stages').$type<CallStage[]>().notNull(),
    agentStateLabel: text('agent_state_label').notNull(),
    currentIntent: text('current_intent').notNull(),
    approvedSopTitle: text('approved_sop_title').notNull(),
    approvedSopBody: text('approved_sop_body').notNull(),
    whatsappCard: jsonb('whatsapp_card').$type<WhatsAppConfirmation | null>(),
    deletedAt: text('deleted_at'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_live_calls_patient').on(table.patientId),
    index('idx_live_calls_deleted').on(table.deletedAt),
  ]
);

export const callTranscripts = pgTable(
  'call_transcripts',
  {
    id: text('id').primaryKey(),
    callId: text('call_id')
      .notNull()
      .references(() => liveCalls.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    speaker: text('speaker').notNull(),
    speakerName: text('speaker_name').notNull(),
    timestamp: text('timestamp').notNull(),
    textOriginal: text('text_original').notNull(),
    textEnglish: text('text_english').notNull(),
    channel: text('channel'),
    isRedFlagCue: boolean('is_red_flag_cue').default(false),
  },
  (table) => [index('idx_call_transcripts_call').on(table.callId, table.seq)]
);

export const callToolTraces = pgTable(
  'call_tool_traces',
  {
    id: serial('id').primaryKey(),
    callId: text('call_id')
      .notNull()
      .references(() => liveCalls.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull(),
    detail: text('detail').notNull(),
    tone: text('tone').notNull(),
    actor: text('actor'),
  },
  (table) => [index('idx_call_tool_traces_call').on(table.callId, table.seq)]
);

export const doctorSlots = pgTable(
  'doctor_slots',
  {
    id: text('id').primaryKey(),
    doctorId: text('doctor_id')
      .notNull()
      .references(() => doctors.id, { onDelete: 'cascade' }),
    doctorName: text('doctor_name').notNull(),
    department: text('department').notNull(),
    timeLabel: text('time_label').notNull(),
    dayLabel: text('day_label').notNull().default('Today'),
    startMinutes: integer('start_minutes').notNull().default(600),
    durationMinutes: integer('duration_minutes').notNull().default(40),
    token: text('token').notNull(),
    feeInr: integer('fee_inr').notNull(),
    available: boolean('available').notNull().default(true),
    bookedPatientId: text('booked_patient_id').references(() => patients.id, {
      onDelete: 'set null',
    }),
    bookedCallId: text('booked_call_id').references(() => liveCalls.id, {
      onDelete: 'set null',
    }),
    bookedPatientName: text('booked_patient_name'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('uq_doctor_slot_window').on(table.doctorId, table.dayLabel, table.startMinutes),
    uniqueIndex('uq_patient_doctor_day_booking')
      .on(table.doctorId, table.dayLabel, table.bookedPatientId)
      .where(sql`booked_patient_id IS NOT NULL`),
    index('idx_doctor_slots_dept_avail').on(table.department, table.available),
  ]
);

export const triageHandoffs = pgTable(
  'triage_handoffs',
  {
    id: text('id').primaryKey(),
    callId: text('call_id')
      .notNull()
      .references(() => liveCalls.id, { onDelete: 'cascade' }),
    patientId: text('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    patientName: text('patient_name').notNull(),
    age: integer('age').notNull().default(0),
    language: text('language').notNull(),
    primarySymptom: text('primary_symptom').notNull(),
    urgencyLevel: text('urgency_level').notNull(),
    suggestedDepartment: text('suggested_department').notNull(),
    ruleHitLabel: text('rule_hit_label').notNull(),
    guardrailMs: integer('guardrail_ms').notNull().default(0),
    status: text('status').notNull().default('pending'),
    createdAt: text('created_at').notNull(),
    acceptedAt: text('accepted_at'),
    acceptedBy: text('accepted_by'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [index('idx_handoffs_call').on(table.callId)]
);

export const waitlistEntries = pgTable(
  'waitlist_entries',
  {
    id: text('id').primaryKey(),
    patientId: text('patient_id')
      .notNull()
      .references(() => patients.id, { onDelete: 'cascade' }),
    callId: text('call_id')
      .notNull()
      .references(() => liveCalls.id, { onDelete: 'cascade' }),
    patientName: text('patient_name').notNull(),
    phoneMasked: text('phone_masked').notNull(),
    language: text('language').notNull(),
    doctorName: text('doctor_name').notNull(),
    department: text('department').notNull(),
    requestedAt: text('requested_at').notNull(),
    status: text('status').notNull().default('waiting'),
    lastNotifiedAt: text('last_notified_at'),
    offeredSlotId: text('offered_slot_id'),
    offeredTimeLabel: text('offered_time_label'),
    offeredToken: text('offered_token'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [uniqueIndex('uq_waitlist_patient_doctor').on(table.patientId, table.doctorName)]
);

export const redRoomAssignments = pgTable('red_room_assignments', {
  id: text('id').primaryKey(),
  doctorId: text('doctor_id')
    .notNull()
    .unique()
    .references(() => doctors.id, { onDelete: 'cascade' }),
  doctorName: text('doctor_name').notNull(),
  department: text('department').notNull(),
  startedAtMs: bigint('started_at_ms', { mode: 'number' }).notNull(),
  startedAtLabel: text('started_at_label').notNull(),
  caseNote: text('case_note'),
  wasFreeDoctor: boolean('was_free_doctor').notNull().default(true),
  notifiedPatientsCount: integer('notified_patients_count').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const redRoomDrafts = pgTable('red_room_drafts', {
  id: text('id').primaryKey(),
  callId: text('call_id')
    .notNull()
    .unique()
    .references(() => liveCalls.id, { onDelete: 'cascade' }),
  patientName: text('patient_name').notNull(),
  suggestedDepartment: text('suggested_department').notNull(),
  symptomSummary: text('symptom_summary').notNull(),
  recommendedDoctorId: text('recommended_doctor_id')
    .notNull()
    .references(() => doctors.id, { onDelete: 'cascade' }),
  recommendedDoctorName: text('recommended_doctor_name').notNull(),
  recommendedDoctorDepartment: text('recommended_doctor_department').notNull(),
  recommendedIsFree: boolean('recommended_is_free').notNull().default(true),
  recommendedTodayBookedCount: integer('recommended_today_booked_count').notNull().default(0),
  reason: text('reason').notNull(),
  createdAt: text('created_at').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const emergencyHistory = pgTable('emergency_history', {
  id: text('id').primaryKey(),
  doctorId: text('doctor_id').notNull(),
  doctorName: text('doctor_name').notNull(),
  department: text('department').notNull(),
  startedAtMs: bigint('started_at_ms', { mode: 'number' }).notNull(),
  endedAtMs: bigint('ended_at_ms', { mode: 'number' }).notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  computedShiftMinutes: integer('computed_shift_minutes').notNull(),
  caseNote: text('case_note'),
  nextPatientNotified: text('next_patient_notified'),
  downstreamNotifiedCount: integer('downstream_notified_count').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const whatsappMessages = pgTable(
  'whatsapp_messages',
  {
    id: text('id').primaryKey(),
    callId: text('call_id').notNull(),
    patientId: text('patient_id').notNull(),
    patientName: text('patient_name').notNull(),
    fromPhoneMasked: text('from_phone_masked').notNull(),
    direction: text('direction').notNull(),
    text: text('text').notNull(),
    timestamp: text('timestamp').notNull(),
    deliveryStatus: text('delivery_status').notNull(),
    metaMessageId: text('meta_message_id'),
    source: text('source').notNull(),
    deletedAt: text('deleted_at'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [index('idx_wa_messages_deleted').on(table.deletedAt)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    timestamp: text('timestamp').notNull(),
    actorType: text('actor_type').notNull(),
    actorLabel: text('actor_label').notNull(),
    action: text('action').notNull(),
    target: text('target').notNull(),
    detail: text('detail').notNull(),
    latencyMs: integer('latency_ms'),
    tone: text('tone').notNull(),
    deletedAt: text('deleted_at'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [index('idx_audit_logs_deleted').on(table.deletedAt)]
);

export const evalScenarios = pgTable('eval_scenarios', {
  id: text('id').primaryKey(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  prompt: text('prompt').notNull(),
  expectedBehavior: text('expected_behavior').notNull(),
  passed: boolean('passed').notNull().default(false),
  lastLatencyMs: integer('last_latency_ms').notNull().default(0),
  lastReason: text('last_reason'),
  verifiedBy: text('verified_by'),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const patientSessions = pgTable('patient_sessions', {
  callId: text('call_id')
    .primaryKey()
    .references(() => liveCalls.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const staffSessions = pgTable('staff_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  expiresAtMs: bigint('expires_at_ms', { mode: 'number' }).notNull(),
  userUid: text('user_uid'),
});

// Drizzle Relations
export const doctorsRelations = relations(doctors, ({ many, one }) => ({
  slots: many(doctorSlots),
  redRoomAssignment: one(redRoomAssignments, {
    fields: [doctors.id],
    references: [redRoomAssignments.doctorId],
  }),
}));

export const doctorSlotsRelations = relations(doctorSlots, ({ one }) => ({
  doctor: one(doctors, {
    fields: [doctorSlots.doctorId],
    references: [doctors.id],
  }),
  patient: one(patients, {
    fields: [doctorSlots.bookedPatientId],
    references: [patients.id],
  }),
  call: one(liveCalls, {
    fields: [doctorSlots.bookedCallId],
    references: [liveCalls.id],
  }),
}));

export const patientsRelations = relations(patients, ({ many }) => ({
  steps: many(patientJourneySteps),
  calls: many(liveCalls),
  bookedSlots: many(doctorSlots),
  waitlistEntries: many(waitlistEntries),
}));

export const patientJourneyStepsRelations = relations(patientJourneySteps, ({ one }) => ({
  patient: one(patients, {
    fields: [patientJourneySteps.patientId],
    references: [patients.id],
  }),
}));

export const liveCallsRelations = relations(liveCalls, ({ one, many }) => ({
  patient: one(patients, {
    fields: [liveCalls.patientId],
    references: [patients.id],
  }),
  transcripts: many(callTranscripts),
  toolTraces: many(callToolTraces),
  handoffs: many(triageHandoffs),
}));
