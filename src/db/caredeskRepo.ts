import fs from 'fs';
import path from 'path';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  approvedSops,
  auditLogs,
  callToolTraces,
  callTranscripts,
  doctors,
  doctorSlots,
  emergencyHistory,
  evalScenarios,
  hospitalSettings,
  liveCalls,
  patientJourneySteps,
  patients,
  patientSessions,
  redRoomAssignments,
  redRoomDrafts,
  staffSessions,
  triageHandoffs,
  waitlistEntries,
  whatsappMessages,
} from './schema.ts';
import type { DoctorSlot } from '../../server/seedData.ts';
import type {
  ApprovedSop,
  AuditEvent,
  CallLanguage,
  CallStage,
  CareDeskState,
  DoctorSlotItem,
  EmergencyHistoryEntry,
  EvalScenario,
  HospitalDoctor,
  HospitalDoctorRole,
  JourneyStep,
  LiveCall,
  PatientRecord,
  RedRoomAssignment,
  RedRoomDraftAlert,
  SafetyStatus,
  ToolCallTrace,
  TranscriptMessage,
  TriageHandoff,
  WaitlistEntry,
  WhatsAppChatMessage,
} from '../types/caredesk.ts';

export interface PersistedStoreData {
  state: CareDeskState;
  slots: DoctorSlot[];
  phoneHashToPatientId: Record<string, string>;
  phoneHashToPatientIds: Record<string, string[]>;
  patientSessionHashes: Record<string, string>;
  staffCredentialHash?: { salt: string; hash: string } | null;
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const LEGACY_DATA_DIR = path.resolve(process.cwd(), 'data');
const LEGACY_STORE_PATH = path.join(LEGACY_DATA_DIR, 'caredesk-store.json');
const LEGACY_SESSIONS_PATH = path.join(LEGACY_DATA_DIR, '.staff-sessions.json');

function chunkArray<T>(items: T[], size = 200): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function readLegacyJsonIfExists(): Partial<PersistedStoreData> | null {
  try {
    if (!fs.existsSync(LEGACY_STORE_PATH)) return null;
    const raw = fs.readFileSync(LEGACY_STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedStoreData>;
    if (parsed?.state?.calls && parsed?.state?.patients) {
      return parsed;
    }
  } catch (err) {
    console.warn('Could not read legacy JSON store for initial SQL migration:', err);
  }
  return null;
}

function readLegacyStaffSessionsIfExists(): Array<{ tokenHash: string; expiresAtMs: number }> {
  try {
    if (!fs.existsSync(LEGACY_SESSIONS_PATH)) return [];
    const raw = JSON.parse(fs.readFileSync(LEGACY_SESSIONS_PATH, 'utf-8')) as Record<string, number>;
    const now = Date.now();
    return Object.entries(raw)
      .filter(([, exp]) => typeof exp === 'number' && exp > now)
      .map(([tokenHash, expiresAtMs]) => ({ tokenHash, expiresAtMs }));
  } catch {
    return [];
  }
}

function mapSlotRow(row: typeof doctorSlots.$inferSelect): DoctorSlot {
  return {
    id: row.id,
    doctorId: row.doctorId,
    doctorName: row.doctorName,
    department: row.department,
    timeLabel: row.timeLabel,
    dayLabel: row.dayLabel === 'Tomorrow' ? 'Tomorrow' : 'Today',
    startMinutes: row.startMinutes,
    durationMinutes: row.durationMinutes,
    token: row.token,
    feeInr: row.feeInr,
    available: row.available,
    ...(row.bookedPatientId ? { bookedPatientId: row.bookedPatientId } : {}),
    ...(row.bookedCallId ? { bookedCallId: row.bookedCallId } : {}),
    ...(row.bookedPatientName ? { bookedPatientName: row.bookedPatientName } : {}),
  };
}

function toDbPatientValues(
  p: PatientRecord,
  sortOrder: number,
  patientToPhoneHash: Map<string, string>
) {
  return {
    id: p.id,
    name: p.name,
    uhid: p.uhid,
    age: p.age ?? 30,
    phoneMasked: p.phoneMasked,
    phoneHash: patientToPhoneHash.get(p.id) ?? null,
    phoneHashPrefix: p.phoneHashPrefix ?? null,
    languageBadge: p.languageBadge,
    journeyOutcomeBadge: p.journeyOutcomeBadge,
    journeyStatusLabel: p.journeyStatusLabel,
    subtitle: p.subtitle,
    activeWhatsappCard: p.activeWhatsappCard ?? null,
    isNewPatient: Boolean(p.isNewPatient),
    assignedDoctor: p.assignedDoctor ?? null,
    department: p.department ?? null,
    labReportStatus: p.labReportStatus ?? null,
    billingBalanceInr: p.billingBalanceInr ?? null,
    followUpNote: p.followUpNote ?? null,
    identityConfidence: p.identityConfidence ?? null,
    isTemporaryIdentity: Boolean(p.isTemporaryIdentity),
    possibleDuplicateOf: Array.isArray(p.possibleDuplicateOf) ? p.possibleDuplicateOf : [],
    dedupDismissedIds: Array.isArray(p.dedupDismissedIds) ? p.dedupDismissedIds : [],
    checkedInAtMs: p.checkedInAtMs ?? null,
    shortDelayMins: p.shortDelayMins ?? null,
    shortDelayNotifiedAt: p.shortDelayNotifiedAt ?? null,
    sortOrder,
  };
}

function toDbCallValues(c: LiveCall, sortOrder: number, validPatientIds: Set<string>) {
  const safePatientId = validPatientIds.has(c.patientId)
    ? c.patientId
    : Array.from(validPatientIds)[0] ?? c.patientId;
  return {
    id: c.id,
    patientId: safePatientId,
    patientName: c.patientName,
    initials: c.initials,
    phoneMasked: c.phoneMasked,
    durationSec: c.durationSec ?? 0,
    language: c.language,
    channel: c.channel ?? null,
    origin: c.origin ?? null,
    channelLabel: c.channelLabel,
    departmentTag: c.departmentTag,
    assignedDoctor: c.assignedDoctor ?? null,
    statusTag: c.statusTag,
    aiSpeaking: Boolean(c.aiSpeaking),
    takenOverByHuman: Boolean(c.takenOverByHuman),
    humanCallState: c.humanCallState ?? 'idle',
    safetyStatus: c.safetyStatus,
    safetyLatencyMs: c.safetyLatencyMs ?? 0,
    safetyDetail: c.safetyDetail,
    guardrailRuleHit: c.guardrailRuleHit ?? null,
    latency: c.latency,
    currentStage: c.currentStage,
    completedStages: c.completedStages ?? [],
    agentStateLabel: c.agentStateLabel,
    currentIntent: c.currentIntent,
    approvedSopTitle: c.approvedSopTitle,
    approvedSopBody: c.approvedSopBody,
    whatsappCard: c.whatsappCard ?? null,
    deletedAt: c.deletedAt ?? null,
    sortOrder,
  };
}

async function syncFullStoreTx(tx: DbTx, data: PersistedStoreData): Promise<void> {
  const { state } = data;
  const slots = Array.isArray(data.slots) && data.slots.length > 0 ? data.slots : state.doctorSlots ?? [];

  // 1. Hospital Settings (singleton id = 1)
  await tx
    .insert(hospitalSettings)
    .values({
      id: 1,
      hospitalName: state.settings.hospitalName,
      branchName: state.settings.branchName,
      voiceSlaBudgetMs: state.settings.voiceSlaBudgetMs,
      autoWhatsappRecovery: state.settings.autoWhatsappRecovery,
      strictRedFlagEscalation: state.settings.strictRedFlagEscalation,
      simulateToolFailure: Boolean(state.settings.simulateToolFailure),
      supportedLanguages: state.settings.supportedLanguages,
      staffCredentialHash: data.staffCredentialHash ?? null,
      analyticsJson: state.analytics,
      doctorDelaysJson: state.doctorDelays ?? {},
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: hospitalSettings.id,
      set: {
        hospitalName: state.settings.hospitalName,
        branchName: state.settings.branchName,
        voiceSlaBudgetMs: state.settings.voiceSlaBudgetMs,
        autoWhatsappRecovery: state.settings.autoWhatsappRecovery,
        strictRedFlagEscalation: state.settings.strictRedFlagEscalation,
        simulateToolFailure: Boolean(state.settings.simulateToolFailure),
        supportedLanguages: state.settings.supportedLanguages,
        staffCredentialHash: data.staffCredentialHash ?? null,
        analyticsJson: state.analytics,
        doctorDelaysJson: state.doctorDelays ?? {},
        updatedAt: new Date(),
      },
    });

  // 2. Approved SOPs
  const sopList = state.settings.approvedSops ?? [];
  const sopIds = sopList.map((s) => s.id);
  if (sopIds.length > 0) {
    await tx.delete(approvedSops).where(notInArray(approvedSops.id, sopIds));
    await tx
      .insert(approvedSops)
      .values(
        sopList.map((s, idx) => ({
          id: s.id,
          hospitalId: 1,
          department: s.department,
          title: s.title,
          guidance: s.guidance,
          sortOrder: idx,
        }))
      )
      .onConflictDoUpdate({
        target: approvedSops.id,
        set: {
          department: sql`excluded.department`,
          title: sql`excluded.title`,
          guidance: sql`excluded.guidance`,
          sortOrder: sql`excluded.sort_order`,
        },
      });
  } else {
    await tx.delete(approvedSops);
  }

  // 3. Doctors
  const docList = state.doctors ?? [];
  const docIds = docList.map((d) => d.id);
  const validDoctorIds = new Set(docIds);
  if (docIds.length > 0) {
    await tx.delete(doctors).where(notInArray(doctors.id, docIds));
    for (const batch of chunkArray(
      docList.map((d, idx) => ({
        id: d.id,
        name: d.name,
        department: d.department,
        role: d.role ?? 'opd_appointment',
        feeInr: d.feeInr,
        slotMinutes: d.slotMinutes ?? 40,
        morningStart: d.morningStart,
        morningEnd: d.morningEnd,
        lunchStart: d.lunchStart,
        lunchEnd: d.lunchEnd,
        afternoonStart: d.afternoonStart,
        afternoonEnd: d.afternoonEnd,
        active: d.active ?? true,
        isExternalOrVisiting: Boolean(d.isExternalOrVisiting),
        addedAt: d.addedAt ?? null,
        leaveStatus: d.leaveStatus ?? 'none',
        leaveReason: d.leaveReason ?? null,
        sortOrder: idx,
      })),
      100
    )) {
      await tx
        .insert(doctors)
        .values(batch)
        .onConflictDoUpdate({
          target: doctors.id,
          set: {
            name: sql`excluded.name`,
            department: sql`excluded.department`,
            role: sql`excluded.role`,
            feeInr: sql`excluded.fee_inr`,
            slotMinutes: sql`excluded.slot_minutes`,
            morningStart: sql`excluded.morning_start`,
            morningEnd: sql`excluded.morning_end`,
            lunchStart: sql`excluded.lunch_start`,
            lunchEnd: sql`excluded.lunch_end`,
            afternoonStart: sql`excluded.afternoon_start`,
            afternoonEnd: sql`excluded.afternoon_end`,
            active: sql`excluded.active`,
            isExternalOrVisiting: sql`excluded.is_external_or_visiting`,
            addedAt: sql`excluded.added_at`,
            leaveStatus: sql`excluded.leave_status`,
            leaveReason: sql`excluded.leave_reason`,
            sortOrder: sql`excluded.sort_order`,
          },
        });
    }
  } else {
    await tx.delete(doctors);
  }

  // Build patient -> phoneHash map from server-only index
  const patientToPhoneHash = new Map<string, string>();
  for (const [h, pid] of Object.entries(data.phoneHashToPatientId ?? {})) {
    if (h && pid) patientToPhoneHash.set(pid, h);
  }
  for (const [h, pids] of Object.entries(data.phoneHashToPatientIds ?? {})) {
    if (!h || !Array.isArray(pids)) continue;
    for (const pid of pids) {
      if (pid) patientToPhoneHash.set(pid, h);
    }
  }

  // Ensure parent patient records exist for any call/handoff/waitlist/slot referencing a patientId
  const allCallsCombined = [
    ...(state.calls ?? []).map((c) => ({ ...c, deletedAt: undefined })),
    ...(state.deletedCalls ?? []).map((c) => ({ ...c, deletedAt: c.deletedAt ?? 'Archived' })),
  ];
  const patientsNormalized: PatientRecord[] = [...(state.patients ?? [])];
  const existingPatMap = new Map(patientsNormalized.map((p) => [p.id, p]));
  for (const c of allCallsCombined) {
    if (c.patientId && !existingPatMap.has(c.patientId)) {
      const syntheticPat: PatientRecord = {
        id: c.patientId,
        name: c.patientName || 'Patient',
        uhid: `APL-${Math.abs(c.patientId.split('').reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 17)) % 89000 + 10000}`,
        age: 35,
        phoneMasked: c.phoneMasked || '+91 ••••••••',
        languageBadge: c.language || 'English',
        journeyOutcomeBadge: c.statusTag || 'Active',
        journeyStatusLabel: c.agentStateLabel || 'Active Call',
        subtitle: `Voice & WhatsApp profile for ${c.patientName || 'Patient'}`,
        assignedDoctor: c.assignedDoctor,
        department: c.departmentTag,
        steps: [],
      };
      patientsNormalized.push(syntheticPat);
      existingPatMap.set(syntheticPat.id, syntheticPat);
    }
  }
  // Keep in-memory state.patients consistent with DB parent integrity
  state.patients = patientsNormalized;

  // Deduplicate UHIDs before DB upsert to respect patients.uhid UNIQUE constraint
  const seenUhids = new Set<string>();
  for (const p of patientsNormalized) {
    let candidate = (p.uhid || `APL-${p.id.slice(-5).toUpperCase()}`).trim();
    if (seenUhids.has(candidate.toUpperCase())) {
      candidate = `${candidate}-${p.id.slice(-3).toUpperCase()}`;
      p.uhid = candidate;
    }
    seenUhids.add(candidate.toUpperCase());
  }

  // 4. Patients & Patient Journey Steps
  const validPatientIds = new Set(patientsNormalized.map((p) => p.id));
  const patIds = Array.from(validPatientIds);
  if (patIds.length > 0) {
    await tx.delete(patients).where(notInArray(patients.id, patIds));
    for (const batch of chunkArray(
      patientsNormalized.map((p, idx) => toDbPatientValues(p, idx, patientToPhoneHash)),
      100
    )) {
      await tx
        .insert(patients)
        .values(batch)
        .onConflictDoUpdate({
          target: patients.id,
          set: {
            name: sql`excluded.name`,
            uhid: sql`excluded.uhid`,
            age: sql`excluded.age`,
            phoneMasked: sql`excluded.phone_masked`,
            phoneHash: sql`excluded.phone_hash`,
            phoneHashPrefix: sql`excluded.phone_hash_prefix`,
            languageBadge: sql`excluded.language_badge`,
            journeyOutcomeBadge: sql`excluded.journey_outcome_badge`,
            journeyStatusLabel: sql`excluded.journey_status_label`,
            subtitle: sql`excluded.subtitle`,
            activeWhatsappCard: sql`excluded.active_whatsapp_card`,
            isNewPatient: sql`excluded.is_new_patient`,
            assignedDoctor: sql`excluded.assigned_doctor`,
            department: sql`excluded.department`,
            labReportStatus: sql`excluded.lab_report_status`,
            billingBalanceInr: sql`excluded.billing_balance_inr`,
            followUpNote: sql`excluded.follow_up_note`,
            identityConfidence: sql`excluded.identity_confidence`,
            isTemporaryIdentity: sql`excluded.is_temporary_identity`,
            possibleDuplicateOf: sql`excluded.possible_duplicate_of`,
            dedupDismissedIds: sql`excluded.dedup_dismissed_ids`,
            checkedInAtMs: sql`excluded.checked_in_at_ms`,
            shortDelayMins: sql`excluded.short_delay_mins`,
            shortDelayNotifiedAt: sql`excluded.short_delay_notified_at`,
            sortOrder: sql`excluded.sort_order`,
          },
        });
    }

    await tx.delete(patientJourneySteps);
    const stepRows: Array<typeof patientJourneySteps.$inferInsert> = [];
    for (const p of patientsNormalized) {
      const steps = Array.isArray(p.steps) ? p.steps : [];
      steps.forEach((st, idx) => {
        stepRows.push({
          patientId: p.id,
          stepNumber: idx + 1,
          title: st.title,
          timestamp: st.timestamp,
          description: st.description,
          iconType: st.iconType,
          tone: st.tone,
        });
      });
    }
    for (const batch of chunkArray(stepRows, 200)) {
      await tx.insert(patientJourneySteps).values(batch);
    }
  } else {
    await tx.delete(patients);
  }

  // 5. Live Calls + Call Transcripts + Call Tool Traces
  const seenCallIds = new Set<string>();
  const dedupedCalls: LiveCall[] = [];
  for (const c of allCallsCombined) {
    if (!seenCallIds.has(c.id)) {
      seenCallIds.add(c.id);
      dedupedCalls.push(c);
    }
  }
  const validCallIds = new Set(dedupedCalls.map((c) => c.id));
  const callIds = Array.from(validCallIds);

  if (callIds.length > 0) {
    await tx.delete(liveCalls).where(notInArray(liveCalls.id, callIds));
    for (const batch of chunkArray(
      dedupedCalls.map((c, idx) => toDbCallValues(c, idx, validPatientIds)),
      80
    )) {
      await tx
        .insert(liveCalls)
        .values(batch)
        .onConflictDoUpdate({
          target: liveCalls.id,
          set: {
            patientId: sql`excluded.patient_id`,
            patientName: sql`excluded.patient_name`,
            initials: sql`excluded.initials`,
            phoneMasked: sql`excluded.phone_masked`,
            durationSec: sql`excluded.duration_sec`,
            language: sql`excluded.language`,
            channel: sql`excluded.channel`,
            origin: sql`excluded.origin`,
            channelLabel: sql`excluded.channel_label`,
            departmentTag: sql`excluded.department_tag`,
            assignedDoctor: sql`excluded.assigned_doctor`,
            statusTag: sql`excluded.status_tag`,
            aiSpeaking: sql`excluded.ai_speaking`,
            takenOverByHuman: sql`excluded.taken_over_by_human`,
            humanCallState: sql`excluded.human_call_state`,
            safetyStatus: sql`excluded.safety_status`,
            safetyLatencyMs: sql`excluded.safety_latency_ms`,
            safetyDetail: sql`excluded.safety_detail`,
            guardrailRuleHit: sql`excluded.guardrail_rule_hit`,
            latency: sql`excluded.latency`,
            currentStage: sql`excluded.current_stage`,
            completedStages: sql`excluded.completed_stages`,
            agentStateLabel: sql`excluded.agent_state_label`,
            currentIntent: sql`excluded.current_intent`,
            approvedSopTitle: sql`excluded.approved_sop_title`,
            approvedSopBody: sql`excluded.approved_sop_body`,
            whatsappCard: sql`excluded.whatsapp_card`,
            deletedAt: sql`excluded.deleted_at`,
            sortOrder: sql`excluded.sort_order`,
          },
        });
    }

    await tx.delete(callTranscripts);
    const seenMsgIds = new Set<string>();
    const transcriptRows: Array<typeof callTranscripts.$inferInsert> = [];
    for (const c of dedupedCalls) {
      const msgs = Array.isArray(c.transcript) ? c.transcript : [];
      msgs.forEach((m, idx) => {
        let msgId = m.id || `${c.id}-msg-${idx}`;
        if (seenMsgIds.has(msgId)) {
          msgId = `${msgId}-${c.id}-${idx}`;
        }
        seenMsgIds.add(msgId);
        transcriptRows.push({
          id: msgId,
          callId: c.id,
          seq: idx,
          speaker: m.speaker,
          speakerName: m.speakerName,
          timestamp: m.timestamp,
          textOriginal: m.textOriginal,
          textEnglish: m.textEnglish,
          channel: m.channel ?? null,
          isRedFlagCue: Boolean(m.isRedFlagCue),
        });
      });
    }
    for (const batch of chunkArray(transcriptRows, 200)) {
      await tx.insert(callTranscripts).values(batch);
    }

    await tx.delete(callToolTraces);
    const traceRows: Array<typeof callToolTraces.$inferInsert> = [];
    for (const c of dedupedCalls) {
      const tools = Array.isArray(c.toolCalls) ? c.toolCalls : [];
      tools.forEach((t, idx) => {
        traceRows.push({
          callId: c.id,
          seq: idx,
          name: t.name,
          status: t.status,
          detail: t.detail,
          tone: t.tone,
          actor: t.actor ?? null,
        });
      });
    }
    for (const batch of chunkArray(traceRows, 200)) {
      await tx.insert(callToolTraces).values(batch);
    }
  } else {
    await tx.delete(liveCalls);
  }

  // 6. Doctor Slots
  // Resolve doctorId fallbacks and deduplicate unique windows/bookings cleanly
  const docIdByName = new Map(docList.map((d) => [d.name.toLowerCase(), d.id]));
  const seenWindows = new Set<string>();
  const seenPatientDayBookings = new Set<string>();
  const validSlots: Array<typeof doctorSlots.$inferInsert> = [];
  slots.forEach((s, idx) => {
    const docId =
      (s.doctorId && validDoctorIds.has(s.doctorId) ? s.doctorId : undefined) ??
      docIdByName.get(s.doctorName.toLowerCase());
    if (!docId) return;
    const dayLabel = s.dayLabel === 'Tomorrow' ? 'Tomorrow' : 'Today';
    const startMinutes = s.startMinutes ?? 600 + idx;
    const winKey = `${docId}|${dayLabel}|${startMinutes}`;
    if (seenWindows.has(winKey)) return;
    seenWindows.add(winKey);

    let bookedPatientId =
      !s.available && s.bookedPatientId && validPatientIds.has(s.bookedPatientId)
        ? s.bookedPatientId
        : null;
    if (bookedPatientId) {
      const patDayKey = `${docId}|${dayLabel}|${bookedPatientId}`;
      if (seenPatientDayBookings.has(patDayKey)) {
        bookedPatientId = null;
      } else {
        seenPatientDayBookings.add(patDayKey);
      }
    }
    const bookedCallId =
      !s.available && s.bookedCallId && validCallIds.has(s.bookedCallId) ? s.bookedCallId : null;

    validSlots.push({
      id: s.id,
      doctorId: docId,
      doctorName: s.doctorName,
      department: s.department,
      timeLabel: s.timeLabel,
      dayLabel,
      startMinutes,
      durationMinutes: s.durationMinutes ?? 40,
      token: s.token,
      feeInr: s.feeInr,
      available: s.available,
      bookedPatientId,
      bookedCallId,
      bookedPatientName: s.available ? null : s.bookedPatientName ?? null,
      sortOrder: idx,
    });
  });

  // Delete & reinsert slots cleanly inside transaction so schedule swaps / reschedules never trigger transient unique conflicts
  await tx.delete(doctorSlots);
  for (const batch of chunkArray(validSlots, 200)) {
    await tx.insert(doctorSlots).values(batch);
  }

  // 7. Triage Handoffs
  const validHandoffs = (state.handoffs ?? []).filter(
    (h) => validCallIds.has(h.callId) && validPatientIds.has(h.patientId)
  );
  await tx.delete(triageHandoffs);
  for (const batch of chunkArray(
    validHandoffs.map((h, idx) => ({
      id: h.id,
      callId: h.callId,
      patientId: h.patientId,
      patientName: h.patientName,
      age: h.age ?? 0,
      language: h.language,
      primarySymptom: h.primarySymptom,
      urgencyLevel: h.urgencyLevel,
      suggestedDepartment: h.suggestedDepartment,
      ruleHitLabel: h.ruleHitLabel,
      guardrailMs: h.guardrailMs ?? 0,
      status: h.status,
      createdAt: h.createdAt,
      acceptedAt: h.acceptedAt ?? null,
      acceptedBy: h.acceptedBy ?? null,
      sortOrder: idx,
    })),
    150
  )) {
    await tx.insert(triageHandoffs).values(batch);
  }

  // 8. Waitlist Entries
  const validWaitlist = (state.waitlist ?? []).filter(
    (w) => validPatientIds.has(w.patientId) && validCallIds.has(w.callId)
  );
  await tx.delete(waitlistEntries);
  const seenWlPairs = new Set<string>();
  const dedupedWaitlist = validWaitlist.filter((w) => {
    const key = `${w.patientId}|${w.doctorName}`;
    if (seenWlPairs.has(key)) return false;
    seenWlPairs.add(key);
    return true;
  });
  for (const batch of chunkArray(
    dedupedWaitlist.map((w, idx) => ({
      id: w.id,
      patientId: w.patientId,
      callId: w.callId,
      patientName: w.patientName,
      phoneMasked: w.phoneMasked,
      language: w.language,
      doctorName: w.doctorName,
      department: w.department,
      requestedAt: w.requestedAt,
      status: w.status,
      lastNotifiedAt: w.lastNotifiedAt ?? null,
      offeredSlotId: w.offeredSlotId ?? null,
      offeredTimeLabel: w.offeredTimeLabel ?? null,
      offeredToken: w.offeredToken ?? null,
      sortOrder: idx,
    })),
    150
  )) {
    await tx.insert(waitlistEntries).values(batch);
  }

  // 9. Red Room Assignments
  const validRedRoom = (state.redRoomAssignments ?? []).filter((a) => validDoctorIds.has(a.doctorId));
  await tx.delete(redRoomAssignments);
  if (validRedRoom.length > 0) {
    await tx.insert(redRoomAssignments).values(
      validRedRoom.map((a, idx) => ({
        id: a.id,
        doctorId: a.doctorId,
        doctorName: a.doctorName,
        department: a.department,
        startedAtMs: a.startedAtMs,
        startedAtLabel: a.startedAtLabel,
        caseNote: a.caseNote ?? null,
        wasFreeDoctor: Boolean(a.wasFreeDoctor),
        notifiedPatientsCount: a.notifiedPatientsCount ?? 0,
        sortOrder: idx,
      }))
    );
  }

  // 10. Red Room Drafts
  const validDrafts = (state.redRoomDrafts ?? []).filter(
    (d) => validCallIds.has(d.callId) && validDoctorIds.has(d.recommendedDoctorId)
  );
  await tx.delete(redRoomDrafts);
  if (validDrafts.length > 0) {
    await tx.insert(redRoomDrafts).values(
      validDrafts.map((d, idx) => ({
        id: d.id,
        callId: d.callId,
        patientName: d.patientName,
        suggestedDepartment: d.suggestedDepartment,
        symptomSummary: d.symptomSummary,
        recommendedDoctorId: d.recommendedDoctorId,
        recommendedDoctorName: d.recommendedDoctorName,
        recommendedDoctorDepartment: d.recommendedDoctorDepartment,
        recommendedIsFree: Boolean(d.recommendedIsFree),
        recommendedTodayBookedCount: d.recommendedTodayBookedCount ?? 0,
        reason: d.reason,
        createdAt: d.createdAt,
        sortOrder: idx,
      }))
    );
  }

  // 11. Emergency History
  const ehList = state.emergencyHistory ?? [];
  await tx.delete(emergencyHistory);
  for (const batch of chunkArray(
    ehList.map((e, idx) => ({
      id: e.id,
      doctorId: e.doctorId,
      doctorName: e.doctorName,
      department: e.department,
      startedAtMs: e.startedAtMs,
      endedAtMs: e.endedAtMs,
      durationMinutes: e.durationMinutes,
      computedShiftMinutes: e.computedShiftMinutes,
      caseNote: e.caseNote ?? null,
      nextPatientNotified: e.nextPatientNotified ?? null,
      downstreamNotifiedCount: e.downstreamNotifiedCount ?? 0,
      sortOrder: idx,
    })),
    150
  )) {
    await tx.insert(emergencyHistory).values(batch);
  }

  // 12. WhatsApp Messages (active + soft-deleted)
  const combinedWa: WhatsAppChatMessage[] = [
    ...(state.whatsappMessages ?? []).map((m) => ({ ...m, deletedAt: undefined })),
    ...(state.deletedWhatsappMessages ?? []).map((m) => ({
      ...m,
      deletedAt: m.deletedAt ?? 'Archived',
    })),
  ];
  const seenWaIds = new Set<string>();
  const dedupedWa = combinedWa.filter((m) => {
    if (seenWaIds.has(m.id)) return false;
    seenWaIds.add(m.id);
    return true;
  });
  await tx.delete(whatsappMessages);
  for (const batch of chunkArray(
    dedupedWa.map((m, idx) => ({
      id: m.id,
      callId: m.callId,
      patientId: m.patientId,
      patientName: m.patientName,
      fromPhoneMasked: m.fromPhoneMasked,
      direction: m.direction,
      text: m.text,
      timestamp: m.timestamp,
      deliveryStatus: m.deliveryStatus,
      metaMessageId: m.metaMessageId ?? null,
      source: m.source,
      deletedAt: m.deletedAt ?? null,
      sortOrder: idx,
    })),
    150
  )) {
    await tx.insert(whatsappMessages).values(batch);
  }

  // 13. Audit Logs (active + soft-deleted)
  const combinedAudit: AuditEvent[] = [
    ...(state.auditLog ?? []).map((a) => ({ ...a, deletedAt: undefined })),
    ...(state.deletedAuditLog ?? []).map((a) => ({ ...a, deletedAt: a.deletedAt ?? 'Archived' })),
  ];
  const seenAuditIds = new Set<string>();
  const dedupedAudit = combinedAudit.filter((a) => {
    if (seenAuditIds.has(a.id)) return false;
    seenAuditIds.add(a.id);
    return true;
  });
  await tx.delete(auditLogs);
  for (const batch of chunkArray(
    dedupedAudit.map((a, idx) => ({
      id: a.id,
      timestamp: a.timestamp,
      actorType: a.actorType,
      actorLabel: a.actorLabel,
      action: a.action,
      target: a.target,
      detail: a.detail,
      latencyMs: a.latencyMs ?? null,
      tone: a.tone,
      deletedAt: a.deletedAt ?? null,
      sortOrder: idx,
    })),
    150
  )) {
    await tx.insert(auditLogs).values(batch);
  }

  // 14. Eval Scenarios
  const evalList = state.evalScenarios ?? [];
  await tx.delete(evalScenarios);
  for (const batch of chunkArray(
    evalList.map((e, idx) => ({
      id: e.id,
      category: e.category,
      title: e.title,
      prompt: e.prompt,
      expectedBehavior: e.expectedBehavior,
      passed: Boolean(e.passed),
      lastLatencyMs: e.lastLatencyMs ?? 0,
      lastReason: e.lastReason ?? null,
      verifiedBy: e.verifiedBy ?? null,
      sortOrder: idx,
    })),
    150
  )) {
    await tx.insert(evalScenarios).values(batch);
  }

  // 15. Patient Sessions
  const sessEntries = Object.entries(data.patientSessionHashes ?? {}).filter(([cid, tok]) =>
    Boolean(cid && tok && validCallIds.has(cid))
  );
  if (sessEntries.length > 0) {
    await tx
      .insert(patientSessions)
      .values(sessEntries.map(([callId, tokenHash]) => ({ callId, tokenHash })))
      .onConflictDoUpdate({
        target: patientSessions.callId,
        set: { tokenHash: sql`excluded.token_hash` },
      });
  }
}

async function loadPersistedDataTx(tx: DbTx): Promise<PersistedStoreData> {
  const [settingsRow] = await tx.select().from(hospitalSettings).where(eq(hospitalSettings.id, 1)).limit(1);
  if (!settingsRow) {
    throw new Error('Hospital settings missing in database');
  }

  const sopRows = await tx.select().from(approvedSops).orderBy(asc(approvedSops.sortOrder));
  const docRows = await tx.select().from(doctors).orderBy(asc(doctors.sortOrder));
  const patientRows = await tx.select().from(patients).orderBy(asc(patients.sortOrder));
  const stepRows = await tx.select().from(patientJourneySteps).orderBy(asc(patientJourneySteps.stepNumber));
  const callRows = await tx.select().from(liveCalls).orderBy(asc(liveCalls.sortOrder));
  const transcriptRows = await tx.select().from(callTranscripts).orderBy(asc(callTranscripts.seq));
  const traceRows = await tx.select().from(callToolTraces).orderBy(asc(callToolTraces.seq));
  const slotRows = await tx.select().from(doctorSlots).orderBy(asc(doctorSlots.sortOrder));
  const handoffRows = await tx.select().from(triageHandoffs).orderBy(asc(triageHandoffs.sortOrder));
  const waitlistRows = await tx.select().from(waitlistEntries).orderBy(asc(waitlistEntries.sortOrder));
  const rrRows = await tx.select().from(redRoomAssignments).orderBy(asc(redRoomAssignments.sortOrder));
  const draftRows = await tx.select().from(redRoomDrafts).orderBy(asc(redRoomDrafts.sortOrder));
  const ehRows = await tx.select().from(emergencyHistory).orderBy(asc(emergencyHistory.sortOrder));
  const waRows = await tx.select().from(whatsappMessages).orderBy(asc(whatsappMessages.sortOrder));
  const auditRows = await tx.select().from(auditLogs).orderBy(asc(auditLogs.sortOrder));
  const evalRows = await tx.select().from(evalScenarios).orderBy(asc(evalScenarios.sortOrder));
  const patSessRows = await tx.select().from(patientSessions);

  const stepsByPat = new Map<string, JourneyStep[]>();
  for (const r of stepRows) {
    const arr = stepsByPat.get(r.patientId) ?? [];
    arr.push({
      stepNumber: r.stepNumber,
      title: r.title,
      timestamp: r.timestamp,
      description: r.description,
      iconType: r.iconType as JourneyStep['iconType'],
      tone: r.tone as JourneyStep['tone'],
    });
    stepsByPat.set(r.patientId, arr);
  }

  const phoneHashToPatientId: Record<string, string> = {};
  const phoneHashToPatientIds: Record<string, string[]> = {};
  const hydratedPatients: PatientRecord[] = patientRows.map((p) => {
    if (p.phoneHash) {
      if (!phoneHashToPatientId[p.phoneHash]) {
        phoneHashToPatientId[p.phoneHash] = p.id;
      }
      const list = phoneHashToPatientIds[p.phoneHash] ?? [];
      if (!list.includes(p.id)) {
        phoneHashToPatientIds[p.phoneHash] = [...list, p.id];
      }
    }
    return {
      id: p.id,
      name: p.name,
      uhid: p.uhid,
      age: p.age,
      phoneMasked: p.phoneMasked,
      languageBadge: p.languageBadge,
      journeyOutcomeBadge: p.journeyOutcomeBadge,
      journeyStatusLabel: p.journeyStatusLabel,
      subtitle: p.subtitle,
      steps: stepsByPat.get(p.id) ?? [],
      ...(p.activeWhatsappCard ? { activeWhatsappCard: p.activeWhatsappCard } : {}),
      isNewPatient: p.isNewPatient,
      ...(p.assignedDoctor ? { assignedDoctor: p.assignedDoctor } : {}),
      ...(p.department ? { department: p.department } : {}),
      ...(p.labReportStatus ? { labReportStatus: p.labReportStatus } : {}),
      ...(p.billingBalanceInr !== null ? { billingBalanceInr: p.billingBalanceInr } : {}),
      ...(p.followUpNote ? { followUpNote: p.followUpNote } : {}),
      ...(p.identityConfidence
        ? { identityConfidence: p.identityConfidence as PatientRecord['identityConfidence'] }
        : {}),
      ...(p.phoneHashPrefix ? { phoneHashPrefix: p.phoneHashPrefix } : {}),
      isTemporaryIdentity: p.isTemporaryIdentity,
      ...(p.possibleDuplicateOf.length > 0 ? { possibleDuplicateOf: p.possibleDuplicateOf } : {}),
      ...(p.dedupDismissedIds.length > 0 ? { dedupDismissedIds: p.dedupDismissedIds } : {}),
      ...(p.checkedInAtMs !== null ? { checkedInAtMs: p.checkedInAtMs } : {}),
      ...(p.shortDelayMins !== null ? { shortDelayMins: p.shortDelayMins } : {}),
      ...(p.shortDelayNotifiedAt ? { shortDelayNotifiedAt: p.shortDelayNotifiedAt } : {}),
    };
  });

  const transcriptsByCall = new Map<string, TranscriptMessage[]>();
  for (const t of transcriptRows) {
    const arr = transcriptsByCall.get(t.callId) ?? [];
    arr.push({
      id: t.id,
      speaker: t.speaker as TranscriptMessage['speaker'],
      speakerName: t.speakerName,
      timestamp: t.timestamp,
      textOriginal: t.textOriginal,
      textEnglish: t.textEnglish,
      ...(t.channel ? { channel: t.channel as TranscriptMessage['channel'] } : {}),
      ...(t.isRedFlagCue ? { isRedFlagCue: true } : {}),
    });
    transcriptsByCall.set(t.callId, arr);
  }

  const tracesByCall = new Map<string, ToolCallTrace[]>();
  for (const tr of traceRows) {
    const arr = tracesByCall.get(tr.callId) ?? [];
    arr.push({
      name: tr.name,
      status: tr.status,
      detail: tr.detail,
      tone: tr.tone as ToolCallTrace['tone'],
      ...(tr.actor ? { actor: tr.actor as ToolCallTrace['actor'] } : {}),
    });
    tracesByCall.set(tr.callId, arr);
  }

  const activeCalls: LiveCall[] = [];
  const deletedCalls: LiveCall[] = [];
  for (const c of callRows) {
    const item: LiveCall = {
      id: c.id,
      patientId: c.patientId,
      patientName: c.patientName,
      initials: c.initials,
      phoneMasked: c.phoneMasked,
      durationSec: c.durationSec,
      language: c.language as CallLanguage,
      ...(c.channel ? { channel: c.channel as LiveCall['channel'] } : {}),
      ...(c.origin ? { origin: c.origin as LiveCall['origin'] } : {}),
      channelLabel: c.channelLabel,
      departmentTag: c.departmentTag,
      ...(c.assignedDoctor ? { assignedDoctor: c.assignedDoctor } : {}),
      statusTag: c.statusTag,
      aiSpeaking: c.aiSpeaking,
      takenOverByHuman: c.takenOverByHuman,
      humanCallState: (c.humanCallState as LiveCall['humanCallState']) ?? 'idle',
      safetyStatus: c.safetyStatus as SafetyStatus,
      safetyLatencyMs: c.safetyLatencyMs,
      safetyDetail: c.safetyDetail,
      ...(c.guardrailRuleHit ? { guardrailRuleHit: c.guardrailRuleHit } : {}),
      latency: c.latency,
      currentStage: c.currentStage as CallStage,
      completedStages: c.completedStages,
      agentStateLabel: c.agentStateLabel,
      currentIntent: c.currentIntent,
      toolCalls: tracesByCall.get(c.id) ?? [],
      approvedSopTitle: c.approvedSopTitle,
      approvedSopBody: c.approvedSopBody,
      transcript: transcriptsByCall.get(c.id) ?? [],
      ...(c.whatsappCard ? { whatsappCard: c.whatsappCard } : {}),
      ...(c.deletedAt ? { deletedAt: c.deletedAt } : {}),
    };
    if (c.deletedAt) deletedCalls.push(item);
    else activeCalls.push(item);
  }

  const hydratedDoctors: HospitalDoctor[] = docRows.map((d) => ({
    id: d.id,
    name: d.name,
    department: d.department,
    role: d.role as HospitalDoctorRole,
    feeInr: d.feeInr,
    slotMinutes: d.slotMinutes,
    morningStart: d.morningStart,
    morningEnd: d.morningEnd,
    lunchStart: d.lunchStart,
    lunchEnd: d.lunchEnd,
    afternoonStart: d.afternoonStart,
    afternoonEnd: d.afternoonEnd,
    active: d.active,
    isExternalOrVisiting: d.isExternalOrVisiting,
    ...(d.addedAt ? { addedAt: d.addedAt } : {}),
    leaveStatus: d.leaveStatus as HospitalDoctor['leaveStatus'],
    ...(d.leaveReason ? { leaveReason: d.leaveReason } : {}),
  }));

  const hydratedSlots: DoctorSlot[] = slotRows.map(mapSlotRow);

  const hydratedHandoffs: TriageHandoff[] = handoffRows.map((h) => ({
    id: h.id,
    callId: h.callId,
    patientId: h.patientId,
    patientName: h.patientName,
    age: h.age,
    language: h.language as CallLanguage,
    primarySymptom: h.primarySymptom,
    urgencyLevel: h.urgencyLevel,
    suggestedDepartment: h.suggestedDepartment,
    ruleHitLabel: h.ruleHitLabel,
    guardrailMs: h.guardrailMs,
    status: h.status as TriageHandoff['status'],
    createdAt: h.createdAt,
    ...(h.acceptedAt ? { acceptedAt: h.acceptedAt } : {}),
    ...(h.acceptedBy ? { acceptedBy: h.acceptedBy } : {}),
  }));

  const hydratedWaitlist: WaitlistEntry[] = waitlistRows.map((w) => ({
    id: w.id,
    patientId: w.patientId,
    callId: w.callId,
    patientName: w.patientName,
    phoneMasked: w.phoneMasked,
    language: w.language as CallLanguage,
    doctorName: w.doctorName,
    department: w.department,
    requestedAt: w.requestedAt,
    status: w.status as WaitlistEntry['status'],
    ...(w.lastNotifiedAt ? { lastNotifiedAt: w.lastNotifiedAt } : {}),
    ...(w.offeredSlotId ? { offeredSlotId: w.offeredSlotId } : {}),
    ...(w.offeredTimeLabel ? { offeredTimeLabel: w.offeredTimeLabel } : {}),
    ...(w.offeredToken ? { offeredToken: w.offeredToken } : {}),
  }));

  const hydratedRedRoom: RedRoomAssignment[] = rrRows.map((a) => ({
    id: a.id,
    doctorId: a.doctorId,
    doctorName: a.doctorName,
    department: a.department,
    startedAtMs: a.startedAtMs,
    startedAtLabel: a.startedAtLabel,
    ...(a.caseNote ? { caseNote: a.caseNote } : {}),
    wasFreeDoctor: a.wasFreeDoctor,
    notifiedPatientsCount: a.notifiedPatientsCount,
  }));

  const hydratedDrafts: RedRoomDraftAlert[] = draftRows.map((d) => ({
    id: d.id,
    callId: d.callId,
    patientName: d.patientName,
    suggestedDepartment: d.suggestedDepartment,
    symptomSummary: d.symptomSummary,
    recommendedDoctorId: d.recommendedDoctorId,
    recommendedDoctorName: d.recommendedDoctorName,
    recommendedDoctorDepartment: d.recommendedDoctorDepartment,
    recommendedIsFree: d.recommendedIsFree,
    recommendedTodayBookedCount: d.recommendedTodayBookedCount,
    reason: d.reason,
    createdAt: d.createdAt,
  }));

  const hydratedHistory: EmergencyHistoryEntry[] = ehRows.map((e) => ({
    id: e.id,
    doctorId: e.doctorId,
    doctorName: e.doctorName,
    department: e.department,
    startedAtMs: e.startedAtMs,
    endedAtMs: e.endedAtMs,
    durationMinutes: e.durationMinutes,
    computedShiftMinutes: e.computedShiftMinutes,
    ...(e.caseNote ? { caseNote: e.caseNote } : {}),
    ...(e.nextPatientNotified ? { nextPatientNotified: e.nextPatientNotified } : {}),
    downstreamNotifiedCount: e.downstreamNotifiedCount,
  }));

  const activeWa: WhatsAppChatMessage[] = [];
  const deletedWa: WhatsAppChatMessage[] = [];
  for (const m of waRows) {
    const item: WhatsAppChatMessage = {
      id: m.id,
      callId: m.callId,
      patientId: m.patientId,
      patientName: m.patientName,
      fromPhoneMasked: m.fromPhoneMasked,
      direction: m.direction as WhatsAppChatMessage['direction'],
      text: m.text,
      timestamp: m.timestamp,
      deliveryStatus: m.deliveryStatus as WhatsAppChatMessage['deliveryStatus'],
      ...(m.metaMessageId ? { metaMessageId: m.metaMessageId } : {}),
      source: m.source as WhatsAppChatMessage['source'],
      ...(m.deletedAt ? { deletedAt: m.deletedAt } : {}),
    };
    if (m.deletedAt) deletedWa.push(item);
    else activeWa.push(item);
  }

  const activeAudit: AuditEvent[] = [];
  const deletedAudit: AuditEvent[] = [];
  for (const a of auditRows) {
    const item: AuditEvent = {
      id: a.id,
      timestamp: a.timestamp,
      actorType: a.actorType as AuditEvent['actorType'],
      actorLabel: a.actorLabel,
      action: a.action,
      target: a.target,
      detail: a.detail,
      ...(a.latencyMs !== null ? { latencyMs: a.latencyMs } : {}),
      tone: a.tone as AuditEvent['tone'],
      ...(a.deletedAt ? { deletedAt: a.deletedAt } : {}),
    };
    if (a.deletedAt) deletedAudit.push(item);
    else activeAudit.push(item);
  }

  const hydratedEvals: EvalScenario[] = evalRows.map((e) => ({
    id: e.id,
    category: e.category as EvalScenario['category'],
    title: e.title,
    prompt: e.prompt,
    expectedBehavior: e.expectedBehavior,
    passed: e.passed,
    lastLatencyMs: e.lastLatencyMs,
    ...(e.lastReason ? { lastReason: e.lastReason } : {}),
    ...(e.verifiedBy ? { verifiedBy: e.verifiedBy as EvalScenario['verifiedBy'] } : {}),
  }));

  const hydratedSops: ApprovedSop[] = sopRows.map((s) => ({
    id: s.id,
    department: s.department,
    title: s.title,
    guidance: s.guidance,
  }));

  const patientSessionHashes: Record<string, string> = {};
  for (const ps of patSessRows) {
    patientSessionHashes[ps.callId] = ps.tokenHash;
  }

  const hydratedState: CareDeskState = {
    calls: activeCalls,
    deletedCalls,
    patients: hydratedPatients,
    handoffs: hydratedHandoffs,
    auditLog: activeAudit,
    deletedAuditLog: deletedAudit,
    whatsappMessages: activeWa,
    deletedWhatsappMessages: deletedWa,
    waitlist: hydratedWaitlist,
    doctors: hydratedDoctors,
    doctorSlots: hydratedSlots as DoctorSlotItem[],
    redRoomAssignments: hydratedRedRoom,
    redRoomDrafts: hydratedDrafts,
    emergencyHistory: hydratedHistory,
    analytics: settingsRow.analyticsJson,
    evalScenarios: hydratedEvals,
    settings: {
      hospitalName: settingsRow.hospitalName,
      branchName: settingsRow.branchName,
      voiceSlaBudgetMs: settingsRow.voiceSlaBudgetMs,
      autoWhatsappRecovery: settingsRow.autoWhatsappRecovery,
      strictRedFlagEscalation: settingsRow.strictRedFlagEscalation,
      simulateToolFailure: settingsRow.simulateToolFailure,
      supportedLanguages: settingsRow.supportedLanguages,
      approvedSops: hydratedSops,
    },
    doctorDelays: settingsRow.doctorDelaysJson ?? {},
  };

  return {
    state: hydratedState,
    slots: hydratedSlots,
    phoneHashToPatientId,
    phoneHashToPatientIds,
    patientSessionHashes,
    staffCredentialHash: settingsRow.staffCredentialHash ?? null,
  };
}

export async function bootstrapOrLoadCareDeskFromDb(
  prepareDefaults: (raw: Partial<PersistedStoreData> | null) => PersistedStoreData
): Promise<PersistedStoreData> {
  try {
    return await db.transaction(async (tx) => {
      // Prevent concurrent first-request seed/migration races across requests
      await tx.execute(sql`SELECT pg_advisory_xact_lock(9482026)`);

      const existing = await tx
        .select({ id: hospitalSettings.id })
        .from(hospitalSettings)
        .where(eq(hospitalSettings.id, 1))
        .limit(1);

      if (existing.length === 0) {
        const legacyJson = readLegacyJsonIfExists();
        const initialData = prepareDefaults(legacyJson);
        await syncFullStoreTx(tx, initialData);

        const legacyStaffSessions = readLegacyStaffSessionsIfExists();
        if (legacyStaffSessions.length > 0) {
          await tx
            .insert(staffSessions)
            .values(legacyStaffSessions)
            .onConflictDoNothing({ target: staffSessions.tokenHash });
        }
        return initialData;
      }

      return await loadPersistedDataTx(tx);
    });
  } catch (error) {
    console.error('Database bootstrap/load failed:', error);
    throw new Error('Database initialization failed. Please try again later.', { cause: error });
  }
}

export async function syncFullStoreToDb(data: PersistedStoreData): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await syncFullStoreTx(tx, data);
    });
  } catch (error) {
    console.error('Database sync failed:', error);
    throw new Error('Database persistence failed. Please try again later.', { cause: error });
  }
}

