import React, { useCallback, useEffect, useState } from 'react';
import {
  createGitHubRepoAdapter,
  fetchGitHubPermissionsStatus,
  GitHubPermissionsStatus,
} from '../../services/fileAccessAdapters';
import {
  DEFAULT_BACKEND_URL,
  getApiBaseUrl,
  getApiJson,
  getApiUrl,
  getSavedServerUrl,
  isValidBackendUrl,
  setSavedServerUrl,
} from '../../services/aiClient';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { SaveStatusKind, UniversalFileViewer } from '../universal';

export interface GitHubDeviceFlowState {
  flowId: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

interface GitHubIntegrationViewProps {
  activeRepo?: string | null;
  refreshKey?: number;
  onAuthLost?: () => void;
  onConnectGithub: () => void;
  onConnectGithubDevice?: () => void;
  onCancelDeviceFlow?: () => void;
  onOpenDevicePage?: (url: string, userCode: string) => void;
  deviceFlow?: GitHubDeviceFlowState | null;
  deviceFlowError?: string | null;
  startingDeviceFlow?: boolean;
  onNotify: (msg: string) => void;
}

export const GitHubIntegrationView: React.FC<GitHubIntegrationViewProps> = ({
  activeRepo,
  refreshKey,
  onAuthLost,
  onConnectGithub,
  onConnectGithubDevice,
  onCancelDeviceFlow,
  onOpenDevicePage,
  deviceFlow,
  deviceFlowError,
  startingDeviceFlow,
  onNotify,
}) => {
  const [perms, setPerms] = useState<GitHubPermissionsStatus | null>(null);
  const [loadingPerms, setLoadingPerms] = useState(false);
  const [branch, setBranch] = useState('main');
  const [filePath, setFilePath] = useState('README.md');
  const [serverUrlInput, setServerUrlInput] = useState(() => getSavedServerUrl());
  const [serverUrlError, setServerUrlError] = useState<string | null>(null);
  const [openedFile, setOpenedFile] = useState<{
    repo: string;
    branch: string;
    path: string;
    sha: string;
    original: string;
    draft: string;
    commitSha?: string;
    verified?: boolean;
    saveStatus: SaveStatusKind;
    saveDetail?: string;
  } | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<Array<{ id: number; status: string; conclusion: string | null; htmlUrl: string; title: string; commitSha: string }>>([]);
  const [runLogModal, setRunLogModal] = useState<{ runId: number; title: string; content: string } | null>(null);
  const [loadingRunLogId, setLoadingRunLogId] = useState<number | null>(null);

  const activeBackendUrl = getApiBaseUrl();
  const usingFlaggedDefaultHost = activeBackendUrl.includes('app-factory-orgh.onrender.com');

  const refreshPerms = useCallback(async () => {
    setLoadingPerms(true);
    setError(null);
    const repoArg = activeRepo?.trim() || undefined;
    const status = await fetchGitHubPermissionsStatus(repoArg);
    setPerms(status);
    if (!status.connected) {
      onAuthLost?.();
    }
    if (status.defaultBranch) setBranch(status.defaultBranch);
    setLoadingPerms(false);
    const effectiveRepo = repoArg || status.repo || undefined;
    const statusQs = effectiveRepo ? `?repo=${encodeURIComponent(effectiveRepo)}` : '';
    const runRes = await getApiJson<{ configured: boolean; runs: Array<{ id: number; status: string; conclusion: string | null; htmlUrl: string; title: string; commitSha: string }> }>(`/api/cloud-build/status${statusQs}`);
    if (runRes.ok && runRes.data.configured) setRuns(runRes.data.runs || []);
    else if (runRes.ok && !runRes.data.configured) setRuns([]);
  }, [activeRepo, onAuthLost]);

  const handleOpenRunLogs = async (runId: number) => {
    setLoadingRunLogId(runId);
    const effectiveRepo = activeRepo?.trim() || perms?.repo || undefined;
    const repoQs = effectiveRepo ? `?repo=${encodeURIComponent(effectiveRepo)}` : '';
    const res = await getApiJson<{ ok: boolean; log?: string; logText?: string; jobName?: string; error?: string }>(
      `/api/cloud-build/run/${runId}/logs${repoQs}`
    );
    setLoadingRunLogId(null);
    const text = res.ok ? res.data.log || res.data.logText || '' : '';
    if (res.ok && text) {
      setRunLogModal({
        runId,
        title: `run-${runId}-${(res.data.jobName || 'build').replace(/[^a-zA-Z0-9_-]+/g, '-')}.log`,
        content: text,
      });
    } else {
      onNotify(
        res.ok
          ? 'No log text returned for this run yet.'
          : res.fallbackToLocal
            ? res.reason
            : res.error
      );
    }
  };

  useEffect(() => {
    void refreshPerms();
  }, [refreshPerms, refreshKey]);

  const handleOpenRemoteFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = filePath.trim();
    if (!cleaned) return;
    setLoadingFile(true);
    setError(null);
    const effectiveRepo = activeRepo?.trim() || perms?.repo || undefined;
    const adapter = createGitHubRepoAdapter({
      repo: effectiveRepo,
      branch: branch.trim() || 'main',
      confirmWrite: true,
    });
    const res = await adapter.readFile(cleaned);
    setLoadingFile(false);
    if (!res.ok) {
      setError(res.error || 'Failed to read file from GitHub.');
      return;
    }
    setOpenedFile({
      repo: effectiveRepo || 'authorized-repo',
      branch: branch.trim() || 'main',
      path: cleaned,
      sha: res.sha || '',
      original: res.content || '',
      draft: res.content || '',
      saveStatus: 'saved-verified',
      saveDetail: res.sha ? `SHA ${res.sha.slice(0, 7)}` : 'Loaded',
    });
  };

