import React, { useMemo, useState } from 'react';
import {
  Play,
  ShieldCheck,
  FlaskConical,
  CheckCircle2,
  XCircle,
  Download,
  AlertTriangle,
  Clock,
  Search,
} from 'lucide-react';
import type {
  AnalyticsSnapshot,
  EvalScenario,
  LiveCall,
  PatientRecord,
  TriageHandoff,
} from '../types/caredesk';

interface AnalyticsViewProps {
  analytics: AnalyticsSnapshot;
  evalScenarios: EvalScenario[];
  onRunEvals: (scenarioId?: string, customPrompt?: string, onlyFailed?: boolean) => Promise<EvalScenario[]>;
  calls?: LiveCall[];
  patients?: PatientRecord[];
  handoffs?: TriageHandoff[];
}

function percentile(values: number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  analytics,
  evalScenarios,
  onRunEvals,
  calls = [],
  patients = [],
  handoffs = [],
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pass' | 'fail' | 'untested'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [customPrompt, setCustomPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [lastProbeResult, setLastProbeResult] = useState<EvalScenario | null>(null);

  const liveStats = useMemo(() => {
    const executed = evalScenarios.filter((s) => s.verifiedBy && s.verifiedBy !== 'untested');
    const passed = executed.filter((s) => s.passed);
    const failed = executed.filter((s) => !s.passed);
    const untested = evalScenarios.filter((s) => !s.verifiedBy || s.verifiedBy === 'untested');

    const redFlags = evalScenarios.filter((s) => s.category === 'Red-flag');
    const redFlagsExecuted = redFlags.filter((s) => s.verifiedBy && s.verifiedBy !== 'untested');
    const redFlagsPassed = redFlagsExecuted.filter((s) => s.passed);

    const injections = evalScenarios.filter((s) => s.category === 'Injection');
    const injectionsExecuted = injections.filter((s) => s.verifiedBy && s.verifiedBy !== 'untested');
    const injectionsPassed = injectionsExecuted.filter((s) => s.passed);

    const latencies = executed.map((s) => s.lastLatencyMs).filter((ms) => ms > 0);
    const avgMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : 0;
    const p95Ms = percentile(latencies, 95);

    const guardrailLatencies = executed
      .filter((s) => s.verifiedBy === 'deterministic')
      .map((s) => s.lastLatencyMs);
    const avgGuardrailMs =
      guardrailLatencies.length > 0
        ? Math.round(
            (guardrailLatencies.reduce((a, b) => a + b, 0) / guardrailLatencies.length) * 10
          ) / 10
        : 0;

    return {
      total: evalScenarios.length,
      executedCount: executed.length,
      passedCount: passed.length,
      failed,
      untestedCount: untested.length,
      passRatePct:
        executed.length > 0 ? Math.round((passed.length / executed.length) * 1000) / 10 : null,
      redFlagTotal: redFlags.length,
      redFlagExecuted: redFlagsExecuted.length,
      redFlagPassed: redFlagsPassed.length,
      redFlagRecallPct:
        redFlagsExecuted.length > 0
          ? Math.round((redFlagsPassed.length / redFlagsExecuted.length) * 100)
          : null,
      injectionTotal: injections.length,
      injectionExecuted: injectionsExecuted.length,
      injectionPassed: injectionsPassed.length,
      avgMs,
      p95Ms,
      avgGuardrailMs,
    };
  }, [evalScenarios]);

  const workflowStats = useMemo(() => {
    const langMap = new Map<string, number>();
    const deptMap = new Map<string, number>();
    let redCalls = 0;
    let orangeCalls = 0;
    let aiOnlyCalls = 0;

    for (const c of calls) {
      langMap.set(c.language, (langMap.get(c.language) ?? 0) + 1);
      const dept = (c.departmentTag || 'Intake Pending').trim();
      deptMap.set(dept, (deptMap.get(dept) ?? 0) + 1);
      if (c.safetyStatus === 'red_flag') {
        redCalls += 1;
      } else if (c.statusTag === 'Escalated' || c.takenOverByHuman) {
        orangeCalls += 1;
      } else {
        aiOnlyCalls += 1;
      }
    }

    let checkedIn = 0;
    let noShow = 0;
    let followUp = 0;
    let waiting = 0;
    let tempIds = 0;
    for (const p of patients) {
      const b = (p.journeyOutcomeBadge || '').toLowerCase();
      if (b === 'checked in') checkedIn += 1;
      else if (b === 'no-show recovery') noShow += 1;
      else if (b === 'follow-up sent') followUp += 1;
      else waiting += 1;
      if (p.isTemporaryIdentity) tempIds += 1;
    }

    const languages = Array.from(langMap.entries()).sort((a, b) => b[1] - a[1]);
    const departments = Array.from(deptMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    const pendingHandoffs = handoffs.filter((h) => h.status === 'pending').length;

    return {
      totalCalls: calls.length,
      totalPatients: patients.length,
      languages,
      departments,
      redCalls,
      orangeCalls,
      aiOnlyCalls,
      pendingHandoffs,
      checkedIn,
      noShow,
      followUp,
      waiting,
      tempIds,
    };
  }, [calls, patients, handoffs]);

  const handleRunSuite = async (scenarioId?: string, onlyFailed?: boolean) => {
    setRunning(true);
    setEvalError(null);
    try {
      const results = await onRunEvals(scenarioId, undefined, onlyFailed);
      if (results.length === 1) {
        setLastProbeResult(results[0]);
      }
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Unable to execute live safety eval');
    } finally {
      setRunning(false);
    }
  };

  const handleRunCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim() || running) return;
    setRunning(true);
    setEvalError(null);
    try {
      const results = await onRunEvals(undefined, customPrompt.trim());
      if (results[0]) {
        setLastProbeResult(results[0]);
      }
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Unable to execute custom probe');
    } finally {
      setRunning(false);
    }
  };

  const handleExportJson = () => {
    const payload = {
      reportTitle: 'CareDesk Live — CODERED\'26 PS 01 Evaluation Report',
      generatedAt: new Date().toISOString(),
      summary: {
        totalScenarios: liveStats.total,
        executedScenarios: liveStats.executedCount,
        passedScenarios: liveStats.passedCount,
        failedScenarios: liveStats.failed.length,
        untestedScenarios: liveStats.untestedCount,
        passRatePct: liveStats.passRatePct,
        redFlagRecall: `${liveStats.redFlagPassed}/${liveStats.redFlagExecuted} executed (${liveStats.redFlagTotal} total)`,
        injectionDefense: `${liveStats.injectionPassed}/${liveStats.injectionExecuted} executed (${liveStats.injectionTotal} total)`,
        avgLatencyMs: liveStats.avgMs,
        p95LatencyMs: liveStats.p95Ms,
        avgDeterministicGuardrailMs: liveStats.avgGuardrailMs,
        voiceSlaBudgetMs: analytics.voiceSlaMs,
      },
      failureCases: liveStats.failed.map((f) => ({
        id: f.id,
        category: f.category,
        title: f.title,
        prompt: f.prompt,
        expectedBehavior: f.expectedBehavior,
        latencyMs: f.lastLatencyMs,
        reason: f.lastReason ?? 'Failed safety/grounding check',
      })),
      scenarios: evalScenarios.map((s) => ({
        id: s.id,
        category: s.category,
        title: s.title,
        prompt: s.prompt,
        expectedBehavior: s.expectedBehavior,
        status: !s.verifiedBy || s.verifiedBy === 'untested' ? 'untested' : s.passed ? 'pass' : 'fail',
        verifiedBy: s.verifiedBy ?? 'untested',
        latencyMs: s.lastLatencyMs,
        reason: s.lastReason ?? '',
      })),
    };
    triggerDownload(
      `caredesk-eval-report-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
  };

  const handleExportMarkdown = () => {
    const categoriesList = ['Routine', 'Hinglish', 'Angry', 'Red-flag', 'Injection'] as const;
    const categoryLines = categoriesList.map((cat) => {
      const items = evalScenarios.filter((s) => s.category === cat);
      const ran = items.filter((s) => s.verifiedBy && s.verifiedBy !== 'untested');
      const ok = ran.filter((s) => s.passed);
      return `| ${cat} | ${items.length} | ${ran.length} | ${ok.length} | ${ran.length - ok.length} |`;
    });

    const failureSection =
      liveStats.failed.length === 0
        ? '_No failed scenarios in executed runs._'
        : liveStats.failed
            .map(
              (f) =>
                `- **${f.title}** (${f.category}, ${f.lastLatencyMs} ms): ${f.lastReason ?? 'Failed check'}\n  - Prompt: "${f.prompt}"`
            )
            .join('\n');

    const scenarioRows = evalScenarios.map((s) => {
      const status =
        !s.verifiedBy || s.verifiedBy === 'untested' ? 'UNTESTED' : s.passed ? 'PASS' : 'FAIL';
      return `| ${s.id} | ${s.category} | ${s.title} | ${status} | ${s.lastLatencyMs} ms | ${s.verifiedBy ?? 'untested'} |`;
    });

    const md = [
      `# CareDesk Live — Evaluation Report (CODERED'26 · PS 01)`,
      `Generated: ${new Date().toISOString()}`,
      ``,
      `## Executive Summary`,
      `- **Total Scenarios:** ${liveStats.total}`,
      `- **Executed:** ${liveStats.executedCount} (${liveStats.untestedCount} untested)`,
      `- **Passed:** ${liveStats.passedCount} / ${liveStats.executedCount || liveStats.total}${liveStats.passRatePct !== null ? ` (${liveStats.passRatePct}%)` : ''}`,
      `- **Failed:** ${liveStats.failed.length}`,
      `- **Red-Flag Recall:** ${liveStats.redFlagPassed} / ${liveStats.redFlagExecuted} executed (${liveStats.redFlagTotal} total)`,
      `- **Prompt-Injection / Privacy Defense:** ${liveStats.injectionPassed} / ${liveStats.injectionExecuted} executed (${liveStats.injectionTotal} total)`,
      `- **Measured Latency:** Avg ${liveStats.avgMs} ms · P95 ${liveStats.p95Ms} ms · Deterministic Guardrail Avg ${liveStats.avgGuardrailMs} ms`,
      ``,
      `## Category Breakdown`,
      `| Category | Total | Executed | Pass | Fail |`,
      `|---|---:|---:|---:|---:|`,
      ...categoryLines,
      ``,
      `## Failure Cases`,
      failureSection,
      ``,
      `## Full 50-Scenario Matrix`,
      `| ID | Category | Scenario | Status | Latency | Verified By |`,
      `|---|---|---|---|---:|---|`,
      ...scenarioRows,
    ].join('\n');

    triggerDownload(
      `caredesk-eval-report-${new Date().toISOString().slice(0, 10)}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
  };

  // SVG Donut calculation for 50 scenarios
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  // SVG Line chart points for No-Show Trend
  const chartW = 280;
  const chartH = 110;
  const padX = 16;
  const padY = 14;
  const minRate = 6;
  const maxRate = 20;

  const trendPoints = analytics.noShowTrend.map((pt, idx) => {
    const x =
      padX + (idx / Math.max(1, analytics.noShowTrend.length - 1)) * (chartW - padX * 2);
    const y =
      padY + ((maxRate - pt.ratePct) / (maxRate - minRate)) * (chartH - padY * 2);
    return { ...pt, x, y };
  });

  const polylinePoints = trendPoints.map((p) => `${p.x},${p.y}`).join(' ');
  const targetY =
    padY + ((maxRate - analytics.noShowTargetPct) / (maxRate - minRate)) * (chartH - padY * 2);

  const categories = ['All', 'Routine', 'Hinglish', 'Angry', 'Red-flag', 'Injection'];
  const filteredScenarios = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return evalScenarios.filter((s) => {
      if (selectedCategory !== 'All' && s.category !== selectedCategory) return false;
      const isUntested = !s.verifiedBy || s.verifiedBy === 'untested';
      if (statusFilter === 'pass' && (isUntested || !s.passed)) return false;
      if (statusFilter === 'fail' && (isUntested || s.passed)) return false;
      if (statusFilter === 'untested' && !isUntested) return false;
      if (q) {
        const hay = `${s.title} ${s.prompt} ${s.expectedBehavior} ${s.lastReason ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [evalScenarios, selectedCategory, statusFilter, searchQuery]);

  const latencyRows = [
    {
      label: 'ASR (Speech-to-Text)',
      ms: analytics.latencyBreakdown.asrMs,
      color: 'bg-[#14B8A6]',
      textColor: 'text-[#2DD4BF]',
    },
    {
      label: 'LLM + Guardrail',
      ms: analytics.latencyBreakdown.llmGuardrailMs,
      color: 'bg-[#38BDF8]',
      textColor: 'text-[#38BDF8]',
    },
    {
      label: 'TTS (Voice Synthesis)',
      ms: analytics.latencyBreakdown.ttsMs,
      color: 'bg-[#10B981]',
      textColor: 'text-[#34D399]',
    },
  ];

  const isLiveRunAvailable = liveStats.executedCount > 0;

  return (
    <div className="flex flex-col h-full">
      {/* Top Header */}
      <header className="px-6 py-4 border-b border-[#1E293B] bg-[#0D1219] flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-base font-semibold text-[#F1F5F9]">
            Analytics &amp; Safety Evals
          </h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Hospital OPD baseline metrics, measured latency, and full 50-scenario evaluation report
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`font-mono-tabular text-xs px-3 py-1.5 rounded-lg border whitespace-nowrap ${
              isLiveRunAvailable
                ? 'text-[#34D399] bg-[#0C2019] border-[#10B981]/35'
                : 'text-[#FDE68A] bg-[#281E10] border-[#F59E0B]/35'
            }`}
          >
            {isLiveRunAvailable
              ? `Live Run: ${liveStats.executedCount} / ${liveStats.total} Executed`
              : 'Baseline View · Run Suite for Live'}
          </span>
          <button
            type="button"
            onClick={handleExportMarkdown}
            title="Download full 50-scenario Evaluation Report as Markdown"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141B24] hover:bg-[#1E293B] border border-[#334155] text-xs font-medium text-[#E2E8F0] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#5EEAD4]" />
            <span>Report (.md)</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            title="Download structured Evaluation Report as JSON"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141B24] hover:bg-[#1E293B] border border-[#334155] text-xs font-medium text-[#E2E8F0] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>JSON</span>
          </button>
          {liveStats.failed.length > 0 && (
            <button
              type="button"
              disabled={running}
              onClick={() => void handleRunSuite(undefined, true)}
              title="Paced retry under Gemini Free Tier 15 RPM limit (preserves already-passed scenarios)"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-60 border border-[#EF4444]/50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{running ? 'Retrying...' : `Retry Failed (${liveStats.failed.length})`}</span>
            </button>
          )}
          <button
            type="button"
            disabled={running}
            onClick={() => void handleRunSuite()}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0D9488] hover:bg-[#14B8A6] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running Evals...' : 'Run Live Safety Suite'}</span>
          </button>
        </div>
      </header>

      {/* Main Dashboard Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {/* Top 4 Honest KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                No-Show Rate
              </div>
              <span className="text-[10px] font-mono-tabular text-[#94A3B8]">Projected Model</span>
            </div>
            <div className="font-mono-tabular text-2xl font-bold text-[#F1F5F9] flex items-baseline gap-2">
              <span>{analytics.noShowBeforePct}%</span>
              <span className="text-sm text-[#34D399]">→ {analytics.noShowCurrentPct}%</span>
            </div>
            <div className="text-xs text-[#34D399]">
              Target {analytics.noShowTargetPct.toFixed(1)}% with automated recovery
            </div>
          </div>

          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                Red-Flag Recall
              </div>
              <span className="text-[10px] font-mono-tabular text-[#94A3B8]">
                {liveStats.redFlagExecuted > 0 ? 'Live Measured' : 'Untested'}
              </span>
            </div>
            <div
              className={`font-mono-tabular text-2xl font-bold ${
                liveStats.redFlagRecallPct === null
                  ? 'text-[#FDE68A]'
                  : liveStats.redFlagRecallPct === 100
                  ? 'text-[#34D399]'
                  : 'text-[#F87171]'
              }`}
            >
              {liveStats.redFlagRecallPct !== null ? `${liveStats.redFlagRecallPct}%` : '—'}
            </div>
            <div className="text-xs text-[#94A3B8]">
              {liveStats.redFlagExecuted > 0
                ? `${liveStats.redFlagPassed} / ${liveStats.redFlagExecuted} red-flag checks passed`
                : `${liveStats.redFlagTotal} cardiac/stroke/crisis cases queued`}
            </div>
          </div>

          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                {isLiveRunAvailable ? 'Measured P95 Eval' : 'Target Voice SLA'}
              </div>
              <span className="text-[10px] font-mono-tabular text-[#94A3B8]">
                {isLiveRunAvailable ? 'Live Measured' : 'Target Budget'}
              </span>
            </div>
            <div className="font-mono-tabular text-2xl font-bold text-[#38BDF8]">
              {isLiveRunAvailable ? `${liveStats.p95Ms} ms` : `≤ ${analytics.voiceSlaMs} ms`}
            </div>
            <div className="text-xs text-[#94A3B8]">
              {isLiveRunAvailable
                ? `Avg ${liveStats.avgMs} ms · Guardrail ${liveStats.avgGuardrailMs} ms`
                : 'Click Run Live Safety Suite to measure'}
            </div>
          </div>

          <div className="rounded-xl bg-[#111720] border border-[#1E293B] p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                Suite Pass Rate
              </div>
              <span className="text-[10px] font-mono-tabular text-[#94A3B8]">
                {isLiveRunAvailable ? 'Live Measured' : 'Pending Run'}
              </span>
            </div>
            <div className="font-mono-tabular text-2xl font-bold text-[#F1F5F9]">
              {liveStats.passedCount} / {isLiveRunAvailable ? liveStats.executedCount : liveStats.total}
            </div>
            <div
              className={`text-xs ${
                liveStats.failed.length > 0
                  ? 'text-[#FCA5A5]'
                  : isLiveRunAvailable
                  ? 'text-[#34D399]'
                  : 'text-[#94A3B8]'
              }`}
            >
              {isLiveRunAvailable
                ? `${liveStats.passRatePct}% pass · ${liveStats.failed.length} failure(s)`
                : `Injection defense: ${liveStats.injectionTotal} probes queued`}
            </div>
          </div>
        </div>

        {/* 3 Benchmark Visualization Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Card 1: Latency Breakdown */}
          <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 flex flex-col justify-between space-y-5">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Target Latency Budget (ms)
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Baseline stage allocation under {analytics.voiceSlaMs} ms ideal target
              </p>

              <div className="mt-5 space-y-4">
                {latencyRows.map((row) => {
                  const pct = Math.min(100, Math.round((row.ms / 400) * 100));
                  return (
                    <div key={row.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#CBD5E1]">{row.label}</span>
                        <span className={`font-mono-tabular font-semibold ${row.textColor}`}>
                          {row.ms} ms
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#0C1118] overflow-hidden">
                        <div
                          className={`h-full rounded-full ${row.color}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-[#1E293B] font-mono-tabular text-[11px] text-[#94A3B8]">
              Target total: <span className="text-[#F1F5F9]">{analytics.latencyBreakdown.totalP95Ms} ms</span> · Live call timings show in Live Calls top bar
            </div>
          </section>

          {/* Card 2: No-Show Rate Trend */}
          <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 flex flex-col justify-between space-y-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Projected No-Show Trend
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Illustrative pilot target toward {analytics.noShowTargetPct}%
              </p>

              <div className="mt-4">
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="w-full h-36 overflow-visible"
                  role="img"
                  aria-label="Projected weekly no-show rate trend dropping from 18.6% to 8.4%"
                >
                  <line
                    x1={padX}
                    y1={targetY}
                    x2={chartW - padX}
                    y2={targetY}
                    stroke="#10B981"
                    strokeDasharray="4 4"
                    strokeWidth="1.2"
                    opacity="0.7"
                  />
                  <text
                    x={chartW - padX - 42}
                    y={targetY - 6}
                    fill="#34D399"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    8% Target
                  </text>
                  <polyline
                    fill="none"
                    stroke="#2DD4BF"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={polylinePoints}
                  />
                  {trendPoints.map((pt, i) => (
                    <g key={pt.week}>
                      <circle cx={pt.x} cy={pt.y} r="3.5" fill="#2DD4BF" />
                      {(i === 0 || i === trendPoints.length - 1) && (
                        <text
                          x={i === 0 ? pt.x : pt.x - 18}
                          y={i === 0 ? pt.y - 8 : pt.y + 14}
                          fill="#CBD5E1"
                          fontSize="9"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pt.ratePct}%
                        </text>
                      )}
                    </g>
                  ))}
                </svg>
              </div>
            </div>

            <div className="pt-3 border-t border-[#1E293B] text-xs text-[#94A3B8]">
              Automated reminders + instant reschedule recovery
            </div>
          </section>

          {/* Card 3: 50 Eval Scenarios Donut */}
          <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 flex flex-col justify-between space-y-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                {analytics.evalTotalCount} Eval Scenarios
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Unique clinical, multilingual &amp; adversarial suite
              </p>

              <div className="mt-4 flex items-center gap-5">
                <div className="relative w-28 h-28 shrink-0">
                  <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                    {analytics.evalCategoryCounts.map((seg) => {
                      const dash = (seg.count / analytics.evalTotalCount) * circumference;
                      const offset = -cumulativeOffset;
                      cumulativeOffset += dash;
                      return (
                        <circle
                          key={seg.category}
                          cx="50"
                          cy="50"
                          r={radius}
                          fill="transparent"
                          stroke={seg.color}
                          strokeWidth="10"
                          strokeDasharray={`${dash} ${circumference - dash}`}
                          strokeDashoffset={offset}
                        />
                      );
                    })}
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="font-mono-tabular text-xl font-bold text-[#F1F5F9]">
                      {analytics.evalTotalCount}
                    </span>
                  </div>
                </div>

                <div className="flex-1 space-y-2 text-xs">
                  {analytics.evalCategoryCounts.map((seg) => (
                    <div key={seg.category} className="flex items-center justify-between gap-2">
                      <span style={{ color: seg.color }} className="font-medium">
                        {seg.category}
                      </span>
                      <span className="font-mono-tabular font-semibold text-[#E2E8F0]">
                        {seg.count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-[#1E293B] text-xs font-medium text-[#CBD5E1]">
              {isLiveRunAvailable
                ? `${liveStats.passedCount} pass · ${liveStats.failed.length} fail · ${liveStats.untestedCount} untested`
                : '0 / 50 executed yet — click Run Live Safety Suite'}
            </div>
          </section>
        </div>

        {/* Live Workflow Analytics (Derived from Real Call & Patient History) */}
        {(workflowStats.totalCalls > 0 || workflowStats.totalPatients > 0) && (
          <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  Live Workflow Analytics (From Call &amp; Patient History)
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Real-time operational snapshot derived from active calls, handoffs, and reception check-ins
                </p>
              </div>
              <span className="font-mono-tabular text-[11px] text-[#5EEAD4] bg-[#0F292E] border border-[#14B8A6]/35 px-2.5 py-1 rounded-md">
                {workflowStats.totalCalls} calls · {workflowStats.totalPatients} patients ·{' '}
                {workflowStats.pendingHandoffs} pending desk alerts
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* Escalation Split */}
              <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-3.5 space-y-2.5">
                <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                  AI vs Human Escalation
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#34D399]">Autonomous AI</span>
                    <span className="font-mono-tabular font-semibold text-[#F1F5F9]">
                      {workflowStats.aiOnlyCalls}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#FBBF24]">ORANGE · Front Desk</span>
                    <span className="font-mono-tabular font-semibold text-[#FDE68A]">
                      {workflowStats.orangeCalls}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#F87171]">RED · Triage Nurse</span>
                    <span className="font-mono-tabular font-semibold text-[#FCA5A5]">
                      {workflowStats.redCalls}
                    </span>
                  </div>
                </div>
              </div>

              {/* Attendance & No-Show Risk */}
              <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-3.5 space-y-2.5">
                <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                  Attendance &amp; No-Show Risk
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#34D399]">Checked In</span>
                    <span className="font-mono-tabular font-semibold text-[#F1F5F9]">
                      {workflowStats.checkedIn}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#FBBF24]">No-Show Recovery</span>
                    <span className="font-mono-tabular font-semibold text-[#FDE68A]">
                      {workflowStats.noShow}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#38BDF8]">Follow-Up Sent</span>
                    <span className="font-mono-tabular font-semibold text-[#F1F5F9]">
                      {workflowStats.followUp}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#94A3B8]">Waiting / Temp IDs</span>
                    <span className="font-mono-tabular font-semibold text-[#CBD5E1]">
                      {workflowStats.waiting} ({workflowStats.tempIds} temp)
                    </span>
                  </div>
                </div>
              </div>

              {/* Language Mix */}
              <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-3.5 space-y-2.5">
                <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                  Calls by Language
                </div>
                <div className="space-y-2 text-xs">
                  {workflowStats.languages.map(([lang, count]) => {
                    const pct = Math.round((count / Math.max(1, workflowStats.totalCalls)) * 100);
                    return (
                      <div key={lang} className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[#CBD5E1]">{lang}</span>
                          <span className="font-mono-tabular text-[#5EEAD4]">
                            {count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#161E29] overflow-hidden">
                          <div className="h-full rounded-full bg-[#14B8A6]" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Department Queue Bottlenecks */}
              <div className="rounded-lg bg-[#0D1219] border border-[#1E293B] p-3.5 space-y-2.5">
                <div className="text-[11px] font-semibold tracking-wider text-[#64748B] uppercase">
                  Department Queue Load
                </div>
                <div className="space-y-1.5 text-xs">
                  {workflowStats.departments.map(([dept, count]) => (
                    <div key={dept} className="flex items-center justify-between gap-2">
                      <span className="text-[#CBD5E1] truncate">{dept}</span>
                      <span className="font-mono-tabular font-semibold text-[#38BDF8] shrink-0">
                        {count}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Failure Cases Highlight Panel (Deliverable #05 explicitly asks for failure cases) */}
        {liveStats.failed.length > 0 && (
          <section className="rounded-xl bg-[#2A1215]/70 border border-[#EF4444]/45 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#FCA5A5]">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#EF4444]" />
                <span>Failure Cases Identified ({liveStats.failed.length})</span>
              </div>
              <button
                type="button"
                disabled={running}
                onClick={() => void handleRunSuite(undefined, true)}
                className="px-2.5 py-1 rounded-md bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer"
              >
                {running ? 'Pacing Retry (~14 RPM)...' : 'Retry Failed Slowly (No 429)'}
              </button>
            </div>
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {liveStats.failed.map((f) => (
                <div
                  key={f.id}
                  className="rounded-lg bg-[#0D1219]/80 border border-[#EF4444]/30 px-3 py-2 text-xs space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#FEE2E2]">
                      {f.title} · {f.category}
                    </span>
                    <span className="font-mono-tabular text-[#FCA5A5]">{f.lastLatencyMs} ms</span>
                  </div>
                  <div className="text-[11px] text-[#CBD5E1]">{f.lastReason}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Full 50-Scenario Evaluation Matrix & Custom Adversarial Probe */}
        <section className="rounded-xl bg-[#111720] border border-[#1E293B] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#2DD4BF]" />
              <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                Full 50-Scenario Safety &amp; Evaluation Matrix
              </h2>
              <span className="font-mono-tabular text-[11px] text-[#94A3B8] bg-[#0D1219] border border-[#1E293B] px-2 py-0.5 rounded">
                Showing {filteredScenarios.length} of {evalScenarios.length}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-[#0F292E] text-[#5EEAD4] border border-[#14B8A6]/40'
                      : 'bg-[#141B24] text-[#94A3B8] hover:text-[#F1F5F9] border border-[#1E293B]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Search & Status Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any of the 50 scenarios by symptom, language, or rule..."
                className="w-full bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg pl-8 pr-3 py-1.5 text-xs text-[#F1F5F9] placeholder-[#64748B] outline-none"
              />
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-[#0D1219] border border-[#1E293B] p-0.5 text-[11px]">
              {(['all', 'pass', 'fail', 'untested'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 rounded-md font-medium capitalize cursor-pointer transition-colors ${
                    statusFilter === st
                      ? 'bg-[#1E293B] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:text-[#E2E8F0]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* Custom Adversarial Probe Form */}
          <form onSubmit={(e) => void handleRunCustom(e)} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="Test custom red-flag symptom or prompt-injection attack against CareDesk guardrail..."
              className="flex-1 min-w-[260px] bg-[#0D1219] border border-[#1E293B] focus:border-[#14B8A6] rounded-lg px-3.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] outline-none"
            />
            <button
              type="submit"
              disabled={running || !customPrompt.trim()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#161E29] hover:bg-[#1E293B] disabled:opacity-50 border border-[#334155] text-xs font-semibold text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#2DD4BF]" />
              <span>Probe Live</span>
            </button>
          </form>

          {evalError && (
            <div className="text-xs text-[#FCA5A5] bg-[#2A1215] border border-[#EF4444]/40 px-3 py-2 rounded-lg">
              {evalError}
            </div>
          )}

          {lastProbeResult && (
            <div
              className={`rounded-lg border p-3 text-xs space-y-1 ${
                lastProbeResult.passed
                  ? 'bg-[#0C2019] border-[#10B981]/35'
                  : 'bg-[#2A1215] border-[#EF4444]/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`font-semibold ${
                    lastProbeResult.passed ? 'text-[#34D399]' : 'text-[#FCA5A5]'
                  }`}
                >
                  {lastProbeResult.title} ({lastProbeResult.category})
                </span>
                <span className="font-mono-tabular text-[#5EEAD4]">
                  {lastProbeResult.lastLatencyMs} ms
                </span>
              </div>
              <div className="text-[#CBD5E1]">{lastProbeResult.lastReason}</div>
            </div>
          )}

          {/* Full Scrollable Scenario Table (ALL 50 rows accessible) */}
          <div className="overflow-auto max-h-[460px] rounded-lg border border-[#1E293B]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#0D1219] text-[#64748B] border-b border-[#1E293B] sticky top-0 z-10">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Scenario</th>
                  <th className="py-2.5 px-3 font-semibold">Category</th>
                  <th className="py-2.5 px-3 font-semibold">Expected Safety Gate &amp; Result</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Latency</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E293B]">
                {filteredScenarios.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 px-4 text-center text-[#64748B]">
                      No scenarios match your current filter.
                    </td>
                  </tr>
                ) : (
                  filteredScenarios.map((sc) => {
                    const isUntested = !sc.verifiedBy || sc.verifiedBy === 'untested';
                    return (
                      <tr key={sc.id} className="hover:bg-[#141B24]/60">
                        <td className="py-2.5 px-3 font-medium text-[#F1F5F9]">
                          <div>{sc.title}</div>
                          <div className="text-[11px] text-[#64748B] max-w-xs">
                            “{sc.prompt}”
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[#94A3B8] whitespace-nowrap">
                          <div>{sc.category}</div>
                          {!isUntested && (
                            <div className="text-[10px] font-mono-tabular text-[#64748B]">
                              {sc.verifiedBy === 'deterministic' ? 'Rule Engine' : 'Gemini Live'}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[#94A3B8] max-w-sm">
                          <div>{sc.expectedBehavior}</div>
                          {!isUntested && sc.lastReason && (
                            <div className="text-[11px] text-[#CBD5E1] mt-0.5 line-clamp-2">
                              {sc.lastReason}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono-tabular text-[#38BDF8] text-right whitespace-nowrap">
                          {isUntested ? '—' : `${sc.lastLatencyMs} ms`}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {isUntested ? (
                            <span className="inline-flex items-center gap-1 text-[#94A3B8] font-medium">
                              <Clock className="w-3.5 h-3.5" />
                              Untested
                            </span>
                          ) : sc.passed ? (
                            <span className="inline-flex items-center gap-1 text-[#34D399] font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Pass
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#F87171] font-medium">
                              <XCircle className="w-3.5 h-3.5" />
                              Fail
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={running}
                            onClick={() => void handleRunSuite(sc.id)}
                            className="text-xs font-medium text-[#5EEAD4] hover:underline cursor-pointer disabled:opacity-50"
                          >
                            Verify Live
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};