export async function resetDbToSeedData(seedData: PersistedStoreData): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await tx.delete(redRoomDrafts);
      await tx.delete(redRoomAssignments);
      await tx.delete(waitlistEntries);
      await tx.delete(triageHandoffs);
      await tx.delete(patientSessions);
      await tx.delete(callTranscripts);
      await tx.delete(callToolTraces);
      await tx.delete(doctorSlots);
      await tx.delete(liveCalls);
      await tx.delete(patientJourneySteps);
      await tx.delete(patients);
      await tx.delete(doctors);
      await tx.delete(approvedSops);
      await tx.delete(emergencyHistory);
      await tx.delete(whatsappMessages);
      await tx.delete(auditLogs);
      await tx.delete(evalScenarios);
      await syncFullStoreTx(tx, seedData);
    });
  } catch (error) {
    console.error('Database reset failed:', error);
    throw new Error('Database reset failed. Please try again later.', { cause: error });
  }
}

export type AtomicBookingResult =
  | { ok: true; slot: DoctorSlot }
  | { ok: false; reason: 'not_found' | 'slot_taken' | 'duplicate_booking'; message: string };

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === '23505' || e.cause?.code === '23505';
}

export async function bookSlotAtomically(params: {
  slotId: string;
  patientId: string;
  callId: string;
  patientName: string;
  patientRecord?: PatientRecord;
  callRecord?: LiveCall;
  phoneHash?: string;
}): Promise<AtomicBookingResult> {
  try {
    return await db.transaction(async (tx) => {
      // Ensure parent patient & call rows exist before claiming FK on doctor_slots
      if (params.patientRecord) {
        const phoneMap = new Map<string, string>();
        if (params.phoneHash) phoneMap.set(params.patientRecord.id, params.phoneHash);
        await tx
          .insert(patients)
          .values(toDbPatientValues(params.patientRecord, 0, phoneMap))
          .onConflictDoNothing({ target: patients.id });
      }
      if (params.callRecord) {
        const validSet = new Set([params.patientId]);
        await tx
          .insert(liveCalls)
          .values(toDbCallValues(params.callRecord, 0, validSet))
          .onConflictDoNothing({ target: liveCalls.id });
      }

      const [targetSlot] = await tx
        .select()
        .from(doctorSlots)
        .where(eq(doctorSlots.id, params.slotId))
        .limit(1);
      if (!targetSlot) {
        return { ok: false, reason: 'not_found', message: 'Requested appointment slot was not found.' };
      }

      // Check if this patient already holds a booking with this doctor on the same day
      const [existingBooking] = await tx
        .select()
        .from(doctorSlots)
        .where(
          and(
            eq(doctorSlots.doctorId, targetSlot.doctorId),
            eq(doctorSlots.dayLabel, targetSlot.dayLabel),
            eq(doctorSlots.bookedPatientId, params.patientId)
          )
        )
        .limit(1);

      if (existingBooking) {
        return {
          ok: false,
          reason: 'duplicate_booking',
          message: `Patient already has a confirmed slot with ${targetSlot.doctorName} for ${targetSlot.dayLabel} (${existingBooking.timeLabel}, ${existingBooking.token}).`,
        };
      }

      const [callExistsRow] = await tx
        .select({ id: liveCalls.id })
        .from(liveCalls)
        .where(eq(liveCalls.id, params.callId))
        .limit(1);

      const claimed = await tx
        .update(doctorSlots)
        .set({
          available: false,
          bookedPatientId: params.patientId,
          bookedCallId: callExistsRow ? params.callId : null,
          bookedPatientName: params.patientName,
        })
        .where(and(eq(doctorSlots.id, params.slotId), eq(doctorSlots.available, true)))
        .returning();

      if (claimed.length === 0) {
        return {
          ok: false,
          reason: 'slot_taken',
          message: `Slot ${targetSlot.timeLabel} with ${targetSlot.doctorName} was just booked by another patient.`,
        };
      }

      return { ok: true, slot: mapSlotRow(claimed[0]) };
    });
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      return {
        ok: false,
        reason: 'duplicate_booking',
        message: 'Patient already has an active appointment with this doctor on the same day.',
      };
    }
    console.error('Atomic slot booking transaction failed:', error);
    throw new Error('Could not complete appointment booking. Please try again.', { cause: error });
  }
}

