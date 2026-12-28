import React, { useState } from 'react';
import {
  PhoneCall,
  Users,
  Sparkles,
  BarChart3,
  Settings,
  Plus,
  Stethoscope,
  MessageSquare,
  Network,
  ExternalLink,
  LogOut,
  Search,
  CalendarClock,
  Trash2,
  ArchiveRestore,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type {
  LiveCall,
  NavTab,
  PatientRecord,
  RedRoomAssignment,
  RedRoomDraftAlert,
  TriageHandoff,
} from '../types/caredesk';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  calls: LiveCall[];
  deletedCalls?: LiveCall[];
  selectedCallId: string;
  onSelectCall: (callId: string) => void;
  patients: PatientRecord[];
  selectedPatientId: string;
  onSelectPatient: (patientId: string) => void;
  handoffs: TriageHandoff[];
  redRoomAssignments?: RedRoomAssignment[];
  redRoomDrafts?: RedRoomDraftAlert[];
  onOpenNewCallModal: () => void;
  onDeleteCall?: (callId: string) => Promise<void>;
  onRestoreCall?: (callId: string) => Promise<void>;
  onOpenPatientView?: () => void;
  onSignOut?: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
    .toString()
    .padStart(2, '0');
  const s = (sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  calls,
  deletedCalls = [],
  selectedCallId,
  onSelectCall,
  patients,
  selectedPatientId,
  onSelectPatient,
  handoffs,
  redRoomAssignments = [],
  redRoomDrafts = [],
  onOpenNewCallModal,
  onDeleteCall,
  onRestoreCall,
  onOpenPatientView,
  onSignOut,
}) => {
  const [patientFilter, setPatientFilter] = useState<'all' | 'dups'>('all');
  const [patientQuery, setPatientQuery] = useState('');
  const [showCallsBin, setShowCallsBin] = useState(false);
  const [callBinBusyId, setCallBinBusyId] = useState<string | null>(null);

  const pendingHandoffs = handoffs.filter((h) => h.status === 'pending');
  const ringingHumanCalls = calls.filter((c) => c.humanCallState === 'ringing');
  const urgentCallIds = new Set<string>([
    ...ringingHumanCalls.map((c) => c.id),
    ...pendingHandoffs.map((h) => h.callId),
    ...calls
      .filter((c) => (c.safetyStatus === 'red_flag' || c.statusTag === 'Escalated') && !c.takenOverByHuman)
      .map((c) => c.id),
  ]);
  const deskAlertCount = urgentCallIds.size;
  const hasActiveRing = ringingHumanCalls.length > 0;
  const hasRedUrgent = calls.some(
    (c) =>
      c.safetyStatus === 'red_flag' &&
      (c.humanCallState === 'ringing' || !c.takenOverByHuman)
  );
  const dupPatients = patients.filter((p) => (p.possibleDuplicateOf?.length ?? 0) > 0);
  const selectedPatient = patients.find((p) => p.id === selectedPatientId) ?? patients[0];

  const normalizedQuery = patientQuery.trim().toLowerCase();
  const filteredPatients = (patientFilter === 'dups' ? dupPatients : patients)
    .filter((p) => {
      if (!normalizedQuery) return true;
      return (
        p.name.toLowerCase().includes(normalizedQuery) ||
        p.uhid.toLowerCase().includes(normalizedQuery)
      );
    });
  const displayedPatients =
    patientFilter === 'dups'
      ? [...filteredPatients].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
      : filteredPatients;

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    badgeTone?: 'danger' | 'amber';
  }> = [
    { id: 'live_calls', label: 'Live Calls', icon: <PhoneCall className="w-4 h-4" /> },
    { id: 'whatsapp_bot', label: 'WhatsApp Bot', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'doctors', label: "Doctor's Room", icon: <CalendarClock className="w-4 h-4" /> },
    {
      id: 'red_room',
      label: 'Red Room',
      icon: <ShieldAlert className="w-4 h-4 text-[#EF4444]" />,
      badge:
        redRoomAssignments.length + redRoomDrafts.length > 0
          ? redRoomAssignments.length + redRoomDrafts.length
          : undefined,
      badgeTone: 'danger',
    },
    {
      id: 'patients',
      label: 'Patients',
      icon: <Users className="w-4 h-4" />,
      badge: dupPatients.length > 0 ? dupPatients.length : undefined,
      badgeTone: 'amber',
    },
    {
      id: 'handoffs',
      label: 'Staff Desk',
      icon: <Sparkles className="w-4 h-4" />,
      badge: deskAlertCount > 0 ? deskAlertCount : undefined,
      badgeTone: 'danger',
    },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'architecture', label: 'Architecture', icon: <Network className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  // Deduplicate Active Calls by patientId so returning callers show 1 clean row (with visit count)
  const visitCounts = new Map<string, number>();
  const latestCallByPatient = new Map<string, LiveCall>();
  for (const c of calls) {
    const key = c.patientId || c.id;
    visitCounts.set(key, (visitCounts.get(key) ?? 0) + 1);
    const existing = latestCallByPatient.get(key);
    if (!existing) {
      latestCallByPatient.set(key, c);
    } else if (c.safetyStatus === 'red_flag' && existing.safetyStatus !== 'red_flag') {
      latestCallByPatient.set(key, c);
    }
  }
  const uniqueCalls = Array.from(latestCallByPatient.values());
  const displayedCalls =
    activeTab === 'handoffs'
      ? [...uniqueCalls].sort((a, b) => (a.safetyStatus === 'red_flag' ? -1 : b.safetyStatus === 'red_flag' ? 1 : 0))
      : uniqueCalls;

  return (
    <aside className="w-64 shrink-0 bg-[#0D1219] border-r border-[#1E293B] flex flex-col h-full select-none">
      {/* Brand Lockup */}
      <div className="px-4 py-4 border-b border-[#1E293B] space-y-2.5">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#0D2E30] border border-[#14B8A6]/40 flex items-center justify-center text-[#2DD4BF] shrink-0">
            <Stethoscope className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-semibold text-[#F1F5F9] leading-tight truncate">
              CareDesk Live
            </div>
            <div className="text-xs text-[#94A3B8] truncate">Staff &amp; Supervisor</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenPatientView && (
            <button
              type="button"
              onClick={onOpenPatientView}
              className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0F292E] hover:bg-[#13383F] border border-[#14B8A6]/35 text-[11px] font-semibold text-[#5EEAD4] cursor-pointer whitespace-nowrap"
            >
              <span>Patient Call View</span>
            </button>
          )}
          <a
            href="/?mode=patient"
            target="_blank"
            rel="noopener noreferrer"
            title="Open isolated Patient Call view in a new tab"
            className="p-1.5 rounded-lg bg-[#141B24] hover:bg-[#1E293B] border border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              title="Lock Staff Console and sign out"
              className="p-1.5 rounded-lg bg-[#141B24] hover:bg-[#2A1215] border border-[#1E293B] hover:border-[#EF4444]/40 text-[#94A3B8] hover:text-[#FCA5A5] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Primary Navigation */}
      <nav className="p-3 space-y-1 border-b border-[#1E293B]" aria-label="Main navigation">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? item.id === 'handoffs' && pendingHandoffs.length > 0
                    ? 'bg-[#2A1215] text-[#FCA5A5] border border-[#EF4444]/40'
                    : 'bg-[#0F292E] text-[#5EEAD4] border border-[#14B8A6]/35'
                  : 'text-[#94A3B8] hover:text-[#E2E8F0] hover:bg-[#141B24] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span
                  className={`font-mono-tabular text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                    item.badgeTone === 'amber'
                      ? 'text-[#FDE68A] bg-[#F59E0B]/20 border border-[#F59E0B]/35'
                      : hasActiveRing && hasRedUrgent && item.id === 'handoffs'
                      ? 'text-white bg-[#DC2626] animate-pulse'
                      : hasActiveRing && item.id === 'handoffs'
                      ? 'text-[#0B0F14] bg-[#F59E0B] animate-pulse'
                      : hasRedUrgent && item.id === 'handoffs'
                      ? 'text-[#FCA5A5] bg-[#EF4444]/20 border border-[#EF4444]/35'
                      : 'text-[#FDE68A] bg-[#F59E0B]/20 border border-[#F59E0B]/35'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Contextual Lower Sidebar */}
      <div className="flex-1 overflow-y-auto p-3">
        {activeTab === 'patients' ? (
          <div className="space-y-3">
            <div className="px-1 text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
              Selected Patient
            </div>
            {selectedPatient && (
              <div className="p-3 rounded-lg bg-[#121821] border border-[#1E293B] space-y-1.5">
                <div className="font-display text-sm font-semibold text-[#F1F5F9]">
                  {selectedPatient.name}
                </div>
                <div className="font-mono-tabular text-xs text-[#94A3B8]">
                  UHID: {selectedPatient.uhid} · {selectedPatient.age} yrs
                </div>
                <div className="pt-1 text-xs font-medium text-[#34D399]">
                  {selectedPatient.journeyStatusLabel}
                </div>
              </div>
            )}

            <div className="pt-2 space-y-2">
              <div className="px-1 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                  All Patient Journeys
                </span>
                <span className="font-mono-tabular text-[11px] text-[#64748B]">
                  {displayedPatients.length}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#090D12] border border-[#1E293B]">
                <button
                  type="button"
                  onClick={() => setPatientFilter('all')}
                  className={`py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    patientFilter === 'all'
                      ? 'bg-[#141D28] text-[#F1F5F9]'
                      : 'text-[#64748B] hover:text-[#CBD5E1]'
                  }`}
                >
                  All ({patients.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPatientFilter('dups')}
                  className={`py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                    patientFilter === 'dups'
                      ? 'bg-[#281E10] text-[#FDE68A] border border-[#F59E0B]/40'
                      : dupPatients.length > 0
                      ? 'text-[#FBBF24] hover:bg-[#1C170F]'
                      : 'text-[#64748B] hover:text-[#CBD5E1]'
                  }`}
                >
                  Dup? ({dupPatients.length})
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={patientQuery}
                  onChange={(e) => setPatientQuery(e.target.value)}
                  placeholder="Search name or UHID..."
                  className="w-full bg-[#090D12] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] outline-none"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              {displayedPatients.length === 0 ? (
                <div className="px-3 py-4 text-center text-[11px] text-[#64748B]">
                  {patientFilter === 'dups'
                    ? 'No duplicate records waiting for review.'
                    : 'No matching patients found.'}
                </div>
              ) : (
                displayedPatients.map((pat) => {
                  const isSelected = pat.id === selectedPatient?.id;
                  return (
                    <button
                      key={pat.id}
                      type="button"
                      onClick={() => onSelectPatient(pat.id)}
                      className={`w-full text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#141D28] border-[#14B8A6]/40 text-[#F1F5F9]'
                          : 'bg-transparent border-transparent hover:bg-[#121821] text-[#94A3B8]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium truncate flex items-center gap-1.5">
                          <span className="truncate">{pat.name}</span>
                          {(pat.possibleDuplicateOf?.length ?? 0) > 0 && (
                            <span className="font-mono-tabular text-[9px] font-semibold text-[#FBBF24] bg-[#281E10] border border-[#F59E0B]/40 px-1 py-0.5 rounded uppercase shrink-0">
                              Dup?
                            </span>
                          )}
                        </span>
                        <span
                          className={`font-mono-tabular text-[11px] shrink-0 ${
                            pat.isTemporaryIdentity ? 'text-[#FBBF24]' : 'text-[#64748B]'
                          }`}
                        >
                          {pat.uhid}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                        {pat.languageBadge} · {pat.journeyStatusLabel}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="px-1 flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase truncate">
                {showCallsBin ? 'Restored Bin' : 'Active Calls'}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {!showCallsBin && (
                  pendingHandoffs.length > 0 && activeTab === 'handoffs' ? (
                    <span className="text-[11px] font-medium text-[#FCA5A5]">
                      {pendingHandoffs.length} Alert
                    </span>
                  ) : (
                    <span className="font-mono-tabular text-[11px] text-[#5EEAD4]">
                      {displayedCalls.length}
                    </span>
                  )
                )}
                <button
                  type="button"
                  onClick={() => setShowCallsBin((v) => !v)}
                  title={showCallsBin ? 'Back to Active Calls' : `Restored Bin (${deletedCalls.length})`}
                  className={`flex items-center gap-1 px-1.5 py-1 rounded border text-[10px] font-semibold transition-colors cursor-pointer ${
                    showCallsBin
                      ? 'bg-[#0F292E] border-[#14B8A6]/45 text-[#5EEAD4]'
                      : 'bg-[#141D28] hover:bg-[#1E293B] border-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <ArchiveRestore className="w-3 h-3" />
                  <span>{deletedCalls.length}</span>
                </button>
                {!showCallsBin && (
                  <button
                    type="button"
                    onClick={onOpenNewCallModal}
                    title="Simulate new inbound patient call"
                    className="p-1 rounded bg-[#141D28] hover:bg-[#1E293B] text-[#94A3B8] hover:text-[#F1F5F9] border border-[#1E293B] transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {showCallsBin ? (
              <div className="space-y-1.5">
                {deletedCalls.length === 0 ? (
                  <div className="px-3 py-5 text-center text-[11px] text-[#64748B] rounded-lg border border-[#1E293B] bg-[#0D1219]">
                    Restored Bin is empty. Deleted calls stay safely here for recovery.
                  </div>
                ) : (
                  deletedCalls.map((call) => (
                    <div
                      key={call.id}
                      className="px-3 py-2.5 rounded-lg border border-[#1E293B] bg-[#0D1219] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#CBD5E1] truncate">
                          {call.patientName}
                        </div>
                        <div className="text-[10px] text-[#64748B] truncate">
                          {call.language} · {call.departmentTag}
                        </div>
                      </div>
                      {onRestoreCall && (
                        <button
                          type="button"
                          disabled={callBinBusyId === call.id}
                          onClick={async () => {
                            setCallBinBusyId(call.id);
                            try {
                              await onRestoreCall(call.id);
                            } finally {
                              setCallBinBusyId(null);
                            }
                          }}
                          title="Restore call"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0F292E] hover:bg-[#13383F] border border-[#14B8A6]/45 text-[10px] font-semibold text-[#5EEAD4] cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                {displayedCalls.map((call) => {
                  const isSelected = call.id === selectedCallId;
                  const isRedFlag = call.safetyStatus === 'red_flag';
                  return (
                    <div
                      key={call.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        onSelectCall(call.id);
                        if (activeTab !== 'live_calls' && activeTab !== 'handoffs') {
                          onSelectTab(isRedFlag ? 'handoffs' : 'live_calls');
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectCall(call.id);
                        }
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                        isRedFlag
                          ? isSelected
                            ? 'bg-[#2A1215] border-[#EF4444]/60'
                            : 'bg-[#1D1114] border-[#EF4444]/30 hover:border-[#EF4444]/50'
                          : isSelected
                          ? 'bg-[#13222B] border-[#14B8A6]/45'
                          : 'bg-[#10161E] border-[#1E293B] hover:border-[#334155]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#F1F5F9] truncate flex items-center gap-1.5">
                          <span className="truncate">{call.patientName}</span>
                          {call.origin === 'patient_portal' && (
                            <span className="font-mono-tabular text-[9px] font-semibold text-[#34D399] bg-[#0C261D] border border-[#10B981]/40 px-1 py-0.5 rounded uppercase shrink-0">
                              Live
                            </span>
                          )}
                          {(visitCounts.get(call.patientId || call.id) ?? 1) > 1 && (
                            <span className="font-mono-tabular text-[9px] text-[#94A3B8] shrink-0">
                              ×{visitCounts.get(call.patientId || call.id)}
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`font-mono-tabular text-[11px] ${
                              isRedFlag ? 'text-[#FCA5A5]' : 'text-[#5EEAD4]'
                            }`}
                          >
                            {formatDuration(call.durationSec)}
                          </span>
                          {onDeleteCall && (
                            <button
                              type="button"
                              disabled={callBinBusyId === call.id}
                              title="Move to Restored Bin"
                              aria-label={`Delete ${call.patientName} call to Restored Bin`}
                              onClick={async (e) => {
                                e.stopPropagation();
                                setCallBinBusyId(call.id);
                                try {
                                  await onDeleteCall(call.id);
                                } finally {
                                  setCallBinBusyId(null);
                                }
                              }}
                              className="p-0.5 rounded text-[#64748B] hover:text-[#FCA5A5] hover:bg-[#2A1215] cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1 text-[11px]">
                        <span className="text-[#94A3B8]">{call.language}</span>
                        <span
                          className={`truncate font-medium ${
                            isRedFlag
                              ? 'text-[#F87171]'
                              : call.statusTag === 'Booked'
                              ? 'text-[#34D399]'
                              : 'text-[#94A3B8]'
                          }`}
                        >
                          {call.departmentTag}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
