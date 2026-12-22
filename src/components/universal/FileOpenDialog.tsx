import React, { useMemo, useRef, useState } from 'react';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';

export interface FileOpenEntry {
  path: string;
  content: string;
  source: 'project' | 'local' | 'github';
  readOnly?: boolean;
  sha?: string;
}

interface FileOpenDialogProps {
  open: boolean;
  projectFiles: FileOpenEntry[];
  onSelect: (entry: FileOpenEntry) => void;
  onClose: () => void;
}

export const FileOpenDialog: React.FC<FileOpenDialogProps> = ({
  open,
  projectFiles,
  onSelect,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projectFiles;
    return projectFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [projectFiles, query]);

  if (!open) return null;

  const CloseIcon = ACTION_ICONS.close;
  const OpenIcon = ACTION_ICONS.open;
  const SearchIcon = ACTION_ICONS.search;
  const FileIcon = ACTION_ICONS.codeFile;

  const handleLocalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError(null);
    if (file.size > 4 * 1024 * 1024) {
      setLocalError('File exceeds 4 MB browser quick-open limit. Use the Programming Workspace folder picker for larger files.');
      return;
    }
    try {
      const content = await file.text();
      onSelect({ path: file.name, content, source: 'local', readOnly: true });
      onClose();
    } catch {
      setLocalError('Could not read the selected file as UTF-8 text.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Open file"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#2a2f3b] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
            <OpenIcon className={ICON_SIZES.sm} />
            <span>Open File</span>
          </div>
          <button type="button" onClick={onClose} className={UI_TOKENS.iconBtn} aria-label="Close">
            <CloseIcon className={ICON_SIZES.sm} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <SearchIcon className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search project files…"
                className={`w-full pl-8 pr-3 py-2 text-xs ${UI_TOKENS.input}`}
                autoFocus
              />
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={UI_TOKENS.btnSecondary}
            >
              <OpenIcon className={ICON_SIZES.xs} />
              <span>Local file</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => void handleLocalFile(e)}
            />
          </div>

          {localError && (
            <p className="text-xs text-red-600 dark:text-red-400">{localError}</p>
          )}

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-[#20242e] rounded-xl border border-slate-200 dark:border-[#2a2f3b]">
            {filtered.map((entry) => (
              <button
                key={`${entry.source}-${entry.path}`}
                type="button"
                onClick={() => {
                  onSelect(entry);
                  onClose();
                }}
                className="w-full px-3 py-2.5 text-left flex items-center gap-2.5 hover:bg-slate-50 dark:hover:bg-[#232833] transition-colors cursor-pointer"
              >
                <FileIcon className={`${ICON_SIZES.xs} text-slate-400 shrink-0`} />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-slate-900 dark:text-[#eceef2] truncate">
                    {entry.path.split('/').pop()}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate">
                    {entry.path}
                  </div>
                </div>
                <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                  {entry.source}
                </span>
              </button>
            ))}
            {filtered.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-[#848d9e]">
                No matching project files. Use Local file to open a file from your device.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
