import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, History, Loader2, RotateCcw } from 'lucide-react';
import { AndroidProject, RepairProposal } from '../../types/factory';
import { generateProjectFiles } from '../../services/androidGenerator';
import { postAiJson } from '../../services/aiClient';
import { buildLocalRepairResponse } from '../../services/localAgentEngine';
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

interface RepairViewProps {
  project: AndroidProject;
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

export const RepairView: React.FC<RepairViewProps> = ({
  project,
  onUpdateProject,
  onNotify,
}) => {
  const files = useMemo(() => generateProjectFiles(project), [project]);
  const [errorLog, setErrorLog] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState(
    files.find((f) => f.path.includes('MainActivity'))?.path || files[0]?.path || ''
  );
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<RepairProposal | null>(null);
  const [tempSessionId, setTempSessionId] = useState<string>(() => createTempSessionId('repair'));
  const [tempAttachments, setTempAttachments] = useState<TempAttachmentItem[]>([]);
  const [tempError, setTempError] = useState<string | null>(null);
  const [tempClearReport, setTempClearReport] = useState<TempSessionClearReport | null>(null);
  const tempAttachmentsRef = useRef<TempAttachmentItem[]>([]);
  const tempFilesRef = useRef<Map<string, File>>(new Map());
  const tempSessionIdRef = useRef<string>(tempSessionId);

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

  const handleAnalyzeError = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!errorLog.trim()) return;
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
      setProposal(data);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Failed to analyze build error.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleApplyPatch = () => {
    if (!proposal || !proposal.patchedContent || !selectedFilePath) return;
    const prevContent = targetFile?.content || '';
    const snapshot = {
      id: `snap-${Date.now()}`,
      timestamp: new Date().toISOString(),
      filePath: selectedFilePath,
      reason: `AI Repair: ${proposal.errorCategory}`,
      previousContent: prevContent,
      newContent: proposal.patchedContent,
    };
    onUpdateProject({
      ...project,
      fileOverrides: {
        ...project.fileOverrides,
        [selectedFilePath]: proposal.patchedContent,
      },
      snapshots: [snapshot, ...project.snapshots].slice(0, 20),
      updatedAt: new Date().toISOString(),
    });
    setProposal(null);
    onNotify(`Applied targeted patch to ${selectedFilePath}. Previous version saved for rollback.`);
  };

  const handleRollback = (snapshotId: string) => {
    const snap = project.snapshots.find((s) => s.id === snapshotId);
    if (!snap) return;
    onUpdateProject({
      ...project,
      fileOverrides: {
        ...project.fileOverrides,
        [snap.filePath]: snap.previousContent,
      },
      snapshots: project.snapshots.filter((s) => s.id !== snapshotId),
      updatedAt: new Date().toISOString(),
    });
    onNotify(`Rolled back ${snap.filePath} to previous working code.`);
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          AI Automatic Error Repair & Version History
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Paste real Gradle, Kotlin, Java, AAPT2, or Manifest errors. The Repair Engine never hides errors — it identifies the root cause, generates a targeted patch, and preserves rollback snapshots.
        </p>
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

            <div>
              <textarea
                value={errorLog}
                onChange={(e) => setErrorLog(e.target.value)}
                rows={5}
                placeholder="Paste build error log here (e.g. Execution failed for task ':app:compileDebugKotlin', Unresolved reference, Resource not found, Manifest merger failed)..."
                className="w-full px-3.5 py-2.5 font-mono text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500"
              />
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
              <button
                type="submit"
                disabled={isAnalyzing || !errorLog.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isAnalyzing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {isAnalyzing ? 'Diagnosing...' : 'Diagnose & Propose Patch'}
              </button>
            </div>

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
                <pre className="p-3 rounded-lg font-mono text-[11px] leading-relaxed overflow-auto max-h-64 bg-slate-50 dark:bg-[#080D1A] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800">
                  <code>{proposal.patchedContent}</code>
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Version History & Rollback */}
        <div className="lg:col-span-5">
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
