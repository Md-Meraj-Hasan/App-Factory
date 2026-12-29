import React, { useState } from 'react';
import { AndroidProject, ModuleId } from '../../types/factory';
import { getApiUrl } from '../../services/aiClient';
import { useCloudBuildWorkflow } from '../../hooks/useCloudBuildWorkflow';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { UniversalFileViewer } from '../universal';

interface BuildStatusCardProps {
  project: AndroidProject;
  activeRepo?: string | null;
  onNavigate: (module: ModuleId) => void;
  onUpdateProject?: (updated: AndroidProject) => void;
  onFixWithLog?: (logText: string) => void;
  onBuildStarted?: (repo: string) => void;
  onRepoResolved?: (repo: string) => void;
  onAuthLost?: () => void;
  onConnectGithub?: () => void;
  onNotify: (msg: string) => void;
}

export const BuildStatusCard: React.FC<BuildStatusCardProps> = ({
  project,
  activeRepo,
  onNavigate,
  onUpdateProject,
  onFixWithLog,
  onBuildStarted,
  onRepoResolved,
  onAuthLost,
  onConnectGithub,
  onNotify,
}) => {
  const [logModal, setLogModal] = useState<{ title: string; content: string } | null>(null);

  const workflow = useCloudBuildWorkflow({
    project,
    activeRepo,
    onUpdateProject,
    onBuildStarted,
    onRepoResolved,
    onAuthLost,
    onNotify,
  });

  const handleOpenLogs = async () => {
    const entry = await workflow.fetchRunLog();
    if (entry) {
      setLogModal({ title: entry.title, content: entry.content });
    }
  };

  const handleSendToAgent = async () => {
    if (!onFixWithLog) {
      onNavigate('repair');
      return;
    }
    const digest = await workflow.fetchErrorDigestForFix();
    onFixWithLog(digest);
  };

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
              <span className={`font-medium ${workflow.statusTone}`}>{workflow.statusText}</span>
              {(workflow.dispatched?.commitSha || workflow.latest?.commitSha) && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                    {(workflow.dispatched?.commitSha || workflow.latest?.commitSha || '').slice(0, 7)}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                Repair {workflow.repairAttempts.length}/3
                {workflow.lastRepair ? ` (${workflow.lastRepair.status})` : ''}
              </span>
            </div>
            {(workflow.repoForCalls || workflow.dispatched?.projectPath) && (
              <div className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] truncate">
                {workflow.repoForCalls || 'Auto builds repo'}
                {workflow.dispatched ? ` → ${workflow.dispatched.projectPath}` : ''}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            {workflow.configured === false && onConnectGithub ? (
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
                onClick={() => void workflow.handleStartBuild()}
                disabled={workflow.startingBuild || workflow.isAutoFixing}
                className={UI_TOKENS.btnPrimary}
                title="Upload project files to GitHub and start the cloud APK build workflow"
              >
                <BuildIcon className={`${ICON_SIZES.xs} ${workflow.startingBuild ? 'animate-spin' : ''}`} />
                <span>
                  {workflow.startingBuild
                    ? 'Uploading…'
                    : workflow.latest || workflow.dispatched
                      ? 'Rebuild APK'
                      : 'Push & Build APK'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void workflow.loadStatus()}
              disabled={workflow.loading}
              className={UI_TOKENS.iconBtn}
              title="Refresh GitHub Actions build status"
              aria-label="Refresh build status"
            >
              <RefreshIcon className={`${ICON_SIZES.xs} ${workflow.loading ? 'animate-spin' : ''}`} />
            </button>

            {workflow.latest && (
              <button
                type="button"
                onClick={() => void handleOpenLogs()}
                className={UI_TOKENS.btnSecondary}
              >
                <LogIcon className={ICON_SIZES.xs} />
                <span>Logs</span>
              </button>
            )}

            {workflow.apkArtifact && (
              <a
                href={getApiUrl(`/api/cloud-build/artifact/${workflow.apkArtifact.id}${workflow.repoQs}`)}
                target="_blank"
                rel="noopener noreferrer"
                className={UI_TOKENS.btnPrimary}
              >
                <DownloadIcon className={ICON_SIZES.xs} />
                <span>Download APK</span>
              </a>
            )}

            {(workflow.dispatched?.actionsUrl || workflow.latest?.htmlUrl) && (
              <a
                href={workflow.latest?.htmlUrl || workflow.dispatched?.actionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={UI_TOKENS.iconBtn}
                title="Open run on GitHub Actions"
                aria-label="Open run on GitHub Actions"
              >
                <ExtIcon className={ICON_SIZES.xs} />
              </a>
            )}

            {workflow.latest?.conclusion === 'failure' &&
              workflow.configured !== false &&
              onUpdateProject &&
              !workflow.isAutoFixing && (
                <button
                  type="button"
                  onClick={() => void workflow.handleAutoFixAndRebuild()}
                  disabled={workflow.startingBuild}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  title="Automatically fetch failed CI log, apply AI patches with backup, push to GitHub, and rebuild APK (up to 3 attempts)"
                >
                  <RepairIcon className={ICON_SIZES.xs} />
                  <span>Auto-Fix &amp; Rebuild</span>
                </button>
              )}

            {workflow.isAutoFixing && (
              <button
                type="button"
                onClick={workflow.handleStopAutoFix}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-500/50 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Stop Auto-Fix</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSendToAgent()}
              disabled={workflow.isAutoFixing}
              className={UI_TOKENS.btnSecondary}
            >
              <RepairIcon className={ICON_SIZES.xs} />
              <span>Fix Error</span>
            </button>
          </div>
        </div>

        {workflow.dispatched && (
          <div className="rounded-lg border border-teal-500/35 bg-teal-500/10 px-3 py-2 text-[11.5px] text-teal-800 dark:text-teal-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              Uploaded {workflow.dispatched.uploadedFilesCount ?? ''} files to{' '}
              <span className="font-mono">{workflow.dispatched.repo}</span> ({workflow.dispatched.projectPath}) and triggered GitHub Actions. Auto-checking status every 8s…
            </span>
            {workflow.dispatched.actionsUrl && (
              <a
                href={workflow.dispatched.actionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium underline shrink-0"
              >
                View Actions
              </a>
            )}
          </div>
        )}

        {workflow.buildError && (
          <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-[11.5px] text-red-700 dark:text-red-300">
            <span className="font-semibold">Build trigger failed:</span> {workflow.buildError}
          </div>
        )}

        {!workflow.buildError && workflow.statusError && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-200">
            {workflow.statusError}
          </div>
        )}

        {workflow.autoFixBanner && (
          <div
            className={`rounded-lg px-3 py-2 text-[11.5px] border ${
              workflow.autoFixBanner.tone === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : workflow.autoFixBanner.tone === 'error'
                  ? 'border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300'
                  : 'border-teal-500/35 bg-teal-500/10 text-teal-800 dark:text-teal-200'
            }`}
          >
            {workflow.autoFixBanner.text}
          </div>
        )}

        {workflow.autoFixSteps.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-50/70 dark:bg-[#11141a] px-3 py-2 space-y-1 font-mono text-[10.5px]">
            <div className="font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-between">
              <span>Auto-Fix &amp; Rebuild Trace</span>
              {workflow.isAutoFixing && <span className="text-amber-600 dark:text-amber-400">Running…</span>}
            </div>
            {workflow.autoFixSteps.map((st, idx) => (
              <div key={idx} className="flex items-start gap-1.5">
                <span
                  className={
                    st.tone === 'ok'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : st.tone === 'error'
                        ? 'text-rose-600 dark:text-rose-400'
                        : st.tone === 'warn'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-teal-600 dark:text-teal-400'
                  }
                >
                  {st.tone === 'ok' ? '✓' : st.tone === 'error' ? '✕' : st.tone === 'warn' ? '!' : '•'}
                </span>
                <span className="text-slate-700 dark:text-slate-300 break-words">
                  {st.attempt > 0 ? `[#${st.attempt}] ` : ''}
                  <strong>{st.stage}:</strong> {st.detail}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {logModal && (
        <UniversalFileViewer
          asModal
          filePath={logModal.title}
          locationLabel={`GitHub Actions run ${workflow.latest?.id || ''}`}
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
