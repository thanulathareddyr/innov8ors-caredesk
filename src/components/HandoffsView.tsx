import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Phone,
  PhoneOff,
  PhoneIncoming,
  CheckCircle2,
  ShieldAlert,
  Mic,
  MicOff,
  Send,
  Headphones,
  ExternalLink,
  RefreshCw,
  Trash2,
  ArchiveRestore,
  RotateCcw,
  Sparkles,
  Check,
  X,
} from 'lucide-react';
import type {
  AuditEvent,
  DoctorSlotItem,
  HospitalDoctor,
  LiveCall,
  RedRoomAssignment,
  RedRoomDraftAlert,
  TriageHandoff,
} from '../types/caredesk';
import { useHumanWebRtcCall } from '../hooks/useHumanWebRtcCall';

interface HandoffsViewProps {
  handoffs: TriageHandoff[];
  calls: LiveCall[];
  auditLog: AuditEvent[];
  deletedAuditLog?: AuditEvent[];
  onAcceptHandoff: (handoffId: string) => Promise<void>;
  onCallbackHandoff: (handoffId: string) => Promise<void>;
  onTakeoverCall: (callId: string) => Promise<void>;
  onSendStaffMessage: (callId: string, sender: 'patient' | 'staff', text: string) => Promise<void>;
  onHumanCallAction: (callId: string, action: 'ring' | 'accept' | 'end') => Promise<void>;
  onEscalateToNurse?: (callId: string) => Promise<void>;
  onDeleteAudit?: (auditId: string) => Promise<void>;
  onRestoreAudit?: (auditId: string) => Promise<void>;
  doctors?: HospitalDoctor[];
  slots?: DoctorSlotItem[];
  redRoomAssignments?: RedRoomAssignment[];
  redRoomDrafts?: RedRoomDraftAlert[];
  onAssignRedRoom?: (
    doctorId: string,
    caseNote?: string,
    draftId?: string
  ) => Promise<{ assignment: RedRoomAssignment; notifiedCount: number }>;
  onRecommendRedRoom?: (payload: {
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
  onDismissRedRoomDraft?: (draftId: string) => Promise<void>;
  onOpenRedRoomTab?: () => void;
  staffToken?: string;
  focusCallId?: string | null;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
    .toString()
    .padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export const HandoffsView: React.FC<HandoffsViewProps> = ({
  handoffs,
  calls,
  auditLog,
  deletedAuditLog = [],
  onAcceptHandoff,
  onCallbackHandoff,
  onTakeoverCall,
  onSendStaffMessage,
  onHumanCallAction,
  onEscalateToNurse,
  onDeleteAudit,
  onRestoreAudit,
  doctors = [],
  slots = [],
  redRoomAssignments = [],
  redRoomDrafts = [],
  onAssignRedRoom,
  onRecommendRedRoom,
  onDismissRedRoomDraft,
  onOpenRedRoomTab,
  staffToken,
  focusCallId,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [staffDraft, setStaffDraft] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [showAuditBin, setShowAuditBin] = useState(false);
  const [binBusyId, setBinBusyId] = useState<string | null>(null);
  const [rrSwapOpen, setRrSwapOpen] = useState(false);
  const [rrInlineBusy, setRrInlineBusy] = useState(false);
  const [rrInlineFeedback, setRrInlineFeedback] = useState<{
    tone: 'success' | 'warning' | 'danger';
    text: string;
  } | null>(null);
  const [rrManualPick, setRrManualPick] = useState<{
    doctorId: string;
    doctorName: string;
    department: string;
    isFree: boolean;
    todayBookedCount: number;
    reason: string;
  } | null>(null);

  const prioritizedCalls = useMemo(() => {
    const ringing = calls.filter((c) => c.humanCallState === 'ringing');
    const emergency = calls.filter(
      (c) => c.humanCallState !== 'ringing' && c.safetyStatus === 'red_flag'
    );
    const connected = calls.filter(
      (c) => c.humanCallState === 'connected' && c.safetyStatus !== 'red_flag'
    );
    const humanDesk = calls.filter(
      (c) =>
        c.takenOverByHuman &&
        c.safetyStatus !== 'red_flag' &&
        c.humanCallState !== 'ringing' &&
        c.humanCallState !== 'connected'
    );
    const others = calls.filter(
      (c) =>
        !c.takenOverByHuman &&
        c.safetyStatus !== 'red_flag' &&
        (!c.humanCallState || c.humanCallState === 'idle')
    );
    return [...ringing, ...emergency, ...connected, ...humanDesk, ...others];
  }, [calls]);

  const [selectedDeskCallId, setSelectedDeskCallId] = useState<string | null>(focusCallId ?? null);
  React.useEffect(() => {
    if (focusCallId) {
      setSelectedDeskCallId(focusCallId);
    }
  }, [focusCallId]);
  const deskCall =
    prioritizedCalls.find((c) => c.id === selectedDeskCallId) ?? prioritizedCalls[0];

  React.useEffect(() => {
    setRrSwapOpen(false);
    setRrInlineFeedback(null);
    setRrManualPick(null);
  }, [deskCall?.id]);

  const webrtc = useHumanWebRtcCall(deskCall?.id, 'staff', staffToken);

  const activeHandoff = handoffs[0];
  const matchedCall =
    calls.find((c) => c.id === activeHandoff?.callId) ??
    calls.find((c) => c.safetyStatus === 'red_flag') ??
    calls[0];

  const handleAccept = async () => {
    if (!activeHandoff) return;
    setBusyId('accept');
    try {
      await onAcceptHandoff(activeHandoff.id);
    } finally {
      setBusyId(null);
    }
  };

  const handleCallback = async () => {
    if (!activeHandoff) return;
    setBusyId('callback');
    try {
      await onCallbackHandoff(activeHandoff.id);
    } finally {
      setBusyId(null);
    }
  };

  const handleAnswerHumanCall = async (callId: string) => {
    setSelectedDeskCallId(callId);
    const connected = await webrtc.answerCall();
    if (connected) {
      await onHumanCallAction(callId, 'accept');
    }
  };

  const handleAcceptInChatOnly = async (callId: string) => {
    setSelectedDeskCallId(callId);
    await onHumanCallAction(callId, 'accept');
  };

  const handleEndHumanCall = async (callId: string) => {
    webrtc.hangup();
    await onHumanCallAction(callId, 'end');
  };

  const handleStaffSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deskCall || !staffDraft.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      await onSendStaffMessage(deskCall.id, 'staff', staffDraft.trim());
      setStaffDraft('');
    } finally {
      setSendingReply(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <audio ref={webrtc.remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top Bar */}
      <header className="px-6 py-3.5 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Headphones className="w-4 h-4 text-[#2DD4BF]" />
          <h1 className="font-display text-base font-semibold text-[#F1F5F9] whitespace-nowrap">
            Staff &amp; Admin Desk
          </h1>
          <span className="text-[#475569]">·</span>
          <span className="text-xs font-medium text-[#5EEAD4] whitespace-nowrap">
            Live Human Calls, Two-Way Chat &amp; Triage Escalations
          </span>
        </div>
        <div className="text-[11px] text-[#94A3B8]">
          Open this tab on a teammate&apos;s laptop or phone to answer live calls (no personal phone number needed)
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* Live Human Receptionist Queue (WebRTC Voice + Live Text Chat) */}
        <section className="rounded-xl bg-[#111720] border border-[#1E293B] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E293B] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Live Human Receptionist Inbox
              </h2>
              <p className="text-[11px] text-[#94A3B8] flex flex-wrap items-center gap-2 mt-0.5">
                <span className="inline-flex items-center gap-1 text-[#FCA5A5] font-medium">
                  <span className="w-2 h-2 rounded-full bg-[#EF4444]" />
                  RED = Triage Nurse (Emergency)
                </span>
                <span className="text-[#475569]">·</span>
                <span className="inline-flex items-center gap-1 text-[#FCD34D] font-medium">
                  <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
                  ORANGE = Front Desk (Support / Distress)
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto">
              {prioritizedCalls.slice(0, 6).map((c) => {
                const isRinging = c.humanCallState === 'ringing';
                const isEmergency = c.safetyStatus === 'red_flag';
                const isOrangeDesk =
                  !isEmergency && (c.statusTag === 'Escalated' || c.takenOverByHuman);
                const isConnected = c.humanCallState === 'connected';
                const isSelected = deskCall?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedDeskCallId(c.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                      isRinging && isEmergency
                        ? 'bg-[#7F1D1D] border-[#EF4444] text-[#FEE2E2] animate-pulse'
                        : isRinging && !isEmergency
                        ? 'bg-[#78350F] border-[#F59E0B] text-[#FEF3C7] animate-pulse'
                        : isEmergency && !isSelected
                        ? 'bg-[#2A1215] border-[#EF4444]/60 text-[#FCA5A5]'
                        : isEmergency && isSelected
                        ? 'bg-[#3F161B] border-[#EF4444] text-[#FEE2E2]'
                        : isOrangeDesk && !isSelected
                        ? 'bg-[#2A1E0C] border-[#F59E0B]/55 text-[#FDE68A]'
                        : isOrangeDesk && isSelected
                        ? 'bg-[#3B280D] border-[#F59E0B] text-[#FEF3C7]'
                        : isConnected
                        ? 'bg-[#0C261D] border-[#10B981]/60 text-[#34D399]'
                        : isSelected
                        ? 'bg-[#0F292E] border-[#14B8A6]/50 text-[#5EEAD4]'
                        : 'bg-[#0D1219] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {isRinging ? (
                      <PhoneIncoming className="w-3.5 h-3.5" />
                    ) : isEmergency ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-[#F87171]" />
                    ) : null}
                    <span>{c.patientName.split(' ')[0]}</span>
                    {isEmergency ? (
                      <span className="text-[9px] font-bold uppercase tracking-wider text-[#FCA5A5]">
                        · Nurse
                      </span>
                    ) : isOrangeDesk ? (
                      <span className="text-[9px] font-bold uppercase tracking-wider text-[#FCD34D]">
                        · Desk
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {deskCall && (
            <div className="p-5 space-y-4">
              {/* Incoming Call / Live Call Control Bar */}
              <div
                className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
                  deskCall.humanCallState === 'ringing'
                    ? 'bg-[#064E3B]/50 border-[#10B981]'
                    : deskCall.humanCallState === 'connected' || webrtc.status === 'connected'
                    ? 'bg-[#0C261D] border-[#10B981]/60'
                    : 'bg-[#0D1219] border-[#1E293B]'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
                    <span>{deskCall.patientName}</span>
                    <span className="text-[#475569]">·</span>
                    <span className="font-mono-tabular text-[#94A3B8]">{deskCall.language}</span>
                    {webrtc.status === 'connecting' && (
                      <span className="text-[#FBBF24] font-semibold">· Connecting Live Audio...</span>
                    )}
                    {webrtc.status === 'connected' && webrtc.participantCount > 0 && (
                      <span className="text-[#34D399] font-semibold">
                        · Live Voice Connected{webrtc.transportMode === 'p2p' ? ' (Direct P2P)' : ''}
                      </span>
                    )}
                    {webrtc.status === 'connected' && webrtc.participantCount === 0 && (
                      <span className="text-[#5EEAD4] font-semibold">
                        · In Room{webrtc.transportMode === 'p2p' ? ' (P2P)' : ''} · Waiting for Caller...
                      </span>
                    )}
                    {webrtc.status !== 'connecting' &&
                      webrtc.status !== 'connected' &&
                      deskCall.humanCallState === 'ringing' && (
                        <span className="text-[#34D399] font-semibold">· Incoming Live Voice Call!</span>
                      )}
                    {webrtc.status !== 'connecting' &&
                      webrtc.status !== 'connected' &&
                      deskCall.humanCallState === 'connected' && (
                        <span className="text-[#5EEAD4] font-semibold">· Call Active · Click Join Live Voice</span>
                      )}
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    {deskCall.currentIntent} · {deskCall.phoneMasked}
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {onEscalateToNurse && deskCall.safetyStatus !== 'red_flag' && (
                    <button
                      type="button"
                      disabled={busyId === `esc:${deskCall.id}`}
                      onClick={async () => {
                        setBusyId(`esc:${deskCall.id}`);
                        try {
                          await onEscalateToNurse(deskCall.id);
                        } finally {
                          setBusyId(null);
                        }
                      }}
                      title="If this caller has a medical emergency, upgrade to RED and alert the Triage Nurse immediately"
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#3A1116] hover:bg-[#5C1A22] border border-[#EF4444]/55 text-[#FCA5A5] text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>
                        {busyId === `esc:${deskCall.id}`
                          ? 'Escalating...'
                          : 'Escalate to Nurse (RED)'}
                      </span>
                    </button>
                  )}
                  {deskCall.humanCallState === 'ringing' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleAnswerHumanCall(deskCall.id)}
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#052E16] text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <PhoneIncoming className="w-3.5 h-3.5" />
                        <span>Answer Live Voice</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAcceptInChatOnly(deskCall.id)}
                        title="Accept this call in the live text chat without requiring microphone access"
                        className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1E293B] hover:bg-[#334155] border border-[#475569] text-[#E2E8F0] text-xs font-medium cursor-pointer whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Accept in Chat</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleEndHumanCall(deskCall.id)}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#991B1B] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <PhoneOff className="w-3.5 h-3.5" />
                        <span>Decline</span>
                      </button>
                    </>
                  ) : webrtc.status === 'connected' || webrtc.status === 'connecting' ? (
                    <>
                      <button
                        type="button"
                        onClick={webrtc.toggleMute}
                        disabled={webrtc.status !== 'connected'}
                        title={webrtc.muted ? 'Mic is OFF (muted) — click to turn ON' : 'Mic is ON (live) — click to mute'}
                        className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                          webrtc.muted
                            ? 'bg-[#2A1215] border-[#EF4444]/60 text-[#FCA5A5]'
                            : 'bg-[#064E3B] border-[#10B981] text-[#34D399]'
                        }`}
                      >
                        {webrtc.muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                        <span>
                          {webrtc.status === 'connecting'
                            ? 'Connecting...'
                            : webrtc.muted
                            ? 'Mic Muted'
                            : 'Mic Live'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleEndHumanCall(deskCall.id)}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#991B1B] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <PhoneOff className="w-3.5 h-3.5" />
                        <span>End Call</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleAnswerHumanCall(deskCall.id)}
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Join Live Voice</span>
                      </button>
                      {deskCall.humanCallState === 'connected' && (
                        <button
                          type="button"
                          onClick={() => void handleEndHumanCall(deskCall.id)}
                          className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#991B1B] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          <PhoneOff className="w-3.5 h-3.5" />
                          <span>End Call</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {webrtc.errorMsg && (
                <div className="text-xs text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2.5 rounded-lg flex flex-wrap items-center justify-between gap-2.5">
                  <span className="leading-relaxed">{webrtc.errorMsg}</span>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {deskCall.humanCallState === 'ringing' && (
                      <button
                        type="button"
                        onClick={() => void handleAcceptInChatOnly(deskCall.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0D9488] hover:bg-[#14B8A6] text-white font-semibold cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>Accept in Chat Instead</span>
                      </button>
                    )}
                    {webrtc.micBlockedHint !== 'none' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleAnswerHumanCall(deskCall.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1F2937] hover:bg-[#374151] border border-[#4B5563] text-[#F1F5F9] font-medium cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Retry Mic</span>
                        </button>
                        {webrtc.isInIframe && (
                          <a
                            href={window.location.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0D9488] hover:bg-[#14B8A6] text-white font-semibold"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Open in New Tab</span>
                          </a>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Real-Time In-Call Red Room Pre-Activation (Accessible DURING or AFTER the call) */}
              {deskCall.safetyStatus === 'red_flag' && onAssignRedRoom && (() => {
                const callDraft = redRoomDrafts.find((d) => d.callId === deskCall.id);
                const callHandoff = handoffs.find((h) => h.callId === deskCall.id);
                const activePick = rrManualPick
                  ? {
                      ...rrManualPick,
                      draftId: callDraft?.id,
                      symptom:
                        callDraft?.symptomSummary ||
                        callHandoff?.primarySymptom ||
                        deskCall.currentIntent ||
                        'Emergency triage call',
                    }
                  : callDraft
                  ? {
                      doctorId: callDraft.recommendedDoctorId,
                      doctorName: callDraft.recommendedDoctorName,
                      department: callDraft.recommendedDoctorDepartment,
                      isFree: callDraft.recommendedIsFree,
                      todayBookedCount: callDraft.recommendedTodayBookedCount,
                      reason: callDraft.reason,
                      draftId: callDraft.id,
                      symptom: callDraft.symptomSummary,
                    }
                  : null;

                const rrLockedIds = new Set(redRoomAssignments.map((r) => r.doctorId));
                const activeDocMatch = redRoomAssignments.find(
                  (r) =>
                    callHandoff?.primarySymptom &&
                    r.caseNote &&
                    r.caseNote.toLowerCase().includes(callHandoff.primarySymptom.toLowerCase().slice(0, 18))
                );

                const deptHintText = `${callHandoff?.suggestedDepartment || ''} ${callHandoff?.primarySymptom || ''} ${deskCall.currentIntent || ''}`.toLowerCase();
                const deptFilter =
                  activePick?.department ||
                  (/(cardio|chest|heart|angina)/.test(deptHintText)
                    ? 'Cardiology'
                    : /(neuro|stroke|seizure|unconscious)/.test(deptHintText)
                    ? 'Neurology'
                    : /(pulmo|breath|asthma|oxygen)/.test(deptHintText)
                    ? 'Pulmonology'
                    : /(ortho|fracture|broken bone)/.test(deptHintText)
                    ? 'Orthopedics'
                    : /(pediat|child|baby|infant)/.test(deptHintText)
                    ? 'Pediatrics'
                    : /(pregnan|obstet|gyn|labor)/.test(deptHintText)
                    ? 'Obstetrics & Gynaecology'
                    : /(gastro|vomit blood|abdom)/.test(deptHintText)
                    ? 'Gastroenterology'
                    : /(bleed|trauma|accident|surgery|wound)/.test(deptHintText)
                    ? 'General Surgery'
                    : 'General Medicine');

                const swapCandidates = doctors
                  .filter(
                    (d) =>
                      d.active &&
                      !rrLockedIds.has(d.id) &&
                      d.leaveStatus !== 'today' &&
                      d.leaveStatus !== 'both'
                  )
                  .map((d) => {
                    const todayBooked = slots.filter(
                      (s) =>
                        (s.doctorId === d.id || s.doctorName === d.name) &&
                        !s.available &&
                        s.dayLabel !== 'Tomorrow'
                    ).length;
                    const sameDept = d.department.toLowerCase() === deptFilter.toLowerCase();
                    return { doc: d, todayBooked, isFree: todayBooked === 0, sameDept };
                  })
                  .sort((a, b) => {
                    if (a.sameDept !== b.sameDept) return a.sameDept ? -1 : 1;
                    if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
                    return a.todayBooked - b.todayBooked;
                  })
                  .slice(0, 10);

                return (
                  <div className="rounded-xl bg-[#1D1114] border border-[#EF4444]/45 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#FCA5A5]">
                        <ShieldAlert className="w-3.5 h-3.5 text-[#EF4444]" />
                        <span>Red Room Pre-Activation · Live During Call</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {activeDocMatch && (
                          <span className="text-[10px] font-bold text-[#6EE7B7] bg-[#0C261D] border border-[#10B981]/45 px-2 py-0.5 rounded">
                            Locked: {activeDocMatch.doctorName}
                          </span>
                        )}
                        {onOpenRedRoomTab && (
                          <button
                            type="button"
                            onClick={onOpenRedRoomTab}
                            className="text-[11px] font-medium text-[#7DD3FC] hover:text-[#BAE6FD] cursor-pointer"
                          >
                            Open Full Red Room →
                          </button>
                        )}
                      </div>
                    </div>

                    {rrInlineFeedback && (
                      <div
                        className={`rounded-lg px-3 py-2 text-[11px] border flex items-center justify-between gap-2 ${
                          rrInlineFeedback.tone === 'success'
                            ? 'bg-[#0C261D] border-[#10B981]/45 text-[#6EE7B7]'
                            : rrInlineFeedback.tone === 'warning'
                            ? 'bg-[#281E10] border-[#F59E0B]/45 text-[#FDE68A]'
                            : 'bg-[#2A1215] border-[#EF4444]/45 text-[#FCA5A5]'
                        }`}
                      >
                        <span>{rrInlineFeedback.text}</span>
                        <button
                          type="button"
                          onClick={() => setRrInlineFeedback(null)}
                          className="opacity-70 hover:opacity-100 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {activePick ? (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#140B0D] border border-[#EF4444]/30 rounded-lg px-3 py-2.5">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap text-xs">
                              <Sparkles className="w-3.5 h-3.5 text-[#FBBF24] shrink-0" />
                              <span className="font-semibold text-[#FEE2E2]">
                                AI Pick: {activePick.doctorName}
                              </span>
                              <span className="text-[11px] text-[#FDA4AF]">
                                ({activePick.department})
                              </span>
                              {activePick.isFree ? (
                                <span className="text-[10px] font-bold text-[#052E16] bg-[#34D399] px-1.5 py-0.5 rounded">
                                  FREE
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold text-[#FDE68A] bg-[#281E10] border border-[#F59E0B]/40 px-1.5 py-0.5 rounded">
                                  {activePick.todayBookedCount} Booked
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[#CBD5E1]">{activePick.reason}</p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            <button
                              type="button"
                              disabled={rrInlineBusy}
                              onClick={async () => {
                                setRrInlineBusy(true);
                                setRrInlineFeedback(null);
                                try {
                                  const res = await onAssignRedRoom(
                                    activePick.doctorId,
                                    activePick.symptom,
                                    activePick.draftId
                                  );
                                  setRrSwapOpen(false);
                                  setRrManualPick(null);
                                  setRrInlineFeedback({
                                    tone: 'success',
                                    text: `${activePick.doctorName} locked in Red Room & Today OPD blocked. ${
                                      res.notifiedCount > 0
                                        ? `${res.notifiedCount} booked patient(s) notified to rest nearby.`
                                        : 'Free doctor selected — zero waiting patients impacted.'
                                    }`,
                                  });
                                } catch (err) {
                                  setRrInlineFeedback({
                                    tone: 'danger',
                                    text: err instanceof Error ? err.message : 'Could not lock doctor.',
                                  });
                                } finally {
                                  setRrInlineBusy(false);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#DC2626] hover:bg-[#EF4444] text-white text-xs font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{rrInlineBusy ? 'Locking...' : `Confirm ${activePick.doctorName}`}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setRrSwapOpen((v) => !v)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#1F2937] hover:bg-[#334155] text-[#E2E8F0] text-xs font-medium cursor-pointer"
                            >
                              {rrSwapOpen ? 'Close Swap' : 'Swap'}
                            </button>
                            {callDraft && onDismissRedRoomDraft && (
                              <button
                                type="button"
                                disabled={rrInlineBusy}
                                onClick={async () => {
                                  setRrInlineBusy(true);
                                  setRrInlineFeedback(null);
                                  try {
                                    await onDismissRedRoomDraft(callDraft.id);
                                    setRrManualPick(null);
                                    setRrSwapOpen(false);
                                  } catch (err) {
                                    setRrInlineFeedback({
                                      tone: 'danger',
                                      text: err instanceof Error ? err.message : 'Could not dismiss draft alert.',
                                    });
                                  } finally {
                                    setRrInlineBusy(false);
                                  }
                                }}
                                title="Dismiss AI draft"
                                className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#1E293B] cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {rrSwapOpen && (
                          <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-2.5 space-y-1.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                              Pick Another Available Doctor (Free Doctors First)
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                              {swapCandidates.map(({ doc, todayBooked, isFree, sameDept }) => (
                                <button
                                  key={doc.id}
                                  type="button"
                                  onClick={() => {
                                    setRrManualPick({
                                      doctorId: doc.id,
                                      doctorName: doc.name,
                                      department: doc.department,
                                      isFree,
                                      todayBookedCount: todayBooked,
                                      reason: isFree
                                        ? `${doc.name} (${doc.department}) is free today with 0 bookings.`
                                        : `${doc.name} (${doc.department}) has ${todayBooked} booked patient(s) today who will be notified to wait nearby.`,
                                    });
                                    setRrSwapOpen(false);
                                  }}
                                  className={`px-2.5 py-1.5 rounded-md border text-left flex items-center justify-between gap-2 text-[11px] cursor-pointer ${
                                    isFree
                                      ? 'bg-[#0B1C16] border-[#10B981]/35 hover:border-[#10B981] text-[#D1FAE5]'
                                      : 'bg-[#111720] border-[#1E293B] hover:border-[#475569] text-[#CBD5E1]'
                                  }`}
                                >
                                  <span className="truncate font-medium">
                                    {doc.name}
                                    {!sameDept ? ` · ${doc.department}` : ''}
                                  </span>
                                  {isFree ? (
                                    <span className="text-[9px] font-bold text-[#052E16] bg-[#34D399] px-1.5 py-0.5 rounded shrink-0">
                                      FREE
                                    </span>
                                  ) : (
                                    <span className="text-[9px] font-semibold text-[#FDE68A] bg-[#281E10] px-1.5 py-0.5 rounded shrink-0">
                                      {todayBooked} booked
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[#CBD5E1] text-[11px]">
                          You can pre-assign a doctor right now while speaking with {deskCall.patientName.split(' ')[0]} — or after the call ends.
                        </span>
                        {onRecommendRedRoom && (
                          <button
                            type="button"
                            disabled={rrInlineBusy}
                            onClick={async () => {
                              setRrInlineBusy(true);
                              setRrInlineFeedback(null);
                              try {
                                const rec = await onRecommendRedRoom({
                                  symptomText:
                                    callHandoff?.primarySymptom ||
                                    deskCall.currentIntent ||
                                    deskCall.transcript
                                      .filter((m) => m.speaker === 'patient')
                                      .map((m) => m.textEnglish || m.textOriginal)
                                      .join(' '),
                                });
                                if (rec.recommendedDoctor) {
                                  setRrManualPick({
                                    doctorId: rec.recommendedDoctor.id,
                                    doctorName: rec.recommendedDoctor.name,
                                    department: rec.recommendedDoctor.department,
                                    isFree: rec.isFree,
                                    todayBookedCount: rec.todayBookedCount,
                                    reason: rec.reason,
                                  });
                                } else {
                                  setRrInlineFeedback({
                                    tone: 'warning',
                                    text: rec.reason || 'No available doctors right now.',
                                  });
                                }
                              } catch (err) {
                                setRrInlineFeedback({
                                  tone: 'danger',
                                  text: err instanceof Error ? err.message : 'Could not run AI auto-pick.',
                                });
                              } finally {
                                setRrInlineBusy(false);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>{rrInlineBusy ? 'Finding Doctor...' : 'AI Auto-Pick Doctor Now'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Live Two-Way Conversation Thread */}
              <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-4 max-h-56 overflow-y-auto space-y-2.5">
                {deskCall.transcript.slice(-8).map((msg) => {
                  const isStaff = msg.speaker === 'staff';
                  const isAi = msg.speaker === 'ai';
                  const isSystem = msg.speaker === 'system';
                  if (isSystem) {
                    return (
                      <div key={msg.id} className="text-center text-[11px] text-[#94A3B8]">
                        {msg.speakerName} · {msg.timestamp} — {msg.textOriginal}
                      </div>
                    );
                  }
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isStaff || isAi ? 'items-end' : 'items-start'}`}
                    >
                      <span
                        className={`text-[10px] mb-0.5 ${
                          isStaff ? 'text-[#FDE68A]' : isAi ? 'text-[#5EEAD4]' : 'text-[#94A3B8]'
                        }`}
                      >
                        {msg.speakerName} · {msg.timestamp}
                      </span>
                      <div
                        className={`max-w-[85%] rounded-lg px-3 py-2 text-xs border ${
                          isStaff
                            ? 'bg-[#281E10] border-[#F59E0B]/45 text-[#FEF3C7]'
                            : isAi
                            ? 'bg-[#0E292D] border-[#14B8A6]/35 text-[#E6FFFA]'
                            : 'bg-[#171F2A] border-[#263244] text-[#E2E8F0]'
                        }`}
                      >
                        {msg.textOriginal}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Staff Live Text Reply Box */}
              <form onSubmit={(e) => void handleStaffSend(e)} className="flex items-center gap-2">
                <input
                  type="text"
                  value={staffDraft}
                  onChange={(e) => setStaffDraft(e.target.value)}
                  placeholder={`Reply to ${deskCall.patientName} as Human Hospital Receptionist...`}
                  className="flex-1 bg-[#0D1219] border border-[#1E293B] focus:border-[#F59E0B] rounded-lg px-3.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] outline-none"
                />
                <button
                  type="submit"
                  disabled={sendingReply || !staffDraft.trim()}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#D97706] hover:bg-[#B45309] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendingReply ? 'Sending...' : 'Send as Staff'}</span>
                </button>
              </form>
            </div>
          )}
        </section>

        {/* Red-Flag Emergency Triage Escalation */}
        {activeHandoff && matchedCall ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <section className="lg:col-span-6 rounded-xl bg-[#111720] border border-[#1E293B] flex flex-col">
              <div className="px-5 py-3.5 border-b border-[#1E293B] flex items-center justify-between gap-3">
                <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  Triage Escalation Transcript — {matchedCall.patientName}
                </h2>
                <span className="font-mono-tabular text-[11px] text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-2.5 py-0.5 rounded-md">
                  Rule hit {activeHandoff.guardrailMs} ms · {formatDuration(matchedCall.durationSec)}
                </span>
              </div>

              <div className="p-5 space-y-4 max-h-72 overflow-y-auto">
                {matchedCall.transcript.map((msg) => {
                  const isAi = msg.speaker === 'ai';
                  const isSystem = msg.speaker === 'system';
                  if (isSystem) {
                    return (
                      <div
                        key={msg.id}
                        className="text-xs text-[#34D399] bg-[#0C2019] border border-[#10B981]/35 rounded-lg px-3.5 py-2.5"
                      >
                        <span className="font-semibold">{msg.speakerName}</span> ·{' '}
                        <span className="font-mono-tabular">{msg.timestamp}</span> — {msg.textOriginal}
                      </div>
                    );
                  }
                  return (
                    <div key={msg.id} className="space-y-1">
                      <div
                        className={`text-[11px] flex flex-wrap items-center gap-1.5 ${
                          msg.isRedFlagCue
                            ? 'text-[#FCA5A5]'
                            : isAi
                            ? 'text-[#5EEAD4]'
                            : 'text-[#94A3B8]'
                        }`}
                      >
                        <span className="font-medium">{msg.speakerName}</span>
                        <span>·</span>
                        <span className="font-mono-tabular">{msg.timestamp}</span>
                        {msg.isRedFlagCue && <span>· Red-Flag Cue</span>}
                      </div>
                      <div
                        className={`rounded-xl px-4 py-3 text-sm leading-relaxed border ${
                          msg.isRedFlagCue
                            ? 'bg-[#331317] border-[#EF4444]/55 text-[#FEE2E2]'
                            : isAi
                            ? 'bg-[#0E292D] border-[#14B8A6]/35 text-[#E6FFFA]'
                            : 'bg-[#171F2A] border-[#263244] text-[#E2E8F0]'
                        }`}
                      >
                        {msg.textOriginal}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="lg:col-span-6 rounded-xl bg-[#191115] border border-[#EF4444]/45 p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#2A1215] border border-[#EF4444]/45 flex items-center justify-center text-[#EF4444] shrink-0">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                      Warm Handoff to Triage Nurse
                    </h2>
                    <p className="text-xs text-[#94A3B8] mt-0.5 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-[#EF4444]" />
                      <span>{activeHandoff.ruleHitLabel}</span>
                    </p>
                  </div>
                </div>
                <span className="font-mono-tabular text-[11px] font-semibold tracking-wider text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-2 py-0.5 rounded uppercase shrink-0">
                  {activeHandoff.status === 'accepted' ? 'ACCEPTED' : 'CRITICAL'}
                </span>
              </div>

              <div className="rounded-lg bg-[#10131A] border border-[#262936] p-4 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-[#64748B]">Patient Name</div>
                  <div className="font-semibold text-[#F1F5F9] mt-0.5">{activeHandoff.patientName}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Age / Language</div>
                  <div className="font-semibold text-[#F1F5F9] mt-0.5">
                    {activeHandoff.age} yrs · {activeHandoff.language}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-[#64748B]">Primary Symptom</div>
                  <div className="font-medium text-[#F1F5F9] mt-0.5">{activeHandoff.primarySymptom}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Urgency</div>
                  <div className="font-semibold text-[#F87171] mt-0.5">{activeHandoff.urgencyLevel}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Department</div>
                  <div className="font-semibold text-[#38BDF8] mt-0.5">{activeHandoff.suggestedDepartment}</div>
                </div>
              </div>

              {activeHandoff.status === 'accepted' ? (
                <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-[#0C2019] border border-[#10B981]/40 text-xs text-[#34D399]">
                  <span className="font-semibold">Accepted by {activeHandoff.acceptedBy}</span>
                  <span className="font-mono-tabular">{activeHandoff.acceptedAt}</span>
                </div>
              ) : (
                <div className="flex items-center justify-end gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={() => void onTakeoverCall(matchedCall.id)}
                    className="px-3.5 py-2 rounded-lg bg-[#161E29] hover:bg-[#1E293B] border border-[#334155] text-xs font-semibold text-[#E2E8F0] cursor-pointer whitespace-nowrap"
                  >
                    {matchedCall.takenOverByHuman ? 'Human Desk Active' : 'Pause AI'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void handleCallback()}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#161E29] hover:bg-[#1E293B] border border-[#334155] text-xs font-semibold text-[#E2E8F0] cursor-pointer whitespace-nowrap"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>
                      {activeHandoff.status === 'callback_initiated'
                        ? 'Callback Bridged'
                        : busyId === 'callback'
                        ? 'Bridging...'
                        : 'Call back patient'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void handleAccept()}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{busyId === 'accept' ? 'Accepting...' : 'Accept handoff'}</span>
                  </button>
                </div>
              )}
            </section>
          </div>
        ) : (
          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-6 text-center space-y-2">
            <CheckCircle2 className="w-7 h-7 text-[#34D399] mx-auto" />
            <div className="font-display text-sm font-semibold text-[#F1F5F9]">
              All Emergency Triage Handoffs Cleared
            </div>
            <p className="text-xs text-[#94A3B8]">
              No pending ESI Level 1 escalations.
            </p>
          </div>
        )}

        {/* Masked Audit Trail & Restored Bin */}
        <section className="rounded-xl bg-[#111720] border border-[#1E293B] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E293B] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                {showAuditBin ? 'Restored Bin · Activity Messages' : 'System Audit Trail (Masked PII)'}
              </h2>
              <p className="text-[11px] text-[#64748B]">
                {showAuditBin
                  ? 'Deleted messages stay safely here for recovery — items inside Restored Bin cannot be deleted.'
                  : 'Every registration, APL ID, guardrail hit, ML route, WhatsApp dispatch, and human pickup'}
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="font-mono-tabular text-[11px] text-[#94A3B8]">
                {showAuditBin ? `${deletedAuditLog.length} deleted` : `${auditLog.length} events`}
              </span>
              <button
                type="button"
                onClick={() => setShowAuditBin((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  showAuditBin
                    ? 'bg-[#0F292E] border-[#14B8A6]/45 text-[#5EEAD4]'
                    : 'bg-[#0D1219] hover:bg-[#141B24] border-[#334155] text-[#CBD5E1]'
                }`}
              >
                <ArchiveRestore className="w-3.5 h-3.5" />
                <span>
                  {showAuditBin ? 'Back to Audit Trail' : `Restored Bin (${deletedAuditLog.length})`}
                </span>
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-[#1E293B]">
            {showAuditBin ? (
              deletedAuditLog.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs text-[#64748B]">
                  Restored Bin is empty. Any deleted registration or activity message appears here safely for restore.
                </div>
              ) : (
                deletedAuditLog.map((entry) => (
                  <div
                    key={entry.id}
                    className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs bg-[#0E131B]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <span className="font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded uppercase shrink-0 bg-[#161E29] text-[#94A3B8]">
                        {entry.actorLabel}
                      </span>
                      <span className="text-[#CBD5E1] truncate">{entry.detail}</span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="font-mono-tabular text-[11px] text-[#64748B]">
                        {entry.target} · {entry.timestamp}
                      </span>
                      {onRestoreAudit && (
                        <button
                          type="button"
                          disabled={binBusyId === entry.id}
                          onClick={async () => {
                            setBinBusyId(entry.id);
                            try {
                              await onRestoreAudit(entry.id);
                            } finally {
                              setBinBusyId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0F292E] hover:bg-[#13383F] border border-[#14B8A6]/45 text-[11px] font-semibold text-[#5EEAD4] cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{binBusyId === entry.id ? 'Restoring...' : 'Restore'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )
            ) : (
              auditLog.slice(0, 60).map((entry) => (
                <div
                  key={entry.id}
                  className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span
                      className={`font-mono-tabular text-[10px] font-semibold px-2 py-0.5 rounded uppercase shrink-0 ${
                        entry.actorType === 'deterministic'
                          ? 'bg-[#2A1215] text-[#FCA5A5]'
                          : entry.actorType === 'ai_model'
                          ? 'bg-[#0D1A28] text-[#7DD3FC]'
                          : entry.actorType === 'whatsapp_api'
                          ? 'bg-[#0C261D] text-[#34D399]'
                          : entry.actorType === 'human_staff'
                          ? 'bg-[#281E10] text-[#FDE68A]'
                          : 'bg-[#161E29] text-[#CBD5E1]'
                      }`}
                    >
                      {entry.actorLabel}
                    </span>
                    <span className="text-[#E2E8F0] truncate">{entry.detail}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono-tabular text-[11px] text-[#64748B] shrink-0">
                    <span>{entry.target}</span>
                    {entry.latencyMs !== undefined && <span>· {entry.latencyMs} ms</span>}
                    <span>· {entry.timestamp}</span>
                    {onDeleteAudit && (
                      <button
                        type="button"
                        disabled={binBusyId === entry.id}
                        title="Move to Restored Bin"
                        aria-label="Delete message to Restored Bin"
                        onClick={async () => {
                          setBinBusyId(entry.id);
                          try {
                            await onDeleteAudit(entry.id);
                          } finally {
                            setBinBusyId(null);
                          }
                        }}
                        className="p-1 rounded bg-[#0D1219] hover:bg-[#2A1215] border border-[#1E293B] hover:border-[#EF4444]/40 text-[#64748B] hover:text-[#FCA5A5] cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
