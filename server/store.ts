import crypto from 'crypto';
import type { Response } from 'express';
import { createInitialState, INITIAL_DOCTOR_SLOTS, type DoctorSlot } from './seedData.ts';
import {
  generateSlotsForDoctor,
  inferEmergencyOpdDepartment,
  isDoctorInRedRoom,
  isSlotBlockedByDoctorLeave,
  parseTimeLabelSortKey,
} from './scheduleUtil.ts';
import { shiftSlotTimeLabel } from './delayUtil.ts';
import { formatHospitalDateTime } from './timeUtil.ts';
import {
  bookSlotAtomically,
  bootstrapOrLoadCareDeskFromDb,
  deleteStaffSessionInDb,
  insertStaffSessionInDb,
  releaseSlotAtomically,
  rescheduleSlotAtomically,
  resetDbToSeedData,
  saveStaffCredentialHashInDb,
  syncFullStoreToDb,
  upsertPatientSessionInDb,
  verifyPatientSessionInDb,
  verifyStaffSessionInDb,
  type AtomicBookingResult,
  type AtomicRescheduleResult,
  type PersistedStoreData,
} from '../src/db/caredeskRepo.ts';
import type {
  AuditEvent,
  CareDeskState,
  DoctorSlotItem,
  EmergencyHistoryEntry,
  HospitalDoctor,
  RedRoomAssignment,
  RedRoomDraftAlert,
} from '../src/types/caredesk.ts';

export function normalizePhoneForHash(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  // Drop trunk leading zero on Indian 11-digit mobile numbers (e.g. 09876543210 -> 9876543210)
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  // Canonicalize 10-digit Indian numbers to 91XXXXXXXXXX so +91 / 0 / plain 10-digit all hash identically
  if (digits.length === 10) {
    digits = `91${digits}`;
  }
  return digits;
}

