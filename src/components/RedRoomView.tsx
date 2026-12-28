import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  History,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  Users,
  X,
} from 'lucide-react';
import type {
  DoctorSlotItem,
  EmergencyHistoryEntry,
  HospitalDoctor,
  PatientRecord,
  RedRoomAssignment,
  RedRoomDraftAlert,
} from '../types/caredesk';

interface RedRoomViewProps {
  doctors: HospitalDoctor[];
  slots: DoctorSlotItem[];
  patients: PatientRecord[];
  redRoomAssignments: RedRoomAssignment[];
  redRoomDrafts: RedRoomDraftAlert[];
  emergencyHistory?: EmergencyHistoryEntry[];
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
  onOpenDoctorsRoom: () => void;
  onOpenStaffDesk: () => void;
}

export const RedRoomView: React.FC<RedRoomViewProps> = ({
  doctors,
  slots,
  patients,
  redRoomAssignments,
  redRoomDrafts,
  emergencyHistory = [],
  onAssignRedRoom,
  onRecommendRedRoom,
  onDismissRedRoomDraft,
  onCompleteRedRoom,
  onOpenDoctorsRoom,
  onOpenStaffDesk,
}) => {
  const [selectedDept, setSelectedDept] = useState<string>('General Medicine');
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const [caseNote, setCaseNote] = useState<string>('');
  const [symptomInput, setSymptomInput] = useState<string>('');
  const [aiBusy, setAiBusy] = useState(false);
  const [assignBusy, setAssignBusy] = useState(false);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [draftBusyId, setDraftBusyId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    tone: 'success' | 'warning' | 'danger';
    text: string;
  } | null>(null);
  const [aiPickResult, setAiPickResult] = useState<{
    doctorId: string;
    doctorName: string;
    department: string;
    isFree: boolean;
    todayBookedCount: number;
    reason: string;
  } | null>(null);

  const departments = Array.from(new Set(doctors.map((d) => d.department))).sort();
  const activeLockedIds = new Set(redRoomAssignments.map((r) => r.doctorId));

  // Compute doctor availability for selected department
  const deptDocs = doctors.filter((d) => d.department === selectedDept && d.active);
  const evaluatedDocs = deptDocs
    .filter((d) => !activeLockedIds.has(d.id))
    .map((doc) => {
      const todayBooked = slots.filter(
        (s) =>
          (s.doctorId === doc.id || s.doctorName === doc.name) &&
          !s.available &&
          s.dayLabel !== 'Tomorrow'
      ).length;
      const onLeaveToday = doc.leaveStatus === 'today' || doc.leaveStatus === 'both';
      const isFree = todayBooked === 0 && !onLeaveToday;
      return { doc, todayBooked, onLeaveToday, isFree };
    })
    .sort((a, b) => {
      if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
      if (a.onLeaveToday !== b.onLeaveToday) return a.onLeaveToday ? 1 : -1;
      return a.todayBooked - b.todayBooked;
    });

  const freeDocs = evaluatedDocs.filter((e) => e.isFree);
  const busyDocs = evaluatedDocs.filter((e) => !e.isFree);
  const pickedEntry = evaluatedDocs.find((e) => e.doc.id === selectedDoctorId) ?? evaluatedDocs[0];

  const handleAiAutoPick = async (customSymptom?: string) => {
    setAiBusy(true);
    setFeedbackBanner(null);
    try {
      const query = customSymptom ?? symptomInput;
      const rec = await onRecommendRedRoom({
        department: query.trim() ? undefined : selectedDept,
        symptomText: query.trim() || undefined,
      });
      if (rec.recommendedDoctor) {
        setSelectedDept(rec.recommendedDoctor.department);
        setSelectedDoctorId(rec.recommendedDoctor.id);
        setAiPickResult({
          doctorId: rec.recommendedDoctor.id,
          doctorName: rec.recommendedDoctor.name,
          department: rec.recommendedDoctor.department,
          isFree: rec.isFree,
          todayBookedCount: rec.todayBookedCount,
          reason: rec.reason,
        });
        if (query.trim() && !caseNote.trim()) {
          setCaseNote(query.trim());
        }
      } else {
        setFeedbackBanner({
          tone: 'warning',
          text: rec.reason || 'No available active doctors right now.',
        });
      }
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'AI auto-pick failed.',
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleAssignCurrent = async () => {
    if (!pickedEntry || assignBusy) return;
    setAssignBusy(true);
    setFeedbackBanner(null);
    try {
      const res = await onAssignRedRoom(pickedEntry.doc.id, caseNote.trim() || undefined);
      setCaseNote('');
      setAiPickResult(null);
      setFeedbackBanner({
        tone: 'warning',
        text: `${pickedEntry.doc.name} pulled into Red Room (Today OPD strictly locked). ${
          res.notifiedCount > 0
            ? `${res.notifiedCount} booked patient(s) calmly notified to wait nearby.`
            : 'Free doctor selected — zero waiting patient disruption.'
        }`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to pull doctor into Red Room.',
      });
    } finally {
      setAssignBusy(false);
    }
  };

  const handleCompleteAssignment = async (doctorId: string, doctorName: string) => {
    setCompletingId(doctorId);
    setFeedbackBanner(null);
    try {
      const res = await onCompleteRedRoom(doctorId);
      setFeedbackBanner({
        tone: 'success',
        text: `${doctorName} cleared from Red Room (ready in ~10–15m). ${
          res.nextPatientNotified
            ? `Next patient (${res.nextPatientNotified}) notified to proceed or reschedule.`
            : 'No next patient today.'
        }${
          res.downstreamNotifiedCount > 0
            ? ` Automatically shifted ETAs and sent options to ${res.downstreamNotifiedCount} downstream patient(s).`
            : ''
        }`,
      });
    } catch (err) {
      setFeedbackBanner({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to complete Red Room assignment.',
      });
    } finally {
      setCompletingId(null);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto bg-[#090D12] text-[#F1F5F9]">
      {/* Header */}
      <header className="px-6 py-5 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#2D1216] border border-[#EF4444]/60 flex items-center justify-center text-[#F87171] shrink-0 shadow-lg shadow-red-950/40">
            <ShieldAlert className="w-5 h-5 text-[#EF4444]" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-base font-bold text-[#FEE2E2]">
                Red Room · Emergency Duty &amp; Dynamic Queue-Shift
              </h1>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#3B1218] border border-[#EF4444]/50 text-[#FCA5A5]">
                Strict No-Duplicate Lock
              </span>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Pull active OPD doctors for sudden offline emergencies with zero scheduling conflicts. The AI blocks Today OPD bookings, alerts waiting patients to rest nearby, and automatically shifts downstream queues upon completion.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="font-mono-tabular px-3 py-1.5 rounded-lg bg-[#111720] border border-[#1E293B] text-[#CBD5E1] flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#64748B]" />
            <span>{doctors.length} Total Doctors</span>
          </span>
          <span
            className={`font-mono-tabular px-3 py-1.5 rounded-lg border flex items-center gap-1.5 font-semibold ${
              redRoomAssignments.length > 0
                ? 'bg-[#3B1218] border-[#EF4444]/60 text-[#FCA5A5] animate-pulse'
                : 'bg-[#111720] border-[#1E293B] text-[#94A3B8]'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>{redRoomAssignments.length} in Red Room</span>
          </span>
        </div>
      </header>

      {/* Feedback banner */}
      {feedbackBanner && (
        <div
          className={`px-6 py-3 border-b text-xs flex items-center justify-between gap-3 ${
            feedbackBanner.tone === 'success'
              ? 'bg-[#0C261D] border-[#10B981]/40 text-[#6EE7B7]'
              : feedbackBanner.tone === 'warning'
              ? 'bg-[#281E10] border-[#F59E0B]/40 text-[#FDE68A]'
              : 'bg-[#2A1215] border-[#EF4444]/40 text-[#FCA5A5]'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackBanner.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Body Grid */}
      <div className="flex-1 p-6 space-y-6 max-w-7xl mx-auto w-full">
        {/* Pending AI Draft Alerts Section */}
        {redRoomDrafts.length > 0 && (
          <section className="rounded-2xl bg-[#1C1307] border border-[#F59E0B]/50 p-5 space-y-3 shadow-lg shadow-amber-950/20">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FDE68A]">
                <Sparkles className="w-4 h-4 text-[#FBBF24]" />
                <span>AI Emergency Triage Drafts · 1-Tap Confirmation Required</span>
              </div>
              <span className="text-[11px] text-[#FCD34D]">
                Auto-generated from incoming red-flag phone/intake calls
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {redRoomDrafts.map((draft) => (
                <div
                  key={draft.id}
                  className="rounded-xl bg-[#110D05] border border-[#F59E0B]/40 p-4 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-[#FEF3C7]">
                        {draft.patientName}
                      </span>
                      <span className="text-[10px] text-[#94A3B8] font-mono-tabular">
                        {draft.createdAt}
                      </span>
                    </div>
                    <div className="text-xs text-[#FDA4AF] font-medium">
                      Symptom: {draft.symptomSummary}
                    </div>
                    <div className="rounded-lg bg-[#1B160C] border border-[#F59E0B]/25 p-2.5 text-xs text-[#CBD5E1] space-y-1">
                      <div className="flex items-center gap-1.5 font-semibold text-[#FDE68A]">
                        <span>Recommended: {draft.recommendedDoctorName}</span>
                        <span className="text-[10px] text-[#94A3B8]">
                          ({draft.recommendedDoctorDepartment})
                        </span>
                        {draft.recommendedIsFree ? (
                          <span className="text-[10px] font-bold text-[#052E16] bg-[#34D399] px-1.5 py-0.2 rounded">
                            FREE
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold text-[#FDE68A] bg-[#281E10] px-1.5 py-0.2 rounded">
                            {draft.recommendedTodayBookedCount} Booked
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                        {draft.reason}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#F59E0B]/20">
                    <button
                      type="button"
                      disabled={draftBusyId === draft.id}
                      onClick={async () => {
                        setDraftBusyId(draft.id);
                        try {
                          await onDismissRedRoomDraft(draft.id);
                        } finally {
                          setDraftBusyId(null);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#1E293B] cursor-pointer"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      disabled={draftBusyId === draft.id}
                      onClick={async () => {
                        setDraftBusyId(draft.id);
                        setFeedbackBanner(null);
                        try {
                          const res = await onAssignRedRoom(
                            draft.recommendedDoctorId,
                            draft.symptomSummary,
                            draft.id
                          );
                          setFeedbackBanner({
                            tone: 'warning',
                            text: `${draft.recommendedDoctorName} confirmed into Red Room! ${
                              res.notifiedCount > 0
                                ? `${res.notifiedCount} waiting patient(s) notified to rest nearby.`
                                : 'Free doctor selected — zero waiting patient disruption.'
                            }`,
                          });
                        } catch (err) {
                          setFeedbackBanner({
                            tone: 'danger',
                            text: err instanceof Error ? err.message : 'Could not confirm draft.',
                          });
                        } finally {
                          setDraftBusyId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#EF4444] text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {draftBusyId === draft.id
                          ? 'Locking...'
                          : `Confirm & Lock ${draft.recommendedDoctorName}`}
                      </span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Active Red Room Doctor Cards Section */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#EF4444]" />
              <h2 className="font-display text-sm font-bold text-[#F1F5F9]">
                Active Emergency Duty Lockouts ({redRoomAssignments.length})
              </h2>
            </div>
            <span className="text-xs text-[#94A3B8]">
              Locked doctors cannot be assigned new OPD appointments for Today
            </span>
          </div>

          {redRoomAssignments.length === 0 ? (
            <div className="rounded-2xl bg-[#111720] border border-[#1E293B] p-8 text-center text-xs text-[#64748B] space-y-1">
              <p className="font-medium text-[#CBD5E1]">No doctors currently in the Red Room.</p>
              <p>
                All {doctors.filter((d) => d.active).length} OPD doctors are currently on regular clinic duty. Use the 1-Tap AI Auto-Pick or doctor selection console below when an offline emergency arrives.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {redRoomAssignments.map((rr) => (
                <div
                  key={rr.id}
                  className="rounded-2xl bg-[#1D0F13] border border-[#EF4444]/60 p-5 space-y-4 shadow-xl shadow-red-950/40 relative overflow-hidden flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-display font-bold text-base text-[#FEE2E2]">
                            {rr.doctorName}
                          </span>
                          <span className="text-[10px] font-bold text-[#FCA5A5] bg-[#3B1218] border border-[#EF4444]/50 px-2 py-0.5 rounded">
                            {rr.department}
                          </span>
                        </div>
                        <div className="text-xs text-[#94A3B8] flex items-center gap-1.5 mt-1">
                          <Clock className="w-3.5 h-3.5 text-[#F87171]" />
                          <span>In Emergency Since {rr.startedAtLabel}</span>
                        </div>
                      </div>
                      <span className="shrink-0 w-3 h-3 rounded-full bg-[#EF4444] animate-ping" />
                    </div>

                    {rr.caseNote && (
                      <div className="rounded-lg bg-[#2A1215] border border-[#EF4444]/40 p-2 text-xs text-[#FCA5A5]">
                        <span className="font-semibold text-white">Case Note:</span> {rr.caseNote}
                      </div>
                    )}

                    <div className="text-xs text-[#CBD5E1] bg-[#140B0E] rounded-lg p-2.5 border border-[#EF4444]/25 space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#94A3B8]">Impact on Today Schedule:</span>
                        <span className="font-mono-tabular font-semibold text-[#FCA5A5]">
                          {rr.wasFreeDoctor
                            ? '0 Patients (Free Doctor)'
                            : `${rr.notifiedPatientsCount} Patient(s) Held`}
                        </span>
                      </div>
                      <p className="text-[10px] text-[#94A3B8] leading-relaxed">
                        Today OPD appointments are blocked across Gemini AI receptionist and directory.
                      </p>
                    </div>
                  </div>

                  {/* Completion Action Button */}
                  <div className="pt-2 border-t border-[#EF4444]/30">
                    <button
                      type="button"
                      disabled={completingId === rr.doctorId}
                      onClick={() => void handleCompleteAssignment(rr.doctorId, rr.doctorName)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#059669] hover:bg-[#10B981] text-white font-bold text-xs cursor-pointer shadow-lg shadow-emerald-950/40 disabled:opacity-50"
                    >
                      <Check className="w-4 h-4" />
                      <span>
                        {completingId === rr.doctorId
                          ? 'Clearing & Notifying...'
                          : '✓ Emergency Done (Wrap-up ~10–15m)'}
                      </span>
                    </button>
                    <p className="text-[10px] text-center text-[#94A3B8] mt-1.5">
                      Alerts next patient &amp; shifts downstream times automatically
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 1-Tap AI Auto-Pick & Pull-Out Console */}
        <section className="rounded-2xl bg-[#111720] border border-[#1E293B] p-6 space-y-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#2DD4BF]" />
                <h2 className="font-display text-sm font-bold text-[#F1F5F9]">
                  Emergency Doctor Pull-Out Console
                </h2>
              </div>
              <p className="text-xs text-[#94A3B8]">
                Select a department or type a symptom for 1-tap AI recommendation. Free doctors are prioritized to avoid patient disruption.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenDoctorsRoom}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F292E] border border-[#14B8A6]/40 text-xs font-semibold text-[#5EEAD4] cursor-pointer"
              >
                <Stethoscope className="w-3.5 h-3.5" />
                <span>Doctor&apos;s Room</span>
              </button>
              <button
                type="button"
                onClick={onOpenStaffDesk}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161E29] border border-[#1E293B] text-xs font-semibold text-[#CBD5E1] cursor-pointer"
              >
                <span>Staff Desk</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 1-Tap AI Symptom Bar */}
          <div className="rounded-xl bg-[#0B1516] border border-[#14B8A6]/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-[#5EEAD4] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>1-Tap AI Auto-Pick: Emergency Symptom or Case</span>
              </span>
              <div className="flex items-center gap-1.5">
                {['Severe Chest Pain', 'Acute Stroke', 'Compound Fracture', 'Deep Laceration'].map(
                  (sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => {
                        setSymptomInput(sym);
                        void handleAiAutoPick(sym);
                      }}
                      className="px-2 py-0.5 rounded bg-[#132B2E] text-[11px] text-[#A7F3D0] hover:bg-[#1A3D42] cursor-pointer"
                    >
                      {sym}
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={symptomInput}
                onChange={(e) => setSymptomInput(e.target.value)}
                placeholder="Type emergency symptom (e.g. cardiac arrest, respiratory distress, trauma)"
                className="flex-1 bg-[#090D12] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3.5 py-2 text-xs text-[#F1F5F9] outline-none"
              />
              <button
                type="button"
                disabled={aiBusy}
                onClick={() => void handleAiAutoPick()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-50 shadow-md shadow-teal-950/40"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{aiBusy ? 'Evaluating Roster...' : 'Ask AI to Auto-Pick'}</span>
              </button>
            </div>

            {aiPickResult && (
              <div
                className={`rounded-lg px-3.5 py-2.5 border text-xs flex items-start gap-2.5 ${
                  aiPickResult.isFree
                    ? 'bg-[#0C261D] border-[#10B981]/50 text-[#A7F3D0]'
                    : 'bg-[#281E10] border-[#F59E0B]/50 text-[#FDE68A]'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#10B981]" />
                <div className="space-y-0.5">
                  <div className="font-semibold text-white">
                    AI Picked: {aiPickResult.doctorName} ({aiPickResult.department})
                  </div>
                  <p className="text-[11px] leading-relaxed opacity-90">{aiPickResult.reason}</p>
                </div>
              </div>
            )}
          </div>

          {/* Department Selection + Doctor Lists */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Department picker */}
            <div className="lg:col-span-4 space-y-2">
              <label className="block text-xs font-semibold text-[#CBD5E1]">
                Specialty Department ({departments.length})
              </label>
              <div className="max-h-80 overflow-y-auto space-y-1 pr-1 bg-[#0B0F14] p-2 rounded-xl border border-[#1E293B]">
                {departments.map((dept) => {
                  const isSelected = dept === selectedDept;
                  const totalInDept = doctors.filter((d) => d.department === dept && d.active).length;
                  const freeInDept = doctors.filter(
                    (d) =>
                      d.department === dept &&
                      d.active &&
                      !activeLockedIds.has(d.id) &&
                      d.leaveStatus !== 'today' &&
                      d.leaveStatus !== 'both' &&
                      slots.filter(
                        (s) =>
                          (s.doctorId === d.id || s.doctorName === d.name) &&
                          !s.available &&
                          s.dayLabel !== 'Tomorrow'
                      ).length === 0
                  ).length;

                  return (
                    <button
                      key={dept}
                      type="button"
                      onClick={() => {
                        setSelectedDept(dept);
                        setSelectedDoctorId('');
                        setAiPickResult(null);
                      }}
                      className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[#0F292E] text-[#5EEAD4] font-semibold border border-[#14B8A6]/50'
                          : 'text-[#CBD5E1] hover:bg-[#141B24]'
                      }`}
                    >
                      <span className="truncate">{dept}</span>
                      <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
                        {freeInDept > 0 && (
                          <span className="font-bold text-[#34D399] bg-[#0C261D] border border-[#10B981]/30 px-1.5 py-0.2 rounded">
                            {freeInDept} Free
                          </span>
                        )}
                        <span className="text-[#64748B] font-mono-tabular">{totalInDept}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Doctors in department (Free vs Booked) */}
            <div className="lg:col-span-8 space-y-4">
              {/* Highlighted Free Doctors */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#6EE7B7] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Free Doctors in {selectedDept} · Recommended ({freeDocs.length})</span>
                  </span>
                  <span className="text-[11px] text-[#34D399]">Zero patient disruption</span>
                </div>

                {freeDocs.length === 0 ? (
                  <div className="rounded-xl bg-[#281E10]/70 border border-[#F59E0B]/35 p-3 text-xs text-[#FDE68A]">
                    No doctor in {selectedDept} is completely free right now. You can pull an on-duty booked doctor below (patients will be alerted to wait nearby) or ask AI to pick an open doctor from another specialty.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {freeDocs.map(({ doc }) => {
                      const isPicked = pickedEntry?.doc.id === doc.id;
                      const isAi = aiPickResult?.doctorId === doc.id;
                      return (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => setSelectedDoctorId(doc.id)}
                          className={`p-3 rounded-xl border text-left cursor-pointer transition-colors flex flex-col justify-between ${
                            isPicked
                              ? 'bg-[#0C261D] border-[#10B981] text-[#ECFDF5] shadow-lg shadow-emerald-950/40 ring-1 ring-[#10B981]'
                              : 'bg-[#0B1C16] border-[#10B981]/35 hover:border-[#10B981]/70 text-[#D1FAE5]'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="font-bold text-xs truncate flex items-center gap-1.5">
                              <span>{doc.name}</span>
                              {isAi && (
                                <span className="text-[10px] font-bold text-[#5EEAD4]">
                                  · AI Pick
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#6EE7B7]/85">
                              0 Today bookings · On Time
                            </div>
                          </div>
                          <div className="pt-2 mt-2 border-t border-[#10B981]/25 flex items-center justify-between text-[10px]">
                            <span className="font-mono-tabular">₹{doc.feeInr} OPD fee</span>
                            <span className="font-bold text-[#052E16] bg-[#34D399] px-2 py-0.5 rounded">
                              READY TO PULL
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Booked / On-Leave Doctors */}
              {busyDocs.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-[#1E293B]">
                  <span className="text-xs font-semibold text-[#94A3B8]">
                    Booked Today in {selectedDept} ({busyDocs.length})
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {busyDocs.map(({ doc, todayBooked, onLeaveToday }) => {
                      const isPicked = pickedEntry?.doc.id === doc.id;
                      return (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => setSelectedDoctorId(doc.id)}
                          className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                            isPicked
                              ? 'bg-[#2A1215] border-[#EF4444] text-[#FEE2E2] ring-1 ring-[#EF4444]'
                              : 'bg-[#0D1219] border-[#1E293B] hover:border-[#334155] text-[#CBD5E1]'
                          }`}
                        >
                          <div className="font-semibold text-xs truncate">{doc.name}</div>
                          <div className="text-[11px] text-[#94A3B8] mt-0.5">
                            {onLeaveToday
                              ? 'Marked On Leave Today'
                              : `${todayBooked} booked patient(s) will be notified to rest nearby`}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Pull-Out Form Inputs & Submit */}
              {pickedEntry && (
                <div className="rounded-xl bg-[#0D1219] border border-[#1E293B] p-4 space-y-3 pt-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-white flex items-center gap-1.5">
                        <span>Target: {pickedEntry.doc.name}</span>
                        <span className="text-[10px] text-[#94A3B8]">
                          ({pickedEntry.doc.department})
                        </span>
                        {pickedEntry.isFree ? (
                          <span className="text-[10px] font-bold text-[#6EE7B7] bg-[#0C261D] border border-[#10B981]/40 px-1.5 py-0.2 rounded">
                            Free Today
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-[#FDE68A] bg-[#281E10] border border-[#F59E0B]/40 px-1.5 py-0.2 rounded">
                            {pickedEntry.todayBooked} Patients Impacted
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#94A3B8]">
                        {pickedEntry.isFree
                          ? 'Zero booked patients will be delayed.'
                          : 'Waiting patients will automatically receive a polite hold alert with estimated timings.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={assignBusy}
                      onClick={() => void handleAssignCurrent()}
                      className="px-5 py-2.5 rounded-xl bg-[#DC2626] hover:bg-[#EF4444] text-white text-xs font-bold cursor-pointer disabled:opacity-50 shadow-lg shadow-red-950/40"
                    >
                      {assignBusy
                        ? 'Locking Doctor...'
                        : pickedEntry.todayBooked > 0
                        ? `Lock & Hold ${pickedEntry.todayBooked} Patient(s)`
                        : `Lock ${pickedEntry.doc.name} into Red Room`}
                    </button>
                  </div>

                  <input
                    type="text"
                    value={caseNote}
                    onChange={(e) => setCaseNote(e.target.value)}
                    placeholder="Staff case note (optional, e.g. Major vehicular trauma / Cath lab sync)"
                    className="w-full bg-[#090D12] border border-[#1E293B] focus:border-[#EF4444] rounded-lg px-3 py-1.5 text-xs text-[#F1F5F9] outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Emergency Clinical History & Dynamic Queue-Shift Log */}
        <section className="rounded-2xl bg-[#111720] border border-[#1E293B] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#38BDF8]" />
              <h2 className="font-display text-sm font-bold text-[#F1F5F9]">
                Emergency Intervention &amp; Dynamic Queue-Shift Log
              </h2>
            </div>
            <span className="text-xs text-[#94A3B8]">
              Automated server tracking of duration &amp; downstream adjustments
            </span>
          </div>

          {emergencyHistory.length === 0 ? (
            <div className="rounded-xl bg-[#0B0F14] border border-[#1E293B] p-6 text-center text-xs text-[#64748B]">
              No past emergency duty records logged yet today. Each completed Red Room assignment records exact duration and computed queue shift here.
            </div>
          ) : (
            <div className="divide-y divide-[#1E293B] rounded-xl border border-[#1E293B] overflow-hidden bg-[#0B0F14]">
              {emergencyHistory.map((item) => (
                <div
                  key={item.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-[#F1F5F9]">{item.doctorName}</span>
                      <span className="text-[10px] text-[#38BDF8] bg-[#0E2436] border border-[#38BDF8]/30 px-1.5 py-0.5 rounded">
                        {item.department}
                      </span>
                      {item.caseNote && (
                        <span className="text-[11px] text-[#94A3B8]">· {item.caseNote}</span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#94A3B8] flex items-center gap-2 flex-wrap">
                      <span>Emergency Duration: {item.durationMinutes} min</span>
                      <span>·</span>
                      <span className="font-mono-tabular font-semibold text-[#FDE68A]">
                        Queue Shift: +{item.computedShiftMinutes}m
                      </span>
                      {item.nextPatientNotified && (
                        <>
                          <span>·</span>
                          <span className="text-[#34D399]">
                            Next patient ({item.nextPatientNotified}) invited
                          </span>
                        </>
                      )}
                      {item.downstreamNotifiedCount > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-[#38BDF8]">
                            {item.downstreamNotifiedCount} downstream patient(s) shifted
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono-tabular text-[#64748B]">
                    {new Date(item.endedAtMs).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
