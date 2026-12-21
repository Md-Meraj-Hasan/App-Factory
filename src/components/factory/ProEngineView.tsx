import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  Brain,
  CheckCircle2,
  Cpu,
  History,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  AgentReportItem,
  AndroidProject,
  EngineMode,
  HonestFeatureStatus,
  MemoryEntry,
  ModuleId,
} from '../../types/factory';
import { generateProjectFiles } from '../../services/androidGenerator';
import {
  computeOfflineReadiness,
  computeProjectSha256,
  getSavedEngineMode,
  probeOnlineEngine,
  ReadinessState,
  setSavedEngineMode,
} from '../../services/hybridRouter';
import {
  buildAutonomousUpgradePatch,
  buildRequirementImplementationPlan,
  createMemoryEntry,
  evaluateFeatureVerificationMatrix,
  evaluateQualityGates,
  runMultiAgentOrchestrator,
} from '../../services/multiAgentOrchestrator';
import { LocalAgentTab } from './LocalAgentTab';

interface ProEngineViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onNavigate: (mod: ModuleId) => void;
  onNotify: (msg: string) => void;
}

type ProTab = 'engines' | 'local_pc' | 'agents' | 'memory' | 'repair';

const REPAIR_PIPELINE_STEPS = [
  'Read complete Gradle / Kotlin / Logcat error log',
  'Identify exact root cause (never hide or suppress warnings)',
  'Locate affected file and line number',
  'Generate minimal targeted repair plan',
  'Backup existing working code to Rollback Snapshot',
  'Apply targeted patch without deleting working features',
  'Run JUnit unit tests (testDebugUnitTest)',
  'Rebuild APK/AAB on GitHub Actions or local Gradle',
  'Verify no regressions in static audit checks',
  'Rollback automatically/manually if repair fails',
];

function readinessClass(state: ReadinessState): string {
  if (state === 'READY') return 'text-teal-600 dark:text-teal-400';
  if (state === 'PARTIALLY READY') return 'text-amber-600 dark:text-amber-400';
  return 'text-rose-600 dark:text-rose-400';
}

function honestStatusClass(status: HonestFeatureStatus): string {
  if (status === 'PASSED') return 'text-teal-600 dark:text-teal-400';
  if (status === 'TESTED') return 'text-sky-600 dark:text-sky-400';
  if (status === 'IMPLEMENTED') return 'text-indigo-600 dark:text-indigo-400';
  if (status === 'FAILED') return 'text-rose-600 dark:text-rose-400';
  return 'text-slate-500 dark:text-slate-400';
}

