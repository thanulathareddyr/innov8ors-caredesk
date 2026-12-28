import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { parseApiJson, safeReadJson } from '../lib/safeJson';
import {
  ArrowLeft,
  Bell,
  Building2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Lock,
  PhoneCall,
  Search,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  CallLanguage,
  LiveCall,
  PatientOpdCard,
  ReturningProfileHint,
  WaitlistEntry,
} from '../types/caredesk';
import { LiveCallsView } from './LiveCallsView';

interface PatientCallPortalProps {
  onExitToStaff?: () => void;
}

interface StoredSession {
  callId: string;
  token: string;
}

interface PublicDoctorDirectoryItem {
  id: string;
  name: string;
  department: string;
  feeInr: number;
  slotMinutes: number;
  isExternalOrVisiting: boolean;
  leaveStatus?: 'none' | 'today' | 'tomorrow' | 'both';
  leaveReason?: string;
  inRedRoom?: boolean;
  delayMins: number;
  openSlotsCount: number;
  nextOpenSlot: string | null;
}

export const PatientCallPortal: React.FC<PatientCallPortalProps> = ({ onExitToStaff }) => {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [call, setCall] = useState<LiveCall | null>(null);
  const [opdCard, setOpdCard] = useState<PatientOpdCard | null>(null);
  const [waitlistEntry, setWaitlistEntry] = useState<WaitlistEntry | null>(null);
  const [claimingWaitlist, setClaimingWaitlist] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);

  // Entry mode toggle
  const [entryMode, setEntryMode] = useState<'new' | 'returning'>('new');

  // New patient check-in form
  const [name, setName] = useState('');
  const [age, setAge] = useState('28');
  const [phone, setPhone] = useState('');
  const [language, setLanguage] = useState<CallLanguage>('English');
  const [starting, setStarting] = useState(false);

  // Returning patient quick check-in (privacy-locked lookup)
  const [lookupId, setLookupId] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [returningMatches, setReturningMatches] = useState<ReturningProfileHint[]>([]);
  const [selectedReturningToken, setSelectedReturningToken] = useState<string | null>(null);
  const [privacyNote, setPrivacyNote] = useState<string | null>(null);

  // Privacy-safe live OPD specialty directory
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryDocs, setDirectoryDocs] = useState<PublicDoctorDirectoryItem[]>([]);
  const [directorySearch, setDirectorySearch] = useState('');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('');

  const handleToggleDirectory = async () => {
    const next = !directoryOpen;
    setDirectoryOpen(next);
    if (next && directoryDocs.length === 0 && !directoryLoading) {
      setDirectoryLoading(true);
      try {
        const res = await fetch('/api/public/opd-directory');
        if (res.ok) {
          const data = (await res.json()) as { doctors?: PublicDoctorDirectoryItem[] };
          setDirectoryDocs(data.doctors ?? []);
        }
      } catch {
        // tolerate transient error
      } finally {
        setDirectoryLoading(false);
      }
    }
  };

  const groupedDirectory = useMemo(() => {
    const q = directorySearch.trim().toLowerCase();
    const filtered = directoryDocs.filter(
      (d) =>
        !q ||
        d.department.toLowerCase().includes(q) ||
        d.name.toLowerCase().includes(q)
    );
    const map = new Map<string, PublicDoctorDirectoryItem[]>();
    for (const doc of filtered) {
      const arr = map.get(doc.department) ?? [];
      arr.push(doc);
      map.set(doc.department, arr);
    }
    return Array.from(map.entries());
  }, [directoryDocs, directorySearch]);

  const authHeaders = useCallback(
    (token: string): HeadersInit => ({
      'Content-Type': 'application/json',
      'x-role': 'patient',
      'x-patient-session': token,
    }),
    []
  );

  const clearSession = useCallback(() => {
    setSession(null);
    setCall(null);
    setOpdCard(null);
    setWaitlistEntry(null);
    setClaimingWaitlist(false);
    setPortalError(null);
    setReturningMatches([]);
    setSelectedReturningToken(null);
    setPrivacyNote(null);
  }, []);

  const fetchScopedCall = useCallback(
    async (activeSession: StoredSession) => {
      try {
        const res = await fetch(`/api/patient/call/${encodeURIComponent(activeSession.callId)}`, {
          headers: {
            'x-role': 'patient',
            'x-patient-session': activeSession.token,
          },
        });
        if (res.status === 401 || res.status === 404) {
          clearSession();
          return;
        }
        if (!res.ok) return;
        const data = await safeReadJson<{
          call?: LiveCall;
          opdCard?: PatientOpdCard;
          waitlistEntry?: WaitlistEntry | null;
        }>(res);
        if (!data) return;
        if (data.call) {
          setCall(data.call);
        }
        if (data.opdCard) {
          setOpdCard(data.opdCard);
        }
        if (data.waitlistEntry !== undefined) {
          setWaitlistEntry(data.waitlistEntry);
        }
      } catch (err) {
        // Silently tolerate transient network drop during periodic polling
      } finally {
        setLoadingSession(false);
      }
    },
    [clearSession]
  );

  useEffect(() => {
    if (!session) {
      setLoadingSession(false);
      return;
    }
    void fetchScopedCall(session);
    // Scoped polling ONLY for this single patient session (zero global SSE stream exposure)
    const timer = setInterval(() => {
      void fetchScopedCall(session);
    }, 2500);
    return () => clearInterval(timer);
  }, [session, fetchScopedCall]);

  const handleStartCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || starting) return;
    setStarting(true);
    setPortalError(null);
    try {
      const res = await fetch('/api/calls/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientName: name.trim(),
          age: Number(age) || 28,
          phone: phone.trim(),
          language,
          department: selectedDepartment || 'General Medicine',
          origin: 'patient_portal',
        }),
      });
      const data = (await res.json()) as {
        call?: LiveCall;
        patientSessionToken?: string;
        opdCard?: PatientOpdCard;
        error?: string;
      };
      if (!res.ok || !data.call || !data.patientSessionToken) {
        throw new Error(data.error || 'Could not start private call session.');
      }
      const nextSession: StoredSession = {
        callId: data.call.id,
        token: data.patientSessionToken,
      };
      setCall(data.call);
      setOpdCard(data.opdCard ?? null);
      setSession(nextSession);
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Unable to connect right now.');
    } finally {
      setStarting(false);
    }
  };

  const handleReturningLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupId.trim() || lookingUp) return;
    setLookingUp(true);
    setPortalError(null);
    setReturningMatches([]);
    setSelectedReturningToken(null);
    setPrivacyNote(null);
    try {
      const res = await fetch('/api/patients/returning-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: lookupId.trim() }),
      });
      const data = (await res.json()) as {
        matches?: ReturningProfileHint[];
        privacyNote?: string;
        error?: string;
      };
      if (!res.ok || !data.matches || data.matches.length === 0) {
        throw new Error(data.error || 'Could not find a permanent OPD card.');
      }
      setReturningMatches(data.matches);
      setPrivacyNote(data.privacyNote ?? null);
      setSelectedReturningToken(data.matches[0].returningToken);
      const firstLang = data.matches[0].language;
      if (
        firstLang === 'English' ||
        firstLang === 'Kannada' ||
        firstLang === 'Hindi' ||
        firstLang === 'Hinglish'
      ) {
        setLanguage(firstLang);
      }
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Lookup failed.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleStartReturningCall = async () => {
    if (!selectedReturningToken || starting) return;
    setStarting(true);
    setPortalError(null);
    try {
      const res = await fetch('/api/calls/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          returningToken: selectedReturningToken,
          language,
          department: selectedDepartment || 'General Medicine',
          origin: 'patient_portal',
        }),
      });
      const data = (await res.json()) as {
        call?: LiveCall;
        patientSessionToken?: string;
        opdCard?: PatientOpdCard;
        error?: string;
      };
      if (!res.ok || !data.call || !data.patientSessionToken) {
        throw new Error(data.error || 'Could not start returning call session.');
      }
      setCall(data.call);
      setOpdCard(data.opdCard ?? null);
      setSession({
        callId: data.call.id,
        token: data.patientSessionToken,
      });
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Unable to connect right now.');
      setReturningMatches([]);
      setSelectedReturningToken(null);
    } finally {
      setStarting(false);
    }
  };

  if (loadingSession) {
    return (
      <div className="h-screen w-screen bg-[#0B0F14] flex items-center justify-center">
        <div className="space-y-3 text-center">
          <div className="w-8 h-8 rounded-full border-2 border-[#14B8A6] border-t-transparent animate-spin mx-auto" />
          <div className="text-xs text-[#94A3B8]">Restoring your private call session...</div>
        </div>
      </div>
    );
  }

  if (session && call) {
    const sendWaitlistClaimTurn = async () => {
      if (claimingWaitlist) return;
      setClaimingWaitlist(true);
      try {
        const res = await fetch('/api/ai/turn', {
          method: 'POST',
          headers: authHeaders(session.token),
          body: JSON.stringify({
            callId: call.id,
            utterance: 'YES',
            channel: 'voice',
            clientAsrMs: 0,
            preferredLanguage: call.language,
          }),
        });
        const data = (await res.json()) as {
          call?: LiveCall;
          waitlistEntry?: WaitlistEntry | null;
        };
        if (res.ok && data.call) {
          setCall(data.call);
        }
        if (res.ok && data.waitlistEntry !== undefined) {
          setWaitlistEntry(data.waitlistEntry);
        }
      } finally {
        setClaimingWaitlist(false);
      }
    };

    return (
      <div className="h-screen w-screen bg-[#0B0F14] text-[#E6EDF3] overflow-hidden flex flex-col">
        {waitlistEntry && (
          <div
            className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 ${
              waitlistEntry.status === 'notified'
                ? 'bg-[#0C261D] border-[#10B981]/50 text-[#A7F3D0]'
                : 'bg-[#241B0E] border-[#F59E0B]/40 text-[#FDE68A]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {waitlistEntry.status === 'notified' ? (
                <Bell className="w-4 h-4 text-[#34D399] shrink-0 animate-bounce" />
              ) : (
                <Clock className="w-4 h-4 text-[#FBBF24] shrink-0" />
              )}
              <span className="font-medium">
                {waitlistEntry.status === 'notified'
                  ? `Slot Opened! ${waitlistEntry.doctorName} (${waitlistEntry.department}) is now free${waitlistEntry.offeredTimeLabel ? ` at ${waitlistEntry.offeredTimeLabel}` : ''} — first to confirm gets the slot!`
                  : `Priority Waitlist: Waiting for ${waitlistEntry.doctorName} (${waitlistEntry.department}) — we'll notify you here & on WhatsApp as soon as they're free.`}
              </span>
            </div>
            {waitlistEntry.status === 'notified' && (
              <button
                type="button"
                disabled={claimingWaitlist}
                onClick={() => void sendWaitlistClaimTurn()}
                className="px-3 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#052E16] font-bold text-xs cursor-pointer whitespace-nowrap"
              >
                {claimingWaitlist ? 'Booking...' : 'Claim Slot (YES)'}
              </button>
            )}
          </div>
        )}
        <div className="flex-1 min-h-0 overflow-hidden">
          <LiveCallsView
            call={call}
            opdCard={opdCard}
            viewerRole="patient"
            patientSessionToken={session.token}
            onEndPatientSession={clearSession}
            onSavePatientPhone={async (callId, rawPhone) => {
              const res = await fetch(`/api/calls/${encodeURIComponent(callId)}/phone`, {
                method: 'POST',
                headers: authHeaders(session.token),
                body: JSON.stringify({ phone: rawPhone }),
              });
              const data = await parseApiJson<{
                call?: LiveCall;
                opdCard?: PatientOpdCard;
                error?: string;
              }>(res, 'Could not save mobile number.');
              if (!res.ok || !data.call) {
                throw new Error(data.error || 'Could not save mobile number.');
              }
              setCall(data.call);
              if (data.opdCard) {
                setOpdCard(data.opdCard);
              }
            }}
            onSendTurn={async (callId, utterance, options) => {
              const res = await fetch('/api/ai/turn', {
                method: 'POST',
                headers: authHeaders(session.token),
                body: JSON.stringify({
                  callId,
                  utterance,
                  channel: 'voice',
                  clientAsrMs: options?.clientAsrMs ?? 0,
                  preferredLanguage: options?.preferredLanguage,
                }),
              });
              const data = await parseApiJson<{
                call?: LiveCall;
                replyText?: string;
                shouldEndCall?: boolean;
                waitlistEntry?: WaitlistEntry | null;
                error?: string;
              }>(res, 'Could not send message.');
              if (!res.ok) throw new Error(data.error || 'Could not send turn');
              if (data.call) setCall(data.call);
              if (data.waitlistEntry !== undefined) setWaitlistEntry(data.waitlistEntry);
              return { replyText: data.replyText, shouldEndCall: data.shouldEndCall };
            }}
            onTakeover={async (callId) => {
              const res = await fetch(`/api/calls/${encodeURIComponent(callId)}/human-call`, {
                method: 'POST',
                headers: authHeaders(session.token),
                body: JSON.stringify({ action: 'ring' }),
              });
              const data = await safeReadJson<{ call?: LiveCall }>(res);
              if (res.ok && data?.call) setCall(data.call);
            }}
            onChangeLanguage={async (callId, nextLang) => {
              const res = await fetch(`/api/calls/${encodeURIComponent(callId)}/language`, {
                method: 'POST',
                headers: authHeaders(session.token),
                body: JSON.stringify({ language: nextLang }),
              });
              const data = await safeReadJson<{ call?: LiveCall }>(res);
              if (res.ok && data?.call) setCall(data.call);
            }}
            onSendStaffMessage={async (callId, _sender, text) => {
              const res = await fetch(`/api/calls/${encodeURIComponent(callId)}/staff-message`, {
                method: 'POST',
                headers: authHeaders(session.token),
                body: JSON.stringify({ sender: 'patient', text }),
              });
              const data = await safeReadJson<{ call?: LiveCall }>(res);
              if (res.ok && data?.call) setCall(data.call);
            }}
            onHumanCallAction={async (callId, action) => {
              const safeAction = action === 'accept' ? 'ring' : action;
              const res = await fetch(`/api/calls/${encodeURIComponent(callId)}/human-call`, {
                method: 'POST',
                headers: authHeaders(session.token),
                body: JSON.stringify({ action: safeAction }),
              });
              const data = await safeReadJson<{ call?: LiveCall }>(res);
              if (res.ok && data?.call) setCall(data.call);
            }}
            onDispatchWhatsapp={async () => {
              // Patient view displays confirmation card automatically once AI books.
            }}
            onWhatsappAction={async (_patientId, action) => {
              if (action === 'confirm' && waitlistEntry) {
                const res = await fetch('/api/ai/turn', {
                  method: 'POST',
                  headers: authHeaders(session.token),
                  body: JSON.stringify({
                    callId: call.id,
                    utterance: 'YES',
                    channel: 'whatsapp',
                    clientAsrMs: 0,
                    preferredLanguage: call.language,
                  }),
                });
                const data = await safeReadJson<{
                  call?: LiveCall;
                  waitlistEntry?: WaitlistEntry | null;
                }>(res);
                if (res.ok && data?.call) setCall(data.call);
                if (res.ok && data?.waitlistEntry !== undefined) setWaitlistEntry(data.waitlistEntry);
              }
            }}
            onOpenHandoffsTab={() => {
              // Isolated patient sessions never navigate to Staff Desk.
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-screen bg-[#0B0F14] text-[#E6EDF3] flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-md rounded-2xl bg-[#111720] border border-[#1E293B] p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#0D2E30] border border-[#14B8A6]/40 flex items-center justify-center text-[#2DD4BF] shrink-0">
              <Stethoscope className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
                CareDesk Live · Patient Call
              </h1>
              <p className="text-xs text-[#94A3B8]">
                Private AI receptionist session for one caller
              </p>
            </div>
          </div>
          {onExitToStaff && (
            <button
              type="button"
              onClick={onExitToStaff}
              className="flex items-center gap-1 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Staff View</span>
            </button>
          )}
        </div>

        {/* Mode Toggle: New Patient vs Returning OPD Card */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0D1219] border border-[#1E293B]">
          <button
            type="button"
            onClick={() => {
              setEntryMode('new');
              setPortalError(null);
            }}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              entryMode === 'new'
                ? 'bg-[#0F292E] border border-[#14B8A6]/60 text-[#5EEAD4]'
                : 'border border-transparent text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>New Patient</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEntryMode('returning');
              setPortalError(null);
            }}
            className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              entryMode === 'returning'
                ? 'bg-[#0F292E] border border-[#14B8A6]/60 text-[#5EEAD4]'
                : 'border border-transparent text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>Returning · OPD ID</span>
          </button>
        </div>

        <div className="rounded-lg bg-[#0C2019] border border-[#10B981]/30 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-[#A7F3D0] leading-relaxed">
          <Lock className="w-4 h-4 shrink-0 text-[#34D399] mt-0.5" />
          <span>
            {entryMode === 'returning' ? (
              <>
                <strong>Privacy Lock:</strong> Enter your permanent <strong>APL-</strong> ID or mobile number for direct entry. Past medical records stay hidden until verified by OTP or hospital desk.
              </>
            ) : (
              <>
                <strong>Isolated Session:</strong> You can only access your own call here — never other patients&apos; records. Enter a mobile number to receive your permanent Digital OPD Card.
              </>
            )}
          </span>
        </div>

        {portalError && (
          <div className="rounded-lg bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2 text-xs text-[#FCA5A5]">
            {portalError}
          </div>
        )}

        {entryMode === 'new' ? (
          <form onSubmit={(e) => void handleStartCall(e)} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 space-y-1.5">
                <label className="block text-xs text-[#94A3B8]">Full Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Priya Sharma"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs text-[#94A3B8]">Age</label>
                <input
                  type="number"
                  min={1}
                  max={115}
                  required
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-[#94A3B8]">
                Callback / WhatsApp Number (Creates permanent OPD Card)
              </label>
              <input
                type="tel"
                placeholder="10-digit number or 919876543210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3 py-2 font-mono-tabular text-sm text-[#F1F5F9] outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-[#94A3B8]">Preferred Language</label>
              <div className="grid grid-cols-4 gap-2">
                {(['English', 'Kannada', 'Hindi', 'Hinglish'] as CallLanguage[]).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLanguage(lang)}
                    className={`py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      language === lang
                        ? 'bg-[#0F292E] border-[#14B8A6] text-[#5EEAD4]'
                        : 'bg-[#0D1219] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {lang === 'English' ? 'EN' : lang === 'Kannada' ? 'KN' : lang === 'Hindi' ? 'HI' : 'Hinglish'}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={starting || !name.trim()}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{starting ? 'Creating Private Session...' : 'Start Private Call with AI'}</span>
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <form onSubmit={(e) => void handleReturningLookup(e)} className="space-y-2">
              <label className="block text-xs text-[#94A3B8]">
                Permanent Hospital ID (APL-XXXXX) or Registered Mobile Number
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  placeholder="APL-12345 or 9876543210"
                  value={lookupId}
                  onChange={(e) => {
                    setLookupId(e.target.value);
                    if (returningMatches.length > 0) {
                      setReturningMatches([]);
                      setSelectedReturningToken(null);
                      setPrivacyNote(null);
                    }
                  }}
                  className="flex-1 min-w-0 bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3 py-2 font-mono-tabular text-sm text-[#F1F5F9] outline-none"
                />
                <button
                  type="submit"
                  disabled={lookingUp || !lookupId.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-[#334155] disabled:opacity-50 border border-[#334155] text-[#F1F5F9] text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>{lookingUp ? 'Checking...' : 'Find'}</span>
                </button>
              </div>
            </form>

            {returningMatches.length > 0 && (
              <div className="space-y-3 pt-1">
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-[#94A3B8]">
                    {returningMatches.length > 1
                      ? 'Shared family number found — choose your masked OPD card:'
                      : 'Permanent OPD card matched (masked for privacy):'}
                  </div>
                  {returningMatches.map((m) => {
                    const selected = selectedReturningToken === m.returningToken;
                    return (
                      <button
                        key={m.returningToken}
                        type="button"
                        onClick={() => setSelectedReturningToken(m.returningToken)}
                        className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                          selected
                            ? 'bg-[#0F292E] border-[#14B8A6] text-[#F1F5F9]'
                            : 'bg-[#0D1219] border-[#1E293B] text-[#CBD5E1] hover:border-[#334155]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserCheck
                            className={`w-4 h-4 shrink-0 ${
                              selected ? 'text-[#5EEAD4]' : 'text-[#64748B]'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">{m.displayLabel}</div>
                            <div className="font-mono-tabular text-[11px] text-[#94A3B8]">
                              {m.uhidMasked} · {m.language}
                            </div>
                          </div>
                        </div>
                        {m.isFamilyShared && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-[#1E293B] text-[#94A3B8] shrink-0">
                            Family
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {privacyNote && (
                  <div className="text-[11px] text-[#6EE7B7]/90 leading-relaxed flex items-start gap-1.5">
                    <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{privacyNote}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs text-[#94A3B8]">Language for This Call</label>
                  <div className="grid grid-cols-4 gap-2">
                    {(['English', 'Kannada', 'Hindi', 'Hinglish'] as CallLanguage[]).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setLanguage(lang)}
                        className={`py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          language === lang
                            ? 'bg-[#0F292E] border-[#14B8A6] text-[#5EEAD4]'
                            : 'bg-[#0D1219] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        {lang === 'English' ? 'EN' : lang === 'Kannada' ? 'KN' : lang === 'Hindi' ? 'HI' : 'Hinglish'}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={starting || !selectedReturningToken}
                  onClick={() => void handleStartReturningCall()}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <PhoneCall className="w-4 h-4" />
                  <span>{starting ? 'Opening Your OPD Session...' : 'Start Direct Call'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        <div className="pt-2 border-t border-[#1E293B] space-y-2.5">
          <div className="flex items-center gap-2 text-[11px] text-[#64748B]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#5EEAD4] shrink-0" />
            <span>Red-flag emergencies immediately connect to a live hospital nurse (24×7 Casualty open offline).</span>
          </div>

          {selectedDepartment && (
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#0F292E] border border-[#14B8A6]/40 text-xs text-[#5EEAD4]">
              <span>
                Selected Specialty: <strong className="font-semibold">{selectedDepartment}</strong>
              </span>
              <button
                type="button"
                onClick={() => setSelectedDepartment('')}
                className="text-[#94A3B8] hover:text-white cursor-pointer"
                title="Clear specialty selection"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleToggleDirectory()}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0D1219] hover:bg-[#141B24] border border-[#1E293B] text-xs font-medium text-[#CBD5E1] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Building2 className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>Browse 23 OPD Specialties &amp; Next Open Slots</span>
            </span>
            {directoryOpen ? (
              <ChevronUp className="w-3.5 h-3.5 text-[#64748B]" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
            )}
          </button>

          {directoryOpen && (
            <div className="rounded-xl bg-[#0D1219] border border-[#1E293B] p-3 space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={directorySearch}
                  onChange={(e) => setDirectorySearch(e.target.value)}
                  placeholder="Search specialty or doctor (e.g. Dermatology, Ortho)..."
                  className="w-full bg-[#111720] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg pl-8 pr-3 py-1.5 text-xs text-[#F1F5F9] outline-none"
                />
              </div>

              {directoryLoading ? (
                <div className="py-4 text-center text-xs text-[#64748B]">
                  Loading live OPD schedules...
                </div>
              ) : groupedDirectory.length === 0 ? (
                <div className="py-3 text-center text-xs text-[#64748B]">
                  No matching OPD branch or specialist found.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                  {groupedDirectory.map(([dept, deptDocs]) => (
                    <div
                      key={dept}
                      className="rounded-lg bg-[#111720] border border-[#1E293B] p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F1F5F9]">{dept}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDepartment(dept);
                            setDirectoryOpen(false);
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                            selectedDepartment === dept
                              ? 'bg-[#14B8A6] text-[#052E16]'
                              : 'bg-[#0F292E] hover:bg-[#13383F] text-[#5EEAD4] border border-[#14B8A6]/40'
                          }`}
                        >
                          {selectedDepartment === dept ? 'Selected' : 'Select'}
                        </button>
                      </div>
                      <div className="space-y-1">
                        {deptDocs.map((d) => (
                          <div
                            key={d.id}
                            className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8]"
                          >
                            <span className="truncate text-[#CBD5E1]">{d.name}</span>
                            <span className="font-mono-tabular shrink-0 text-[10px]">
                              {d.inRedRoom ? (
                                <span className="text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/45 px-1.5 py-0.5 rounded">
                                  Unavailable Today (Emergency Duty)
                                  {d.nextOpenSlot ? ` · Next: ${d.nextOpenSlot}` : ''}
                                </span>
                              ) : d.leaveStatus && d.leaveStatus !== 'none' ? (
                                <span className="text-[#FDE68A] bg-[#281E10] border border-[#F59E0B]/40 px-1.5 py-0.5 rounded">
                                  On Leave ({d.leaveStatus === 'both' ? 'All Days' : d.leaveStatus})
                                  {d.nextOpenSlot ? ` · Next: ${d.nextOpenSlot}` : ''}
                                </span>
                              ) : (
                                <span className="text-[#5EEAD4]">
                                  ₹{d.feeInr} · {d.nextOpenSlot ?? `${d.openSlotsCount} open`}
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
