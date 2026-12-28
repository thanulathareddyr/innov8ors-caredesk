import React, { useState } from 'react';
import {
  PhoneCall,
  MessageSquare,
  Bell,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Users,
  ShieldCheck,
  Clock,
  FileText,
  CalendarClock,
} from 'lucide-react';
import type { JourneyStep, LiveCall, PatientRecord, WaitlistEntry } from '../types/caredesk';
import { WhatsAppDeskCard } from './WhatsAppDeskCard';
import { VisitSummaryModal } from './VisitSummaryModal';

interface PatientsViewProps {
  patient: PatientRecord;
  allPatients: PatientRecord[];
  calls?: LiveCall[];
  hospitalName?: string;
  branchName?: string;
  waitlist?: WaitlistEntry[];
  onWhatsappAction: (
    patientId: string,
    action: 'confirm' | 'reschedule' | 'running_late'
  ) => Promise<void>;
  onDedupDecision: (
    sourcePatientId: string,
    targetPatientId: string,
    decision: 'merge' | 'keep_separate'
  ) => Promise<void>;
  onSelectPatient?: (patientId: string) => void;
  onOpenDoctorsRoom?: () => void;
}

function StepIcon({ type, tone }: { type: JourneyStep['iconType']; tone: JourneyStep['tone'] }) {
  const toneStyles: Record<JourneyStep['tone'], string> = {
    teal: 'bg-[#0F292E] border-[#14B8A6]/45 text-[#2DD4BF]',
    emerald: 'bg-[#0C261D] border-[#10B981]/45 text-[#34D399]',
    amber: 'bg-[#291E0E] border-[#F59E0B]/45 text-[#FBBF24]',
    sky: 'bg-[#0E2436] border-[#38BDF8]/45 text-[#38BDF8]',
  };

  const icon =
    type === 'voice' ? (
      <PhoneCall className="w-4 h-4" />
    ) : type === 'whatsapp' ? (
      <MessageSquare className="w-4 h-4" />
    ) : type === 'reminder' ? (
      <Bell className="w-4 h-4" />
    ) : type === 'recovery' ? (
      <RefreshCw className="w-4 h-4" />
    ) : (
      <CheckCircle2 className="w-4 h-4" />
    );

  return (
    <div
      className={`w-9 h-9 rounded-full border flex items-center justify-center shrink-0 ${toneStyles[tone]}`}
    >
      {icon}
    </div>
  );
}

