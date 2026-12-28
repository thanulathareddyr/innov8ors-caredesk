import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarOff,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  Copy,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  DoctorSlotItem,
  HospitalDoctor,
  HospitalDoctorRole,
  LiveCall,
  PatientRecord,
  RedRoomAssignment,
  RedRoomDraftAlert,
  TriageHandoff,
  WaitlistEntry,
} from '../types/caredesk';

export interface AddDoctorPayload {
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
  isExternalOrVisiting: boolean;
}

export interface UpdateDoctorPayload {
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

interface DoctorsRoomViewProps {
  doctors: HospitalDoctor[];
  slots: DoctorSlotItem[];
  patients: PatientRecord[];
  calls: LiveCall[];
  handoffs: TriageHandoff[];
  waitlist: WaitlistEntry[];
  doctorDelays: Record<string, number>;
  redRoomAssignments: RedRoomAssignment[];
  redRoomDrafts: RedRoomDraftAlert[];
  onAssignRedRoom: (
    doctorId: string,
    caseNote?: string,
    draftId?: string
  ) => Promise<{ assignment: RedRoomAssignment; notifiedCount: number }>;
  onRecommendRedRoom: (payload: {
    department?: string;
    symptomText?: string;
  }) => Promise<{
    resolvedDepartment: string | null;
    recommendedDoctor: HospitalDoctor | null;
    isFree: boolean;
    todayBookedCount: number;
    reason: string;
    usedFallbackDepartment: boolean;
  }>;
  onDismissRedRoomDraft: (draftId: string) => Promise<void>;
  onCompleteRedRoom: (
    doctorId: string
  ) => Promise<{
    nextPatientNotified: string | null;
    downstreamNotifiedCount: number;
  }>;
  onAddDoctor: (payload: AddDoctorPayload) => Promise<HospitalDoctor>;
  onUpdateDoctor: (
    doctorId: string,
    payload: UpdateDoctorPayload
  ) => Promise<{
    doctor: HospitalDoctor;
    affectedBookings: Array<{ patientId: string; patientName: string; timeLabel: string; token: string }>;
  }>;
  onReassignLeave: (doctorId: string) => Promise<{ reassignedCount: number; unmovableCount: number }>;
  onRemoveDoctor: (doctorId: string, force?: boolean) => Promise<{ requiresForce?: boolean; activeBookings?: number; removedName?: string }>;
  onAttendanceAction: (
    patientId: string,
    action: 'check_in' | 'no_show' | 'post_visit_followup'
  ) => Promise<string>;
  onSetDoctorDelay: (
    doctorName: string,
    delayMinutes: number
  ) => Promise<{ delayMinutes: number; notifiedCount: number }>;
  onNotifyShortDelay: (
    patientId: string,
    doctorName: string,
    delayMinutes?: number
  ) => Promise<{ shiftedTime: string; deliveryStatus: string }>;
  onSelectPatient?: (patientId: string) => void;
  onOpenPatientsTab?: () => void;
  onOpenHandoffsTab?: () => void;
  onOpenRedRoomTab?: () => void;
}

const DEPARTMENT_ORDER = [
  'General Medicine',
  'Cardiology',
  'Orthopedics',
  'Endocrinology',
  'Ophthalmology',
  'General Surgery',
  'Obstetrics & Gynaecology',
  'Pediatrics',
  'ENT',
  'Nephrology',
  'Gastroenterology',
  'Neurosurgery',
  'Plastic Surgery',
  'Vascular Surgery',
  'Psychiatry',
  'Dental',
  'Radiology & Diagnostics',
  'Pathology',
  'Dietetics',
  'Dermatology',
  'Neurology',
  'Pulmonology',
  'Urology',
] as const;

function parseSlotSortMinutes(slot: DoctorSlotItem): number {
  const base = slot.dayLabel === 'Tomorrow' ? 1440 : 0;
  if (typeof slot.startMinutes === 'number') {
    return base + slot.startMinutes;
  }
  const clean = slot.timeLabel.replace(/\s*\(est\.\s*\+\d+m delay\)/gi, '').trim();
  const match = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(clean);
  if (!match) return base + 9999;
  let h = Number(match[1]) % 12;
  const m = Number(match[2]);
  if (match[3].toUpperCase() === 'PM') h += 12;
  return base + h * 60 + m;
}

function formatMinsTo12h(minutes: number): string {
  const wrapped = ((Math.round(minutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const h24 = Math.floor(wrapped / 60);
  const min = wrapped % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(min).padStart(2, '0')} ${ampm}`;
}

function parseHHMM(hhmm?: string): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getPatientVisitBucket(p?: PatientRecord): 'checked_in' | 'no_show' | 'followup' | 'waiting' {
  const badge = (p?.journeyOutcomeBadge || '').toLowerCase();
  if (badge === 'checked in') return 'checked_in';
  if (badge === 'no-show recovery') return 'no_show';
  if (badge === 'follow-up sent') return 'followup';
  return 'waiting';
}

export const DoctorsRoomView: React.FC<DoctorsRoomViewProps> = ({
  doctors,
  slots,
  patients,
  calls,
  handoffs,
  waitlist,
  doctorDelays,
  redRoomAssignments,
  redRoomDrafts,
  onAssignRedRoom,
  onRecommendRedRoom,
  onDismissRedRoomDraft,
  onCompleteRedRoom,
  onAddDoctor,
  onUpdateDoctor,
  onReassignLeave,
  onRemoveDoctor,
  onAttendanceAction,
  onSetDoctorDelay,
  onNotifyShortDelay,
  onSelectPatient,
  onOpenPatientsTab,
  onOpenHandoffsTab,
  onOpenRedRoomTab,
}) => {
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>(
    () => doctors.find((d) => d.department === 'Orthopedics')?.id ?? doctors[0]?.id ?? ''
  );
  const [dayFilter, setDayFilter] = useState<'all' | 'Today' | 'Tomorrow'>('Today');
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(null);
  const [delayBusy, setDelayBusy] = useState(false);

  // Remove doctor confirmation state (when doctor has booked slots)
  const [confirmRemoveDoc, setConfirmRemoveDoc] = useState<{
    doctor: HospitalDoctor;
    activeBookings: number;
  } | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [rosterSearch, setRosterSearch] = useState('');
  const [copiedQueue, setCopiedQueue] = useState(false);

  // Add Doctor modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDept, setNewDept] = useState<string>('Orthopedics');
  const [newRole, setNewRole] = useState<HospitalDoctorRole>('opd_appointment');
  const [newFee, setNewFee] = useState('750');
  const [newSlotMinutes, setNewSlotMinutes] = useState('40');
  const [newMorningStart, setNewMorningStart] = useState('10:00');
  const [newMorningEnd, setNewMorningEnd] = useState('13:20');
  const [newLunchStart, setNewLunchStart] = useState('13:20');
  const [newLunchEnd, setNewLunchEnd] = useState('14:00');
  const [newAfternoonStart, setNewAfternoonStart] = useState('14:00');
  const [newAfternoonEnd, setNewAfternoonEnd] = useState('17:20');
  const [newIsVisiting, setNewIsVisiting] = useState(true);
  const [addingDoctor, setAddingDoctor] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Edit existing doctor schedule & leave modal state
  const [editDoc, setEditDoc] = useState<HospitalDoctor | null>(null);
  const [editFee, setEditFee] = useState('700');
  const [editSlotMinutes, setEditSlotMinutes] = useState('40');
  const [editMorningStart, setEditMorningStart] = useState('10:00');
  const [editMorningEnd, setEditMorningEnd] = useState('13:20');
  const [editLunchStart, setEditLunchStart] = useState('13:20');
  const [editLunchEnd, setEditLunchEnd] = useState('14:00');
  const [editAfternoonStart, setEditAfternoonStart] = useState('14:00');
  const [editAfternoonEnd, setEditAfternoonEnd] = useState('17:20');
  const [editIsVisiting, setEditIsVisiting] = useState(false);
  const [editLeaveStatus, setEditLeaveStatus] = useState<'none' | 'today' | 'tomorrow' | 'both'>('none');
  const [editLeaveReason, setEditLeaveReason] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [reassigningLeave, setReassigningLeave] = useState(false);

  // Red Room (live emergency pull-out lock) modal state
  const [redRoomModalOpen, setRedRoomModalOpen] = useState(false);
  const [rrDept, setRrDept] = useState<string>('General Medicine');
  const [rrDoctorId, setRrDoctorId] = useState<string>('');
  const [rrCaseNote, setRrCaseNote] = useState<string>('');
  const [rrBusy, setRrBusy] = useState(false);
  const [rrCompletingId, setRrCompletingId] = useState<string | null>(null);
  const [rrError, setRrError] = useState<string | null>(null);
  const [rrSymptomInput, setRrSymptomInput] = useState<string>('');
  const [rrAiBusy, setRrAiBusy] = useState(false);
  const [rrAiPick, setRrAiPick] = useState<{
    doctorId: string;
    doctorName: string;
    department: string;
    isFree: boolean;
    todayBookedCount: number;
    reason: string;
  } | null>(null);
  const [rrActiveDraftId, setRrActiveDraftId] = useState<string | null>(null);
  const [rrDraftBusyId, setRrDraftBusyId] = useState<string | null>(null);

  const selectedDoctor = useMemo(
    () => doctors.find((d) => d.id === selectedDoctorId) ?? doctors[0],
    [doctors, selectedDoctorId]
  );

  const openEditModalForDoc = (doc: HospitalDoctor) => {
    setEditDoc(doc);
    setEditFee(String(doc.feeInr));
    setEditSlotMinutes(String(doc.slotMinutes || 40));
    setEditMorningStart(doc.morningStart || '10:00');
    setEditMorningEnd(doc.morningEnd || '13:20');
    setEditLunchStart(doc.lunchStart || '13:20');
    setEditLunchEnd(doc.lunchEnd || '14:00');
    setEditAfternoonStart(doc.afternoonStart || '14:00');
    setEditAfternoonEnd(doc.afternoonEnd || '17:20');
    setEditIsVisiting(Boolean(doc.isExternalOrVisiting));
    setEditLeaveStatus(doc.leaveStatus ?? 'none');
    setEditLeaveReason(doc.leaveReason ?? '');
    setEditError(null);
  };

  const handleSubmitEditDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editDoc || savingEdit) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      const res = await onUpdateDoctor(editDoc.id, {
        feeInr: Number(editFee) || editDoc.feeInr,
        slotMinutes: Number(editSlotMinutes) || 40,
        morningStart: editMorningStart.trim(),
        morningEnd: editMorningEnd.trim(),
        lunchStart: editLunchStart.trim(),
        lunchEnd: editLunchEnd.trim(),
        afternoonStart: editAfternoonStart.trim(),
        afternoonEnd: editAfternoonEnd.trim(),
        isExternalOrVisiting: editIsVisiting,
        leaveStatus: editLeaveStatus,
        leaveReason: editLeaveStatus === 'none' ? '' : editLeaveReason.trim(),
      });
      setSelectedDoctorId(res.doctor.id);
      setEditDoc(null);
      const leaveSuffix =
        res.doctor.leaveStatus && res.doctor.leaveStatus !== 'none'
          ? ` Marked On Leave (${res.doctor.leaveStatus})${res.affectedBookings.length > 0 ? ` — ${res.affectedBookings.length} booked patient(s) flagged below for quick transfer!` : ''}`
          : '';
      setFeedbackBanner({
        tone: res.affectedBookings.length > 0 || (res.doctor.leaveStatus && res.doctor.leaveStatus !== 'none') ? 'warning' : 'success',
        text: `Updated ${res.doctor.name} (₹${res.doctor.feeInr}, ${res.doctor.slotMinutes}m slots).${leaveSuffix}`,
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update doctor.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleReassignAffected = async () => {
    if (!selectedDoctor || reassigningLeave) return;
    setReassigningLeave(true);
    setFeedbackBanner(null);
    try {
      const res = await onReassignLeave(selectedDoctor.id);
      setFeedbackBanner({
        tone: res.reassignedCount > 0 ? 'success' : 'warning',
        text:
          res.reassignedCount > 0
            ? `Moved ${res.reassignedCount} patient(s) to peer specialist(s) & dispatched WhatsApp updates${res.unmovableCount > 0 ? ` (${res.unmovableCount} still waiting for open slot)` : ''}.`
            : 'No open peer slots available to move affected patients automatically.',
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to reassign booked patients.',
      });
    } finally {
      setReassigningLeave(false);
    }
  };

  // Build ordered list of departments (23 scheduled OPD branches first, plus any custom departments added dynamically)
  const orderedDepartments = useMemo(() => {
    const known = new Set<string>(DEPARTMENT_ORDER);
    const extra = doctors
      .map((d) => d.department)
      .filter((dept) => !known.has(dept));
    return [...DEPARTMENT_ORDER, ...Array.from(new Set(extra))];
  }, [doctors]);

  const patientById = useMemo(() => {
    const map = new Map<string, PatientRecord>();
    for (const p of patients) map.set(p.id, p);
    return map;
  }, [patients]);

  const selectedDocSlots = useMemo(() => {
    if (!selectedDoctor) return [];
    return slots
      .filter((s) => s.doctorId === selectedDoctor.id || s.doctorName === selectedDoctor.name)
      .sort((a, b) => parseSlotSortMinutes(a) - parseSlotSortMinutes(b));
  }, [slots, selectedDoctor]);

  const visibleDocSlots = useMemo(() => {
    if (dayFilter === 'all') return selectedDocSlots;
    return selectedDocSlots.filter((s) => s.dayLabel === dayFilter);
  }, [selectedDocSlots, dayFilter]);

  // Match booked patient record reliably even on migrated legacy slots
  const resolveBookedPatient = (slot: DoctorSlotItem): PatientRecord | undefined => {
    if (slot.available) return undefined;
    if (slot.bookedPatientId && patientById.has(slot.bookedPatientId)) {
      return patientById.get(slot.bookedPatientId);
    }
    if (slot.bookedPatientName) {
      const byName = patients.find(
        (p) => p.name.toLowerCase() === slot.bookedPatientName!.toLowerCase()
      );
      if (byName) return byName;
    }
    // Fallback match by WhatsApp card token or assigned doctor + time
    return patients.find(
      (p) =>
        p.activeWhatsappCard &&
        p.activeWhatsappCard.doctor === slot.doctorName &&
        p.activeWhatsappCard.token.replace(/R$/, '') === slot.token &&
        getPatientVisitBucket(p) !== 'followup' &&
        getPatientVisitBucket(p) !== 'no_show'
    );
  };

  const selectedDocWaitlist = useMemo(() => {
    if (!selectedDoctor) return [];
    return waitlist.filter((w) => w.doctorName === selectedDoctor.name);
  }, [waitlist, selectedDoctor]);

  const openAddModalForDept = (dept: string) => {
    setNewDept(dept);
    setNewRole('opd_appointment');
    setNewFee(dept === 'Cardiology' || dept === 'Nephrology' ? '800' : dept === 'Orthopedics' || dept === 'Gastroenterology' ? '750' : dept === 'Endocrinology' ? '700' : '600');
    setNewSlotMinutes('40');
    setNewName('');
    setNewIsVisiting(true);
    setAddError(null);
    setAddModalOpen(true);
  };

  const handleSubmitAddDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setAddError('Enter the doctor name.');
      return;
    }
    setAddingDoctor(true);
    setAddError(null);
    try {
      const created = await onAddDoctor({
        name: newName.trim(),
        department: newDept,
        role: 'opd_appointment',
        feeInr: Number(newFee) || 700,
        slotMinutes: Number(newSlotMinutes) || 40,
        morningStart: newMorningStart || '10:00',
        morningEnd: newMorningEnd || '13:20',
        lunchStart: newLunchStart || '13:20',
        lunchEnd: newLunchEnd || '14:00',
        afternoonStart: newAfternoonStart || '14:00',
        afternoonEnd: newAfternoonEnd || '17:20',
        isExternalOrVisiting: newIsVisiting,
      });
      setSelectedDoctorId(created.id);
      setAddModalOpen(false);
      setFeedbackBanner({
        tone: 'success',
        text: `${created.name} added to ${created.department} with ${created.slotMinutes}-min sequential slots. CareDesk AI can book them immediately.`,
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Failed to add doctor.');
    } finally {
      setAddingDoctor(false);
    }
  };

  const handleRequestRemoveDoctor = async (doc: HospitalDoctor) => {
    setRemovingId(doc.id);
    setFeedbackBanner(null);
    try {
      const res = await onRemoveDoctor(doc.id, false);
      if (res.requiresForce) {
        setConfirmRemoveDoc({ doctor: doc, activeBookings: res.activeBookings ?? 1 });
      } else {
        setFeedbackBanner({
          tone: 'warning',
          text: `${doc.name} removed from ${doc.department}.`,
        });
      }
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Could not remove doctor.',
      });
    } finally {
      setRemovingId(null);
    }
  };

  const handleConfirmForceRemove = async () => {
    if (!confirmRemoveDoc) return;
    const doc = confirmRemoveDoc.doctor;
    setRemovingId(doc.id);
    try {
      await onRemoveDoctor(doc.id, true);
      setConfirmRemoveDoc(null);
      setFeedbackBanner({
        tone: 'warning',
        text: `${doc.name} removed and active slots released.`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to remove doctor.',
      });
    } finally {
      setRemovingId(null);
    }
  };

  const handleRowAttendance = async (
    patientId: string,
    patientName: string,
    action: 'check_in' | 'no_show' | 'post_visit_followup'
  ) => {
    if (actionBusyKey) return;
    setActionBusyKey(`${patientId}:${action}`);
    setFeedbackBanner(null);
    try {
      const note = await onAttendanceAction(patientId, action);
      setFeedbackBanner({
        tone: action === 'no_show' ? 'warning' : 'success',
        text: `${patientName}: ${note}`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update patient attendance.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleRowShortDelay = async (patientId: string, patientName: string, doctorName: string) => {
    if (actionBusyKey) return;
    setActionBusyKey(`${patientId}:short_delay`);
    setFeedbackBanner(null);
    try {
      const res = await onNotifyShortDelay(patientId, doctorName, 10);
      setFeedbackBanner({
        tone: 'warning',
        text: `Short delay alert sent to ${patientName} (${res.shiftedTime} · ~10m wait, nothing major · ${res.deliveryStatus === 'sent' ? 'WhatsApp + In-App' : 'In-App / Queue Card'}).`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Could not send short delay notice.',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleDoctorDelay = async (delayMins: number) => {
    if (!selectedDoctor || delayBusy) return;
    setDelayBusy(true);
    setFeedbackBanner(null);
    try {
      const res = await onSetDoctorDelay(selectedDoctor.name, delayMins);
      setFeedbackBanner({
        tone: delayMins > 0 ? 'warning' : 'success',
        text:
          delayMins > 0
            ? `${selectedDoctor.name} set to +${res.delayMinutes}m behind schedule${res.notifiedCount > 0 ? ` — ${res.notifiedCount} waiting patient(s) notified` : ''}.`
            : `${selectedDoctor.name} reset to On Time.`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to update doctor delay.',
      });
    } finally {
      setDelayBusy(false);
    }
  };

  const lunchStartMin = parseHHMM(selectedDoctor?.lunchStart) ?? 13 * 60 + 20;
  const lunchEndMin = parseHHMM(selectedDoctor?.lunchEnd) ?? 14 * 60;
  const selectedDocDelayMins = selectedDoctor ? doctorDelays[selectedDoctor.name] ?? 0 : 0;

  // Build slot list with synthetic Lunch Break separator inserted in exact chronological spot
  type TimelineEntry =
    | { kind: 'slot'; slot: DoctorSlotItem }
    | { kind: 'lunch'; id: string; label: string };

  const timelineEntries: TimelineEntry[] = useMemo(() => {
    if (!selectedDoctor) return [];
    const entries: TimelineEntry[] = [];
    let insertedTodayLunch = false;
    const hasLunchWindow = Boolean(selectedDoctor.lunchStart && selectedDoctor.lunchEnd);

    for (const s of visibleDocSlots) {
      if (
        hasLunchWindow &&
        !insertedTodayLunch &&
        s.dayLabel === 'Today' &&
        (s.startMinutes ?? 0) >= lunchStartMin
      ) {
        entries.push({
          kind: 'lunch',
          id: `lunch-today-${selectedDoctor.id}`,
          label: `${formatMinsTo12h(lunchStartMin)} – ${formatMinsTo12h(lunchEndMin)}`,
        });
        insertedTodayLunch = true;
      }
      entries.push({ kind: 'slot', slot: s });
    }
    return entries;
  }, [selectedDoctor, visibleDocSlots, lunchStartMin, lunchEndMin]);

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#0F292E] border border-[#14B8A6]/40 flex items-center justify-center text-[#2DD4BF] shrink-0">
            <Stethoscope className="w-4 h-4" />
          </div>
          <div>
            <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
              Doctor&apos;s Room &amp; 40-Min Queue Control
            </h1>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Add/remove OPD or visiting specialists, manage sequential 40-min slots &amp; lunch breaks, and trigger check-in or short-delay alerts inside each doctor&apos;s queue.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs flex-wrap">
          <button
            type="button"
            onClick={() => {
              if (onOpenRedRoomTab) {
                onOpenRedRoomTab();
              } else {
                const defaultDept = selectedDoctor?.department ?? orderedDepartments[0] ?? 'General Medicine';
                setRrDept(defaultDept);
                setRrDoctorId('');
                setRrCaseNote('');
                setRrSymptomInput('');
                setRrAiPick(null);
                setRrActiveDraftId(null);
                setRrError(null);
                setRedRoomModalOpen(true);
              }
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold border cursor-pointer whitespace-nowrap transition-colors ${
              redRoomAssignments.length > 0 || redRoomDrafts.length > 0
                ? 'bg-[#3B1218] hover:bg-[#4D1720] border-[#EF4444]/60 text-[#FCA5A5]'
                : 'bg-[#211116] hover:bg-[#32171F] border-[#EF4444]/40 text-[#FDA4AF]'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>
              Red Room
              {redRoomAssignments.length + redRoomDrafts.length > 0
                ? ` (${redRoomAssignments.length + redRoomDrafts.length})`
                : ''}
            </span>
          </button>
          <span className="font-mono-tabular px-2.5 py-1 rounded-md bg-[#111720] border border-[#1E293B] text-[#CBD5E1]">
            {doctors.length} Active Doctors
          </span>
          <span className="font-mono-tabular px-2.5 py-1 rounded-md bg-[#0C261D] border border-[#10B981]/35 text-[#34D399]">
            {slots.filter((s) => !s.available).length} Booked Slots
          </span>
        </div>
      </header>

      {/* Pending AI Red Room Draft Alerts (auto-created when a red-flag emergency arrives) */}
      {redRoomDrafts.length > 0 && (
        <div className="px-6 py-2.5 border-b border-[#F59E0B]/40 bg-[#23190B] space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
            <Sparkles className="w-3.5 h-3.5 text-[#FBBF24]" />
            <span>AI Red Room Draft · 1-Tap Confirm Required</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {redRoomDrafts.map((draft) => (
              <div
                key={draft.id}
                className="flex flex-wrap items-center gap-2.5 px-3 py-2 rounded-lg bg-[#16110A] border border-[#F59E0B]/45 text-xs"
              >
                <div className="min-w-0 max-w-md space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-[#FEF3C7]">
                      Emergency: {draft.patientName}
                    </span>
                    <span className="text-[11px] text-[#FCD34D]">· {draft.suggestedDepartment}</span>
                    {draft.recommendedIsFree ? (
                      <span className="text-[10px] font-bold text-[#6EE7B7] bg-[#0C261D] border border-[#10B981]/45 px-1.5 py-0.5 rounded">
                        AI Pick · Free
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold text-[#FDE68A] bg-[#281E10] border border-[#F59E0B]/45 px-1.5 py-0.5 rounded">
                        AI Pick · {draft.recommendedTodayBookedCount} Booked
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#CBD5E1]">{draft.reason}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={rrDraftBusyId === draft.id}
                    onClick={async () => {
                      setRrDraftBusyId(draft.id);
                      setFeedbackBanner(null);
                      try {
                        const res = await onAssignRedRoom(
                          draft.recommendedDoctorId,
                          draft.symptomSummary,
                          draft.id
                        );
                        setSelectedDoctorId(draft.recommendedDoctorId);
                        setFeedbackBanner({
                          tone: 'warning',
                          text: `${draft.recommendedDoctorName} locked in Red Room from AI draft. ${
                            res.notifiedCount > 0
                              ? `${res.notifiedCount} booked Today patient(s) calmly notified to wait nearby.`
                              : 'Free doctor selected — zero Today patients impacted.'
                          }`,
                        });
                      } catch (err) {
                        setFeedbackBanner({
                          tone: 'danger',
                          text: err instanceof Error ? err.message : 'Failed to confirm AI Red Room draft.',
                        });
                      } finally {
                        setRrDraftBusyId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#DC2626] hover:bg-[#EF4444] text-white text-[11px] font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>
                      {rrDraftBusyId === draft.id
                        ? 'Locking...'
                        : `Confirm ${draft.recommendedDoctorName}`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRrDept(draft.recommendedDoctorDepartment);
                      setRrDoctorId(draft.recommendedDoctorId);
                      setRrCaseNote(draft.symptomSummary);
                      setRrSymptomInput(draft.symptomSummary);
                      setRrActiveDraftId(draft.id);
                      setRrAiPick({
                        doctorId: draft.recommendedDoctorId,
                        doctorName: draft.recommendedDoctorName,
                        department: draft.recommendedDoctorDepartment,
                        isFree: draft.recommendedIsFree,
                        todayBookedCount: draft.recommendedTodayBookedCount,
                        reason: draft.reason,
                      });
                      setRrError(null);
                      setRedRoomModalOpen(true);
                    }}
                    className="px-2 py-1 rounded-md bg-[#1F2937] hover:bg-[#334155] text-[#E2E8F0] text-[11px] font-medium cursor-pointer"
                  >
                    Swap
                  </button>
                  <button
                    type="button"
                    disabled={rrDraftBusyId === draft.id}
                    onClick={async () => {
                      setRrDraftBusyId(draft.id);
                      try {
                        await onDismissRedRoomDraft(draft.id);
                      } finally {
                        setRrDraftBusyId(null);
                      }
                    }}
                    className="p-1 rounded-md text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#1E293B] cursor-pointer"
                    title="Dismiss AI draft"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Active Red Room Strip (only visible when a doctor is currently handling an emergency) */}
      {redRoomAssignments.length > 0 && (
        <div className="px-6 py-2.5 border-b border-[#EF4444]/35 bg-[#1C0D11] flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#FCA5A5] shrink-0">
            <ShieldAlert className="w-3.5 h-3.5 text-[#EF4444]" />
            <span>Red Room Active · Today OPD Locked</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            {redRoomAssignments.map((rr) => (
              <div
                key={rr.id}
                className="flex items-center gap-2.5 pl-3 pr-1.5 py-1 rounded-lg bg-[#2A1215] border border-[#EF4444]/45 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-[#FEE2E2]">{rr.doctorName}</span>
                  <span className="text-[#FDA4AF] text-[11px]"> · {rr.department}</span>
                  {rr.caseNote && (
                    <span className="text-[#FCA5A5]/80 text-[11px]"> · {rr.caseNote}</span>
                  )}
                  <span className="text-[#94A3B8] text-[10px] ml-1.5">
                    Since {rr.startedAtLabel.split(' ').slice(-2).join(' ')}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={rrCompletingId === rr.doctorId}
                  onClick={async () => {
                    setRrCompletingId(rr.doctorId);
                    setFeedbackBanner(null);
                    try {
                      const res = await onCompleteRedRoom(rr.doctorId);
                      setFeedbackBanner({
                        tone: 'success',
                        text: `${rr.doctorName} cleared from Red Room (returning in ~10–15 min). ${
                          res.nextPatientNotified ? `Next patient (${res.nextPatientNotified}) notified.` : 'No next Today patient in queue.'
                        }${res.downstreamNotifiedCount > 0 ? ` ${res.downstreamNotifiedCount} downstream patient(s) received shifted ETA & options.` : ''}`,
                      });
                    } catch (err) {
                      setFeedbackBanner({
                        tone: 'danger',
                        text: err instanceof Error ? err.message : 'Failed to clear Red Room assignment.',
                      });
                    } finally {
                      setRrCompletingId(null);
                    }
                  }}
                  title="Mark emergency wrapping up (~10–15m left), unlock OPD, and notify next + downstream patients"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#059669] hover:bg-[#10B981] text-white text-[11px] font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{rrCompletingId === rr.doctorId ? 'Clearing...' : 'Emergency Done'}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Grid */}
      <div className="flex-1 min-h-0 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Left Column: Departments & Doctor Roster */}
        <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[#1E293B] overflow-y-auto p-4 space-y-4 bg-[#0B0F14]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={rosterSearch}
              onChange={(e) => setRosterSearch(e.target.value)}
              placeholder={`Search ${orderedDepartments.length} OPD branches or doctors...`}
              className="w-full bg-[#111720] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg pl-8 pr-8 py-2 text-xs text-[#F1F5F9] outline-none"
            />
            {rosterSearch && (
              <button
                type="button"
                onClick={() => setRosterSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                title="Clear filter"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {orderedDepartments
            .filter((dept) => {
              const q = rosterSearch.trim().toLowerCase();
              if (!q) return true;
              if (dept.toLowerCase().includes(q)) return true;
              return doctors.some(
                (d) => d.department === dept && d.name.toLowerCase().includes(q)
              );
            })
            .map((dept) => {
            const q = rosterSearch.trim().toLowerCase();
            const deptDocs = doctors.filter(
              (d) =>
                d.department === dept &&
                (!q || dept.toLowerCase().includes(q) || d.name.toLowerCase().includes(q))
            );
            return (
              <section
                key={dept}
                className="rounded-xl bg-[#111720] border border-[#1E293B] overflow-hidden"
              >
                <div className="px-3.5 py-2.5 border-b border-[#1E293B] bg-[#0D1219] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="font-display text-xs font-semibold text-[#F1F5F9] truncate">
                      {dept}
                    </h2>
                    <span className="font-mono-tabular text-[11px] text-[#64748B] shrink-0">
                      {deptDocs.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openAddModalForDept(dept)}
                    title={`Add doctor to ${dept}`}
                    aria-label={`Add doctor to ${dept}`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#0F292E] hover:bg-[#13383F] border border-[#14B8A6]/40 text-[11px] font-semibold text-[#5EEAD4] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                {deptDocs.length === 0 ? (
                  <div className="px-3.5 py-3 text-xs text-[#64748B]">
                    No doctors assigned yet. Click + Add to assign a doctor.
                  </div>
                ) : (
                  <div className="divide-y divide-[#1E293B]">
                    {deptDocs.map((doc) => {
                      const isSelected = selectedDoctor?.id === doc.id;
                      const docSlots = slots.filter(
                        (s) => s.doctorId === doc.id || s.doctorName === doc.name
                      );
                      const bookedCount = docSlots.filter((s) => !s.available).length;
                      const openCount = docSlots.filter((s) => s.available).length;
                      const delayMins = doctorDelays[doc.name] ?? 0;

                      return (
                        <div
                          key={doc.id}
                          className={`px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                            isSelected ? 'bg-[#13222B]' : 'hover:bg-[#141B24]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDoctorId(doc.id);
                              setFeedbackBanner(null);
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer space-y-0.5"
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-xs font-semibold truncate ${
                                  isSelected ? 'text-[#5EEAD4]' : 'text-[#F1F5F9]'
                                }`}
                              >
                                {doc.name}
                              </span>
                              {doc.isExternalOrVisiting && (
                                <span className="text-[10px] font-medium text-[#38BDF8] bg-[#0E2436] border border-[#38BDF8]/35 px-1.5 py-0.5 rounded whitespace-nowrap">
                                  Visiting
                                </span>
                              )}
                              {delayMins > 0 && (
                                <span className="font-mono-tabular text-[10px] font-semibold text-[#FDE68A] bg-[#281E10] border border-[#F59E0B]/40 px-1.5 py-0.5 rounded whitespace-nowrap">
                                  +{delayMins}m
                                </span>
                              )}
                              {redRoomAssignments.some((rr) => rr.doctorId === doc.id || rr.doctorName === doc.name) && (
                                <span className="text-[10px] font-bold text-[#FEE2E2] bg-[#5F151D] border border-[#EF4444]/60 px-1.5 py-0.5 rounded whitespace-nowrap">
                                  Red Room
                                </span>
                              )}
                              {doc.leaveStatus && doc.leaveStatus !== 'none' && (
                                <span className="text-[10px] font-semibold text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-1.5 py-0.5 rounded whitespace-nowrap">
                                  Leave ({doc.leaveStatus === 'both' ? 'All' : doc.leaveStatus})
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#94A3B8] flex items-center gap-2 flex-wrap">
                              <span className="font-mono-tabular">₹{doc.feeInr}</span>
                              <span>·</span>
                              <span className="font-mono-tabular">{doc.slotMinutes}m slot</span>
                              <span>·</span>
                              <span className="font-mono-tabular text-[#34D399]">
                                {bookedCount} booked
                              </span>
                              <span>·</span>
                              <span className="font-mono-tabular text-[#64748B]">
                                {openCount} open
                              </span>
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditModalForDoc(doc)}
                              title={`Edit schedule, fee, or leave for ${doc.name}`}
                              aria-label={`Edit ${doc.name}`}
                              className="p-1.5 rounded-md bg-[#0D1219] hover:bg-[#13222B] border border-[#1E293B] hover:border-[#38BDF8]/40 text-[#64748B] hover:text-[#7DD3FC] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              disabled={removingId === doc.id}
                              onClick={() => void handleRequestRemoveDoctor(doc)}
                              title={`Remove ${doc.name}`}
                              aria-label={`Remove ${doc.name}`}
                              className="p-1.5 rounded-md bg-[#0D1219] hover:bg-[#2A1215] border border-[#1E293B] hover:border-[#EF4444]/40 text-[#64748B] hover:text-[#FCA5A5] cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        {/* Right Column: Selected Doctor Queue & Patient Controls */}
        <div className="lg:col-span-7 overflow-y-auto p-6 space-y-4 bg-[#0B0F14]">
          {feedbackBanner && (
            <div
              className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
                feedbackBanner.tone === 'success'
                  ? 'bg-[#0C261D] border-[#10B981]/40 text-[#6EE7B7]'
                  : feedbackBanner.tone === 'warning'
                  ? 'bg-[#281E10] border-[#F59E0B]/40 text-[#FDE68A]'
                  : 'bg-[#2A1215] border-[#EF4444]/40 text-[#FCA5A5]'
              }`}
            >
              <span>{feedbackBanner.text}</span>
              <button
                type="button"
                onClick={() => setFeedbackBanner(null)}
                className="text-current opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!selectedDoctor ? (
            <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-8 text-center text-xs text-[#64748B]">
              Select any doctor from the left department roster to manage their chronological patient queue.
            </div>
          ) : (
            <>
              {/* Selected Doctor Summary Card */}
              <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                        {selectedDoctor.name}
                      </h2>
                      <span className="text-[11px] font-medium text-[#5EEAD4] bg-[#0F292E] border border-[#14B8A6]/35 px-2 py-0.5 rounded">
                        {selectedDoctor.department}
                      </span>
                      {selectedDoctor.isExternalOrVisiting && (
                        <span className="text-[11px] font-medium text-[#38BDF8] bg-[#0E2436] border border-[#38BDF8]/35 px-2 py-0.5 rounded">
                          Visiting Specialist
                        </span>
                      )}
                      {redRoomAssignments.some(
                        (rr) => rr.doctorId === selectedDoctor.id || rr.doctorName === selectedDoctor.name
                      ) && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#FEE2E2] bg-[#5F151D] border border-[#EF4444]/60 px-2 py-0.5 rounded">
                          <ShieldAlert className="w-3 h-3" />
                          <span>In Red Room · Today Locked</span>
                        </span>
                      )}
                      {selectedDoctor.leaveStatus && selectedDoctor.leaveStatus !== 'none' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/45 px-2 py-0.5 rounded">
                          <CalendarOff className="w-3 h-3" />
                          <span>
                            On Leave ({selectedDoctor.leaveStatus === 'both' ? 'Today & Tomorrow' : selectedDoctor.leaveStatus})
                            {selectedDoctor.leaveReason ? ` · ${selectedDoctor.leaveReason}` : ''}
                          </span>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#94A3B8] flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular">₹{selectedDoctor.feeInr} fee</span>
                      <span>·</span>
                      <span className="font-mono-tabular">
                        {selectedDoctor.slotMinutes}-min sequential blocks
                      </span>
                      {selectedDoctor.lunchStart && selectedDoctor.lunchEnd && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-[#FBBF24]">
                            <Coffee className="w-3 h-3" />
                            Lunch {formatMinsTo12h(lunchStartMin)} – {formatMinsTo12h(lunchEndMin)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => openEditModalForDoc(selectedDoctor)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0E2436] hover:bg-[#13324B] border border-[#38BDF8]/40 text-[11px] font-semibold text-[#7DD3FC] cursor-pointer whitespace-nowrap"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Edit / Leave</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const lines = [
                          `${selectedDoctor.name} (${selectedDoctor.department}) · ${dayFilter === 'all' ? 'Full Schedule' : dayFilter}`,
                          ...timelineEntries.map((entry) => {
                            if (entry.kind === 'lunch') {
                              return `• ${entry.label} — Doctor Lunch Break`;
                            }
                            const s = entry.slot;
                            if (s.available) {
                              return `• ${s.timeLabel} (${s.token}) — Open`;
                            }
                            const pat = resolveBookedPatient(s);
                            return `• ${s.timeLabel} (${s.token}) — ${pat?.name ?? s.bookedPatientName ?? 'Booked Patient'}${pat?.uhid ? ` [${pat.uhid}]` : ''}`;
                          }),
                        ].join('\n');
                        void navigator.clipboard?.writeText(lines);
                        setCopiedQueue(true);
                        setTimeout(() => setCopiedQueue(false), 2000);
                      }}
                      title="Copy chronological patient queue for shift handover"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0D1219] hover:bg-[#141B24] border border-[#1E293B] text-[11px] font-semibold text-[#CBD5E1] cursor-pointer whitespace-nowrap"
                    >
                      {copiedQueue ? (
                        <>
                          <Check className="w-3 h-3 text-[#34D399]" />
                          <span className="text-[#34D399]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 text-[#38BDF8]" />
                          <span>Copy Queue</span>
                        </>
                      )}
                    </button>
                    <span className="text-[11px] text-[#64748B] ml-1 mr-1">Doctor Delay:</span>
                    {[0, 15, 30].map((mins) => {
                      const active = selectedDocDelayMins === mins;
                      return (
                        <button
                          key={mins}
                          type="button"
                          disabled={delayBusy}
                          onClick={() => void handleDoctorDelay(mins)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                            active
                              ? mins === 0
                                ? 'bg-[#0C261D] border-[#10B981]/50 text-[#6EE7B7]'
                                : 'bg-[#281E10] border-[#F59E0B]/50 text-[#FDE68A]'
                              : 'bg-[#0D1219] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]'
                          }`}
                        >
                          {mins === 0 ? 'On Time' : `+${mins}m`}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1E293B]">
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'Today', label: `Today (${selectedDocSlots.filter((s) => s.dayLabel === 'Today').length})` },
                        { id: 'Tomorrow', label: `Tomorrow (${selectedDocSlots.filter((s) => s.dayLabel === 'Tomorrow').length})` },
                        { id: 'all', label: `All (${selectedDocSlots.length})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setDayFilter(tab.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer whitespace-nowrap ${
                          dayFilter === tab.id
                            ? 'bg-[#0F292E] border-[#14B8A6]/45 text-[#5EEAD4]'
                            : 'bg-[#0D1219] border-[#1E293B] text-[#94A3B8] hover:text-[#E2E8F0]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    Patients sorted strictly by appointment time
                  </span>
                </div>
              </div>

              {/* Active Red Room Banner for Selected Doctor */}
              {(() => {
                const activeRr = redRoomAssignments.find(
                  (rr) => rr.doctorId === selectedDoctor.id || rr.doctorName === selectedDoctor.name
                );
                if (!activeRr) return null;
                return (
                  <div className="rounded-xl bg-[#241014] border border-[#EF4444]/55 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-[#FEE2E2] flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
                        <span>
                          {selectedDoctor.name} is currently assigned to the Red Room (Since {activeRr.startedAtLabel})
                        </span>
                      </div>
                      <p className="text-[11px] text-[#FDA4AF]">
                        Today OPD bookings are strictly locked so this doctor cannot be duplicated. Click the tick when treatment is ~10–15 min from ending to notify the next patient and automatically shift downstream ETAs.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={rrCompletingId === activeRr.doctorId}
                      onClick={async () => {
                        setRrCompletingId(activeRr.doctorId);
                        setFeedbackBanner(null);
                        try {
                          const res = await onCompleteRedRoom(activeRr.doctorId);
                          setFeedbackBanner({
                            tone: 'success',
                            text: `${activeRr.doctorName} cleared from Red Room (returning in ~10–15 min). ${
                              res.nextPatientNotified ? `Next patient (${res.nextPatientNotified}) notified.` : 'No next Today patient in queue.'
                            }${res.downstreamNotifiedCount > 0 ? ` ${res.downstreamNotifiedCount} downstream patient(s) received shifted ETA & options.` : ''}`,
                          });
                        } catch (err) {
                          setFeedbackBanner({
                            tone: 'danger',
                            text: err instanceof Error ? err.message : 'Failed to clear Red Room assignment.',
                          });
                        } finally {
                          setRrCompletingId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#059669] hover:bg-[#10B981] text-white font-bold text-[11px] cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{rrCompletingId === activeRr.doctorId ? 'Clearing...' : 'Emergency Done (~10–15m)'}</span>
                    </button>
                  </div>
                );
              })()}

              {/* On-Leave Alert + 1-Click Peer Reassignment for Already-Booked Patients */}
              {(() => {
                const leaveStatus = selectedDoctor.leaveStatus ?? 'none';
                if (leaveStatus === 'none') return null;
                const impacted = selectedDocSlots.filter((s) => {
                  if (s.available) return false;
                  if (leaveStatus === 'both') return true;
                  return leaveStatus === 'tomorrow' ? s.dayLabel === 'Tomorrow' : s.dayLabel !== 'Tomorrow';
                });
                return (
                  <div className="rounded-xl bg-[#241B0E] border border-[#F59E0B]/45 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-[#FDE68A] flex items-center gap-1.5">
                        <CalendarOff className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                        <span>
                          {selectedDoctor.name} is On Leave ({leaveStatus === 'both' ? 'Today & Tomorrow' : leaveStatus})
                          {selectedDoctor.leaveReason ? ` · ${selectedDoctor.leaveReason}` : ''}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#FCD34D]/85">
                        {impacted.length > 0
                          ? `${impacted.length} booked patient(s) (${impacted.map((b) => b.bookedPatientName || b.token).join(', ')}) fall in this leave window.`
                          : 'CareDesk AI is blocking new bookings for this leave window and offering peer doctors automatically.'}
                      </p>
                    </div>
                    {impacted.length > 0 && (
                      <button
                        type="button"
                        disabled={reassigningLeave}
                        onClick={() => void handleReassignAffected()}
                        className="px-3 py-1.5 rounded-lg bg-[#D97706] hover:bg-[#F59E0B] disabled:opacity-50 text-[#0B0F14] font-bold text-[11px] cursor-pointer whitespace-nowrap"
                      >
                        {reassigningLeave ? 'Moving Patients...' : 'Move to Peer Doctor & Notify'}
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* OPD Sequential Schedule & Patient Queue */}
              <div className="rounded-xl bg-[#111720] border border-[#1E293B] overflow-hidden">
                  <div className="divide-y divide-[#1E293B]">
                    {timelineEntries.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#64748B]">
                        No slots configured for this filter.
                      </div>
                    ) : (
                      timelineEntries.map((entry) => {
                        if (entry.kind === 'lunch') {
                          return (
                            <div
                              key={entry.id}
                              className="px-4 py-2.5 bg-[#1B160D] flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="flex items-center gap-2 text-[#FDE68A] font-medium">
                                <Coffee className="w-3.5 h-3.5 text-[#FBBF24]" />
                                <span>Standard Doctor Lunch Break · Locked</span>
                              </div>
                              <span className="font-mono-tabular text-[11px] text-[#FBBF24]">
                                {entry.label}
                              </span>
                            </div>
                          );
                        }

                        const slot = entry.slot;
                        const slotDur = slot.durationMinutes ?? selectedDoctor.slotMinutes ?? 40;
                        const startMin = slot.startMinutes ?? 600;
                        const endLabel = formatMinsTo12h(startMin + slotDur);
                        const startTimeOnly = slot.timeLabel.replace(/^(Today|Tomorrow)\s*·\s*/i, '');
                        const linkedPatient = resolveBookedPatient(slot);
                        const bucket = getPatientVisitBucket(linkedPatient);
                        const rowBusy = Boolean(actionBusyKey);

                        if (slot.available) {
                          return (
                            <div
                              key={slot.id}
                              className="px-4 py-2.5 bg-[#0B0F14] flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="font-mono-tabular text-[#CBD5E1] font-medium whitespace-nowrap">
                                  {slot.dayLabel} · {startTimeOnly} – {endLabel}
                                </span>
                                <span className="font-mono-tabular text-[11px] text-[#64748B]">
                                  {slot.token}
                                </span>
                              </div>
                              <span className="text-[11px] font-medium text-[#34D399] bg-[#0C261D] border border-[#10B981]/30 px-2 py-0.5 rounded whitespace-nowrap">
                                Open · {slotDur}m
                              </span>
                            </div>
                          );
                        }

                        return (
                          <div
                            key={slot.id}
                            className="px-4 py-3.5 bg-[#121D26] space-y-2.5"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono-tabular text-xs font-semibold text-[#5EEAD4] whitespace-nowrap">
                                    {slot.dayLabel} · {startTimeOnly} – {endLabel}
                                  </span>
                                  <span className="font-mono-tabular text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#0D1219] border border-[#1E293B] text-[#E2E8F0]">
                                    {slot.token}
                                  </span>
                                  {linkedPatient?.shortDelayNotifiedAt && (
                                    <span className="font-mono-tabular text-[10px] font-semibold text-[#FDE68A] bg-[#281E10] border border-[#F59E0B]/40 px-1.5 py-0.5 rounded whitespace-nowrap">
                                      Short Delay (~+{linkedPatient.shortDelayMins ?? 10}m) Sent
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 flex-wrap text-xs">
                                  {linkedPatient && onSelectPatient ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onSelectPatient(linkedPatient.id);
                                        onOpenPatientsTab?.();
                                      }}
                                      className="font-semibold text-[#F1F5F9] hover:text-[#5EEAD4] underline decoration-[#334155] underline-offset-2 cursor-pointer"
                                    >
                                      {linkedPatient.name}
                                    </button>
                                  ) : (
                                    <span className="font-semibold text-[#F1F5F9]">
                                      {slot.bookedPatientName || 'Booked Patient'}
                                    </span>
                                  )}
                                  {linkedPatient && (
                                    <>
                                      <span className="font-mono-tabular text-[11px] text-[#94A3B8]">
                                        {linkedPatient.uhid}
                                      </span>
                                      <span className="text-[#64748B]">·</span>
                                      <span className="text-[11px] text-[#94A3B8]">
                                        {linkedPatient.phoneMasked}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>

                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${
                                  bucket === 'checked_in'
                                    ? 'bg-[#0C261D] border-[#10B981]/45 text-[#6EE7B7]'
                                    : 'bg-[#0F292E] border-[#14B8A6]/40 text-[#5EEAD4]'
                                }`}
                              >
                                {linkedPatient?.journeyOutcomeBadge || 'Booked'}
                              </span>
                            </div>

                            {/* Patient-level Staff Controls inside Doctor's Queue */}
                            {linkedPatient && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    void handleRowAttendance(
                                      linkedPatient.id,
                                      linkedPatient.name,
                                      'check_in'
                                    )
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                                    bucket === 'checked_in'
                                      ? 'bg-[#0C261D] border border-[#10B981]/50 text-[#6EE7B7]'
                                      : 'bg-[#065F46] hover:bg-[#047857] text-[#ECFDF5]'
                                  }`}
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>
                                    {actionBusyKey === `${linkedPatient.id}:check_in`
                                      ? 'Saving...'
                                      : bucket === 'checked_in'
                                      ? 'Checked In'
                                      : 'Check In'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    void handleRowAttendance(
                                      linkedPatient.id,
                                      linkedPatient.name,
                                      'no_show'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#B45309] hover:bg-[#D97706] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <span>
                                    {actionBusyKey === `${linkedPatient.id}:no_show`
                                      ? 'Updating...'
                                      : 'No-Show'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    void handleRowAttendance(
                                      linkedPatient.id,
                                      linkedPatient.name,
                                      'post_visit_followup'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0F292E] hover:bg-[#13383F] border border-[#14B8A6]/40 text-[#5EEAD4] text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  <Bell className="w-3 h-3" />
                                  <span>
                                    {actionBusyKey === `${linkedPatient.id}:post_visit_followup`
                                      ? 'Sending...'
                                      : 'Follow-Up'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() =>
                                    void handleRowShortDelay(
                                      linkedPatient.id,
                                      linkedPatient.name,
                                      selectedDoctor.name
                                    )
                                  }
                                  title="Send a calm ~10 minute short-delay notice so the patient waits comfortably without worry"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#281E10] hover:bg-[#3A2B15] border border-[#F59E0B]/45 text-[#FDE68A] text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  <Clock className="w-3 h-3" />
                                  <span>
                                    {actionBusyKey === `${linkedPatient.id}:short_delay`
                                      ? 'Notifying...'
                                      : linkedPatient.shortDelayNotifiedAt
                                      ? 'Re-send Short Delay'
                                      : 'Short Delay (+10m)'}
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

              {/* Waitlist waiting for this specific doctor */}
              {selectedDocWaitlist.length > 0 && (
                <div className="rounded-xl bg-[#111720] border border-[#1E293B] overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#1E293B] flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
                    <Users className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>Waitlist for {selectedDoctor.name} ({selectedDocWaitlist.length})</span>
                  </div>
                  <div className="divide-y divide-[#1E293B] bg-[#0B0F14]">
                    {selectedDocWaitlist.map((w) => (
                      <div key={w.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-medium text-[#F1F5F9]">{w.patientName}</span>
                          <span className="text-[#64748B] ml-2">{w.phoneMasked}</span>
                        </div>
                        <span className="font-mono-tabular text-[11px] text-[#FBBF24]">
                          {w.status === 'notified' ? 'Notified · Awaiting YES' : 'Waiting'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Add Doctor Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setAddModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#2DD4BF]" />
                <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  Add Doctor to {newDept}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitAddDoctor(e)} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[#94A3B8]">Doctor Full Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Dr. Dhanya S."
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="w-full bg-[#090D12] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3 py-2 text-[#F1F5F9] outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[#94A3B8]">Department</label>
                  <select
                    value={newDept}
                    onChange={(e) => {
                      setNewDept(e.target.value);
                      setNewRole('opd_appointment');
                    }}
                    className="w-full bg-[#090D12] border border-[#1E293B] rounded-lg px-3 py-2 text-[#F1F5F9] outline-none"
                  >
                    {DEPARTMENT_ORDER.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[#94A3B8]">Fee (INR ₹)</label>
                  <input
                    type="number"
                    min={100}
                    max={5000}
                    value={newFee}
                    onChange={(e) => setNewFee(e.target.value)}
                    className="w-full bg-[#090D12] border border-[#1E293B] rounded-lg px-3 py-2 font-mono-tabular text-[#F1F5F9] outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[#94A3B8]">Slot Duration</label>
                  <select
                    value={newSlotMinutes}
                    onChange={(e) => setNewSlotMinutes(e.target.value)}
                    className="w-full bg-[#090D12] border border-[#1E293B] rounded-lg px-3 py-2 font-mono-tabular text-[#F1F5F9] outline-none"
                  >
                    <option value="20">20 mins</option>
                    <option value="30">30 mins</option>
                    <option value="40">40 mins (Standard)</option>
                    <option value="45">45 mins</option>
                  </select>
                </div>
              </div>

              {newRole === 'opd_appointment' && (
                <div className="grid grid-cols-3 gap-2.5 pt-1">
                  <div className="space-y-1">
                    <label className="block text-[11px] text-[#94A3B8]">Morning (HH:MM)</label>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={newMorningStart}
                        onChange={(e) => setNewMorningStart(e.target.value)}
                        className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                      />
                      <span className="text-[#64748B]">–</span>
                      <input
                        type="text"
                        value={newMorningEnd}
                        onChange={(e) => setNewMorningEnd(e.target.value)}
                        className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-[#FBBF24]">Lunch Break</label>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={newLunchStart}
                        onChange={(e) => setNewLunchStart(e.target.value)}
                        className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                      />
                      <span className="text-[#64748B]">–</span>
                      <input
                        type="text"
                        value={newLunchEnd}
                        onChange={(e) => setNewLunchEnd(e.target.value)}
                        className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-[#94A3B8]">Afternoon</label>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={newAfternoonStart}
                        onChange={(e) => setNewAfternoonStart(e.target.value)}
                        className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                      />
                      <span className="text-[#64748B]">–</span>
                      <input
                        type="text"
                        value={newAfternoonEnd}
                        onChange={(e) => setNewAfternoonEnd(e.target.value)}
                        className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                      />
                    </div>
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={newIsVisiting}
                  onChange={(e) => setNewIsVisiting(e.target.checked)}
                  className="accent-[#14B8A6]"
                />
                <span>Visiting / External On-Call Specialist</span>
              </label>

              {addError && (
                <div className="rounded-lg bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5]">
                  {addError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[#1E293B]">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-[#161E29] text-[#CBD5E1] font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingDoctor}
                  className="px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {addingDoctor ? 'Adding...' : 'Save Doctor & Generate Slots'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Existing Doctor Schedule & Leave Modal */}
      {editDoc && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setEditDoc(null)}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#38BDF8]" />
                <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  Edit Schedule &amp; Leave · {editDoc.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditDoc(null)}
                className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitEditDoctor(e)} className="space-y-3.5 text-xs">
              <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-[#FDE68A] flex items-center gap-1.5">
                  <CalendarOff className="w-3.5 h-3.5 text-[#FBBF24]" />
                  <span>Leave / Personal or Family Event Status</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'none', label: 'On Duty (Active)' },
                      { id: 'today', label: 'Leave Today' },
                      { id: 'tomorrow', label: 'Leave Tomorrow' },
                      { id: 'both', label: 'Both Days Off' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEditLeaveStatus(opt.id)}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        editLeaveStatus === opt.id
                          ? opt.id === 'none'
                            ? 'bg-[#0C261D] border-[#10B981]/50 text-[#6EE7B7]'
                            : 'bg-[#2A1215] border-[#EF4444]/50 text-[#FCA5A5]'
                          : 'bg-[#090D12] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {editLeaveStatus !== 'none' && (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex flex-wrap gap-1.5">
                      {['Family Event', 'Personal Leave', 'Medical Conference', 'Half-Day Off'].map(
                        (preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setEditLeaveReason(preset)}
                            className={`px-2 py-0.5 rounded text-[10px] border cursor-pointer ${
                              editLeaveReason === preset
                                ? 'bg-[#281E10] border-[#F59E0B]/50 text-[#FDE68A]'
                                : 'bg-[#090D12] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]'
                            }`}
                          >
                            {preset}
                          </button>
                        )
                      )}
                    </div>
                    <input
                      type="text"
                      value={editLeaveReason}
                      onChange={(e) => setEditLeaveReason(e.target.value)}
                      placeholder="Reason (optional, e.g. Family function)"
                      className="w-full bg-[#090D12] border border-[#1E293B] focus:border-[#F59E0B] rounded-lg px-3 py-1.5 text-[#F1F5F9] outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-[#94A3B8]">Consultation Fee (INR ₹)</label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={editFee}
                    onChange={(e) => setEditFee(e.target.value)}
                    className="w-full bg-[#090D12] border border-[#1E293B] rounded-lg px-3 py-2 font-mono-tabular text-[#F1F5F9] outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[#94A3B8]">Slot Duration</label>
                  <select
                    value={editSlotMinutes}
                    onChange={(e) => setEditSlotMinutes(e.target.value)}
                    className="w-full bg-[#090D12] border border-[#1E293B] rounded-lg px-3 py-2 font-mono-tabular text-[#F1F5F9] outline-none"
                  >
                    <option value="20">20 mins</option>
                    <option value="30">30 mins</option>
                    <option value="40">40 mins (Standard)</option>
                    <option value="45">45 mins</option>
                    <option value="60">60 mins</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 pt-1">
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#94A3B8]">Morning (HH:MM)</label>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={editMorningStart}
                      onChange={(e) => setEditMorningStart(e.target.value)}
                      className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                    />
                    <span className="text-[#64748B]">–</span>
                    <input
                      type="text"
                      value={editMorningEnd}
                      onChange={(e) => setEditMorningEnd(e.target.value)}
                      className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#FBBF24]">Lunch Break</label>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={editLunchStart}
                      onChange={(e) => setEditLunchStart(e.target.value)}
                      className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                    />
                    <span className="text-[#64748B]">–</span>
                    <input
                      type="text"
                      value={editLunchEnd}
                      onChange={(e) => setEditLunchEnd(e.target.value)}
                      className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] text-[#94A3B8]">Afternoon</label>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={editAfternoonStart}
                      onChange={(e) => setEditAfternoonStart(e.target.value)}
                      className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                    />
                    <span className="text-[#64748B]">–</span>
                    <input
                      type="text"
                      value={editAfternoonEnd}
                      onChange={(e) => setEditAfternoonEnd(e.target.value)}
                      className="w-full bg-[#090D12] border border-[#1E293B] rounded px-2 py-1.5 font-mono-tabular text-[11px] text-[#F1F5F9]"
                    />
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editIsVisiting}
                  onChange={(e) => setEditIsVisiting(e.target.checked)}
                  className="accent-[#14B8A6]"
                />
                <span>Visiting / External On-Call Specialist</span>
              </label>

              <p className="text-[11px] text-[#64748B]">
                Already-booked patient slots are preserved safely; only open slots regenerate when hours change.
              </p>

              {editError && (
                <div className="rounded-lg bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5]">
                  {editError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[#1E293B]">
                <button
                  type="button"
                  onClick={() => setEditDoc(null)}
                  className="px-3.5 py-2 rounded-lg bg-[#161E29] text-[#CBD5E1] font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-[#0EA5E9] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingEdit ? 'Saving...' : 'Save Schedule & Leave'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Force Remove Modal (if doctor has booked patients) */}
      {confirmRemoveDoc && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setConfirmRemoveDoc(null)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[#111720] border border-[#F59E0B]/45 p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="font-display text-sm font-semibold text-[#FDE68A]">
                  Remove Doctor with Active Booking?
                </h2>
                <p className="text-xs text-[#CBD5E1] leading-relaxed">
                  <strong>{confirmRemoveDoc.doctor.name}</strong> currently has{' '}
                  <strong>{confirmRemoveDoc.activeBookings}</strong> booked slot(s). Removing this doctor will cancel their remaining schedule in Doctor&apos;s Room.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveDoc(null)}
                className="px-3.5 py-2 rounded-lg bg-[#161E29] text-xs font-medium text-[#CBD5E1] cursor-pointer"
              >
                Keep Doctor
              </button>
              <button
                type="button"
                disabled={Boolean(removingId)}
                onClick={() => void handleConfirmForceRemove()}
                className="px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {removingId ? 'Removing...' : 'Remove Anyway'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assign Doctor to Red Room Modal (Recommends Free Doctors First) */}
      {redRoomModalOpen && (() => {
        const deptDocs = doctors.filter((d) => d.department === rrDept && d.active);
        const rrLockedIds = new Set(redRoomAssignments.map((r) => r.doctorId));
        const evaluated = deptDocs
          .filter((d) => !rrLockedIds.has(d.id))
          .map((d) => {
            const todayBooked = slots.filter(
              (s) =>
                (s.doctorId === d.id || s.doctorName === d.name) &&
                !s.available &&
                s.dayLabel !== 'Tomorrow'
            ).length;
            const onLeaveToday = d.leaveStatus === 'today' || d.leaveStatus === 'both';
            const isFreeRecommended = todayBooked === 0 && !onLeaveToday;
            return { doc: d, todayBooked, onLeaveToday, isFreeRecommended };
          })
          .sort((a, b) => {
            if (a.isFreeRecommended !== b.isFreeRecommended) return a.isFreeRecommended ? -1 : 1;
            if (a.onLeaveToday !== b.onLeaveToday) return a.onLeaveToday ? 1 : -1;
            return a.todayBooked - b.todayBooked;
          });

        const selectedEntry = evaluated.find((e) => e.doc.id === rrDoctorId) ?? evaluated[0];

        return (
          <div
            className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
            onClick={() => setRedRoomModalOpen(false)}
          >
            <div
              className="w-full max-w-lg rounded-xl bg-[#111720] border border-[#EF4444]/45 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-[#1E293B] bg-[#1C0D11] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#EF4444]" />
                  <h2 className="font-display text-sm font-semibold text-[#FEE2E2]">
                    Assign Doctor to Red Room
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setRedRoomModalOpen(false)}
                  className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs max-h-[80vh] overflow-y-auto">
                {/* 1-Tap AI Auto-Pick Bar */}
                <div className="rounded-xl bg-[#0D1A18] border border-[#14B8A6]/40 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#5EEAD4]">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Ask AI to Auto-Pick Best Doctor</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={rrSymptomInput}
                      onChange={(e) => setRrSymptomInput(e.target.value)}
                      placeholder="Optional symptom (e.g. chest pain, heavy bleeding, stroke)"
                      className="flex-1 bg-[#090D12] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3 py-1.5 text-xs text-[#F1F5F9] outline-none"
                    />
                    <button
                      type="button"
                      disabled={rrAiBusy}
                      onClick={async () => {
                        setRrAiBusy(true);
                        setRrError(null);
                        try {
                          const rec = await onRecommendRedRoom({
                            department: rrSymptomInput.trim() ? undefined : rrDept,
                            symptomText: rrSymptomInput.trim() || undefined,
                          });
                          if (rec.recommendedDoctor) {
                            setRrDept(rec.recommendedDoctor.department);
                            setRrDoctorId(rec.recommendedDoctor.id);
                            setRrAiPick({
                              doctorId: rec.recommendedDoctor.id,
                              doctorName: rec.recommendedDoctor.name,
                              department: rec.recommendedDoctor.department,
                              isFree: rec.isFree,
                              todayBookedCount: rec.todayBookedCount,
                              reason: rec.reason,
                            });
                            if (rrSymptomInput.trim() && !rrCaseNote.trim()) {
                              setRrCaseNote(rrSymptomInput.trim());
                            }
                          } else {
                            setRrError(rec.reason || 'No available doctors right now.');
                          }
                        } catch (err) {
                          setRrError(err instanceof Error ? err.message : 'AI Auto-Pick failed.');
                        } finally {
                          setRrAiBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-white font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{rrAiBusy ? 'Picking...' : 'AI Auto-Pick'}</span>
                    </button>
                  </div>
                  {rrAiPick && (
                    <div
                      className={`rounded-lg px-3 py-2 border text-[11px] flex items-start gap-2 ${
                        rrAiPick.isFree
                          ? 'bg-[#0C261D] border-[#10B981]/50 text-[#A7F3D0]'
                          : 'bg-[#281E10] border-[#F59E0B]/50 text-[#FDE68A]'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{rrAiPick.reason}</span>
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-[#CBD5E1]">Department</label>
                  <select
                    value={rrDept}
                    onChange={(e) => {
                      setRrDept(e.target.value);
                      setRrDoctorId('');
                      setRrAiPick(null);
                      setRrError(null);
                    }}
                    className="w-full bg-[#090D12] border border-[#1E293B] focus:border-[#EF4444] rounded-lg px-3 py-2 text-xs text-[#F1F5F9] outline-none"
                  >
                    {orderedDepartments.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>

                {(() => {
                  const freeList = evaluated.filter((e) => e.isFreeRecommended);
                  const otherList = evaluated.filter((e) => !e.isFreeRecommended);
                  return (
                    <div className="space-y-3">
                      {/* Highlighted Free Doctors Section */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-[#6EE7B7]">
                            Free Today · Highlighted ({freeList.length})
                          </label>
                          <span className="text-[10px] text-[#34D399]">Zero patient disruption</span>
                        </div>
                        {freeList.length === 0 ? (
                          <div className="rounded-lg bg-[#281E10]/70 border border-[#F59E0B]/35 px-3 py-2 text-[11px] text-[#FDE68A]">
                            No free doctor in {rrDept} right now. Use AI Auto-Pick above to find a free peer or select a booked doctor below.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {freeList.map(({ doc }) => {
                              const isPicked = selectedEntry?.doc.id === doc.id;
                              const isAiPick = rrAiPick?.doctorId === doc.id;
                              return (
                                <button
                                  key={doc.id}
                                  type="button"
                                  onClick={() => setRrDoctorId(doc.id)}
                                  className={`w-full text-left px-3 py-2 rounded-lg border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                    isPicked
                                      ? 'bg-[#0C261D] border-[#10B981] text-[#ECFDF5]'
                                      : 'bg-[#0B1C16] border-[#10B981]/35 hover:border-[#10B981]/70 text-[#D1FAE5]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate flex items-center gap-1.5">
                                      <span>{doc.name}</span>
                                      {isAiPick && (
                                        <span className="text-[10px] font-bold text-[#5EEAD4]">· AI Pick</span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-[#6EE7B7]/85">
                                      0 Today bookings · Ready for immediate Red Room lock
                                    </div>
                                  </div>
                                  <span className="shrink-0 text-[10px] font-bold text-[#052E16] bg-[#34D399] px-2 py-0.5 rounded whitespace-nowrap">
                                    FREE
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Booked / On-Leave Doctors Section */}
                      {otherList.length > 0 && (
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-medium text-[#94A3B8]">
                            Booked or On Leave Today ({otherList.length})
                          </label>
                          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                            {otherList.map(({ doc, todayBooked, onLeaveToday }) => {
                              const isPicked = selectedEntry?.doc.id === doc.id;
                              return (
                                <button
                                  key={doc.id}
                                  type="button"
                                  onClick={() => setRrDoctorId(doc.id)}
                                  className={`w-full text-left px-3 py-2 rounded-lg border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                    isPicked
                                      ? 'bg-[#2A1215] border-[#EF4444]/65 text-[#FEE2E2]'
                                      : 'bg-[#0D1219] border-[#1E293B] hover:border-[#334155] text-[#CBD5E1]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate">{doc.name}</div>
                                    <div className="text-[10px] text-[#94A3B8]">
                                      {onLeaveToday
                                        ? 'Marked On Leave Today'
                                        : `${todayBooked} Today booked patient(s) will be notified to wait nearby`}
                                    </div>
                                  </div>
                                  {onLeaveToday ? (
                                    <span className="shrink-0 text-[10px] font-medium text-[#94A3B8] bg-[#161E29] border border-[#334155] px-2 py-0.5 rounded whitespace-nowrap">
                                      On Leave
                                    </span>
                                  ) : (
                                    <span className="shrink-0 text-[10px] font-semibold text-[#FDE68A] bg-[#281E10] border border-[#F59E0B]/45 px-2 py-0.5 rounded whitespace-nowrap">
                                      {todayBooked} Booked
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-[#CBD5E1]">
                    Internal Case Note (optional, staff-only)
                  </label>
                  <input
                    type="text"
                    value={rrCaseNote}
                    onChange={(e) => setRrCaseNote(e.target.value)}
                    placeholder="e.g. Urgent trauma case · Bay 2"
                    className="w-full bg-[#090D12] border border-[#1E293B] focus:border-[#EF4444] rounded-lg px-3 py-2 text-xs text-[#F1F5F9] outline-none"
                  />
                </div>

                {rrError && (
                  <div className="rounded-lg bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5]">
                    {rrError}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-[#1E293B]">
                  <button
                    type="button"
                    onClick={() => setRedRoomModalOpen(false)}
                    className="px-3.5 py-2 rounded-lg bg-[#161E29] text-[#CBD5E1] font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!selectedEntry || rrBusy}
                    onClick={async () => {
                      if (!selectedEntry) return;
                      setRrBusy(true);
                      setRrError(null);
                      try {
                        const res = await onAssignRedRoom(
                          selectedEntry.doc.id,
                          rrCaseNote.trim() || undefined,
                          rrActiveDraftId || undefined
                        );
                        setRedRoomModalOpen(false);
                        setRrActiveDraftId(null);
                        setSelectedDoctorId(selectedEntry.doc.id);
                        setFeedbackBanner({
                          tone: 'warning',
                          text: `${selectedEntry.doc.name} locked in Red Room (Today OPD blocked). ${
                            res.notifiedCount > 0
                              ? `${res.notifiedCount} booked Today patient(s) calmly notified to wait nearby.`
                              : 'Free doctor selected — zero Today patients impacted.'
                          }`,
                        });
                      } catch (err) {
                        setRrError(err instanceof Error ? err.message : 'Failed to assign doctor to Red Room.');
                      } finally {
                        setRrBusy(false);
                      }
                    }}
                    className="px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#EF4444] text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {rrBusy
                      ? 'Locking...'
                      : selectedEntry && selectedEntry.todayBooked > 0
                      ? `Lock & Notify ${selectedEntry.todayBooked} Patient(s)`
                      : 'Lock in Red Room'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
