import React, { useState } from 'react';
import { AI_MODE_OPTIONS, AppSettings, ChatAiMode } from '../../services/chatStore';
import { isNativeApk } from '../../services/aiClient';
import { ThemePreference, UI_TOKENS, ICON_SIZES } from '../../ui/designTokens';
import { ACTION_ICONS } from '../../ui/iconRegistry';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClearChats: () => void;
  onOpenSection: (section: 'ai-providers' | 'file-manager' | 'github-center') => void;
  onNotify: (msg: string) => void;
}

type SettingsSection = 'general' | 'appearance' | 'workspace' | 'permissions' | 'notifications' | 'privacy' | 'about';

const SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'workspace', label: 'Workspace Preferences' },
  { id: 'permissions', label: 'Permissions & Links' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'privacy', label: 'Data & Privacy' },
  { id: 'about', label: 'About' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onClearChats,
  onOpenSection,
}) => {
  const [section, setSection] = useState<SettingsSection>('general');
  const [confirmClearChats, setConfirmClearChats] = useState(false);

  const DarkIcon = ACTION_ICONS.themeDark;
  const LightIcon = ACTION_ICONS.themeLight;
  const SystemIcon = ACTION_ICONS.themeSystem;
  const TrashIcon = ACTION_ICONS.delete;
  const ArrowRightIcon = ACTION_ICONS.arrowRight;
  const runningInApk = isNativeApk();

  return (
    <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-5">
      {/* Settings Navigation */}
      <nav className={`md:col-span-3 rounded-xl p-2 flex md:flex-col gap-1 overflow-x-auto no-scrollbar md:overflow-visible h-fit ${UI_TOKENS.surface}`}>
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={`px-3 py-2 text-left text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              section === s.id
                ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-100 dark:hover:bg-[#232833]'
            }`}
          >
            {s.label}
          </button>
        ))}
      </nav>

      {/* Active Section */}
      <div className="md:col-span-9 space-y-5">
        {section === 'general' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">General</h2>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <div>
                <div className="font-medium">Send message on Enter</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Use Shift+Enter to insert a new line in AI Chat.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.sendOnEnter}
                onChange={(e) => onUpdateSettings({ sendOnEnter: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
            <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-[#2a2f3b]">
              <div className="text-xs font-medium">Default AI Chat Mode</div>
              <select
                value={settings.defaultAiMode}
                onChange={(e) => onUpdateSettings({ defaultAiMode: e.target.value as ChatAiMode })}
                className={`w-full sm:w-80 px-3 py-2 text-xs ${UI_TOKENS.input}`}
              >
                {AI_MODE_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} — {m.description}
                  </option>
                ))}
              </select>
            </div>
          </section>
        )}

        {section === 'appearance' && (
          <section className={`rounded-xl p-5 space-y-5 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">Appearance</h2>
            <div className="space-y-2">
              <div className="text-xs font-medium">Theme</div>
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#20242d] max-w-full">
                {(
                  [
                    { id: 'light', label: 'Light', icon: LightIcon },
                    { id: 'dark', label: 'Dark', icon: DarkIcon },
                    { id: 'system', label: 'System', icon: SystemIcon },
                  ] as Array<{ id: ThemePreference; label: string; icon: React.ComponentType<{ className?: string }> }>
                ).map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onUpdateSettings({ theme: t.id })}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer ${
                        settings.theme === t.id
                          ? 'bg-white dark:bg-[#111318] text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-[#9ca3af]'
                      }`}
                    >
                      <Icon className={ICON_SIZES.xs} />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="flex items-center justify-between gap-4 pt-3 border-t border-slate-200 dark:border-[#2a2f3b] text-sm cursor-pointer">
              <div>
                <div className="font-medium">Compact mode</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Slightly tighter typography and padding for smaller screens.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.compactMode}
                onChange={(e) => onUpdateSettings({ compactMode: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
          </section>
        )}

        {section === 'workspace' && (
          <section className={`rounded-xl p-5 space-y-3 text-xs ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">Workspace Preferences</h2>
            <p className="text-slate-500 dark:text-[#848d9e]">
              All open workspace files, edits, undo history, and diffs stay preserved in shared memory while switching between Programming Workspace, File Manager, Developer Tools, and GitHub &amp; Build Center.
            </p>
            <p className="text-slate-500 dark:text-[#848d9e]">
              Automatic build repair attempts are capped at <strong>3 attempts per session</strong> to avoid repeated ineffective patches.
            </p>
          </section>
        )}

        {section === 'permissions' && (
          <section className={`rounded-xl p-5 space-y-3 text-xs ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">Dedicated Configuration Sections</h2>
            <p className="text-slate-500 dark:text-[#848d9e]">
              To keep Settings focused and avoid duplicated controls, manage external integrations in their dedicated top-level pages:
            </p>
            <div className="divide-y divide-slate-200 dark:divide-[#2a2f3b] pt-1">
              {[
                {
                  id: 'ai-providers' as const,
                  title: 'AI Providers',
                  desc: 'Gemini, DeepSeek, OpenAI, OpenRouter, Groq, fallback routing, usage stats, and offline Ollama/llama.cpp.',
                },
                {
                  id: 'file-manager' as const,
                  title: 'File Manager',
                  desc: runningInApk
                    ? 'Android SAF folder permissions, read/write verification, importing, and exporting.'
                    : 'Workspace folder access, browser file permissions, importing, and exporting.',
                },
                {
                  id: 'github-center' as const,
                  title: 'GitHub & Build Center',
                  desc: 'GitHub OAuth sign-in, repository selection, Actions build history, APK artifacts, and logs.',
                },
              ].map((link) => (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => onOpenSection(link.id)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:text-teal-600 dark:hover:text-teal-400 cursor-pointer"
                >
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-[#eceef2]">{link.title}</div>
                    <div className="text-slate-500 dark:text-[#848d9e] mt-0.5">{link.desc}</div>
                  </div>
                  <ArrowRightIcon className={`${ICON_SIZES.sm} shrink-0`} />
                </button>
              ))}
            </div>
          </section>
        )}

        {section === 'notifications' && (
          <section className={`rounded-xl p-5 space-y-3 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">Notifications</h2>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <div>
                <div className="font-medium">Show in-app toast notices</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Displays save confirmations, build status alerts, and permission warnings.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.notificationsEnabled}
                onChange={(e) => onUpdateSettings({ notificationsEnabled: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
          </section>
        )}

        {section === 'privacy' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold">Data &amp; Privacy</h2>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <div>
                <div className="font-medium">Auto-delete temporary attachments</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Removes temporary screenshots and uploads when sessions end or expire.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoCleanupTempFiles}
                onChange={(e) => onUpdateSettings({ autoCleanupTempFiles: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
            <div className="pt-3 border-t border-slate-200 dark:border-[#2a2f3b] space-y-2">
              {!confirmClearChats ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearChats(true)}
                  className={UI_TOKENS.btnDanger}
                >
                  <TrashIcon className={ICON_SIZES.xs} />
                  <span>Clear all chat history</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-red-600 dark:text-red-400">Delete all saved conversations?</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearChats();
                      setConfirmClearChats(false);
                    }}
                    className={UI_TOKENS.btnDanger}
                  >
                    Confirm delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearChats(false)}
                    className={UI_TOKENS.btnSecondary}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {section === 'about' && (
          <section className={`rounded-xl p-5 space-y-2 text-xs ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">About Nice App Factory</h2>
            <p className="text-slate-600 dark:text-[#9ca3af]">
              Android APK Generator &amp; AI Development Platform organized into focused sections with a shared workspace, unified Universal Editor, multi-provider server routing, and GitHub Actions cloud builds.
            </p>
            <div className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] pt-2">
              Package ID: com.niceappfactory.studio · Web &amp; Capacitor 8 Android
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