function hashPhone(phone: string): string {
  const normalized = normalizePhoneForHash(phone);
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const STAFF_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

class CareDeskStore {
  private data: PersistedStoreData;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private persistQueue: Promise<void> = Promise.resolve();
  private sseClients = new Set<Response>();
  private runtimePhoneMap = new Map<string, string>(); // patientId -> raw phone (in-memory only for active WhatsApp reply)
  private staffSessions = new Map<string, number>(); // tokenHash -> expiresAtMs

  constructor() {
    // No eager DB probe on startup — DB is initialized lazily on the first incoming request via ready().
    const initState = createInitialState();
    const slots = initState.doctorSlots ?? structuredClone(INITIAL_DOCTOR_SLOTS);
    initState.doctorSlots = slots;
    this.data = {
      state: initState,
      slots,
      phoneHashToPatientId: {},
      phoneHashToPatientIds: {},
      patientSessionHashes: {},
      staffCredentialHash: null,
    };
  }

  isReady(): boolean {
    return this.initialized;
  }

  async ready(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = bootstrapOrLoadCareDeskFromDb((raw) => this.prepareInitialPersistedData(raw))
        .then((loaded) => {
          this.data = loaded;
          this.initialized = true;
        })
        .catch((err) => {
          this.initPromise = null;
          throw err;
        });
    }
    return this.initPromise;
  }

  private prepareInitialPersistedData(raw: Partial<PersistedStoreData> | null): PersistedStoreData {
    if (raw?.state?.calls && raw?.state?.patients) {
      const candidate: PersistedStoreData = {
        state: raw.state,
        slots: Array.isArray(raw.slots) ? raw.slots : raw.state.doctorSlots ?? [],
        phoneHashToPatientId: raw.phoneHashToPatientId ?? {},
        phoneHashToPatientIds: raw.phoneHashToPatientIds ?? {},
        patientSessionHashes: raw.patientSessionHashes ?? {},
        staffCredentialHash: raw.staffCredentialHash ?? null,
      };
      return this.hydrateDefaults(candidate);
    }
    const initState = createInitialState();
    const slots = initState.doctorSlots ?? structuredClone(INITIAL_DOCTOR_SLOTS);
    initState.doctorSlots = slots;
    return this.hydrateDefaults({
      state: initState,
      slots,
      phoneHashToPatientId: {},
      phoneHashToPatientIds: {},
      patientSessionHashes: {},
      staffCredentialHash: null,
    });
  }

  private hydrateDefaults(parsed: PersistedStoreData): PersistedStoreData {
    const fresh = createInitialState();
    parsed.state.auditLog = Array.isArray(parsed.state.auditLog)
      ? parsed.state.auditLog
      : fresh.auditLog;
    parsed.state.deletedAuditLog = Array.isArray(parsed.state.deletedAuditLog)
      ? parsed.state.deletedAuditLog
      : [];
    parsed.state.whatsappMessages = Array.isArray(parsed.state.whatsappMessages)
      ? parsed.state.whatsappMessages
      : [];
    parsed.state.deletedWhatsappMessages = Array.isArray(parsed.state.deletedWhatsappMessages)
      ? parsed.state.deletedWhatsappMessages
      : [];
    parsed.state.deletedCalls = Array.isArray(parsed.state.deletedCalls)
      ? parsed.state.deletedCalls
      : [];
    parsed.state.doctorDelays =
      parsed.state.doctorDelays && typeof parsed.state.doctorDelays === 'object'
        ? parsed.state.doctorDelays
        : {};
    parsed.state.waitlist = Array.isArray(parsed.state.waitlist) ? parsed.state.waitlist : [];
    parsed.state.redRoomAssignments = Array.isArray(parsed.state.redRoomAssignments)
      ? parsed.state.redRoomAssignments
      : [];
    parsed.state.redRoomDrafts = Array.isArray(parsed.state.redRoomDrafts)
      ? parsed.state.redRoomDrafts
      : [];
    parsed.state.emergencyHistory = Array.isArray(parsed.state.emergencyHistory)
      ? parsed.state.emergencyHistory
      : [];

    // Ensure every permanent APL- patient is marked non-temporary so returning lookups always succeed
    for (const p of parsed.state.patients) {
      if (p.uhid && p.uhid.trim().toUpperCase().startsWith('APL-') && p.isTemporaryIdentity) {
        p.isTemporaryIdentity = false;
      }
    }

    // Remove legacy non-appointment Emergency Duty doctors from Doctor's Room & slots
    if (!Array.isArray(parsed.state.doctors) || parsed.state.doctors.length === 0) {
      parsed.state.doctors = structuredClone(fresh.doctors ?? []);
    } else {
      const removedErIds = new Set(
        parsed.state.doctors
          .filter((d) => d.role === 'emergency_duty' || d.department === 'Emergency')
          .map((d) => d.id)
      );
      parsed.state.doctors = parsed.state.doctors.filter(
        (d) => d.role !== 'emergency_duty' && d.department !== 'Emergency'
      );
      if (Array.isArray(parsed.slots)) {
        parsed.slots = parsed.slots.filter(
          (s) =>
            (!s.doctorId || !removedErIds.has(s.doctorId)) &&
            s.department !== 'Emergency'
        );
      }
    }

    const slotsNeedUpgrade =
      !Array.isArray(parsed.slots) ||
      parsed.slots.length === 0 ||
      parsed.slots.some((s) => s.durationMinutes === undefined && s.doctorId === undefined);

    if (slotsNeedUpgrade) {
      const rebuilt: DoctorSlotItem[] = [];
      (parsed.state.doctors ?? []).forEach((doc, idx) => {
        rebuilt.push(...generateSlotsForDoctor(doc, { seedSeqOffset: (idx + 1) * 15 }));
      });
      for (const p of parsed.state.patients) {
        const badge = (p.journeyOutcomeBadge || '').toLowerCase();
        if (badge === 'follow-up sent' || badge === 'no-show recovery') continue;
        const card = p.activeWhatsappCard;
        if (!card) continue;
        const docName = card.doctor || p.assignedDoctor;
        if (!docName) continue;
        const cleanTime = card.dateTime.replace(/\s*\(est\.\s*\+\d+m delay\)/gi, '').trim();
        const matchSlot =
          rebuilt.find(
            (s) =>
              s.available &&
              s.doctorName === docName &&
              (s.timeLabel === cleanTime ||
                (cleanTime.includes('10:15') && s.timeLabel === 'Tomorrow · 10:00 AM'))
          ) ?? rebuilt.find((s) => s.available && s.doctorName === docName);
        if (matchSlot) {
          matchSlot.available = false;
          matchSlot.bookedPatientId = p.id;
          matchSlot.bookedPatientName = p.name;
          if (card.token) matchSlot.token = card.token.replace(/R$/, '');
          if (matchSlot.timeLabel === 'Tomorrow · 10:00 AM' && card.dateTime.includes('10:15')) {
            card.dateTime = 'Tomorrow · 10:00 AM';
          }
        }
      }
      parsed.slots = rebuilt;
    }

    // Merge any newly added OPD doctors & slots while keeping existing bookings intact
    const existingDocIds = new Set(parsed.state.doctors.map((d) => d.id));
    const existingDocNames = new Set(parsed.state.doctors.map((d) => d.name.toLowerCase()));
    let nextSeqOffset = (parsed.state.doctors.length + 1) * 15;
    for (const defaultDoc of fresh.doctors ?? []) {
      if (existingDocIds.has(defaultDoc.id) || existingDocNames.has(defaultDoc.name.toLowerCase())) {
        continue;
      }
      const cloned = structuredClone(defaultDoc);
      parsed.state.doctors.push(cloned);
      parsed.slots.push(...generateSlotsForDoctor(cloned, { seedSeqOffset: nextSeqOffset }));
      nextSeqOffset += 15;
    }

    parsed.state.doctorSlots = parsed.slots;

    parsed.state.settings.simulateToolFailure = Boolean(
      parsed.state.settings.simulateToolFailure
    );
    delete (parsed.state.settings as unknown as Record<string, unknown>).zeroSaveMode;
    if (!Array.isArray(parsed.state.settings.approvedSops)) {
      parsed.state.settings.approvedSops = structuredClone(fresh.settings.approvedSops);
    } else {
      for (const defaultSop of fresh.settings.approvedSops) {
        if (!parsed.state.settings.approvedSops.some((s) => s.id === defaultSop.id)) {
          parsed.state.settings.approvedSops.push(structuredClone(defaultSop));
        }
      }
    }
    const uniquePrompts = new Set(parsed.state.evalScenarios.map((e) => e.prompt)).size;
    if (uniquePrompts < 40) {
      parsed.state.evalScenarios = fresh.evalScenarios;
      parsed.state.analytics.evalTotalCount = fresh.evalScenarios.length;
      parsed.state.analytics.evalPassedCount = fresh.evalScenarios.filter((e) => e.passed).length;
    }
    parsed.phoneHashToPatientId = parsed.phoneHashToPatientId ?? {};
    parsed.phoneHashToPatientIds = parsed.phoneHashToPatientIds ?? {};
    for (const [hash, pid] of Object.entries(parsed.phoneHashToPatientId)) {
      if (!pid) continue;
      const existingList = parsed.phoneHashToPatientIds[hash] ?? [];
      if (!existingList.includes(pid)) {
        parsed.phoneHashToPatientIds[hash] = [...existingList, pid];
      }
    }
    parsed.patientSessionHashes = parsed.patientSessionHashes ?? {};
    return parsed;
  }

  private schedulePersist(): Promise<void> {
    const snapshot = structuredClone(this.data);
    this.persistQueue = this.persistQueue
      .catch(() => {})
      .then(async () => {
        await this.ready();
        await syncFullStoreToDb(snapshot);
      })
      .catch((err) => {
        console.error('Failed to persist store state to PostgreSQL:', err);
      });
    return this.persistQueue;
  }

  async flush(): Promise<void> {
    await this.persistQueue;
  }

  private getPatientPhoneHash(patientId: string): string | undefined {
    for (const [h, pids] of Object.entries(this.data.phoneHashToPatientIds ?? {})) {
      if (pids.includes(patientId)) return h;
    }
    for (const [h, pid] of Object.entries(this.data.phoneHashToPatientId ?? {})) {
      if (pid === patientId) return h;
    }
    return undefined;
  }

  async bookSlotAtomic(params: {
    slotId: string;
    patientId: string;
    callId: string;
    patientName: string;
  }): Promise<AtomicBookingResult> {
    await this.ready();
    await this.persistQueue;

    const patientRecord = this.data.state.patients.find((p) => p.id === params.patientId);
    const callRecord = this.data.state.calls.find((c) => c.id === params.callId);
    const result = await bookSlotAtomically({
      ...params,
      patientRecord,
      callRecord,
      phoneHash: this.getPatientPhoneHash(params.patientId),
    });

    if (result.ok) {
      const idx = this.data.slots.findIndex((s) => s.id === result.slot.id);
      if (idx >= 0) {
        this.data.slots[idx] = result.slot;
      }
      this.data.state.doctorSlots = this.data.slots;
    }
    return result;
  }

  async rescheduleSlotAtomic(params: {
    oldSlotId?: string;
    newSlotId: string;
    patientId: string;
    callId: string;
    patientName: string;
  }): Promise<AtomicRescheduleResult> {
    await this.ready();
    await this.persistQueue;

    const result = await rescheduleSlotAtomically(params);
    if (result.ok) {
      if (params.oldSlotId) {
        const oldInMem = this.data.slots.find((s) => s.id === params.oldSlotId);
        if (oldInMem) {
          oldInMem.available = true;
          oldInMem.bookedPatientId = undefined;
          oldInMem.bookedCallId = undefined;
          oldInMem.bookedPatientName = undefined;
        }
      }
      const newIdx = this.data.slots.findIndex((s) => s.id === result.newSlot.id);
      if (newIdx >= 0) {
        this.data.slots[newIdx] = result.newSlot;
      }
      this.data.state.doctorSlots = this.data.slots;
    }
    return result;
  }

  async releaseSlotAtomic(slotId: string): Promise<DoctorSlot | null> {
    await this.ready();
    await this.persistQueue;

    const released = await releaseSlotAtomically(slotId);
    if (released) {
      const idx = this.data.slots.findIndex((s) => s.id === released.id);
      if (idx >= 0) {
        this.data.slots[idx] = released;
      }
      this.data.state.doctorSlots = this.data.slots;
    }
    return released;
  }

  softDeleteAudit(auditId: string): boolean {
    const idx = this.data.state.auditLog.findIndex((a) => a.id === auditId);
    if (idx < 0) return false;
    const [removed] = this.data.state.auditLog.splice(idx, 1);
    removed.deletedAt = formatHospitalDateTime(new Date(), { includeSeconds: true });
    if (!Array.isArray(this.data.state.deletedAuditLog)) {
      this.data.state.deletedAuditLog = [];
    }
    this.data.state.deletedAuditLog.unshift(removed);
    if (this.data.state.deletedAuditLog.length > 250) {
      this.data.state.deletedAuditLog = this.data.state.deletedAuditLog.slice(0, 250);
    }
    return true;
  }

  restoreAudit(auditId: string): boolean {
    const bin = this.data.state.deletedAuditLog ?? [];
    const idx = bin.findIndex((a) => a.id === auditId);
    if (idx < 0) return false;
    const [restored] = bin.splice(idx, 1);
    delete restored.deletedAt;
    this.data.state.auditLog.unshift(restored);
    return true;
  }

  softDeleteWhatsappMessage(msgId: string): boolean {
    const idx = this.data.state.whatsappMessages.findIndex((m) => m.id === msgId);
    if (idx < 0) return false;
    const [removed] = this.data.state.whatsappMessages.splice(idx, 1);
    removed.deletedAt = formatHospitalDateTime(new Date(), { includeSeconds: true });
    if (!Array.isArray(this.data.state.deletedWhatsappMessages)) {
      this.data.state.deletedWhatsappMessages = [];
    }
    this.data.state.deletedWhatsappMessages.unshift(removed);
    if (this.data.state.deletedWhatsappMessages.length > 250) {
      this.data.state.deletedWhatsappMessages = this.data.state.deletedWhatsappMessages.slice(0, 250);
    }
    return true;
  }

  restoreWhatsappMessage(msgId: string): boolean {
    const bin = this.data.state.deletedWhatsappMessages ?? [];
    const idx = bin.findIndex((m) => m.id === msgId);
    if (idx < 0) return false;
    const [restored] = bin.splice(idx, 1);
    delete restored.deletedAt;
    this.data.state.whatsappMessages.unshift(restored);
    return true;
  }

  softDeleteCall(callId: string): boolean {
    const idx = this.data.state.calls.findIndex((c) => c.id === callId);
    if (idx < 0) return false;
    const [removed] = this.data.state.calls.splice(idx, 1);
    removed.deletedAt = formatHospitalDateTime(new Date(), { includeSeconds: true });
    if (!Array.isArray(this.data.state.deletedCalls)) {
      this.data.state.deletedCalls = [];
    }
    this.data.state.deletedCalls.unshift(removed);
    if (this.data.state.deletedCalls.length > 200) {
      this.data.state.deletedCalls = this.data.state.deletedCalls.slice(0, 200);
    }
    return true;
  }

  restoreCall(callId: string): boolean {
    const bin = this.data.state.deletedCalls ?? [];
    const idx = bin.findIndex((c) => c.id === callId);
    if (idx < 0) return false;
    const [restored] = bin.splice(idx, 1);
    delete restored.deletedAt;
    this.data.state.calls.unshift(restored);
    return true;
  }

  getState(): CareDeskState {
    this.data.state.doctorSlots = this.data.slots;
    return this.data.state;
  }

  getSlots(): DoctorSlot[] {
    return this.data.slots;
  }

  getDoctors(): HospitalDoctor[] {
    if (!Array.isArray(this.data.state.doctors)) {
      this.data.state.doctors = [];
    }
    return this.data.state.doctors;
  }

  addDoctor(doctor: HospitalDoctor, generatedSlots: DoctorSlotItem[]): void {
    const doctors = this.getDoctors();
    doctors.push(doctor);
    this.data.slots.push(...generatedSlots);
    this.data.state.doctorSlots = this.data.slots;
  }

  updateDoctor(
    doctorId: string,
    patch: {
      feeInr?: number;
      slotMinutes?: number;
      morningStart?: string;
      morningEnd?: string;
      lunchStart?: string;
      lunchEnd?: string;
      afternoonStart?: string;
      afternoonEnd?: string;
      isExternalOrVisiting?: boolean;
      leaveStatus?: 'none' | 'today' | 'tomorrow' | 'both';
      leaveReason?: string;
    }
  ): {
    ok: boolean;
    notFound?: boolean;
    doctor?: HospitalDoctor;
    scheduleRegenerated?: boolean;
    affectedBookings?: Array<{ patientId: string; patientName: string; timeLabel: string; token: string }>;
  } {
    const doctors = this.getDoctors();
    const doc = doctors.find((d) => d.id === doctorId);
    if (!doc) return { ok: false, notFound: true };

    const scheduleChanged =
      (patch.slotMinutes !== undefined && patch.slotMinutes !== doc.slotMinutes) ||
      (patch.morningStart !== undefined && patch.morningStart !== doc.morningStart) ||
      (patch.morningEnd !== undefined && patch.morningEnd !== doc.morningEnd) ||
      (patch.lunchStart !== undefined && patch.lunchStart !== doc.lunchStart) ||
      (patch.lunchEnd !== undefined && patch.lunchEnd !== doc.lunchEnd) ||
      (patch.afternoonStart !== undefined && patch.afternoonStart !== doc.afternoonStart) ||
      (patch.afternoonEnd !== undefined && patch.afternoonEnd !== doc.afternoonEnd);

    if (patch.feeInr !== undefined) doc.feeInr = patch.feeInr;
    if (patch.slotMinutes !== undefined) doc.slotMinutes = patch.slotMinutes;
    if (patch.morningStart !== undefined) doc.morningStart = patch.morningStart;
    if (patch.morningEnd !== undefined) doc.morningEnd = patch.morningEnd;
    if (patch.lunchStart !== undefined) doc.lunchStart = patch.lunchStart;
    if (patch.lunchEnd !== undefined) doc.lunchEnd = patch.lunchEnd;
    if (patch.afternoonStart !== undefined) doc.afternoonStart = patch.afternoonStart;
    if (patch.afternoonEnd !== undefined) doc.afternoonEnd = patch.afternoonEnd;
    if (patch.isExternalOrVisiting !== undefined) {
      doc.isExternalOrVisiting = patch.isExternalOrVisiting;
    }
    if (patch.leaveStatus !== undefined) {
      doc.leaveStatus = patch.leaveStatus;
    }
    if (patch.leaveReason !== undefined) {
      doc.leaveReason = patch.leaveReason.trim() || undefined;
    }
    if ((doc.leaveStatus ?? 'none') === 'none') {
      doc.leaveReason = undefined;
    }

    const otherSlots = this.data.slots.filter(
      (s) => s.doctorId !== doc.id && s.doctorName !== doc.name
    );
    const existingDocSlots = this.data.slots.filter(
      (s) => s.doctorId === doc.id || s.doctorName === doc.name
    );
    const bookedDocSlots = existingDocSlots.filter((s) => !s.available);

    if (scheduleChanged) {
      const freshSlots = generateSlotsForDoctor(doc, {
        seedSeqOffset: 300 + otherSlots.length,
      });
      const bookedTokens = new Set(bookedDocSlots.map((b) => b.token));
      let extraTokenIdx = 1;
      const nonOverlappingFresh = freshSlots
        .filter((f) => {
          const fStart = f.startMinutes ?? 600;
          const fEnd = fStart + (f.durationMinutes ?? doc.slotMinutes ?? 40);
          return !bookedDocSlots.some((b) => {
            if ((b.dayLabel ?? 'Today') !== (f.dayLabel ?? 'Today')) return false;
            const bStart = b.startMinutes ?? 600;
            const bEnd = bStart + (b.durationMinutes ?? doc.slotMinutes ?? 40);
            return fStart < bEnd && fEnd > bStart;
          });
        })
        .map((f) => {
          let token = f.token;
          while (bookedTokens.has(token)) {
            token = `#OPD-${400 + otherSlots.length + extraTokenIdx++}`;
          }
          bookedTokens.add(token);
          return { ...f, feeInr: doc.feeInr, token };
        });

      this.data.slots = [...otherSlots, ...bookedDocSlots, ...nonOverlappingFresh];
    } else if (patch.feeInr !== undefined) {
      for (const s of existingDocSlots) {
        if (s.available) {
          s.feeInr = doc.feeInr;
        }
      }
    }

    this.data.state.doctorSlots = this.data.slots;

    const updatedDocSlots = this.data.slots.filter(
      (s) => (s.doctorId === doc.id || s.doctorName === doc.name) && !s.available
    );
    const affectedBookings = updatedDocSlots
      .filter((s) => isSlotBlockedByDoctorLeave(doc, s.dayLabel))
      .map((s) => ({
        patientId: s.bookedPatientId || '',
        patientName: s.bookedPatientName || 'Booked Patient',
        timeLabel: s.timeLabel,
        token: s.token,
      }));

    return {
      ok: true,
      doctor: doc,
      scheduleRegenerated: scheduleChanged,
      affectedBookings,
    };
  }

  reassignDoctorLeaveBookings(doctorId: string): {
    ok: boolean;
    notFound?: boolean;
    doctor?: HospitalDoctor;
    reassigned: Array<{
      patientId: string;
      patientName: string;
      oldTimeLabel: string;
      newDoctorName: string;
      newTimeLabel: string;
      newToken: string;
      department: string;
    }>;
    unmovableCount: number;
  } {
    const doctors = this.getDoctors();
    const doc = doctors.find((d) => d.id === doctorId);
    if (!doc) return { ok: false, notFound: true, reassigned: [], unmovableCount: 0 };

    const activeDocMap = new Map(doctors.map((d) => [d.name, d]));
    const docBlockedSlots = this.data.slots
      .filter(
        (s) =>
          (s.doctorId === doc.id || s.doctorName === doc.name) &&
          !s.available &&
          isSlotBlockedByDoctorLeave(doc, s.dayLabel)
      )
      .sort((a, b) => parseTimeLabelSortKey(a.timeLabel) - parseTimeLabelSortKey(b.timeLabel));

    const reassigned: Array<{
      patientId: string;
      patientName: string;
      oldTimeLabel: string;
      newDoctorName: string;
      newTimeLabel: string;
      newToken: string;
      department: string;
    }> = [];
    let unmovableCount = 0;
    const nowTime = formatHospitalDateTime(new Date());

    for (const oldSlot of docBlockedSlots) {
      const candidatePool = this.data.slots
        .filter((s) => {
          if (!s.available) return false;
          if (s.department !== doc.department) return false;
          const targetDoc = activeDocMap.get(s.doctorName);
          if (!targetDoc || !targetDoc.active) return false;
          if (isSlotBlockedByDoctorLeave(targetDoc, s.dayLabel)) return false;
          if (isDoctorInRedRoom(this.data.state.redRoomAssignments, targetDoc.id, s.dayLabel)) return false;
          return true;
        })
        .sort((a, b) => {
          const aPeerSameDay =
            a.doctorName !== doc.name && a.dayLabel === oldSlot.dayLabel ? 0 : 1;
          const bPeerSameDay =
            b.doctorName !== doc.name && b.dayLabel === oldSlot.dayLabel ? 0 : 1;
          if (aPeerSameDay !== bPeerSameDay) return aPeerSameDay - bPeerSameDay;
          return parseTimeLabelSortKey(a.timeLabel) - parseTimeLabelSortKey(b.timeLabel);
        });

      const targetSlot = candidatePool[0];
      if (!targetSlot) {
        unmovableCount += 1;
        continue;
      }

      const patId = oldSlot.bookedPatientId;
      const callId = oldSlot.bookedCallId;
      const patName = oldSlot.bookedPatientName || 'Patient';
      const oldTimeLabel = oldSlot.timeLabel;

      targetSlot.available = false;
      targetSlot.bookedPatientId = patId;
      targetSlot.bookedCallId = callId;
      targetSlot.bookedPatientName = patName;

      oldSlot.available = true;
      delete oldSlot.bookedPatientId;
      delete oldSlot.bookedCallId;
      delete oldSlot.bookedPatientName;

      const patient = patId
        ? this.data.state.patients.find((p) => p.id === patId)
        : this.data.state.patients.find((p) => p.name === patName && p.assignedDoctor === doc.name);
      if (patient) {
        patient.assignedDoctor = targetSlot.doctorName;
        patient.department = targetSlot.department;
        patient.journeyOutcomeBadge = 'Confirmed';
        patient.journeyStatusLabel = `Moved to ${targetSlot.doctorName} · ${targetSlot.timeLabel}`;
        if (patient.activeWhatsappCard) {
          patient.activeWhatsappCard.doctor = targetSlot.doctorName;
          patient.activeWhatsappCard.department = `${targetSlot.department} OPD`;
          patient.activeWhatsappCard.dateTime = targetSlot.timeLabel;
          patient.activeWhatsappCard.token = targetSlot.token;
          patient.activeWhatsappCard.status = 'RESCHEDULED · DOCTOR LEAVE';
        }
        patient.steps.push({
          stepNumber: patient.steps.length + 1,
          title: `${patient.steps.length + 1}. Auto-Reassigned (${doc.name} On Leave)`,
          timestamp: nowTime,
          description: `Because ${doc.name} is on leave${doc.leaveReason ? ` (${doc.leaveReason})` : ''}, appointment moved from ${oldTimeLabel} to ${targetSlot.doctorName} at ${targetSlot.timeLabel} (${targetSlot.token}).`,
          iconType: 'recovery',
          tone: 'teal',
        });
      }

      const call = callId
        ? this.data.state.calls.find((c) => c.id === callId)
        : this.data.state.calls.find((c) => c.patientId === patient?.id);
      if (call) {
        call.assignedDoctor = targetSlot.doctorName;
        if (call.whatsappCard) {
          call.whatsappCard.doctor = targetSlot.doctorName;
          call.whatsappCard.dateTime = targetSlot.timeLabel;
          call.whatsappCard.token = targetSlot.token;
          call.whatsappCard.status = 'RESCHEDULED · DOCTOR LEAVE';
        }
      }

      reassigned.push({
        patientId: patient?.id || patId || oldSlot.id,
        patientName: patName,
        oldTimeLabel,
        newDoctorName: targetSlot.doctorName,
        newTimeLabel: targetSlot.timeLabel,
        newToken: targetSlot.token,
        department: targetSlot.department,
      });
    }

    return {
      ok: true,
      doctor: doc,
      reassigned,
      unmovableCount,
    };
  }

  getRedRoomAssignments(): RedRoomAssignment[] {
    if (!Array.isArray(this.data.state.redRoomAssignments)) {
      this.data.state.redRoomAssignments = [];
    }
    return this.data.state.redRoomAssignments;
  }

  getRedRoomDrafts(): RedRoomDraftAlert[] {
    if (!Array.isArray(this.data.state.redRoomDrafts)) {
      this.data.state.redRoomDrafts = [];
    }
    return this.data.state.redRoomDrafts;
  }

  recommendRedRoomDoctor(preferredDepartment?: string): {
    recommendedDoctor?: HospitalDoctor;
    isFree: boolean;
    todayBookedCount: number;
    reason: string;
    usedFallbackDepartment: boolean;
    freeDoctors: Array<{ doctor: HospitalDoctor; todayBookedCount: number; matchesDept: boolean }>;
    busyDoctors: Array<{ doctor: HospitalDoctor; todayBookedCount: number; matchesDept: boolean }>;
  } {
    const assignments = this.getRedRoomAssignments();
    const rawDept = (preferredDepartment || '').trim().toLowerCase();
    const candidates = this.getDoctors().filter(
      (d) =>
        d.active &&
        !isSlotBlockedByDoctorLeave(d, 'Today') &&
        !isDoctorInRedRoom(assignments, d.id, 'Today')
    );

    const scored = candidates.map((doc) => {
      const todaySlots = this.getActiveTodayBookedSlotsForDoctor(doc);
      const todayBookedCount = todaySlots.length;
      const docDept = doc.department.toLowerCase();
      const matchesDept =
        Boolean(rawDept) &&
        (docDept === rawDept || docDept.includes(rawDept) || rawDept.includes(docDept));
      const isEmergencyGeneral =
        docDept === 'general medicine' || docDept === 'general surgery';
      const firstBookedKey =
        todaySlots.length > 0 ? parseTimeLabelSortKey(todaySlots[0].timeLabel) : 99999;
      return {
        doctor: doc,
        todayBookedCount,
        matchesDept,
        isEmergencyGeneral,
        firstBookedKey,
      };
    });

    const sortLeastDisruptive = (a: (typeof scored)[number], b: (typeof scored)[number]) => {
      if (a.todayBookedCount !== b.todayBookedCount) return a.todayBookedCount - b.todayBookedCount;
      return b.firstBookedKey - a.firstBookedKey;
    };

    const deptFree = scored.filter((s) => s.matchesDept && s.todayBookedCount === 0).sort(sortLeastDisruptive);
    const deptBusy = scored.filter((s) => s.matchesDept && s.todayBookedCount > 0).sort(sortLeastDisruptive);
    const genFree = scored
      .filter((s) => !s.matchesDept && s.isEmergencyGeneral && s.todayBookedCount === 0)
      .sort(sortLeastDisruptive);
    const anyFree = scored.filter((s) => !s.matchesDept && s.todayBookedCount === 0).sort(sortLeastDisruptive);
    const anyBusy = scored.filter((s) => !s.matchesDept && s.todayBookedCount > 0).sort(sortLeastDisruptive);

    const freeDoctors = [...deptFree, ...genFree, ...anyFree.filter((x) => !x.isEmergencyGeneral)].map((x) => ({
      doctor: x.doctor,
      todayBookedCount: x.todayBookedCount,
      matchesDept: x.matchesDept,
    }));
    const busyDoctors = [...deptBusy, ...anyBusy].map((x) => ({
      doctor: x.doctor,
      todayBookedCount: x.todayBookedCount,
      matchesDept: x.matchesDept,
    }));

    const pick = deptFree[0] ?? deptBusy[0] ?? genFree[0] ?? anyFree[0] ?? anyBusy[0];
    if (!pick) {
      return {
        recommendedDoctor: undefined,
        isFree: false,
        todayBookedCount: 0,
        reason: 'No available active OPD doctors right now (all are on leave or already in Red Room).',
        usedFallbackDepartment: false,
        freeDoctors,
        busyDoctors,
      };
    }

    const usedFallbackDepartment = Boolean(rawDept) && !pick.matchesDept;
    const isFree = pick.todayBookedCount === 0;
    let reason: string;
    if (isFree && !usedFallbackDepartment) {
      reason = `${pick.doctor.name} is free today in ${pick.doctor.department} (0 booked patients — zero disruption).`;
    } else if (!isFree && !usedFallbackDepartment) {
      reason = `No free doctor in ${pick.doctor.department}; ${pick.doctor.name} has the fewest today bookings (${pick.todayBookedCount}) and waiting patients will be notified to rest nearby.`;
    } else if (isFree && usedFallbackDepartment) {
      reason = `No matching specialist open right now; ${pick.doctor.name} (${pick.doctor.department}) is free today with 0 booked patients.`;
    } else {
      reason = `All doctors are booked today; ${pick.doctor.name} (${pick.doctor.department}) has the fewest bookings (${pick.todayBookedCount}).`;
    }

    return {
      recommendedDoctor: pick.doctor,
      isFree,
      todayBookedCount: pick.todayBookedCount,
      reason,
      usedFallbackDepartment,
      freeDoctors,
      busyDoctors,
    };
  }

  createRedRoomDraftAlert(input: {
    callId: string;
    patientName: string;
    suggestedDepartment: string;
    symptomSummary: string;
  }): RedRoomDraftAlert | null {
    const drafts = this.getRedRoomDrafts();
    if (drafts.some((d) => d.callId === input.callId)) {
      return null;
    }

    const mappedDept =
      inferEmergencyOpdDepartment(`${input.suggestedDepartment} ${input.symptomSummary}`) ??
      'General Medicine';

    const rec = this.recommendRedRoomDoctor(mappedDept);
    if (!rec.recommendedDoctor) return null;

    const draft: RedRoomDraftAlert = {
      id: `rr-draft-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      callId: input.callId,
      patientName: input.patientName,
      suggestedDepartment: mappedDept,
      symptomSummary: input.symptomSummary.slice(0, 120),
      recommendedDoctorId: rec.recommendedDoctor.id,
      recommendedDoctorName: rec.recommendedDoctor.name,
      recommendedDoctorDepartment: rec.recommendedDoctor.department,
      recommendedIsFree: rec.isFree,
      recommendedTodayBookedCount: rec.todayBookedCount,
      reason: rec.reason,
      createdAt: formatHospitalDateTime(new Date()),
    };

    drafts.unshift(draft);
    if (drafts.length > 20) {
      this.data.state.redRoomDrafts = drafts.slice(0, 20);
    }
    return draft;
  }

  dismissRedRoomDraft(draftId: string): boolean {
    const drafts = this.getRedRoomDrafts();
    const before = drafts.length;
    this.data.state.redRoomDrafts = drafts.filter((d) => d.id !== draftId);
    return this.data.state.redRoomDrafts.length < before;
  }

  private findSuggestedPeerDoctor(dept: string, excludeDoctorId: string): HospitalDoctor | undefined {
    const assignments = this.getRedRoomAssignments();
    return this.getDoctors().find(
      (d) =>
        d.active &&
        d.id !== excludeDoctorId &&
        d.department === dept &&
        !isSlotBlockedByDoctorLeave(d, 'Today') &&
        !isDoctorInRedRoom(assignments, d.id, 'Today')
    );
  }

  private getActiveTodayBookedSlotsForDoctor(doc: HospitalDoctor): DoctorSlotItem[] {
    return this.data.slots
      .filter(
        (s) =>
          (s.doctorId === doc.id || s.doctorName === doc.name) &&
          !s.available &&
          s.dayLabel !== 'Tomorrow'
      )
      .sort((a, b) => parseTimeLabelSortKey(a.timeLabel) - parseTimeLabelSortKey(b.timeLabel));
  }

  assignDoctorToRedRoom(
    doctorId: string,
    caseNote?: string,
    draftId?: string
  ): {
    ok: boolean;
    notFound?: boolean;
    alreadyAssigned?: boolean;
    doctor?: HospitalDoctor;
    assignment?: RedRoomAssignment;
    suggestedPeerDoctor?: HospitalDoctor;
    affectedPatients: Array<{
      patientId: string;
      patientName: string;
      phoneMasked: string;
      timeLabel: string;
      token: string;
    }>;
  } {
    const doc = this.getDoctors().find((d) => d.id === doctorId && d.active);
    if (!doc) {
      return { ok: false, notFound: true, affectedPatients: [] };
    }

    const assignments = this.getRedRoomAssignments();
    if (assignments.some((a) => a.doctorId === doc.id || a.doctorName.toLowerCase() === doc.name.toLowerCase())) {
      return { ok: false, alreadyAssigned: true, doctor: doc, affectedPatients: [] };
    }

    const todayBookedSlots = this.getActiveTodayBookedSlotsForDoctor(doc);
    const affectedPatients: Array<{
      patientId: string;
      patientName: string;
      phoneMasked: string;
      timeLabel: string;
      token: string;
    }> = [];

    const nowMs = Date.now();
    const nowLabel = formatHospitalDateTime(new Date(nowMs));
    const trimmedNote = typeof caseNote === 'string' && caseNote.trim() ? caseNote.trim().slice(0, 140) : undefined;

    for (const slot of todayBookedSlots) {
      const pat = slot.bookedPatientId
        ? this.data.state.patients.find((p) => p.id === slot.bookedPatientId)
        : this.data.state.patients.find(
            (p) => p.name === slot.bookedPatientName && (p.assignedDoctor === doc.name || p.activeWhatsappCard?.doctor === doc.name)
          );
      const badge = (pat?.journeyOutcomeBadge || '').toLowerCase();
      if (badge === 'follow-up sent' || badge === 'no-show recovery') continue;

      if (pat) {
        pat.journeyStatusLabel = `Doctor in Emergency · Wait Nearby`;
        pat.steps.push({
          stepNumber: pat.steps.length + 1,
          title: `${pat.steps.length + 1}. Sudden Emergency Hold (${doc.name})`,
          timestamp: nowLabel,
          description: `${doc.name} stepped into a sudden emergency case. Patient informed to wait/rest comfortably nearby; updated timing will be shared before the doctor returns.`,
          iconType: 'reminder',
          tone: 'amber',
        });
      }

      affectedPatients.push({
        patientId: pat?.id || slot.bookedPatientId || slot.id,
        patientName: pat?.name || slot.bookedPatientName || 'Booked Patient',
        phoneMasked: pat?.phoneMasked || '+91 ••••••••',
        timeLabel: slot.timeLabel,
        token: slot.token,
      });
    }

    const assignment: RedRoomAssignment = {
      id: `rr-${nowMs}-${Math.floor(Math.random() * 1000)}`,
      doctorId: doc.id,
      doctorName: doc.name,
      department: doc.department,
      startedAtMs: nowMs,
      startedAtLabel: nowLabel,
      ...(trimmedNote ? { caseNote: trimmedNote } : {}),
      wasFreeDoctor: affectedPatients.length === 0,
      notifiedPatientsCount: affectedPatients.length,
    };

    assignments.unshift(assignment);
    const drafts = this.getRedRoomDrafts();
    this.data.state.redRoomDrafts = drafts.filter(
      (d) => (draftId ? d.id !== draftId : true) && d.recommendedDoctorId !== doc.id
    );
    const suggestedPeerDoctor = this.findSuggestedPeerDoctor(doc.department, doc.id);

    return {
      ok: true,
      doctor: doc,
      assignment,
      suggestedPeerDoctor,
      affectedPatients,
    };
  }

  completeRedRoomAssignment(doctorId: string): {
    ok: boolean;
    notFound?: boolean;
    doctor?: HospitalDoctor;
    historyEntry?: EmergencyHistoryEntry;
    suggestedPeerDoctor?: HospitalDoctor;
    nextPatient?: {
      patientId: string;
      patientName: string;
      phoneMasked: string;
      originalTimeLabel: string;
      token: string;
    };
    downstreamPatients: Array<{
      patientId: string;
      patientName: string;
      phoneMasked: string;
      originalTimeLabel: string;
      revisedTimeLabel: string;
      token: string;
      shiftMinutes: number;
    }>;
  } {
    const assignments = this.getRedRoomAssignments();
    const idx = assignments.findIndex(
      (a) => a.doctorId === doctorId || a.doctorName.toLowerCase() === doctorId.toLowerCase()
    );
    if (idx < 0) {
      return { ok: false, notFound: true, downstreamPatients: [] };
    }

    const [active] = assignments.splice(idx, 1);
    const doc = this.getDoctors().find((d) => d.id === active.doctorId || d.name === active.doctorName);
    const endedAtMs = Date.now();
    const durationMinutes = Math.max(1, Math.round((endedAtMs - active.startedAtMs) / 60000));
    const computedShiftMinutes = Math.min(
      180,
      Math.max(15, Math.ceil((durationMinutes + 15) / 5) * 5)
    );
    const nowLabel = formatHospitalDateTime(new Date(endedAtMs));

    const suggestedPeerDoctor = doc
      ? this.findSuggestedPeerDoctor(doc.department, doc.id)
      : undefined;

    const todayBookedSlots = doc ? this.getActiveTodayBookedSlotsForDoctor(doc) : [];
    const activeQueue: Array<{ slot: DoctorSlotItem; pat?: CareDeskState['patients'][number] }> = [];
    for (const slot of todayBookedSlots) {
      const pat = slot.bookedPatientId
        ? this.data.state.patients.find((p) => p.id === slot.bookedPatientId)
        : this.data.state.patients.find(
            (p) =>
              p.name === slot.bookedPatientName &&
              doc &&
              (p.assignedDoctor === doc.name || p.activeWhatsappCard?.doctor === doc.name)
          );
      const badge = (pat?.journeyOutcomeBadge || '').toLowerCase();
      if (badge === 'follow-up sent' || badge === 'no-show recovery') continue;
      activeQueue.push({ slot, pat });
    }

    let nextPatient:
      | {
          patientId: string;
          patientName: string;
          phoneMasked: string;
          originalTimeLabel: string;
          token: string;
        }
      | undefined;
    const downstreamPatients: Array<{
      patientId: string;
      patientName: string;
      phoneMasked: string;
      originalTimeLabel: string;
      revisedTimeLabel: string;
      token: string;
      shiftMinutes: number;
    }> = [];

    activeQueue.forEach(({ slot, pat }, queueIdx) => {
      if (queueIdx === 0) {
        if (pat) {
          pat.journeyStatusLabel = `Emergency Over · Ready in ~10–15 min`;
          pat.steps.push({
            stepNumber: pat.steps.length + 1,
            title: `${pat.steps.length + 1}. Emergency Done — Next Up`,
            timestamp: nowLabel,
            description: `${active.doctorName}'s emergency case is wrapping up (ready in ~10–15 min). Patient invited to proceed when ready, or choose to reschedule / switch to a peer doctor.`,
            iconType: 'recovery',
            tone: 'emerald',
          });
        }
        nextPatient = {
          patientId: pat?.id || slot.bookedPatientId || slot.id,
          patientName: pat?.name || slot.bookedPatientName || 'Next Patient',
          phoneMasked: pat?.phoneMasked || '+91 ••••••••',
          originalTimeLabel: slot.timeLabel,
          token: slot.token,
        };
      } else {
        const revisedTimeLabel = shiftSlotTimeLabel(slot.timeLabel, computedShiftMinutes);
        if (pat) {
          pat.shortDelayMins = computedShiftMinutes;
          pat.shortDelayNotifiedAt = nowLabel;
          pat.journeyStatusLabel = `Revised ETA · ${revisedTimeLabel} (+${computedShiftMinutes}m)`;
          pat.steps.push({
            stepNumber: pat.steps.length + 1,
            title: `${pat.steps.length + 1}. Queue Shifted (+${computedShiftMinutes}m After Emergency)`,
            timestamp: nowLabel,
            description: `Updated estimated consultation time to ${revisedTimeLabel}. Patient offered 3 options: wait for revised slot, switch to ${suggestedPeerDoctor?.name ?? 'an on-time peer doctor'}, or reschedule.`,
            iconType: 'reminder',
            tone: 'amber',
          });
        }
        downstreamPatients.push({
          patientId: pat?.id || slot.bookedPatientId || slot.id,
          patientName: pat?.name || slot.bookedPatientName || 'Queued Patient',
          phoneMasked: pat?.phoneMasked || '+91 ••••••••',
          originalTimeLabel: slot.timeLabel,
          revisedTimeLabel,
          token: slot.token,
          shiftMinutes: computedShiftMinutes,
        });
      }
    });

    if (doc && downstreamPatients.length > 0) {
      if (!this.data.state.doctorDelays) this.data.state.doctorDelays = {};
      this.data.state.doctorDelays[doc.name] = computedShiftMinutes;
    }

    const historyEntry: EmergencyHistoryEntry = {
      id: `eh-${endedAtMs}-${Math.floor(Math.random() * 1000)}`,
      doctorId: active.doctorId,
      doctorName: active.doctorName,
      department: active.department,
      startedAtMs: active.startedAtMs,
      endedAtMs,
      durationMinutes,
      computedShiftMinutes,
      ...(active.caseNote ? { caseNote: active.caseNote } : {}),
      ...(nextPatient ? { nextPatientNotified: nextPatient.patientName } : {}),
      downstreamNotifiedCount: downstreamPatients.length,
    };

    if (!Array.isArray(this.data.state.emergencyHistory)) {
      this.data.state.emergencyHistory = [];
    }
    this.data.state.emergencyHistory.unshift(historyEntry);
    if (this.data.state.emergencyHistory.length > 200) {
      this.data.state.emergencyHistory = this.data.state.emergencyHistory.slice(0, 200);
    }

    return {
      ok: true,
      doctor: doc,
      historyEntry,
      suggestedPeerDoctor,
      nextPatient,
      downstreamPatients,
    };
  }

  removeDoctor(
    doctorId: string,
    force = false
  ): {
    ok: boolean;
    notFound?: boolean;
    doctor?: HospitalDoctor;
    activeBookings?: Array<{ patientId: string; patientName: string; timeLabel: string }>;
  } {
    const doctors = this.getDoctors();
    const doc = doctors.find((d) => d.id === doctorId);
    if (!doc) {
      return { ok: false, notFound: true };
    }

    const occupiedSlots = this.data.slots.filter(
      (s) => (s.doctorId === doc.id || s.doctorName === doc.name) && !s.available
    );
    const activePatients = this.data.state.patients.filter((p) => {
      const assigned = p.assignedDoctor || p.activeWhatsappCard?.doctor;
      if (assigned !== doc.name) return false;
      const badge = (p.journeyOutcomeBadge || '').toLowerCase();
      return badge === 'checked in' || badge === 'confirmed' || badge === 'active booking';
    });

    const activeBookingMap = new Map<string, { patientId: string; patientName: string; timeLabel: string }>();
    for (const s of occupiedSlots) {
      const pid = s.bookedPatientId || s.id;
      activeBookingMap.set(pid, {
        patientId: pid,
        patientName: s.bookedPatientName || 'Booked Patient',
        timeLabel: s.timeLabel,
      });
    }
    for (const p of activePatients) {
      if (!activeBookingMap.has(p.id)) {
        activeBookingMap.set(p.id, {
          patientId: p.id,
          patientName: p.name,
          timeLabel: p.activeWhatsappCard?.dateTime || 'Active queue',
        });
      }
    }

    const activeBookings = Array.from(activeBookingMap.values());
    if (!force && activeBookings.length > 0) {
      return { ok: false, doctor: doc, activeBookings };
    }

    this.data.state.doctors = doctors.filter((d) => d.id !== doc.id);
    this.data.slots = this.data.slots.filter(
      (s) => s.doctorId !== doc.id && s.doctorName !== doc.name
    );
    this.data.state.doctorSlots = this.data.slots;
    if (this.data.state.doctorDelays) {
      delete this.data.state.doctorDelays[doc.name];
    }
    if (Array.isArray(this.data.state.redRoomAssignments)) {
      this.data.state.redRoomAssignments = this.data.state.redRoomAssignments.filter(
        (a) => a.doctorId !== doc.id && a.doctorName !== doc.name
      );
    }

    const nowTime = formatHospitalDateTime(new Date());
    for (const p of activePatients) {
      p.journeyStatusLabel = `Reschedule Needed · ${doc.name} Removed`;
      p.steps.push({
        stepNumber: p.steps.length + 1,
        title: `${p.steps.length + 1}. Doctor Roster Updated`,
        timestamp: nowTime,
        description: `${doc.name} was removed from active duty by hospital staff. Please assign another doctor in ${doc.department}.`,
        iconType: 'recovery',
        tone: 'amber',
      });
    }

    return { ok: true, doctor: doc, activeBookings };
  }

  async createPatientSessionAsync(callId: string): Promise<string> {
    await this.ready();
    const token = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashToken(token);
    if (!this.data.patientSessionHashes) {
      this.data.patientSessionHashes = {};
    }
    this.data.patientSessionHashes[callId] = tokenHash;
    // Wait until full state (including the new call) is persisted if caller hasn't committed yet
    this.schedulePersist();
    await this.persistQueue;
    await upsertPatientSessionInDb(callId, tokenHash);
    return token;
  }

  async verifyPatientSessionAsync(callId: string, rawToken: string | undefined): Promise<boolean> {
    if (!rawToken || rawToken.length < 16) return false;
    await this.ready();
    let expectedHex: string | undefined | null = this.data.patientSessionHashes?.[callId];
    if (!expectedHex) {
      expectedHex = await verifyPatientSessionInDb(callId);
      if (expectedHex) {
        this.data.patientSessionHashes[callId] = expectedHex;
      }
    }
    if (!expectedHex) return false;
    const actualHex = hashToken(rawToken);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = Buffer.from(actualHex, 'hex');
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  }

  getStaffAuthStatus(): { configured: boolean; mode: 'env' | 'claimed' | 'unconfigured' } {
    const envPass = process.env.STAFF_PASSCODE?.trim();
    if (envPass) {
      return { configured: true, mode: 'env' };
    }
    if (this.data.staffCredentialHash?.salt && this.data.staffCredentialHash?.hash) {
      return { configured: true, mode: 'claimed' };
    }
    return { configured: false, mode: 'unconfigured' };
  }

  async claimStaffPasscodeAsync(passcode: string): Promise<boolean> {
    await this.ready();
    if (this.getStaffAuthStatus().configured) {
      return false;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
    const cred = { salt, hash };
    this.data.staffCredentialHash = cred;
    await saveStaffCredentialHashInDb(cred);
    return true;
  }

  verifyStaffPasscode(candidate: string): boolean {
    if (!candidate) return false;
    const envPass = process.env.STAFF_PASSCODE?.trim();
    if (envPass) {
      const a = crypto.createHash('sha256').update(candidate).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      return crypto.timingSafeEqual(a, b);
    }
    const stored = this.data.staffCredentialHash;
    if (!stored?.salt || !stored?.hash) return false;
    const derived = crypto.scryptSync(candidate, stored.salt, 64);
    const expected = Buffer.from(stored.hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  async createStaffSessionTokenAsync(userUid?: string): Promise<string> {
    await this.ready();
    const token = crypto.randomBytes(32).toString('hex');
    const h = hashToken(token);
    const expiresAtMs = Date.now() + STAFF_SESSION_TTL_MS;
    this.staffSessions.set(h, expiresAtMs);
    await insertStaffSessionInDb(h, expiresAtMs, userUid);
    return token;
  }

  async verifyStaffSessionTokenAsync(rawToken: string | undefined): Promise<boolean> {
    if (!rawToken || rawToken.length < 32) return false;
    await this.ready();
    const h = hashToken(rawToken);
    const memExp = this.staffSessions.get(h);
    if (memExp !== undefined) {
      if (Date.now() > memExp) {
        this.staffSessions.delete(h);
        await deleteStaffSessionInDb(h);
        return false;
      }
      return true;
    }
    const dbValid = await verifyStaffSessionInDb(h);
    if (dbValid) {
      this.staffSessions.set(h, Date.now() + STAFF_SESSION_TTL_MS);
    }
    return dbValid;
  }

  async revokeStaffSessionTokenAsync(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const h = hashToken(rawToken);
    this.staffSessions.delete(h);
    await deleteStaffSessionInDb(h);
  }

  getPhoneHashPrefix(rawPhone: string): string {
    const normalized = normalizePhoneForHash(rawPhone);
    if (!normalized) return '';
    return hashPhone(normalized).slice(0, 8);
  }

  linkPatientPhone(patientId: string, rawPhone: string): void {
    const normalized = normalizePhoneForHash(rawPhone);
    if (!normalized) return;
    this.runtimePhoneMap.set(patientId, normalized);
    if (!this.data.phoneHashToPatientId) {
      this.data.phoneHashToPatientId = {};
    }
    if (!this.data.phoneHashToPatientIds) {
      this.data.phoneHashToPatientIds = {};
    }
    const h = hashPhone(normalized);
    if (!this.data.phoneHashToPatientId[h]) {
      this.data.phoneHashToPatientId[h] = patientId;
    }
    const existingList = this.data.phoneHashToPatientIds[h] ?? [];
    if (!existingList.includes(patientId)) {
      this.data.phoneHashToPatientIds[h] = [...existingList, patientId];
    }
  }

  findPatientIdsByPhone(rawPhone: string): string[] {
    const normalized = normalizePhoneForHash(rawPhone);
    if (!normalized) return [];
    const h = hashPhone(normalized);
    const list = this.data.phoneHashToPatientIds?.[h];
    if (list && list.length > 0) return list;
    const legacy = this.data.phoneHashToPatientId?.[h];
    return legacy ? [legacy] : [];
  }

  findPatientIdByPhone(rawPhone: string): string | undefined {
    const ids = this.findPatientIdsByPhone(rawPhone);
    return ids[0];
  }

  mergePatientPhoneLinks(sourcePatientId: string, targetPatientId: string): void {
    const sourcePhone = this.runtimePhoneMap.get(sourcePatientId);
    if (sourcePhone && !this.runtimePhoneMap.get(targetPatientId)) {
      this.runtimePhoneMap.set(targetPatientId, sourcePhone);
    }
    this.runtimePhoneMap.delete(sourcePatientId);

    if (this.data.phoneHashToPatientId) {
      for (const [h, pid] of Object.entries(this.data.phoneHashToPatientId)) {
        if (pid === sourcePatientId) {
          this.data.phoneHashToPatientId[h] = targetPatientId;
        }
      }
    }
    if (this.data.phoneHashToPatientIds) {
      for (const [h, list] of Object.entries(this.data.phoneHashToPatientIds)) {
        if (list.includes(sourcePatientId)) {
          const next = Array.from(
            new Set(list.map((pid) => (pid === sourcePatientId ? targetPatientId : pid)))
          );
          this.data.phoneHashToPatientIds[h] = next;
        }
      }
    }
  }

  getRuntimePhone(patientId: string): string | undefined {
    return this.runtimePhoneMap.get(patientId);
  }

  recordAudit(entry: Omit<AuditEvent, 'id' | 'timestamp'>, _callId?: string): AuditEvent {
    const nowTime = formatHospitalDateTime(new Date(), { includeSeconds: true });
    const event: AuditEvent = {
      id: `audit-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: nowTime,
      ...entry,
    };
    this.data.state.auditLog.unshift(event);
    if (this.data.state.auditLog.length > 200) {
      this.data.state.auditLog = this.data.state.auditLog.slice(0, 200);
    }
    return event;
  }

  commit(
    eventType = 'state_updated',
    payload?: unknown,
    options?: { forceSave?: boolean; skipDisk?: boolean }
  ): CareDeskState {
    this.data.state.doctorSlots = this.data.slots;
    if (!options?.skipDisk) {
      void this.schedulePersist();
    }
    this.broadcast(eventType, payload ?? this.data.state);
    return this.data.state;
  }

  async commitAsync(
    eventType = 'state_updated',
    payload?: unknown,
    options?: { skipDb?: boolean }
  ): Promise<CareDeskState> {
    this.data.state.doctorSlots = this.data.slots;
    if (!options?.skipDb) {
      await this.schedulePersist();
    }
    this.broadcast(eventType, payload ?? this.data.state);
    return this.data.state;
  }

  commitCall(_callId: string, eventType = 'state_updated', payload?: unknown): CareDeskState {
    return this.commit(eventType, payload);
  }

  async commitCallAsync(
    _callId: string,
    eventType = 'state_updated',
    payload?: unknown
  ): Promise<CareDeskState> {
    return this.commitAsync(eventType, payload);
  }

  async resetDemoAsync(): Promise<CareDeskState> {
    await this.ready();
    await this.persistQueue;
    const preservedStaffCred = this.data.staffCredentialHash ?? null;
    this.runtimePhoneMap.clear();
    const initState = createInitialState();
    const slots = initState.doctorSlots ?? structuredClone(INITIAL_DOCTOR_SLOTS);
    initState.doctorSlots = slots;
    const fresh: PersistedStoreData = {
      state: initState,
      slots,
      phoneHashToPatientId: {},
      phoneHashToPatientIds: {},
      patientSessionHashes: {},
      staffCredentialHash: preservedStaffCred,
    };
    this.data = fresh;
    await resetDbToSeedData(fresh);
    this.broadcast('state_updated', this.data.state);
    return this.data.state;
  }

  addSseClient(res: Response): void {
    this.sseClients.add(res);
  }

  removeSseClient(res: Response): void {
    this.sseClients.delete(res);
  }

  broadcast(event: string, data: unknown): void {
    const serialized = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(serialized);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }
}

export const store = new CareDeskStore();
