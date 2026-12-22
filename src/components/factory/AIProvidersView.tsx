import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  getApiJson,
  getSavedServerUrl,
  isNativeApk,
  isValidBackendUrl,
  postAiJson,
  setSavedServerUrl,
} from '../../services/aiClient';
import {
  DEFAULT_LOCAL_MODEL_CATALOG,
  LocalAiRuntimeStatus,
  LocalServerHealth,
  probeLocalInferenceServer,
} from '../../services/programmingWorkspaceService';
import {
  deleteLocalGgufModel,
  downloadLocalGgufModel,
  fetchLocalAiStatus,
  subscribeLocalModelProgress,
} from '../../services/mobileDeviceBridge';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { ACTION_ICONS } from '../../ui/iconRegistry';

interface ProviderStatus {
  id: 'gemini' | 'deepseek' | 'openai' | 'openrouter' | 'groq';
  name: string;
  envVar: string;
  defaultModel: string;
  endpointLabel: string;
  description: string;
  configured: boolean;
  keySource: 'env' | 'none';
  usage: {
    requests: number;
    successes: number;
    failures: number;
    lastLatencyMs: number | null;
    lastUsedAt: string | null;
    lastStatus: 'untested' | 'ok' | 'error';
    lastError: string | null;
  };
}

interface ProviderPrefs {
  primaryProvider: ProviderStatus['id'];
  backupProvider: ProviderStatus['id'] | 'none';
  autoFallback: boolean;
}

interface ProvidersSnapshot {
  providers: ProviderStatus[];
  preferences: ProviderPrefs;
  securityNote: string;
}

interface AIProvidersViewProps {
  onNotify: (msg: string) => void;
}

