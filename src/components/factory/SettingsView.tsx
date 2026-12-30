import React, { useState } from 'react';
import { AI_MODE_OPTIONS, AppSettings, ChatAiMode } from '../../services/chatStore';
import { ThemePreference, UI_TOKENS, ICON_SIZES } from '../../ui/designTokens';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { getApiJson, postAiJson } from '../../services/aiClient';

interface SettingsViewProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClearChats: () => void;
  onOpenSection: (section: 'github-center' | 'apps') => void;
  onNotify: (msg: string) => void;
}

type SettingsSection = 'general' | 'providers' | 'appearance' | 'privacy' | 'about';

type ProviderId = 'openai' | 'gemini' | 'deepseek';
type ProviderStatus = { id: string; name: string; configured: boolean; defaultModel: string; description: string; usage: { lastStatus: 'untested' | 'ok' | 'error'; lastLatencyMs: number | null; lastError: string | null } };
type ProviderSnapshot = { providers: ProviderStatus[]; preferences: { primaryProvider: string; backupProvider: string; autoFallback: boolean }; securityNote: string };

const SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: 'APK Agent' },
  { id: 'providers', label: 'AI Providers' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'privacy', label: 'Privacy & Data' },
  { id: 'about', label: 'About' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateSettings,
  onClearChats,
  onOpenSection,
  onNotify,
}) => {
  const [section, setSection] = useState<SettingsSection>('general');
  const [confirmClearChats, setConfirmClearChats] = useState(false);
  const [providerSnapshot, setProviderSnapshot] = useState<ProviderSnapshot | null>(null);
  const [providerLoading, setProviderLoading] = useState(false);
  const [providerSaving, setProviderSaving] = useState(false);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [providerError, setProviderError] = useState('');

  const loadProviders = async () => {
    setProviderLoading(true);
    setProviderError('');
    const result = await getApiJson<ProviderSnapshot>('/api/ai/providers');
    if (result.ok) setProviderSnapshot(result.data);
    else setProviderError(result.fallbackToLocal ? result.reason : result.error);
    setProviderLoading(false);
  };

  const saveProviderPreferences = async (patch: Partial<ProviderSnapshot['preferences']>) => {
    if (!providerSnapshot) return;
    setProviderSaving(true);
    setProviderError('');
    const result = await postAiJson<ProviderSnapshot & { ok: boolean }>('/api/ai/providers/preferences', { ...providerSnapshot.preferences, ...patch });
    if (result.ok) {
      setProviderSnapshot(result.data);
      onNotify('AI provider preferences saved on server.');
    } else setProviderError(result.fallbackToLocal ? result.reason : result.error);
    setProviderSaving(false);
  };

  const testProvider = async (providerId: ProviderId) => {
    setTestingProvider(providerId);
    setProviderError('');
    const result = await postAiJson<{ ok: boolean; message?: string; error?: string; snapshot?: ProviderSnapshot }>('/api/ai/providers/test', { providerId }, 60000);
    if (result.ok) {
      if (result.data.snapshot) setProviderSnapshot(result.data.snapshot);
      onNotify(result.data.message || (result.data.ok ? 'Provider connection successful.' : 'Provider test failed.'));
      if (!result.data.ok) setProviderError(result.data.error || result.data.message || 'Connection test failed.');
    } else setProviderError(result.fallbackToLocal ? result.reason : result.error);
    setTestingProvider(null);
  };

  const DarkIcon = ACTION_ICONS.themeDark;
  const LightIcon = ACTION_ICONS.themeLight;
  const SystemIcon = ACTION_ICONS.themeSystem;
  const TrashIcon = ACTION_ICONS.delete;
  const ArrowRightIcon = ACTION_ICONS.arrowRight;

  return (
    <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-12 gap-5">
      <nav className={`md:col-span-3 rounded-xl p-2 flex md:flex-col gap-1 overflow-x-auto no-scrollbar md:overflow-visible h-fit ${UI_TOKENS.surface}`}>
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => { setSection(s.id); if (s.id === 'providers' && !providerSnapshot) void loadProviders(); }}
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

      <div className="md:col-span-9 space-y-5">
        {section === 'general' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">
              APK Agent Preferences
            </h2>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <div>
                <div className="font-medium">Send message on Enter</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Use Shift+Enter for a new line inside the APK Agent prompt box.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.sendOnEnter}
                onChange={(e) => onUpdateSettings({ sendOnEnter: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
            <label className="flex items-center justify-between gap-4 pt-3 border-t border-slate-200 dark:border-[#2a2f3b] text-sm cursor-pointer">
              <div>
                <div className="font-medium">In-app notifications</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Show confirmation alerts when APKs are created, updated, fixed, or exported.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.notificationsEnabled}
                onChange={(e) => onUpdateSettings({ notificationsEnabled: e.target.checked })}
                className="w-4 h-4 accent-teal-600"
              />
            </label>
            <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-[#2a2f3b]">
              <div className="text-xs font-medium">Default APK Agent Mode</div>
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
            <div className="pt-3 border-t border-slate-200 dark:border-[#2a2f3b] divide-y divide-slate-200 dark:divide-[#2a2f3b] text-xs">
              <button
                type="button"
                onClick={() => onOpenSection('apps')}
                className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:text-teal-600 dark:hover:text-teal-400 cursor-pointer"
              >
                <div>
                  <div className="font-semibold text-slate-900 dark:text-[#eceef2]">My APKs</div>
                  <div className="text-slate-500 dark:text-[#848d9e]">
                    Manage, backup, export ZIP, or switch between your APK projects.
                  </div>
                </div>
                <ArrowRightIcon className={`${ICON_SIZES.sm} shrink-0`} />
              </button>
              <button
                type="button"
                onClick={() => onOpenSection('github-center')}
                className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:text-teal-600 dark:hover:text-teal-400 cursor-pointer"
              >
                <div>
                  <div className="font-semibold text-slate-900 dark:text-[#eceef2]">Build &amp; GitHub</div>
                  <div className="text-slate-500 dark:text-[#848d9e]">
                    Connect GitHub to trigger Play-Protect-safe cloud APK builds.
                  </div>
                </div>
                <ArrowRightIcon className={`${ICON_SIZES.sm} shrink-0`} />
              </button>
            </div>
          </section>
        )}

        {section === 'providers' && (
          <section className={`rounded-xl p-4 sm:p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <div className="flex items-center justify-between gap-3">
              <div><h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">AI Provider Connections</h2><p className="text-xs text-slate-500 dark:text-[#848d9e]">Manage server-side API connections and fallback order.</p></div>
              <button type="button" onClick={() => void loadProviders()} disabled={providerLoading} className={UI_TOKENS.btnSecondary}>{providerLoading ? 'Refreshing…' : 'Refresh'}</button>
            </div>
            {providerLoading && !providerSnapshot && <p className="text-xs text-slate-500">Connecting to App-Factory server…</p>}
            {providerError && <div className="rounded-lg border border-red-300/60 bg-red-500/5 p-3 text-xs text-red-600 dark:text-red-400">{providerError}</div>}
            {providerSnapshot && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(['openai', 'gemini', 'deepseek'] as ProviderId[]).map((id) => {
                    const provider = providerSnapshot.providers.find((item) => item.id === id);
                    if (!provider) return null;
                    const status = provider.usage.lastStatus;
                    return <div key={id} className="rounded-lg border border-slate-200 dark:border-[#303642] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{provider.name}</span><span className={`text-[10px] font-semibold ${provider.configured ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>{provider.configured ? 'KEY CONFIGURED' : 'KEY MISSING'}</span></div>
                      <p className="text-[11px] text-slate-500 dark:text-[#848d9e]">{provider.defaultModel}</p>
                      <p className="text-[11px] text-slate-500 dark:text-[#848d9e]">{status === 'ok' ? `Connected · ${provider.usage.lastLatencyMs ?? 0} ms` : status === 'error' ? `Test failed: ${provider.usage.lastError || 'Unknown error'}` : 'Connection not tested'}</p>
                      <button type="button" disabled={!provider.configured || testingProvider !== null} onClick={() => void testProvider(id)} className={`${UI_TOKENS.btnSecondary} w-full justify-center disabled:opacity-50`}>{testingProvider === id ? 'Testing…' : 'Test Connection'}</button>
                    </div>;
                  })}
                </div>
                <div className="pt-3 border-t border-slate-200 dark:border-[#2a2f3b] space-y-3">
                  <h3 className="text-sm font-semibold">Provider Priority &amp; Fallback</h3>
                  <label className="block space-y-1 text-xs"><span className="font-medium">Primary provider</span><select value={providerSnapshot.preferences.primaryProvider} disabled={providerSaving} onChange={(e) => void saveProviderPreferences({ primaryProvider: e.target.value })} className={`w-full px-3 py-2 ${UI_TOKENS.input}`}><option value="openai">OpenAI (GPT)</option><option value="gemini">Gemini</option><option value="deepseek">DeepSeek</option></select></label>
                  <label className="block space-y-1 text-xs"><span className="font-medium">Backup provider</span><select value={providerSnapshot.preferences.backupProvider} disabled={providerSaving} onChange={(e) => void saveProviderPreferences({ backupProvider: e.target.value })} className={`w-full px-3 py-2 ${UI_TOKENS.input}`}><option value="none">None</option><option value="openai">OpenAI (GPT)</option><option value="gemini">Gemini</option><option value="deepseek">DeepSeek</option></select></label>
                  <label className="flex items-center justify-between gap-3 text-xs"><span><span className="font-medium">Automatic fallback</span><span className="block text-slate-500 dark:text-[#848d9e]">Try configured providers if the selected provider fails.</span></span><input type="checkbox" checked={providerSnapshot.preferences.autoFallback} disabled={providerSaving} onChange={(e) => void saveProviderPreferences({ autoFallback: e.target.checked })} className="w-4 h-4 accent-teal-600" /></label>
                  {providerSaving && <p className="text-[11px] text-slate-500">Saving preferences…</p>}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-[#848d9e]">API keys remain on the Render server and are never displayed or stored in the APK. Provider routing applies only to backend features that use the provider router; APK Agent generation may still use its existing Gemini path.</p>
              </>
            )}
            {!providerSnapshot && !providerLoading && !providerError && <button type="button" onClick={() => void loadProviders()} className={UI_TOKENS.btnSecondary}>Connect to server</button>}
          </section>
        )}

        {section === 'appearance' && (
          <section className={`rounded-xl p-5 space-y-5 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">Appearance</h2>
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
                  Tighter spacing for smaller Android screens.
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

        {section === 'privacy' && (
          <section className={`rounded-xl p-5 space-y-4 ${UI_TOKENS.surface}`}>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">Privacy &amp; Temporary Screenshots</h2>
            <label className="flex items-center justify-between gap-4 text-sm cursor-pointer">
              <div>
                <div className="font-medium">Auto-delete temporary screenshots</div>
                <div className="text-xs text-slate-500 dark:text-[#848d9e]">
                  Screenshots sent for APK error, GUI, or logic fixes are never stored in browser history and are cleaned up automatically.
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
                  <span>Clear all APK Agent chats</span>
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs">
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
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">Nice App Factory — APK Agent</h2>
            <p className="text-slate-600 dark:text-[#9ca3af]">
              Focused AI agent exclusively for creating new Android APKs, updating existing APKs, and fixing build errors, GUI defects, tool issues, or logic bugs from uploaded screenshots and logs.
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
