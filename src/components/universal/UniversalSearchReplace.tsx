import React from 'react';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';

interface UniversalSearchReplaceProps {
  findQuery: string;
  replaceQuery: string;
  caseSensitive: boolean;
  matchCount: number;
  activeMatchIdx: number;
  canReplace: boolean;
  onFindChange: (value: string) => void;
  onReplaceChange: (value: string) => void;
  onToggleCase: () => void;
  onPrev: () => void;
  onNext: () => void;
  onReplaceCurrent: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export const UniversalSearchReplace: React.FC<UniversalSearchReplaceProps> = ({
  findQuery,
  replaceQuery,
  caseSensitive,
  matchCount,
  activeMatchIdx,
  canReplace,
  onFindChange,
  onReplaceChange,
  onToggleCase,
  onPrev,
  onNext,
  onReplaceCurrent,
  onReplaceAll,
  onClose,
}) => {
  const UpIcon = ACTION_ICONS.chevronUp;
  const DownIcon = ACTION_ICONS.chevronDown;
  const ReplaceIcon = ACTION_ICONS.replace;
  const CloseIcon = ACTION_ICONS.close;

  return (
    <div className="px-3 py-2 border-b border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#14171d] flex flex-wrap items-center gap-1.5 text-xs">
      <input
        type="text"
        value={findQuery}
        onChange={(e) => onFindChange(e.target.value)}
        placeholder="Find…"
        autoFocus
        className={`w-36 sm:w-44 px-2.5 py-1.5 font-mono text-xs ${UI_TOKENS.input}`}
      />
      <button
        type="button"
        onClick={onToggleCase}
        className={`px-2 py-1.5 font-mono text-[11px] rounded-md border cursor-pointer transition-colors ${
          caseSensitive
            ? 'border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300'
            : 'border-slate-200 dark:border-[#2a2f3b] text-slate-500 dark:text-[#9ca3af] hover:bg-slate-200/60 dark:hover:bg-[#232833]'
        }`}
        title="Match case"
      >
        Aa
      </button>
      <span className="font-mono text-[11px] text-slate-500 dark:text-[#9ca3af] min-w-[44px] text-center tabular-nums">
        {matchCount === 0 ? '0/0' : `${activeMatchIdx + 1}/${matchCount}`}
      </span>
      <button
        type="button"
        onClick={onPrev}
        disabled={matchCount === 0}
        className={UI_TOKENS.iconBtn}
        aria-label="Previous match"
      >
        <UpIcon className={ICON_SIZES.xs} />
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={matchCount === 0}
        className={UI_TOKENS.iconBtn}
        aria-label="Next match"
      >
        <DownIcon className={ICON_SIZES.xs} />
      </button>

      {canReplace && (
        <>
          <input
            type="text"
            value={replaceQuery}
            onChange={(e) => onReplaceChange(e.target.value)}
            placeholder="Replace…"
            className={`w-32 sm:w-40 px-2.5 py-1.5 font-mono text-xs ${UI_TOKENS.input}`}
          />
          <button
            type="button"
            onClick={onReplaceCurrent}
            disabled={matchCount === 0}
            className={UI_TOKENS.btnSecondary}
          >
            <ReplaceIcon className={ICON_SIZES.xs} />
            <span>Replace</span>
          </button>
          <button
            type="button"
            onClick={onReplaceAll}
            disabled={matchCount === 0}
            className={UI_TOKENS.btnSecondary}
          >
            <span>All</span>
          </button>
        </>
      )}

      <button
        type="button"
        onClick={onClose}
        className={`${UI_TOKENS.iconBtn} ml-auto`}
        aria-label="Close search bar"
      >
        <CloseIcon className={ICON_SIZES.xs} />
      </button>
    </div>
  );
};