  const handleCommitRemoteFile = async () => {
    if (!openedFile) return;
    setOpenedFile((prev) => (prev ? { ...prev, saveStatus: 'saving', saveDetail: 'Committing…' } : null));
    const effectiveRepo =
      openedFile.repo && openedFile.repo !== 'authorized-repo'
        ? openedFile.repo
        : activeRepo?.trim() || perms?.repo || undefined;
    const res = await fetch(getApiUrl('/api/github/file'), {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(effectiveRepo ? { repo: effectiveRepo } : {}),
        path: openedFile.path,
        branch: openedFile.branch,
        content: openedFile.draft,
        expectedSha: openedFile.sha || undefined,
        confirmWrite: true,
        message: `Update ${openedFile.path} via Nice App Factory`,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) {
      setOpenedFile((prev) =>
        prev
          ? { ...prev, saveStatus: 'failed', saveDetail: json.error || `HTTP ${res.status}` }
          : null
      );
      setError(json.error || `GitHub commit failed (${res.status}).`);
      return;
    }
    setOpenedFile((prev) =>
      prev
        ? {
            ...prev,
            original: prev.draft,
            sha: json.fileSha || prev.sha,
            commitSha: json.commitSha,
            verified: Boolean(json.verified),
            saveStatus: json.verified ? 'saved-verified' : 'saved-memory',
            saveDetail: json.verified
              ? `Committed ${String(json.commitSha || '').slice(0, 7)} (verified)`
              : 'Committed (verify pending)',
          }
        : null
    );
    onNotify(`Committed ${openedFile.path} (${String(json.commitSha || '').slice(0, 7)}).`);
  };

  const handleSaveServerUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = serverUrlInput.trim().replace(/\/+$/, '');
    if (trimmed && !isValidBackendUrl(trimmed)) {
      setServerUrlError('Enter a valid https:// backend URL (or http://localhost).');
      return;
    }
    setServerUrlError(null);
    setSavedServerUrl(trimmed);
    setServerUrlInput(trimmed);
    onNotify(trimmed ? `Backend updated to ${trimmed}` : `Reset backend to default (${DEFAULT_BACKEND_URL})`);
    void refreshPerms();
  };

