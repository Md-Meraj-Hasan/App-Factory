import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bug,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCode,
  FilePlus2,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  PackageSearch,
  RotateCcw,
  Terminal,
  Trash2,
} from 'lucide-react';
import { AndroidProject, ModuleId } from '../../types/factory';
import { generateProjectFiles, runProjectQualityAudit } from '../../services/androidGenerator';
import {
  ANDROID_DOCS_LINKS,
  analyzeAndroidProject,
  CrashDiagnosis,
  parseCrashOrLogcat,
} from '../../services/projectAnalyzer';
import { postAiJson } from '../../services/aiClient';
import {
  attachFileToTempSession,
  clearTempSessionAndVerify,
  createTempSessionId,
  markTempSessionForCleanupBeacon,
  readAttachmentFileAsBase64,
  revokeSessionObjectUrls,
  TempSessionClearReport,
} from '../../services/tempAttachmentService';

interface ToolboxViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onNavigate: (mod: ModuleId) => void;
  onNotify: (msg: string) => void;
  focusedTab?: ToolTab;
  hideTabBar?: boolean;
}

type ToolTab = 'files' | 'analyzer' | 'crash' | 'commands' | 'inspector';

interface ScreenshotIssue {
  area: string;
  severity: 'high' | 'medium' | 'low';
  issue: string;
  fix: string;
}

interface ScreenshotReport {
  summary: string;
  strengths: string[];
  issues: ScreenshotIssue[];
}

