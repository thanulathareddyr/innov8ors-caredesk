import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Printer,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { LiveCall, PatientRecord } from '../types/caredesk';

interface VisitSummaryModalProps {
  patient: PatientRecord;
  linkedCall?: LiveCall;
  hospitalName: string;
  branchName?: string;
  onClose: () => void;
}

export const VisitSummaryModal: React.FC<VisitSummaryModalProps> = ({
  patient,
  linkedCall,
  hospitalName,
  branchName,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  const callerLines = useMemo(() => {
    if (!linkedCall?.transcript?.length) return [];
    return linkedCall.transcript
      .filter((t) => t.speaker === 'patient')
      .map((t) => ({
        timestamp: t.timestamp,
        text: t.textEnglish || t.textOriginal,
      }))
      .slice(-6);
  }, [linkedCall]);

  const card = patient.activeWhatsappCard ?? linkedCall?.whatsappCard;
  const generatedAt = useMemo(
    () =>
      new Date().toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }) + ' IST',
    []
  );

  const plainTextSummary = useMemo(() => {
    const lines: string[] = [
      `${hospitalName}${branchName ? ` — ${branchName}` : ''}`,
      `PATIENT VISIT & INTAKE SUMMARY`,
      `Generated: ${generatedAt}`,
      `--------------------------------------------------`,
      `Patient: ${patient.name} (${patient.age} yrs)`,
      `UHID / OPD ID: ${patient.uhid}`,
      `Phone: ${patient.phoneMasked}`,
      `Language: ${patient.languageBadge}`,
      `Outcome: ${patient.journeyOutcomeBadge}`,
    ];

    if (card) {
      lines.push(
        ``,
        `APPOINTMENT DETAILS`,
        `Doctor: ${card.doctor}`,
        `Department: ${card.department}`,
        `Date & Time: ${card.dateTime}`,
        `Token: ${card.token}`,
        `Status: ${card.status}`,
        card.prepNote
      );
    }

    if (linkedCall) {
      lines.push(
        ``,
        `CALL INTAKE & TRIAGE SCREENING`,
        `Safety Status: ${linkedCall.safetyStatus === 'red_flag' ? 'RED FLAG ESCALATED' : 'Clear (No red flags detected)'}`,
        `Detected Intent: ${linkedCall.currentIntent || 'OPD Intake'}`,
        `Channel / Duration: ${linkedCall.channel} · ${linkedCall.durationSec}s`
      );
      if (callerLines.length > 0) {
        lines.push(`Caller Notes (from transcript):`);
        for (const item of callerLines) {
          lines.push(`  [${item.timestamp}] "${item.text}"`);
        }
      }
    }

    if (patient.steps.length > 0) {
      lines.push(``, `JOURNEY TIMELINE`);
      for (const step of patient.steps) {
        lines.push(`  ${step.title} (${step.timestamp}) — ${step.description}`);
      }
    }

    lines.push(
      ``,
      `Note: Auto-generated strictly from recorded intake and booking data. Lab test PDFs and diagnostic reports connect separately from the hospital lab system (HIS/ABDM) behind UHID + OTP verification.`
    );
    return lines.join('\n');
  }, [hospitalName, branchName, generatedAt, patient, card, linkedCall, callerLines]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(plainTextSummary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable in restricted context
    }
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([plainTextSummary], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `visit-summary-${patient.uhid.toLowerCase()}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-[#111720] border border-[#1E293B] shadow-2xl overflow-hidden">
        {/* Modal Header (hidden when printing) */}
        <div className="px-5 py-3.5 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#2DD4BF]" />
            <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
              Visit &amp; Intake Summary
            </h2>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141B24] hover:bg-[#1E293B] border border-[#334155] text-xs font-medium text-[#E2E8F0] cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#34D399]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadTxt}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#141B24] hover:bg-[#1E293B] border border-[#334155] text-xs font-medium text-[#E2E8F0] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>Download</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-xs font-semibold text-white cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close visit summary"
              className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#1E293B] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Summary Body */}
        <div
          id="visit-summary-print-area"
          className="flex-1 overflow-y-auto p-6 space-y-5 text-[#E2E8F0]"
        >
          {/* Hospital & Patient Banner */}
          <div className="border-b border-[#1E293B] pb-4 flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="font-display text-lg font-semibold text-[#F1F5F9]">
                {hospitalName}
              </div>
              {branchName && <div className="text-xs text-[#94A3B8]">{branchName}</div>}
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5EEAD4] pt-1">
                Patient Visit &amp; Pre-Consultation Summary
              </div>
            </div>
            <div className="text-right space-y-1 text-xs">
              <div className="font-mono-tabular font-semibold text-[#F1F5F9]">{patient.uhid}</div>
              <div className="text-[#94A3B8]">{generatedAt}</div>
              <div className="inline-block px-2 py-0.5 rounded bg-[#0C261D] border border-[#10B981]/35 text-[#34D399] font-medium">
                {patient.journeyOutcomeBadge}
              </div>
            </div>
          </div>

          {/* Demographics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-[#0D1219] border border-[#1E293B] p-4 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Patient</div>
              <div className="font-semibold text-[#F1F5F9] mt-0.5">{patient.name}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Age</div>
              <div className="font-mono-tabular text-[#E2E8F0] mt-0.5">{patient.age} yrs</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Contact</div>
              <div className="font-mono-tabular text-[#E2E8F0] mt-0.5">{patient.phoneMasked}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Language</div>
              <div className="text-[#E2E8F0] mt-0.5">{patient.languageBadge}</div>
            </div>
          </div>

          {/* Appointment Block */}
          {card && (
            <section className="rounded-xl bg-[#0D1219] border border-[#1E293B] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5EEAD4]">
                  Appointment Details
                </h3>
                <span className="font-mono-tabular text-xs font-semibold text-[#F1F5F9]">
                  {card.token} · {card.status}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="text-[#64748B]">Doctor: </span>
                  <span className="font-medium text-[#F1F5F9]">{card.doctor}</span>
                </div>
                <div>
                  <span className="text-[#64748B]">Department: </span>
                  <span className="text-[#E2E8F0]">{card.department}</span>
                </div>
                <div>
                  <span className="text-[#64748B]">Slot: </span>
                  <span className="font-mono-tabular text-[#E2E8F0]">{card.dateTime}</span>
                </div>
              </div>
              <div className="text-xs text-[#94A3B8] border-t border-[#1E293B] pt-2">
                {card.prepNote}
              </div>
            </section>
          )}

          {/* Call Intake & Triage */}
          {linkedCall && (
            <section className="rounded-xl bg-[#0D1219] border border-[#1E293B] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#38BDF8]">
                  Voice Call Intake &amp; Triage
                </h3>
                {linkedCall.safetyStatus === 'red_flag' ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-2 py-0.5 rounded">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Red Flag Escalated
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6EE7B7] bg-[#0C261D] border border-[#10B981]/35 px-2 py-0.5 rounded">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    No Red Flags
                  </span>
                )}
              </div>
              <div className="text-xs text-[#CBD5E1]">
                <span className="text-[#64748B]">Intent: </span>
                <span>{linkedCall.currentIntent || 'OPD Intake'}</span>
                <span className="text-[#64748B]"> · Channel: </span>
                <span>{linkedCall.channel}</span>
              </div>
              {callerLines.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[10px] uppercase tracking-wider text-[#64748B]">
                    Recorded Caller Statements
                  </div>
                  <ul className="space-y-1 text-xs text-[#CBD5E1]">
                    {callerLines.map((line, idx) => (
                      <li
                        key={idx}
                        className="pl-2.5 border-l-2 border-[#334155] leading-relaxed"
                      >
                        <span className="font-mono-tabular text-[10px] text-[#64748B] mr-1.5">
                          [{line.timestamp}]
                        </span>
                        &ldquo;{line.text}&rdquo;
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {/* Journey Timeline */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
              Care Journey Log
            </h3>
            <div className="space-y-2">
              {patient.steps.map((step) => (
                <div
                  key={step.stepNumber}
                  className="rounded-lg bg-[#0D1219] border border-[#1E293B] px-3.5 py-2.5 text-xs space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#F1F5F9]">{step.title}</span>
                    <span className="font-mono-tabular text-[10px] text-[#64748B]">
                      {step.timestamp}
                    </span>
                  </div>
                  <p className="text-[#94A3B8] leading-relaxed">{step.description}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Honest Disclaimer */}
          <div className="rounded-lg bg-[#0D1219] border border-dashed border-[#334155] px-3.5 py-2.5 text-[11px] text-[#94A3B8] leading-relaxed">
            Summary generated strictly from recorded call intake and booking events — no synthetic lab values or diagnoses are fabricated. Diagnostic lab PDFs and imaging integrate via the hospital HIS/LIS/ABDM system behind UHID + OTP verification.
          </div>
        </div>
      </div>
    </div>
  );
};