export const PatientsView: React.FC<PatientsViewProps> = ({
  patient,
  allPatients,
  calls = [],
  hospitalName = 'Apollo CareDesk',
  branchName,
  waitlist = [],
  onWhatsappAction,
  onDedupDecision,
  onSelectPatient,
  onOpenDoctorsRoom,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [dedupError, setDedupError] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);

  const duplicateCandidates = (patient.possibleDuplicateOf ?? [])
    .map((id) => allPatients.find((p) => p.id === id))
    .filter((p): p is PatientRecord => Boolean(p));

  const handleDecision = async (targetId: string, decision: 'merge' | 'keep_separate') => {
    const key = `${targetId}:${decision}`;
    setBusyKey(key);
    setDedupError(null);
    try {
      await onDedupDecision(patient.id, targetId, decision);
    } catch (err) {
      setDedupError(err instanceof Error ? err.message : 'Could not update duplicate review.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Top Header */}
      <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
            Patient Journey · {patient.name}
          </h1>
          <p className="text-xs text-[#94A3B8] mt-0.5 flex flex-wrap items-center gap-2">
            <span className="font-mono-tabular text-[#CBD5E1]">{patient.uhid}</span>
            <span>·</span>
            <span>{patient.age} yrs</span>
            <span>·</span>
            <span>{patient.phoneMasked}</span>
            {patient.phoneHashPrefix && (
              <>
                <span>·</span>
                <span className="font-mono-tabular text-[#64748B]">
                  Hash #{patient.phoneHashPrefix}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2.5 text-xs flex-wrap">
          {patient.identityConfidence === 'temporary_no_phone' && (
            <span className="inline-flex items-center gap-1 font-medium text-[#FBBF24] bg-[#281E10] border border-[#F59E0B]/40 px-2.5 py-1 rounded-md whitespace-nowrap">
              <Clock className="w-3.5 h-3.5" />
              Temporary ID (No Phone)
            </span>
          )}
          {patient.identityConfidence === 'family_shared_phone' && (
            <span className="inline-flex items-center gap-1 font-medium text-[#38BDF8] bg-[#0E2436] border border-[#38BDF8]/40 px-2.5 py-1 rounded-md whitespace-nowrap">
              <Users className="w-3.5 h-3.5" />
              Shared Phone · Family Profile
            </span>
          )}
          {patient.identityConfidence === 'phone_verified' && (
            <span className="inline-flex items-center gap-1 font-medium text-[#5EEAD4] bg-[#0F292E] border border-[#14B8A6]/35 px-2.5 py-1 rounded-md whitespace-nowrap">
              <ShieldCheck className="w-3.5 h-3.5" />
              Phone Hash Matched
            </span>
          )}
          <span className="font-medium text-[#5EEAD4] bg-[#0F292E] border border-[#14B8A6]/35 px-3 py-1 rounded-md whitespace-nowrap">
            {patient.languageBadge}
          </span>
          <span className="font-medium text-[#34D399] bg-[#0C261D] border border-[#10B981]/35 px-3 py-1 rounded-md whitespace-nowrap">
            {patient.journeyOutcomeBadge}
          </span>
          <button
            type="button"
            onClick={() => setSummaryOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#141B24] hover:bg-[#1E293B] border border-[#334155] text-xs font-semibold text-[#F1F5F9] cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-[#2DD4BF]" />
            <span>Visit Summary</span>
          </button>
          {onOpenDoctorsRoom && (
            <button
              type="button"
              onClick={onOpenDoctorsRoom}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#0F292E] hover:bg-[#13383F] border border-[#14B8A6]/40 text-xs font-semibold text-[#5EEAD4] cursor-pointer whitespace-nowrap"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Doctor&apos;s Room</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5">

        {/* Priority Waitlist Queue (Auto-notifies all waitlisted callers on Follow-Up / No-Show; first YES wins) */}
        {waitlist.length > 0 && (
          <div className="max-w-6xl mx-auto rounded-xl bg-[#111720] border border-[#1E293B] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1E293B] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#38BDF8] shrink-0" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                    Priority Waitlist Queue ({waitlist.length})
                  </h2>
                  <p className="text-[11px] text-[#94A3B8]">
                    Auto-broadcasts WhatsApp &amp; in-app alerts when Follow-Up or No-Show frees a doctor — first reply YES wins.
                  </p>
                </div>
              </div>
            </div>
            <div className="divide-y divide-[#1E293B] bg-[#0B0F14]">
              {waitlist.map((entry) => (
                <div
                  key={entry.id}
                  className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onSelectPatient?.(entry.patientId)}
                    className="text-left cursor-pointer space-y-0.5"
                  >
                    <div className="font-semibold text-[#F1F5F9] flex items-center gap-2 flex-wrap">
                      <span>{entry.patientName}</span>
                      <span className="font-mono-tabular text-[11px] text-[#94A3B8]">
                        {entry.phoneMasked}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Waiting for <span className="text-[#E2E8F0] font-medium">{entry.doctorName}</span> ({entry.department}) · Requested {entry.requestedAt}
                    </div>
                  </button>
                  <span
                    className={`font-mono-tabular text-[11px] font-semibold px-2.5 py-1 rounded-md border whitespace-nowrap ${
                      entry.status === 'notified'
                        ? 'bg-[#0C261D] border-[#10B981]/45 text-[#34D399]'
                        : 'bg-[#281E10] border-[#F59E0B]/40 text-[#FDE68A]'
                    }`}
                  >
                    {entry.status === 'notified'
                      ? `Notified (${entry.offeredTimeLabel || 'Open'}) · Awaiting YES`
                      : 'Waiting for Free Slot'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Possible Duplicate Staff Review Queue */}
        {duplicateCandidates.length > 0 && (
          <div className="max-w-6xl mx-auto rounded-xl bg-[#241B0E] border border-[#F59E0B]/45 p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
              <div>
                <h2 className="font-display text-sm font-semibold text-[#FDE68A]">
                  Possible Duplicate Record — Staff Review Required
                </h2>
                <p className="text-xs text-[#E2C285] mt-0.5 leading-relaxed">
                  To protect patient safety, records sharing the exact same name and age (or verified phone hash) without automatic confirmation are never auto-merged. Review below to merge into one permanent UHID or keep separate.
                </p>
              </div>
            </div>

            {dedupError && (
              <div className="rounded-lg bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5]">
                {dedupError}
              </div>
            )}

            <div className="space-y-2.5">
              {duplicateCandidates.map((cand) => {
                const mergeBusy = busyKey === `${cand.id}:merge`;
                const keepBusy = busyKey === `${cand.id}:keep_separate`;
                return (
                  <div
                    key={cand.id}
                    className="rounded-lg bg-[#14110B] border border-[#F59E0B]/30 p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 text-xs">
                      <div className="font-semibold text-[#F1F5F9]">
                        {cand.name} · {cand.age} yrs ·{' '}
                        <span className="font-mono-tabular text-[#5EEAD4]">{cand.uhid}</span>
                      </div>
                      <div className="text-[#94A3B8]">
                        {cand.phoneMasked} · {cand.steps.length} visit step{cand.steps.length === 1 ? '' : 's'}
                        {cand.phoneHashPrefix ? ` · Hash #${cand.phoneHashPrefix}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleDecision(cand.id, 'merge')}
                        className="px-3 py-1.5 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {mergeBusy ? 'Merging...' : 'Merge Into Permanent UHID'}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleDecision(cand.id, 'keep_separate')}
                        className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#334155] disabled:opacity-50 text-[#E2E8F0] text-xs font-medium cursor-pointer whitespace-nowrap"
                      >
                        {keepBusy ? 'Saving...' : 'Keep Separate'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="max-w-6xl mx-auto grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Timeline Column */}
          <div className={`${patient.activeWhatsappCard ? 'xl:col-span-7' : 'xl:col-span-12'} space-y-3`}>
            {patient.steps.map((step, index) => (
              <div key={step.stepNumber} className="relative flex items-start gap-4">
                {/* Vertical connector line */}
                {index < patient.steps.length - 1 && (
                  <div
                    aria-hidden="true"
                    className="absolute left-[18px] top-10 bottom-[-14px] w-px bg-[#1E293B]"
                  />
                )}

                <div className="pt-1 z-10">
                  <StepIcon type={step.iconType} tone={step.tone} />
                </div>

                <div
                  className={`flex-1 rounded-xl border p-4 space-y-1.5 ${
                    step.tone === 'amber'
                      ? 'bg-[#17130D] border-[#F59E0B]/35'
                      : 'bg-[#111720] border-[#1E293B]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                      {step.title}
                    </h2>
                    <span className="font-mono-tabular text-xs text-[#64748B]">
                      {step.timestamp}
                    </span>
                  </div>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">{step.description}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Interactive WhatsApp Continuity Card */}
          {patient.activeWhatsappCard && (
            <div className="xl:col-span-5">
              <div className="mb-3 text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                Live WhatsApp Continuity Channel
              </div>
              <WhatsAppDeskCard
                card={patient.activeWhatsappCard}
                onAction={onWhatsappAction}
                showLateSimulation={true}
              />
            </div>
          )}
        </div>
      </div>

      {summaryOpen && (
        <VisitSummaryModal
          patient={patient}
          linkedCall={calls.find((c) => c.patientId === patient.id)}
          hospitalName={hospitalName}
          branchName={branchName}
          onClose={() => setSummaryOpen(false)}
        />
      )}
    </div>
  );
};
