import React, { useEffect, useRef, useState } from 'react';
import { ACTION_ICONS, ActionIconName } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ActionIconName;
  onClick: () => void;
  disabled?: boolean;
  disabledReason?: string;
  danger?: boolean;
  dividerBefore?: boolean;
}

interface UnifiedContextMenuProps {
  items: ContextMenuItem[];
  triggerLabel?: string;
  align?: 'left' | 'right';
}

export const UnifiedContextMenu: React.FC<UnifiedContextMenuProps> = ({
  items,
  triggerLabel = 'More options',
  align = 'right',
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const MoreIcon = ACTION_ICONS.more;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={triggerLabel}
        aria-expanded={open}
        className={`${UI_TOKENS.iconBtn} ${open ? UI_TOKENS.iconBtnActive : ''}`}
      >
        <MoreIcon className={ICON_SIZES.sm} />
      </button>
      {open && (
        <div
          role="menu"
          className={`absolute z-40 mt-1.5 w-52 rounded-xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#1e222b] shadow-lg py-1.5 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {items.map((item) => {
            const Icon = item.icon ? ACTION_ICONS[item.icon] : null;
            return (
              <React.Fragment key={item.id}>
                {item.dividerBefore && (
                  <div className="my-1 border-t border-slate-200 dark:border-[#2a2f3b]" />
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  title={item.disabled ? item.disabledReason || item.label : item.label}
                  onClick={() => {
                    if (item.disabled) return;
                    setOpen(false);
                    item.onClick();
                  }}
                  className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                    item.danger
                      ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10'
                      : 'text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#2a2f3b]'
                  }`}
                >
                  {Icon && <Icon className={`${ICON_SIZES.xs} shrink-0`} />}
                  <span className="truncate">{item.label}</span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
};
