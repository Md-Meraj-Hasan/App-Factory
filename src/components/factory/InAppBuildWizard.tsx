import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FolderOpen,
  Hammer,
  HardDrive,
  Loader2,
  Package,
  Play,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Upload,
} from 'lucide-react';
import { AndroidProject, GeneratedFile } from '../../types/factory';
import { UniversalEditor } from '../universal';
import { toProjectSlug } from '../../services/localAgentBridge';
import {
  BuildProgressEvent,
  DEFAULT_NATIVE_COMPONENTS,
  downloadToolchainJar,
  estimateLocalAiTier,
  fetchNativeBuildLogs,
  fetchNativeEngineStatus,
  getPhoneFirstCapabilityMatrix,
  importNativeComponent,
  installPhoneApk,
  MobileDeviceCapabilities,
  NativeComponentSlot,
  NativeEngineStatus,
  OnDeviceBuildOutcome,
  pickPhoneSafFolder,
  prepareNativeEngine,
  probeMobileDevice,
  resolveMavenDep,
  runNativeBuildPreflight,
  runOnDeviceApkBuild,
  saveProjectToPhoneStorage,
  subscribeBuildProgress,
  TOOLCHAIN_DOWNLOAD_CATALOG,
  ToolchainArtifactId,
} from '../../services/mobileDeviceBridge';

interface InAppBuildWizardProps {
  project: AndroidProject;
  files: GeneratedFile[];
  onNotify: (msg: string) => void;
  onOpenCloudBuild?: () => void;
}

type WizardStep = 1 | 2 | 3 | 4 | 5;

const STEPS: { id: WizardStep; title: string }[] = [
  { id: 1, title: 'Device' },
  { id: 2, title: 'Storage' },
  { id: 3, title: 'Components' },
  { id: 4, title: 'Build' },
  { id: 5, title: 'Export' },
];

