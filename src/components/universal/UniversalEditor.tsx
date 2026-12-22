import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  findSearchMatches,
  formatBytes,
  formatCodeSafe,
  replaceAllMatches,
  tokenizeLine,
} from '../../services/codeHighlight';
import { detectFileLanguage, StaticIssueFinding } from '../../services/workspaceDiff';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES } from '../../ui/designTokens';
import { EditorViewMode } from './EditorModeSwitcher';
import {
  classifyFileType,
  FileTypeRenderer,
  SYNTAX_TOKEN_CLASSES,
} from './FileTypeRenderer';
import { SaveStatusIndicator, SaveStatusKind } from './SaveStatusIndicator';
import { UniversalSearchReplace } from './UniversalSearchReplace';
import { UniversalToolbar } from './UniversalToolbar';

export interface UniversalEditorProps {
  filePath: string;
  content: string;
  locationLabel?: string;
  languageOverride?: string;
  initialMode?: EditorViewMode;
  readOnly?: boolean;
  modified?: boolean;
  saveStatus?: SaveStatusKind;
  saveStatusDetail?: string;
  hasBom?: boolean;
  eol?: 'LF' | 'CRLF';
  sizeBytes?: number;
  truncated?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  busy?: boolean;
  minHeightClass?: string;
  maxHeightClass?: string;
  fillHeight?: boolean;
  allowFullscreen?: boolean;
  hideHeader?: boolean;
  imageUrl?: string | null;
  errorMarkers?: StaticIssueFinding[];
  onChange?: (nextValue: string) => void;
  onSelectionChange?: (selected: string) => void;
  onToggleEol?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onSave?: () => void;
  onSaveAs?: () => void;
  onRevert?: () => void;
  onStaticCheck?: () => void;
  onOpenFile?: () => void;
  onNewFile?: () => void;
  onBack?: () => void;
  onClose?: () => void;
  onShare?: () => void;
  onExplainAi?: (content: string, filePath: string) => void;
  onFixAi?: (content: string, filePath: string) => void;
  onGenerateAi?: (filePath: string) => void;
  onCopyNotify?: (msg: string) => void;
}

const HIGHLIGHT_BYTE_LIMIT = 256 * 1024;