export const ToolboxView: React.FC<ToolboxViewProps> = ({
  project,
  onUpdateProject,
  onNavigate,
  onNotify,
  focusedTab,
  hideTabBar = false,
}) => {
  const [internalTab, setTab] = useState<ToolTab>(focusedTab || 'files');
  const tab = focusedTab || internalTab;
  const files = useMemo(() => generateProjectFiles(project), [project]);
  const analysis = useMemo(() => analyzeAndroidProject(project, files), [project, files]);
  const audit = useMemo(() => runProjectQualityAudit(project, files), [project, files]);

  // Project File Manager state
  const [newFilePath, setNewFilePath] = useState('');
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [fileQuery, setFileQuery] = useState('');

  // Crash Analyzer state
  const [logInput, setLogInput] = useState('');
  const [diagnosis, setDiagnosis] = useState<CrashDiagnosis | null>(null);

  // Command copy state
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  // Screenshot Inspector state (strictly temporary session-scoped)
  const [shotSessionId, setShotSessionId] = useState<string>(() => createTempSessionId('shot'));
  const [shotFileRef, setShotFileRef] = useState<File | null>(null);
  const [shotPreview, setShotPreview] = useState<string | null>(null);
  const [shotMeta, setShotMeta] = useState<{ name: string; width: number; height: number; sizeKb: number } | null>(null);
  const [shotMime, setShotMime] = useState('image/png');
  const [shotLoading, setShotLoading] = useState(false);
  const [shotReport, setShotReport] = useState<ScreenshotReport | null>(null);
  const [shotError, setShotError] = useState<string | null>(null);
  const [shotClearReport, setShotClearReport] = useState<TempSessionClearReport | null>(null);
  const shotSessionRef = useRef(shotSessionId);
  const hasShotRef = useRef(false);

  useEffect(() => {
    shotSessionRef.current = shotSessionId;
  }, [shotSessionId]);
  useEffect(() => {
    hasShotRef.current = Boolean(shotPreview || shotFileRef);
  }, [shotPreview, shotFileRef]);

  useEffect(() => {
    const onUnload = () => {
      if (hasShotRef.current) markTempSessionForCleanupBeacon(shotSessionRef.current);
    };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      if (hasShotRef.current) {
        void clearTempSessionAndVerify(shotSessionRef.current, { hadServerFiles: true });
      } else {
        revokeSessionObjectUrls(shotSessionRef.current);
      }
    };
  }, []);

  const generatedBasePaths = useMemo(() => {
    const cleanProject: AndroidProject = { ...project, fileOverrides: {} };
    return new Set(generateProjectFiles(cleanProject).map((f) => f.path));
  }, [project]);

  const filteredFiles = files.filter((f) =>
    f.path.toLowerCase().includes(fileQuery.toLowerCase())
  );

  const handleCreateFile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFilePath.trim().replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..')) {
      onNotify('Enter a valid relative file path (no leading / or ..).');
      return;
    }
    if (files.some((f) => f.path === cleaned)) {
      onNotify(`File already exists: ${cleaned}`);
      return;
    }
    const isKt = cleaned.endsWith('.kt');
    const pkg = project.packageName;
    const starter = isKt
      ? `package ${pkg}\n\n// Custom file added in Nice App Factory File Manager\n`
      : '';
    onUpdateProject({
      ...project,
      fileOverrides: { ...project.fileOverrides, [cleaned]: starter },
      updatedAt: new Date().toISOString(),
    });
    setNewFilePath('');
    onNotify(`Created ${cleaned}.`);
  };

  const handleDeleteOrRevert = (path: string) => {
    const isCustom = !generatedBasePaths.has(path);
    const nextOverrides = { ...project.fileOverrides };
    delete nextOverrides[path];
    onUpdateProject({
      ...project,
      fileOverrides: nextOverrides,
      updatedAt: new Date().toISOString(),
    });
    onNotify(isCustom ? `Deleted custom file ${path}.` : `Reverted ${path} to generated source.`);
  };

  const handleRenameSubmit = (oldPath: string) => {
    const target = renameValue.trim().replace(/^\/+/, '');
    if (!target || target.includes('..') || target === oldPath) {
      setRenameTarget(null);
      return;
    }
    const current = files.find((f) => f.path === oldPath)?.content || '';
    const nextOverrides = { ...project.fileOverrides };
    if (!generatedBasePaths.has(oldPath)) delete nextOverrides[oldPath];
    nextOverrides[target] = current;
    onUpdateProject({
      ...project,
      fileOverrides: nextOverrides,
      updatedAt: new Date().toISOString(),
    });
    setRenameTarget(null);
    onNotify(`Renamed/moved to ${target}.`);
  };

  const handleDuplicate = (path: string) => {
    const content = files.find((f) => f.path === path)?.content || '';
    const dot = path.lastIndexOf('.');
    const copyPath = dot > 0 ? `${path.slice(0, dot)}Copy${path.slice(dot)}` : `${path}.copy`;
    onUpdateProject({
      ...project,
      fileOverrides: { ...project.fileOverrides, [copyPath]: content },
      updatedAt: new Date().toISOString(),
    });
    onNotify(`Duplicated to ${copyPath}.`);
  };

  const handleCopyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      setTimeout(() => setCopiedCmd(null), 1500);
    } catch {
      onNotify('Copy blocked by browser clipboard permissions.');
    }
  };

  const handleAnalyzeCrash = (e: React.FormEvent) => {
    e.preventDefault();
    if (!logInput.trim()) return;
    setDiagnosis(parseCrashOrLogcat(logInput, files));
  };

  const handlePickScreenshot = async (file: File | undefined) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setShotError('Please select a PNG, JPEG, or WebP screenshot.');
      return;
    }
    if (file.size > 2.5 * 1024 * 1024) {
      setShotError('Screenshot must be under 2.5 MB.');
      return;
    }
    setShotError(null);
    setShotReport(null);
    setShotClearReport(null);
    revokeSessionObjectUrls(shotSessionId);
    const attached = await attachFileToTempSession(shotSessionId, file);
    if (!attached.ok) {
      setShotError(attached.error);
      return;
    }
    setShotFileRef(file);
    setShotMime(attached.item.mimeType);
    setShotPreview(attached.item.previewUrl || null);
    setShotMeta({
      name: attached.item.name,
      width: attached.item.width || 0,
      height: attached.item.height || 0,
      sizeKb: Math.max(1, Math.round(attached.item.sizeBytes / 1024)),
    });
  };

  const handleClearScreenshotSession = async () => {
    const report = await clearTempSessionAndVerify(shotSessionId, { hadServerFiles: true });
    setShotClearReport(report);
    if (report.verified) {
      setShotFileRef(null);
      setShotPreview(null);
      setShotMeta(null);
      setShotReport(null);
      setShotError(null);
      setShotSessionId(createTempSessionId('shot'));
    }
    onNotify(report.message);
  };

  const handleInspectScreenshot = async () => {
    if (!shotFileRef) return;
    setShotLoading(true);
    setShotError(null);
    try {
      const base64 = await readAttachmentFileAsBase64(shotFileRef);
      const result = await postAiJson<ScreenshotReport>('/api/ai/inspect-screenshot', {
        imageBase64: base64,
        mimeType: shotMime,
        appName: project.name,
      });
      if (!result.ok) {
        setShotError(
          result.fallbackToLocal
            ? 'GEMINI_API_KEY is not configured on the server yet. Screenshot metadata is shown locally; configure GEMINI_API_KEY in server environment variables to enable AI UI defect inspection.'
            : result.error
        );
        return;
      }
      setShotReport(result.data);
    } finally {
      setShotLoading(false);
    }
  };

  const apkSlug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app';
  const commandGroups = [
    {
      title: 'Gradle Build & Automated Unit Tests',
      items: [
        { label: 'Run unit tests + assemble Debug APK', cmd: './gradlew testDebugUnitTest assembleDebug --no-daemon --stacktrace' },
        { label: 'Clean & rebuild from scratch', cmd: './gradlew clean assembleDebug --no-daemon' },
        { label: 'Build Release APK (requires keystore)', cmd: './gradlew assembleRelease --no-daemon' },
      ],
    },
    {
      title: 'Real Device Testing (ADB over USB / Wireless)',
      items: [
        { label: 'List connected Android phones', cmd: 'adb devices' },
        { label: 'Install built Debug APK', cmd: `adb install -r app/build/outputs/apk/debug/app-debug.apk` },
        { label: 'Launch MainActivity', cmd: `adb shell am start -n ${project.packageName}.debug/${project.packageName}.MainActivity` },
        { label: 'Stream runtime crash logs (Logcat)', cmd: 'adb logcat -s AndroidRuntime:E *:F' },
      ],
    },
    {
      title: 'Android Emulator & GitHub Actions',
      items: [
        { label: 'List installed emulator AVDs', cmd: 'emulator -list-avds' },
        { label: 'Start an emulator device', cmd: 'emulator -avd Pixel_7_API_35' },
        { label: 'Push project & trigger Actions APK build', cmd: `git init && git add . && git commit -m "Build ${apkSlug}" && git push origin main` },
      ],
    },
  ];

  const tabs: { id: ToolTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'files', label: 'File Manager', icon: FolderOpen },
    { id: 'analyzer', label: 'APK Analyzer', icon: PackageSearch },
    { id: 'crash', label: 'Crash Analyzer', icon: Bug },
    { id: 'commands', label: 'ADB & Terminal', icon: Terminal },
    { id: 'inspector', label: 'UI Inspector & Docs', icon: ImageIcon },
  ];

  return (
    <div className="space-y-6">
      {!hideTabBar && (
        <>
          <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Engineering Tools & Project Analyzer
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Manage project files, inspect real manifest/dependency/RTL stats, parse Logcat crashes, copy ADB/Gradle commands, and review screenshots.
            </p>
          </div>

          {/* Tab Bar */}
          <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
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
        </>
      )}

      {/* 1. PROJECT FILE MANAGER */}
      {tab === 'files' && (
        <div className="space-y-4">
          <form onSubmit={handleCreateFile} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={newFilePath}
              onChange={(e) => setNewFilePath(e.target.value)}
              placeholder={`app/src/main/java/${project.packageName.replace(/\./g, '/')}/Helper.kt`}
              className="flex-1 min-w-[240px] px-3 py-2 text-xs font-mono rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Create File
            </button>
          </form>

          <input
            type="text"
            value={fileQuery}
            onChange={(e) => setFileQuery(e.target.value)}
            placeholder="Filter files by path..."
            className="w-full sm:w-80 px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
          />

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 max-h-[520px] overflow-y-auto">
            {filteredFiles.map((f) => {
              const isCustom = !generatedBasePaths.has(f.path);
              return (
                <div key={f.path} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <FileCode className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {renameTarget === f.path ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRenameSubmit(f.path);
                        }}
                        className="flex items-center gap-1.5 flex-1 min-w-[200px]"
                      >
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          autoFocus
                          className="flex-1 px-2 py-1 text-xs font-mono rounded border border-teal-500 bg-slate-50 dark:bg-slate-950"
                        />
                        <button type="submit" className="px-2 py-1 rounded bg-teal-600 text-white cursor-pointer">
                          Save
                        </button>
                      </form>
                    ) : (
                      <span className="font-mono text-slate-800 dark:text-slate-200 truncate">
                        {f.path}
                      </span>
                    )}
                    {isCustom && (
                      <span className="text-[10px] font-mono text-teal-600 dark:text-teal-400 shrink-0">custom</span>
                    )}
                    {!isCustom && f.modified && (
                      <span className="text-[10px] font-mono text-amber-500 shrink-0">edited</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onNavigate('code')}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenameTarget(f.path);
                        setRenameValue(f.path);
                      }}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDuplicate(f.path)}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Duplicate
                    </button>
                    {(isCustom || f.modified) && (
                      <button
                        type="button"
                        onClick={() => handleDeleteOrRevert(f.path)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                      >
                        {isCustom ? <Trash2 className="w-3 h-3" /> : <RotateCcw className="w-3 h-3" />}
                        {isCustom ? 'Delete' : 'Revert'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. APK & PROJECT ANALYZER */}
      {tab === 'analyzer' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Total Project Files', value: String(analysis.totalFiles) },
              { label: 'Activities / Layouts', value: `${analysis.activitiesCount} / ${analysis.layoutsCount}` },
              { label: 'Room Entities / Tests', value: `${analysis.entitiesCount} / ${analysis.testFilesCount}` },
              { label: 'Locales (RTL Ready)', value: `${analysis.locales.length} (${analysis.supportsRtl ? 'RTL On' : 'Off'})` },
            ].map((stat) => (
              <div key={stat.label} className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{stat.label}</div>
                <div className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                  {stat.value}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Permissions & Exported Components
              </h3>
              <p className="text-xs text-slate-500">Source snapshot: {analysis.estimatedSourceSizeLabel}</p>
              <div className="text-xs space-y-1.5">
                {analysis.permissions.length > 0 ? (
                  analysis.permissions.map((perm) => (
                    <div key={perm} className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {perm}
                    </div>
                  ))
                ) : (
                  <div className="text-slate-400">No runtime permissions declared in AndroidManifest.xml.</div>
                )}
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">Exported Components</div>
                {analysis.exportedComponents.length > 0 ? (
                  analysis.exportedComponents.map((c) => (
                    <div key={c} className="font-mono text-[11px] text-slate-600 dark:text-slate-400">{c}</div>
                  ))
                ) : (
                  <div className="text-slate-400">None</div>
                )}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Gradle Dependencies ({analysis.dependencies.length})
              </h3>
              {analysis.dependencyConflicts.length > 0 && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
                  {analysis.dependencyConflicts.join(' · ')}
                </div>
              )}
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {analysis.dependencies.map((d, i) => (
                  <div key={`${d.coordinate}-${i}`} className="py-1.5 flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className={d.conflict ? 'text-amber-500' : 'text-slate-700 dark:text-slate-300'}>
                      {d.group}:{d.artifact}
                    </span>
                    <span className="text-slate-500 shrink-0">{d.version}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
            <div className="px-4 py-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
              Quality, Security & Localization Audit
            </div>
            {audit.map((item) => (
              <div key={item.id} className="px-4 py-2.5 flex flex-wrap items-start justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-slate-100">{item.check}</div>
                  <div className="text-slate-500 dark:text-slate-400 mt-0.5">{item.detail}</div>
                </div>
                <span
                  className={`font-mono text-[11px] uppercase shrink-0 ${
                    item.status === 'passed'
                      ? 'text-teal-600 dark:text-teal-400'
                      : item.status === 'warning'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500'
                  }`}
                >
                  {item.status}
                </span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Note: Source-level APK analysis runs locally. Exact compiled APK/DEX size and binary signature checks happen after GitHub Actions or local Gradle builds the APK.
          </p>
        </div>
      )}

      {/* 3. CRASH & LOGCAT ANALYZER */}
      {tab === 'crash' && (
        <div className="space-y-4">
          <form onSubmit={handleAnalyzeCrash} className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <textarea
              value={logInput}
              onChange={(e) => setLogInput(e.target.value)}
              rows={6}
              placeholder="Paste Android Logcat stack trace, Fatal Exception, Room KSP error, or Gradle build log..."
              className="w-full px-3.5 py-2.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onNavigate('repair')}
                className="text-xs text-slate-500 hover:text-teal-600 dark:hover:text-teal-400 underline underline-offset-4 cursor-pointer"
              >
                Open full AI Repair patcher
              </button>
              <button
                type="submit"
                disabled={!logInput.trim()}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                Analyze Crash Log
              </button>
            </div>
          </form>

          {diagnosis && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-teal-500/40 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {diagnosis.category}
                </h3>
                <span className={`font-mono uppercase text-[11px] ${diagnosis.severity === 'critical' ? 'text-rose-500' : diagnosis.severity === 'warning' ? 'text-amber-500' : 'text-slate-500'}`}>
                  {diagnosis.severity}
                </span>
              </div>
              <p className="text-slate-700 dark:text-slate-300">{diagnosis.rootCause}</p>
              <div className="font-mono text-[11px] text-slate-500">
                File: {diagnosis.matchedFile || 'unknown'}
                {diagnosis.matchedLine ? `:${diagnosis.matchedLine}` : ''}
              </div>
              <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-400">
                {diagnosis.steps.map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ul>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <code className="font-mono text-[11px] text-teal-600 dark:text-teal-400">
                  {diagnosis.verifyCommand}
                </code>
                <button
                  type="button"
                  onClick={() => onNavigate('repair')}
                  className="px-3 py-1 rounded bg-slate-900 dark:bg-teal-600 text-white cursor-pointer"
                >
                  Patch in AI Repair
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. TERMINAL / ADB / EMULATOR / GITHUB COMMANDS */}
      {tab === 'commands' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
            Browsers and standalone APKs cannot directly execute local <code className="font-mono">gradle</code>, <code className="font-mono">adb</code>, or <code className="font-mono">emulator</code> binaries. Copy these verified commands into your PC terminal, Termux, or run APK builds directly via GitHub Actions.
          </div>
          {commandGroups.map((group) => (
            <div key={group.title} className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {group.title}
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {group.items.map((item) => (
                  <div key={item.cmd} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">{item.label}</div>
                      <code className="block mt-1 font-mono text-[11px] text-teal-700 dark:text-teal-300 break-all">
                        {item.cmd}
                      </code>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyCommand(item.cmd)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      {copiedCmd === item.cmd ? <Check className="w-3.5 h-3.5 text-teal-500" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedCmd === item.cmd ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 5. SCREENSHOT INSPECTOR & OFFICIAL ANDROID DOCS */}
      {tab === 'inspector' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Screenshot UI Defect Inspector
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Screenshots are stored strictly in a temporary session directory and auto-deleted when you clear or leave this session.
            </p>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                void handlePickScreenshot(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800 file:text-xs file:font-medium"
            />
            {shotMeta && (
              <div className="text-xs text-slate-500 font-mono">
                {shotMeta.name} · {shotMeta.width}×{shotMeta.height}px · {shotMeta.sizeKb} KB
              </div>
            )}
            {shotPreview && (
              <div className="space-y-3">
                <img
                  src={shotPreview}
                  alt="Uploaded app screenshot"
                  className="max-h-72 rounded-lg border border-slate-200 dark:border-slate-800 object-contain bg-slate-950"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleInspectScreenshot()}
                    disabled={shotLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    {shotLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {shotLoading ? 'Inspecting UI...' : 'Inspect UI Defects (AI)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleClearScreenshotSession()}
                    disabled={shotLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    End Session &amp; Clear Screenshot
                  </button>
                </div>
              </div>
            )}
            {shotClearReport && (
              <div
                className={`flex items-start gap-2 p-3 rounded-lg border text-xs ${
                  shotClearReport.verified
                    ? 'bg-teal-500/10 border-teal-500/30 text-teal-800 dark:text-teal-200'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
                }`}
              >
                {shotClearReport.verified ? (
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                )}
                <span>{shotClearReport.message}</span>
              </div>
            )}
            {shotError && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{shotError}</span>
              </div>
            )}
            {shotReport && (
              <div className="space-y-3 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-slate-700 dark:text-slate-300">{shotReport.summary}</p>
                {shotReport.issues.map((issue, i) => (
                  <div key={i} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{issue.area}</span>
                      <span className={`font-mono text-[10px] uppercase ${issue.severity === 'high' ? 'text-rose-500' : issue.severity === 'medium' ? 'text-amber-500' : 'text-slate-500'}`}>
                        {issue.severity}
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-400">{issue.issue}</div>
                    <div className="text-teal-700 dark:text-teal-400">Fix: {issue.fix}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <BookOpen className="w-4 h-4 text-teal-500" />
              Official Android Documentation
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {ANDROID_DOCS_LINKS.map((doc) => (
                <a
                  key={doc.url}
                  href={doc.url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-4 py-3 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{doc.title}</div>
                    <div className="text-[11px] text-slate-500">{doc.topic}</div>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