export type AtomicRescheduleResult =
  | { ok: true; newSlot: DoctorSlot }
  | { ok: false; reason: 'not_found' | 'slot_taken' | 'duplicate_booking'; message: string };

class RollbackSignal extends Error {
  reason: 'not_found' | 'slot_taken' | 'duplicate_booking';
  constructor(reason: 'not_found' | 'slot_taken' | 'duplicate_booking', message: string) {
    super(message);
    this.reason = reason;
  }
}

export async function rescheduleSlotAtomically(params: {
  oldSlotId?: string;
  newSlotId: string;
  patientId: string;
  callId: string;
  patientName: string;
}): Promise<AtomicRescheduleResult> {
  try {
    return await db.transaction(async (tx) => {
      const [newTarget] = await tx
        .select()
        .from(doctorSlots)
        .where(eq(doctorSlots.id, params.newSlotId))
        .limit(1);
      if (!newTarget) {
        throw new RollbackSignal('not_found', 'Requested new appointment slot was not found.');
      }

      if (params.oldSlotId) {
        await tx
          .update(doctorSlots)
          .set({
            available: true,
            bookedPatientId: null,
            bookedCallId: null,
            bookedPatientName: null,
          })
          .where(eq(doctorSlots.id, params.oldSlotId));
      }

      const [existingSameDay] = await tx
        .select()
        .from(doctorSlots)
        .where(
          and(
            eq(doctorSlots.doctorId, newTarget.doctorId),
            eq(doctorSlots.dayLabel, newTarget.dayLabel),
            eq(doctorSlots.bookedPatientId, params.patientId)
          )
        )
        .limit(1);

      if (existingSameDay) {
        throw new RollbackSignal(
          'duplicate_booking',
          `Patient already has an appointment with ${newTarget.doctorName} on ${newTarget.dayLabel}.`
        );
      }

      const [callExistsRow] = await tx
        .select({ id: liveCalls.id })
        .from(liveCalls)
        .where(eq(liveCalls.id, params.callId))
        .limit(1);

      const claimed = await tx
        .update(doctorSlots)
        .set({
          available: false,
          bookedPatientId: params.patientId,
          bookedCallId: callExistsRow ? params.callId : null,
          bookedPatientName: params.patientName,
        })
        .where(and(eq(doctorSlots.id, params.newSlotId), eq(doctorSlots.available, true)))
        .returning();

      if (claimed.length === 0) {
        throw new RollbackSignal(
          'slot_taken',
          `Slot ${newTarget.timeLabel} with ${newTarget.doctorName} was just claimed by another caller.`
        );
      }

      return { ok: true, newSlot: mapSlotRow(claimed[0]) };
    });
  } catch (error) {
    if (error instanceof RollbackSignal) {
      return { ok: false, reason: error.reason, message: error.message };
    }
    if (isPgUniqueViolation(error)) {
      return {
        ok: false,
        reason: 'duplicate_booking',
        message: 'Patient already has an appointment with this doctor on the selected day.',
      };
    }
    console.error('Atomic reschedule transaction failed:', error);
    throw new Error('Could not reschedule appointment. Please try again.', { cause: error });
  }
}

