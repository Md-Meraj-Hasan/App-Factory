import React from 'react';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';

export type SaveStatusKind =
  | 'saved-verified'
  | 'saved-memory'
  | 'unsaved'
  | 'saving'
  | 'failed'
  | 'read-only';

interface SaveStatusIndicatorProps {
  status: SaveStatusKind;
  detail?: string;
}

export const SaveStatusIndicator: React.FC<SaveStatusIndicatorProps> = ({ status, detail }) => {
  const config: Record<
    SaveStatusKind,
    { label: string; color: string; icon: React.ComponentType<{ className?: string }>; spin?: boolean }
  > = {
    'saved-verified': {
      label: 'Saved & verified',
      color: UI_TOKENS.stateSuccess,
      icon: ACTION_ICONS.success,
    },
    'saved-memory': {
      label: 'Saved in project',
      color: UI_TOKENS.textMuted,
      icon: ACTION_ICONS.check,
    },
    unsaved: {
      label: 'Unsaved changes',
      color: UI_TOKENS.stateWarning,
      icon: ACTION_ICONS.warning,
    },
    saving: {
      label: 'Saving…',
      color: UI_TOKENS.stateAccent,
      icon: ACTION_ICONS.loading,
      spin: true,
    },
    failed: {
      label: 'Save failed',
      color: UI_TOKENS.stateError,
      icon: ACTION_ICONS.error,
    },
    'read-only': {
      label: 'Read-only',
      color: UI_TOKENS.textMuted,
      icon: ACTION_ICONS.readOnly,
    },
  };

  const entry = config[status];
  const Icon = entry.icon;

  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${entry.color}`}
      title={detail || entry.label}
    >
      <Icon className={`${ICON_SIZES.xs} shrink-0 ${entry.spin ? 'animate-spin' : ''}`} />
      <span>{detail || entry.label}</span>
    </span>
  );
};
