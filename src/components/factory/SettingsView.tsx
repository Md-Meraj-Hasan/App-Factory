import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  getApiJson,
  getSavedServerUrl,
  isNativeApk,
  isValidBackendUrl,
  postAiJson,
  setSavedServerUrl,
} from '../../services/aiClient';
import { AI_MODE_OPTIONS, AppSettings, ChatAiMode } from '../../services/chatStore';
import { probeLocalInferenceServer } from '../../services/programmingWorkspaceService';
import { fetchGitHubPermissionsStatus, GitHubPermissionsStatus } from '../../services/fileAccessAdapters';
import { ThemePreference, UI_TOKENS, ICON_SIZES } from '../../ui/designTokens';
import { ACTION_ICONS } from '../../ui/iconRegistry';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClearChats: () => void;
  onNotify: (msg: string) => void;
}

interface AuthStatusPayload {
  oauthConfigured: boolean;
  serverSecretConfigured: boolean;
  connected: boolean;
  user: { login: string; avatarUrl: string } | null;
  defaultRepo: string | null;
  callbackUrl?: string;
}

type SettingsSection =
  | 'general'
  | 'appearance'
  | 'models'
  | 'online'
  | 'offline'
  | 'github'
  | 'permissions'
  | 'build'
  | 'notifications'
  | 'privacy'
  | 'about';

const SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'models', label: 'AI Models' },
  { id: 'online', label: 'Online AI Providers' },
  { id: 'offline', label: 'Offline AI' },
  { id: 'github', label: 'GitHub' },
  { id: 'permissions', label: 'File Permissions' },
  { id: 'build', label: 'Build Settings' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'privacy', label: 'Data & Privacy' },
  { id: 'about', label: 'About' },
];

