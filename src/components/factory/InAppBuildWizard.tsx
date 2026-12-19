import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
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
import { toProjectSlug } from '../../services/localAgentBridge';
import {
  DEFAULT_NATIVE_COMPONENTS,
  estimateLocalAiTier,
  fetchNativeBuildLogs,
  fetchNativeEngineStatus,
  getPhoneFirstCapabilityMatrix,
  importNativeComponent,
  installPhoneApk,
  MobileDeviceCapabilities,
  NativeComponentSlot,
  NativeEngineStatus,
  pickPhoneSafFolder,
  prepareNativeEngine,
  probeMobileDevice,
  runNativeBuildPreflight,
  saveProjectToPhoneStorage,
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
  { id: 4, title: 'Logs' },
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
  const [preflightResult, setPreflightResult] = useState<{ status: string; summary: string } | null>(null);
  const [buildLogs, setBuildLogs] = useState<string>(
    'No in-app build logs recorded yet. Complete Steps 2–3 and tap Run In-App Pre-Flight.'
  );
  const [apkUriInput, setApkUriInput] = useState('');

  const slug = toProjectSlug(project.name);
  const aiTier = estimateLocalAiTier(caps?.totalRamMb || 0);
  const matrix = getPhoneFirstCapabilityMatrix(caps, engine);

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
      setLastImportInfo(`Imported ${res.fileName} (${Math.round(res.sizeBytes / 1024)} KB) · SHA-256: ${res.sha256.slice(0, 16)}…`);
      const st = await fetchNativeEngineStatus();
      setEngine(st.status);
      onNotify(`Imported ${res.fileName} into ${slot}.`);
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

        {/* STEP 3: BUILD COMPONENTS & DEPENDENCY INSTALL */}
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
                        Import JAR/ZIP
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">
              Android 10+ requires native executables such as <code className="font-mono">libaapt2.so</code> to be packaged inside the APK&apos;s <code className="font-mono">jniLibs</code> directory during app build. Until bundled and tested on a physical phone, use GitHub Actions cloud build.
            </p>
          </div>
        )}

        {/* STEP 4: IN-APP PRE-FLIGHT & BUILD LOGS */}
        {step === 4 && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleRunPreflight()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
              >
                {busy === 'preflight' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Run In-App Pre-Flight
              </button>
              <button
                type="button"
                onClick={() => void handleRefreshLogs()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Logs
              </button>
            </div>
            {preflightResult && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  {preflightResult.status}
                </div>
                <div className="text-slate-600 dark:text-slate-400">{preflightResult.summary}</div>
              </div>
            )}
            <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto max-h-60 whitespace-pre-wrap">
              {buildLogs}
            </pre>
          </div>
        )}

        {/* STEP 5: APK EXPORT & INSTALL */}
        {step === 5 && (
          <div className="space-y-3 pt-1">
            <p className="text-slate-600 dark:text-slate-400">
              Install any built APK directly via Android&apos;s native Package Installer (supports <code className="font-mono">content://</code> SAF URIs or app-private file paths). You&apos;ll be prompted once if &ldquo;Install unknown apps&rdquo; is disabled.
            </p>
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
