import { useCallback, useEffect, useRef, useState } from 'react';
import { AndroidProject } from '../types/factory';
import { getApiJson, postAiJson } from '../services/aiClient';
import { generateProjectFiles } from '../services/androidGenerator';
import { extractErrorDigest, fingerprintContent } from '../services/agentRepairService';
import { UI_TOKENS } from '../ui/designTokens';

export const SELECTED_REPO_STORAGE_KEY = 'nice_app_factory_selected_repo_v1';

export interface CloudRun {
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

export interface DispatchedBuild {
  repo: string;
  commitSha: string;
  projectPath: string;
  uploadedFilesCount?: number;
  actionsUrl?: string;
  startedAt: number;
}

export interface AutoFixStep {
  attempt: number;
  stage: string;
  detail: string;
  tone: 'info' | 'ok' | 'warn' | 'error';
}

export type BuildOutcomeBadge =
  | 'uploading'
  | 'building'
  | 'success'
  | 'failed'
  | 'cancelled'
  | 'error'
  | 'disconnected'
  | 'ready';

export function getProjectSlug(name: string): string {
  const raw = (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return /^[a-z0-9]/.test(raw) ? raw : 'android-app';
}

function getStoredRepo(): string {
  try {
    return localStorage.getItem(SELECTED_REPO_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

interface UseCloudBuildWorkflowOptions {
  project: AndroidProject | null;
  activeRepo?: string | null;
  onUpdateProject?: (updated: AndroidProject) => void;
  onBuildStarted?: (repo: string) => void;
  onRepoResolved?: (repo: string) => void;
  onAuthLost?: () => void;
  onNotify: (msg: string) => void;
}

export function useCloudBuildWorkflow({
  project,
  activeRepo,
  onUpdateProject,
  onBuildStarted,
  onRepoResolved,
  onAuthLost,
  onNotify,
}: UseCloudBuildWorkflowOptions) {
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
  const [isAutoFixing, setIsAutoFixing] = useState(false);
  const [autoFixSteps, setAutoFixSteps] = useState<AutoFixStep[]>([]);
  const [autoFixBanner, setAutoFixBanner] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [repairRefreshTick, setRepairRefreshTick] = useState(0);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [latestLog, setLatestLog] = useState<{ runId: number; title: string; content: string } | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const startTimerRef = useRef<number | null>(null);
  const autoFixCancelRef = useRef(false);
  const mountedRef = useRef(true);
  const projectRef = useRef<AndroidProject | null>(project);
  projectRef.current = project;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      autoFixCancelRef.current = true;
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
      if (startTimerRef.current) window.clearInterval(startTimerRef.current);
    };
  }, []);

  // Reset transient logs/errors when switching active project
  useEffect(() => {
    setLatestLog(null);
    setBuildError(null);
    setAutoFixBanner(null);
    setAutoFixSteps([]);
  }, [project?.id]);

  const effectiveRepo =
    activeRepo?.trim() || project?.githubRepo?.trim() || getStoredRepo().trim() || undefined;

  const repairAttempts = (() => {
    void repairRefreshTick;
    if (!project) return [];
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
      if (!mountedRef.current) return null;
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
          if (Date.now() - prev.startedAt > 180000) return null;
          return prev;
        });
        return nextRuns;
      }
      setStatusError(res.fallbackToLocal ? res.reason : res.error);
      return null;
    },
    [effectiveRepo, onAuthLost, resolvedRepo]
  );

  useEffect(() => {
    void loadStatus();
  }, [effectiveRepo, project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const handleStartBuild = useCallback(async () => {
    const active = projectRef.current;
    if (!active) {
      const msg = 'Create or select an APK project first before pushing files.';
      setBuildError(msg);
      onNotify(msg);
      return false;
    }
    setStartingBuild(true);
    setBuildError(null);
    setStatusError(null);
    try {
      const files = generateProjectFiles(active).map((f) => ({
        path: f.path,
        content: f.content,
      }));
      setUploadCount(files.length);

      const slug = getProjectSlug(active.name);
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
          appName: active.name,
          projectSlug: slug,
          targetSdk: active.targetSdk,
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
        return true;
      }

      const msg = res.fallbackToLocal ? res.reason : res.error;
      if (!res.fallbackToLocal && /connect your github/i.test(msg || '')) {
        setConfigured(false);
        onAuthLost?.();
      }
      setBuildError(msg || 'Could not start GitHub Actions build.');
      onNotify(msg || 'Build trigger failed.');
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected error starting APK build.';
      setBuildError(msg);
      onNotify(msg);
      return false;
    } finally {
      if (mountedRef.current) setStartingBuild(false);
    }
  }, [effectiveRepo, loadStatus, onAuthLost, onBuildStarted, onNotify, onRepoResolved]);

  const fetchRunLog = useCallback(
    async (runOverride?: CloudRun | null): Promise<{ title: string; content: string; runId: number } | null> => {
      const target = runOverride ?? latest;
      if (!target) {
        onNotify('No GitHub Actions build run found yet.');
        return null;
      }
      setLoadingLogs(true);
      try {
        const res = await getApiJson<{ ok: boolean; log?: string; logText?: string; error?: string }>(
          `/api/cloud-build/run/${target.id}/logs${repoQs}`
        );
        const content = res.ok ? res.data.log || res.data.logText || '' : '';
        if (res.ok && content) {
          const entry = { runId: target.id, title: `build-run-${target.id}.log`, content };
          if (mountedRef.current) setLatestLog(entry);
          return entry;
        }
        const errText = res.ok
          ? 'No log text returned for this run yet.'
          : res.fallbackToLocal
            ? res.reason
            : res.error;
        if (mountedRef.current && errText) setBuildError(errText);
        onNotify(errText || 'Could not fetch build log.');
        return null;
      } finally {
        if (mountedRef.current) setLoadingLogs(false);
      }
    },
    [latest, onNotify, repoQs]
  );

  const fetchErrorDigestForFix = useCallback(async (): Promise<string> => {
    if (!latest) return '';
    const entry = await fetchRunLog(latest);
    if (entry?.content) {
      return extractErrorDigest(entry.content, 10000);
    }
    return `GitHub Actions run #${latest.id} (${latest.conclusion || latest.status}) failed on commit ${latest.commitSha.slice(0, 7)}.`;
  }, [fetchRunLog, latest]);

  const pushAutoFixStep = (step: AutoFixStep) => {
    if (!mountedRef.current) return;
    setAutoFixSteps((prev) => [...prev.slice(-18), step]);
  };

  const appendRepairAttemptHistory = (
    projId: string,
    entry: {
      filePath: string;
      errorCategory: string;
      patchHash: string;
      status: 'proposed' | 'applied' | 'duplicate-blocked' | 'limit-reached';
      summary: string;
    }
  ) => {
    try {
      const key = `naf_repair_attempts_${projId}`;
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

  const handleStopAutoFix = useCallback(() => {
    autoFixCancelRef.current = true;
    pushAutoFixStep({
      attempt: 0,
      stage: 'Stopping',
      detail: 'Auto-fix loop cancelled by user. Waiting for current step to finish.',
      tone: 'warn',
    });
  }, []);

  const handleAutoFixAndRebuild = useCallback(async () => {
    const startProject = projectRef.current;
    if (!startProject) {
      onNotify('Create or select an APK project first.');
      return;
    }
    if (isAutoFixing) return;
    if (!onUpdateProject) {
      onNotify('Project update handler is unavailable.');
      return;
    }

    // Refresh latest run if not already loaded
    let targetRun: CloudRun | null = latest;
    if (!targetRun) {
      const fetched = await loadStatus(true);
      targetRun = fetched?.[0] || null;
    }
    if (!targetRun) {
      setAutoFixBanner({
        tone: 'info',
        text: 'No build run found yet. Tap Push File first to create a GitHub Actions build.',
      });
      onNotify('No build run found yet. Tap Push File first.');
      return;
    }
    if (targetRun.conclusion !== 'failure') {
      setAutoFixBanner({
        tone: 'info',
        text:
          targetRun.conclusion === 'success'
            ? 'Latest build already passed. No failed run to auto-fix.'
            : `Latest build is currently ${targetRun.status}. Wait for it to finish before running auto-fix.`,
      });
      onNotify('Latest build is not in failed state.');
      return;
    }

    autoFixCancelRef.current = false;
    setIsAutoFixing(true);
    setAutoFixSteps([]);
    setAutoFixBanner(null);
    setBuildError(null);

    const maxAttempts = 3;
    const slug = getProjectSlug(startProject.name);
    const projectPath = `generated-apps/${slug}`;
    const seenPatchHashes = new Set<string>();
    let currentProject: AndroidProject = startProject;
    let currentRunId = targetRun.id;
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

        if (mountedRef.current) {
          setLatestLog({ runId: currentRunId, title: `build-run-${currentRunId}.log`, content: rawLog });
        }

        const buildLog = extractErrorDigest(rawLog, 14000);
        const allFiles = generateProjectFiles(currentProject);
        const projectPrefix = `${projectPath}/`;
        const eligibleFiles: Record<string, string> = {};
        const localEligibleFiles: Record<string, string> = {};
        for (const f of allFiles) {
          if (f.path.startsWith('.github/')) continue;
          if (!/\.(kt|java|kts|gradle|xml|properties)$/.test(f.path)) continue;
          if (f.content.length > 180000) continue;
          const cleanLocal = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
          const remotePath = cleanLocal.startsWith(projectPrefix)
            ? cleanLocal
            : `${projectPrefix}${cleanLocal}`;
          // Send generated-apps/<slug>/... keys so both deployed Render backends and updated local server.ts accept them.
          eligibleFiles[remotePath] = f.content;
          localEligibleFiles[cleanLocal] = f.content;
          if (Object.keys(eligibleFiles).length >= 80) break;
        }

        if (Object.keys(eligibleFiles).length === 0) {
          pushAutoFixStep({
            attempt,
            stage: 'AI Repair',
            detail: 'No eligible Android source files (.kt, .java, .xml, .gradle, .kts, .properties) found.',
            tone: 'error',
          });
          setAutoFixBanner({
            tone: 'error',
            text: 'Auto-fix stopped: no eligible Android source files found in this project.',
          });
          return;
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
          failureDiagnosis?: {
            category?: string;
            confidence?: 'high' | 'medium' | 'low';
            evidence?: string[];
            recommendedChecks?: string[];
            relatedFailures?: Array<{ category: string; evidence?: string[] }>;
            requiresSourceInspection?: boolean;
          };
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
        const structured = repairRes.data.failureDiagnosis;
        const categoryLabel = structured?.category
          ? `${structured.category} (${structured.confidence || 'unrated'} confidence)`
          : 'unclassified failure';
        const evidenceSummary = Array.isArray(structured?.evidence) ? structured.evidence.slice(0, 2).join(' | ') : '';
        const diagnosis = [
          repairRes.data.diagnosis || 'Analyzed build error.',
          `CI classification: ${categoryLabel}.`,
          evidenceSummary ? `Evidence: ${evidenceSummary}` : '',
        ].filter(Boolean).join(' ');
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

        const toLocalPath = (rawPath: string): string => {
          const clean = (rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
          return clean.startsWith(projectPrefix) ? clean.slice(projectPrefix.length) : clean;
        };

        const comboHash = fingerprintContent(
          patches
            .map((p) => `${toLocalPath(p.path)}:${fingerprintContent(p.content)}`)
            .sort()
            .join('|')
        );
        if (seenPatchHashes.has(comboHash)) {
          appendRepairAttemptHistory(startProject.id, {
            filePath: toLocalPath(patches[0].path),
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

        const nextOverrides = { ...(currentProject.fileOverrides || {}) };
        const newSnapshots = [...(currentProject.snapshots || [])];
        const validApplied: Array<{ path: string; reason: string; hash: string }> = [];

        for (const patch of patches) {
          const localPath = toLocalPath(patch.path);
          if (!localPath || localPath.split('/').some((seg) => seg === '..' || seg === '.')) continue;
          const prev = localEligibleFiles[localPath] ?? nextOverrides[localPath] ?? '';
          if (!patch.content || patch.content === prev) continue;
          const pHash = fingerprintContent(patch.content);
          nextOverrides[localPath] = patch.content;
          newSnapshots.unshift({
            id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp: new Date().toISOString(),
            filePath: localPath,
            reason: `Auto-Fix #${attempt}: ${patch.reason} (#${pHash})`,
            previousContent: prev,
            newContent: patch.content,
          });
          validApplied.push({ path: localPath, reason: patch.reason, hash: pHash });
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
        projectRef.current = currentProject;
        onUpdateProject(currentProject);

        for (const ap of validApplied) {
          appendRepairAttemptHistory(startProject.id, {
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

        const deadline = Date.now() + 360000;
        let matchedRun: CloudRun | null = null;
        while (Date.now() < deadline) {
          await new Promise((r) => window.setTimeout(r, 10000));
          if (autoFixCancelRef.current || !mountedRef.current) {
            setAutoFixBanner({
              tone: 'info',
              text: `Build ${commitPrefix} is running on GitHub Actions. Auto-fix stopped watching.`,
            });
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
          const apkArtifact = matchedRun.artifacts?.find(
            (artifact) => /apk/i.test(artifact.name) && artifact.sizeInBytes > 0
          );
          const diagnosticsArtifact = matchedRun.artifacts?.find(
            (artifact) => /diagnostics/i.test(artifact.name) && artifact.sizeInBytes > 0
          );
          if (!apkArtifact || !diagnosticsArtifact) {
            const missing = [
              !apkArtifact ? 'non-empty APK artifact' : '',
              !diagnosticsArtifact ? 'verification diagnostics artifact' : '',
            ].filter(Boolean).join(' and ');
            pushAutoFixStep({
              attempt,
              stage: 'Verification',
              detail: `Workflow reported success, but the ${missing} is missing. Build is not accepted as verified.`,
              tone: 'error',
            });
            setAutoFixBanner({
              tone: 'error',
              text: `Auto-fix blocked: GitHub Actions reported success but did not publish the ${missing}. Check the workflow artifacts before trusting this APK.`,
            });
            return;
          }
          pushAutoFixStep({
            attempt,
            stage: 'Verified',
            detail: `Run #${matchedRun.id} passed and published APK artifact (${apkArtifact.sizeInBytes} bytes) plus verification diagnostics.`,
            tone: 'ok',
          });
          setAutoFixBanner({
            tone: 'ok',
            text: `Auto-fix verified! APK build, metadata/signature checks and artifact upload passed on attempt ${attempt}/${maxAttempts} (${commitPrefix}).`,
          });
          onNotify(`Auto-fix succeeded! Verified APK artifact is ready from run #${matchedRun.id}.`);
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
        text: `Auto-fix reached ${maxAttempts} attempts and the latest build still failed. Inspect logs or review patches.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected auto-fix error.';
      pushAutoFixStep({ attempt: 0, stage: 'Error', detail: msg, tone: 'error' });
      setAutoFixBanner({ tone: 'error', text: `Auto-fix error: ${msg}` });
    } finally {
      if (mountedRef.current) setIsAutoFixing(false);
    }
  }, [effectiveRepo, isAutoFixing, latest, loadStatus, onAuthLost, onBuildStarted, onNotify, onRepoResolved, onUpdateProject, resolvedRepo]);

  let statusText = 'Checking status…';
  let statusTone: string = UI_TOKENS.textMuted;
  let outcome: BuildOutcomeBadge = 'ready';

  if (startingBuild) {
    statusText = `Uploading ${uploadCount || 'project'} files & starting workflow (${elapsedSec}s)…`;
    statusTone = UI_TOKENS.stateWarning;
    outcome = 'uploading';
  } else if (dispatched) {
    statusText = `Workflow started · waiting for runner (${dispatched.commitSha.slice(0, 7)})`;
    statusTone = UI_TOKENS.stateWarning;
    outcome = 'building';
  } else if (latest) {
    if (latest.status === 'queued') {
      statusText = 'Build queued on GitHub Actions';
      statusTone = UI_TOKENS.stateWarning;
      outcome = 'building';
    } else if (latest.status === 'in_progress') {
      statusText = 'Building APK on GitHub Actions…';
      statusTone = UI_TOKENS.stateWarning;
      outcome = 'building';
    } else if (latest.conclusion === 'success') {
      statusText = 'APK build successful';
      statusTone = UI_TOKENS.stateSuccess;
      outcome = 'success';
    } else if (latest.conclusion === 'cancelled') {
      statusText = 'Build cancelled';
      statusTone = UI_TOKENS.textMuted;
      outcome = 'cancelled';
    } else {
      statusText = 'Build failed';
      statusTone = UI_TOKENS.stateError;
      outcome = 'failed';
    }
  } else if (statusError) {
    statusText = 'Could not check GitHub Actions';
    statusTone = UI_TOKENS.stateError;
    outcome = 'error';
  } else if (configured === true) {
    statusText = 'Ready — no builds yet';
    statusTone = UI_TOKENS.textMuted;
    outcome = 'ready';
  } else if (configured === false) {
    statusText = 'GitHub not connected';
    statusTone = UI_TOKENS.stateWarning;
    outcome = 'disconnected';
  }

  return {
    runs,
    latest,
    configured,
    resolvedRepo,
    repoForCalls,
    repoQs,
    loading,
    loadingLogs,
    statusError,
    startingBuild,
    uploadCount,
    buildError,
    setBuildError,
    dispatched,
    elapsedSec,
    isAutoFixing,
    autoFixSteps,
    autoFixBanner,
    repairAttempts,
    lastRepair,
    apkArtifact,
    latestLog,
    setLatestLog,
    statusText,
    statusTone,
    outcome,
    isRunActive,
    loadStatus,
    handleStartBuild,
    fetchRunLog,
    fetchErrorDigestForFix,
    handleAutoFixAndRebuild,
    handleStopAutoFix,
  };
}
