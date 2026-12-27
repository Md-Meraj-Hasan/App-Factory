import React, { useCallback, useEffect, useState } from 'react';
import { AndroidProject } from '../../types/factory';
import { getApiJson, getApiUrl } from '../../services/aiClient';
import { BuildStatusCard } from '../chat/BuildStatusCard';
import { GitHubIntegrationView } from '../chat/GitHubIntegrationView';
import { RepairView } from './RepairView';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { ACTION_ICONS } from '../../ui/iconRegistry';

type CenterTab = 'overview' | 'repair';

interface GitHubBuildCenterViewProps {
  activeProject: AndroidProject | null;
  onUpdateProject: (updated: AndroidProject) => void;
  onConnectGithub: () => void;
  onFixInAgent?: (logText: string) => void;
  onNotify: (msg: string) => void;
}

export const GitHubBuildCenterView: React.FC<GitHubBuildCenterViewProps> = ({
  activeProject,
  onUpdateProject,
  onConnectGithub,
  onFixInAgent,
  onNotify,
}) => {
  const [tab, setTab] = useState<CenterTab>('overview');
  const [repos, setRepos] = useState<Array<{ fullName: string; isPrivate: boolean; defaultBranch: string }>>([]);
  const [selectedRepo, setSelectedRepo] = useState<string>(activeProject?.githubRepo || '');
  const [repoLoadError, setRepoLoadError] = useState('');
  const [savingRepo, setSavingRepo] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);

  const loadRepos = useCallback(async () => {
    setLoadingRepos(true);
    const res = await getApiJson<{
      repos: Array<{ fullName: string; isPrivate: boolean; defaultBranch: string }>;
      selectedRepo: string | null;
    }>('/api/cloud-build/repos');
    if (res.ok) {
      setRepos(res.data.repos || []);
      setRepoLoadError('');
      setSelectedRepo(res.data.selectedRepo || '');
    } else {
      setRepoLoadError(res.fallbackToLocal ? res.reason : res.error);
    }
    setLoadingRepos(false);
  }, []);

  useEffect(() => {
    void loadRepos();
  }, [loadRepos]);

  const handleAssignRepo = async (fullName: string) => {
    setSavingRepo(true);
    setRepoLoadError('');
    try {
      const response = await fetch(getApiUrl('/api/cloud-build/select-repo'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: fullName }),
      });
      const data = await response.json().catch(() => ({})) as { ok?: boolean; selectedRepo?: string | null; error?: string };
      if (!response.ok || !data.ok) {
        setRepoLoadError(data.error || `Could not save repository selection (HTTP ${response.status}).`);
        return;
      }
      const selected = data.selectedRepo || '';
      setSelectedRepo(selected);
      if (activeProject) {
        onUpdateProject({ ...activeProject, githubRepo: selected || undefined, updatedAt: new Date().toISOString() });
      }
      onNotify(selected ? `Authorized repository selected: ${selected}` : 'Default repository selection cleared.');
    } catch (error) {
      setRepoLoadError(error instanceof Error ? error.message : 'Could not save repository selection.');
    } finally {
      setSavingRepo(false);
    }
  };

  const GitHubIcon = ACTION_ICONS.github;
  const AiIcon = ACTION_ICONS.aiSpark;

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#2a2f3b]">
        <div className="space-y-0.5">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-[#eceef2] flex items-center gap-2">
            <GitHubIcon className={ICON_SIZES.md} />
            <span>Build &amp; GitHub</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#848d9e]">
            Connect GitHub, run Play-Protect-safe cloud APK builds, download artifacts, and send failed build logs straight to APK Agent.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            <div className="flex items-center gap-2 text-xs min-w-0 max-w-full">
              <span className="text-slate-500 dark:text-[#848d9e] shrink-0">Repo:</span>
              <select
                value={selectedRepo}
                disabled={savingRepo || repos.length === 0}
                onChange={(e) => void handleAssignRepo(e.target.value)}
                className={`min-w-0 max-w-[220px] sm:max-w-[260px] px-2.5 py-1.5 font-mono text-xs ${UI_TOKENS.input}`}
              >
                <option value="">Default repository</option>
                {repos.map((r) => (
                  <option key={r.fullName} value={r.fullName}>
                    {r.fullName} {r.isPrivate ? '(private)' : '(public)'}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void loadRepos()}
                disabled={loadingRepos || savingRepo}
                className={UI_TOKENS.btnSecondary}
                aria-label="Reload GitHub repositories"
              >
                {loadingRepos ? 'Loading…' : 'Reload'}
              </button>
            </div>
          )}
          {repoLoadError && (
            <p role="alert" className="w-full text-xs text-amber-700 dark:text-amber-300">{repoLoadError}</p>
          )}
          {repos.length === 0 && !repoLoadError && (
            <p className="w-full text-xs text-slate-500 dark:text-[#9ca3af]">No writable repositories returned by GitHub. Refresh after connecting or check repository access.</p>
          )}
          {onFixInAgent && (
            <button
              type="button"
              onClick={() => onFixInAgent('')}
              className={UI_TOKENS.btnPrimary}
            >
              <AiIcon className={ICON_SIZES.xs} />
              <span>Fix via Screenshot</span>
            </button>
          )}
        </div>
      </div>

      {/* Focused APK Build Sub-tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-[#2a2f3b] overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'overview', label: 'Cloud APK Builds' },
            { id: 'repair', label: 'Log & Patch Repair' },
          ] as Array<{ id: CenterTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === t.id
                ? 'border-teal-500 text-teal-700 dark:text-teal-300'
                : 'border-transparent text-slate-600 dark:text-[#9ca3af] hover:text-slate-900 dark:hover:text-[#eceef2]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-5">
          {activeProject && (
            <BuildStatusCard
              project={activeProject}
              onNavigate={() => setTab('repair')}
              onFixWithLog={onFixInAgent}
              onNotify={onNotify}
            />
          )}
          <GitHubIntegrationView
            activeRepo={selectedRepo || activeProject?.githubRepo}
            onConnectGithub={onConnectGithub}
            onNotify={onNotify}
          />
        </div>
      )}

      {tab === 'repair' &&
        (activeProject ? (
          <RepairView
            project={activeProject}
            onUpdateProject={onUpdateProject}
            onNotify={onNotify}
          />
        ) : (
          <div className={`rounded-xl p-8 text-center text-xs text-slate-500 ${UI_TOKENS.surface}`}>
            Select or create an APK project in My APKs first to run log-based patch repair.
          </div>
        ))}
    </div>
  );
};