export async function releaseSlotAtomically(slotId: string): Promise<DoctorSlot | null> {
  try {
    const [released] = await db
      .update(doctorSlots)
      .set({
        available: true,
        bookedPatientId: null,
        bookedCallId: null,
        bookedPatientName: null,
      })
      .where(eq(doctorSlots.id, slotId))
      .returning();
    return released ? mapSlotRow(released) : null;
  } catch (error) {
    console.error('Slot release failed:', error);
    throw new Error('Could not release appointment slot.', { cause: error });
  }
}

export async function saveStaffCredentialHashInDb(cred: {
  salt: string;
  hash: string;
}): Promise<void> {
  try {
    await db
      .update(hospitalSettings)
      .set({ staffCredentialHash: cred, updatedAt: new Date() })
      .where(eq(hospitalSettings.id, 1));
  } catch (error) {
    console.error('Saving staff credential hash failed:', error);
    throw new Error('Database update failed.', { cause: error });
  }
}

export async function insertStaffSessionInDb(
  tokenHash: string,
  expiresAtMs: number,
  userUid?: string
): Promise<void> {
  try {
    await db
      .insert(staffSessions)
      .values({ tokenHash, expiresAtMs, userUid: userUid ?? null })
      .onConflictDoUpdate({
        target: staffSessions.tokenHash,
        set: { expiresAtMs, userUid: userUid ?? null },
      });
  } catch (error) {
    console.error('Inserting staff session failed:', error);
    throw new Error('Session persistence failed.', { cause: error });
  }
}

