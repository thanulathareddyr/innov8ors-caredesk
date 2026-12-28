import React, { useEffect, useRef, useState } from 'react';
import { Menu, PhoneIncoming, ShieldAlert, Volume2, VolumeX, X } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { LiveCallsView } from './components/LiveCallsView';
import { PatientsView } from './components/PatientsView';
import { DoctorsRoomView, type AddDoctorPayload, type UpdateDoctorPayload } from './components/DoctorsRoomView';
import { HandoffsView } from './components/HandoffsView';
import { AnalyticsView } from './components/AnalyticsView';
import { SettingsView } from './components/SettingsView';
import { WhatsAppBotView } from './components/WhatsAppBotView';
import { ArchitectureView } from './components/ArchitectureView';
import { PatientCallPortal } from './components/PatientCallPortal';
import { EntryGate } from './components/EntryGate';
import { RedRoomView } from './components/RedRoomView';
import { parseApiJson } from './lib/safeJson';
import { onIdTokenChanged } from 'firebase/auth';
import { auth, logOut } from './lib/firebase';
import type {
  CallLanguage,
  CareDeskState,
  EvalScenario,
  HospitalDoctor,
  HospitalSettings,
  NavTab,
} from './types/caredesk';

export default function App() {
  const [viewMode, setViewMode] = useState<'gate' | 'staff' | 'patient'>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('mode') === 'patient' ? 'patient' : 'gate';
    } catch {
      return 'gate';
    }
  });
  const [staffToken, setStaffToken] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('caredesk_staff_token');
    } catch {
      return null;
    }
  });
  const [authProvider, setAuthProvider] = useState<'passcode' | 'google' | null>(() => {
    try {
      return sessionStorage.getItem('caredesk_staff_token') ? 'passcode' : null;
    } catch {
      return null;
    }
  });
  const [state, setState] = useState<CareDeskState | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('live_calls');
  const [selectedCallId, setSelectedCallId] = useState<string>('call-rohan');
  const [selectedPatientId, setSelectedPatientId] = useState<string>('pat-priya');
  const [deskFocusCallId, setDeskFocusCallId] = useState<string | null>(null);
  const [alertMuted, setAlertMuted] = useState(false);
  const lastAlertedIdsRef = useRef<Set<string>>(new Set());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // New Call Simulator Modal State
  const [newCallModalOpen, setNewCallModalOpen] = useState(false);
  const [newCallerName, setNewCallerName] = useState('');
  const [newCallerAge, setNewCallerAge] = useState('28');
  const [newCallerPhone, setNewCallerPhone] = useState('');
  const [newCallerLang, setNewCallerLang] = useState<CallLanguage>('English');
  const [newCallerDept, setNewCallerDept] = useState('General Medicine');
  const [creatingCall, setCreatingCall] = useState(false);

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, async (user) => {
      if (authProvider !== 'google') return;
      if (!user) {
        setStaffToken(null);
        setAuthProvider(null);
        setState(null);
        switchMode('gate');
        return;
      }
      try {
        const freshToken = await user.getIdToken();
        setStaffToken((prev) => (prev === freshToken ? prev : freshToken));
      } catch {
        // Keep current token until user re-authenticates if network fails
      }
    });
    return () => unsubscribe();
  }, [authProvider]);

  const switchMode = (nextMode: 'gate' | 'staff' | 'patient') => {
    setViewMode(nextMode);
    try {
      const url = new URL(window.location.href);
      if (nextMode === 'patient') url.searchParams.set('mode', 'patient');
      else url.searchParams.delete('mode');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors
    }
  };

  const handleSignOut = async () => {
    const token = staffToken;
    const prevProvider = authProvider;
    setStaffToken(null);
    setAuthProvider(null);
    try {
      sessionStorage.removeItem('caredesk_staff_token');
    } catch {
      // ignore
    }
    setState(null);
    setLoadError(null);
    switchMode('gate');
    if (prevProvider === 'google') {
      await logOut().catch(() => {});
    } else if (token) {
      await fetch('/api/auth/staff/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  };

  const staffFetch = async (input: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    let activeToken = staffToken;
    if (authProvider === 'google' && auth.currentUser) {
      try {
        activeToken = await auth.currentUser.getIdToken();
      } catch {
        activeToken = staffToken;
      }
    }
    if (activeToken) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    }
    const res = await fetch(input, { ...init, headers });
    if (res.status === 401 && viewMode === 'staff') {
      setStaffToken(null);
      setAuthProvider(null);
      setState(null);
      switchMode('gate');
    }
    return res;
  };

  const fetchState = async (tokenOverride?: string) => {
    let tok = tokenOverride ?? staffToken;
    if (!tokenOverride && authProvider === 'google' && auth.currentUser) {
      try {
        tok = await auth.currentUser.getIdToken();
      } catch {
        tok = staffToken;
      }
    }
    if (!tok) return;
    try {
      const res = await fetch('/api/state', {
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (res.status === 401) {
        setStaffToken(null);
        setAuthProvider(null);
        setState(null);
        switchMode('gate');
        return;
      }
      if (!res.ok) throw new Error(`Server returned ${res.status}`);
      const data = await parseApiJson<CareDeskState>(res, 'Failed to load CareDesk state');
      setState(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to connect to CareDesk server');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Strictly avoid fetching global staff state or opening global SSE unless staff is authenticated.
    if (viewMode !== 'staff' || !staffToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void fetchState(staffToken);

    // Real-time Server-Sent Events (SSE) subscription authenticated with staff token
    const eventSource = new EventSource(`/api/stream?token=${encodeURIComponent(staffToken)}`);
    eventSource.addEventListener('state_updated', (ev) => {
      try {
        const updated = JSON.parse((ev as MessageEvent).data) as CareDeskState;
        if (updated?.calls) {
          setState(updated);
        }
      } catch {
        // ignore malformed event
      }
    });
    eventSource.addEventListener('handoff_created', () => {
      void fetchState(staffToken);
    });
    eventSource.addEventListener('whatsapp_sent', () => {
      void fetchState(staffToken);
    });

    return () => {
      eventSource.close();
    };
  }, [viewMode, staffToken]);

  // Differentiate RED (Clinical Emergency -> Nurse) vs ORANGE (Distress / Admin -> Front Desk)
  const ringingRedCalls =
    state?.calls.filter(
      (c) => c.humanCallState === 'ringing' && c.safetyStatus === 'red_flag'
    ) ?? [];
  const ringingOrangeCalls =
    state?.calls.filter(
      (c) => c.humanCallState === 'ringing' && c.safetyStatus !== 'red_flag'
    ) ?? [];
  const ringingCallsNow = [...ringingRedCalls, ...ringingOrangeCalls];
  const unhandledRedCallsNow =
    state?.calls.filter(
      (c) =>
        c.humanCallState !== 'ringing' &&
        c.safetyStatus === 'red_flag' &&
        c.humanCallState !== 'connected'
    ) ?? [];
  const unhandledOrangeCallsNow =
    state?.calls.filter(
      (c) =>
        c.humanCallState !== 'ringing' &&
        c.safetyStatus !== 'red_flag' &&
        c.statusTag === 'Escalated' &&
        c.humanCallState !== 'connected'
    ) ?? [];
  const globalUrgentCalls = [
    ...ringingRedCalls,
    ...ringingOrangeCalls,
    ...unhandledRedCallsNow,
    ...unhandledOrangeCallsNow,
  ];
  const hasRedAlert = ringingRedCalls.length > 0 || unhandledRedCallsNow.length > 0;

  useEffect(() => {
    if (viewMode !== 'staff' || !state) return;
    const ringingKeySet = new Set(ringingCallsNow.map((c) => `ring:${c.id}`));
    let hasNewRing = false;
    for (const key of ringingKeySet) {
      if (!lastAlertedIdsRef.current.has(key)) hasNewRing = true;
    }
    lastAlertedIdsRef.current = ringingKeySet;

    if (hasNewRing && !alertMuted && typeof window !== 'undefined') {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const playTone = (freq: number, start: number, dur: number) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
            gain.gain.setValueAtTime(0.08, ctx.currentTime + start);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime + start);
            osc.stop(ctx.currentTime + start + dur);
          };
          playTone(880, 0, 0.18);
          playTone(1174.66, 0.22, 0.24);
          setTimeout(() => {
            void ctx.close().catch(() => {});
          }, 700);
        }
      } catch {
        // Ignore autoplay restrictions before user clicks
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, alertMuted, state?.calls]);

  const handleSendTurn = async (
    callId: string,
    utterance: string,
    options?: { clientAsrMs?: number; preferredLanguage?: CallLanguage }
  ): Promise<{ replyText?: string; shouldEndCall?: boolean }> => {
    const res = await staffFetch('/api/ai/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        callId,
        utterance,
        channel: 'voice',
        clientAsrMs: options?.clientAsrMs ?? 0,
        preferredLanguage: options?.preferredLanguage,
      }),
    });
    const data = (await res.json()) as {
      state?: CareDeskState;
      replyText?: string;
      shouldEndCall?: boolean;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'AI turn processing failed');
    }
    if (data.state) {
      setState(data.state);
    }
    return { replyText: data.replyText, shouldEndCall: data.shouldEndCall };
  };

  const handleTakeover = async (callId: string) => {
    const res = await staffFetch(`/api/calls/${encodeURIComponent(callId)}/takeover`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleDispatchWhatsapp = async (callId: string) => {
    const res = await staffFetch(`/api/calls/${encodeURIComponent(callId)}/whatsapp`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleWhatsappAction = async (
    patientId: string,
    action: 'confirm' | 'reschedule' | 'running_late'
  ) => {
    const res = await staffFetch(`/api/whatsapp/${encodeURIComponent(patientId)}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleAcceptHandoff = async (handoffId: string) => {
    const res = await staffFetch(`/api/handoffs/${encodeURIComponent(handoffId)}/accept`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleCallbackHandoff = async (handoffId: string) => {
    const res = await staffFetch(`/api/handoffs/${encodeURIComponent(handoffId)}/callback`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleChangeCallLanguage = async (
    callId: string,
    language: 'English' | 'Kannada' | 'Hindi' | 'Hinglish'
  ) => {
    const res = await staffFetch(`/api/calls/${encodeURIComponent(callId)}/language`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language }),
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleSendStaffMessage = async (
    callId: string,
    sender: 'patient' | 'staff',
    text: string
  ) => {
    const res = await staffFetch(`/api/calls/${encodeURIComponent(callId)}/staff-message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender, text }),
    });
    const data = await parseApiJson<{ state?: CareDeskState }>(res, 'Could not send message.');
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleHumanCallAction = async (
    callId: string,
    action: 'ring' | 'accept' | 'end'
  ) => {
    const res = await staffFetch(`/api/calls/${encodeURIComponent(callId)}/human-call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = await parseApiJson<{ state?: CareDeskState }>(res, 'Could not update live call.');
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleEscalateToNurse = async (callId: string) => {
    const res = await staffFetch(`/api/calls/${encodeURIComponent(callId)}/escalate-nurse`, {
      method: 'POST',
    });
    const data = await parseApiJson<{ state?: CareDeskState }>(res, 'Could not escalate call.');
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handlePatientAttendance = async (
    patientId: string,
    action: 'check_in' | 'no_show' | 'post_visit_followup'
  ): Promise<string> => {
    const res = await staffFetch(`/api/patients/${encodeURIComponent(patientId)}/attendance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = (await res.json()) as {
      state?: CareDeskState;
      deliveryNote?: string;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Could not update attendance.');
    }
    if (data.state) {
      setState(data.state);
    }
    return data.deliveryNote || 'Updated patient timeline.';
  };

  const handleSetDoctorDelay = async (
    doctorName: string,
    delayMinutes: number
  ): Promise<{ delayMinutes: number; notifiedCount: number }> => {
    const res = await staffFetch('/api/doctors/delay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doctorName, delayMinutes, notifyPatients: true }),
    });
    const data = (await res.json()) as {
      delayMinutes?: number;
      notifiedCount?: number;
      state?: CareDeskState;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Could not update doctor delay.');
    }
    if (data.state) {
      setState(data.state);
    }
    return {
      delayMinutes: data.delayMinutes ?? delayMinutes,
      notifiedCount: data.notifiedCount ?? 0,
    };
  };

  const handleAddDoctor = async (payload: AddDoctorPayload): Promise<HospitalDoctor> => {
    const res = await staffFetch('/api/doctors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      doctor?: HospitalDoctor;
      state?: CareDeskState;
      error?: string;
    };
    if (!res.ok || !data.doctor) {
      throw new Error(data.error || 'Could not add doctor.');
    }
    if (data.state) setState(data.state);
    return data.doctor;
  };

  const handleRemoveDoctor = async (
    doctorId: string,
    force = false
  ): Promise<{ requiresForce?: boolean; activeBookings?: number; removedName?: string }> => {
    const res = await staffFetch(
      `/api/doctors/${encodeURIComponent(doctorId)}${force ? '?force=true' : ''}`,
      { method: 'DELETE' }
    );
    const data = (await res.json()) as {
      requiresForce?: boolean;
      activeBookings?: number;
      removedName?: string;
      state?: CareDeskState;
      error?: string;
    };
    if (res.status === 409 && data.requiresForce) {
      return { requiresForce: true, activeBookings: data.activeBookings ?? 1 };
    }
    if (!res.ok) {
      throw new Error(data.error || 'Could not remove doctor.');
    }
    if (data.state) setState(data.state);
    return { removedName: data.removedName };
  };

  const handleUpdateDoctor = async (
    doctorId: string,
    payload: UpdateDoctorPayload
  ): Promise<{
    doctor: HospitalDoctor;
    affectedBookings: Array<{ patientId: string; patientName: string; timeLabel: string; token: string }>;
  }> => {
    const res = await staffFetch(`/api/doctors/${encodeURIComponent(doctorId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as {
      doctor?: HospitalDoctor;
      affectedBookings?: Array<{ patientId: string; patientName: string; timeLabel: string; token: string }>;
      state?: CareDeskState;
      error?: string;
    };
    if (!res.ok || !data.doctor) {
      throw new Error(data.error || 'Could not update doctor schedule or leave.');
    }
    if (data.state) setState(data.state);
    return {
      doctor: data.doctor,
      affectedBookings: data.affectedBookings ?? [],
    };
  };

  const handleReassignLeave = async (
    doctorId: string
  ): Promise<{ reassignedCount: number; unmovableCount: number }> => {
    const res = await staffFetch(`/api/doctors/${encodeURIComponent(doctorId)}/reassign-leave`, {
      method: 'POST',
    });
    const data = (await res.json()) as {
      reassigned?: unknown[];
      unmovableCount?: number;
      state?: CareDeskState;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Could not reassign booked patients.');
    }
    if (data.state) setState(data.state);
    return {
      reassignedCount: data.reassigned?.length ?? 0,
      unmovableCount: data.unmovableCount ?? 0,
    };
  };

  const handleAssignRedRoom = async (
    doctorId: string,
    caseNote?: string,
    draftId?: string
  ): Promise<{ assignment: NonNullable<CareDeskState['redRoomAssignments']>[number]; notifiedCount: number }> => {
    const res = await staffFetch('/api/red-room/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doctorId, caseNote, draftId }),
    });
    const data = await parseApiJson<{
      assignment?: NonNullable<CareDeskState['redRoomAssignments']>[number];
      notifiedCount?: number;
      state?: CareDeskState;
      error?: string;
    }>(res, 'Could not assign doctor to Red Room.');
    if (!res.ok || !data.assignment) {
      throw new Error(data.error || 'Could not assign doctor to Red Room.');
    }
    if (data.state) setState(data.state);
    return {
      assignment: data.assignment,
      notifiedCount: data.notifiedCount ?? 0,
    };
  };

  const handleRecommendRedRoom = async (payload: {
    department?: string;
    symptomText?: string;
  }): Promise<{
    resolvedDepartment: string | null;
    recommendedDoctor: HospitalDoctor | null;
    isFree: boolean;
    todayBookedCount: number;
    reason: string;
    usedFallbackDepartment: boolean;
  }> => {
    const res = await staffFetch('/api/red-room/recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseApiJson<{
      resolvedDepartment?: string | null;
      recommendedDoctor?: HospitalDoctor | null;
      isFree?: boolean;
      todayBookedCount?: number;
      reason?: string;
      usedFallbackDepartment?: boolean;
      error?: string;
    }>(res, 'Could not run AI auto-pick.');
    if (!res.ok) {
      throw new Error(data.error || 'Could not run AI auto-pick.');
    }
    return {
      resolvedDepartment: data.resolvedDepartment ?? null,
      recommendedDoctor: data.recommendedDoctor ?? null,
      isFree: Boolean(data.isFree),
      todayBookedCount: data.todayBookedCount ?? 0,
      reason: data.reason || '',
      usedFallbackDepartment: Boolean(data.usedFallbackDepartment),
    };
  };

  const handleDismissRedRoomDraft = async (draftId: string): Promise<void> => {
    const res = await staffFetch(`/api/red-room/drafts/${encodeURIComponent(draftId)}/dismiss`, {
      method: 'POST',
    });
    const data = await parseApiJson<{ state?: CareDeskState; error?: string }>(
      res,
      'Could not dismiss draft alert.'
    );
    if (!res.ok) {
      throw new Error(data.error || 'Could not dismiss draft alert.');
    }
    if (data.state) setState(data.state);
  };

  const handleCompleteRedRoom = async (
    doctorId: string
  ): Promise<{ nextPatientNotified: string | null; downstreamNotifiedCount: number }> => {
    const res = await staffFetch(`/api/red-room/${encodeURIComponent(doctorId)}/complete`, {
      method: 'POST',
    });
    const data = await parseApiJson<{
      nextPatientNotified?: string | null;
      downstreamNotifiedCount?: number;
      state?: CareDeskState;
      error?: string;
    }>(res, 'Could not clear doctor from Red Room.');
    if (!res.ok) {
      throw new Error(data.error || 'Could not clear doctor from Red Room.');
    }
    if (data.state) setState(data.state);
    return {
      nextPatientNotified: data.nextPatientNotified ?? null,
      downstreamNotifiedCount: data.downstreamNotifiedCount ?? 0,
    };
  };

  const handleShortDelayNotify = async (
    patientId: string,
    doctorName: string,
    delayMinutes = 10
  ): Promise<{ shiftedTime: string; deliveryStatus: string }> => {
    const res = await staffFetch(`/api/patients/${encodeURIComponent(patientId)}/short-delay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doctorName, delayMinutes }),
    });
    const data = (await res.json()) as {
      shiftedTime?: string;
      deliveryStatus?: string;
      state?: CareDeskState;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Could not send short delay alert.');
    }
    if (data.state) setState(data.state);
    return {
      shiftedTime: data.shiftedTime || 'shifted time',
      deliveryStatus: data.deliveryStatus || 'not_configured',
    };
  };

  const handleDeleteAudit = async (id: string) => {
    const res = await staffFetch(`/api/audit/${encodeURIComponent(id)}/delete`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Could not delete audit entry.');
    }
    if (data.state) setState(data.state);
  };

  const handleRestoreAudit = async (id: string) => {
    const res = await staffFetch(`/api/audit/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Could not restore audit entry.');
    }
    if (data.state) setState(data.state);
  };

  const handleDeleteWhatsappMessage = async (id: string) => {
    const res = await staffFetch(`/api/whatsapp/messages/${encodeURIComponent(id)}/delete`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Could not delete WhatsApp message.');
    }
    if (data.state) setState(data.state);
  };

  const handleRestoreWhatsappMessage = async (id: string) => {
    const res = await staffFetch(`/api/whatsapp/messages/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Could not restore WhatsApp message.');
    }
    if (data.state) setState(data.state);
  };

  const handleDeleteCall = async (id: string) => {
    const res = await staffFetch(`/api/calls/${encodeURIComponent(id)}/delete`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Could not move call to Restored Bin.');
    }
    if (data.state) {
      setState(data.state);
      if (selectedCallId === id) {
        setSelectedCallId(data.state.calls[0]?.id ?? '');
      }
    }
  };

  const handleRestoreCall = async (id: string) => {
    const res = await staffFetch(`/api/calls/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    });
    const data = (await res.json()) as { state?: CareDeskState; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Could not restore call.');
    }
    if (data.state) {
      setState(data.state);
      setSelectedCallId(id);
    }
  };

  const handleRunEvals = async (
    scenarioId?: string,
    customPrompt?: string,
    onlyFailed?: boolean
  ): Promise<EvalScenario[]> => {
    const res = await staffFetch('/api/evals/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenarioId, customPrompt, onlyFailed }),
    });
    const data = (await res.json()) as {
      results?: EvalScenario[];
      state?: CareDeskState;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Eval execution failed');
    }
    if (data.state) {
      setState(data.state);
    }
    return data.results ?? [];
  };

  const handleSaveSettings = async (updated: Partial<HospitalSettings>) => {
    const res = await staffFetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated),
    });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
    }
  };

  const handleDedupDecision = async (
    sourcePatientId: string,
    targetPatientId: string,
    decision: 'merge' | 'keep_separate'
  ) => {
    const res = await staffFetch(`/api/patients/${encodeURIComponent(sourcePatientId)}/dedup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetPatientId, decision }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      mergedIntoPatientId?: string;
      state?: CareDeskState;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Could not complete duplicate review');
    }
    if (data.state) {
      setState(data.state);
      if (decision === 'merge' && data.mergedIntoPatientId) {
        setSelectedPatientId(data.mergedIntoPatientId);
      }
    }
  };

  const handleResetDemo = async () => {
    const res = await staffFetch('/api/demo/reset', { method: 'POST' });
    const data = (await res.json()) as { state?: CareDeskState };
    if (res.ok && data.state) {
      setState(data.state);
      setSelectedCallId('call-rohan');
      setSelectedPatientId('pat-priya');
    }
  };

  const handleCreateNewCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingCall(true);
    try {
      const res = await staffFetch('/api/calls/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientName: newCallerName,
          age: Number(newCallerAge) || 28,
          phone: newCallerPhone,
          language: newCallerLang,
          department: newCallerDept,
          origin: 'demo_simulator',
        }),
      });
      const data = (await res.json()) as { call?: { id: string }; state?: CareDeskState };
      if (res.ok && data.state && data.call) {
        setState(data.state);
        setSelectedCallId(data.call.id);
        setActiveTab('live_calls');
        setNewCallModalOpen(false);
      }
    } finally {
      setCreatingCall(false);
    }
  };

  const launchDemoPreset = async (preset: {
    name: string;
    age: number;
    lang: CallLanguage;
    dept: string;
    firstUtterance: string;
  }) => {
    setCreatingCall(true);
    try {
      const createRes = await staffFetch('/api/calls/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientName: preset.name,
          age: preset.age,
          language: preset.lang,
          department: preset.dept,
          origin: 'demo_simulator',
        }),
      });
      const created = (await createRes.json()) as { call?: { id: string }; state?: CareDeskState };
      if (createRes.ok && created.call && created.state) {
        setState(created.state);
        setSelectedCallId(created.call.id);
        setActiveTab('live_calls');
        setNewCallModalOpen(false);
        await handleSendTurn(created.call.id, preset.firstUtterance, {
          preferredLanguage: preset.lang,
        });
      }
    } finally {
      setCreatingCall(false);
    }
  };

  if (viewMode === 'patient') {
    return <PatientCallPortal onExitToStaff={() => switchMode(staffToken ? 'staff' : 'gate')} />;
  }

  if (viewMode === 'gate' || !staffToken) {
    return (
      <EntryGate
        onSelectPatient={() => switchMode('patient')}
        onStaffAuthenticated={(token, provider = 'passcode') => {
          setAuthProvider(provider);
          setStaffToken(token);
          try {
            if (provider === 'passcode') {
              sessionStorage.setItem('caredesk_staff_token', token);
            } else {
              sessionStorage.removeItem('caredesk_staff_token');
            }
          } catch {
            // ignore
          }
          switchMode('staff');
        }}
      />
    );
  }

  if (loading) {
    return (
      <div className="h-screen w-screen bg-[#0B0F14] flex items-center justify-center">
        <div className="space-y-3 text-center">
          <div className="w-8 h-8 rounded-full border-2 border-[#14B8A6] border-t-transparent animate-spin mx-auto" />
          <div className="text-xs text-[#94A3B8]">Initializing CareDesk Live Console...</div>
        </div>
      </div>
    );
  }

  if (loadError || !state) {
    return (
      <div className="h-screen w-screen bg-[#0B0F14] flex items-center justify-center p-6">
        <div className="max-w-md rounded-xl bg-[#111720] border border-[#EF4444]/40 p-6 text-center space-y-3">
          <div className="font-display text-sm font-semibold text-[#FCA5A5]">
            Unable to load CareDesk Live Console
          </div>
          <p className="text-xs text-[#94A3B8]">{loadError ?? 'Unknown error'}</p>
          <button
            type="button"
            onClick={() => void fetchState()}
            className="px-4 py-2 rounded-lg bg-[#0D9488] text-white text-xs font-semibold cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const activeCall = state.calls.find((c) => c.id === selectedCallId) ?? state.calls[0];
  const activePatient =
    state.patients.find((p) => p.id === selectedPatientId) ?? state.patients[0];

  return (
    <div className="h-screen w-screen bg-[#0B0F14] text-[#E6EDF3] flex overflow-hidden">
      {/* Desktop Sidebar */}
      <div className="hidden md:flex h-full">
        <Sidebar
          activeTab={activeTab}
          onSelectTab={(tab) => setActiveTab(tab)}
          calls={state.calls}
          deletedCalls={state.deletedCalls ?? []}
          selectedCallId={activeCall?.id ?? ''}
          onSelectCall={(id) => setSelectedCallId(id)}
          onDeleteCall={handleDeleteCall}
          onRestoreCall={handleRestoreCall}
          patients={state.patients}
          selectedPatientId={activePatient?.id ?? ''}
          onSelectPatient={(id) => setSelectedPatientId(id)}
          handoffs={state.handoffs}
          redRoomAssignments={state.redRoomAssignments ?? []}
          redRoomDrafts={state.redRoomDrafts ?? []}
          onOpenNewCallModal={() => setNewCallModalOpen(true)}
          onOpenPatientView={() => switchMode('patient')}
          onSignOut={() => void handleSignOut()}
        />
      </div>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 md:hidden flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div className="h-full" onClick={(e) => e.stopPropagation()}>
            <Sidebar
              activeTab={activeTab}
              onSelectTab={(tab) => {
                setActiveTab(tab);
                setMobileMenuOpen(false);
              }}
              calls={state.calls}
              deletedCalls={state.deletedCalls ?? []}
              selectedCallId={activeCall?.id ?? ''}
              onSelectCall={(id) => {
                setSelectedCallId(id);
                setMobileMenuOpen(false);
              }}
              onDeleteCall={handleDeleteCall}
              onRestoreCall={handleRestoreCall}
              patients={state.patients}
              selectedPatientId={activePatient?.id ?? ''}
              onSelectPatient={(id) => {
                setSelectedPatientId(id);
                setMobileMenuOpen(false);
              }}
              handoffs={state.handoffs}
              redRoomAssignments={state.redRoomAssignments ?? []}
              redRoomDrafts={state.redRoomDrafts ?? []}
              onOpenNewCallModal={() => {
                setMobileMenuOpen(false);
                setNewCallModalOpen(true);
              }}
              onOpenPatientView={() => {
                setMobileMenuOpen(false);
                switchMode('patient');
              }}
              onSignOut={() => {
                setMobileMenuOpen(false);
                void handleSignOut();
              }}
            />
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <main className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Mobile Top Toggle */}
        <div className="md:hidden px-4 py-2.5 border-b border-[#1E293B] bg-[#0D1219] flex items-center justify-between">
          <span className="font-display text-sm font-semibold text-[#F1F5F9]">CareDesk Live</span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="p-1.5 rounded-lg bg-[#141B24] border border-[#1E293B] text-[#E2E8F0]"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>

        {/* Global Alert Banner: RED = Triage Nurse (Emergency) | ORANGE = Front Desk (Distress / Admin) */}
        {globalUrgentCalls.length > 0 && (
          <div
            className={`shrink-0 px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 ${
              hasRedAlert
                ? 'bg-[#3A1116] border-[#EF4444]/60'
                : 'bg-[#2E1F0B] border-[#F59E0B]/60'
            }`}
          >
            <div
              className={`flex items-center gap-2.5 min-w-0 text-xs ${
                hasRedAlert ? 'text-[#FEE2E2]' : 'text-[#FEF3C7]'
              }`}
            >
              {ringingCallsNow.length > 0 ? (
                <PhoneIncoming
                  className={`w-4 h-4 shrink-0 animate-pulse ${
                    ringingRedCalls.length > 0 ? 'text-[#FCA5A5]' : 'text-[#FCD34D]'
                  }`}
                />
              ) : (
                <ShieldAlert
                  className={`w-4 h-4 shrink-0 ${
                    hasRedAlert ? 'text-[#F87171]' : 'text-[#FBBF24]'
                  }`}
                />
              )}
              <div className="truncate">
                {ringingRedCalls.length > 0 ? (
                  <>
                    <strong className="font-semibold text-white">
                      RED · INCOMING NURSE CALL:
                    </strong>{' '}
                    {ringingRedCalls[0].patientName} (Clinical Emergency) is ringing right now
                    {ringingRedCalls.length > 1 ? ` (+${ringingRedCalls.length - 1} more)` : ''}
                  </>
                ) : ringingOrangeCalls.length > 0 ? (
                  <>
                    <strong className="font-semibold text-[#FEF3C7]">
                      ORANGE · INCOMING FRONT DESK CALL:
                    </strong>{' '}
                    {ringingOrangeCalls[0].patientName} is requesting human staff support
                    {unhandledRedCallsNow.length > 0
                      ? ` · ${unhandledRedCallsNow.length} RED nurse alert waiting`
                      : ''}
                  </>
                ) : unhandledRedCallsNow.length > 0 ? (
                  <>
                    <strong className="font-semibold text-white">
                      RED · TRIAGE NURSE ALERT (ESI-1):
                    </strong>{' '}
                    {unhandledRedCallsNow.map((c) => c.patientName).join(', ')} needs a Nurse
                    {unhandledOrangeCallsNow.length > 0
                      ? ` · ${unhandledOrangeCallsNow.length} ORANGE desk request`
                      : ''}
                  </>
                ) : (
                  <>
                    <strong className="font-semibold text-[#FEF3C7]">
                      ORANGE · FRONT DESK REQUEST:
                    </strong>{' '}
                    {unhandledOrangeCallsNow.map((c) => c.patientName).join(', ')} requested human staff support
                  </>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setAlertMuted((m) => !m)}
                title={alertMuted ? 'Unmute incoming call chime' : 'Mute incoming call chime'}
                className={`p-1.5 rounded-md bg-black/25 hover:bg-black/40 border cursor-pointer ${
                  hasRedAlert
                    ? 'border-[#EF4444]/40 text-[#FCA5A5]'
                    : 'border-[#F59E0B]/40 text-[#FCD34D]'
                }`}
              >
                {alertMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = globalUrgentCalls[0];
                  if (target) {
                    setDeskFocusCallId(target.id);
                    setSelectedCallId(target.id);
                  }
                  setActiveTab('handoffs');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  ringingRedCalls.length > 0
                    ? 'bg-[#DC2626] hover:bg-[#B91C1C] text-white animate-pulse'
                    : ringingOrangeCalls.length > 0
                    ? 'bg-[#D97706] hover:bg-[#B45309] text-white animate-pulse'
                    : hasRedAlert
                    ? 'bg-[#B91C1C] hover:bg-[#DC2626] text-white'
                    : 'bg-[#D97706] hover:bg-[#F59E0B] text-[#0B0F14]'
                }`}
              >
                {ringingRedCalls.length > 0
                  ? `Nurse: Answer ${ringingRedCalls[0].patientName.split(' ')[0]}`
                  : ringingOrangeCalls.length > 0
                  ? `Desk: Answer ${ringingOrangeCalls[0].patientName.split(' ')[0]}`
                  : unhandledRedCallsNow.length > 0
                  ? `Nurse: Open ${unhandledRedCallsNow[0].patientName.split(' ')[0]}`
                  : `Desk: Open ${unhandledOrangeCallsNow[0].patientName.split(' ')[0]}`}
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-hidden">
          {activeTab === 'live_calls' && activeCall && (
            <LiveCallsView
              call={activeCall}
              staffToken={staffToken}
              onSendTurn={handleSendTurn}
              onTakeover={handleTakeover}
              onChangeLanguage={handleChangeCallLanguage}
              onSendStaffMessage={handleSendStaffMessage}
              onHumanCallAction={handleHumanCallAction}
              onDispatchWhatsapp={handleDispatchWhatsapp}
              onWhatsappAction={handleWhatsappAction}
              onOpenHandoffsTab={() => setActiveTab('handoffs')}
            />
          )}

          {activeTab === 'whatsapp_bot' && (
            <WhatsAppBotView
              messages={state.whatsappMessages ?? []}
              deletedMessages={state.deletedWhatsappMessages ?? []}
              onDeleteMessage={handleDeleteWhatsappMessage}
              onRestoreMessage={handleRestoreWhatsappMessage}
              onRefreshState={fetchState}
              staffToken={staffToken}
            />
          )}

          {activeTab === 'doctors' && (
            <DoctorsRoomView
              doctors={state.doctors ?? []}
              slots={state.doctorSlots ?? []}
              patients={state.patients}
              calls={state.calls}
              handoffs={state.handoffs}
              waitlist={state.waitlist ?? []}
              doctorDelays={state.doctorDelays ?? {}}
              redRoomAssignments={state.redRoomAssignments ?? []}
              redRoomDrafts={state.redRoomDrafts ?? []}
              onAssignRedRoom={handleAssignRedRoom}
              onRecommendRedRoom={handleRecommendRedRoom}
              onDismissRedRoomDraft={handleDismissRedRoomDraft}
              onCompleteRedRoom={handleCompleteRedRoom}
              onAddDoctor={handleAddDoctor}
              onUpdateDoctor={handleUpdateDoctor}
              onReassignLeave={handleReassignLeave}
              onRemoveDoctor={handleRemoveDoctor}
              onAttendanceAction={handlePatientAttendance}
              onSetDoctorDelay={handleSetDoctorDelay}
              onNotifyShortDelay={handleShortDelayNotify}
              onSelectPatient={(id) => setSelectedPatientId(id)}
              onOpenPatientsTab={() => setActiveTab('patients')}
              onOpenHandoffsTab={() => setActiveTab('handoffs')}
              onOpenRedRoomTab={() => setActiveTab('red_room')}
            />
          )}

          {activeTab === 'red_room' && (
            <RedRoomView
              doctors={state.doctors ?? []}
              slots={state.doctorSlots ?? []}
              patients={state.patients}
              redRoomAssignments={state.redRoomAssignments ?? []}
              redRoomDrafts={state.redRoomDrafts ?? []}
              emergencyHistory={state.emergencyHistory ?? []}
              onAssignRedRoom={handleAssignRedRoom}
              onRecommendRedRoom={handleRecommendRedRoom}
              onDismissRedRoomDraft={handleDismissRedRoomDraft}
              onCompleteRedRoom={handleCompleteRedRoom}
              onOpenDoctorsRoom={() => setActiveTab('doctors')}
              onOpenStaffDesk={() => setActiveTab('handoffs')}
            />
          )}

          {activeTab === 'patients' && activePatient && (
            <PatientsView
              patient={activePatient}
              allPatients={state.patients}
              calls={state.calls}
              hospitalName={state.settings.hospitalName}
              branchName={state.settings.branchName}
              waitlist={state.waitlist ?? []}
              onWhatsappAction={handleWhatsappAction}
              onDedupDecision={handleDedupDecision}
              onSelectPatient={(id) => setSelectedPatientId(id)}
              onOpenDoctorsRoom={() => setActiveTab('doctors')}
            />
          )}

          {activeTab === 'handoffs' && (
            <HandoffsView
              handoffs={state.handoffs}
              calls={state.calls}
              auditLog={state.auditLog ?? []}
              deletedAuditLog={state.deletedAuditLog ?? []}
              onAcceptHandoff={handleAcceptHandoff}
              onCallbackHandoff={handleCallbackHandoff}
              onTakeoverCall={handleTakeover}
              onSendStaffMessage={handleSendStaffMessage}
              onHumanCallAction={handleHumanCallAction}
              onEscalateToNurse={handleEscalateToNurse}
              onDeleteAudit={handleDeleteAudit}
              onRestoreAudit={handleRestoreAudit}
              doctors={state.doctors ?? []}
              slots={state.doctorSlots ?? []}
              redRoomAssignments={state.redRoomAssignments ?? []}
              redRoomDrafts={state.redRoomDrafts ?? []}
              onAssignRedRoom={handleAssignRedRoom}
              onRecommendRedRoom={handleRecommendRedRoom}
              onDismissRedRoomDraft={handleDismissRedRoomDraft}
              onOpenRedRoomTab={() => setActiveTab('red_room')}
              staffToken={staffToken}
              focusCallId={deskFocusCallId}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView
              analytics={state.analytics}
              evalScenarios={state.evalScenarios}
              onRunEvals={handleRunEvals}
              calls={state.calls}
              patients={state.patients}
              handoffs={state.handoffs}
            />
          )}

          {activeTab === 'architecture' && <ArchitectureView />}

          {activeTab === 'settings' && (
            <SettingsView
              settings={state.settings}
              onSaveSettings={handleSaveSettings}
              onResetDemo={handleResetDemo}
              staffToken={staffToken}
            />
          )}
        </div>
      </main>

      {/* Simulate New Inbound Call Modal */}
      {newCallModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setNewCallModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  Launch Demo Journey (Simulator)
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  For judges &amp; staff testing — real callers use the isolated Patient Call View.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewCallModalOpen(false)}
                className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={creatingCall}
                onClick={() =>
                  void launchDemoPreset({
                    name: 'Karthik Rao',
                    age: 32,
                    lang: 'English',
                    dept: 'General Medicine',
                    firstUtterance:
                      'Hi, I am a new patient, my name is Karthik Rao, age 32. I have had fever since yesterday and want to book a General Medicine visit.',
                  })
                }
                className="p-2 rounded-lg bg-[#0D1219] hover:bg-[#141B24] border border-[#1E293B] text-left cursor-pointer disabled:opacity-50"
              >
                <div className="text-[11px] font-semibold text-[#5EEAD4]">1. New Patient</div>
                <div className="text-[10px] text-[#64748B]">Register &amp; book</div>
              </button>
              <button
                type="button"
                disabled={creatingCall}
                onClick={() =>
                  void launchDemoPreset({
                    name: 'Meera Nair',
                    age: 46,
                    lang: 'Hinglish',
                    dept: 'Endocrinology',
                    firstUtterance:
                      'Namaste ji, mujhe apna Endocrinology appointment traffic ki wajah se reschedule karna hai aur fasting prep notes bhi batayein.',
                  })
                }
                className="p-2 rounded-lg bg-[#0D1219] hover:bg-[#141B24] border border-[#1E293B] text-left cursor-pointer disabled:opacity-50"
              >
                <div className="text-[11px] font-semibold text-[#FBBF24]">2. Reschedule</div>
                <div className="text-[10px] text-[#64748B]">Hinglish + SOP</div>
              </button>
              <button
                type="button"
                disabled={creatingCall}
                onClick={() =>
                  void launchDemoPreset({
                    name: 'Vikram Singh',
                    age: 58,
                    lang: 'English',
                    dept: 'Cardiology',
                    firstUtterance:
                      'I have severe chest pain radiating to my left arm and shortness of breath since 15 minutes.',
                  })
                }
                className="p-2 rounded-lg bg-[#1D1114] hover:bg-[#2A1215] border border-[#EF4444]/40 text-left cursor-pointer disabled:opacity-50"
              >
                <div className="text-[11px] font-semibold text-[#FCA5A5]">3. Emergency</div>
                <div className="text-[10px] text-[#94A3B8]">ESI Level 1</div>
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateNewCall(e)} className="space-y-4 pt-2 border-t border-[#1E293B]">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 space-y-1.5">
                  <label className="block text-xs text-[#94A3B8]">Your Full Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Rohan Kumar"
                    value={newCallerName}
                    onChange={(e) => setNewCallerName(e.target.value)}
                    className="w-full bg-[#0D1219] border border-[#1E293B] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none focus:border-[#14B8A6]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs text-[#94A3B8]">Age</label>
                  <input
                    type="number"
                    min={1}
                    max={115}
                    required
                    value={newCallerAge}
                    onChange={(e) => setNewCallerAge(e.target.value)}
                    className="w-full bg-[#0D1219] border border-[#1E293B] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none focus:border-[#14B8A6]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs text-[#94A3B8]">
                  Your WhatsApp Number (for live booking card)
                </label>
                <input
                  type="tel"
                  placeholder="919876543210 (country code + number)"
                  value={newCallerPhone}
                  onChange={(e) => setNewCallerPhone(e.target.value)}
                  className="w-full bg-[#0D1219] border border-[#1E293B] rounded-lg px-3 py-2 font-mono-tabular text-sm text-[#F1F5F9] outline-none focus:border-[#14B8A6]"
                />
                <p className="text-[11px] text-[#64748B]">
                  Your number is masked in the dashboard &amp; audit log and used only to send your appointment confirmation on WhatsApp.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs text-[#94A3B8]">Voice Language</label>
                  <select
                    value={newCallerLang}
                    onChange={(e) => setNewCallerLang(e.target.value as CallLanguage)}
                    className="w-full bg-[#0D1219] border border-[#1E293B] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none"
                  >
                    <option value="English">English</option>
                    <option value="Hinglish">Hinglish</option>
                    <option value="Kannada">Kannada</option>
                    <option value="Hindi">Hindi</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-[#94A3B8]">Initial Department</label>
                  <select
                    value={newCallerDept}
                    onChange={(e) => setNewCallerDept(e.target.value)}
                    className="w-full bg-[#0D1219] border border-[#1E293B] rounded-lg px-3 py-2 text-sm text-[#F1F5F9] outline-none"
                  >
                    <option value="General Medicine">General Medicine</option>
                    <option value="Cardiology">Cardiology</option>
                    <option value="Orthopedics">Orthopedics</option>
                    <option value="Endocrinology">Endocrinology</option>
                    <option value="Ophthalmology">Ophthalmology</option>
                    <option value="General Surgery">General Surgery</option>
                    <option value="Obstetrics & Gynaecology">Obstetrics &amp; Gynaecology</option>
                    <option value="Pediatrics">Pediatrics</option>
                    <option value="ENT">ENT</option>
                    <option value="Nephrology">Nephrology</option>
                    <option value="Gastroenterology">Gastroenterology</option>
                    <option value="Neurosurgery">Neurosurgery</option>
                    <option value="Plastic Surgery">Plastic Surgery</option>
                    <option value="Vascular Surgery">Vascular Surgery</option>
                    <option value="Psychiatry">Psychiatry</option>
                    <option value="Dental">Dental</option>
                    <option value="Radiology & Diagnostics">Radiology &amp; Diagnostics</option>
                    <option value="Pathology">Pathology</option>
                    <option value="Dietetics">Dietetics</option>
                    <option value="Dermatology">Dermatology</option>
                    <option value="Neurology">Neurology</option>
                    <option value="Pulmonology">Pulmonology</option>
                    <option value="Urology">Urology</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewCallModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-[#161E29] text-xs font-medium text-[#CBD5E1] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCall}
                  className="px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] text-xs font-semibold text-white cursor-pointer"
                >
                  {creatingCall ? 'Connecting...' : 'Start Call with AI'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
