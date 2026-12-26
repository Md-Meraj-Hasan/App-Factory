import React, { useCallback, useEffect, useState } from 'react';
import { AndroidProject, ModuleId } from '../../types/factory';
import { getApiJson, getApiUrl } from '../../services/aiClient';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { UniversalFileViewer } from '../universal';

interface CloudRun {
  id: number;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  title: string;
  commitSha: string;
  artifacts: Array<{ id: number; name: string; sizeInBytes: number }>;
}

interface BuildStatusCardProps {
  project: AndroidProject;
  onNavigate: (module: ModuleId) => void;
  onFixWithLog?: (logText: string) => void;
  onNotify: (msg: string) => void;
}

export const BuildStatusCard: React.FC<BuildStatusCardProps> = ({
  project,
  onNavigate,
  onFixWithLog,
  onNotify,
}) => {
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [logModal, setLogModal] = useState<{ title: string; content: string } | null>(null);

  const repairAttempts = (() => {
    try {
      const raw = localStorage.getItem(`naf_repair_attempts_${project.id}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();

  const loadStatus = useCallback(async () => {
    setLoading(true);
    const query = project.githubRepo ? `?repo=${encodeURIComponent(project.githubRepo)}` : '';
    const res = await getApiJson<{ configured: boolean; runs: CloudRun[] }>(
      `/api/cloud-build/status${query}`
    );
    setLoading(false);
    if (res.ok) {
      setConfigured(Boolean(res.data.configured));
      setRuns(res.data.runs || []);
    } else {
      setConfigured(false);
      setRuns([]);
    }
  }, [project.githubRepo]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const latest = runs[0] || null;
  const apkArtifact = latest?.artifacts?.find((a) => /apk/i.test(a.name)) || null;
  const lastRepair = repairAttempts[0] || null;

  const statusText = !latest
    ? configured
      ? 'No builds yet'
      : 'GitHub Actions not connected'
    : latest.status === 'queued'
      ? 'Build queued'
      : latest.status === 'in_progress'
        ? 'Build running'
        : latest.conclusion === 'success'
          ? 'Build successful'
          : 'Build failed';

  const statusTone =
    latest?.conclusion === 'success'
      ? UI_TOKENS.stateSuccess
      : latest?.conclusion === 'failure'
        ? UI_TOKENS.stateError
        : latest?.status === 'in_progress' || latest?.status === 'queued'
          ? UI_TOKENS.stateWarning
          : UI_TOKENS.textMuted;

  const handleOpenLogs = async () => {
    if (!latest) return;
    const res = await getApiJson<{ ok: boolean; logText?: string; error?: string }>(
      `/api/cloud-build/run/${latest.id}/logs`
    );
    if (res.ok && res.data.logText) {
      setLogModal({ title: `build-run-${latest.id}.log`, content: res.data.logText });
    } else {
      onNotify(res.ok ? 'No log text returned for this run.' : (res.fallbackToLocal ? res.reason : res.error));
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
    const res = await getApiJson<{ ok: boolean; logText?: string; error?: string }>(
      `/api/cloud-build/run/${latest.id}/logs`
    );
    if (res.ok && res.data.logText) {
      onFixWithLog(res.data.logText.slice(-12000));
    } else {
      onFixWithLog(
        `GitHub Actions run #${latest.id} (${latest.conclusion || latest.status}) failed on commit ${latest.commitSha.slice(0, 7)}.`
      );
    }
  };

  const RefreshIcon = ACTION_ICONS.regenerate;
  const DownloadIcon = ACTION_ICONS.download;
  const LogIcon = ACTION_ICONS.terminal;
  const RepairIcon = ACTION_ICONS.repair;
  const ExtIcon = ACTION_ICONS.externalLink;

  return (
    <>
      <div className={`rounded-xl p-3 sm:p-3.5 ${UI_TOKENS.surface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span className="font-semibold text-slate-900 dark:text-[#eceef2] truncate">
                {project.name}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className={`font-medium ${statusTone}`}>{statusText}</span>
              {latest?.commitSha && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                    {latest.commitSha.slice(0, 7)}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                Repair {repairAttempts.length}/3{lastRepair ? ` (${lastRepair.status})` : ''}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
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
                href={getApiUrl(`/api/cloud-build/artifact/${apkArtifact.id}`)}
                target="_blank"
                rel="noopener noreferrer"
                className={UI_TOKENS.btnPrimary}
              >
                <DownloadIcon className={ICON_SIZES.xs} />
                <span>APK</span>
              </a>
            )}
            {latest?.htmlUrl && (
              <a
                href={latest.htmlUrl}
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
