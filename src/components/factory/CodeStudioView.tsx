import React, { useMemo, useState } from 'react';
import { FileCode, RotateCcw, Save, Search } from 'lucide-react';
import { AndroidProject } from '../../types/factory';
import { generateProjectFiles } from '../../services/androidGenerator';

interface CodeStudioViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onNotify: (msg: string) => void;
}

export const CodeStudioView: React.FC<CodeStudioViewProps> = ({
  project,
  onUpdateProject,
  onNotify,
}) => {
  const files = useMemo(() => generateProjectFiles(project), [project]);
  const [selectedPath, setSelectedPath] = useState(
    files.find((f) => f.path.includes('MainActivity'))?.path || files[0]?.path || ''
  );
  const [draft, setDraft] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const [fileFilter, setFileFilter] = useState('');
  const [findTerm, setFindTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');

  const activeFile = files.find((f) => f.path === selectedPath) || files[0];
  const currentContent = draft !== null ? draft : activeFile?.content || '';
  const lineCount = currentContent.split('\n').length;

  const filteredFiles = files.filter((f) =>
    f.path.toLowerCase().includes(fileFilter.toLowerCase())
  );

  const handleSelectFile = (path: string) => {
    setSelectedPath(path);
    setDraft(null);
    setUndoStack([]);
    setRedoStack([]);
  };

  const applyDraftChange = (next: string) => {
    setUndoStack((prev) => [...prev.slice(-24), currentContent]);
    setRedoStack([]);
    setDraft(next);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, currentContent]);
    setDraft(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s, currentContent]);
    setDraft(next);
  };

  const syntaxIssue = useMemo(() => {
    if (!activeFile || !(activeFile.path.endsWith('.kt') || activeFile.path.endsWith('.java'))) return null;
    const opens = (currentContent.match(/\{/g) || []).length;
    const closes = (currentContent.match(/\}/g) || []).length;
    if (opens !== closes) return `Unbalanced braces detected: ${opens} "{" vs ${closes} "}"`;
    if (/setOnClickListener\s*\{\s*Snackbar\.make\(binding\.root,\s*"[^"]+",\s*Snackbar\.LENGTH_SHORT\)\.show\(\)\s*\}/.test(currentContent)) {
      return 'Snackbar-only placeholder button listener detected in this file.';
    }
    return null;
  }, [activeFile, currentContent]);

  const handleSaveOverride = () => {
    if (!activeFile || draft === null) return;
    const snapshot = {
      id: `snap-${Date.now()}`,
      timestamp: new Date().toISOString(),
      filePath: activeFile.path,
      reason: 'Manual edit in Code Studio',
      previousContent: activeFile.content,
      newContent: draft,
    };
    onUpdateProject({
      ...project,
      fileOverrides: {
        ...project.fileOverrides,
        [activeFile.path]: draft,
      },
      snapshots: [snapshot, ...project.snapshots].slice(0, 20),
      updatedAt: new Date().toISOString(),
    });
    setDraft(null);
    onNotify(`Saved ${activeFile.path} (snapshot recorded).`);
  };

  const handleRevertToGenerated = () => {
    if (!activeFile) return;
    const nextOverrides = { ...project.fileOverrides };
    delete nextOverrides[activeFile.path];
    onUpdateProject({
      ...project,
      fileOverrides: nextOverrides,
      updatedAt: new Date().toISOString(),
    });
    setDraft(null);
    onNotify(`Reverted ${activeFile.path} to generated source.`);
  };

  const handleFormat = () => {
    const trimmed = currentContent
      .split('\n')
      .map((line) => line.replace(/\s+$/, ''))
      .join('\n');
    setDraft(trimmed);
    onNotify('Trimmed trailing whitespace.');
  };

  const handleReplaceAll = () => {
    if (!findTerm) return;
    const next = currentContent.split(findTerm).join(replaceTerm);
    if (next === currentContent) {
      onNotify(`No matches found for "${findTerm}".`);
      return;
    }
    setDraft(next);
    onNotify(`Replaced occurrences of "${findTerm}".`);
  };

  const matchCount = useMemo(() => {
    if (!findTerm) return 0;
    return currentContent.split(findTerm).length - 1;
  }, [currentContent, findTerm]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Native Code Studio
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Full control over Kotlin, Java, XML layouts, Gradle KTS, Room DAOs, and GitHub Actions workflows.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(['kotlin', 'java'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => {
                  onUpdateProject({ ...project, language: lang, updatedAt: new Date().toISOString() });
                  setDraft(null);
                }}
                className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  project.language === lang
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {lang === 'kotlin' ? 'Kotlin' : 'Java'}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Undo
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Redo
          </button>
          <button
            type="button"
            onClick={handleFormat}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Format
          </button>
          {activeFile?.modified && (
            <button
              type="button"
              onClick={handleRevertToGenerated}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Revert
            </button>
          )}
          <button
            type="button"
            disabled={draft === null}
            onClick={handleSaveOverride}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save
          </button>
        </div>
      </div>

      {/* Main Split Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
        {/* File Explorer */}
        <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col max-h-[600px]">
          <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
              <input
                type="text"
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder="Filter project files..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                const base = `app/src/main/java/${project.packageName.replace(/\./g, '/')}/CustomHelper.kt`;
                let candidate = base;
                let n = 1;
                while (files.some((f) => f.path === candidate)) {
                  candidate = base.replace(/\.kt$/, `${n++}.kt`);
                }
                const starter = `package ${project.packageName}\n\n// Custom Kotlin helper\n`;
                onUpdateProject({
                  ...project,
                  fileOverrides: { ...project.fileOverrides, [candidate]: starter },
                  updatedAt: new Date().toISOString(),
                });
                setSelectedPath(candidate);
                setDraft(starter);
                onNotify(`Created ${candidate}.`);
              }}
              className="w-full py-1.5 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              + New Kotlin File
            </button>
          </div>
          <div className="overflow-y-auto flex-1 divide-y divide-slate-100 dark:divide-slate-800/50">
            {filteredFiles.map((file) => {
              const selected = activeFile?.path === file.path;
              const shortName = file.path.split('/').pop();
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => handleSelectFile(file.path)}
                  className={`w-full px-3 py-2 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-teal-500/10 text-teal-700 dark:text-teal-300'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-medium truncate">
                    <FileCode className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    <span className="truncate">{shortName}</span>
                    {file.modified && (
                      <span className="ml-auto text-[10px] font-mono text-amber-500">edited</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate pl-5">
                    {file.path}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Code Editor Pane */}
        <div className="lg:col-span-9 flex flex-col">
          {/* Find / Replace Toolbar */}
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/60">
            <div className="text-xs font-mono text-slate-600 dark:text-slate-400 truncate">
              {activeFile?.path}
              {draft !== null ? ' (unsaved)' : ''}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                value={findTerm}
                onChange={(e) => setFindTerm(e.target.value)}
                placeholder="Find..."
                className="w-28 px-2 py-1 text-xs rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={replaceTerm}
                onChange={(e) => setReplaceTerm(e.target.value)}
                placeholder="Replace..."
                className="w-28 px-2 py-1 text-xs rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleReplaceAll}
                disabled={!findTerm}
                className="px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                Replace{findTerm ? ` (${matchCount})` : ''}
              </button>
            </div>
          </div>

          {/* Live Syntax Warning Bar */}
          {syntaxIssue && (
            <div className="px-3 py-1.5 text-[11px] font-medium bg-amber-500/10 border-b border-amber-500/30 text-amber-700 dark:text-amber-300">
              Warning: {syntaxIssue}
            </div>
          )}

          {/* Line-Numbered Editor */}
          <div className="flex flex-1 max-h-[540px] overflow-auto bg-slate-50 dark:bg-[#080D1A]">
            <div
              aria-hidden="true"
              className="select-none py-3 px-3 text-right font-mono text-xs leading-6 text-slate-400 dark:text-slate-600 border-r border-slate-200 dark:border-slate-800/80 tabular-nums"
            >
              {Array.from({ length: lineCount }).map((_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>
            <textarea
              value={currentContent}
              onChange={(e) => applyDraftChange(e.target.value)}
              spellCheck={false}
              className="flex-1 min-h-[480px] p-3 font-mono text-xs leading-6 bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none resize-none whitespace-pre overflow-x-auto"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
