import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AndroidProject, ModuleId } from '../../types/factory';
import { getApiJson, getApiUrl, postAiJson } from '../../services/aiClient';
import { generateProjectFiles } from '../../services/androidGenerator';
import { extractErrorDigest, fingerprintContent } from '../../services/agentRepairService';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { UniversalFileViewer } from '../universal';

const SELECTED_REPO_STORAGE_KEY = 'nice_app_factory_selected_repo_v1';

interface AutoFixStep {
  attempt: number;
  stage: string;
  detail: string;
  tone: 'info' | 'ok' | 'warn' | 'error';
}

function getProjectSlug(name: string): string {
  const raw = (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return /^[a-z0-9]/.test(raw) ? raw : 'android-app';
}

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
  onUpdateProject?: (updated: AndroidProject) => void;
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
  onUpdateProject,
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
  const [isAutoFixing, setIsAutoFixing] = useState(false);
  const [autoFixSteps, setAutoFixSteps] = useState<AutoFixStep[]>([]);
  const [autoFixBanner, setAutoFixBanner] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [repairRefreshTick, setRepairRefreshTick] = useState(0);
  const pollTimerRef = useRef<number | null>(null);
  const startTimerRef = useRef<number | null>(null);
  const autoFixCancelRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      autoFixCancelRef.current = true;
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      if (startTimerRef.current) window.clearInterval(startTimerRef.current);
    };
  }, []);

  const effectiveRepo =
    activeRepo?.trim() || project.githubRepo?.trim() || getStoredRepo().trim() || undefined;

  const repairAttempts = (() => {
    void repairRefreshTick;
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
      onFixWithLog(extractErrorDigest(content, 10000));
    } else {
      onFixWithLog(
        `GitHub Actions run #${latest.id} (${latest.conclusion || latest.status}) failed on commit ${latest.commitSha.slice(0, 7)}.`
      );
    }
  };

  const pushAutoFixStep = (step: AutoFixStep) => {
    if (!mountedRef.current) return;
    setAutoFixSteps((prev) => [...prev.slice(-18), step]);
  };

  const appendRepairAttemptHistory = (entry: {
    filePath: string;
    errorCategory: string;
    patchHash: string;
    status: 'proposed' | 'applied' | 'duplicate-blocked' | 'limit-reached';
    summary: string;
  }) => {
    try {
      const key = `naf_repair_attempts_${project.id}`;
      const raw = localStorage.getItem(key);
      const existing = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(existing) ? existing : [];
      const next = [
        {
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          screenshotAttached: false,
          ...entry,
        },
        ...list,
      ].slice(0, 30);
      localStorage.setItem(key, JSON.stringify(next));
      if (mountedRef.current) setRepairRefreshTick((t) => t + 1);
    } catch {
      // ignore storage quota errors
    }
  };

  const handleStopAutoFix = () => {
    autoFixCancelRef.current = true;
    pushAutoFixStep({
      attempt: 0,
      stage: 'Stopping',
      detail: 'Auto-fix loop cancelled by user. Waiting for current step to finish.',
      tone: 'warn',
    });
  };

  const handleAutoFixAndRebuild = async () => {
    if (isAutoFixing || !latest || latest.conclusion !== 'failure') return;
    if (!onUpdateProject) {
      await handleSendToAgent();
      return;
    }

    autoFixCancelRef.current = false;
    setIsAutoFixing(true);
    setAutoFixSteps([]);
    setAutoFixBanner(null);
    setBuildError(null);

    const maxAttempts = 3;
    const slug = getProjectSlug(project.name);
    const projectPath = `generated-apps/${slug}`;
    const seenPatchHashes = new Set<string>();
    let currentProject: AndroidProject = project;
    let currentRunId = latest.id;
    let activeRepoName = effectiveRepo || resolvedRepo || '';

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (autoFixCancelRef.current || !mountedRef.current) {
          setAutoFixBanner({ tone: 'info', text: 'Auto-fix stopped by user.' });
          return;
        }

        const queryRepo = activeRepoName ? `?repo=${encodeURIComponent(activeRepoName)}` : '';
        pushAutoFixStep({
          attempt,
          stage: 'Fetch Log',
          detail: `Reading real CI log from run #${currentRunId}…`,
          tone: 'info',
        });

        const logRes = await getApiJson<{ ok?: boolean; log?: string; logText?: string; error?: string }>(
          `/api/cloud-build/run/${currentRunId}/logs${queryRepo}`
        );
        const rawLog = logRes.ok ? logRes.data.log || logRes.data.logText || '' : '';
        if (!logRes.ok || !rawLog.trim()) {
          const msg = logRes.ok
            ? 'GitHub Actions returned an empty log for this run.'
            : logRes.fallbackToLocal
              ? logRes.reason
              : logRes.error;
          if (!logRes.ok && !logRes.fallbackToLocal && /connect your github|401|auth/i.test(msg || '')) {
            setConfigured(false);
            onAuthLost?.();
          }
          pushAutoFixStep({ attempt, stage: 'Fetch Log', detail: msg || 'Failed reading CI log.', tone: 'error' });
          setAutoFixBanner({ tone: 'error', text: `Auto-fix stopped: ${msg || 'Could not fetch CI log.'}` });
          return;
        }

        const buildLog = extractErrorDigest(rawLog, 14000);
        const allFiles = generateProjectFiles(currentProject);
        const eligibleFiles: Record<string, string> = {};
        for (const f of allFiles) {
          if (f.path.startsWith('.github/')) continue;
          if (!/\.(kt|java|kts|gradle|xml|properties)$/.test(f.path)) continue;
          if (f.content.length > 180000) continue;
          eligibleFiles[f.path] = f.content;
          if (Object.keys(eligibleFiles).length >= 80) break;
        }

        if (autoFixCancelRef.current || !mountedRef.current) {
          setAutoFixBanner({ tone: 'info', text: 'Auto-fix stopped by user.' });
          return;
        }

        pushAutoFixStep({
          attempt,
          stage: 'AI Repair',
          detail: `Analyzing build error across ${Object.keys(eligibleFiles).length} source files…`,
          tone: 'info',
        });

        const repairRes = await postAiJson<{
          diagnosis?: string;
          patches?: Array<{ path: string; content: string; reason: string }>;
          verification?: string;
        }>(
          '/api/ai/repair-build',
          {
            buildLog,
            projectPath,
            files: eligibleFiles,
          },
          90000
        );

        if (!repairRes.ok) {
          const msg = repairRes.fallbackToLocal ? repairRes.reason : repairRes.error;
          pushAutoFixStep({ attempt, stage: 'AI Repair', detail: msg || 'AI repair failed.', tone: 'error' });
          setAutoFixBanner({ tone: 'error', text: `Auto-fix failed: ${msg || 'Repair API error.'}` });
          return;
        }

        const patches = Array.isArray(repairRes.data.patches) ? repairRes.data.patches : [];
        const diagnosis = repairRes.data.diagnosis || 'Analyzed build error.';
        if (patches.length === 0) {
          pushAutoFixStep({
            attempt,
            stage: 'AI Repair',
            detail: `No changed patches returned. Diagnosis: ${diagnosis}`,
            tone: 'warn',
          });
          setAutoFixBanner({
            tone: 'error',
            text: `AI could not generate a new source patch. ${diagnosis}`,
          });
          return;
        }

        // Duplicate-patch protection
        const comboHash = fingerprintContent(
          patches
            .map((p) => `${p.path}:${fingerprintContent(p.content)}`)
            .sort()
            .join('|')
        );
        if (seenPatchHashes.has(comboHash)) {
          appendRepairAttemptHistory({
            filePath: patches[0].path,
            errorCategory: 'auto-fix-duplicate',
            patchHash: comboHash,
            status: 'duplicate-blocked',
            summary: `Blocked duplicate patch set (#${comboHash}) during auto-fix.`,
          });
          pushAutoFixStep({
            attempt,
            stage: 'Guard',
            detail: `Blocked repeating identical patch set (#${comboHash}).`,
            tone: 'warn',
          });
          setAutoFixBanner({
            tone: 'error',
            text: `Auto-fix stopped to avoid looping: AI repeated an identical patch (#${comboHash}).`,
          });
          return;
        }
        seenPatchHashes.add(comboHash);

        // Apply patches with rollback snapshots
        const nextOverrides = { ...(currentProject.fileOverrides || {}) };
        const newSnapshots = [...(currentProject.snapshots || [])];
        const validApplied: Array<{ path: string; reason: string; hash: string }> = [];

        for (const patch of patches) {
          const prev = eligibleFiles[patch.path] ?? nextOverrides[patch.path] ?? '';
          if (!patch.content || patch.content === prev) continue;
          const pHash = fingerprintContent(patch.content);
          nextOverrides[patch.path] = patch.content;
          newSnapshots.unshift({
            id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date().toISOString(),
            filePath: patch.path,
            reason: `Auto-Fix #${attempt}: ${patch.reason} (#${pHash})`,
            previousContent: prev,
            newContent: patch.content,
          });
          validApplied.push({ path: patch.path, reason: patch.reason, hash: pHash });
        }

        if (validApplied.length === 0) {
          pushAutoFixStep({
            attempt,
            stage: 'Patch',
            detail: 'All suggested patches matched existing file contents.',
            tone: 'warn',
          });
          setAutoFixBanner({
            tone: 'error',
            text: 'Auto-fix stopped: no file changes were actually produced.',
          });
          return;
        }

        currentProject = {
          ...currentProject,
          fileOverrides: nextOverrides,
          snapshots: newSnapshots.slice(0, 20),
          updatedAt: new Date().toISOString(),
        };
        onUpdateProject(currentProject);

        for (const ap of validApplied) {
          appendRepairAttemptHistory({
            filePath: ap.path,
            errorCategory: 'auto-fix',
            patchHash: ap.hash,
            status: 'applied',
            summary: `[Attempt ${attempt}] ${ap.reason}`,
          });
        }

        pushAutoFixStep({
          attempt,
          stage: 'Patched',
          detail: `Saved ${validApplied.length} file(s) with rollback backup: ${validApplied.map((v) => v.path).join(', ')}`,
          tone: 'ok',
        });

        if (autoFixCancelRef.current || !mountedRef.current) {
          setAutoFixBanner({ tone: 'info', text: 'Patches saved. Rebuild cancelled by user.' });
          return;
        }

        // Push patched project & trigger real GitHub Actions build
        const uploadFiles = generateProjectFiles(currentProject).map((f) => ({
          path: f.path,
          content: f.content,
        }));
        pushAutoFixStep({
          attempt,
          stage: 'Rebuild',
          detail: `Pushing ${uploadFiles.length} files & dispatching GitHub Actions…`,
          tone: 'info',
        });

        const buildRes = await postAiJson<{
          ok: boolean;
          repo: string;
          projectPath: string;
          commitSha: string;
          uploadedFilesCount?: number;
          actionsUrl?: string;
        }>(
          '/api/cloud-build/start',
          {
            appName: currentProject.name,
            projectSlug: slug,
            targetSdk: currentProject.targetSdk,
            repo: activeRepoName || undefined,
            files: uploadFiles,
          },
          90000
        );

        if (!buildRes.ok) {
          const msg = buildRes.fallbackToLocal ? buildRes.reason : buildRes.error;
          if (!buildRes.fallbackToLocal && /connect your github|401/i.test(msg || '')) {
            setConfigured(false);
            onAuthLost?.();
          }
          pushAutoFixStep({ attempt, stage: 'Rebuild', detail: msg || 'Build trigger failed.', tone: 'error' });
          setAutoFixBanner({ tone: 'error', text: `Patches saved, but rebuild failed: ${msg}` });
          return;
        }

        const commitSha = buildRes.data.commitSha || '';
        const commitPrefix = commitSha.slice(0, 7);
        activeRepoName = buildRes.data.repo || activeRepoName;
        if (activeRepoName) {
          setResolvedRepo(activeRepoName);
          onRepoResolved?.(activeRepoName);
          onBuildStarted?.(activeRepoName);
        }
        setDispatched({
          repo: activeRepoName,
          commitSha,
          projectPath: buildRes.data.projectPath || projectPath,
          uploadedFilesCount: buildRes.data.uploadedFilesCount ?? uploadFiles.length,
          actionsUrl: buildRes.data.actionsUrl,
          startedAt: Date.now(),
        });

        pushAutoFixStep({
          attempt,
          stage: 'Polling',
          detail: `Waiting for GitHub Actions run (${commitPrefix || 'latest'})…`,
          tone: 'info',
        });

        // Poll every 10s up to ~6 minutes for the commit-matched run to complete
        const deadline = Date.now() + 360000;
        let matchedRun: CloudRun | null = null;
        while (Date.now() < deadline) {
          await new Promise((r) => window.setTimeout(r, 10000));
          if (autoFixCancelRef.current || !mountedRef.current) {
            setAutoFixBanner({ tone: 'info', text: `Build ${commitPrefix} is running on GitHub Actions. Auto-fix stopped watching.` });
            return;
          }
          const pollQs = activeRepoName ? `?repo=${encodeURIComponent(activeRepoName)}` : '';
          const statusRes = await getApiJson<{ configured: boolean; repo?: string; runs: CloudRun[] }>(
            `/api/cloud-build/status${pollQs}`
          );
          if (!statusRes.ok) continue;
          const nextRuns = statusRes.data.runs || [];
          if (mountedRef.current) setRuns(nextRuns);
          const candidate = commitPrefix
            ? nextRuns.find((r) => r.commitSha && r.commitSha.startsWith(commitPrefix))
            : nextRuns[0];
          if (candidate) {
            matchedRun = candidate;
            if (mountedRef.current) setDispatched(null);
            if (candidate.status === 'completed') break;
          }
        }

        if (!matchedRun || matchedRun.status !== 'completed') {
          pushAutoFixStep({
            attempt,
            stage: 'Polling',
            detail: 'Timed out waiting for GitHub Actions to finish (check Actions tab).',
            tone: 'warn',
          });
          setAutoFixBanner({
            tone: 'info',
            text: `Rebuild (${commitPrefix}) is still running on GitHub Actions. Status will keep updating automatically.`,
          });
          return;
        }

        if (matchedRun.conclusion === 'success') {
          pushAutoFixStep({
            attempt,
            stage: 'Verified',
            detail: `GitHub Actions run #${matchedRun.id} (${commitPrefix}) PASSED!`,
            tone: 'ok',
          });
          setAutoFixBanner({
            tone: 'ok',
            text: `Auto-fix verified! APK build passed on attempt ${attempt}/${maxAttempts} (${commitPrefix}).`,
          });
          onNotify(`Auto-fix succeeded! APK ready from run #${matchedRun.id}.`);
          return;
        }

        if (matchedRun.conclusion === 'cancelled') {
          pushAutoFixStep({
            attempt,
            stage: 'Cancelled',
            detail: `GitHub Actions run #${matchedRun.id} was cancelled.`,
            tone: 'warn',
          });
          setAutoFixBanner({ tone: 'info', text: `Run #${matchedRun.id} was cancelled on GitHub Actions.` });
          return;
        }

        // Build failed again — prepare next iteration with the new run's real log
        currentRunId = matchedRun.id;
        pushAutoFixStep({
          attempt,
          stage: 'Result',
          detail:
            attempt < maxAttempts
              ? `Run #${matchedRun.id} still failed (${matchedRun.conclusion}). Retrying with new log…`
              : `Run #${matchedRun.id} failed on final attempt ${attempt}/${maxAttempts}.`,
          tone: 'error',
        });
      }

      setAutoFixBanner({
        tone: 'error',
        text: `Auto-fix reached ${maxAttempts} attempts and the latest build still failed. Inspect Logs or open Log & Patch Repair.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected auto-fix error.';
      pushAutoFixStep({ attempt: 0, stage: 'Error', detail: msg, tone: 'error' });
      setAutoFixBanner({ tone: 'error', text: `Auto-fix error: ${msg}` });
    } finally {
      if (mountedRef.current) setIsAutoFixing(false);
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

            {latest?.conclusion === 'failure' && configured !== false && onUpdateProject && !isAutoFixing && (
              <button
                type="button"
                onClick={() => void handleAutoFixAndRebuild()}
                disabled={startingBuild}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                title="Automatically fetch failed CI log, apply AI patches with backup, push to GitHub, and rebuild APK (up to 3 attempts)"
              >
                <RepairIcon className={ICON_SIZES.xs} />
                <span>Auto-Fix &amp; Rebuild</span>
              </button>
            )}

            {isAutoFixing && (
              <button
                type="button"
                onClick={handleStopAutoFix}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-500/50 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Stop Auto-Fix</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSendToAgent()}
              disabled={isAutoFixing}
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

        {autoFixBanner && (
          <div
            className={`rounded-lg px-3 py-2 text-[11.5px] border ${
              autoFixBanner.tone === 'ok'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : autoFixBanner.tone === 'error'
                  ? 'border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300'
                  : 'border-teal-500/35 bg-teal-500/10 text-teal-800 dark:text-teal-200'
            }`}
          >
            {autoFixBanner.text}
          </div>
        )}

        {autoFixSteps.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-50/70 dark:bg-[#11141a] px-3 py-2 space-y-1 font-mono text-[10.5px]">
            <div className="font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-between">
              <span>Auto-Fix &amp; Rebuild Trace</span>
              {isAutoFixing && <span className="text-amber-600 dark:text-amber-400">Running…</span>}
            </div>
            {autoFixSteps.map((st, idx) => (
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