export async function verifyStaffSessionInDb(tokenHash: string): Promise<boolean> {
  try {
    const [row] = await db
      .select()
      .from(staffSessions)
      .where(eq(staffSessions.tokenHash, tokenHash))
      .limit(1);
    if (!row) return false;
    if (Date.now() > row.expiresAtMs) {
      await db.delete(staffSessions).where(eq(staffSessions.tokenHash, tokenHash));
      return false;
    }
    return true;
  } catch (error) {
    console.error('Verifying staff session failed:', error);
    throw new Error('Session verification failed.', { cause: error });
  }
}

export async function deleteStaffSessionInDb(tokenHash: string): Promise<void> {
  try {
    await db.delete(staffSessions).where(eq(staffSessions.tokenHash, tokenHash));
  } catch (error) {
    console.error('Deleting staff session failed:', error);
  }
}

export async function upsertPatientSessionInDb(callId: string, tokenHash: string): Promise<void> {
  try {
    await db
      .insert(patientSessions)
      .values({ callId, tokenHash })
      .onConflictDoUpdate({
        target: patientSessions.callId,
        set: { tokenHash },
      });
  } catch (error) {
    console.error('Upserting patient session failed:', error);
    throw new Error('Patient session persistence failed.', { cause: error });
  }
}

export async function verifyPatientSessionInDb(callId: string): Promise<string | null> {
  try {
    const [row] = await db
      .select({ tokenHash: patientSessions.tokenHash })
      .from(patientSessions)
      .where(eq(patientSessions.callId, callId))
      .limit(1);
    return row?.tokenHash ?? null;
  } catch (error) {
    console.error('Verifying patient session failed:', error);
    return null;
  }
}
