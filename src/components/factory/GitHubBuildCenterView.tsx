import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AndroidProject } from '../../types/factory';
import { getApiJson, getApiUrl } from '../../services/aiClient';
import { BuildStatusCard } from '../chat/BuildStatusCard';
import { GitHubDeviceFlowState, GitHubIntegrationView } from '../chat/GitHubIntegrationView';
import { RepairView } from './RepairView';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { ACTION_ICONS } from '../../ui/iconRegistry';

const SELECTED_REPO_STORAGE_KEY = 'nice_app_factory_selected_repo_v1';

type CenterTab = 'overview' | 'repair';

interface GitHubBuildCenterViewProps {
  activeProject: AndroidProject | null;
  onUpdateProject: (updated: AndroidProject) => void;
  onConnectGithub: () => void;
  onConnectGithubDevice?: () => void;
  onCancelDeviceFlow?: () => void;
  onOpenDevicePage?: (url: string, userCode: string) => void;
  deviceFlow?: GitHubDeviceFlowState | null;
  deviceFlowError?: string | null;
  startingDeviceFlow?: boolean;
  onFixInAgent?: (logText: string) => void;
  onAuthLost?: () => void;
  onNotify: (msg: string) => void;
}

export const GitHubBuildCenterView: React.FC<GitHubBuildCenterViewProps> = ({
  activeProject,
  onUpdateProject,
  onConnectGithub,
  onConnectGithubDevice,
  onCancelDeviceFlow,
  onOpenDevicePage,
  deviceFlow,
  deviceFlowError,
  startingDeviceFlow,
  onFixInAgent,
  onAuthLost,
  onNotify,
}) => {
  const [tab, setTab] = useState<CenterTab>('overview');
  const [repos, setRepos] = useState<Array<{ fullName: string; isPrivate: boolean; defaultBranch: string }>>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [creatingRepo, setCreatingRepo] = useState(false);
  const [runsRefreshKey, setRunsRefreshKey] = useState(0);
  const [selectedRepo, setSelectedRepo] = useState<string>(() => {
    if (activeProject?.githubRepo) return activeProject.githubRepo;
    try {
      return localStorage.getItem(SELECTED_REPO_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const selectedRepoRef = useRef(selectedRepo);
  selectedRepoRef.current = selectedRepo;

  const persistSelectedRepoToServer = useCallback(async (fullName: string) => {
    if (!fullName) return false;
    try {
      localStorage.setItem(SELECTED_REPO_STORAGE_KEY, fullName);
    } catch {
      // ignore storage errors
    }
    try {
      const resp = await fetch(getApiUrl('/api/cloud-build/select-repo'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: fullName }),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }, []);

  const loadRepos = useCallback(async () => {
    setLoadingRepos(true);
    const res = await getApiJson<{
      repos: Array<{ fullName: string; isPrivate: boolean; defaultBranch: string }>;
      selectedRepo: string | null;
    }>('/api/cloud-build/repos');
    setLoadingRepos(false);
    if (res.ok) {
      const list = res.data.repos || [];
      setRepos(list);
      const current = selectedRepoRef.current;
      const preferred =
        current && list.some((r) => r.fullName === current)
          ? current
          : res.data.selectedRepo || list[0]?.fullName || '';
      if (preferred && preferred !== current) {
        setSelectedRepo(preferred);
        await persistSelectedRepoToServer(preferred);
      } else if (preferred && res.data.selectedRepo !== preferred) {
        await persistSelectedRepoToServer(preferred);
      }
    }
  }, [persistSelectedRepoToServer]);

  useEffect(() => {
    void loadRepos();
  }, [loadRepos]);

  const handleAssignRepo = async (fullName: string) => {
    setSelectedRepo(fullName);
    if (activeProject) {
      onUpdateProject({ ...activeProject, githubRepo: fullName, updatedAt: new Date().toISOString() });
    }
    if (!fullName) return;
    const synced = await persistSelectedRepoToServer(fullName);
    if (synced) {
      onNotify(`Authorized repository set to ${fullName}`);
    } else {
      onNotify(`Linked ${fullName} locally (could not sync session — tap Reload).`);
    }
  };

  const handleCreateBuildsRepo = async () => {
    setCreatingRepo(true);
    try {
      const resp = await fetch(getApiUrl('/api/cloud-build/ensure-repo'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; repo?: string; error?: string };
      if (!resp.ok || !json.repo) {
        onNotify(json.error || `Could not create builds repo (${resp.status}).`);
        return;
      }
      setSelectedRepo(json.repo);
      try {
        localStorage.setItem(SELECTED_REPO_STORAGE_KEY, json.repo);
      } catch {
        // ignore
      }
      onNotify(`Ready: ${json.repo}`);
      await loadRepos();
    } catch {
      onNotify('Could not reach backend to create builds repo.');
    } finally {
      setCreatingRepo(false);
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
          <div className="flex items-center gap-2 text-xs min-w-0 max-w-full">
            <span className="text-slate-500 dark:text-[#848d9e] shrink-0">Repo:</span>
            <select
              value={selectedRepo}
              onChange={(e) => void handleAssignRepo(e.target.value)}
              className={`min-w-0 max-w-[200px] sm:max-w-[260px] px-2.5 py-1.5 font-mono text-xs ${UI_TOKENS.input}`}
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
              disabled={loadingRepos}
              className={UI_TOKENS.btnSecondary}
            >
              {loadingRepos ? 'Loading…' : 'Reload'}
            </button>
          </div>
          {repos.length === 0 && (
            <button
              type="button"
              onClick={() => void handleCreateBuildsRepo()}
              disabled={creatingRepo}
              className={UI_TOKENS.btnSecondary}
            >
              {creatingRepo ? 'Creating…' : 'Create Builds Repo'}
            </button>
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
              activeRepo={selectedRepo || activeProject?.githubRepo}
              onNavigate={() => setTab('repair')}
              onUpdateProject={onUpdateProject}
              onFixWithLog={onFixInAgent}
              onAuthLost={onAuthLost}
              onConnectGithub={onConnectGithubDevice || onConnectGithub}
              onRepoResolved={(repo) => {
                if (repo && repo !== selectedRepo) {
                  void handleAssignRepo(repo);
                }
              }}
              onBuildStarted={() => {
                setRunsRefreshKey((k) => k + 1);
                void loadRepos();
              }}
              onNotify={onNotify}
            />
          )}
          <GitHubIntegrationView
            activeRepo={selectedRepo || activeProject?.githubRepo}
            refreshKey={runsRefreshKey}
            onAuthLost={onAuthLost}
            onConnectGithub={onConnectGithub}
            onConnectGithubDevice={onConnectGithubDevice}
            onCancelDeviceFlow={onCancelDeviceFlow}
            onOpenDevicePage={onOpenDevicePage}
            deviceFlow={deviceFlow}
            deviceFlowError={deviceFlowError}
            startingDeviceFlow={startingDeviceFlow}
            onNotify={onNotify}
          />
        </div>
      )}

      {tab === 'repair' &&
        (activeProject ? (
          <RepairView
            project={activeProject}
            activeRepo={selectedRepo || activeProject?.githubRepo}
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