export const AIProvidersView: React.FC<AIProvidersViewProps> = ({ onNotify }) => {
  const inApk = isNativeApk();

  const [snapshot, setSnapshot] = useState<ProvidersSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Custom backend URL (primarily for installed Android APK)
  const [serverUrl, setServerUrl] = useState(() => getSavedServerUrl());
  const [serverError, setServerError] = useState<string | null>(null);

  // Offline / Local AI Runtime & Server Manager (moved cleanly from Programming Workspace)
  const [localStatus, setLocalStatus] = useState<LocalAiRuntimeStatus>({
    source: inApk ? 'native-android' : 'browser-sandbox',
    nativeRuntimePresent: false,
    runtimeDetail: inApk
      ? 'Tap Check Runtime to inspect device RAM, storage, and packaged llama.cpp runtime.'
      : 'Browser mode connects to a local Ollama or llama.cpp server (e.g. 127.0.0.1:11434) for real offline inference.',
    totalRamMb: 0,
    availableRamMb: 0,
    freeStorageMb: 0,
    modelsDir: 'filesDir/local-ai/models',
    models: DEFAULT_LOCAL_MODEL_CATALOG,
  });
  const [localServerUrl, setLocalServerUrl] = useState(() => {
    try {
      return localStorage.getItem('naf_offline_server_url') || 'http://127.0.0.1:11434';
    } catch {
      return 'http://127.0.0.1:11434';
    }
  });
  const [selectedLocalModel, setSelectedLocalModel] = useState(() => {
    try {
      return localStorage.getItem('naf_offline_selected_model') || '';
    } catch {
      return '';
    }
  });
  const [localServerHealth, setLocalServerHealth] = useState<LocalServerHealth | null>(null);
  const [localBusy, setLocalBusy] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [modelProgress, setModelProgress] = useState<{ modelId: string; percent: number; message: string } | null>(null);
  const [failedDownloads, setFailedDownloads] = useState<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const res = await getApiJson<ProvidersSnapshot>('/api/ai/providers');
    setLoading(false);
    if (res.ok) {
      setSnapshot(res.data);
    } else if (res.fallbackToLocal) {
      setLoadError('Backend server unreachable. Configure your HTTPS server URL below if using the installed APK.');
    } else {
      setLoadError(res.error);
    }
  }, []);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  useEffect(() => {
    try {
      localStorage.setItem('naf_offline_server_url', localServerUrl);
    } catch {
      // Ignore
    }
  }, [localServerUrl]);

  useEffect(() => {
    try {
      localStorage.setItem('naf_offline_selected_model', selectedLocalModel);
    } catch {
      // Ignore
    }
  }, [selectedLocalModel]);

  useEffect(() => {
    let active = true;
    let removeFn: (() => Promise<void>) | null = null;
    void subscribeLocalModelProgress((ev) => {
      if (active) setModelProgress(ev);
    }).then((unsub) => {
      if (active) removeFn = unsub;
      else void unsub();
    });
    return () => {
      active = false;
      abortRef.current?.abort();
      if (removeFn) void removeFn();
    };
  }, []);

  const handleSavePrefs = async (patch: Partial<ProviderPrefs>) => {
    if (!snapshot) return;
    const nextPrefs: ProviderPrefs = { ...snapshot.preferences, ...patch };
    setSavingPrefs(true);
    const res = await postAiJson<{ ok: boolean } & ProvidersSnapshot>(
      '/api/ai/providers/preferences',
      nextPrefs
    );
    setSavingPrefs(false);
    if (res.ok) {
      setSnapshot({
        providers: res.data.providers,
        preferences: res.data.preferences,
        securityNote: res.data.securityNote,
      });
      onNotify('Saved AI provider routing preferences.');
    } else if (!res.fallbackToLocal) {
      onNotify(res.error);
    }
  };

  const handleTestProvider = async (providerId: ProviderStatus['id']) => {
    setTestingId(providerId);
    const res = await postAiJson<{
      ok: boolean;
      message?: string;
      error?: string;
      snapshot?: ProvidersSnapshot;
    }>('/api/ai/providers/test', { providerId });
    setTestingId(null);
    if (res.ok) {
      setTestResults((prev) => ({
        ...prev,
        [providerId]: {
          ok: res.data.ok,
          text: res.data.message || res.data.error || (res.data.ok ? 'Connection verified.' : 'Failed.'),
        },
      }));
      if (res.data.snapshot) setSnapshot(res.data.snapshot);
      onNotify(res.data.ok ? `${providerId.toUpperCase()} connection verified.` : (res.data.error || 'Test failed.'));
    } else {
      const msg = res.fallbackToLocal ? 'Server unreachable.' : res.error;
      setTestResults((prev) => ({ ...prev, [providerId]: { ok: false, text: msg } }));
      onNotify(msg);
      void loadProviders();
    }
  };

  const handleSaveServerUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = serverUrl.trim();
    if (trimmed && !isValidBackendUrl(trimmed)) {
      setServerError('Enter a valid HTTPS URL (or localhost for development).');
      return;
    }
    setServerError(null);
    setSavedServerUrl(trimmed);
    onNotify(trimmed ? 'Backend server URL saved.' : 'Cleared custom backend URL.');
    void loadProviders();
  };

  const handleProbeLocalServer = async (endpointOverride?: string) => {
    const targetUrl = (endpointOverride ?? localServerUrl).trim();
    if (endpointOverride !== undefined) setLocalServerUrl(endpointOverride);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLocalBusy('probe');
    setLocalError(null);
    try {
      const health = await probeLocalInferenceServer(targetUrl, { signal: controller.signal });
      setLocalServerHealth(health);
      if (health.reachable && health.models.length > 0) {
        setSelectedLocalModel((prev) => (health.models.includes(prev) ? prev : health.models[0]));
        onNotify(`Connected to local ${health.provider} (${health.models.length} model(s)).`);
      } else {
        setSelectedLocalModel('');
        setLocalError(health.error || 'Server reachable but no models installed.');
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setLocalBusy(null);
    }
  };

  const refreshLocalRuntime = async () => {
    setLocalBusy('runtime');
    setLocalError(null);
    try {
      const res = await fetchLocalAiStatus();
      if (res.ok) {
        setLocalStatus({ source: 'native-android', ...res.data });
        onNotify('Refreshed device RAM, storage, and local model status.');
      } else {
        setLocalError(res.error);
      }
    } finally {
      setLocalBusy(null);
    }
  };

  const handleDownloadModel = async (modelId: string) => {
    setLocalBusy(`dl-${modelId}`);
    setLocalError(null);
    setFailedDownloads((prev) => {
      const next = { ...prev };
      delete next[modelId];
      return next;
    });
    setModelProgress({ modelId, percent: 0, message: `Starting ${modelId} download…` });
    try {
      const res = await downloadLocalGgufModel(modelId);
      if (!res.ok) {
        setFailedDownloads((prev) => ({ ...prev, [modelId]: res.error }));
        setLocalError(res.error);
        setModelProgress(null);
        return;
      }
      onNotify(`Downloaded & verified ${modelId}.`);
      await refreshLocalRuntime();
    } finally {
      setLocalBusy(null);
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    setLocalBusy(`del-${modelId}`);
    try {
      const ok = await deleteLocalGgufModel(modelId);
      if (ok) {
        onNotify(`Deleted local model ${modelId}.`);
        await refreshLocalRuntime();
      } else {
        setLocalError('Could not delete model file.');
      }
    } finally {
      setLocalBusy(null);
    }
  };

  const copyEnvVar = async (envVar: string) => {
    try {
      await navigator.clipboard.writeText(envVar);
      setCopiedKey(envVar);
      onNotify(`Copied ${envVar}`);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      onNotify('Copy blocked by browser clipboard permissions.');
    }
  };

  const RefreshIcon = ACTION_ICONS.regenerate;
  const ServerIcon = ACTION_ICONS.server;
  const SecurityIcon = ACTION_ICONS.security;
  const CopyIcon = ACTION_ICONS.copy;
  const CheckIcon = ACTION_ICONS.check;
  const LoadingIcon = ACTION_ICONS.loading;
  const DownloadIcon = ACTION_ICONS.download;
  const TrashIcon = ACTION_ICONS.delete;
  const ErrorIcon = ACTION_ICONS.error;

  const providers = snapshot?.providers || [];
  const prefs = snapshot?.preferences;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#2a2f3b]">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-[#eceef2] flex items-center gap-2">
            <ServerIcon className={ICON_SIZES.md} />
            <span>AI Providers</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#848d9e]">
            Configure cloud provider routing, backup fallback, connection tests, usage status, and offline local AI servers.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadProviders()}
          disabled={loading}
          className={UI_TOKENS.btnSecondary}
        >
          <RefreshIcon className={`${ICON_SIZES.xs} ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh status</span>
        </button>
      </div>

      {/* Security Notice */}
      <div className="rounded-xl border border-teal-500/25 bg-teal-500/5 p-3.5 flex items-start gap-2.5 text-xs text-slate-700 dark:text-[#cbd5e1]">
        <SecurityIcon className={`${ICON_SIZES.sm} text-teal-600 dark:text-teal-400 shrink-0 mt-0.5`} />
        <div className="space-y-1">
          <div className="font-semibold text-slate-900 dark:text-[#eceef2]">Server-side key storage only</div>
          <p className="text-slate-600 dark:text-[#9ca3af]">
            {snapshot?.securityNote ||
              'API keys are read strictly from server-side environment variables (.env / hosting Secrets). They are never accepted in client forms, stored in localStorage, or sent back to the browser.'}
          </p>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
          <ErrorIcon className={`${ICON_SIZES.xs} shrink-0 mt-0.5`} />
          <span>{loadError}</span>
        </div>
      )}

      {/* Primary / Backup / Automatic Fallback Routing */}
      {prefs && (
        <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
                Routing &amp; Automatic Fallback
              </h3>
              <p className="text-xs text-slate-500 dark:text-[#848d9e]">
                Applies to server-routed AI requests such as Programming Workspace. Saved in server preferences.
              </p>
            </div>
            {savingPrefs && <span className="text-xs text-teal-600 dark:text-teal-400">Saving…</span>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1.5">
              <span className="font-medium text-slate-700 dark:text-[#cbd5e1]">Primary provider</span>
              <select
                value={prefs.primaryProvider}
                onChange={(e) => void handleSavePrefs({ primaryProvider: e.target.value as ProviderStatus['id'] })}
                className={`w-full px-3 py-2 ${UI_TOKENS.input}`}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.configured ? 'Configured' : 'Key missing'})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5">
              <span className="font-medium text-slate-700 dark:text-[#cbd5e1]">Backup provider</span>
              <select
                value={prefs.backupProvider}
                onChange={(e) =>
                  void handleSavePrefs({ backupProvider: e.target.value as ProviderStatus['id'] | 'none' })
                }
                className={`w-full px-3 py-2 ${UI_TOKENS.input}`}
              >
                <option value="none">None (no designated backup)</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.configured ? 'Configured' : 'Key missing'})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex items-center justify-between gap-4 pt-3 border-t border-slate-200 dark:border-[#2a2f3b] text-xs cursor-pointer">
            <div>
              <div className="font-medium text-slate-900 dark:text-[#eceef2]">Automatic AI fallback</div>
              <div className="text-slate-500 dark:text-[#848d9e]">
                When the primary online provider is missing a key or fails, automatically try the backup provider (and any other configured cloud provider). Offline Mode never switches to cloud.
              </div>
            </div>
            <input
              type="checkbox"
              checked={prefs.autoFallback}
              onChange={(e) => void handleSavePrefs({ autoFallback: e.target.checked })}
              className="w-4 h-4 accent-teal-600 shrink-0"
            />
          </label>
        </section>
      )}

      {/* Cloud Provider Cards */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
          Cloud API Providers ({providers.length})
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {providers.map((p) => {
            const testRes = testResults[p.id];
            const isPrimary = prefs?.primaryProvider === p.id;
            const isBackup = prefs?.backupProvider === p.id;
            return (
              <div key={p.id} className={`rounded-xl p-4 space-y-3 flex flex-col ${UI_TOKENS.surface}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-[#eceef2]">{p.name}</h4>
                      {isPrimary && (
                        <span className="text-[10px] font-mono uppercase text-teal-600 dark:text-teal-400">
                          Primary
                        </span>
                      )}
                      {isBackup && (
                        <span className="text-[10px] font-mono uppercase text-sky-600 dark:text-sky-400">
                          Backup
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-[#848d9e] mt-0.5">{p.description}</p>
                  </div>
                  <span
                    className={`font-mono text-[10.5px] font-semibold shrink-0 ${
                      p.configured ? UI_TOKENS.stateSuccess : UI_TOKENS.stateWarning
                    }`}
                  >
                    {p.configured ? 'CONFIGURED' : 'KEY MISSING'}
                  </span>
                </div>

                <div className="text-[11px] space-y-1.5 border-t border-slate-100 dark:border-[#20242e] pt-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#848d9e]">Server Env Var</span>
                    <button
                      type="button"
                      onClick={() => void copyEnvVar(p.envVar)}
                      className="inline-flex items-center gap-1 font-mono text-slate-800 dark:text-[#eceef2] hover:text-teal-600 dark:hover:text-teal-400 cursor-pointer"
                      title="Copy environment variable name"
                    >
                      <span>{p.envVar}</span>
                      {copiedKey === p.envVar ? (
                        <CheckIcon className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <CopyIcon className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#848d9e]">Model</span>
                    <span className="font-mono text-slate-700 dark:text-[#cbd5e1] truncate">{p.defaultModel}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-[#848d9e]">Usage (ok / fail)</span>
                    <span className="font-mono text-slate-700 dark:text-[#cbd5e1] tabular-nums">
                      {p.usage.requests} req · {p.usage.successes} / {p.usage.failures}
                      {p.usage.lastLatencyMs !== null ? ` · ${p.usage.lastLatencyMs}ms` : ''}
                    </span>
                  </div>
                </div>

                {p.usage.lastError && !testRes && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 break-words">
                    Last error: {p.usage.lastError}
                  </p>
                )}

                {testRes && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] border ${
                      testRes.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                        : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {testRes.text}
                  </div>
                )}

                <div className="mt-auto pt-1 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => void handleTestProvider(p.id)}
                    disabled={testingId !== null}
                    className={UI_TOKENS.btnSecondary}
                  >
                    {testingId === p.id ? (
                      <LoadingIcon className={`${ICON_SIZES.xs} animate-spin`} />
                    ) : (
                      <RefreshIcon className={ICON_SIZES.xs} />
                    )}
                    <span>Test connection</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Custom Backend Server URL (for installed Android APK) */}
      <section className={`rounded-xl p-5 space-y-3 ${UI_TOKENS.surface}`}>
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
            Custom Backend Server URL
          </h3>
          <p className="text-xs text-slate-500 dark:text-[#848d9e] mt-0.5">
            {inApk
              ? 'Installed Android APK detected. Point to your deployed HTTPS Nice App Factory backend server.'
              : 'Optional override when running against a remote Nice App Factory server.'}
          </p>
        </div>
        <form onSubmit={handleSaveServerUrl} className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="https://app-factory-c7il.onrender.com"
            className={`flex-1 px-3 py-2 text-xs ${UI_TOKENS.input}`}
          />
          <button type="submit" className={UI_TOKENS.btnPrimary}>Save URL</button>
        </form>
        {serverError && <p className="text-xs text-red-600 dark:text-red-400">{serverError}</p>}
      </section>

      {/* Local / Offline AI Providers (Moved from Programming Workspace) */}
      <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
              Offline / Local AI Providers (Ollama · llama.cpp · GGUF)
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#848d9e] mt-0.5">
              Connect a local model server or manage Android app-private GGUF models. Offline Mode never falls back to cloud AI.
            </p>
          </div>
          {inApk && (
            <button
              type="button"
              onClick={() => void refreshLocalRuntime()}
              disabled={localBusy !== null}
              className={UI_TOKENS.btnSecondary}
            >
              <RefreshIcon className={ICON_SIZES.xs} />
              <span>Check Runtime</span>
            </button>
          )}
        </div>

        <p className="text-xs text-slate-600 dark:text-[#9ca3af]">{localStatus.runtimeDetail}</p>

        {/* Local Server URL & Probe */}
        <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-[#2a2f3b]">
          <div className="flex flex-wrap gap-1.5">
            {['http://127.0.0.1:11434', 'http://10.0.2.2:11434', 'http://127.0.0.1:8080'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => void handleProbeLocalServer(preset)}
                disabled={localBusy !== null}
                className="px-2 py-1 rounded border border-slate-200 dark:border-[#2a2f3b] font-mono text-[11px] hover:border-teal-500/50 cursor-pointer disabled:opacity-40"
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={localServerUrl}
              onChange={(e) => setLocalServerUrl(e.target.value)}
              placeholder="http://127.0.0.1:11434"
              className={`flex-1 px-3 py-2 text-xs font-mono ${UI_TOKENS.input}`}
            />
            {localBusy === 'probe' ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className={UI_TOKENS.btnDanger}
              >
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleProbeLocalServer()}
                disabled={localBusy !== null}
                className={UI_TOKENS.btnPrimary}
              >
                Connect
              </button>
            )}
          </div>

          {localError && <p className="text-xs text-rose-600 dark:text-rose-400">{localError}</p>}

          {localServerHealth && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b] space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                <span className={localServerHealth.reachable && localServerHealth.models.length > 0 ? UI_TOKENS.stateSuccess : UI_TOKENS.stateWarning}>
                  {localServerHealth.reachable && localServerHealth.models.length > 0
                    ? `Connected (${localServerHealth.provider}) · ${localServerHealth.models.length} model(s)`
                    : localServerHealth.reachable
                      ? `Online (${localServerHealth.provider}) · No models installed`
                      : `Disconnected (${localServerHealth.failureKind || 'error'})`}
                </span>
                {typeof localServerHealth.latencyMs === 'number' && (
                  <span className="text-slate-500">{localServerHealth.latencyMs}ms</span>
                )}
              </div>
              {localServerHealth.reachable && localServerHealth.models.length > 0 && (
                <select
                  value={selectedLocalModel}
                  onChange={(e) => setSelectedLocalModel(e.target.value)}
                  className={`w-full sm:w-72 px-3 py-1.5 font-mono text-xs ${UI_TOKENS.input}`}
                >
                  {localServerHealth.models.map((mn) => (
                    <option key={mn} value={mn}>{mn}</option>
                  ))}
                </select>
              )}
              {localServerHealth.remediation.length > 0 && (
                <ul className="space-y-0.5 text-[11px] font-mono text-slate-500 dark:text-[#848d9e]">
                  {localServerHealth.remediation.map((step, idx) => (
                    <li key={idx}>• {step}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* GGUF Model Catalog */}
        <div className="pt-3 border-t border-slate-200 dark:border-[#2a2f3b] space-y-2">
          <div className="text-xs font-semibold text-slate-900 dark:text-[#eceef2]">
            On-Device GGUF Model Catalog
          </div>
          {localStatus.totalRamMb > 0 && (
            <div className="font-mono text-[11px] text-slate-500">
              RAM: {localStatus.totalRamMb} MB total ({localStatus.availableRamMb} MB free) · Storage: {localStatus.freeStorageMb} MB free
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {localStatus.models.map((m) => (
              <div key={m.id} className="p-3 rounded-lg bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b] flex flex-col gap-2 text-xs">
                <div>
                  <div className="font-medium text-slate-900 dark:text-[#eceef2]">{m.displayName}</div>
                  <div className="text-[11px] text-slate-500">
                    ~{m.approxMb} MB · Min {Math.round(m.minRamMb / 1024)} GB RAM
                    {m.installed ? ' · Installed' : ''}
                  </div>
                </div>
                {failedDownloads[m.id] && (
                  <p className="text-[11px] text-rose-500">{failedDownloads[m.id]}</p>
                )}
                <div className="mt-auto">
                  {m.installed ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteModel(m.id)}
                      disabled={localBusy !== null}
                      className={UI_TOKENS.btnDanger}
                    >
                      <TrashIcon className={ICON_SIZES.xs} />
                      <span>Delete</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleDownloadModel(m.id)}
                      disabled={!inApk || localBusy !== null}
                      className={UI_TOKENS.btnSecondary}
                      title={inApk ? 'Download GGUF model' : 'Requires installed Android APK'}
                    >
                      <DownloadIcon className={ICON_SIZES.xs} />
                      <span>{inApk ? 'Download' : 'APK only'}</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {modelProgress && localBusy?.startsWith('dl-') && (
            <div className="space-y-1 text-[11px]">
              <div className="flex justify-between font-mono text-slate-500">
                <span>{modelProgress.message}</span>
                <span>{modelProgress.percent}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#232833] overflow-hidden">
                <div className="h-full bg-teal-500 transition-all" style={{ width: `${modelProgress.percent}%` }} />
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
