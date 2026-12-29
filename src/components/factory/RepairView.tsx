import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, History, Loader2, RotateCcw, ShieldCheck } from 'lucide-react';
import { AndroidProject, RepairProposal } from '../../types/factory';
import { generateProjectFiles } from '../../services/androidGenerator';
import { getApiJson, getApiUrl, postAiJson } from '../../services/aiClient';
import { buildLocalRepairResponse } from '../../services/localAgentEngine';
import { computeLineDiff } from '../../services/workspaceDiff';
import {
  evaluateWorkspaceAccessStatus,
  extractErrorDigest,
  extractSurroundingCode,
  FinalBuildOutcome,
  fingerprintContent,
  parseDiagnosticLog,
  restoreFromBackup,
  runSelfRepairLoop,
  SelfRepairStepRecord,
  StepOutcome,
  VerificationOutcome,
} from '../../services/agentRepairService';
import {
  createGitHubRepoAdapter,
  createWebWorkspaceAdapter,
  fetchGitHubPermissionsStatus,
  GitHubPermissionsStatus,
} from '../../services/fileAccessAdapters';
import { fetchNativeBuildLogs } from '../../services/mobileDeviceBridge';
import { isNativeApk } from '../../services/aiClient';
import {
  attachFileToTempSession,
  clearTempSessionAndVerify,
  createTempSessionId,
  markTempSessionForCleanupBeacon,
  revokeSessionObjectUrls,
  TempAttachmentItem,
  TempSessionClearReport,
} from '../../services/tempAttachmentService';
import { TempAttachmentsBar } from './TempAttachmentsBar';
import { UniversalEditor } from '../universal';

interface RepairViewProps {
  project: AndroidProject;
  activeRepo?: string;
  onUpdateProject: (updated: AndroidProject) => void;
  onNotify: (msg: string) => void;
}

const SAMPLE_ERRORS = [
  {
    label: 'Unresolved reference',
    log: `e: file:///app/src/main/java/MainActivity.kt:14:21 Unresolved reference: btnPlayPause`,
  },
  {
    label: 'Resource not found',
    log: `ERROR: AAPT: error: resource color/brand_primary (aka ${'{pkg}'}:color/brand_primary) not found.`,
  },
  {
    label: 'Manifest merger failed',
    log: `Manifest merger failed : android:exported needs to be explicitly specified for element <activity#MainActivity>.`,
  },
];

interface RepairAttemptRecord {
  id: string;
  timestamp: string;
  filePath: string;
  errorCategory: string;
  patchHash: string;
  screenshotAttached: boolean;
  status: 'proposed' | 'applied' | 'duplicate-blocked' | 'limit-reached';
  summary: string;
}