export const UniversalEditor: React.FC<UniversalEditorProps> = ({
  filePath,
  content,
  locationLabel,
  languageOverride,
  initialMode,
  readOnly = false,
  modified = false,
  saveStatus,
  saveStatusDetail,
  hasBom = false,
  eol = 'LF',
  sizeBytes,
  truncated = false,
  canUndo = false,
  canRedo = false,
  busy = false,
  minHeightClass = 'min-h-[300px]',
  maxHeightClass = 'max-h-[600px]',
  fillHeight = false,
  allowFullscreen = true,
  hideHeader = false,
  imageUrl = null,
  errorMarkers = [],
  onChange,
  onSelectionChange,
  onToggleEol,
  onUndo,
  onRedo,
  onSave,
  onSaveAs,
  onRevert,
  onStaticCheck,
  onOpenFile,
  onNewFile,
  onBack,
  onClose,
  onShare,
  onExplainAi,
  onFixAi,
  onGenerateAi,
  onCopyNotify,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const viewStateMapRef = useRef<
    Map<string, { selectionStart: number; selectionEnd: number; scrollTop: number; scrollLeft: number }>
  >(new Map());
  const prevFilePathRef = useRef<string>(filePath);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewportStyle, setViewportStyle] = useState<React.CSSProperties | undefined>(undefined);

  const lang = useMemo(
    () => languageOverride || detectFileLanguage(filePath),
    [filePath, languageOverride]
  );
  const category = useMemo(() => classifyFileType(filePath, lang), [filePath, lang]);
  const isEditable = !readOnly && Boolean(onChange) && category !== 'image' && category !== 'unsupported-binary';

  const [mode, setMode] = useState<EditorViewMode>(() => {
    if (initialMode) {
      if (initialMode === 'edit' && !isEditable) return category === 'markdown' ? 'preview' : 'read';
      return initialMode;
    }
    if (isEditable) return 'edit';
    return category === 'markdown' ? 'preview' : 'read';
  });

  // Sync mode only when file switches between editable/binary/markdown defaults
  useEffect(() => {
    if (!isEditable && mode === 'edit') {
      setMode(category === 'markdown' ? 'preview' : 'read');
    }
  }, [isEditable, mode, category]);

  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [wordWrap, setWordWrap] = useState(category === 'log' || category === 'text' || category === 'markdown');
  const [showLineNumbers, setShowLineNumbers] = useState(category === 'code' || category === 'json' || category === 'log');
  const [highlightSyntax, setHighlightSyntax] = useState(true);

  const lines = useMemo(() => content.split('\n'), [content]);
  const byteSize = sizeBytes ?? content.length;
  const highlightEnabled =
    highlightSyntax && byteSize <= HIGHLIGHT_BYTE_LIMIT && lines.length <= 4500 && !wordWrap;

  const highlightedLines = useMemo(() => {
    if (!highlightEnabled || mode !== 'edit') return null;
    return lines.map((line) => tokenizeLine(line, lang));
  }, [lines, lang, highlightEnabled, mode]);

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

  useEffect(() => {
    if (activeMatchIdx >= matches.length) setActiveMatchIdx(0);
  }, [matches.length, activeMatchIdx]);

  const saveCurrentViewState = useCallback((targetPath: string) => {
    const ta = textareaRef.current;
    if (!ta || !targetPath) return;
    viewStateMapRef.current.set(targetPath, {
      selectionStart: ta.selectionStart ?? 0,
      selectionEnd: ta.selectionEnd ?? 0,
      scrollTop: ta.scrollTop,
      scrollLeft: ta.scrollLeft,
    });
  }, []);

  const syncScroll = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    saveCurrentViewState(filePath);
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  }, [filePath, saveCurrentViewState]);

  // Restore cursor, selection, and scroll position when switching between files
  useEffect(() => {
    const prevPath = prevFilePathRef.current;
    if (prevPath === filePath) return;
    prevFilePathRef.current = filePath;
    const saved = viewStateMapRef.current.get(filePath);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      if (saved) {
        const maxLen = ta.value.length;
        const start = Math.min(saved.selectionStart, maxLen);
        const end = Math.min(saved.selectionEnd, maxLen);
        try {
          ta.setSelectionRange(start, end);
        } catch {
          // Ignore if textarea not focusable
        }
        ta.scrollTop = saved.scrollTop;
        ta.scrollLeft = saved.scrollLeft;
        const before = ta.value.slice(0, start);
        const lineNum = before.split('\n').length;
        const lastNl = before.lastIndexOf('\n');
        setCursor({ line: lineNum, col: start - lastNl });
      } else {
        ta.scrollTop = 0;
        ta.scrollLeft = 0;
        setCursor({ line: 1, col: 1 });
      }
      if (preRef.current) {
        preRef.current.scrollTop = ta.scrollTop;
        preRef.current.scrollLeft = ta.scrollLeft;
      }
      if (gutterRef.current) {
        gutterRef.current.scrollTop = ta.scrollTop;
      }
    });
  }, [filePath]);

  // Keep fullscreen editor properly sized above Android soft keyboard and keep active line visible
  useEffect(() => {
    if (!isFullscreen) {
      setViewportStyle(undefined);
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const updateViewport = () => {
      const vv = window.visualViewport;
      if (!vv) {
        setViewportStyle({ height: '100dvh', top: 0 });
        return;
      }
      setViewportStyle({
        height: `${Math.round(vv.height)}px`,
        top: `${Math.round(vv.offsetTop)}px`,
      });
      // Scroll active caret line into view when keyboard shrinks viewport
      const ta = textareaRef.current;
      if (ta && document.activeElement === ta) {
        const before = ta.value.slice(0, ta.selectionStart ?? 0);
        const lineIndex = before.split('\n').length - 1;
        const lineTop = lineIndex * 21;
        const visibleHeight = ta.clientHeight;
        if (lineTop < ta.scrollTop || lineTop + 42 > ta.scrollTop + visibleHeight) {
          ta.scrollTop = Math.max(0, lineTop - Math.max(42, visibleHeight * 0.35));
          if (preRef.current) preRef.current.scrollTop = ta.scrollTop;
          if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
        }
      }
    };

    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setIsFullscreen(false);
    };

    updateViewport();
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('scroll', updateViewport);
    window.addEventListener('keydown', onEsc);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('keydown', onEsc);
    };
  }, [isFullscreen]);

  const handleModeChange = (nextMode: EditorViewMode) => {
    saveCurrentViewState(filePath);
    setMode(nextMode);
    if (nextMode === 'edit') {
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        const saved = viewStateMapRef.current.get(filePath);
        if (ta && saved) {
          ta.scrollTop = saved.scrollTop;
          ta.scrollLeft = saved.scrollLeft;
          syncScroll();
        }
      });
    }
  };

  const jumpToLine = useCallback(
    (lineNum: number) => {
      if (mode !== 'edit' && isEditable) setMode('edit');
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        const allLines = ta.value.split('\n');
        let offset = 0;
        for (let i = 0; i < Math.min(lineNum - 1, allLines.length); i++) {
          offset += allLines[i].length + 1;
        }
        ta.focus();
        ta.setSelectionRange(offset, offset);
        ta.scrollTop = Math.max(0, (lineNum - 4) * 21);
        syncScroll();
        setCursor({ line: lineNum, col: 1 });
      });
    },
    [mode, isEditable, syncScroll]
  );

  const updateCursorMeta = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    const before = ta.value.slice(0, start);
    const lineNum = before.split('\n').length;
    const lastNl = before.lastIndexOf('\n');
    setCursor({ line: lineNum, col: start - lastNl });
    saveCurrentViewState(filePath);
    onSelectionChange?.(end > start ? ta.value.slice(start, end) : '');
  }, [filePath, onSelectionChange, saveCurrentViewState]);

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
      ta.scrollTop = Math.max(0, (m.line - 4) * 21);
      syncScroll();
      setCursor({ line: m.line, col: 1 });
    },
    [matches, syncScroll]
  );

  const handleCopy = () => {
    void navigator.clipboard
      ?.writeText(content)
      .then(() => onCopyNotify?.('Copied content to clipboard.'))
      .catch(() => onCopyNotify?.('Copy failed — select text manually.'));
  };

  const handleSelectAll = () => {
    if (textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
    } else {
      void navigator.clipboard?.writeText(content).catch(() => undefined);
      onCopyNotify?.('Copied full document content.');
    }
  };

  const handleFormat = () => {
    if (!onChange || !isEditable) return;
    const res = formatCodeSafe(content, lang);
    if (res.changed) onChange(res.formatted);
    onCopyNotify?.(res.changed ? 'Document formatted.' : 'Already cleanly formatted.');
  };

  const handleSaveAs = () => {
    if (onSaveAs) {
      onSaveAs();
      return;
    }
    const name = filePath.split('/').pop() || 'document.txt';
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onCopyNotify?.(`Downloaded ${name}.`);
  };

  const handleReplaceCurrent = () => {
    if (!onChange || matches.length === 0) return;
    const m = matches[activeMatchIdx] || matches[0];
    onChange(content.slice(0, m.start) + replaceQuery + content.slice(m.end));
  };

  const handleReplaceAll = () => {
    if (!onChange || !findQuery) return;
    const res = replaceAllMatches(content, findQuery, replaceQuery, caseSensitive);
    if (res.count > 0) onChange(res.updated);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 's' && onSave) {
      e.preventDefault();
      onSave();
      return;
    }
    if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setShowFind(true);
      return;
    }
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey && onUndo) {
      e.preventDefault();
      onUndo();
      return;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) && onRedo) {
      e.preventDefault();
      onRedo();
      return;
    }
    if (e.key === 'Tab' && onChange) {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? 0;
      const indent = lang === 'python' ? '    ' : '  ';
      onChange(ta.value.slice(0, start) + indent + ta.value.slice(end));
      requestAnimationFrame(() => {
        ta.setSelectionRange(start + indent.length, start + indent.length);
      });
    }
  };

  const resolvedSaveStatus: SaveStatusKind =
    saveStatus ||
    (readOnly ? 'read-only' : modified ? 'unsaved' : 'saved-memory');

  const fileName = filePath.split('/').pop() || filePath || 'Untitled';
  const CloseIcon = ACTION_ICONS.close;
  const HeaderFileIcon =
    category === 'json'
      ? ACTION_ICONS.jsonFile
      : category === 'code'
        ? ACTION_ICONS.codeFile
        : category === 'image'
          ? ACTION_ICONS.image
          : ACTION_ICONS.file;

  const expandHeight = isFullscreen || fillHeight;

  return (
    <div
      style={isFullscreen ? viewportStyle : undefined}
      className={`flex flex-col w-full min-w-0 overflow-hidden bg-white dark:bg-[#181b22] ${
        isFullscreen
          ? 'fixed inset-x-0 z-50 border-0 rounded-none h-[100dvh]'
          : fillHeight
            ? 'flex-1 min-h-0 rounded-none sm:rounded-b-xl border-0'
            : 'rounded-xl border border-slate-200 dark:border-[#2a2f3b]'
      }`}
    >
      {/* Unified Header */}
      {!hideHeader && (
        <div className="px-2.5 sm:px-3 py-1.5 sm:py-2 border-b border-slate-200 dark:border-[#2a2f3b] flex items-center justify-between gap-2 bg-white dark:bg-[#181b22] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <HeaderFileIcon className={`${ICON_SIZES.sm} text-slate-500 dark:text-[#9ca3af] shrink-0`} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-[#eceef2] truncate">
                  {fileName}
                </span>
                <span className="hidden sm:inline text-[11px] font-mono text-slate-400 dark:text-[#6b7280] shrink-0">
                  {lang}
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#848d9e] truncate">
                <span className="font-mono truncate">{locationLabel || filePath}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <SaveStatusIndicator status={resolvedSaveStatus} detail={saveStatusDetail} />
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#232833] cursor-pointer"
                aria-label="Close file"
              >
                <CloseIcon className={ICON_SIZES.sm} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unified Toolbar */}
      <UniversalToolbar
        mode={mode}
        allowEdit={isEditable}
        showPreview={category === 'markdown'}
        canUndo={canUndo}
        canRedo={canRedo}
        showFind={showFind}
        wordWrap={wordWrap}
        showLineNumbers={showLineNumbers}
        highlightSyntax={highlightSyntax}
        busy={busy}
        modified={modified}
        canSave={isEditable && Boolean(onSave)}
        canOpenFile={Boolean(onOpenFile)}
        canNewFile={Boolean(onNewFile)}
        canBack={Boolean(onBack)}
        canFormat={isEditable}
        canRevert={Boolean(onRevert)}
        canStaticCheck={Boolean(onStaticCheck)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={allowFullscreen ? () => setIsFullscreen((v) => !v) : undefined}
        onBack={onBack}
        onModeChange={handleModeChange}
        onOpenFile={onOpenFile}
        onNewFile={onNewFile}
        onSave={onSave}
        onSaveAs={handleSaveAs}
        onUndo={onUndo}
        onRedo={onRedo}
        onToggleFind={() => setShowFind((s) => !s)}
        onCopy={handleCopy}
        onSelectAll={handleSelectAll}
        onShare={onShare}
        onFormat={handleFormat}
        onToggleWrap={() => setWordWrap((v) => !v)}
        onToggleLineNumbers={() => setShowLineNumbers((v) => !v)}
        onToggleHighlight={() => setHighlightSyntax((v) => !v)}
        onRevert={onRevert}
        onStaticCheck={onStaticCheck}
        onExplainAi={onExplainAi ? () => onExplainAi(content, filePath) : undefined}
        onFixAi={onFixAi ? () => onFixAi(content, filePath) : undefined}
        onGenerateAi={onGenerateAi ? () => onGenerateAi(filePath) : undefined}
      />

      {/* Shared Find & Replace */}
      {showFind && (
        <UniversalSearchReplace
          findQuery={findQuery}
          replaceQuery={replaceQuery}
          caseSensitive={caseSensitive}
          matchCount={matches.length}
          activeMatchIdx={activeMatchIdx}
          canReplace={isEditable && mode === 'edit'}
          onFindChange={setFindQuery}
          onReplaceChange={setReplaceQuery}
          onToggleCase={() => setCaseSensitive((v) => !v)}
          onPrev={() => jumpToMatch(activeMatchIdx - 1)}
          onNext={() => jumpToMatch(activeMatchIdx + 1)}
          onReplaceCurrent={handleReplaceCurrent}
          onReplaceAll={handleReplaceAll}
          onClose={() => setShowFind(false)}
        />
      )}

      {truncated && (
        <div className="px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-300">
          Large file preview truncated in RAM ({formatBytes(byteSize)} total). Use chunked storage streaming for full inspection.
        </div>
      )}

      {errorMarkers.length > 0 && (
        <div className="px-3 py-1.5 bg-red-500/10 border-b border-red-500/25 flex flex-wrap items-center gap-2 text-[11px] text-red-700 dark:text-red-300 max-h-20 overflow-y-auto">
          <span className="font-mono font-semibold shrink-0 tabular-nums">
            {errorMarkers.filter((e) => e.severity === 'error').length} error(s),{' '}
            {errorMarkers.filter((e) => e.severity === 'warning').length} warning(s):
          </span>
          {errorMarkers.slice(0, 6).map((err, i) => (
            <button
              key={i}
              type="button"
              onClick={() => err.line && jumpToLine(err.line)}
              className="px-1.5 py-0.5 rounded bg-red-500/15 hover:bg-red-500/25 font-mono text-[10px] cursor-pointer"
              title={err.cause}
            >
              {err.line ? `L${err.line}: ` : ''}{err.title}
            </button>
          ))}
        </div>
      )}

      {/* Body: Unified Read / Preview / Edit */}
      <div
        className={`relative flex-1 min-h-0 min-w-0 overflow-auto ${
          expandHeight ? 'min-h-[180px]' : `${minHeightClass} ${maxHeightClass}`
        } bg-slate-50 dark:bg-[#0e1016]`}
      >
        {mode !== 'edit' || !isEditable ? (
          <FileTypeRenderer
            filePath={filePath}
            content={content}
            language={lang}
            category={category}
            wordWrap={wordWrap}
            showLineNumbers={showLineNumbers}
            highlightSyntax={highlightSyntax}
            imageUrl={imageUrl}
            errorLines={markersByLine}
            onCopyCode={() => onCopyNotify?.('Code block copied.')}
          />
        ) : (
          <div className={`relative flex w-full h-full ${expandHeight ? 'min-h-full' : minHeightClass} font-mono text-[12.5px] leading-[21px]`}>
            {showLineNumbers && (
              <div
                ref={gutterRef}
                aria-hidden="true"
                className="select-none shrink-0 w-12 py-3 px-2 text-right bg-slate-100/80 dark:bg-[#13161d] border-r border-slate-200 dark:border-[#20242e] text-slate-400 dark:text-[#5c6475] overflow-hidden tabular-nums"
              >
                {lines.map((_, idx) => {
                  const sev = markersByLine.get(idx + 1);
                  return (
                    <div
                      key={idx}
                      className={`h-[21px] flex items-center justify-end gap-1 ${
                        sev === 'error'
                          ? 'text-red-600 dark:text-red-400 font-semibold'
                          : sev === 'warning'
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : cursor.line === idx + 1
                              ? 'text-teal-700 dark:text-teal-300 font-semibold'
                              : ''
                      }`}
                    >
                      <span>{idx + 1}</span>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="relative flex-1 min-w-0 overflow-hidden">
              {highlightedLines && (
                <pre
                  ref={preRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 m-0 p-3 overflow-hidden whitespace-pre font-mono text-[12.5px] leading-[21px]"
                >
                  {highlightedLines.map((toks, li) => {
                    const sev = markersByLine.get(li + 1);
                    return (
                      <div
                        key={li}
                        className={`min-h-[21px] ${
                          sev === 'error'
                            ? 'bg-red-500/10'
                            : sev === 'warning'
                              ? 'bg-amber-500/10'
                              : cursor.line === li + 1
                                ? 'bg-slate-200/40 dark:bg-white/[0.03]'
                                : ''
                        }`}
                      >
                        {toks.length === 0
                          ? ' '
                          : toks.map((t, ti) => (
                              <span key={ti} className={SYNTAX_TOKEN_CLASSES[t.kind]}>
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
                onChange={(e) => onChange?.(e.target.value)}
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
                wrap={wordWrap ? 'soft' : 'off'}
                className={`w-full h-full ${expandHeight ? 'min-h-full' : minHeightClass} p-3 bg-transparent resize-none focus:outline-none overflow-auto font-mono text-[12.5px] leading-[21px] caret-teal-600 dark:caret-teal-400 selection:bg-teal-500/30 ${
                  wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                } ${
                  highlightedLines
                    ? 'text-transparent absolute inset-0'
                    : 'text-slate-900 dark:text-[#eceef2]'
                }`}
                placeholder="Write or paste content here…"
              />
            </div>
          </div>
        )}
      </div>

      {/* Unified Footer Status Bar */}
      <div className="px-2.5 sm:px-3 py-1 bg-slate-50 dark:bg-[#14171d] border-t border-slate-200 dark:border-[#2a2f3b] flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-slate-500 dark:text-[#848d9e] tabular-nums shrink-0">
        <div className="flex items-center gap-3">
          {mode === 'edit' && isEditable && (
            <span>Ln {cursor.line}, Col {cursor.col}</span>
          )}
          <span>{lines.length} lines</span>
          <span>{formatBytes(byteSize)}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="uppercase">{lang}</span>
          <span>{hasBom ? 'UTF-8 BOM' : 'UTF-8'}</span>
          {onToggleEol ? (
            <button
              type="button"
              onClick={onToggleEol}
              className="hover:text-teal-700 dark:hover:text-teal-300 cursor-pointer"
              title="Toggle line endings (preserved on save)"
            >
              {eol}
            </button>
          ) : (
            <span>{eol}</span>
          )}
          {mode === 'edit' && !highlightEnabled && byteSize > HIGHLIGHT_BYTE_LIMIT && (
            <span className="text-amber-700 dark:text-amber-400">Plain mode (large file)</span>
          )}
        </div>
      </div>
    </div>
  );
};
