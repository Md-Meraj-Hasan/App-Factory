import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Github,
  Loader2,
  LogOut,
  Moon,
  RefreshCw,
  Server,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  getApiJson,
  getSavedServerUrl,
  isNativeApk,
  isValidBackendUrl,
  postAiJson,
  setSavedServerUrl,
} from '../../services/aiClient';

interface SettingsViewProps {
  theme: 'dark' | 'light';
  onSetTheme: (theme: 'dark' | 'light') => void;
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

const DEFAULT_DEV_CALLBACK =
  'https://ais-dev-ethe5gveojel45cot5kbzh-235729300126.europe-west2.run.app/auth/callback';
const DEFAULT_SHARED_CALLBACK =
  'https://ais-pre-ethe5gveojel45cot5kbzh-235729300126.europe-west2.run.app/auth/callback';

export const SettingsView: React.FC<SettingsViewProps> = ({ theme, onSetTheme, onNotify }) => {
  const [serverUrl, setServerUrl] = useState<string>(() => getSavedServerUrl());
  const [serverError, setServerError] = useState<string | null>(null);
  const [status, setStatus] = useState<AuthStatusPayload | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [backendReachable, setBackendReachable] = useState<boolean | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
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
      setServerError('Enter a valid HTTPS URL (for example https://your-app.run.app).');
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

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotify('Copied to clipboard.');
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      onNotify('Could not copy automatically. Select and copy manually.');
    }
  };

  const devCallbackUrl = status?.callbackUrl || DEFAULT_DEV_CALLBACK;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Backend Server URL (for installed APK connecting to deployed server) */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Server className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              Cloud Build Server
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {runningInApk
                ? 'Installed APK detected. Enter your deployed HTTPS app URL to connect GitHub OAuth and Cloud APK Builds.'
                : 'Optional custom HTTPS server URL (leave blank to use the current web server).'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void checkBackend()}
            disabled={statusLoading}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {statusLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Test
          </button>
        </div>

        <form onSubmit={handleSaveServerUrl} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="url"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="https://ais-pre-ethe5gveojel45cot5kbzh-235729300126.europe-west2.run.app"
            className="flex-1 min-h-[44px] px-3.5 text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          />
          <button
            type="submit"
            className="min-h-[44px] px-5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-500 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            Save URL
          </button>
        </form>

        {serverError && (
          <p className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {serverError}
          </p>
        )}

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-4 gap-y-1 font-mono tabular-nums">
          <span>
            Server: {backendReachable === null ? 'Checking...' : backendReachable ? 'Reachable' : 'Offline'}
          </span>
          <span>
            OAuth config: {status ? (status.oauthConfigured ? 'Ready' : 'Pending secrets') : 'Unavailable'}
          </span>
          <span>
            Fallback token: {status ? (status.serverSecretConfigured ? 'Configured' : 'Not set') : 'Unavailable'}
          </span>
        </div>
      </section>

      {/* GitHub Account Connection (OAuth 2.0) */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Github className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              GitHub Account Connection
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {status?.connected && status.user
                ? `Connected as @${status.user.login}${status.defaultRepo ? ` · ${status.defaultRepo}` : ''}`
                : 'Sign in with GitHub once so builds automatically push, compile APKs, and return downloads here.'}
            </p>
          </div>

          {status?.connected ? (
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleConnectGithub()}
              disabled={connecting}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 text-xs font-semibold text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-xl disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {connecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Github className="w-3.5 h-3.5" />}
              {connecting ? 'Connecting...' : 'Connect GitHub'}
            </button>
          )}
        </div>

        {oauthError && (
          <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{oauthError}</span>
          </div>
        )}
      </section>

      {/* Server Environment Setup Reference (No Secrets Entered in Client UI) */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            GitHub OAuth Setup Guide
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            For security, client secrets and tokens stay strictly on the server (never typed or saved inside the mobile APK). Add them once in your server environment or AI Studio Settings &gt; Secrets.
          </p>
        </div>

        <div className="space-y-3 text-xs">
          {[
            { key: 'dev', label: 'Development Callback URL', value: devCallbackUrl },
            { key: 'shared', label: 'Shared / Deployed Callback URL', value: DEFAULT_SHARED_CALLBACK },
          ].map((item) => (
            <div key={item.key} className="space-y-1">
              <div className="font-medium text-slate-700 dark:text-slate-300">{item.label}</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                  {item.value}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(item.key, item.value)}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  aria-label={`Copy ${item.label}`}
                >
                  {copiedKey === item.key ? <Check className="w-3.5 h-3.5 text-teal-500" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
          <div className="font-medium text-slate-800 dark:text-slate-200">
            Required server environment variables:
          </div>
          <div className="font-mono text-[11px] space-y-1">
            <div>GITHUB_CLIENT_ID — OAuth app Client ID</div>
            <div>GITHUB_CLIENT_SECRET — OAuth app Client Secret</div>
          </div>
          <div className="font-medium text-slate-800 dark:text-slate-200 pt-2">
            Optional fallback (without OAuth sign-in):
          </div>
          <div className="font-mono text-[11px] space-y-1">
            <div>GITHUB_TOKEN — Personal access token (repo + workflow)</div>
            <div>GITHUB_REPO — owner/repository</div>
          </div>
        </div>
      </section>

      {/* Appearance */}
      <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Appearance</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Switch between dark and light workspace themes.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => onSetTheme('dark')}
            className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg cursor-pointer ${
              theme === 'dark'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            Dark
          </button>
          <button
            type="button"
            onClick={() => onSetTheme('light')}
            className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg cursor-pointer ${
              theme === 'light'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Light
          </button>
        </div>
      </section>
    </div>
  );
};