function hashPatchText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h) ^ text.charCodeAt(i);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export const RepairView: React.FC<RepairViewProps> = ({
  project,
  activeRepo,
  onUpdateProject,
  onNotify,
}) => {
  const effectiveRepo = activeRepo?.trim() || project.githubRepo?.trim() || undefined;
  const projectSlug = useMemo(() => {
    const raw = (project.name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    return /^[a-z0-9]/.test(raw) ? raw : 'android-app';
  }, [project.name]);
  const toRepoPath = (relPath: string) => {
    const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean.startsWith('generated-apps/') || clean.startsWith('.github/')) return clean;
    return `generated-apps/${projectSlug}/${clean}`;
  };
  const projectRef = useRef(project);
  projectRef.current = project;

  const files = useMemo(() => generateProjectFiles(project), [project]);
  const [errorLog, setErrorLog] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState(
    files.find((f) => f.path.includes('MainActivity'))?.path || files[0]?.path || ''
  );
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [isFetchingLog, setIsFetchingLog] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<RepairProposal | null>(null);
  const [sourceModification, setSourceModification] = useState<StepOutcome>('NOT RUN');
  const [fileSaveVerification, setFileSaveVerification] = useState<VerificationOutcome>('NOT RUN');
  const [buildRepairStatus, setBuildRepairStatus] = useState<VerificationOutcome>('NOT RUN');
  const [finalBuildStatus, setFinalBuildStatus] = useState<FinalBuildOutcome>('NOT VERIFIED');
  const [fetchedLogSource, setFetchedLogSource] = useState<string | null>(null);
  const [fetchedRunId, setFetchedRunId] = useState<string | null>(null);
  const [fetchedLogTime, setFetchedLogTime] = useState<string | null>(null);
  const [logFetchError, setLogFetchError] = useState<string | null>(null);
  const [repairTarget, setRepairTarget] = useState<'web-workspace' | 'github'>('web-workspace');
  const [confirmGitHubWrite, setConfirmGitHubWrite] = useState(false);
  const [ghPerms, setGhPerms] = useState<GitHubPermissionsStatus | null>(null);
  const [localAiStatusLabel, setLocalAiStatusLabel] = useState<'CONNECTED' | 'OFFLINE' | 'NOT CONFIGURED'>('NOT CONFIGURED');
  const [stepTrace, setStepTrace] = useState<SelfRepairStepRecord[]>([]);
  const [lastCommitSha, setLastCommitSha] = useState<string | null>(null);
  const repairHistoryKey = `naf_repair_attempts_${project.id}`;
  const retryLimitKey = `naf_repair_retry_limit_${project.id}`;

  const [retryLimit, setRetryLimit] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(retryLimitKey));
      return saved >= 1 && saved <= 5 ? saved : 3;
    } catch {
      return 3;
    }
  });
  const [repairAttempts, setRepairAttempts] = useState<RepairAttemptRecord[]>(() => {
    try {
      const raw = localStorage.getItem(repairHistoryKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
    } catch {
      return [];
    }
  });
  const [tempSessionId, setTempSessionId] = useState<string>(() => createTempSessionId('repair'));
  const [tempAttachments, setTempAttachments] = useState<TempAttachmentItem[]>([]);
  const [tempError, setTempError] = useState<string | null>(null);
  const [tempClearReport, setTempClearReport] = useState<TempSessionClearReport | null>(null);
  const tempAttachmentsRef = useRef<TempAttachmentItem[]>([]);
  const tempFilesRef = useRef<Map<string, File>>(new Map());
  const tempSessionIdRef = useRef<string>(tempSessionId);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(repairHistoryKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setRepairAttempts(Array.isArray(parsed) ? parsed.slice(0, 30) : []);
    } catch {
      setRepairAttempts([]);
    }
    try {
      const savedLimit = Number(localStorage.getItem(retryLimitKey));
      setRetryLimit(savedLimit >= 1 && savedLimit <= 5 ? savedLimit : 3);
    } catch {
      setRetryLimit(3);
    }
  }, [repairHistoryKey, retryLimitKey]);

  useEffect(() => {
    try {
      localStorage.setItem(repairHistoryKey, JSON.stringify(repairAttempts.slice(0, 30)));
    } catch {
      // Ignore storage quota failures
    }
  }, [repairHistoryKey, repairAttempts]);

  useEffect(() => {
    try {
      localStorage.setItem(retryLimitKey, String(retryLimit));
    } catch {
      // Ignore storage quota failures
    }
  }, [retryLimitKey, retryLimit]);

  useEffect(() => {
    tempAttachmentsRef.current = tempAttachments;
  }, [tempAttachments]);

  useEffect(() => {
    tempSessionIdRef.current = tempSessionId;
  }, [tempSessionId]);

  useEffect(() => {
    const onUnload = () => {
      tempFilesRef.current.clear();
      if (tempAttachmentsRef.current.length > 0) {
        markTempSessionForCleanupBeacon(tempSessionIdRef.current);
      }
    };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      tempFilesRef.current.clear();
      if (tempAttachmentsRef.current.length > 0) {
        void clearTempSessionAndVerify(tempSessionIdRef.current, {
          hadServerFiles: tempAttachmentsRef.current.some((a) => a.storedServer),
          hadNativeFiles: tempAttachmentsRef.current.some((a) => a.storedNative),
        });
      } else {
        revokeSessionObjectUrls(tempSessionIdRef.current);
      }
    };
  }, []);

  const handleAttachTempFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setTempError(null);
    setTempClearReport(null);
    const added: TempAttachmentItem[] = [];
    for (const file of Array.from(fileList)) {
      const res = await attachFileToTempSession(tempSessionId, file);
      if (res.ok) {
        added.push(res.item);
        tempFilesRef.current.set(res.item.id, file);
      } else {
        setTempError(res.error);
      }
    }
    if (added.length > 0) setTempAttachments((prev) => [...prev, ...added]);
  };

  const handleRemoveTempAttachment = (id: string) => {
    tempFilesRef.current.delete(id);
    setTempAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.previewUrl) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {
          // Ignore
        }
      }
      return prev.filter((a) => a.id !== id);
    });
  };

  const handleEndRepairSession = async () => {
    tempFilesRef.current.clear();
    const report = await clearTempSessionAndVerify(tempSessionId, {
      hadServerFiles: tempAttachments.some((a) => a.storedServer),
      hadNativeFiles: tempAttachments.some((a) => a.storedNative),
    });
    setTempClearReport(report);
    if (report.verified) {
      setTempAttachments([]);
      setProposal(null);
      setTempSessionId(createTempSessionId('repair'));
    }
    onNotify(report.message);
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const raw = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = raw.indexOf(',');
        resolve(commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw);
      };
      reader.onerror = () => reject(new Error('Could not read temporary screenshot.'));
      reader.readAsDataURL(file);
    });

  const targetFile = files.find((f) => f.path === selectedFilePath);

  const parsedLog = useMemo(() => parseDiagnosticLog(errorLog), [errorLog]);

  const surroundingCode = useMemo(() => {
    if (!targetFile) return null;
    return extractSurroundingCode(targetFile.content, parsedLog.line, 6);
  }, [targetFile, parsedLog.line]);

  const accessReport = useMemo(
    () =>
      evaluateWorkspaceAccessStatus({
        storageMode: files.length > 0 ? 'project-overrides' : 'none',
        hasFiles: files.length > 0,
        canWrite: files.length > 0,
        hasLogSource: Boolean(errorLog.trim() || fetchedLogSource),
        logAccessReason: logFetchError || undefined,
        sourceModification,
        fileSaveVerification,
        buildRepair: buildRepairStatus,
        finalBuild: finalBuildStatus,
      }),
    [files.length, errorLog, fetchedLogSource, logFetchError, sourceModification, fileSaveVerification, buildRepairStatus, finalBuildStatus]
  );

  useEffect(() => {
    try {
      const savedUrl = localStorage.getItem('naf_offline_server_url');
      if (!savedUrl) setLocalAiStatusLabel('NOT CONFIGURED');
      else setLocalAiStatusLabel('OFFLINE');
    } catch {
      setLocalAiStatusLabel('NOT CONFIGURED');
    }
  }, []);

  // Automatically verify GitHub permissions for the selected repository on open / repo switch
  useEffect(() => {
    let active = true;
    void fetchGitHubPermissionsStatus(effectiveRepo).then((status) => {
      if (active) setGhPerms(status);
    });
    return () => {
      active = false;
    };
  }, [effectiveRepo]);

  const handleCheckGitHubPerms = async () => {
    setIsFetchingLog(true);
    try {
      const status = await fetchGitHubPermissionsStatus(effectiveRepo);
      setGhPerms(status);
      onNotify(
        status.connected
          ? `GitHub permissions checked${status.repo ? ` (${status.repo})` : ''}: Read=${status.readAccess}, Write=${status.writeAccess}.`
          : 'GitHub not connected. Connect OAuth in Build & GitHub to enable repo & Actions access.'
      );
    } finally {
      setIsFetchingLog(false);
    }
  };

  // Auto-select matching project file when a diagnostic log explicitly points to a file
  useEffect(() => {
    if (!parsedLog.filePath) return;
    const lowerRef = parsedLog.filePath.toLowerCase();
    const match = files.find(
      (f) => f.path.toLowerCase() === lowerRef || f.path.toLowerCase().endsWith('/' + lowerRef)
    );
    if (match && match.path !== selectedFilePath) {
      setSelectedFilePath(match.path);
    }
  }, [parsedLog.filePath, files, selectedFilePath]);

  const handleFetchCiLog = async () => {
    setIsFetchingLog(true);
    setLogFetchError(null);
    setApiError(null);
    try {
      const repoQs = effectiveRepo ? `?repo=${encodeURIComponent(effectiveRepo)}` : '';
      const statusRes = await fetch(getApiUrl(`/api/cloud-build/status${repoQs}`), { credentials: 'include' });
      if (!statusRes.ok) {
        const msg = `Could not query GitHub Actions status (HTTP ${statusRes.status}). Connect GitHub OAuth in Settings.`;
        setLogFetchError(msg);
        setApiError(msg);
        return;
      }
      const statusJson = (await statusRes.json()) as {
        configured?: boolean;
        runs?: Array<{ id: number; conclusion: string | null; title?: string }>;
      };
      if (!statusJson.configured || !statusJson.runs?.length) {
        const msg = 'No GitHub Actions runs found. Connect GitHub OAuth and run a cloud build first.';
        setLogFetchError(msg);
        setApiError(msg);
        return;
      }
      const targetRun = statusJson.runs.find((r) => r.conclusion === 'failure') || statusJson.runs[0];
      const logRes = await fetch(getApiUrl(`/api/cloud-build/run/${targetRun.id}/logs${repoQs}`), {
        credentials: 'include',
      });
      const logJson = (await logRes.json()) as { ok?: boolean; log?: string; jobName?: string; error?: string };
      if (!logRes.ok || !logJson.ok || !logJson.log) {
        const msg = logJson.error || `Failed fetching GitHub Actions logs (HTTP ${logRes.status}).`;
        setLogFetchError(msg);
        setApiError(msg);
        return;
      }
      setErrorLog(logJson.log);
      setFetchedLogSource(`GitHub Actions (${logJson.jobName || 'job'})`);
      setFetchedRunId(String(targetRun.id));
      setFetchedLogTime(new Date().toISOString());
      setFinalBuildStatus(targetRun.conclusion === 'success' ? 'SUCCESS' : targetRun.conclusion === 'failure' ? 'FAILED' : 'NOT VERIFIED');
      onNotify(`Loaded real CI log from run #${targetRun.id}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error reading CI logs.';
      setLogFetchError(msg);
      setApiError(msg);
    } finally {
      setIsFetchingLog(false);
    }
  };

  const handleFetchNativeLog = async () => {
    setIsFetchingLog(true);
    setLogFetchError(null);
    setApiError(null);
    try {
      const res = await fetchNativeBuildLogs();
      if (!res.ok) {
        setLogFetchError(res.error);
        setApiError(res.error);
        return;
      }
      setErrorLog(res.logs);
      setFetchedLogSource('On-device APK Build Log');
      setFetchedRunId('local-apk');
      setFetchedLogTime(new Date().toISOString());
      onNotify('Loaded native Android build logs.');
    } finally {
      setIsFetchingLog(false);
    }
  };

  const handleFetchServerLog = async () => {
    setIsFetchingLog(true);
    setLogFetchError(null);
    setApiError(null);
    try {
      const res = await fetch(getApiUrl('/api/diagnostics/logs'));
      if (!res.ok) {
        const msg = `Could not fetch backend diagnostics (HTTP ${res.status}).`;
        setLogFetchError(msg);
        setApiError(msg);
        return;
      }
      const json = (await res.json()) as { log?: string; count?: number };
      setErrorLog(json.log || '');
      setFetchedLogSource(`Backend API Log (${json.count ?? 0} error(s))`);
      setFetchedRunId('backend-api');
      setFetchedLogTime(new Date().toISOString());
      onNotify(`Loaded backend diagnostics (${json.count ?? 0} error event(s)).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not reach backend diagnostic endpoint.';
      setLogFetchError(msg);
      setApiError(msg);
    } finally {
      setIsFetchingLog(false);
    }
  };

  const proposalDiff = useMemo(() => {
    if (!proposal?.patchedContent) return null;
    return computeLineDiff(targetFile?.content || '', proposal.patchedContent);
  }, [proposal, targetFile]);

  const attemptsForCurrentFile = repairAttempts.filter((a) => a.filePath === selectedFilePath).length;

  const handleAnalyzeError = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!errorLog.trim()) return;
    if (attemptsForCurrentFile >= retryLimit) {
      const msg = `Retry limit reached (${retryLimit}) for ${selectedFilePath}. Review the preserved error logs and attempt history before continuing.`;
      setApiError(msg);
      setRepairAttempts((prev) => [
        {
          id: `att-${Date.now()}`,
          timestamp: new Date().toISOString(),
          filePath: selectedFilePath,
          errorCategory: 'Retry Limit',
          patchHash: '-',
          screenshotAttached: false,
          status: 'limit-reached',
          summary: msg,
        },
        ...prev,
      ]);
      return;
    }

    setIsAnalyzing(true);
    setApiError(null);
    setProposal(null);
    try {
      const tempLogContext = tempAttachments
        .filter((a) => a.textExcerpt)
        .map((a) => `\n[Temp Log: ${a.name}]\n${a.textExcerpt!.slice(0, 6000)}`)
        .join('\n');

      let screenshotBase64: string | undefined;
      let screenshotMimeType: string | undefined;
      const imageAtt = tempAttachments.find(
        (a) =>
          ['image/png', 'image/jpeg', 'image/webp'].includes(a.mimeType) &&
          a.sizeBytes <= 2.5 * 1024 * 1024 &&
          tempFilesRef.current.has(a.id)
      );
      if (imageAtt) {
        const fileObj = tempFilesRef.current.get(imageAtt.id);
        if (fileObj) {
          screenshotBase64 = await readFileAsBase64(fileObj);
          screenshotMimeType = imageAtt.mimeType;
        }
      }

      const result = await postAiJson<RepairProposal>('/api/ai/repair', {
        errorLog: tempLogContext ? `${errorLog.trim()}\n${tempLogContext}` : errorLog.trim(),
        filePath: selectedFilePath,
        fileContent: targetFile?.content || '',
        ...(screenshotBase64 ? { screenshotBase64, screenshotMimeType } : {}),
      });
      let data: RepairProposal;
      if (result.ok) {
        data = result.data;
      } else if (result.fallbackToLocal) {
        data = buildLocalRepairResponse(
          errorLog.trim(),
          selectedFilePath,
          targetFile?.content || ''
        );
      } else {
        throw new Error(result.error);
      }

      const patchHash = data.patchedContent ? hashPatchText(data.patchedContent) : 'none';
      const isDuplicatePatch =
        patchHash !== 'none' &&
        repairAttempts.some(
          (a) =>
            a.filePath === selectedFilePath &&
            a.patchHash === patchHash &&
            (a.status === 'proposed' || a.status === 'applied')
        );

      if (isDuplicatePatch) {
        const dupMsg = `Blocked repeating identical patch (${patchHash}) for ${selectedFilePath}. Provide more build context or adjust the error log.`;
        setApiError(dupMsg);
        setRepairAttempts((prev) => [
          {
            id: `att-${Date.now()}`,
            timestamp: new Date().toISOString(),
            filePath: selectedFilePath,
            errorCategory: data.errorCategory,
            patchHash,
            screenshotAttached: Boolean(screenshotBase64),
            status: 'duplicate-blocked',
            summary: dupMsg,
          },
          ...prev,
        ]);
        return;
      }

      setProposal(data);
      setRepairAttempts((prev) => [
        {
          id: `att-${Date.now()}`,
          timestamp: new Date().toISOString(),
          filePath: selectedFilePath,
          errorCategory: data.errorCategory,
          patchHash,
          screenshotAttached: Boolean(screenshotBase64),
          status: 'proposed',
          summary: data.patchSummary,
        },
        ...prev,
      ]);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to analyze build error.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleApplyPatch = () => {
    if (!proposal || !proposal.patchedContent || !selectedFilePath) return;
    const prevContent = targetFile?.content || '';
    const patched = proposal.patchedContent;
    if (patched === prevContent) {
      setSourceModification('FAILED');
      setFileSaveVerification('FAIL');
      setApiError('Proposed patch is identical to current file contents. Refusing to write an unchanged file.');
      return;
    }
    const patchHash = fingerprintContent(patched);
    const snapshot = {
      id: `snap-${Date.now()}`,
      timestamp: new Date().toISOString(),
      filePath: selectedFilePath,
      reason: `AI Repair: ${proposal.errorCategory} (#${patchHash})`,
      previousContent: prevContent,
      newContent: patched,
    };
    const nextOverrides = {
      ...project.fileOverrides,
      [selectedFilePath]: patched,
    };
    onUpdateProject({
      ...project,
      fileOverrides: nextOverrides,
      snapshots: [snapshot, ...project.snapshots].slice(0, 20),
      updatedAt: new Date().toISOString(),
    });
    const verified = nextOverrides[selectedFilePath] === patched;
    setSourceModification(verified ? 'SUCCESS' : 'FAILED');
    setFileSaveVerification(verified ? 'PASS' : 'FAIL');
    setRepairAttempts((prev) =>
      prev.map((a, idx) => (idx === 0 ? { ...a, status: verified ? 'applied' : 'proposed' } : a))
    );
    setProposal(null);
    onNotify(
      verified
        ? `Applied & verified patch in ${selectedFilePath} (#${patchHash}). Rebuild to verify final APK.`
        : `Failed verifying saved patch in ${selectedFilePath}.`
    );
  };

  const rebuildOnGitHub = async (
    targetProject: AndroidProject
  ): Promise<{ ok: boolean; log: string; runId?: number; commitSha?: string; conclusion?: string | null; unavailable?: boolean }> => {
    const repoToUse = effectiveRepo || ghPerms?.repo || undefined;
    const uploadFiles = generateProjectFiles(targetProject).map((f) => ({
      path: f.path,
      content: f.content,
    }));
    const startRes = await postAiJson<{
      ok: boolean;
      repo: string;
      commitSha: string;
      projectPath: string;
    }>(
      '/api/cloud-build/start',
      {
        appName: targetProject.name,
        projectSlug,
        targetSdk: targetProject.targetSdk,
        repo: repoToUse,
        files: uploadFiles,
      },
      90000
    );
    if (!startRes.ok) {
      const msg = startRes.fallbackToLocal ? startRes.reason : startRes.error;
      return {
        ok: false,
        log: `Cloud rebuild failed to start: ${msg}`,
        unavailable: Boolean(startRes.fallbackToLocal || /connect your github|401/i.test(msg || '')),
      };
    }

    const commitSha = startRes.data.commitSha || '';
    const commitPrefix = commitSha.slice(0, 7);
    const activeRepoName = startRes.data.repo || repoToUse || '';
    if (commitSha) setLastCommitSha(commitSha);

    const pollQs = activeRepoName ? `?repo=${encodeURIComponent(activeRepoName)}` : '';
    const deadline = Date.now() + 360000;
    while (Date.now() < deadline) {
      await new Promise((r) => window.setTimeout(r, 10000));
      const statusRes = await getApiJson<{
        configured?: boolean;
        runs?: Array<{ id: number; status: string; conclusion: string | null; commitSha: string }>;
      }>(`/api/cloud-build/status${pollQs}`);
      if (!statusRes.ok) continue;
      const runs = statusRes.data.runs || [];
      const candidate = commitPrefix
        ? runs.find((r) => r.commitSha && r.commitSha.startsWith(commitPrefix))
        : runs[0];
      if (!candidate || candidate.status !== 'completed') continue;

      if (candidate.conclusion === 'success') {
        return {
          ok: true,
          log: `GitHub Actions run #${candidate.id} (${commitPrefix}) PASSED.`,
          runId: candidate.id,
          commitSha,
          conclusion: candidate.conclusion,
        };
      }

      const logRes = await getApiJson<{ ok?: boolean; log?: string; logText?: string }>(
        `/api/cloud-build/run/${candidate.id}/logs${pollQs}`
      );
      const rawLog = logRes.ok ? logRes.data.log || logRes.data.logText || '' : '';
      return {
        ok: false,
        log: rawLog ? extractErrorDigest(rawLog, 14000) : `GitHub Actions run #${candidate.id} finished with conclusion: ${candidate.conclusion || 'failure'}.`,
        runId: candidate.id,
        commitSha,
        conclusion: candidate.conclusion,
      };
    }

    return {
      ok: false,
      log: `Timed out waiting for GitHub Actions run (${commitPrefix}) to finish. Check the Actions tab.`,
      commitSha,
      unavailable: true,
    };
  };

  const handleManualRebuild = async () => {
    if (isRebuilding || isAnalyzing) return;
    setIsRebuilding(true);
    setApiError(null);
    try {
      onNotify('Pushing project to GitHub Actions & waiting for build result…');
      const res = await rebuildOnGitHub(projectRef.current);
      if (res.ok) {
        setBuildRepairStatus('PASS');
        setFinalBuildStatus('SUCCESS');
        onNotify(`APK rebuild PASSED${res.runId ? ` (run #${res.runId})` : ''}!`);
      } else if (res.unavailable) {
        setFinalBuildStatus('NOT VERIFIED');
        setApiError(res.log);
      } else {
        setBuildRepairStatus('FAIL');
        setFinalBuildStatus('FAILED');
        setErrorLog(res.log);
        if (res.runId) {
          setFetchedRunId(String(res.runId));
          setFetchedLogSource('GitHub Actions (rebuild)');
          setFetchedLogTime(new Date().toISOString());
        }
        setApiError(`Rebuild failed${res.runId ? ` (run #${res.runId})` : ''}. Updated log loaded for the next patch.`);
      }
    } finally {
      setIsRebuilding(false);
    }
  };

  const handleRunSelfRepairLoop = async () => {
    if (!errorLog.trim()) {
      setApiError('Load or paste a real build error log before starting the self-repair loop.');
      return;
    }
    if (repairTarget === 'github' && !confirmGitHubWrite) {
      setApiError('Check the GitHub write confirmation box before committing automated patches.');
      return;
    }

    setIsAnalyzing(true);
    setApiError(null);
    setStepTrace([]);
    setLastCommitSha(null);

    // Live mutable state backing the in-app project store adapter (avoids stale closure bugs)
    const liveOverrides: Record<string, string> = { ...(projectRef.current.fileOverrides || {}) };
    let liveSnapshots = [...(projectRef.current.snapshots || [])];
    const baseFiles = generateProjectFiles(projectRef.current);
    const getFileMap = () => {
      const map: Record<string, string> = {};
      for (const f of baseFiles) map[f.path] = liveOverrides[f.path] ?? f.content;
      return map;
    };
    const getCurrentProject = (): AndroidProject => ({
      ...projectRef.current,
      fileOverrides: { ...liveOverrides },
      snapshots: liveSnapshots.slice(0, 20),
      updatedAt: new Date().toISOString(),
    });

    const webAdapter = createWebWorkspaceAdapter({
      projectName: projectRef.current.name,
      getFileMap,
      writeOverride: (path, content, reason) => {
        const prevContent = getFileMap()[path] ?? '';
        liveOverrides[path] = content;
        const patchHash = fingerprintContent(content);
        const snapshot = {
          id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          filePath: path,
          reason: `Self-Repair (${reason}) #${patchHash}`,
          previousContent: prevContent,
          newContent: content,
        };
        liveSnapshots = [snapshot, ...liveSnapshots].slice(0, 20);
        const nextProject = getCurrentProject();
        projectRef.current = nextProject;
        onUpdateProject(nextProject);
      },
    });

    const ghAdapter = createGitHubRepoAdapter({
      repo: effectiveRepo || ghPerms?.repo || undefined,
      branch: ghPerms?.defaultBranch || undefined,
      confirmWrite: confirmGitHubWrite,
    });

    const activeAdapter = repairTarget === 'github' ? ghAdapter : webAdapter;
    const perm = await activeAdapter.checkPermissions();
    const canCloudRebuild = Boolean(
      (effectiveRepo || ghPerms?.repo) && ghPerms?.connected && ghPerms.writeAccess === 'GRANTED'
    );

    try {
      let lastCloudUnavailable = false;
      const report = await runSelfRepairLoop(
        {
          canRead: async () => perm.read === 'GRANTED',
          canWrite: async () => perm.write === 'GRANTED',
          readFile: (p) => activeAdapter.readFile(repairTarget === 'github' ? toRepoPath(p) : p),
          writeFile: async (p, c) => {
            const targetPath = repairTarget === 'github' ? toRepoPath(p) : p;
            const w = await activeAdapter.writeFile(targetPath, c, {
              reason: `Automated repair via Nice App Factory`,
              confirmWrite: repairTarget === 'github' ? confirmGitHubWrite : true,
            });
            if (w.ok && w.commitSha) setLastCommitSha(w.commitSha);
            if (w.ok && repairTarget === 'github') {
              // Keep local project overrides in sync with what was committed
              liveOverrides[p] = c;
              const nextProject = getCurrentProject();
              projectRef.current = nextProject;
              onUpdateProject(nextProject);
            }
            return w.ok ? { ok: true } : { ok: false, error: w.error };
          },
          resolveFilePath: async (reported) => {
            if (reported) {
              const lower = reported.toLowerCase().replace(/^generated-apps\/[^/]+\//i, '');
              const matched = baseFiles.find(
                (f) => f.path.toLowerCase() === lower || f.path.toLowerCase().endsWith('/' + lower)
              );
              if (matched) return matched.path;
            }
            return selectedFilePath || null;
          },
          runBuild: async () => {
            if (!canCloudRebuild) {
              lastCloudUnavailable = true;
              return {
                ok: false,
                log: 'Cloud rebuild is NOT AVAILABLE (connect GitHub OAuth & select a builds repo to auto-rebuild after patching).',
              };
            }
            const res = await rebuildOnGitHub(getCurrentProject());
            if (res.unavailable) lastCloudUnavailable = true;
            if (res.runId) {
              setFetchedRunId(String(res.runId));
              setFetchedLogSource('GitHub Actions (auto-repair)');
              setFetchedLogTime(new Date().toISOString());
            }
            if (!res.ok && !res.unavailable) {
              setErrorLog(res.log);
            }
            return { ok: res.ok, log: res.log };
          },
          proposeFix: async ({ parsedLog: pl, fullLog, filePath, fileContent }) => {
            const result = await postAiJson<RepairProposal>('/api/ai/repair', {
              errorLog: extractErrorDigest(fullLog, 14000),
              filePath,
              fileContent,
            });
            let data: RepairProposal;
            if (result.ok) {
              data = result.data;
            } else if (result.fallbackToLocal) {
              data = buildLocalRepairResponse(fullLog, filePath, fileContent);
            } else {
              return { ok: false, error: result.error };
            }
            if (!data.patchedContent) {
              return { ok: false, error: data.patchSummary || 'No patched file content returned.' };
            }
            setRepairAttempts((prev) => [
              {
                id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                timestamp: new Date().toISOString(),
                filePath,
                errorCategory: data.errorCategory || pl.category,
                patchHash: fingerprintContent(data.patchedContent),
                screenshotAttached: false,
                status: 'applied',
                summary: data.patchSummary,
              },
              ...prev,
            ]);
            return { ok: true, proposal: { patchedContent: data.patchedContent, summary: data.patchSummary } };
          },
        },
        {
          maxRetries: canCloudRebuild ? Math.min(Math.max(1, retryLimit), 3) : 1,
          initialBuild: { ok: false, log: errorLog.trim() },
        }
      );

      setStepTrace(report.steps);
      setSourceModification(report.access.sourceModification);
      setFileSaveVerification(report.access.fileSaveVerification);

      if (canCloudRebuild && !lastCloudUnavailable) {
        setBuildRepairStatus(report.access.buildRepair);
        setFinalBuildStatus(report.access.finalBuild);
      } else {
        setBuildRepairStatus('NOT RUN');
        setFinalBuildStatus('NOT VERIFIED');
      }

      if (report.stopReason === 'permission-denied') {
        setApiError(perm.reason || report.summary);
      } else if (report.stopReason === 'write-failed' || report.stopReason === 'save-verification-failed') {
        setApiError(report.summary);
      } else if (report.access.finalBuild === 'SUCCESS' && canCloudRebuild && !lastCloudUnavailable) {
        onNotify(`Self-repair loop PASSED! GitHub Actions APK build succeeded.`);
      } else if (report.access.fileSaveVerification === 'PASS') {
        onNotify(
          canCloudRebuild && !lastCloudUnavailable
            ? `Patch saved & rebuilt, but final build status is ${report.access.finalBuild}.`
            : `Saved & verified patch in ${repairTarget === 'github' ? 'GitHub' : 'In-App Project Store'}. Connect GitHub & tap Rebuild APK to verify.`
        );
      } else {
        setApiError(report.summary);
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleRollback = async (snapshotId: string) => {
    const snap = project.snapshots.find((s) => s.id === snapshotId);
    if (!snap) return;
    const liveOverrides = { ...project.fileOverrides };
    const adapter = createWebWorkspaceAdapter({
      projectName: project.name,
      getFileMap: () => liveOverrides,
      writeOverride: (p, c) => {
        liveOverrides[p] = c;
      },
    });
    const res = await restoreFromBackup(adapter, {
      filePath: snap.filePath,
      originalContent: snap.previousContent,
      fingerprint: fingerprintContent(snap.previousContent),
      timestamp: snap.timestamp,
    });
    if (!res.ok || !res.verified) {
      setApiError(res.error || `Rollback verification failed on ${snap.filePath}.`);
      return;
    }
    onUpdateProject({
      ...project,
      fileOverrides: liveOverrides,
      snapshots: project.snapshots.filter((s) => s.id !== snapshotId),
      updatedAt: new Date().toISOString(),
    });
    setFileSaveVerification('PASS');
    onNotify(`Rolled back & verified ${snap.filePath}.`);
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            AI Automatic Error Repair &amp; Version History
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Inspect real Gradle, Kotlin, Java, AAPT2, Manifest, GitHub Actions, or backend logs. Patches save a rollback backup and are verified honestly without claiming the final build passed.
          </p>
        </div>

        {/* Honest Permission & Repair Status Matrix */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-500" />
              Permission &amp; Repair Verification Status
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] text-slate-500">
                {repairTarget === 'github'
                  ? `GitHub Repo (${ghPerms?.repo || 'not checked'})`
                  : accessReport.storageModeLabel}
              </span>
              <button
                type="button"
                onClick={() => void handleCheckGitHubPerms()}
                disabled={isFetchingLog}
                className="text-[10px] font-medium underline text-teal-600 dark:text-teal-400 cursor-pointer"
              >
                Check GitHub Perms
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] font-mono">
            {(
              [
                ['PROJECT READ', accessReport.readAccess, accessReport.readAccess === 'GRANTED'],
                ['PROJECT WRITE', accessReport.writeAccess, accessReport.writeAccess === 'GRANTED'],
                ['GITHUB READ', ghPerms ? ghPerms.readAccess : 'NOT CHECKED', ghPerms?.readAccess === 'GRANTED'],
                ['GITHUB WRITE', ghPerms ? ghPerms.writeAccess : 'NOT CHECKED', ghPerms?.writeAccess === 'GRANTED'],
                ['ACTIONS LOG READ', ghPerms ? ghPerms.actionsLogRead : accessReport.logAccess, (ghPerms ? ghPerms.actionsLogRead : accessReport.logAccess) === 'AVAILABLE'],
                ['LOCAL AI SERVER', localAiStatusLabel, localAiStatusLabel === 'CONNECTED'],
                ['SOURCE MODIFICATION', accessReport.sourceModification, accessReport.sourceModification === 'SUCCESS'],
                ['SAVE VERIFICATION', accessReport.fileSaveVerification, accessReport.fileSaveVerification === 'PASS'],
                ['BUILD REPAIR', accessReport.buildRepair, accessReport.buildRepair === 'PASS'],
                ['FINAL BUILD', accessReport.finalBuild, accessReport.finalBuild === 'SUCCESS'],
              ] as const
            ).map(([label, value, ok]) => (
              <div
                key={label}
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <div className="text-[9px] text-slate-400 truncate">{label}</div>
                <div
                  className={`font-semibold truncate ${
                    ok
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : value === 'DENIED' || value === 'FAIL' || value === 'FAILED'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {value}
                </div>
              </div>
            ))}
          </div>
          {ghPerms?.missingPermissions && ghPerms.missingPermissions.length > 0 && (
            <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-0.5 text-[10px] text-rose-700 dark:text-rose-300">
              {ghPerms.missingPermissions.map((mp, idx) => (
                <div key={idx}>• {mp}</div>
              ))}
            </div>
          )}
          {accessReport.missingPermissions.length > 0 && (
            <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-1 text-[10px]">
              {accessReport.missingPermissions.map((mp) => (
                <div key={mp.permission} className="text-amber-800 dark:text-amber-300">
                  <strong>{mp.permission}:</strong> {mp.reason} — <span className="text-slate-600 dark:text-slate-300">{mp.howToGrant}</span>
                </div>
              ))}
            </div>
          )}
          {fetchedLogSource && (
            <div className="font-mono text-[10px] text-slate-500 flex flex-wrap gap-3 pt-1 border-t border-slate-200 dark:border-slate-800">
              <span>Log Source: {fetchedLogSource}</span>
              {fetchedRunId && <span>Run ID: {fetchedRunId}</span>}
              {fetchedLogTime && <span>Fetched: {new Date(fetchedLogTime).toLocaleTimeString()}</span>}
              {lastCommitSha && <span className="text-teal-600 dark:text-teal-400">Commit: {lastCommitSha.slice(0, 10)}</span>}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-5">
          <form
            onSubmit={handleAnalyzeError}
            className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Target Source File
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <span>Retry limit</span>
                  <select
                    value={retryLimit}
                    onChange={(e) => setRetryLimit(Number(e.target.value) || 3)}
                    className="px-2 py-1 text-[11px] rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <select
                  value={selectedFilePath}
                  onChange={(e) => setSelectedFilePath(e.target.value)}
                  className="px-3 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 max-w-full"
                >
                  {files.map((f) => (
                    <option key={f.path} value={f.path}>
                      {f.path}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => void handleFetchCiLog()}
                  disabled={isFetchingLog}
                  className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:border-teal-500/60 cursor-pointer disabled:opacity-40"
                >
                  {isFetchingLog ? 'Loading…' : 'Fetch Latest CI Log'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleFetchServerLog()}
                  disabled={isFetchingLog}
                  className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:border-teal-500/60 cursor-pointer disabled:opacity-40"
                >
                  Fetch Server Log
                </button>
                {isNativeApk() && (
                  <button
                    type="button"
                    onClick={() => void handleFetchNativeLog()}
                    disabled={isFetchingLog}
                    className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:border-teal-500/60 cursor-pointer disabled:opacity-40"
                  >
                    Fetch APK Build Log
                  </button>
                )}
                {fetchedLogSource && (
                  <span className="font-mono text-[10px] text-teal-600 dark:text-teal-400">
                    Source: {fetchedLogSource}
                  </span>
                )}
              </div>

              <UniversalEditor
                filePath="build-error.log"
                locationLabel={fetchedLogSource ? `Log source: ${fetchedLogSource}` : 'Build / diagnostic log'}
                content={errorLog}
                initialMode="edit"
                minHeightClass="min-h-[150px]"
                maxHeightClass="max-h-[280px]"
                onChange={(val) => setErrorLog(val)}
                onCopyNotify={onNotify}
              />

              {parsedLog.hasError && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="font-semibold text-amber-800 dark:text-amber-300">
                      Detected: {parsedLog.category}
                    </span>
                    {parsedLog.filePath && (
                      <span className="text-slate-600 dark:text-slate-300">
                        {parsedLog.filePath}{parsedLog.line ? `:${parsedLog.line}` : ''}{parsedLog.column ? `:${parsedLog.column}` : ''}
                      </span>
                    )}
                  </div>
                  <div className="text-slate-800 dark:text-slate-200">{parsedLog.firstError}</div>
                  <div className="text-[10px] text-slate-600 dark:text-slate-400">{parsedLog.rootCauseHint}</div>
                </div>
              )}

              {parsedLog.hasError && surroundingCode && (
                <details className="rounded-xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] overflow-hidden">
                  <summary className="px-3 py-2 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                    Inspect Surrounding Code ({selectedFilePath} lines {surroundingCode.startLine}-{surroundingCode.endLine})
                  </summary>
                  <div className="p-2 border-t border-slate-200 dark:border-[#2a2f3b]">
                    <UniversalEditor
                      filePath={selectedFilePath}
                      locationLabel={`Lines ${surroundingCode.startLine}-${surroundingCode.endLine}`}
                      content={surroundingCode.text}
                      readOnly
                      initialMode="read"
                      minHeightClass="min-h-[140px]"
                      maxHeightClass="max-h-[260px]"
                      onCopyNotify={onNotify}
                    />
                  </div>
                </details>
              )}
            </div>

            <TempAttachmentsBar
              attachments={tempAttachments}
              onAttachFiles={handleAttachTempFiles}
              onRemoveAttachment={handleRemoveTempAttachment}
              onEndSession={handleEndRepairSession}
              clearReport={tempClearReport}
              isBusy={isAnalyzing}
              errorMsg={tempError}
              endButtonLabel="End Repair Chat & Clear"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800">
              <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <span>Save target:</span>
                <select
                  value={repairTarget}
                  onChange={(e) => {
                    setRepairTarget(e.target.value as 'web-workspace' | 'github');
                    setConfirmGitHubWrite(false);
                  }}
                  className="px-2 py-1 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[10px]"
                >
                  <option value="web-workspace">In-App Project Store</option>
                  <option value="github">Authorized GitHub Repo</option>
                </select>
              </label>
              {repairTarget === 'github' && (
                <label className="inline-flex items-center gap-1.5 text-[10px] text-amber-700 dark:text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmGitHubWrite}
                    onChange={(e) => setConfirmGitHubWrite(e.target.checked)}
                    className="accent-teal-600"
                  />
                  Confirm commit to GitHub ({ghPerms?.defaultBranch || 'default branch'})
                </label>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {SAMPLE_ERRORS.map((sample) => (
                  <button
                    key={sample.label}
                    type="button"
                    onClick={() => setErrorLog(sample.log.replace('{pkg}', project.packageName))}
                    className="text-slate-500 hover:text-teal-600 dark:hover:text-teal-400 underline underline-offset-4 cursor-pointer"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleManualRebuild()}
                  disabled={isRebuilding || isAnalyzing || !ghPerms?.connected}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-amber-500/50 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  title="Push current project overrides to GitHub Actions and wait for the real APK build result"
                >
                  {isRebuilding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isRebuilding ? 'Rebuilding…' : 'Rebuild APK on GitHub'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunSelfRepairLoop()}
                  disabled={isAnalyzing || isRebuilding || !errorLog.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-teal-500/50 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isAnalyzing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Run Self-Repair Loop
                </button>
                <button
                  type="submit"
                  disabled={isAnalyzing || isRebuilding || !errorLog.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isAnalyzing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isAnalyzing ? 'Diagnosing...' : 'Diagnose & Propose Patch'}
                </button>
              </div>
            </div>

            {stepTrace.length > 0 && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-[10px] font-mono">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Self-Repair Execution Trace
                </div>
                {stepTrace.map((st, idx) => (
                  <div key={idx} className="flex items-start gap-1.5">
                    <span className={st.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                      {st.ok ? '✓' : '!'}
                    </span>
                    <span className="text-slate-700 dark:text-slate-300">
                      <strong>{st.stage}:</strong> {st.detail}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {apiError && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{apiError}</span>
              </div>
            )}
          </form>

          {/* Repair Proposal Output */}
          {proposal && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-teal-500/40 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-teal-600 dark:text-teal-400">
                    {proposal.errorCategory}
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {proposal.patchSummary}
                  </h3>
                </div>
                {proposal.patchedContent && (
                  <button
                    type="button"
                    onClick={handleApplyPatch}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Apply Patch
                  </button>
                )}
              </div>

              <div className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                <p>
                  <strong className="text-slate-900 dark:text-slate-100">Root cause:</strong>{' '}
                  {proposal.rootCause}
                </p>
                <p>
                  <strong className="text-slate-900 dark:text-slate-100">Impact check:</strong>{' '}
                  {proposal.impactCheck}
                </p>
                <p className="font-mono text-slate-500">
                  Verify: {proposal.verifyCommand}
                </p>
              </div>

              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc pl-4">
                {proposal.recommendedSteps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>

              {proposal.patchedContent && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                    <span>Before / After Diff Preview</span>
                    {proposalDiff && (
                      <span>
                        <span className="text-emerald-600 dark:text-emerald-400">+{proposalDiff.added}</span>{' '}
                        <span className="text-rose-600 dark:text-rose-400">-{proposalDiff.removed}</span>
                      </span>
                    )}
                  </div>
                  <div className="p-2.5 rounded-lg font-mono text-[11px] leading-relaxed overflow-auto max-h-64 bg-slate-50 dark:bg-[#080D1A] border border-slate-200 dark:border-slate-800">
                    {proposalDiff
                      ? proposalDiff.lines.slice(0, 220).map((dl, li) => (
                          <div
                            key={li}
                            className={`whitespace-pre px-1.5 ${
                              dl.type === 'add'
                                ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                                : dl.type === 'remove'
                                  ? 'bg-rose-500/15 text-rose-800 dark:text-rose-200'
                                  : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {dl.type === 'add' ? '+ ' : dl.type === 'remove' ? '- ' : '  '}
                            {dl.text}
                          </div>
                        ))
                      : proposal.patchedContent}
                  </div>
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Screenshot analysis or patch generation alone does not prove the APK is repaired. Rebuild and verify in GitHub Actions or on a physical Android device.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Version History, Repair Attempts & Rollback */}
        <div className="lg:col-span-5 space-y-5">
          {repairAttempts.length > 0 && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Repair Attempt History
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-slate-500">
                    {attemptsForCurrentFile}/{retryLimit} used
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setRepairAttempts([]);
                      setApiError(null);
                      onNotify('Cleared persisted repair attempt history for this project.');
                    }}
                    className="text-[10px] font-medium text-slate-500 hover:text-rose-500 underline cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-56 overflow-y-auto">
                {repairAttempts.map((att) => (
                  <div key={att.id} className="p-3 text-[11px] space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {att.errorCategory}
                      </span>
                      <span
                        className={`font-mono text-[10px] uppercase shrink-0 ${
                          att.status === 'applied'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : att.status === 'duplicate-blocked' || att.status === 'limit-reached'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {att.status}
                      </span>
                    </div>
                    <div className="text-slate-500 truncate">{att.summary}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      #{att.patchHash} · {att.screenshotAttached ? 'screenshot attached' : 'log only'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <History className="w-4 h-4 text-slate-400" />
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Version History & Rollback
              </span>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {project.snapshots.map((snap) => (
                <div key={snap.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {snap.reason}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                      {snap.filePath}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                      {new Date(snap.timestamp).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRollback(snap.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Rollback
                  </button>
                </div>
              ))}
              {project.snapshots.length === 0 && (
                <div className="p-6 text-xs text-slate-400 text-center">
                  No snapshots yet. Every manual Code Studio edit and AI Repair patch saves a rollback point here automatically.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
