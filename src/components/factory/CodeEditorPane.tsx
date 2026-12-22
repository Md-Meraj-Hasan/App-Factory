import React from 'react';
import { StaticIssueFinding } from '../../services/workspaceDiff';
import { SaveStatusKind, UniversalEditor } from '../universal';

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
  fillHeight?: boolean;
  saveStatus?: SaveStatusKind;
  onChange: (nextValue: string) => void;
  onSelectionChange: (selected: string) => void;
  onToggleEol: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onSaveAs?: () => void;
  onOpenFile?: () => void;
  onNewFile?: () => void;
  onRevert: () => void;
  onStaticCheck: () => void;
  onCopyNotify?: (msg: string) => void;
  errorMarkers?: StaticIssueFinding[];
}

/**
 * Thin compatibility wrapper delegating directly to UniversalEditor so
 * ProgrammingWorkspaceView shares the exact same header, toolbar, icons,
 * syntax highlighting, search/replace, fullscreen mode, and Read/Edit modes
 * as the rest of Nice App Factory.
 */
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
  fillHeight = true,
  saveStatus,
  onChange,
  onSelectionChange,
  onToggleEol,
  onUndo,
  onRedo,
  onSave,
  onSaveAs,
  onOpenFile,
  onNewFile,
  onRevert,
  onStaticCheck,
  onCopyNotify,
  errorMarkers = [],
}) => {
  return (
    <UniversalEditor
      filePath={filePath}
      content={content}
      initialMode="edit"
      modified={modified}
      saveStatus={saveStatus || (busy ? 'saving' : modified ? 'unsaved' : 'saved-memory')}
      hasBom={hasBom}
      eol={eol}
      sizeBytes={sizeBytes}
      truncated={truncated}
      canUndo={canUndo}
      canRedo={canRedo}
      busy={busy}
      fillHeight={fillHeight}
      allowFullscreen
      minHeightClass="min-h-[300px]"
      maxHeightClass="max-h-none"
      errorMarkers={errorMarkers}
      onChange={onChange}
      onSelectionChange={onSelectionChange}
      onToggleEol={onToggleEol}
      onUndo={onUndo}
      onRedo={onRedo}
      onSave={onSave}
      onSaveAs={onSaveAs}
      onOpenFile={onOpenFile}
      onNewFile={onNewFile}
      onRevert={onRevert}
      onStaticCheck={onStaticCheck}
      onCopyNotify={onCopyNotify}
    />
  );
};
