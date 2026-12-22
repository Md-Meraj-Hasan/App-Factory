import React from 'react';
import { StaticIssueFinding } from '../../services/workspaceDiff';
import { UniversalEditor } from '../universal';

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

/**
 * Thin compatibility wrapper delegating directly to UniversalEditor so
 * ProgrammingWorkspaceView shares the exact same header, toolbar, icons,
 * syntax highlighting, search/replace, and Read/Edit modes as the rest of Nice App Factory.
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
  return (
    <UniversalEditor
      filePath={filePath}
      content={content}
      initialMode="edit"
      modified={modified}
      saveStatus={busy ? 'saving' : modified ? 'unsaved' : 'saved-memory'}
      hasBom={hasBom}
      eol={eol}
      sizeBytes={sizeBytes}
      truncated={truncated}
      canUndo={canUndo}
      canRedo={canRedo}
      busy={busy}
      minHeightClass="min-h-[420px]"
      maxHeightClass="max-h-[600px]"
      errorMarkers={errorMarkers}
      onChange={onChange}
      onSelectionChange={onSelectionChange}
      onToggleEol={onToggleEol}
      onUndo={onUndo}
      onRedo={onRedo}
      onSave={onSave}
      onRevert={onRevert}
      onStaticCheck={onStaticCheck}
    />
  );
};
