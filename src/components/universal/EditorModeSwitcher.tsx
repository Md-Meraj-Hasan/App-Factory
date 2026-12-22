import React from 'react';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES } from '../../ui/designTokens';

export type EditorViewMode = 'read' | 'edit' | 'preview';

interface EditorModeSwitcherProps {
  mode: EditorViewMode;
  onChange: (mode: EditorViewMode) => void;
  allowEdit: boolean;
  showPreview?: boolean;
}

export const EditorModeSwitcher: React.FC<EditorModeSwitcherProps> = ({
  mode,
  onChange,
  allowEdit,
  showPreview = false,
}) => {
  const ReadIcon = ACTION_ICONS.read;
  const EditIcon = ACTION_ICONS.edit;

  const btnClass = (active: boolean) =>
    `inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
      active
        ? 'bg-white dark:bg-[#111318] text-slate-900 dark:text-[#eceef2] shadow-sm'
        : 'text-slate-600 dark:text-[#9ca3af] hover:text-slate-900 dark:hover:text-white'
    }`;

  return (
    <div
      role="tablist"
      aria-label="Editor mode"
      className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-200/75 dark:bg-[#20242d] shrink-0"
    >
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'read'}
        onClick={() => onChange('read')}
        className={btnClass(mode === 'read')}
      >
        <ReadIcon className={ICON_SIZES.xs} />
        <span>Read</span>
      </button>
      {showPreview && (
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'preview'}
          onClick={() => onChange('preview')}
          className={btnClass(mode === 'preview')}
        >
          <span>Preview</span>
        </button>
      )}
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'edit'}
        disabled={!allowEdit}
        onClick={() => onChange('edit')}
        title={allowEdit ? 'Switch to Edit mode' : 'Editing unavailable (read-only file or missing write permission)'}
        className={btnClass(mode === 'edit')}
      >
        <EditIcon className={ICON_SIZES.xs} />
        <span>Edit</span>
      </button>
    </div>
  );
};
