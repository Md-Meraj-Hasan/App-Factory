import React, { useState } from 'react';
import {
  AlertCircle,
  Camera,
  Cpu,
  Hammer,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { AndroidProject, GeneratedFile } from '../../types/factory';
import {
  AdbDeviceEntry,
  AdbDeviceInfo,
  localAgentApi,
  LocalAiProviderStatus,
  LocalBuildResponse,
  LocalEnvReadiness,
  LocalLogcatResponse,
  toProjectSlug,
} from '../../services/localAgentBridge';
import {
  estimateLocalAiTier,
  getPhoneFirstCapabilityMatrix,
  installPhoneApk,
  MobileDeviceCapabilities,
  openPhoneTermux,
  pickPhoneSafFolder,
  probeMobileDevice,
} from '../../services/mobileDeviceBridge';

interface LocalAgentTabProps {
  project: AndroidProject;
  files: GeneratedFile[];
  onNotify: (msg: string) => void;
}

export const LocalAgentTab: React.FC<LocalAgentTabProps> = ({ project, files, onNotify }) => {
  const [agentUrl, setAgentUrl] = useState('http://127.0.0.1:4141');
  // Held strictly in React memory (never persisted to localStorage / sessionStorage)
  const [token, setToken] = useState('');
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [readiness, setReadiness] = useState<LocalEnvReadiness | null>(null);
  const [backups, setBackups] = useState<string[]>([]);
  const [buildOffline, setBuildOffline] = useState(true);
  const [buildResult, setBuildResult] = useState<LocalBuildResponse | null>(null);

  const [aiProviders, setAiProviders] = useState<LocalAiProviderStatus[]>([]);
  const [aiProviderChoice, setAiProviderChoice] = useState<'auto' | 'ollama' | 'llamacpp'>('auto');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiAnswer, setAiAnswer] = useState<{ provider: string; model: string; output: string } | null>(null);

  const [devices, setDevices] = useState<AdbDeviceEntry[]>([]);
  const [selectedSerial, setSelectedSerial] = useState('');
  const [deviceInfo, setDeviceInfo] = useState<AdbDeviceInfo | null>(null);
  const [logcat, setLogcat] = useState<LocalLogcatResponse | null>(null);
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);
  const [avds, setAvds] = useState<string[]>([]);
  const [approveUninstall, setApproveUninstall] = useState(false);

  const [phoneCaps, setPhoneCaps] = useState<MobileDeviceCapabilities | null>(null);
  const [safFolderUri, setSafFolderUri] = useState<string | null>(null);
  const [manualApkUri, setManualApkUri] = useState('');

  const slug = toProjectSlug(project.name);
  const phoneMatrix = getPhoneFirstCapabilityMatrix(phoneCaps);
  const aiTier = estimateLocalAiTier(phoneCaps?.totalRamMb || readiness?.totalRamMb || 0);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  const handleConnect = () =>
    runAction('connect', async () => {
      const envRes = await localAgentApi.readiness(agentUrl, token);
      if (!envRes.ok) {
        setConnected(false);
        setError(envRes.error);
        return;
      }
      setConnected(true);
      setReadiness(envRes.data);
      const [aiRes, devRes, emuRes, bakRes] = await Promise.all([
        localAgentApi.aiProviders(agentUrl, token),
        localAgentApi.adbDevices(agentUrl, token),
        localAgentApi.emulatorAvds(agentUrl, token),
        localAgentApi.listBackups(agentUrl, token, slug),
      ]);
      if (aiRes.ok) setAiProviders(aiRes.data.providers);
      if (devRes.ok) {
        setDevices(devRes.data.devices);
        if (devRes.data.devices[0]) setSelectedSerial(devRes.data.devices[0].serial);
      }
      if (emuRes.ok) setAvds(emuRes.data.avds);
      if (bakRes.ok) setBackups(bakRes.data.backups);
      onNotify(`Connected to Nice Local Developer Agent v${envRes.data.agentVersion}.`);
    });

  const handleSync = () =>
    runAction('sync', async () => {
      const res = await localAgentApi.syncProject(agentUrl, token, slug, files);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const bakRes = await localAgentApi.listBackups(agentUrl, token, slug);
      if (bakRes.ok) setBackups(bakRes.data.backups);
      onNotify(`Synced ${res.data.written} file(s) to ${res.data.projectDir}.`);
    });

  const handleBuild = () =>
    runAction('build', async () => {
      const res = await localAgentApi.compileBuild(agentUrl, token, {
        slug,
        artifactType: project.buildConfig.artifactType || 'apk_debug',
        offline: buildOffline,
        runTests: true,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setBuildResult(res.data);
      onNotify(res.data.ok ? 'Local Gradle build succeeded.' : 'Local Gradle build failed — inspect logs.');
    });

  const handleRestore = (backupId: string) =>
    runAction('restore', async () => {
      const res = await localAgentApi.restoreBackup(agentUrl, token, slug, backupId);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onNotify(`Restored ${slug} from ${res.data.restoredFrom}.`);
    });

  const handleLocalInfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim()) return;
    void runAction('infer', async () => {
      const res = await localAgentApi.aiInfer(agentUrl, token, {
        provider: aiProviderChoice,
        prompt: aiPrompt.trim(),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setAiAnswer(res.data);
    });
  };

  const handleRefreshDevices = () =>
    runAction('devices', async () => {
      const res = await localAgentApi.adbDevices(agentUrl, token);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDevices(res.data.devices);
      if (!selectedSerial && res.data.devices[0]) setSelectedSerial(res.data.devices[0].serial);
    });

  const handleDeviceInfo = () =>
    selectedSerial &&
    runAction('devinfo', async () => {
      const res = await localAgentApi.adbDeviceInfo(agentUrl, token, selectedSerial);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDeviceInfo(res.data);
    });

  const handleInstall = () =>
    selectedSerial &&
    runAction('install', async () => {
      const res = await localAgentApi.adbInstall(agentUrl, token, selectedSerial, slug);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onNotify(`Installed APK on ${selectedSerial}.`);
    });

  const handleLaunch = () =>
    selectedSerial &&
    runAction('launch', async () => {
      const pkg =
        project.buildConfig.variant === 'debug' ? `${project.packageName}.debug` : project.packageName;
      const res = await localAgentApi.adbLaunch(agentUrl, token, selectedSerial, pkg);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onNotify(`Launched ${pkg} on ${selectedSerial}.`);
    });

  const handleLogcat = () =>
    selectedSerial &&
    runAction('logcat', async () => {
      const res = await localAgentApi.adbLogcat(agentUrl, token, selectedSerial, 250);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setLogcat(res.data);
    });

  const handleScreenshot = () =>
    selectedSerial &&
    runAction('shot', async () => {
      const res = await localAgentApi.adbScreenshot(agentUrl, token, selectedSerial);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setScreenshotUrl(`data:${res.data.mimeType};base64,${res.data.imageBase64}`);
    });

  const handleUninstall = () =>
    selectedSerial &&
    approveUninstall &&
    runAction('uninstall', async () => {
      const pkg =
        project.buildConfig.variant === 'debug' ? `${project.packageName}.debug` : project.packageName;
      const res = await localAgentApi.adbUninstall(agentUrl, token, selectedSerial, pkg);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setApproveUninstall(false);
      onNotify(`Uninstalled ${pkg} from ${selectedSerial}.`);
    });

  const handleProbePhone = () =>
    runAction('probe-phone', async () => {
      const caps = await probeMobileDevice();
      setPhoneCaps(caps);
      onNotify(
        caps.source === 'native-android'
          ? `Detected ${caps.model || 'Android phone'} (${caps.primaryAbi}, ~${caps.totalRamMb} MB RAM).`
          : 'Running in web sandbox — browser estimates shown (install APK for native hardware probe).'
      );
    });

  const handlePickSafFolder = () =>
    runAction('saf-folder', async () => {
      const res = await pickPhoneSafFolder();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSafFolderUri(res.uri);
      onNotify('Selected storage folder with persistable SAF access.');
    });

  const handleOpenTermux = () =>
    runAction('open-termux', async () => {
      const res = await openPhoneTermux();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onNotify('Launched Termux on your phone.');
    });

  const handleInstallApkDirect = () =>
    runAction('install-direct', async () => {
      const val = manualApkUri.trim();
      const res = await installPhoneApk(
        val.startsWith('content://') ? { contentUri: val } : { apkPath: val }
      );
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onNotify('Opened Android Package Installer.');
    });

  return (
    <div className="space-y-5">
      {/* Mobile-First Phone Builder Panel */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-teal-500/30 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Mobile-First Phone Builder (No PC / Windows Required)
            </h3>
            <p className="text-slate-500 dark:text-slate-400 mt-0.5">
              Build, store, install, and test apps directly on your Android phone using Termux ARM64 (<code className="font-mono">mobile-builder/setup-termux.sh</code>), native Android SAF storage, and Wireless Debugging. Cloud Build remains an optional fallback.
            </p>
          </div>
          <span className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">
            UNTESTED ON PHONE
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleProbePhone()}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
          >
            {busy === 'probe-phone' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Smartphone className="w-3.5 h-3.5" />}
            Check Phone Hardware
          </button>
          <button
            type="button"
            onClick={() => void handlePickSafFolder()}
            disabled={busy !== null}
            className="px-3 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Pick SAF Folder / SD Card
          </button>
          <button
            type="button"
            onClick={() => void handleOpenTermux()}
            disabled={busy !== null}
            className="px-3 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Open Termux
          </button>
        </div>

        {safFolderUri && (
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] break-all">
            SAF Folder URI: {safFolderUri}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Hardware-Aware Local AI Recommendation
            </div>
            <div className="text-teal-700 dark:text-teal-300 font-mono text-[11px]">{aiTier.label}</div>
            <div className="text-slate-600 dark:text-slate-400">{aiTier.recommendedModel}</div>
            <div className="text-[11px] text-slate-500">{aiTier.note}</div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Direct On-Phone APK Installer
            </div>
            <div className="flex gap-2 mt-1">
              <input
                type="text"
                value={manualApkUri}
                onChange={(e) => setManualApkUri(e.target.value)}
                placeholder="content://... or /path/to/app-debug.apk"
                className="flex-1 min-w-0 px-2.5 py-1.5 font-mono text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={() => void handleInstallApkDirect()}
                disabled={!manualApkUri.trim() || busy !== null}
                className="px-2.5 py-1.5 font-medium rounded border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 disabled:opacity-40 cursor-pointer shrink-0"
              >
                Install APK
              </button>
            </div>
            <div className="text-[11px] text-slate-500">
              Android 11+ non-ADB testing: use <code className="font-mono">mobile-builder/wireless-adb-helper.sh</code> in Termux.
            </div>
          </div>
        </div>

        {phoneCaps && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-400">Source / ABI</div>
              <div className="font-mono">{phoneCaps.primaryAbi}</div>
            </div>
            <div className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-400">RAM (est/total)</div>
              <div className="font-mono">{phoneCaps.totalRamMb ? `${phoneCaps.totalRamMb} MB` : 'Unknown'}</div>
            </div>
            <div className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-400">Free Storage</div>
              <div className="font-mono">{phoneCaps.freeStorageMb ? `${phoneCaps.freeStorageMb} MB` : 'Unknown'}</div>
            </div>
            <div className="p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-400">Termux / Shizuku</div>
              <div className="font-mono">
                {phoneCaps.termuxInstalled ? 'Termux ✓' : 'Termux —'} · {phoneCaps.shizukuInstalled ? 'Shizuku ✓' : 'Shizuku —'}
              </div>
            </div>
          </div>
        )}

        <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
          {phoneMatrix.map((item) => (
            <div key={item.id} className="py-2.5 flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-900 dark:text-slate-100">{item.capability}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.detail}</div>
              </div>
              <span
                className={`font-mono text-[10px] font-semibold shrink-0 ${
                  item.status === 'TESTED ON DEVICE'
                    ? 'text-teal-600 dark:text-teal-400'
                    : item.status === 'PLATFORM LIMITATION'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {item.status}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Loopback Build Agent Card (Phone Termux ARM64 primary, PC optional) */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              On-Device Build Agent (Termux ARM64 · Desktop Optional)
            </h3>
            <p className="text-slate-500 dark:text-slate-400 mt-0.5">
              On your phone, start <code className="font-mono">bash mobile-builder/start-phone.sh</code> inside Termux (optional desktop: <code className="font-mono">local-agent/start-windows.bat</code>), then paste the startup Bearer token below. Token stays in memory only.
            </p>
          </div>
          <span className={`font-mono text-[11px] font-semibold ${connected ? 'text-teal-600 dark:text-teal-400' : 'text-slate-400'}`}>
            {connected ? 'CONNECTED' : 'DISCONNECTED'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
          <input
            type="text"
            value={agentUrl}
            onChange={(e) => setAgentUrl(e.target.value)}
            placeholder="http://127.0.0.1:4141"
            className="md:col-span-4 px-3 py-2 font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste startup Bearer token"
            className="md:col-span-5 px-3 py-2 font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          />
          <button
            type="button"
            onClick={() => void handleConnect()}
            disabled={busy === 'connect' || !token.trim()}
            className="md:col-span-3 inline-flex items-center justify-center gap-1.5 px-3 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 cursor-pointer"
          >
            {busy === 'connect' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Connect & Check PC
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Environment Readiness + Local Build */}
      {connected && readiness && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                PC Toolchain Readiness ({readiness.platform})
              </span>
              <span className="font-mono font-semibold text-teal-600 dark:text-teal-400">
                {readiness.overallOfflineBuild}
              </span>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {readiness.components.map((c) => (
                <div key={c.id} className="px-4 py-2.5 flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{c.name}</div>
                    <div className="text-[11px] text-slate-500">{c.detail}</div>
                  </div>
                  <span
                    className={`font-mono text-[10px] shrink-0 ${
                      c.state === 'READY'
                        ? 'text-teal-600 dark:text-teal-400'
                        : c.state === 'PARTIALLY READY'
                          ? 'text-amber-500'
                          : 'text-rose-500'
                    }`}
                  >
                    {c.state}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Hammer className="w-4 h-4 text-teal-500" />
              Sync, Backup & Local Gradle Build
            </div>
            <div className="flex flex-wrap gap-2 items-center">
              <button
                type="button"
                onClick={() => void handleSync()}
                disabled={busy === 'sync'}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Sync Project to PC
              </button>
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={buildOffline}
                  onChange={(e) => setBuildOffline(e.target.checked)}
                  className="accent-teal-600"
                />
                --offline
              </label>
              <button
                type="button"
                onClick={() => void handleBuild()}
                disabled={busy === 'build'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
              >
                {busy === 'build' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Compile {project.buildConfig.artifactType || 'apk_debug'}
              </button>
            </div>
            {backups.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-medium text-slate-700 dark:text-slate-300">Backups</div>
                {backups.slice(0, 4).map((b) => (
                  <div key={b} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="truncate text-slate-500">{b}</span>
                    <button
                      type="button"
                      onClick={() => void handleRestore(b)}
                      className="inline-flex items-center gap-1 text-teal-600 dark:text-teal-400 hover:underline cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" /> Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
            {buildResult && (
              <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className={buildResult.ok ? 'text-teal-600 font-medium' : 'text-rose-500 font-medium'}>
                  Build {buildResult.ok ? 'Succeeded' : `Failed (exit ${buildResult.exitCode})`}
                </div>
                {buildResult.sha256 && (
                  <div className="font-mono text-[10px] text-slate-500 break-all">
                    SHA-256: {buildResult.sha256}
                  </div>
                )}
                <pre className="p-2 rounded bg-slate-950 text-slate-200 font-mono text-[10px] max-h-40 overflow-auto">
                  {buildResult.logs}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Local AI Providers (Ollama & llama.cpp) */}
      {connected && (
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Cpu className="w-4 h-4 text-teal-500" />
            Local AI Runtime (Ollama / llama.cpp)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {aiProviders.map((p) => (
              <div key={p.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{p.name}</span>
                  <span className={`font-mono text-[10px] ${p.online ? 'text-teal-600' : 'text-slate-400'}`}>
                    {p.online ? 'ONLINE' : p.error || 'OFFLINE'}
                  </span>
                </div>
                <div className="font-mono text-[10px] text-slate-500 mt-1">{p.baseUrl}</div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                  Models: {p.models.length > 0 ? p.models.join(', ') : 'none detected'}
                </div>
              </div>
            ))}
          </div>
          <form onSubmit={handleLocalInfer} className="flex flex-wrap gap-2">
            <select
              value={aiProviderChoice}
              onChange={(e) => setAiProviderChoice(e.target.value as 'auto' | 'ollama' | 'llamacpp')}
              className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="auto">Auto Fallback</option>
              <option value="ollama">Ollama</option>
              <option value="llamacpp">llama.cpp</option>
            </select>
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="Test local model inference prompt..."
              className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            />
            <button
              type="submit"
              disabled={busy === 'infer' || !aiPrompt.trim()}
              className="px-3.5 py-2 font-medium text-white bg-slate-900 dark:bg-teal-600 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              Run Local AI
            </button>
          </form>
          {aiAnswer && (
            <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 whitespace-pre-wrap text-[11px]">
              [{aiAnswer.provider} / {aiAnswer.model}]{'\n'}
              {aiAnswer.output}
            </pre>
          )}
        </div>
      )}

      {/* ADB Real Device & Emulator Testing */}
      {connected && (
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Smartphone className="w-4 h-4 text-teal-500" />
              ADB Real Device & Emulator Testing
            </div>
            <button
              type="button"
              onClick={() => void handleRefreshDevices()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> Refresh Devices
            </button>
          </div>

          <div className="flex flex-wrap gap-2 items-center">
            <select
              value={selectedSerial}
              onChange={(e) => setSelectedSerial(e.target.value)}
              className="min-w-[200px] px-3 py-2 font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <option value="">{devices.length ? 'Select device...' : 'No ADB devices detected'}</option>
              {devices.map((d) => (
                <option key={d.serial} value={d.serial}>
                  {d.serial} ({d.state}) {d.model}
                </option>
              ))}
            </select>
            <button type="button" disabled={!selectedSerial} onClick={() => void handleDeviceInfo()} className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer">
              Info
            </button>
            <button type="button" disabled={!selectedSerial} onClick={() => void handleInstall()} className="px-3 py-2 rounded-lg bg-teal-600 text-white disabled:opacity-40 cursor-pointer">
              Install APK
            </button>
            <button type="button" disabled={!selectedSerial} onClick={() => void handleLaunch()} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer">
              <Play className="w-3 h-3" /> Launch
            </button>
            <button type="button" disabled={!selectedSerial} onClick={() => void handleLogcat()} className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer">
              Logcat
            </button>
            <button type="button" disabled={!selectedSerial} onClick={() => void handleScreenshot()} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer">
              <Camera className="w-3 h-3" /> Screenshot
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <input
                type="checkbox"
                checked={approveUninstall}
                onChange={(e) => setApproveUninstall(e.target.checked)}
                className="accent-rose-600"
              />
              Approve uninstall of test APK
            </label>
            <button
              type="button"
              disabled={!selectedSerial || !approveUninstall}
              onClick={() => void handleUninstall()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" /> Uninstall APK
            </button>
          </div>

          {deviceInfo && (
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 font-mono text-[11px]">
              {deviceInfo.model} · Android {deviceInfo.androidVersion} (API {deviceInfo.sdkInt}) · {deviceInfo.abi}
            </div>
          )}

          {avds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-500">Emulators:</span>
              {avds.map((avd) => (
                <button
                  key={avd}
                  type="button"
                  onClick={() =>
                    void runAction('emu', async () => {
                      const res = await localAgentApi.emulatorStart(agentUrl, token, avd);
                      if (res.ok) onNotify(`Launching emulator ${avd}...`);
                      else setError(res.error);
                    })
                  }
                  className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 font-mono text-[11px] cursor-pointer"
                >
                  Start {avd}
                </button>
              ))}
            </div>
          )}

          {logcat && (
            <div className="space-y-1.5">
              <div className="font-medium text-slate-700 dark:text-slate-300">
                Logcat ({logcat.crashes.length} crash signature(s) found)
              </div>
              <pre className="p-2 rounded bg-slate-950 text-slate-200 font-mono text-[10px] max-h-48 overflow-auto">
                {logcat.logs || '(empty)'}
              </pre>
            </div>
          )}

          {screenshotUrl && (
            <img
              src={screenshotUrl}
              alt="Connected Android device screenshot"
              className="max-h-72 rounded-lg border border-slate-200 dark:border-slate-800"
            />
          )}
        </div>
      )}
    </div>
  );
};