export const InAppBuildWizard: React.FC<InAppBuildWizardProps> = ({
  project,
  files,
  onNotify,
  onOpenCloudBuild,
}) => {
  const [step, setStep] = useState<WizardStep>(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [caps, setCaps] = useState<MobileDeviceCapabilities | null>(null);
  const [engine, setEngine] = useState<NativeEngineStatus>({
    initialized: false,
    engineRoot: 'filesDir/build-engine',
    hasNativeAapt2: false,
    installedCount: 0,
    totalCount: DEFAULT_NATIVE_COMPONENTS.length,
    wxPolicyNote:
      'Android 10+ W^X policy: native binaries (libaapt2.so) must ship in jniLibs (nativeLibraryDir); pure-data JARs load safely from filesDir/build-engine/.',
    components: DEFAULT_NATIVE_COMPONENTS,
  });
  const [safFolderUri, setSafFolderUri] = useState<string | null>(null);
  const [savedProjectDir, setSavedProjectDir] = useState<string | null>(null);
  const [lastImportInfo, setLastImportInfo] = useState<string | null>(null);
  const [mavenCoord, setMavenCoord] = useState('androidx.core:core-ktx:1.13.1');
  const [minifyEnabled, setMinifyEnabled] = useState(false);
  const [progress, setProgress] = useState<BuildProgressEvent | null>(null);
  const [preflightResult, setPreflightResult] = useState<{ status: string; summary: string } | null>(null);
  const [buildOutcome, setBuildOutcome] = useState<OnDeviceBuildOutcome | null>(null);
  const [buildLogs, setBuildLogs] = useState<string>(
    'No in-app build logs recorded yet. Save your project in Step 2, install/download components in Step 3, then run the 7-stage build.'
  );
  const [apkUriInput, setApkUriInput] = useState('');

  const slug = toProjectSlug(project.name);
  const aiTier = estimateLocalAiTier(caps?.totalRamMb || 0);
  const matrix = getPhoneFirstCapabilityMatrix(caps, engine);

  useEffect(() => {
    let active = true;
    let removeFn: (() => Promise<void>) | null = null;
    void subscribeBuildProgress((ev) => {
      if (!active) return;
      setProgress(ev);
      setBuildLogs((prev) => {
        const prefix = prev.startsWith('No in-app build logs') ? '' : `${prev}\n`;
        const next = `${prefix}[${ev.stage} ${ev.percent}%] ${ev.message}`;
        return next.length > 24000 ? next.slice(next.length - 24000) : next;
      });
    }).then((unsub) => {
      if (active) removeFn = unsub;
      else void unsub();
    });
    return () => {
      active = false;
      if (removeFn) void removeFn();
    };
  }, []);

  const runTask = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setNotice(null);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  const handleCheckDevice = () =>
    runTask('device', async () => {
      const nextCaps = await probeMobileDevice();
      setCaps(nextCaps);
      const st = await fetchNativeEngineStatus();
      setEngine(st.status);
      if (!st.ok) setNotice(st.error);
      else onNotify('Scanned Android device capabilities and in-app build engine.');
    });

  const handleInitEngineDirs = () =>
    runTask('init-dirs', async () => {
      const res = await prepareNativeEngine();
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      const st = await fetchNativeEngineStatus();
      setEngine(st.status);
      onNotify('Initialized app-private build-engine folders (no Termux required).');
    });

  const handlePickSaf = () =>
    runTask('saf', async () => {
      const res = await pickPhoneSafFolder();
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      setSafFolderUri(res.uri);
      onNotify('Selected internal/SD folder with persistable SAF access.');
    });

  const handleSaveProjectLocal = () =>
    runTask('save-proj', async () => {
      const res = await saveProjectToPhoneStorage(slug, files);
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      setSavedProjectDir(res.projectDir);
      onNotify(`Saved ${res.written} project file(s) inside phone storage.`);
    });

  const handleImportComponent = (slot: NativeComponentSlot) =>
    runTask(`import-${slot}`, async () => {
      const res = await importNativeComponent(slot);
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      setLastImportInfo(
        `Imported ${res.fileName} (${Math.round(res.sizeBytes / 1024)} KB) · SHA-256: ${res.sha256.slice(0, 16)}…`
      );
      const st = await fetchNativeEngineStatus();
      setEngine(st.status);
      onNotify(`Imported ${res.fileName} into ${slot}.`);
    });

  const handleDownloadArtifact = (artifactId: ToolchainArtifactId) =>
    runTask(`dl-${artifactId}`, async () => {
      setProgress({ stage: `download-${artifactId}`, percent: 0, message: `Starting ${artifactId} download…` });
      const res = await downloadToolchainJar(artifactId);
      if (!res.ok) {
        setNotice(res.error);
        setProgress(null);
        return;
      }
      setLastImportInfo(
        `Downloaded ${artifactId} (${Math.round(res.sizeBytes / 1024)} KB) · SHA-256: ${res.sha256.slice(0, 16)}…`
      );
      const st = await fetchNativeEngineStatus();
      setEngine(st.status);
      onNotify(`Downloaded & verified ${artifactId}.`);
    });

  const handleResolveMaven = () =>
    runTask('maven-dep', async () => {
      const coord = mavenCoord.trim();
      if (!coord) return;
      setProgress({ stage: 'dep', percent: 0, message: `Resolving ${coord}…` });
      const res = await resolveMavenDep(coord);
      if (!res.ok) {
        setNotice(res.error);
        setProgress(null);
        return;
      }
      setLastImportInfo(
        `Cached ${res.coordinate} (${Math.round(res.sizeBytes / 1024)} KB) · SHA-256: ${res.sha256.slice(0, 16)}…`
      );
      const st = await fetchNativeEngineStatus();
      setEngine(st.status);
      onNotify(`Cached Maven artifact ${res.coordinate}.`);
    });

  const handleRunPreflight = () =>
    runTask('preflight', async () => {
      const res = await runNativeBuildPreflight(slug);
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      setPreflightResult({ status: res.status, summary: res.summary });
      const logRes = await fetchNativeBuildLogs();
      if (logRes.ok) setBuildLogs(logRes.logs);
      onNotify(`Pre-flight complete: ${res.status}`);
    });

  const handleRealBuild = () =>
    runTask('compile', async () => {
      setBuildOutcome(null);
      setPreflightResult(null);
      setBuildLogs(`Starting real 7-stage on-device build for '${slug}'…`);
      setProgress({ stage: 'init', percent: 2, message: 'Preparing build workspace…' });

      const outcome = await runOnDeviceApkBuild(slug, minifyEnabled);
      setBuildOutcome(outcome);
      const logRes = await fetchNativeBuildLogs();
      if (logRes.ok && logRes.logs.trim()) setBuildLogs(logRes.logs);

      const strictlyVerified =
        outcome.success === true &&
        outcome.verified === true &&
        outcome.sizeBytes > 0 &&
        Boolean(outcome.packageName);

      if (strictlyVerified) {
        setApkUriInput(outcome.apkPath);
        setProgress({ stage: 'done', percent: 100, message: 'APK verified via PackageManager.' });
        onNotify(`Verified APK produced: ${outcome.packageName}`);
      } else {
        setNotice(outcome.error || `Build failed at stage '${outcome.stage}'.`);
        onNotify(`Build failed at stage '${outcome.stage}'.`);
      }
    });

  const handleCopyDiagnostic = () => {
    const tail = buildLogs.slice(-1800);
    const report = [
      `Project: ${project.name} (${slug})`,
      buildOutcome ? `Stage: ${buildOutcome.stage}` : '',
      buildOutcome?.error ? `Error: ${buildOutcome.error}` : '',
      '--- Log Tail ---',
      tail,
    ]
      .filter(Boolean)
      .join('\n');
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(report).then(
        () => onNotify('Copied build error & logs to clipboard for AI repair.'),
        () => onNotify('Copy failed — select text from the log panel manually.')
      );
    } else {
      onNotify('Select text from the log panel to copy diagnostics.');
    }
  };

  const handleRefreshLogs = () =>
    runTask('logs', async () => {
      const res = await fetchNativeBuildLogs();
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      setBuildLogs(res.logs);
    });

  const handleInstallApk = () =>
    runTask('install', async () => {
      const val = apkUriInput.trim();
      const res = await installPhoneApk(
        val.startsWith('content://') ? { contentUri: val } : { apkPath: val }
      );
      if (!res.ok) {
        setNotice(res.error);
        return;
      }
      onNotify('Opened Android Package Installer.');
    });

  const isVerifiedBuildSuccess = Boolean(
    buildOutcome &&
      buildOutcome.success === true &&
      buildOutcome.verified === true &&
      buildOutcome.sizeBytes > 0 &&
      buildOutcome.packageName
  );

  return (
    <div className="space-y-5 text-xs">
      {/* Header & Honest Status Banner */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-teal-500/30 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              In-App Android Build Engine Setup Wizard (No Termux · No PC Required)
            </h3>
            <p className="text-slate-500 dark:text-slate-400">
              Set up app-private build components, SAF storage permissions, dependency cache, build logs, and APK export right inside Nice App Factory. Use GitHub Actions anytime for instant zero-setup cloud builds.
            </p>
          </div>
          <span className="font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
            OFFLINE COMPILE: UNTESTED ON PHONE
          </span>
        </div>

        {/* Step Navigation */}
        <div className="grid grid-cols-5 gap-1.5">
          {STEPS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`py-2 px-2 rounded-lg font-medium border text-[11px] cursor-pointer transition-colors ${
                step === s.id
                  ? 'border-teal-500 bg-teal-500/10 text-teal-700 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <span className="font-mono mr-1">{s.id}.</span>
              {s.title}
            </button>
          ))}
        </div>

        {notice && (
          <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {/* STEP 1: DEVICE & HARDWARE */}
        {step === 1 && (
          <div className="space-y-4 pt-1">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCheckDevice()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
              >
                {busy === 'device' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Smartphone className="w-3.5 h-3.5" />}
                Run Device Check
              </button>
              {onOpenCloudBuild && (
                <button
                  type="button"
                  onClick={onOpenCloudBuild}
                  className="px-3.5 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Open GitHub Actions Cloud Build
                </button>
              )}
            </div>

            {caps && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-400">Runtime / ABI</div>
                  <div className="font-mono mt-0.5">{caps.primaryAbi}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-400">RAM</div>
                  <div className="font-mono mt-0.5">{caps.totalRamMb ? `${caps.totalRamMb} MB` : 'Unknown'}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-400">Free Storage</div>
                  <div className="font-mono mt-0.5">{caps.freeStorageMb ? `${caps.freeStorageMb} MB` : 'Unknown'}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-400">APK Install Perm</div>
                  <div className="font-mono mt-0.5">{caps.canRequestPackageInstalls ? 'Allowed' : 'Prompt Needed'}</div>
                </div>
              </div>
            )}

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">On-Device AI Recommendation</div>
              <div className="font-mono text-[11px] text-teal-700 dark:text-teal-300">{aiTier.label}</div>
              <div className="text-slate-600 dark:text-slate-400">{aiTier.recommendedModel}</div>
              <div className="text-[11px] text-slate-500">{aiTier.note}</div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-400">
              <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>{engine.wxPolicyNote}</span>
            </div>
          </div>
        )}

        {/* STEP 2: STORAGE & SAF PERMISSIONS */}
        {step === 2 && (
          <div className="space-y-3 pt-1">
            <p className="text-slate-600 dark:text-slate-400">
              Initialize the app-private <code className="font-mono">filesDir/build-engine/</code> workspace and grant optional persistable SAF access to an internal or SD card folder for project backups and APK exports.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleInitEngineDirs()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
              >
                {busy === 'init-dirs' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <HardDrive className="w-3.5 h-3.5" />}
                Initialize In-App Workspace
              </button>
              <button
                type="button"
                onClick={() => void handleSaveProjectLocal()}
                disabled={busy !== null}
                className="px-3.5 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Save {files.length} Project Files
              </button>
              <button
                type="button"
                onClick={() => void handlePickSaf()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Pick SAF Folder / SD Card
              </button>
            </div>
            {savedProjectDir && (
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] break-all">
                Saved Project Dir: {savedProjectDir}
              </div>
            )}
            {safFolderUri && (
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] break-all">
                SAF Folder URI: {safFolderUri}
              </div>
            )}
          </div>
        )}

        {/* STEP 3: BUILD COMPONENTS, AUTO-DOWNLOAD & DEPENDENCY RESOLVER */}
        {step === 3 && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-slate-600 dark:text-slate-400">
                Components present: <strong className="font-mono text-slate-900 dark:text-slate-100">{engine.installedCount}/{engine.totalCount}</strong>
              </div>
              <button
                type="button"
                onClick={() => void handleCheckDevice()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Refresh Status
              </button>
            </div>

            {/* Auto-Download Allowlisted Compiler JARs */}
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Auto-Download Compiler Toolchain (HTTPS · Maven Central / Google Maven)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {TOOLCHAIN_DOWNLOAD_CATALOG.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleDownloadArtifact(item.id)}
                    disabled={busy !== null}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-teal-500/60 hover:bg-white dark:hover:bg-slate-900 text-left cursor-pointer disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{item.label}</div>
                      <div className="font-mono text-[10px] text-slate-400 truncate">{item.sourceHost}</div>
                    </div>
                    {busy === `dl-${item.id}` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-500 shrink-0" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            </div>

            {/* Resolve Maven Dependency */}
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Resolve &amp; Cache Maven Dependency (.aar / .jar)
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={mavenCoord}
                  onChange={(e) => setMavenCoord(e.target.value)}
                  placeholder="group:artifact:version"
                  className="flex-1 min-w-[200px] px-3 py-1.5 font-mono rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
                <button
                  type="button"
                  onClick={() => void handleResolveMaven()}
                  disabled={!mavenCoord.trim() || busy !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  {busy === 'maven-dep' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  Cache Dep
                </button>
              </div>
            </div>

            {progress && (busy?.startsWith('dl-') || busy === 'maven-dep') && (
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono text-slate-500">
                  <span>{progress.message}</span>
                  <span>{progress.percent}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-teal-500 transition-all duration-150"
                    style={{ width: `${Math.max(0, Math.min(100, progress.percent))}%` }}
                  />
                </div>
              </div>
            )}

            {lastImportInfo && (
              <div className="p-2.5 rounded-lg bg-teal-500/10 border border-teal-500/30 font-mono text-[11px] text-teal-800 dark:text-teal-300">
                {lastImportInfo}
              </div>
            )}

            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {engine.components.map((comp) => (
                <div key={comp.id} className="p-3 bg-slate-50/50 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {comp.name}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400 truncate mt-0.5">{comp.path}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-mono text-[10px] font-semibold ${
                        comp.installed ? 'text-teal-600 dark:text-teal-400' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {comp.installed ? `PRESENT (${comp.fileCount})` : 'MISSING'}
                    </span>
                    {comp.id !== 'aapt2' && (
                      <button
                        type="button"
                        onClick={() => void handleImportComponent(comp.id)}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        {comp.id === 'signer' ? 'Import JAR / debug.p12' : 'Import JAR/ZIP'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">
              <strong className="text-slate-700 dark:text-slate-300">Manual artifacts required by license/security:</strong>{' '}
              import Google&apos;s <code className="font-mono">android.jar</code> into <code className="font-mono">sdk</code>, provide a PKCS12 keystore named <code className="font-mono">debug.p12</code> (password <code className="font-mono">&quot;android&quot;</code>; no private keys are hardcoded in the app) into <code className="font-mono">signer</code>, and bundle ARM64 <code className="font-mono">libaapt2.so</code> in <code className="font-mono">jniLibs</code> (required by Android 10+ W^X).
            </p>
          </div>
        )}

        {/* STEP 4: REAL 7-STAGE ON-DEVICE BUILD & LOGS */}
        {step === 4 && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRealBuild()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy === 'compile' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Hammer className="w-3.5 h-3.5" />}
                Build APK On Phone (7-Stage)
              </button>
              <button
                type="button"
                onClick={() => void handleRunPreflight()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {busy === 'preflight' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Pre-Flight Check
              </button>
              <button
                type="button"
                onClick={() => void handleRefreshLogs()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Logs
              </button>
              <label className="inline-flex items-center gap-1.5 ml-auto text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={minifyEnabled}
                  onChange={(e) => setMinifyEnabled(e.target.checked)}
                  className="accent-teal-600"
                />
                Use R8 minify
              </label>
            </div>

            {progress && (
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono text-slate-500">
                  <span className="truncate pr-2">
                    [{progress.stage}] {progress.message}
                  </span>
                  <span className="shrink-0">{progress.percent}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-150 ${
                      buildOutcome && !isVerifiedBuildSuccess ? 'bg-rose-500' : 'bg-teal-500'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, progress.percent))}%` }}
                  />
                </div>
              </div>
            )}

            {/* Strict Verified Build Result Card */}
            {buildOutcome && isVerifiedBuildSuccess && (
              <div className="p-3.5 rounded-lg bg-teal-500/10 border border-teal-500/40 space-y-2">
                <div className="flex items-center gap-2 font-mono text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  VERIFIED BUILD SUCCESS (PackageManager &amp; SHA-256 Passed)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[10px] text-slate-700 dark:text-slate-300">
                  <div>Package: {buildOutcome.packageName}</div>
                  <div>Version: {buildOutcome.versionName || 'n/a'}</div>
                  <div>Size: {Math.round(buildOutcome.sizeBytes / 1024)} KB</div>
                  <div className="truncate">SHA-256: {buildOutcome.sha256}</div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setStep(5)}
                    className="px-3 py-1.5 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
                  >
                    Go to Install APK (Step 5)
                  </button>
                </div>
              </div>
            )}

            {buildOutcome && !isVerifiedBuildSuccess && (
              <div className="p-3.5 rounded-lg bg-rose-500/10 border border-rose-500/40 space-y-2">
                <div className="flex items-center gap-2 font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  BUILD FAILED — STAGE: {buildOutcome.stage.toUpperCase()}
                </div>
                <div className="text-slate-700 dark:text-slate-300">
                  {buildOutcome.error || 'No verified APK archive was produced.'}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleCopyDiagnostic}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-400/50 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <ClipboardCopy className="w-3 h-3" />
                    Copy Error for AI Repair
                  </button>
                  {onOpenCloudBuild && (
                    <button
                      type="button"
                      onClick={onOpenCloudBuild}
                      className="px-2.5 py-1.5 font-medium rounded-lg border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 cursor-pointer"
                    >
                      Fallback: GitHub Actions Cloud Build
                    </button>
                  )}
                </div>
              </div>
            )}

            {preflightResult && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  {preflightResult.status}
                </div>
                <div className="text-slate-600 dark:text-slate-400">{preflightResult.summary}</div>
              </div>
            )}

            <UniversalEditor
              filePath="build-output.log"
              locationLabel="In-app Android build log"
              content={buildLogs}
              readOnly
              initialMode="read"
              minHeightClass="min-h-[180px]"
              maxHeightClass="max-h-[280px]"
              onCopyNotify={onNotify}
            />
          </div>
        )}

        {/* STEP 5: APK EXPORT & INSTALL */}
        {step === 5 && (
          <div className="space-y-3 pt-1">
            <p className="text-slate-600 dark:text-slate-400">
              Install any built APK directly via Android&apos;s native Package Installer (supports <code className="font-mono">content://</code> SAF URIs or app-private file paths). You&apos;ll be prompted once if &ldquo;Install unknown apps&rdquo; is disabled.
            </p>
            {isVerifiedBuildSuccess && buildOutcome && (
              <div className="p-2.5 rounded-lg bg-teal-500/10 border border-teal-500/30 font-mono text-[11px] text-teal-800 dark:text-teal-300 break-all">
                Verified build ready: {buildOutcome.packageName} ({Math.round(buildOutcome.sizeBytes / 1024)} KB)
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={apkUriInput}
                onChange={(e) => setApkUriInput(e.target.value)}
                placeholder="content://... or /data/user/0/.../app-debug.apk"
                className="flex-1 min-w-[220px] px-3 py-2 font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
              <button
                type="button"
                onClick={() => void handleInstallApk()}
                disabled={!apkUriInput.trim() || busy !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Install APK
              </button>
            </div>
            {onOpenCloudBuild && (
              <button
                type="button"
                onClick={onOpenCloudBuild}
                className="px-3.5 py-2 font-medium rounded-lg border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 cursor-pointer"
              >
                Build APK with GitHub Actions (Zero Setup)
              </button>
            )}
          </div>
        )}
      </div>

      {/* Honest Capability Matrix */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-slate-900 dark:text-slate-100">
          Mobile Build Capability Matrix (Honest Status)
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {matrix.map((item) => (
            <div key={item.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-900 dark:text-slate-100">{item.capability}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.detail}</div>
              </div>
              <span
                className={`font-mono text-[10px] font-semibold shrink-0 ${
                  item.status === 'GITHUB CLOUD READY' || item.status === 'TESTED ON DEVICE'
                    ? 'text-teal-600 dark:text-teal-400'
                    : item.status === 'PLATFORM LIMITATION'
                      ? 'text-rose-600 dark:text-rose-400'
                      : item.status === 'OPTIONAL ADVANCED'
                        ? 'text-slate-500 dark:text-slate-400'
                        : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {item.status}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
