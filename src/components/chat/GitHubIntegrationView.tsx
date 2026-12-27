import React, { useCallback, useEffect, useState } from 'react';
import {
  createGitHubRepoAdapter,
  fetchGitHubPermissionsStatus,
  GitHubPermissionsStatus,
} from '../../services/fileAccessAdapters';
import { getApiJson, getApiUrl } from '../../services/aiClient';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { SaveStatusKind, UniversalFileViewer } from '../universal';

interface GitHubIntegrationViewProps {
  activeRepo?: string | null;
  onConnectGithub: () => void;
  onNotify: (msg: string) => void;
}

export const GitHubIntegrationView: React.FC<GitHubIntegrationViewProps> = ({
  activeRepo,
  onConnectGithub,
  onNotify,
}) => {
  const [perms, setPerms] = useState<GitHubPermissionsStatus | null>(null);
  const [loadingPerms, setLoadingPerms] = useState(false);
  const [branch, setBranch] = useState('main');
  const [filePath, setFilePath] = useState('README.md');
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

  const refreshPerms = useCallback(async () => {
    setLoadingPerms(true);
    setError(null);
    const status = await fetchGitHubPermissionsStatus(activeRepo || undefined);
    setPerms(status);
    setLoadingPerms(false);
    const runRes = await getApiJson<{ configured: boolean; runs: Array<{ id: number; status: string; conclusion: string | null; htmlUrl: string; title: string; commitSha: string }> }>('/api/cloud-build/status');
    if (runRes.ok && runRes.data.configured) setRuns(runRes.data.runs || []);
  }, [activeRepo]);

  useEffect(() => {
    void refreshPerms();
  }, [refreshPerms]);

  const handleOpenRemoteFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = filePath.trim();
    if (!cleaned) return;
    setLoadingFile(true);
    setError(null);
    const adapter = createGitHubRepoAdapter({
      repo: activeRepo || undefined,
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
      repo: perms?.repo || activeRepo || 'authorized-repo',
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
    const res = await fetch(getApiUrl('/api/github/file'), {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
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
            Authorized repository permissions, file explorer with diff preview, explicit commit confirmation, and real Actions runs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshPerms()}
            disabled={loadingPerms}
            className={UI_TOKENS.btnSecondary}
          >
            <RefreshIcon className={`${ICON_SIZES.xs} ${loadingPerms ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {!perms?.connected && (
            <button type="button" onClick={onConnectGithub} className={UI_TOKENS.btnPrimary}>
              <GitHubIcon className={ICON_SIZES.xs} />
              <span>Connect GitHub</span>
            </button>
          )}
        </div>
      </div>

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
            No GitHub Actions runs returned yet. Connect GitHub OAuth or trigger a build from APK Generator.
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
                <a
                  href={r.htmlUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={UI_TOKENS.btnSecondary}
                >
                  Open on GitHub
                </a>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