  const handleCopyCode = async (code: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        onNotify(`GitHub code copied: ${code}`);
        return true;
      }
    } catch {
      // Android WebView may not expose the browser Clipboard API; use the text-selection fallback below.
    }

    try {
      const field = document.createElement('textarea');
      field.value = code;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      field.style.pointerEvents = 'none';
      document.body.appendChild(field);
      field.focus();
      field.select();
      field.setSelectionRange(0, code.length);
      const copied = document.execCommand('copy');
      document.body.removeChild(field);
      if (copied) {
        onNotify(`GitHub code copied: ${code}`);
        return true;
      }
    } catch {
      // Keep the visible one-time code available for manual copy.
    }

    onNotify(`Select and copy this GitHub code: ${code}`);
    return false;
  };

  const GitHubIcon = ACTION_ICONS.github;
  const RefreshIcon = ACTION_ICONS.regenerate;
  const OpenIcon = ACTION_ICONS.open;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#2a2f3b]">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-[#eceef2] flex items-center gap-2">
            <GitHubIcon className={ICON_SIZES.md} />
            <span>GitHub Integration</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#848d9e]">
            Connect using GitHub Device Code (opens official github.com/login/device) or browser OAuth, inspect repo permissions, and track real Actions runs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshPerms()}
            disabled={loadingPerms}
            className={UI_TOKENS.btnSecondary}
          >
            <RefreshIcon className={`${ICON_SIZES.xs} ${loadingPerms ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {!perms?.connected && onConnectGithubDevice && (
            <button
              type="button"
              onClick={onConnectGithubDevice}
              disabled={startingDeviceFlow}
              className={UI_TOKENS.btnPrimary}
            >
              <GitHubIcon className={ICON_SIZES.xs} />
              <span>{startingDeviceFlow ? 'Getting code…' : 'Connect to Code'}</span>
            </button>
          )}
          {!perms?.connected && (
            <button
              type="button"
              onClick={onConnectGithub}
              className={onConnectGithubDevice ? UI_TOKENS.btnSecondary : UI_TOKENS.btnPrimary}
            >
              <GitHubIcon className={ICON_SIZES.xs} />
              <span>{onConnectGithubDevice ? 'Browser OAuth' : 'Connect GitHub'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Active GitHub Device Flow Card */}
      {deviceFlow && !perms?.connected && (
        <div className="rounded-xl border border-teal-500/40 bg-teal-500/8 p-4 sm:p-5 space-y-3">
          <div className="space-y-1">
            <div className="text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
              Authorize GitHub safely (No Render redirect)
            </div>
            <p className="text-xs text-slate-600 dark:text-[#b4bccb]">
              Copy this one-time code, open official <span className="font-mono">github.com/login/device</span>, paste the code, and tap Authorize. This screen connects automatically once approved.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="px-4 py-2.5 rounded-lg bg-white dark:bg-[#111318] border border-slate-300 dark:border-[#343b49] font-mono text-xl sm:text-2xl font-bold tracking-[0.2em] text-slate-900 dark:text-white select-all">
              {deviceFlow.userCode}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyCode(deviceFlow.userCode)}
              className={UI_TOKENS.btnSecondary}
            >
              Copy Code
            </button>
            <button
              type="button"
              onClick={async () => {
                await handleCopyCode(deviceFlow.userCode);
                if (onOpenDevicePage) {
                  onOpenDevicePage(deviceFlow.verificationUri, deviceFlow.userCode);
                }
              }}
              className={UI_TOKENS.btnPrimary}
            >
              <OpenIcon className={ICON_SIZES.xs} />
              <span>Copy &amp; Open GitHub</span>
            </button>
            {onCancelDeviceFlow && (
              <button type="button" onClick={onCancelDeviceFlow} className={UI_TOKENS.btnSecondary}>
                Cancel
              </button>
            )}
          </div>
          <p className="text-[11px] text-teal-700 dark:text-teal-300">
            Waiting for GitHub approval…
          </p>
        </div>
      )}

      {deviceFlowError && !perms?.connected && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200 space-y-1">
          <div className="font-semibold">Device Code Sign-In Notice</div>
          <p>{deviceFlowError}</p>
        </div>
      )}

      {/* Backend Server URL & Safe Browsing notice */}
      <form onSubmit={handleSaveServerUrl} className={`rounded-xl p-4 space-y-2.5 ${UI_TOKENS.surface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-900 dark:text-[#eceef2]">
            Backend Server URL
          </div>
          <span className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] truncate max-w-full">
            Active: {activeBackendUrl}
          </span>
        </div>
        {usingFlaggedDefaultHost && (
          <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
            Chrome Safe Browsing flagged <span className="font-mono">app-factory-c7il.onrender.com</span> with a &ldquo;Dangerous site&rdquo; warning on browser redirects. Use <strong>Connect via Code</strong> above (opens official <span className="font-mono">github.com/login/device</span>), or point this APK to a clean HTTPS custom domain below.
          </p>
        )}
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            value={serverUrlInput}
            onChange={(e) => setServerUrlInput(e.target.value)}
            placeholder="https://your-clean-domain.com"
            className={`flex-1 px-3 py-2 text-xs font-mono ${UI_TOKENS.input}`}
          />
          <button type="submit" className={UI_TOKENS.btnSecondary}>
            Save Server
          </button>
          {serverUrlInput && (
            <button
              type="button"
              onClick={() => {
                setSavedServerUrl('');
                setServerUrlInput('');
                setServerUrlError(null);
                onNotify('Reset backend server to default.');
                void refreshPerms();
              }}
              className={UI_TOKENS.btnSecondary}
            >
              Reset
            </button>
          )}
        </div>
        {serverUrlError && <p className="text-xs text-red-600 dark:text-red-400">{serverUrlError}</p>}
      </form>

      {/* Permissions Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Connection', value: perms?.connected ? 'CONNECTED' : 'DISCONNECTED' },
          { label: 'Repository read', value: perms?.readAccess || 'UNKNOWN' },
          { label: 'Repository write', value: perms?.writeAccess || 'UNKNOWN' },
          { label: 'Actions log read', value: perms?.actionsLogRead || 'UNAVAILABLE' },
        ].map((item) => {
          const good = item.value === 'GRANTED' || item.value === 'AVAILABLE' || item.value === 'CONNECTED';
          return (
            <div key={item.label} className={`rounded-xl p-3.5 ${UI_TOKENS.surface}`}>
              <div className="text-[11px] text-slate-500 dark:text-[#848d9e]">{item.label}</div>
              <div className={`text-xs font-semibold font-mono mt-1 ${good ? UI_TOKENS.stateSuccess : UI_TOKENS.stateWarning}`}>
                {item.value}
              </div>
            </div>
          );
        })}
      </div>

      {perms?.missingPermissions && perms.missingPermissions.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200 space-y-1">
          {perms.missingPermissions.map((msg, i) => (
            <p key={i}>{msg}</p>
          ))}
        </div>
      )}

      {/* Remote File Explorer */}
      <form onSubmit={(e) => void handleOpenRemoteFile(e)} className={`rounded-xl p-4 space-y-3 ${UI_TOKENS.surface}`}>
        <div className="text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
          Open Remote File
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="Branch (main)"
            className={`sm:w-36 px-3 py-2 text-xs font-mono ${UI_TOKENS.input}`}
          />
          <input
            type="text"
            value={filePath}
            onChange={(e) => setFilePath(e.target.value)}
            placeholder="Relative path (e.g. src/App.tsx)"
            className={`flex-1 px-3 py-2 text-xs font-mono ${UI_TOKENS.input}`}
          />
          <button type="submit" disabled={loadingFile} className={UI_TOKENS.btnPrimary}>
            <OpenIcon className={ICON_SIZES.xs} />
            <span>{loadingFile ? 'Reading…' : 'Open file'}</span>
          </button>
        </div>
        {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      </form>

      {openedFile && (
        <UniversalFileViewer
          filePath={openedFile.path}
          locationLabel={`${openedFile.repo} (${openedFile.branch})`}
          content={openedFile.draft}
          originalContent={openedFile.original}
          readOnly={perms?.writeAccess !== 'GRANTED'}
          modified={openedFile.draft !== openedFile.original}
          saveStatus={openedFile.saveStatus}
          saveStatusDetail={openedFile.saveDetail}
          requireConfirmSave
          confirmLabel="Confirm committing this exact diff to the authorized GitHub repository"
          githubMeta={{
            repo: openedFile.repo,
            branch: openedFile.branch,
            sha: openedFile.sha,
            commitSha: openedFile.commitSha,
            verified: openedFile.verified,
          }}
          onChange={(next) =>
            setOpenedFile((prev) =>
              prev ? { ...prev, draft: next, saveStatus: next === prev.original ? 'saved-verified' : 'unsaved', saveDetail: undefined } : null
            )
          }
          onSave={() => void handleCommitRemoteFile()}
          onClose={() => setOpenedFile(null)}
          onCopyNotify={onNotify}
        />
      )}

      {/* Recent Actions Runs */}
      <div className={`rounded-xl overflow-hidden ${UI_TOKENS.surface}`}>
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#2a2f3b] text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
          Recent GitHub Actions Builds
        </div>
        {runs.length === 0 ? (
          <div className="p-5 text-xs text-slate-500 dark:text-[#848d9e]">
            No GitHub Actions runs yet{activeRepo || perms?.repo ? ` on ${activeRepo || perms?.repo}` : ''}. Tap <strong>Push &amp; Build APK</strong> above to upload the project and start a cloud build.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-[#2a2f3b]">
            {runs.map((r) => (
              <div key={r.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 dark:text-[#eceef2] truncate">{r.title}</div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                    Run #{r.id} · {r.commitSha?.slice(0, 7) || '—'} · {r.status}{r.conclusion ? ` (${r.conclusion})` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleOpenRunLogs(r.id)}
                    disabled={loadingRunLogId === r.id}
                    className={UI_TOKENS.btnSecondary}
                  >
                    {loadingRunLogId === r.id ? 'Loading…' : 'Logs'}
                  </button>
                  <a
                    href={r.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={UI_TOKENS.btnSecondary}
                  >
                    Open on GitHub
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {runLogModal && (
        <UniversalFileViewer
          asModal
          filePath={runLogModal.title}
          locationLabel={`GitHub Actions run #${runLogModal.runId}`}
          content={runLogModal.content}
          readOnly
          initialMode="read"
          onClose={() => setRunLogModal(null)}
          onCopyNotify={onNotify}
        />
      )}
    </div>
  );
};
