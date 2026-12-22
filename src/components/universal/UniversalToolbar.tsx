import React from 'react';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { EditorModeSwitcher, EditorViewMode } from './EditorModeSwitcher';
import { ContextMenuItem, UnifiedContextMenu } from './UnifiedContextMenu';

interface UniversalToolbarProps {
  mode: EditorViewMode;
  allowEdit: boolean;
  showPreview: boolean;
  canUndo: boolean;
  canRedo: boolean;
  showFind: boolean;
  wordWrap: boolean;
  showLineNumbers: boolean;
  highlightSyntax: boolean;
  busy?: boolean;
  modified?: boolean;
  canSave: boolean;
  canOpenFile?: boolean;
  canNewFile?: boolean;
  canBack?: boolean;
  canFormat?: boolean;
  canRevert?: boolean;
  canStaticCheck?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onBack?: () => void;
  onModeChange: (mode: EditorViewMode) => void;
  onOpenFile?: () => void;
  onNewFile?: () => void;
  onSave?: () => void;
  onSaveAs?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onToggleFind: () => void;
  onCopy: () => void;
  onSelectAll: () => void;
  onShare?: () => void;
  onFormat?: () => void;
  onToggleWrap: () => void;
  onToggleLineNumbers: () => void;
  onToggleHighlight: () => void;
  onRevert?: () => void;
  onStaticCheck?: () => void;
  onExplainAi?: () => void;
  onFixAi?: () => void;
  onGenerateAi?: () => void;
}