export const ProEngineView: React.FC<ProEngineViewProps> = ({
  project,
  onUpdateProject,
  onNavigate,
  onNotify,
}) => {
  const [tab, setTab] = useState<ProTab>('engines');
  const [engineMode, setEngineMode] = useState<EngineMode>(getSavedEngineMode);
  const [probe, setProbe] = useState<{ checking: boolean; browserOnline: boolean; backendReachable: boolean; detail: string }>({
    checking: false,
    browserOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    backendReachable: false,
    detail: 'Click Check Connectivity to verify live server reachability.',
  });
  const [sha256, setSha256] = useState<string>('Computing...');
  const [agentReports, setAgentReports] = useState<AgentReportItem[] | null>(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteDetail, setNoteDetail] = useState('');
  const [noteCategory, setNoteCategory] = useState<MemoryEntry['category']>('decision');

  const files = useMemo(() => generateProjectFiles(project), [project]);
  const readiness = useMemo(() => computeOfflineReadiness(project, files), [project, files]);
  const featureMatrix = useMemo(() => evaluateFeatureVerificationMatrix(project, files), [project, files]);
  const qualityGates = useMemo(() => evaluateQualityGates(project, files), [project, files]);
  const requirementPlan = useMemo(() => buildRequirementImplementationPlan(project, files), [project, files]);

  useEffect(() => {
    let active = true;
    void computeProjectSha256(files).then((hash) => {
      if (active) setSha256(hash);
    });
    return () => {
      active = false;
    };
  }, [files]);

  const handleEngineModeChange = (next: EngineMode) => {
    setEngineMode(next);
    setSavedEngineMode(next);
    onNotify(
      next === 'offline'
        ? 'Switched to Offline Developer Engine (zero internet calls).'
        : next === 'online_pro'
          ? 'Switched to Online Pro Engine (Gemini backend).'
          : 'Switched to Auto Hybrid Router (Online Pro with automatic Offline fallback).'
    );
  };

  const handleCheckConnectivity = async () => {
    setProbe((p) => ({ ...p, checking: true }));
    const res = await probeOnlineEngine();
    setProbe({ checking: false, ...res });
  };

  const handleRunAgents = () => {
    const reports = runMultiAgentOrchestrator(project, files);
    setAgentReports(reports);
    const orchestrator = reports[0];
    const entry = createMemoryEntry(
      'architecture',
      '10-Agent Orchestrator Audit',
      orchestrator.summary,
      'orchestrator'
    );
    onUpdateProject({
      ...project,
      memory: [entry, ...(project.memory || [])].slice(0, 60),
      updatedAt: new Date().toISOString(),
    });
    onNotify('All 10 specialized agents completed real project audit.');
  };

  const handleAutoUpgrade = () => {
    const { updated, addedItems } = buildAutonomousUpgradePatch(project);
    onUpdateProject(updated);
    onNotify(
      addedItems.length > 0
        ? `Autonomous upgrade applied: ${addedItems[0]}${addedItems.length > 1 ? ` (+${addedItems.length - 1} more)` : ''}.`
        : 'All recommended native domain engines are already attached.'
    );
  };

  const handleAddMemory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteDetail.trim()) return;
    const entry = createMemoryEntry(noteCategory, noteTitle.trim(), noteDetail.trim(), 'user');
    onUpdateProject({
      ...project,
      memory: [entry, ...(project.memory || [])].slice(0, 60),
      updatedAt: new Date().toISOString(),
    });
    setNoteTitle('');
    setNoteDetail('');
    onNotify('Saved entry to project memory.');
  };

  const handleDeleteMemory = (id: string) => {
    onUpdateProject({
      ...project,
      memory: (project.memory || []).filter((m) => m.id !== id),
      updatedAt: new Date().toISOString(),
    });
  };

  const tabs: { id: ProTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'engines', label: 'Dual Engine & Readiness', icon: Cpu },
    { id: 'local_pc', label: 'On-Device Phone Build', icon: Smartphone },
    { id: 'agents', label: '10-Agent Orchestrator', icon: Bot },
    { id: 'memory', label: 'Project Memory', icon: Brain },
    { id: 'repair', label: 'Safe Repair Pipeline', icon: ShieldCheck },
  ];

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Pro APK Engine & Multi-Agent Studio
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Coordinate Offline + Online Pro engines, honest offline readiness checks, 10 specialized agents, project memory, and SHA-256 bundle integrity.
          </p>
        </div>
        <span className={`font-mono text-xs font-semibold ${readinessClass(readiness.overall)}`}>
          Offline Build: {readiness.overall}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                tab === t.id
                  ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: DUAL ENGINE & OFFLINE READINESS */}
      {tab === 'engines' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Layers className="w-4 h-4 text-teal-500" />
                Hybrid AI Router Mode
              </div>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'auto', label: 'Auto Hybrid' },
                  { id: 'offline', label: 'Offline Engine' },
                  { id: 'online_pro', label: 'Online Pro' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleEngineModeChange(opt.id)}
                    className={`py-2.5 px-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                      engineMode === opt.id
                        ? 'border-teal-500 bg-teal-500/10 text-teal-700 dark:text-teal-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                <strong>Auto Hybrid</strong> uses Online Pro (Gemini) when connected and automatically switches to the local Offline Developer Engine when offline or when no server key is configured.
              </p>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                  {probe.browserOnline ? (
                    <Wifi className="w-3.5 h-3.5 text-teal-500" />
                  ) : (
                    <WifiOff className="w-3.5 h-3.5 text-rose-500" />
                  )}
                  <span>{probe.detail}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCheckConnectivity()}
                  disabled={probe.checking}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  {probe.checking ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                  Check Connectivity
                </button>
              </div>
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Activity className="w-4 h-4 text-teal-500" />
                Project Bundle Integrity (SHA-256)
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Deterministic SHA-256 checksum across all {files.length} generated and custom project files:
              </div>
              <code className="block p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-teal-700 dark:text-teal-300 break-all">
                {sha256}
              </code>
              <div className="text-[11px] text-slate-500">
                Artifact target: <span className="font-mono">{project.buildConfig.artifactType || 'apk_debug'}</span> · Version {project.buildConfig.versionName} (build {project.buildConfig.versionCode})
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Offline Preparation & Honest Readiness Matrix
              </span>
              <span className={`font-mono text-xs font-semibold ${readinessClass(readiness.overall)}`}>
                {readiness.overall}
              </span>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {readiness.items.map((item) => (
                <div key={item.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{item.component}</div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5">{item.detail}</div>
                  </div>
                  <span className={`font-mono text-[11px] font-semibold shrink-0 ${readinessClass(item.state)}`}>
                    {item.state}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 1B: IN-APP PHONE BUILD WIZARD & OPTIONAL ADVANCED AGENT */}
      {tab === 'local_pc' && (
        <LocalAgentTab
          project={project}
          files={files}
          onNotify={onNotify}
          onOpenCloudBuild={() => onNavigate('build')}
        />
      )}

      {/* TAB 2: 10-AGENT ORCHESTRATOR */}
      {tab === 'agents' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Runs all 10 specialized agents (Architect, Developer, UI/UX, Database, API, Security, Testing, Debug, Performance & Main Orchestrator) directly on <strong className="text-slate-900 dark:text-slate-100">{project.name}</strong>.
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleAutoUpgrade}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 cursor-pointer shrink-0"
              >
                <Layers className="w-3.5 h-3.5" />
                Auto-Attach Domain Engines
              </button>
              <button
                type="button"
                onClick={handleRunAgents}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Run All 10 Agents
              </button>
            </div>
          </div>

          {/* HONEST 5-STATE FEATURE VERIFICATION MATRIX */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Honest Feature Verification Matrix
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {featureMatrix.filter((i) => i.status === 'PASSED').length} PASSED ·{' '}
                {featureMatrix.filter((i) => i.status === 'TESTED').length} TESTED ·{' '}
                {featureMatrix.filter((i) => i.status === 'IMPLEMENTED').length} IMPLEMENTED ·{' '}
                {featureMatrix.filter((i) => i.status === 'FAILED').length} FAILED ·{' '}
                {featureMatrix.filter((i) => i.status === 'NOT TESTED').length} NOT TESTED
              </span>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {featureMatrix.map((item) => (
                <div key={item.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-3 text-xs">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-[10px] uppercase text-slate-400 mr-2">{item.area}</span>
                      {item.feature}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">{item.evidence}</div>
                    {item.backingFile && (
                      <div className="font-mono text-[10px] text-slate-400 truncate">{item.backingFile}</div>
                    )}
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Next: {item.nextStep}</div>
                  </div>
                  <span className={`font-mono text-[11px] font-semibold shrink-0 ${honestStatusClass(item.status)}`}>
                    {item.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 12 Mandatory Strict Quality Gates */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Strict 12-Gate Quality Tracker (Never Marks Untested As VERIFIED)
              </div>
              <span className="font-mono text-[10px] text-slate-500">
                {qualityGates.filter((g) => g.status === 'IMPLEMENTED' || g.status === 'PASSED' || g.status === 'VERIFIED').length}/12 ready ·{' '}
                {qualityGates.filter((g) => g.status === 'FAILED').length} failed ·{' '}
                {qualityGates.filter((g) => g.status === 'NOT VERIFIED' || g.status === 'UNAVAILABLE').length} pending CI/device
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-slate-200 dark:bg-slate-800">
              {qualityGates.map((gate) => (
                <div key={gate.id} className="bg-white dark:bg-slate-900 p-3 space-y-1 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium text-slate-900 dark:text-slate-100">{gate.label}</span>
                    <span
                      className={`font-mono text-[10px] font-semibold shrink-0 ${
                        gate.status === 'VERIFIED' || gate.status === 'PASSED'
                          ? 'text-teal-600 dark:text-teal-400'
                          : gate.status === 'IMPLEMENTED'
                            ? 'text-indigo-600 dark:text-indigo-400'
                            : gate.status === 'FAILED'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {gate.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{gate.evidence}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Requirement Traceability Plan */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Requirement Traceability Plan ({requirementPlan.length} item(s))
              </div>
              <span className="font-mono text-[10px] text-slate-500">
                {requirementPlan.filter((r) => r.status === 'mapped').length} mapped ·{' '}
                {requirementPlan.filter((r) => r.status === 'partial').length} partial ·{' '}
                {requirementPlan.filter((r) => r.status === 'missing').length} missing
              </span>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {requirementPlan.map((req) => (
                <div key={req.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-[10px] uppercase text-slate-400 mr-2">{req.category}</span>
                      {req.requirement}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{req.note}</div>
                  </div>
                  <span
                    className={`font-mono text-[10px] font-semibold uppercase shrink-0 ${
                      req.status === 'mapped'
                        ? 'text-teal-600 dark:text-teal-400'
                        : req.status === 'partial'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {req.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {agentReports ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {agentReports.map((rep) => (
                <div
                  key={rep.roleId}
                  className={`p-4 rounded-xl bg-white dark:bg-slate-900 border space-y-2.5 text-xs ${
                    rep.roleId === 'orchestrator'
                      ? 'md:col-span-2 border-teal-500/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {rep.name}
                      </div>
                      <div className="text-[11px] text-slate-500">{rep.responsibility}</div>
                    </div>
                    <span
                      className={`font-mono text-[10px] uppercase shrink-0 ${
                        rep.status === 'passed'
                          ? 'text-teal-600 dark:text-teal-400'
                          : rep.status === 'warning'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {rep.status}
                    </span>
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 font-medium">{rep.summary}</p>
                  <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-400">
                    {rep.findings.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                  {rep.targetModule && rep.targetModule !== 'engine' && (
                    <button
                      type="button"
                      onClick={() => onNavigate(rep.targetModule!)}
                      className="text-[11px] font-medium text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      Open {rep.targetModule} module →
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-slate-500 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
              Click <strong>Run All 10 Agents</strong> to inspect your active Android project across architecture, code, UI/RTL, Room DB, API, security, tests, debugging, and performance.
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PROJECT MEMORY */}
      {tab === 'memory' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddMemory}
            className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <div className="flex flex-wrap gap-2">
              <select
                value={noteCategory}
                onChange={(e) => setNoteCategory(e.target.value as MemoryEntry['category'])}
                className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value="decision">Decision</option>
                <option value="architecture">Architecture</option>
                <option value="feature">Feature</option>
                <option value="bugfix">Bugfix</option>
                <option value="note">Note</option>
              </select>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Memory title (e.g. Keep MP3 cut lossless)"
                className="flex-1 min-w-[200px] px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={noteDetail}
                onChange={(e) => setNoteDetail(e.target.value)}
                placeholder="Details to preserve in project history..."
                className="flex-1 min-w-[240px] px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!noteTitle.trim() || !noteDetail.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Memory
              </button>
            </div>
          </form>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
            {(project.memory || []).length > 0 ? (
              (project.memory || []).map((mem) => (
                <div key={mem.id} className="p-4 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] uppercase text-teal-600 dark:text-teal-400">
                        {mem.category}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">{mem.source}</span>
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">{mem.title}</div>
                    <div className="text-slate-600 dark:text-slate-400 mt-0.5">{mem.detail}</div>
                    <div className="text-[10px] text-slate-400 mt-1 tabular-nums">
                      {new Date(mem.timestamp).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteMemory(mem.id)}
                    className="p-1.5 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    aria-label="Delete memory"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            ) : (
              <div className="p-6 text-xs text-slate-400 text-center">
                No project memory saved yet. Every AI generation, 10-agent run, or custom note is stored here automatically.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SAFE REPAIR PIPELINE */}
      {tab === 'repair' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              10-Step Safe Automatic Repair Workflow
            </h3>
            <ol className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
              {REPAIR_PIPELINE_STEPS.map((step, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="font-mono text-slate-400 tabular-nums w-5 shrink-0">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <div className="pt-3 flex gap-2">
              <button
                type="button"
                onClick={() => onNavigate('repair')}
                className="px-3.5 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
              >
                Open AI Repair
              </button>
              <button
                type="button"
                onClick={() => onNavigate('tools')}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Crash Analyzer
              </button>
            </div>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <History className="w-4 h-4 text-slate-400" />
              Protected Rollback Snapshots ({project.snapshots.length})
            </div>
            {project.snapshots.length > 0 ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {project.snapshots.slice(0, 6).map((s) => (
                  <div key={s.id} className="py-2">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{s.reason}</div>
                    <div className="font-mono text-[11px] text-slate-500 truncate">{s.filePath}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-slate-400">
                Every Code Studio save and AI Repair patch records a rollback snapshot automatically so working code is never lost.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
