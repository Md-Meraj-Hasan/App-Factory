import React, { useMemo, useState } from 'react';
import { computeLineDiff } from '../../services/workspaceDiff';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { UniversalEditor, UniversalEditorProps } from './UniversalEditor';

export interface GitHubFileMeta {
  repo: string;
  branch: string;
  sha?: string;
  commitSha?: string;
  verified?: boolean;
}

interface UniversalFileViewerProps extends UniversalEditorProps {
  originalContent?: string;
  githubMeta?: GitHubFileMeta;
  requireConfirmSave?: boolean;
  confirmLabel?: string;
  asModal?: boolean;
}

/**
 * Wraps UniversalEditor inside a consistent file-opening container/modal with
 * optional GitHub metadata (repo, branch, SHA), line diff preview, and explicit
 * confirmation checkbox before remote or sensitive writes.
 */
export const UniversalFileViewer: React.FC<UniversalFileViewerProps> = ({
  originalContent,
  githubMeta,
  requireConfirmSave = false,
  confirmLabel = 'Confirm writing these exact changes to the destination',
  asModal = false,
  onSave,
  onClose,
  ...editorProps
}) => {
  const [confirmed, setConfirmed] = useState(false);
  const [showDiff, setShowDiff] = useState(false);

  const hasOriginalDiff =
    typeof originalContent === 'string' && originalContent !== editorProps.content;

  const diffLines = useMemo(() => {
    if (!hasOriginalDiff || typeof originalContent !== 'string') return [];
    return computeLineDiff(originalContent, editorProps.content).lines;
  }, [hasOriginalDiff, originalContent, editorProps.content]);

  const guardedSave =
    onSave && (!requireConfirmSave || confirmed)
      ? () => {
          setConfirmed(false);
          onSave();
        }
      : undefined;

  const GitHubIcon = ACTION_ICONS.github;
  const CloseIcon = ACTION_ICONS.close;

  const body = (
    <div className="w-full space-y-2.5">
      {githubMeta && (
        <div className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600 dark:text-[#b4bac6]">
            <GitHubIcon className={`${ICON_SIZES.xs} text-slate-500`} />
            <span className="font-mono font-medium text-slate-900 dark:text-[#eceef2]">
              {githubMeta.repo}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{githubMeta.branch}</span>
            {githubMeta.sha && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e]">
                  SHA {githubMeta.sha.slice(0, 8)}
                </span>
              </>
            )}
            {githubMeta.commitSha && (
              <>
                <span aria-hidden="true">·</span>
                <span className={`font-mono text-[11px] ${githubMeta.verified ? UI_TOKENS.stateSuccess : UI_TOKENS.stateWarning}`}>
                  Commit {githubMeta.commitSha.slice(0, 8)}{githubMeta.verified ? ' (verified)' : ''}
                </span>
              </>
            )}
          </div>
          {hasOriginalDiff && (
            <button
              type="button"
              onClick={() => setShowDiff((v) => !v)}
              className={UI_TOKENS.btnSecondary}
            >
              {showDiff ? 'Hide diff' : 'Review diff'}
            </button>
          )}
        </div>
      )}

      {showDiff && diffLines.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#0e1016] overflow-auto max-h-[240px] font-mono text-[11.5px] leading-[19px]">
          {diffLines.map((d, i) => (
            <div
              key={i}
              className={`px-3 whitespace-pre ${
                d.type === 'add'
                  ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                  : d.type === 'remove'
                    ? 'bg-red-500/12 text-red-800 dark:text-red-300'
                    : 'text-slate-600 dark:text-[#848d9e]'
              }`}
            >
              {d.type === 'add' ? '+ ' : d.type === 'remove' ? '- ' : '  '}
              {d.text}
            </div>
          ))}
        </div>
      )}

      {requireConfirmSave && hasOriginalDiff && (
        <label className="px-3.5 py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-200 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            className="w-4 h-4 accent-teal-600 rounded"
          />
          <span>{confirmLabel}</span>
        </label>
      )}

      <UniversalEditor
        {...editorProps}
        onSave={guardedSave}
        onClose={asModal ? undefined : onClose}
      />
    </div>
  );

  if (!asModal) return body;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-6 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`File viewer: ${editorProps.filePath}`}
    >
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[#f8fafc] dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b] p-3 sm:p-5 space-y-3 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-semibold text-slate-900 dark:text-[#eceef2] truncate">
            {editorProps.filePath.split('/').pop() || editorProps.filePath}
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className={UI_TOKENS.iconBtn}
              aria-label="Close viewer"
            >
              <CloseIcon className={ICON_SIZES.sm} />
            </button>
          )}
        </div>
        {body}
      </div>
    </div>
  );
};
