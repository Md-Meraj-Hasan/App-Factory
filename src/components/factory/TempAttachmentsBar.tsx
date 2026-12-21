import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  Paperclip,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  TempAttachmentItem,
  TempSessionClearReport,
} from '../../services/tempAttachmentService';

interface TempAttachmentsBarProps {
  attachments: TempAttachmentItem[];
  onAttachFiles: (files: FileList | null) => Promise<void>;
  onRemoveAttachment: (id: string) => void;
  onEndSession: () => Promise<void>;
  clearReport: TempSessionClearReport | null;
  isBusy?: boolean;
  errorMsg?: string | null;
  endButtonLabel?: string;
}

function formatKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const TempAttachmentsBar: React.FC<TempAttachmentsBarProps> = ({
  attachments,
  onAttachFiles,
  onRemoveAttachment,
  onEndSession,
  clearReport,
  isBusy = false,
  errorMsg = null,
  endButtonLabel = 'End Chat & Clear Files',
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [clearing, setClearing] = useState(false);

  const handleEndClick = async () => {
    setClearing(true);
    try {
      await onEndSession();
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,.txt,.log,.md,.json,.xml,.pdf"
            onChange={(e) => {
              void onAttachFiles(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            disabled={isBusy || clearing}
            onClick={() => inputRef.current?.click()}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Paperclip className="w-3.5 h-3.5" />
            Attach Screenshot / Log
          </button>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Temporary session only — never saved to gallery or project storage.
          </span>
        </div>

        {(attachments.length > 0 || (clearReport && !clearReport.verified)) && (
          <button
            type="button"
            disabled={clearing}
            onClick={() => void handleEndClick()}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {clearing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : clearReport && !clearReport.verified ? (
              <RotateCcw className="w-3.5 h-3.5" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            {clearing
              ? 'Clearing...'
              : clearReport && !clearReport.verified
                ? 'Retry Cleanup'
                : endButtonLabel}
          </button>
        )}
      </div>

      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachments.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] max-w-[260px]"
            >
              {item.isImage && item.previewUrl ? (
                <img
                  src={item.previewUrl}
                  alt={item.name}
                  className="w-8 h-8 rounded object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <FileText className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 ml-1" />
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                  {item.name}
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  {formatKb(item.sizeBytes)}
                  {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
                </div>
              </div>
              <button
                type="button"
                aria-label={`Remove ${item.name}`}
                onClick={() => onRemoveAttachment(item.id)}
                className="p-0.5 text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {clearReport && (
        <div
          className={`flex items-start gap-2 text-xs px-2.5 py-2 rounded-lg border ${
            clearReport.verified
              ? 'bg-teal-500/10 border-teal-500/30 text-teal-800 dark:text-teal-200'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
          }`}
        >
          {clearReport.verified ? (
            <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          )}
          <div className="space-y-0.5">
            <div>{clearReport.message}</div>
            {!clearReport.verified && clearReport.errors.length > 0 && (
              <div className="text-[11px] opacity-90">{clearReport.errors.join(' · ')}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
