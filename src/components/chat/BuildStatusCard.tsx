import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AndroidProject, ModuleId } from '../../types/factory';
import { getApiJson, getApiUrl, postAiJson } from '../../services/aiClient';
import { generateProjectFiles } from '../../services/androidGenerator';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { UniversalFileViewer } from '../universal';

const SELECTED_REPO_STORAGE_KEY = 'nice_app_factory_selected_repo_v1';

interface CloudRun {
  id: number;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  updatedAt?: string;
  title: string;
  commitSha: string;
  artifacts: Array<{ id: number; name: string; sizeInBytes: number }>;
}

interface DispatchedBuild {
  repo: string;
  commitSha: string;
  projectPath: string;
  uploadedFilesCount?: number;
  actionsUrl?: string;
  startedAt: number;
}

interface BuildStatusCardProps {
  project: AndroidProject;
  activeRepo?: string | null;
  onNavigate: (module: ModuleId) => void;
  onFixWithLog?: (logText: string) => void;
  onBuildStarted?: (repo: string) => void;
  onRepoResolved?: (repo: string) => void;
  onAuthLost?: () => void;
  onConnectGithub?: () => void;
  onNotify: (msg: string) => void;
}

function getStoredRepo(): string {
  try {
    return localStorage.getItem(SELECTED_REPO_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export const BuildStatusCard: React.FC<BuildStatusCardProps> = ({
  project,
  activeRepo,
  onNavigate,
  onFixWithLog,
  onBuildStarted,
  onRepoResolved,
  onAuthLost,
  onConnectGithub,
  onNotify,
}) => {
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [resolvedRepo, setResolvedRepo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [startingBuild, setStartingBuild] = useState(false);
  const [uploadCount, setUploadCount] = useState(0);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [dispatched, setDispatched] = useState<DispatchedBuild | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [logModal, setLogModal] = useState<{ title: string; content: string } | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const startTimerRef = useRef<number | null>(null);

  const effectiveRepo =
    activeRepo?.trim() || project.githubRepo?.trim() || getStoredRepo().trim() || undefined;

  const repairAttempts = (() => {
    try {
      const raw = localStorage.getItem(`naf_repair_attempts_${project.id}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();

  const loadStatus = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      const repoParam = effectiveRepo || resolvedRepo || undefined;
      const query = repoParam ? `?repo=${encodeURIComponent(repoParam)}` : '';
      const res = await getApiJson<{ configured: boolean; repo?: string; runs: CloudRun[] }>(
        `/api/cloud-build/status${query}`
      );
      if (!silent) setLoading(false);
      if (res.ok) {
        setStatusError(null);
        const isConnected = Boolean(res.data.configured);
        setConfigured(isConnected);
        if (!isConnected) {
          onAuthLost?.();
        }
        if (res.data.repo) {
          setResolvedRepo(res.data.repo);
        }
        const nextRuns = res.data.runs || [];
        setRuns(nextRuns);
        setDispatched((prev) => {
          if (!prev) return null;
          const match = nextRuns.find(
            (r) => r.commitSha && r.commitSha.startsWith(prev.commitSha.slice(0, 7))
          );
          if (match) return null;
          // Clear awaiting banner after 3 minutes so it never gets stuck forever
          if (Date.now() - prev.startedAt > 180000) return null;
          return prev;
        });
      } else {
        setStatusError(res.fallbackToLocal ? res.reason : res.error);
      }
    },
    [effectiveRepo, onAuthLost, resolvedRepo]
  );

  useEffect(() => {
    void loadStatus();
  }, [effectiveRepo, project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track elapsed seconds while uploading & dispatching
  useEffect(() => {
    if (!startingBuild) {
      setElapsedSec(0);
      if (startTimerRef.current) {
        window.clearInterval(startTimerRef.current);
        startTimerRef.current = null;
      }
      return;
    }
    const t0 = Date.now();
    setElapsedSec(0);
    startTimerRef.current = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
    return () => {
      if (startTimerRef.current) {
        window.clearInterval(startTimerRef.current);
        startTimerRef.current = null;
      }
    };
  }, [startingBuild]);

  const latest = runs[0] || null;
  const isRunActive =
    Boolean(dispatched) || latest?.status === 'queued' || latest?.status === 'in_progress';

  // Auto-poll GitHub Actions every 8 seconds while a build is starting/queued/running
  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (!isRunActive) return;
    pollTimerRef.current = window.setInterval(() => {
      void loadStatus(true);
    }, 8000);
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [isRunActive, loadStatus]);

  const repoForCalls = effectiveRepo || resolvedRepo || undefined;
  const repoQs = repoForCalls ? `?repo=${encodeURIComponent(repoForCalls)}` : '';
  const apkArtifact = latest?.artifacts?.find((a) => /apk/i.test(a.name)) || null;
  const lastRepair = repairAttempts[0] || null;

  const handleStartBuild = async () => {
    setStartingBuild(true);
    setBuildError(null);
    setStatusError(null);
    try {
      const files = generateProjectFiles(project).map((f) => ({
        path: f.path,
        content: f.content,
      }));
      setUploadCount(files.length);

      const slug =
        project.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'android-app';

      const res = await postAiJson<{
        ok: boolean;
        repo: string;
        branch?: string;
        projectPath: string;
        commitSha: string;
        uploadedFilesCount?: number;
        actionsUrl?: string;
      }>(
        '/api/cloud-build/start',
        {
          appName: project.name,
          projectSlug: slug,
          targetSdk: project.targetSdk,
          repo: effectiveRepo,
          files,
        },
        90000
      );

      if (res.ok) {
        const targetRepo = res.data.repo || effectiveRepo || '';
        setResolvedRepo(targetRepo || null);
        setConfigured(true);
        setDispatched({
          repo: targetRepo,
          commitSha: res.data.commitSha || '',
          projectPath: res.data.projectPath || `generated-apps/${slug}`,
          uploadedFilesCount: res.data.uploadedFilesCount ?? files.length,
          actionsUrl: res.data.actionsUrl,
          startedAt: Date.now(),
        });
        if (targetRepo) {
          onRepoResolved?.(targetRepo);
          onBuildStarted?.(targetRepo);
        }
        onNotify(
          `Uploaded ${res.data.uploadedFilesCount ?? files.length} files to ${targetRepo} & started APK build.`
        );
        window.setTimeout(() => void loadStatus(true), 3500);
      } else {
        const msg = res.fallbackToLocal ? res.reason : res.error;
        if (!res.fallbackToLocal && /connect your github/i.test(msg || '')) {
          setConfigured(false);
          onAuthLost?.();
        }
        setBuildError(msg || 'Could not start GitHub Actions build.');
        onNotify(msg || 'Build trigger failed.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error starting APK build.';
      setBuildError(msg);
      onNotify(msg);
    } finally {
      setStartingBuild(false);
    }
  };

  const handleOpenLogs = async () => {
    if (!latest) return;
    const res = await getApiJson<{ ok: boolean; log?: string; logText?: string; error?: string }>(
      `/api/cloud-build/run/${latest.id}/logs${repoQs}`
    );
    const content = res.ok ? res.data.log || res.data.logText || '' : '';
    if (res.ok && content) {
      setLogModal({ title: `build-run-${latest.id}.log`, content });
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

  const handleSendToAgent = async () => {
    if (!onFixWithLog) {
      onNavigate('repair');
      return;
    }
    if (!latest) {
      onFixWithLog('');
      return;
    }
    const res = await getApiJson<{ ok: boolean; log?: string; logText?: string; error?: string }>(
      `/api/cloud-build/run/${latest.id}/logs${repoQs}`
    );
    const content = res.ok ? res.data.log || res.data.logText || '' : '';
    if (res.ok && content) {
      onFixWithLog(content.slice(-12000));
    } else {
      onFixWithLog(
        `GitHub Actions run #${latest.id} (${latest.conclusion || latest.status}) failed on commit ${latest.commitSha.slice(0, 7)}.`
      );
    }
  };

  let statusText = 'Checking status…';
  let statusTone: string = UI_TOKENS.textMuted;

  if (startingBuild) {
    statusText = `Uploading ${uploadCount || 'project'} files & starting workflow (${elapsedSec}s)…`;
    statusTone = UI_TOKENS.stateWarning;
  } else if (dispatched) {
    statusText = `Workflow started · waiting for runner (${dispatched.commitSha.slice(0, 7)})`;
    statusTone = UI_TOKENS.stateWarning;
  } else if (latest) {
    if (latest.status === 'queued') {
      statusText = 'Build queued on GitHub Actions';
      statusTone = UI_TOKENS.stateWarning;
    } else if (latest.status === 'in_progress') {
      statusText = 'Building APK on GitHub Actions…';
      statusTone = UI_TOKENS.stateWarning;
    } else if (latest.conclusion === 'success') {
      statusText = 'APK build successful';
      statusTone = UI_TOKENS.stateSuccess;
    } else if (latest.conclusion === 'cancelled') {
      statusText = 'Build cancelled';
      statusTone = UI_TOKENS.textMuted;
    } else {
      statusText = 'Build failed';
      statusTone = UI_TOKENS.stateError;
    }
  } else if (statusError) {
    statusText = 'Could not check GitHub Actions';
    statusTone = UI_TOKENS.stateError;
  } else if (configured === true) {
    statusText = 'Ready — no builds yet';
    statusTone = UI_TOKENS.textMuted;
  } else if (configured === false) {
    statusText = 'GitHub not connected';
    statusTone = UI_TOKENS.stateWarning;
  }

  const RefreshIcon = ACTION_ICONS.regenerate;
  const BuildIcon = ACTION_ICONS.build;
  const DownloadIcon = ACTION_ICONS.download;
  const LogIcon = ACTION_ICONS.terminal;
  const RepairIcon = ACTION_ICONS.repair;
  const ExtIcon = ACTION_ICONS.externalLink;

  return (
    <>
      <div className={`rounded-xl p-3 sm:p-4 space-y-2.5 ${UI_TOKENS.surface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span className="font-semibold text-slate-900 dark:text-[#eceef2] truncate">
                {project.name}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className={`font-medium ${statusTone}`}>{statusText}</span>
              {(dispatched?.commitSha || latest?.commitSha) && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                    {(dispatched?.commitSha || latest?.commitSha || '').slice(0, 7)}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                Repair {repairAttempts.length}/3{lastRepair ? ` (${lastRepair.status})` : ''}
              </span>
            </div>
            {(repoForCalls || dispatched?.projectPath) && (
              <div className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] truncate">
                {repoForCalls || 'Auto builds repo'}
                {dispatched ? ` → ${dispatched.projectPath}` : ''}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {configured === false && onConnectGithub ? (
              <button
                type="button"
                onClick={onConnectGithub}
                className={UI_TOKENS.btnPrimary}
              >
                <span>Connect GitHub</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartBuild()}
                disabled={startingBuild}
                className={UI_TOKENS.btnPrimary}
                title="Upload project files to GitHub and start the cloud APK build workflow"
              >
                <BuildIcon className={`${ICON_SIZES.xs} ${startingBuild ? 'animate-spin' : ''}`} />
                <span>
                  {startingBuild
                    ? 'Uploading…'
                    : latest || dispatched
                      ? 'Rebuild APK'
                      : 'Push & Build APK'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loading}
              className={UI_TOKENS.iconBtn}
              title="Refresh GitHub Actions build status"
              aria-label="Refresh build status"
            >
              <RefreshIcon className={`${ICON_SIZES.xs} ${loading ? 'animate-spin' : ''}`} />
            </button>

            {latest && (
              <button
                type="button"
                onClick={() => void handleOpenLogs()}
                className={UI_TOKENS.btnSecondary}
              >
                <LogIcon className={ICON_SIZES.xs} />
                <span>Logs</span>
              </button>
            )}

            {apkArtifact && (
              <a
                href={getApiUrl(`/api/cloud-build/artifact/${apkArtifact.id}${repoQs}`)}
                target="_blank"
                rel="noopener noreferrer"
                className={UI_TOKENS.btnPrimary}
              >
                <DownloadIcon className={ICON_SIZES.xs} />
                <span>Download APK</span>
              </a>
            )}

            {(dispatched?.actionsUrl || latest?.htmlUrl) && (
              <a
                href={latest?.htmlUrl || dispatched?.actionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={UI_TOKENS.iconBtn}
                title="Open run on GitHub Actions"
                aria-label="Open run on GitHub Actions"
              >
                <ExtIcon className={ICON_SIZES.xs} />
              </a>
            )}

            <button
              type="button"
              onClick={() => void handleSendToAgent()}
              className={UI_TOKENS.btnSecondary}
            >
              <RepairIcon className={ICON_SIZES.xs} />
              <span>Fix Error</span>
            </button>
          </div>
        </div>

        {dispatched && (
          <div className="rounded-lg border border-teal-500/35 bg-teal-500/10 px-3 py-2 text-[11.5px] text-teal-800 dark:text-teal-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              Uploaded {dispatched.uploadedFilesCount ?? ''} files to{' '}
              <span className="font-mono">{dispatched.repo}</span> ({dispatched.projectPath}) and triggered GitHub Actions. Auto-checking status every 8s…
            </span>
            {dispatched.actionsUrl && (
              <a
                href={dispatched.actionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium underline shrink-0"
              >
                View Actions
              </a>
            )}
          </div>
        )}

        {buildError && (
          <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-[11.5px] text-red-700 dark:text-red-300">
            <span className="font-semibold">Build trigger failed:</span> {buildError}
          </div>
        )}

        {!buildError && statusError && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-200">
            {statusError}
          </div>
        )}
      </div>

      {logModal && (
        <UniversalFileViewer
          asModal
          filePath={logModal.title}
          locationLabel={`GitHub Actions run ${latest?.id || ''}`}
          content={logModal.content}
          readOnly
          initialMode="read"
          onClose={() => setLogModal(null)}
          onCopyNotify={onNotify}
        />
      )}
    </>
  );
};