const DEFAULT_CALLBACK = 'https://app-factory-c7il.onrender.com/auth/callback';

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onClearChats,
  onNotify,
}) => {
  const [section, setSection] = useState<SettingsSection>('general');
  const [serverUrl, setServerUrl] = useState<string>(() => getSavedServerUrl());
  const [serverError, setServerError] = useState<string | null>(null);
  const [status, setStatus] = useState<AuthStatusPayload | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [backendReachable, setBackendReachable] = useState<boolean | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [localUrl, setLocalUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('naf_offline_server_url') || 'http://127.0.0.1:11434';
    } catch {
      return 'http://127.0.0.1:11434';
    }
  });
  const [localProbeResult, setLocalProbeResult] = useState<string | null>(null);
  const [probingLocal, setProbingLocal] = useState(false);
  const [ghPerms, setGhPerms] = useState<GitHubPermissionsStatus | null>(null);
  const [confirmClearChats, setConfirmClearChats] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const runningInApk = isNativeApk();

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const checkBackend = useCallback(async () => {
    setStatusLoading(true);
    setOauthError(null);
    const res = await getApiJson<AuthStatusPayload>('/api/auth/status');
    setStatusLoading(false);
    if (res.ok) {
      setBackendReachable(true);
      setStatus(res.data);
    } else if (res.fallbackToLocal) {
      setBackendReachable(false);
      setStatus(null);
    } else {
      setBackendReachable(false);
      setOauthError(res.error);
    }
    const perms = await fetchGitHubPermissionsStatus();
    setGhPerms(perms);
  }, []);

  useEffect(() => {
    void checkBackend();
  }, [checkBackend]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setOauthError(null);
        onNotify('GitHub account connected.');
        void checkBackend();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setOauthError(event.data?.error || 'GitHub sign-in failed.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [checkBackend, onNotify]);

  const handleSaveServerUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = serverUrl.trim();
    if (trimmed && !isValidBackendUrl(trimmed)) {
      setServerError('Enter a valid HTTPS URL (or localhost for local development).');
      return;
    }
    setServerError(null);
    setSavedServerUrl(trimmed);
    onNotify(trimmed ? 'Backend server URL saved.' : 'Cleared custom backend URL.');
    void checkBackend();
  };

  const handleConnectGithub = async () => {
    setOauthError(null);
    setConnecting(true);
    const res = await getApiJson<{ url: string }>('/api/auth/url');
    if (!res.ok) {
      setConnecting(false);
      setOauthError(
        res.fallbackToLocal
          ? 'Connect to a reachable Nice App Factory web server first.'
          : res.error
      );
      return;
    }
    const popup = window.open(res.data.url, 'github_oauth_popup', 'width=600,height=700');
    if (!popup) {
      setConnecting(false);
      setOauthError('Popup blocked. Allow popups and try again.');
      return;
    }
    popupRef.current = popup;
    stopPolling();
    pollTimerRef.current = window.setInterval(() => {
      if (!popup.closed) return;
      stopPolling();
      popupRef.current = null;
      setConnecting(false);
      void checkBackend();
    }, 500);
  };

  const handleDisconnect = async () => {
    const res = await postAiJson<{ ok: boolean }>('/api/auth/logout', {});
    if (res.ok) {
      onNotify('Disconnected GitHub account.');
      void checkBackend();
    } else if (!res.fallbackToLocal) {
      setOauthError(res.error);
    }
  };

  const handleProbeLocal = async () => {
    setProbingLocal(true);
    setLocalProbeResult(null);
    try {
      localStorage.setItem('naf_offline_server_url', localUrl.trim());
    } catch {
      // Ignore
    }
    const res = await probeLocalInferenceServer(localUrl.trim());
    setProbingLocal(false);
    setLocalProbeResult(
      res.reachable
        ? `Connected (${res.provider}) · ${res.models.length} model(s): ${res.models.join(', ') || 'none'} · ${res.latencyMs ?? 0}ms`
        : `Offline: ${res.error || 'Server unreachable'}`
    );
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotify('Copied to clipboard.');
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      onNotify('Could not copy automatically.');
    }
  };

  const RefreshIcon = ACTION_ICONS.regenerate;
  const LoadingIcon = ACTION_ICONS.loading;
  const GitHubIcon = ACTION_ICONS.github;
  const CopyIcon = ACTION_ICONS.copy;
  const CheckIcon = ACTION_ICONS.check;
  const DarkIcon = ACTION_ICONS.themeDark;
  const LightIcon = ACTION_ICONS.themeLight;
  const SystemIcon = ACTION_ICONS.themeSystem;
  const LogoutIcon = ACTION_ICONS.logout;
  const TrashIcon = ACTION_ICONS.delete;

  const devCallbackUrl = status?.callbackUrl || DEFAULT_CALLBACK;

  return (
    <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-5">
      {/* Settings Navigation */}
      <nav className={`md:col-span-3 rounded-xl p-2 flex md:flex-col gap-1 overflow-x-auto md:overflow-visible h-fit ${UI_TOKENS.surface}`}>
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={`px-3 py-2 text-left text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              section === s.id
                ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-100 dark:hover:bg-[#232833]'
            }`}
          >
            {s.label}
          </button>
        ))}
      </nav>

      {/* Active Section */}
      <div className="md:col-span-9 space-y-5">
        {section === 'general' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">General</h2>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <div>
                <div className="font-medium">Send message on Enter</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Use Shift+Enter to insert a new line.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.sendOnEnter}
                onChange={(e) => onUpdateSettings({ sendOnEnter: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
            <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-[#2a2f3b]">
              <div className="text-xs font-medium">Default AI Mode</div>
              <select
                value={settings.defaultAiMode}
                onChange={(e) => onUpdateSettings({ defaultAiMode: e.target.value as ChatAiMode })}
                className={`w-full sm:w-64 px-3 py-2 text-xs ${UI_TOKENS.input}`}
              >
                {AI_MODE_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>{m.label} — {m.description}</option>
                ))}
              </select>
            </div>
          </section>
        )}

        {section === 'appearance' && (
          <section className={`rounded-xl p-5 space-y-5 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">Appearance</h2>
            <div className="space-y-2">
              <div className="text-xs font-medium">Theme</div>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#20242d]">
                {(
                  [
                    { id: 'light', label: 'Light', icon: LightIcon },
                    { id: 'dark', label: 'Dark', icon: DarkIcon },
                    { id: 'system', label: 'System', icon: SystemIcon },
                  ] as Array<{ id: ThemePreference; label: string; icon: React.ComponentType<{ className?: string }> }>
                ).map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onUpdateSettings({ theme: t.id })}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer ${
                        settings.theme === t.id
                          ? 'bg-white dark:bg-[#111318] text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-[#9ca3af]'
                      }`}
                    >
                      <Icon className={ICON_SIZES.xs} />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="flex items-center justify-between gap-4 pt-3 border-t border-slate-200 dark:border-[#2a2f3b] text-sm cursor-pointer">
              <div>
                <div className="font-medium">Compact mode</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Slightly tighter typography and padding for smaller screens.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.compactMode}
                onChange={(e) => onUpdateSettings({ compactMode: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
          </section>
        )}

        {section === 'models' && (
          <section className={`rounded-xl p-5 space-y-3 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">AI Models</h2>
            <p className="text-xs text-slate-500 dark:text-[#848d9e]">
              Only genuinely configured or live-probed models are enabled in the chat composer.
            </p>
            <div className="divide-y divide-slate-200 dark:divide-[#2a2f3b] text-xs">
              <div className="py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium">Gemini Online (gemini-helium)</div>
                  <div className="text-slate-500 dark:text-[#848d9e]">Routed securely through backend /api/ai/*</div>
                </div>
                <span className={`font-mono ${backendReachable ? UI_TOKENS.stateSuccess : UI_TOKENS.stateWarning}`}>
                  {backendReachable === null ? 'CHECKING' : backendReachable ? 'REACHABLE' : 'OFFLINE'}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium">Offline Developer Engine</div>
                  <div className="text-slate-500 dark:text-[#848d9e]">Built-in deterministic Android generator &amp; log parser</div>
                </div>
                <span className={`font-mono ${UI_TOKENS.stateSuccess}`}>READY</span>
              </div>
              <div className="py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium">Local Ollama / llama.cpp Server</div>
                  <div className="text-slate-500 dark:text-[#848d9e] font-mono">{localUrl}</div>
                </div>
                <button type="button" onClick={() => setSection('offline')} className={UI_TOKENS.btnSecondary}>
                  Configure
                </button>
              </div>
            </div>
          </section>
        )}

        {section === 'online' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Online AI Providers &amp; Server</h2>
                <p className="text-xs text-slate-500 dark:text-[#848d9e] mt-0.5">
                  {runningInApk
                    ? 'Installed APK detected. Enter your deployed HTTPS backend URL.'
                    : 'API keys stay strictly on the server (never stored in client UI).'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void checkBackend()}
                disabled={statusLoading}
                className={UI_TOKENS.btnSecondary}
              >
                {statusLoading ? <LoadingIcon className={`${ICON_SIZES.xs} animate-spin`} /> : <RefreshIcon className={ICON_SIZES.xs} />}
                <span>Test</span>
              </button>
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
            <div className="pt-3 border-t border-slate-200 dark:border-[#2a2f3b] text-xs font-mono text-slate-500 dark:text-[#848d9e] flex flex-wrap gap-4 tabular-nums">
              <span>Server: {backendReachable === null ? 'Checking…' : backendReachable ? 'Reachable' : 'Offline'}</span>
              <span>OAuth config: {status ? (status.oauthConfigured ? 'Ready' : 'Pending secrets') : 'Unavailable'}</span>
            </div>
          </section>
        )}

        {section === 'offline' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <div>
              <h2 className="text-base font-semibold">Offline AI</h2>
              <p className="text-xs text-slate-500 dark:text-[#848d9e] mt-0.5">
                Connect a local Ollama or llama.cpp server (loopback, emulator host, or LAN). Offline mode never falls back to cloud AI.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={localUrl}
                onChange={(e) => setLocalUrl(e.target.value)}
                placeholder="http://127.0.0.1:11434"
                className={`flex-1 px-3 py-2 text-xs font-mono ${UI_TOKENS.input}`}
              />
              <button
                type="button"
                onClick={() => void handleProbeLocal()}
                disabled={probingLocal}
                className={UI_TOKENS.btnPrimary}
              >
                {probingLocal ? 'Checking…' : 'Test connection'}
              </button>
            </div>
            {localProbeResult && (
              <div className="p-3 rounded-lg bg-slate-100 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b] font-mono text-xs">
                {localProbeResult}
              </div>
            )}
          </section>
        )}

        {section === 'github' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold flex items-center gap-2">
                  <GitHubIcon className={ICON_SIZES.sm} />
                  <span>GitHub Account</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-[#848d9e] mt-0.5">
                  {status?.connected && status.user
                    ? `Connected as @${status.user.login}${status.defaultRepo ? ` · ${status.defaultRepo}` : ''}`
                    : 'Sign in with GitHub OAuth for cloud APK builds, Actions logs, and verified commits.'}
                </p>
              </div>
              {status?.connected ? (
                <button type="button" onClick={() => void handleDisconnect()} className={UI_TOKENS.btnSecondary}>
                  <LogoutIcon className={ICON_SIZES.xs} />
                  <span>Disconnect</span>
                </button>
              ) : (
                <button type="button" onClick={() => void handleConnectGithub()} disabled={connecting} className={UI_TOKENS.btnPrimary}>
                  {connecting ? <LoadingIcon className={`${ICON_SIZES.xs} animate-spin`} /> : <GitHubIcon className={ICON_SIZES.xs} />}
                  <span>{connecting ? 'Connecting…' : 'Connect GitHub'}</span>
                </button>
              )}
            </div>
            {oauthError && <p className="text-xs text-amber-700 dark:text-amber-300">{oauthError}</p>}
            <div className="pt-3 border-t border-slate-200 dark:border-[#2a2f3b] space-y-2 text-xs">
              <div className="font-medium">OAuth Callback URL</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b] font-mono text-[11px] truncate">
                  {devCallbackUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText('cb', devCallbackUrl)}
                  className={UI_TOKENS.iconBtn}
                  aria-label="Copy callback URL"
                >
                  {copiedKey === 'cb' ? <CheckIcon className={`${ICON_SIZES.xs} text-emerald-500`} /> : <CopyIcon className={ICON_SIZES.xs} />}
                </button>
              </div>
            </div>
          </section>
        )}

        {section === 'permissions' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">File &amp; Repository Permissions</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {[
                { label: 'GitHub Read', value: ghPerms?.readAccess || 'UNKNOWN' },
                { label: 'GitHub Write', value: ghPerms?.writeAccess || 'UNKNOWN' },
                { label: 'Actions Log Read', value: ghPerms?.actionsLogRead || 'UNAVAILABLE' },
                { label: 'Android SAF Storage', value: runningInApk ? 'AVAILABLE (per-folder grant)' : 'UNAVAILABLE (browser sandbox)' },
              ].map((item) => (
                <div key={item.label} className="p-3 rounded-lg bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b]">
                  <div className="text-slate-500 dark:text-[#848d9e]">{item.label}</div>
                  <div className="font-mono font-semibold mt-1">{item.value}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {section === 'build' && (
          <section className={`rounded-xl p-5 space-y-3 text-xs ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">Build Settings</h2>
            <p className="text-slate-500 dark:text-[#848d9e]">
              Automatic repair attempts are capped at <strong>3 attempts per build session</strong> to prevent repeated ineffective patches. Configure per-project Gradle, RAM profile, variant, and signing options in the Build Engine module.
            </p>
          </section>
        )}

        {section === 'notifications' && (
          <section className={`rounded-xl p-5 space-y-3 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">Notifications</h2>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <div>
                <div className="font-medium">Show in-app toast notices</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Displays save confirmations, build status alerts, and permission warnings.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.notificationsEnabled}
                onChange={(e) => onUpdateSettings({ notificationsEnabled: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
          </section>
        )}

        {section === 'privacy' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">Data &amp; Privacy</h2>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <div>
                <div className="font-medium">Auto-delete temporary attachments</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Removes temporary screenshots and uploads when sessions end or expire.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoCleanupTempFiles}
                onChange={(e) => onUpdateSettings({ autoCleanupTempFiles: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
            <div className="pt-3 border-t border-slate-200 dark:border-[#2a2f3b] space-y-2">
              {!confirmClearChats ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearChats(true)}
                  className={UI_TOKENS.btnDanger}
                >
                  <TrashIcon className={ICON_SIZES.xs} />
                  <span>Clear all chat history</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-red-600 dark:text-red-400">Delete all saved conversations?</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearChats();
                      setConfirmClearChats(false);
                    }}
                    className={UI_TOKENS.btnDanger}
                  >
                    Confirm delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearChats(false)}
                    className={UI_TOKENS.btnSecondary}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {section === 'about' && (
          <section className={`rounded-xl p-5 space-y-2 text-xs ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">About Nice App Factory</h2>
            <p className="text-slate-600 dark:text-[#9ca3af]">
              Android APK Generator &amp; AI Development Platform powered by a unified Universal Editor, permission-checked file adapters, real build log repair, and GitHub Actions cloud builds.
            </p>
            <div className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] pt-2">
              Package ID: com.niceappfactory.studio · Web &amp; Capacitor 8 Android
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
