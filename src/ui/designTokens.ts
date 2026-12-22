/**
 * Central design tokens for Nice App Factory.
 * Every module, Universal Editor, Chat UI, and Settings panel shares these
 * spacing, radius, typography, and semantic surface classes so Light and Dark
 * themes remain visually unified.
 */
export const UI_TOKENS = {
  // Primary surfaces (paired for Light & Dark themes)
  canvas: 'bg-[#f8fafc] dark:bg-[#111318] text-slate-900 dark:text-[#eceef2]',
  surface: 'bg-white dark:bg-[#181b22] border border-slate-200 dark:border-[#2a2f3b] text-slate-900 dark:text-[#eceef2]',
  surfaceMuted: 'bg-slate-100 dark:bg-[#20242d] text-slate-700 dark:text-[#b4bac6]',
  sidebar: 'bg-[#f4f5f7] dark:bg-[#0d0f13] border-r border-slate-200 dark:border-[#2a2f3b]',
  header: 'bg-white/95 dark:bg-[#111318]/95 backdrop-blur border-b border-slate-200 dark:border-[#2a2f3b]',
  divider: 'border-slate-200 dark:border-[#2a2f3b]',

  // Typography
  textPrimary: 'text-slate-900 dark:text-[#eceef2]',
  textSecondary: 'text-slate-600 dark:text-[#b4bac6]',
  textMuted: 'text-slate-500 dark:text-[#848d9e]',

  // Controls (consistent radius, neutral base, restrained teal accent)
  btnPrimary:
    'inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 dark:bg-teal-600 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60',
  btnSecondary:
    'inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/50',
  btnGhost:
    'inline-flex items-center justify-center gap-1.5 rounded-lg text-slate-600 dark:text-[#9ca3af] hover:bg-slate-200/70 dark:hover:bg-[#232833] hover:text-slate-900 dark:hover:text-white transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/50',
  btnDanger:
    'inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer',

  // Icon button (touch-safe 36-40px)
  iconBtn:
    'min-h-[34px] min-w-[34px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-[#9ca3af] hover:bg-slate-200/70 dark:hover:bg-[#232833] hover:text-slate-900 dark:hover:text-white transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/50',
  iconBtnActive:
    'bg-teal-500/15 text-teal-700 dark:text-teal-300 hover:bg-teal-500/20',

  // Inputs
  input:
    'rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#111318] text-slate-900 dark:text-[#eceef2] placeholder:text-slate-400 dark:placeholder:text-[#6b7280] focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500',

  // Semantic states (always paired with explicit text/icon, never hue-only)
  stateSuccess: 'text-emerald-700 dark:text-emerald-400',
  stateWarning: 'text-amber-700 dark:text-amber-400',
  stateError: 'text-red-700 dark:text-red-400',
  stateAccent: 'text-teal-700 dark:text-teal-400',
} as const;

export const ICON_SIZES = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
} as const;

export type ThemePreference = 'light' | 'dark' | 'system';

export function resolveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}
