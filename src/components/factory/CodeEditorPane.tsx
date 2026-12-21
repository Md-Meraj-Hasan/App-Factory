import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Redo2,
  Replace,
  Save,
  Search,
  Undo2,
  X,
} from 'lucide-react';
import {
  findSearchMatches,
  formatBytes,
  formatCodeSafe,
  replaceAllMatches,
  TokenKind,
  tokenizeLine,
} from '../../services/codeHighlight';
import { detectFileLanguage, StaticIssueFinding } from '../../services/workspaceDiff';

interface CodeEditorPaneProps {
  filePath: string;
  content: string;
  modified: boolean;
  hasBom?: boolean;
  eol: 'LF' | 'CRLF';
  sizeBytes?: number;
  truncated?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  busy?: boolean;
  onChange: (nextValue: string) => void;
  onSelectionChange: (selected: string) => void;
  onToggleEol: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onRevert: () => void;
  onStaticCheck: () => void;
  errorMarkers?: StaticIssueFinding[];
}

const TOKEN_COLORS: Record<TokenKind, string> = {
  plain: 'text-slate-100',
  keyword: 'text-violet-300 font-medium',
  string: 'text-emerald-300',
  comment: 'text-slate-500 italic',
  number: 'text-amber-300',
  type: 'text-sky-300',
  annotation: 'text-teal-300',
  operator: 'text-slate-400',
};

const HIGHLIGHT_BYTE_LIMIT = 256 * 1024;

