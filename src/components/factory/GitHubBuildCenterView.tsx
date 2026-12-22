import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AndroidProject } from '../../types/factory';
import { generateProjectFiles } from '../../services/androidGenerator';
import { getApiJson } from '../../services/aiClient';
import { BuildStatusCard } from '../chat/BuildStatusCard';
import { GitHubIntegrationView } from '../chat/GitHubIntegrationView';
import { RepairView } from './RepairView';
import { InAppBuildWizard } from './InAppBuildWizard';
import { UniversalFileViewer } from '../universal';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { ACTION_ICONS } from '../../ui/iconRegistry';

type CenterTab = 'overview' | 'repair' | 'diagnostics' | 'on-device';

interface GitHubBuildCenterViewProps {
  activeProject: AndroidProject | null;
  onUpdateProject: (updated: AndroidProject) => void;
  onConnectGithub: () => void;
  onNotify: (msg: string) => void;
}

export const GitHubBuildCenterView: React.FC<GitHubBuildCenterViewProps> = ({
  activeProject,
  onUpdateProject,
  onConnectGithub,
  onNotify,
}) => {
  const [tab, setTab] = useState<CenterTab>('overview');
  const [repos, setRepos] = useState<Array<{ fullName: string; isPrivate: boolean; defaultBranch: string }>>([]);
  const [selectedRepo, setSelectedRepo] = useState<string>(activeProject?.githubRepo || '');
  const [diagLog, setDiagLog] = useState<string | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);

  const projectFiles = useMemo(
    () => (activeProject ? generateProjectFiles(activeProject) : []),
    [activeProject]
  );

  const loadRepos = useCallback(async () => {
    const res = await getApiJson<{
      repos: Array<{ fullName: string; isPrivate: boolean; defaultBranch: string }>;
      selectedRepo: string | null;
    }>('/api/cloud-build/repos');
    if (res.ok) {
      setRepos(res.data.repos || []);
      if (!selectedRepo && res.data.selectedRepo) setSelectedRepo(res.data.selectedRepo);
    }
  }, [selectedRepo]);

  useEffect(() => {
    void loadRepos();
  }, [loadRepos]);

  const handleLoadDiagnostics = async () => {
    setLoadingDiag(true);
    const res = await getApiJson<{ logs?: string[]; error?: string }>('/api/diagnostics/logs');
    setLoadingDiag(false);
    if (res.ok) {
      const lines = Array.isArray(res.data.logs) ? res.data.logs : [];
      setDiagLog(lines.length > 0 ? lines.join('\n') : 'No server diagnostic log entries recorded yet.');
    } else {
      onNotify(res.fallbackToLocal ? res.reason : res.error);
    }
  };

  const handleAssignRepo = (fullName: string) => {
    setSelectedRepo(fullName);
    if (activeProject) {
      onUpdateProject({ ...activeProject, githubRepo: fullName, updatedAt: new Date().toISOString() });
      onNotify(`Linked ${activeProject.name} to ${fullName}`);
    }
  };

  const GitHubIcon = ACTION_ICONS.github;
  const RefreshIcon = ACTION_ICONS.regenerate;

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#2a2f3b]">
        <div className="space-y-0.5">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-[#eceef2] flex items-center gap-2">
            <GitHubIcon className={ICON_SIZES.md} />
            <span>GitHub &amp; Build Center</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#848d9e]">
            GitHub OAuth connection, repository selection, Actions build history, APK artifacts, logs, and repair.
          </p>
        </div>

        {repos.length > 0 && (
          <div className="flex items-center gap-2 text-xs min-w-0 max-w-full">
            <span className="text-slate-500 dark:text-[#848d9e] shrink-0">Repo:</span>
            <select
              value={selectedRepo}
              onChange={(e) => handleAssignRepo(e.target.value)}
              className={`min-w-0 max-w-[230px] sm:max-w-[280px] px-2.5 py-1.5 font-mono text-xs ${UI_TOKENS.input}`}
            >
              <option value="">Default repository</option>
              {repos.map((r) => (
                <option key={r.fullName} value={r.fullName}>
                  {r.fullName} {r.isPrivate ? '(private)' : '(public)'}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Focused Sub-tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-[#2a2f3b] overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'overview', label: 'Overview & Actions' },
            { id: 'repair', label: 'Build Repair' },
            { id: 'diagnostics', label: 'Diagnostics & Logs' },
            { id: 'on-device', label: 'On-Device Builder' },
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
            Select or create an Android project in App Builder to run log-based self-repair.
          </div>
        ))}

      {tab === 'diagnostics' && (
        <div className="space-y-4">
          <div className={`rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 ${UI_TOKENS.surface}`}>
            <div className="text-xs space-y-0.5">
              <div className="font-semibold text-slate-900 dark:text-[#eceef2]">Server Diagnostics Log</div>
              <div className="text-slate-500 dark:text-[#848d9e]">
                Inspect recent backend, OAuth, and cloud build API log entries inside the Universal File Viewer.
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLoadDiagnostics()}
              disabled={loadingDiag}
              className={UI_TOKENS.btnPrimary}
            >
              <RefreshIcon className={`${ICON_SIZES.xs} ${loadingDiag ? 'animate-spin' : ''}`} />
              <span>Load logs</span>
            </button>
          </div>
          {diagLog !== null && (
            <UniversalFileViewer
              filePath="server-diagnostics.log"
              locationLabel="/api/diagnostics/logs"
              content={diagLog}
              readOnly
              initialMode="read"
              onCopyNotify={onNotify}
            />
          )}
        </div>
      )}

      {tab === 'on-device' &&
        (activeProject ? (
          <InAppBuildWizard
            project={activeProject}
            files={projectFiles}
            onNotify={onNotify}
            onOpenCloudBuild={() => setTab('overview')}
          />
        ) : (
          <div className={`rounded-xl p-8 text-center text-xs text-slate-500 ${UI_TOKENS.surface}`}>
            Select or create an Android project in App Builder to use the on-device build wizard.
          </div>
        ))}
    </div>
  );
};