export const UniversalToolbar: React.FC<UniversalToolbarProps> = ({
  mode,
  allowEdit,
  showPreview,
  canUndo,
  canRedo,
  showFind,
  wordWrap,
  showLineNumbers,
  highlightSyntax,
  busy = false,
  modified = false,
  canSave,
  canOpenFile = false,
  canNewFile = false,
  canBack = false,
  canFormat = false,
  canRevert = false,
  canStaticCheck = false,
  isFullscreen = false,
  onToggleFullscreen,
  onBack,
  onModeChange,
  onOpenFile,
  onNewFile,
  onSave,
  onSaveAs,
  onUndo,
  onRedo,
  onToggleFind,
  onCopy,
  onSelectAll,
  onShare,
  onFormat,
  onToggleWrap,
  onToggleLineNumbers,
  onToggleHighlight,
  onRevert,
  onStaticCheck,
  onExplainAi,
  onFixAi,
  onGenerateAi,
}) => {
  const BackIcon = ACTION_ICONS.back;
  const UndoIcon = ACTION_ICONS.undo;
  const RedoIcon = ACTION_ICONS.redo;
  const SearchIcon = ACTION_ICONS.search;
  const SaveIcon = ACTION_ICONS.save;
  const CopyIcon = ACTION_ICONS.copy;
  const OpenIcon = ACTION_ICONS.open;
  const NewIcon = ACTION_ICONS.newFile;
  const FullscreenIcon = isFullscreen ? ACTION_ICONS.exitFullscreen : ACTION_ICONS.fullscreen;

  const menuItems: ContextMenuItem[] = [];
  if (canOpenFile && onOpenFile) {
    menuItems.push({ id: 'open', label: 'Open file…', icon: 'open', onClick: onOpenFile });
  }
  if (canNewFile && onNewFile) {
    menuItems.push({ id: 'new', label: 'New file', icon: 'newFile', onClick: onNewFile });
  }
  if (onSaveAs) {
    menuItems.push({ id: 'save-as', label: 'Save As…', icon: 'saveAs', onClick: onSaveAs });
  }
  if (onToggleFullscreen) {
    menuItems.push({
      id: 'fullscreen',
      label: isFullscreen ? 'Exit full screen' : 'Full screen editor',
      icon: isFullscreen ? 'exitFullscreen' : 'fullscreen',
      onClick: onToggleFullscreen,
    });
  }
  menuItems.push({
    id: 'select-all',
    label: 'Select all',
    icon: 'selectAll',
    onClick: onSelectAll,
  });
  menuItems.push({ id: 'copy', label: 'Copy content', icon: 'copy', onClick: onCopy });
  if (onShare) {
    menuItems.push({ id: 'share', label: 'Share', icon: 'share', onClick: onShare });
  }
  if (canFormat && onFormat) {
    menuItems.push({
      id: 'format',
      label: 'Format document',
      icon: 'format',
      onClick: onFormat,
      disabled: !allowEdit,
      disabledReason: 'Read-only document cannot be formatted',
      dividerBefore: true,
    });
  }
  if (canStaticCheck && onStaticCheck) {
    menuItems.push({
      id: 'check',
      label: 'Run code check',
      icon: 'security',
      onClick: onStaticCheck,
    });
  }
  if (canRevert && onRevert) {
    menuItems.push({
      id: 'revert',
      label: 'Revert unsaved changes',
      icon: 'revert',
      onClick: onRevert,
      disabled: !modified,
      danger: true,
    });
  }
  menuItems.push({
    id: 'wrap',
    label: wordWrap ? 'Word wrap: On' : 'Word wrap: Off',
    icon: 'wrap',
    onClick: onToggleWrap,
    dividerBefore: true,
  });
  menuItems.push({
    id: 'lines',
    label: showLineNumbers ? 'Line numbers: On' : 'Line numbers: Off',
    icon: 'lineNumbers',
    onClick: onToggleLineNumbers,
  });
  menuItems.push({
    id: 'highlight',
    label: highlightSyntax ? 'Syntax highlight: On' : 'Syntax highlight: Off',
    icon: 'code',
    onClick: onToggleHighlight,
  });
  if (onExplainAi) {
    menuItems.push({
      id: 'explain-ai',
      label: 'Explain with AI',
      icon: 'explain',
      onClick: onExplainAi,
      dividerBefore: true,
    });
  }
  if (onFixAi) {
    menuItems.push({
      id: 'fix-ai',
      label: 'Fix with AI',
      icon: 'fix',
      onClick: onFixAi,
    });
  }
  if (onGenerateAi) {
    menuItems.push({
      id: 'gen-ai',
      label: 'Generate code with AI',
      icon: 'aiSpark',
      onClick: onGenerateAi,
    });
  }

  return (
    <div className="px-2 sm:px-3 py-1 border-b border-slate-200 dark:border-[#2a2f3b] bg-slate-50/90 dark:bg-[#14171d] flex items-center justify-between gap-1.5 overflow-x-auto no-scrollbar shrink-0">
      {/* Left group */}
      <div className="flex items-center gap-1 shrink-0">
        {canBack && onBack && (
          <button
            type="button"
            onClick={onBack}
            className={UI_TOKENS.iconBtn}
            title="Back"
            aria-label="Back"
          >
            <BackIcon className={ICON_SIZES.sm} />
          </button>
        )}
        <EditorModeSwitcher
          mode={mode}
          allowEdit={allowEdit}
          showPreview={showPreview}
          onChange={onModeChange}
        />
        {canOpenFile && onOpenFile && (
          <button
            type="button"
            onClick={onOpenFile}
            className={`${UI_TOKENS.iconBtn} hidden md:inline-flex`}
            title="Open file"
            aria-label="Open file"
          >
            <OpenIcon className={ICON_SIZES.xs} />
          </button>
        )}
        {canNewFile && onNewFile && (
          <button
            type="button"
            onClick={onNewFile}
            className={`${UI_TOKENS.iconBtn} hidden md:inline-flex`}
            title="New file"
            aria-label="New file"
          >
            <NewIcon className={ICON_SIZES.xs} />
          </button>
        )}
      </div>

      {/* Right group */}
      <div className="flex items-center gap-1 shrink-0">
        {mode === 'edit' && onUndo && (
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className={UI_TOKENS.iconBtn}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <UndoIcon className={ICON_SIZES.xs} />
          </button>
        )}
        {mode === 'edit' && onRedo && (
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className={UI_TOKENS.iconBtn}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <RedoIcon className={ICON_SIZES.xs} />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleFind}
          className={`${UI_TOKENS.iconBtn} ${showFind ? UI_TOKENS.iconBtnActive : ''}`}
          title="Find & Replace (Ctrl+F)"
          aria-label="Find and Replace"
        >
          <SearchIcon className={ICON_SIZES.xs} />
        </button>
        <button
          type="button"
          onClick={onCopy}
          className={`${UI_TOKENS.iconBtn} hidden sm:inline-flex`}
          title="Copy content"
          aria-label="Copy content"
        >
          <CopyIcon className={ICON_SIZES.xs} />
        </button>
        {onToggleFullscreen && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            className={`${UI_TOKENS.iconBtn} ${isFullscreen ? UI_TOKENS.iconBtnActive : ''}`}
            title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen editor'}
            aria-label={isFullscreen ? 'Exit full screen' : 'Full screen editor'}
          >
            <FullscreenIcon className={ICON_SIZES.xs} />
          </button>
        )}
        {canSave && onSave && (
          <button
            type="button"
            onClick={onSave}
            disabled={busy}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
            title="Save file (Ctrl+S)"
            aria-label="Save file"
          >
            <SaveIcon className={ICON_SIZES.xs} />
            <span className="hidden sm:inline">Save</span>
          </button>
        )}
        <UnifiedContextMenu items={menuItems} triggerLabel="More editor options" />
      </div>
    </div>
  );
};