export const CodeEditorPane: React.FC<CodeEditorPaneProps> = ({
  filePath,
  content,
  modified,
  hasBom = false,
  eol,
  sizeBytes,
  truncated = false,
  canUndo,
  canRedo,
  busy = false,
  onChange,
  onSelectionChange,
  onToggleEol,
  onUndo,
  onRedo,
  onSave,
  onRevert,
  onStaticCheck,
  errorMarkers = [],
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const lang = useMemo(() => detectFileLanguage(filePath), [filePath]);
  const lines = useMemo(() => content.split('\n'), [content]);
  const byteSize = sizeBytes ?? content.length;
  const highlightEnabled = byteSize <= HIGHLIGHT_BYTE_LIMIT && lines.length <= 4500;

  const highlightedLines = useMemo(() => {
    if (!highlightEnabled) return null;
    return lines.map((line) => tokenizeLine(line, lang));
  }, [lines, lang, highlightEnabled]);

  const matches = useMemo(
    () => (showFind && findQuery ? findSearchMatches(content, findQuery, caseSensitive) : []),
    [showFind, findQuery, content, caseSensitive]
  );

  const markersByLine = useMemo(() => {
    const map = new Map<number, 'error' | 'warning' | 'info'>();
    for (const m of errorMarkers) {
      if (!m.line || m.line < 1) continue;
      const prev = map.get(m.line);
      if (m.severity === 'error' || !prev) map.set(m.line, m.severity);
      else if (m.severity === 'warning' && prev === 'info') map.set(m.line, 'warning');
    }
    return map;
  }, [errorMarkers]);

  const syncScroll = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  }, []);

  const jumpToLine = useCallback(
    (lineNum: number) => {
      const ta = textareaRef.current;
      if (!ta) return;
      const allLines = ta.value.split('\n');
      let offset = 0;
      for (let i = 0; i < Math.min(lineNum - 1, allLines.length); i++) {
        offset += allLines[i].length + 1;
      }
      ta.focus();
      ta.setSelectionRange(offset, offset);
      ta.scrollTop = Math.max(0, (lineNum - 4) * 20);
      syncScroll();
      setCursor({ line: lineNum, col: 1 });
    },
    [syncScroll]
  );

  useEffect(() => {
    if (activeMatchIdx >= matches.length) setActiveMatchIdx(0);
  }, [matches.length, activeMatchIdx]);

  const updateCursorMeta = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    const before = ta.value.slice(0, start);
    const lineNum = before.split('\n').length;
    const lastNl = before.lastIndexOf('\n');
    const colNum = start - lastNl;
    setCursor({ line: lineNum, col: colNum });
    onSelectionChange(end > start ? ta.value.slice(start, end) : '');
  }, [onSelectionChange]);

  const jumpToMatch = useCallback(
    (index: number) => {
      if (matches.length === 0) return;
      const wrapped = ((index % matches.length) + matches.length) % matches.length;
      setActiveMatchIdx(wrapped);
      const m = matches[wrapped];
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(m.start, m.end);
      const approxLineHeight = 20;
      ta.scrollTop = Math.max(0, (m.line - 4) * approxLineHeight);
      syncScroll();
      setCursor({ line: m.line, col: 1 });
    },
    [matches, syncScroll]
  );

  const handleReplaceCurrent = () => {
    if (matches.length === 0) return;
    const m = matches[activeMatchIdx] || matches[0];
    const next = content.slice(0, m.start) + replaceQuery + content.slice(m.end);
    onChange(next);
  };

  const handleReplaceAll = () => {
    if (!findQuery) return;
    const res = replaceAllMatches(content, findQuery, replaceQuery, caseSensitive);
    if (res.count > 0) onChange(res.updated);
  };

  const handleFormatCode = () => {
    const res = formatCodeSafe(content, lang);
    if (res.changed) onChange(res.formatted);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      onSave();
      return;
    }
    if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setShowFind(true);
      return;
    }
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      onUndo();
      return;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      onRedo();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? 0;
      const indent = lang === 'python' ? '    ' : '  ';
      const next = ta.value.slice(0, start) + indent + ta.value.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        ta.setSelectionRange(start + indent.length, start + indent.length);
      });
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Editor Toolbar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="min-w-0 flex items-center gap-2">
          <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
            {filePath}
          </span>
          {modified && (
            <span className="text-[10px] font-mono text-amber-500 shrink-0">● UNSAVED</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowFind((s) => !s)}
            className={`p-1.5 rounded-lg border cursor-pointer ${
              showFind
                ? 'border-teal-500 bg-teal-500/10 text-teal-600 dark:text-teal-300'
                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title="Find & Replace (Ctrl+F)"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFormatCode}
            className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Format JSON / clean trailing whitespace and blank lines"
          >
            Format
          </button>
          <button
            type="button"
            onClick={onStaticCheck}
            className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Deterministic syntax & ML pitfall check"
          >
            Check
          </button>
          <button
            type="button"
            onClick={onRevert}
            disabled={!modified}
            className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
          >
            Revert
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={busy}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 cursor-pointer"
            title="Save current file (Ctrl+S)"
          >
            <Save className="w-3 h-3" />
            Save
          </button>
        </div>
      </div>

      {/* Find & Replace Bar */}
      {showFind && (
        <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-wrap items-center gap-1.5 text-xs">
          <input
            type="text"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            placeholder="Find..."
            className="w-36 sm:w-44 px-2 py-1 font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            autoFocus
          />
          <button
            type="button"
            onClick={() => setCaseSensitive((v) => !v)}
            className={`px-1.5 py-1 font-mono text-[10px] rounded border cursor-pointer ${
              caseSensitive
                ? 'border-teal-500 bg-teal-500/15 text-teal-600 dark:text-teal-300'
                : 'border-slate-300 dark:border-slate-700 text-slate-500'
            }`}
            title="Match case"
          >
            Aa
          </button>
          <span className="font-mono text-[10px] text-slate-500 min-w-[46px] text-center">
            {matches.length === 0 ? '0/0' : `${activeMatchIdx + 1}/${matches.length}`}
          </span>
          <button
            type="button"
            onClick={() => jumpToMatch(activeMatchIdx - 1)}
            disabled={matches.length === 0}
            className="p-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-35 cursor-pointer"
            aria-label="Previous match"
          >
            <ChevronUp className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => jumpToMatch(activeMatchIdx + 1)}
            disabled={matches.length === 0}
            className="p-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-35 cursor-pointer"
            aria-label="Next match"
          >
            <ChevronDown className="w-3 h-3" />
          </button>
          <input
            type="text"
            value={replaceQuery}
            onChange={(e) => setReplaceQuery(e.target.value)}
            placeholder="Replace..."
            className="w-32 sm:w-40 px-2 py-1 font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <button
            type="button"
            onClick={handleReplaceCurrent}
            disabled={matches.length === 0}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
          >
            <Replace className="w-3 h-3" />
            Replace
          </button>
          <button
            type="button"
            onClick={handleReplaceAll}
            disabled={matches.length === 0}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setShowFind(false)}
            className="p-1 ml-auto text-slate-400 hover:text-slate-600 cursor-pointer"
            aria-label="Close find bar"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {truncated && (
        <div className="px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/30 text-[11px] text-amber-700 dark:text-amber-300">
          Large file preview truncated in RAM ({formatBytes(byteSize)} total). Use chunked SAF streaming to inspect/copy the full file safely.
        </div>
      )}

      {errorMarkers.length > 0 && (
        <div className="px-3 py-1.5 bg-rose-950/60 border-b border-rose-500/30 flex flex-wrap items-center gap-2 text-[11px] text-rose-200 max-h-20 overflow-y-auto">
          <span className="font-mono font-semibold text-rose-400 shrink-0">
            {errorMarkers.filter((e) => e.severity === 'error').length} error(s),{' '}
            {errorMarkers.filter((e) => e.severity === 'warning').length} warning(s):
          </span>
          {errorMarkers.slice(0, 6).map((err, i) => (
            <button
              key={i}
              type="button"
              onClick={() => err.line && jumpToLine(err.line)}
              className="px-1.5 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 font-mono text-[10px] cursor-pointer"
              title={err.cause}
            >
              {err.line ? `L${err.line}: ` : ''}{err.title}
            </button>
          ))}
        </div>
      )}

      {/* Line-Number Gutter + Syntax Overlay + Editable Textarea */}
      <div className="relative flex flex-1 min-h-[420px] max-h-[600px] bg-slate-950 overflow-hidden font-mono text-[12px] leading-[20px]">
        {/* Line Numbers */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="select-none shrink-0 w-12 py-3 px-2 text-right bg-slate-900/80 border-r border-slate-800 text-slate-500 overflow-hidden"
        >
          {lines.map((_, idx) => {
            const sev = markersByLine.get(idx + 1);
            return (
              <div
                key={idx}
                className={`h-[20px] flex items-center justify-end gap-1 ${
                  sev === 'error'
                    ? 'text-rose-400 font-semibold'
                    : sev === 'warning'
                      ? 'text-amber-400 font-semibold'
                      : cursor.line === idx + 1
                        ? 'text-teal-300 font-semibold'
                        : ''
                }`}
              >
                {sev && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      sev === 'error' ? 'bg-rose-500' : sev === 'warning' ? 'bg-amber-400' : 'bg-sky-400'
                    }`}
                  />
                )}
                <span>{idx + 1}</span>
              </div>
            );
          })}
        </div>

        {/* Code Layer */}
        <div className="relative flex-1 min-w-0 overflow-hidden">
          {highlightedLines && (
            <pre
              ref={preRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 m-0 p-3 overflow-hidden whitespace-pre font-mono text-[12px] leading-[20px]"
            >
              {highlightedLines.map((toks, li) => {
                const sev = markersByLine.get(li + 1);
                return (
                  <div
                    key={li}
                    className={`min-h-[20px] ${
                      sev === 'error'
                        ? 'bg-rose-500/15'
                        : sev === 'warning'
                          ? 'bg-amber-500/10'
                          : cursor.line === li + 1
                            ? 'bg-slate-900/50'
                            : ''
                    }`}
                  >
                    {toks.length === 0 ? ' ' : toks.map((t, ti) => (
                      <span key={ti} className={TOKEN_COLORS[t.kind]}>
                        {t.text}
                      </span>
                    ))}
                  </div>
                );
              })}
            </pre>
          )}
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => onChange(e.target.value)}
            onScroll={syncScroll}
            onClick={updateCursorMeta}
            onKeyUp={updateCursorMeta}
            onSelect={updateCursorMeta}
            onMouseUp={updateCursorMeta}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            className={`absolute inset-0 w-full h-full p-3 bg-transparent resize-none focus:outline-none overflow-auto whitespace-pre font-mono text-[12px] leading-[20px] caret-teal-400 selection:bg-teal-500/35 ${
              highlightedLines ? 'text-transparent' : 'text-slate-100'
            }`}
            placeholder="Write or paste code here. Select code to use Modify Selection."
          />
        </div>
      </div>

      {/* Status Bar */}
      <div className="px-3 py-1.5 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-400">
        <div className="flex items-center gap-3">
          <span>Ln {cursor.line}, Col {cursor.col}</span>
          <span>{lines.length} lines</span>
          <span>{formatBytes(byteSize)}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="uppercase">{lang}</span>
          <span>{hasBom ? 'UTF-8 BOM' : 'UTF-8'}</span>
          <button
            type="button"
            onClick={onToggleEol}
            className="hover:text-teal-300 cursor-pointer"
            title="Toggle line endings (preserved on save)"
          >
            {eol}
          </button>
          {!highlightEnabled && (
            <span className="text-amber-400">FAST PLAIN MODE</span>
          )}
        </div>
      </div>
    </div>
  );
};
