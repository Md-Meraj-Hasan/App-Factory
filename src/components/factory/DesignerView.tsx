import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Moon,
  Plus,
  Sun,
  Trash2,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { AndroidProject, ComponentType, ScreenSpec, UiComponent } from '../../types/factory';
import { generateComposePreviewForScreen, generateLayoutXml } from '../../services/androidGenerator';
import { postAiJson } from '../../services/aiClient';
import { buildLocalDesignResponse } from '../../services/localAgentEngine';
import { UniversalEditor } from '../universal';

interface DesignerViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onNotify: (msg: string) => void;
}

const PALETTE: { type: ComponentType; label: string; defaultText: string }[] = [
  { type: 'toolbar', label: 'Toolbar', defaultText: 'Screen Title' },
  { type: 'stat_row', label: 'Stat Row', defaultText: 'Total: 12 | Active: 8 | Done: 4' },
  { type: 'text', label: 'TextView', defaultText: 'Headline text' },
  { type: 'input', label: 'EditText', defaultText: 'Search or enter value' },
  { type: 'chip_group', label: 'Chips', defaultText: 'All | Recent | Saved' },
  { type: 'tabs', label: 'TabLayout', defaultText: 'All | Recent | Saved' },
  { type: 'card', label: 'Material Card', defaultText: 'Summary Card' },
  { type: 'switch', label: 'Switch', defaultText: 'Enable Dark Theme' },
  { type: 'image', label: 'ImageView', defaultText: 'Media Banner' },
  { type: 'list', label: 'RecyclerView', defaultText: 'Scrollable Data List' },
  { type: 'button', label: 'Button', defaultText: 'Primary Action' },
  { type: 'fab', label: 'FAB', defaultText: 'Add New' },
];

export const DesignerView: React.FC<DesignerViewProps> = ({
  project,
  onUpdateProject,
  onNotify,
}) => {
  const [selectedScreenId, setSelectedScreenId] = useState(project.screens[0]?.id || '');
  const [previewCodeFormat, setPreviewCodeFormat] = useState<'xml' | 'compose'>('xml');
  const [selectedCompId, setSelectedCompId] = useState<string | null>(
    project.screens[0]?.components[0]?.id || null
  );
  const [mode, setMode] = useState<'manual' | 'ai'>('manual');
  const [previewTheme, setPreviewTheme] = useState<'dark' | 'light'>('dark');
  const [previewWidth, setPreviewWidth] = useState<320 | 360 | 412 | 768>(360);
  const [aiPrompt, setAiPrompt] = useState('');
  const [isDesigning, setIsDesigning] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [newScreenName, setNewScreenName] = useState('');

  const activeScreen: ScreenSpec | undefined =
    project.screens.find((s) => s.id === selectedScreenId) || project.screens[0];

  const selectedComp: UiComponent | undefined = activeScreen?.components.find(
    (c) => c.id === selectedCompId
  );

  const liveXml = useMemo(() => {
    return activeScreen ? generateLayoutXml(activeScreen) : '';
  }, [activeScreen]);

  const compatibilityChecks = useMemo(() => {
    if (!activeScreen) return [];
    const checks: Array<{ id: string; label: string; status: 'ok' | 'warn'; detail: string }> = [];
    const screenNames = new Set(project.screens.map((s) => s.name.toLowerCase()));
    const screenLayouts = new Set(project.screens.map((s) => s.layoutName.toLowerCase()));

    // 1. Touch targets & interactive labels
    const interactive = activeScreen.components.filter((c) =>
      ['button', 'fab', 'switch'].includes(c.type)
    );
    const unlabeled = interactive.filter((c) => !c.label.trim());
    checks.push({
      id: 'touch-targets',
      label: 'Touch Targets (48dp)',
      status: unlabeled.length === 0 ? 'ok' : 'warn',
      detail:
        unlabeled.length === 0
          ? `${interactive.length} interactive control(s) configured with readable labels; XML dimens enforce 48dp minimum.`
          : `${unlabeled.length} interactive control(s) missing a clear label.`,
    });

    // 2. Horizontal overflow check on current viewport width
    const denseTabs = activeScreen.components.filter(
      (c) => c.type === 'tabs' && c.label.split('|').filter((t) => t.trim()).length > (previewWidth <= 320 ? 3 : 5)
    );
    const veryLongLabels = activeScreen.components.filter(
      (c) => c.type === 'button' && c.widthMode === 'wrap_content' && c.label.trim().length > (previewWidth <= 320 ? 22 : 34)
    );
    checks.push({
      id: 'overflow',
      label: `Overflow @ ${previewWidth}dp`,
      status: denseTabs.length === 0 && veryLongLabels.length === 0 ? 'ok' : 'warn',
      detail:
        denseTabs.length > 0
          ? `${denseTabs.length} TabLayout(s) have many tabs for ${previewWidth}dp — enable scrollable mode on compact phones.`
          : veryLongLabels.length > 0
            ? `${veryLongLabels.length} wrap_content button(s) may clip text at ${previewWidth}dp.`
            : `No horizontal clipping risk detected at ${previewWidth}dp.`,
    });

    // 3. Keyboard / scroll safety for forms
    const inputs = activeScreen.components.filter((c) => c.type === 'input');
    checks.push({
      id: 'keyboard',
      label: 'Keyboard & Scroll Safety',
      status: inputs.length <= 4 ? 'ok' : 'warn',
      detail:
        inputs.length === 0
          ? 'No text input fields on this screen.'
          : inputs.length <= 4
            ? `${inputs.length} input field(s) wrapped inside ScrollView layout for soft-keyboard clearance.`
            : `${inputs.length} input fields detected — verify IME next/done actions on compact screens.`,
    });

    // 4. Navigation target integrity
    const brokenNavs = activeScreen.components.filter((c) => {
      if (c.actionType !== 'navigate' || !c.actionTarget) return false;
      const target = c.actionTarget.toLowerCase();
      return !screenNames.has(target) && !screenLayouts.has(target);
    });
    checks.push({
      id: 'navigation',
      label: 'Navigation Integrity',
      status: brokenNavs.length === 0 ? 'ok' : 'warn',
      detail:
        brokenNavs.length === 0
          ? 'All screen navigation targets resolve to existing screens.'
          : `${brokenNavs.length} control(s) point to missing target screen: ${brokenNavs.map((b) => b.actionTarget).join(', ')}.`,
    });

    // 5. Android API range compatibility
    const validApi = project.minSdk >= 23 && project.targetSdk >= 34 && project.targetSdk >= project.minSdk;
    checks.push({
      id: 'api-range',
      label: `API ${project.minSdk}–${project.targetSdk}`,
      status: validApi ? 'ok' : 'warn',
      detail: validApi
        ? 'Covers Android 6+ minimum through Android 14/15 target requirements.'
        : 'Review minSdk/targetSdk values (recommended minSdk >= 24, targetSdk >= 34).',
    });

    return checks;
  }, [activeScreen, project.screens, project.minSdk, project.targetSdk, previewWidth]);

  const updateScreen = (updatedScreen: ScreenSpec) => {
    onUpdateProject({
      ...project,
      screens: project.screens.map((s) => (s.id === updatedScreen.id ? updatedScreen : s)),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleAddComponent = (type: ComponentType, defaultText: string) => {
    if (!activeScreen) return;
    const count = activeScreen.components.length + 1;
    const newComp: UiComponent = {
      id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type,
      viewId: `${type}${count}`,
      label: defaultText,
      hint: type === 'input' ? 'Type here...' : type === 'card' ? 'Card subtitle' : undefined,
      widthMode: 'match_parent',
      marginTopDp: 12,
      textSizeSp: type === 'text' ? 16 : undefined,
    };
    updateScreen({
      ...activeScreen,
      components: [...activeScreen.components, newComp],
    });
    setSelectedCompId(newComp.id);
    onNotify(`Added ${type} & synced XML layout.`);
  };

  const handleUpdateComp = (patch: Partial<UiComponent>) => {
    if (!activeScreen || !selectedComp) return;
    updateScreen({
      ...activeScreen,
      components: activeScreen.components.map((c) =>
        c.id === selectedComp.id ? { ...c, ...patch } : c
      ),
    });
  };

  const handleMoveComp = (index: number, dir: -1 | 1) => {
    if (!activeScreen) return;
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= activeScreen.components.length) return;
    const list = [...activeScreen.components];
    const [moved] = list.splice(index, 1);
    list.splice(nextIdx, 0, moved);
    updateScreen({ ...activeScreen, components: list });
  };

  const handleDeleteComp = (id: string) => {
    if (!activeScreen) return;
    const remaining = activeScreen.components.filter((c) => c.id !== id);
    updateScreen({ ...activeScreen, components: remaining });
    setSelectedCompId(remaining[0]?.id || null);
  };

  const handleAddScreen = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newScreenName.trim();
    if (!name) return;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'screen';
    const screen: ScreenSpec = {
      id: `screen-${Date.now()}`,
      name,
      layoutName: `activity_${slug}`,
      description: `Custom native Android screen for ${name}.`,
      components: [
        {
          id: `tb-${Date.now()}`,
          type: 'toolbar',
          viewId: `${slug}Toolbar`,
          label: name,
          widthMode: 'match_parent',
          marginTopDp: 0,
        },
        {
          id: `tx-${Date.now() + 1}`,
          type: 'text',
          viewId: `${slug}Subtitle`,
          label: `Configure ${name} components in the GUI Designer.`,
          widthMode: 'match_parent',
          marginTopDp: 12,
        },
      ],
    };
    onUpdateProject({
      ...project,
      screens: [...project.screens, screen],
      updatedAt: new Date().toISOString(),
    });
    setSelectedScreenId(screen.id);
    setSelectedCompId(screen.components[0].id);
    setNewScreenName('');
    onNotify(`Created ${screen.layoutName}.xml`);
  };

  const handleAiDesign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeScreen || !aiPrompt.trim()) return;
    setIsDesigning(true);
    setAiError(null);
    try {
      const result = await postAiJson<{ primaryColor?: string; summary?: string; components?: any[] }>(
        '/api/ai/design',
        {
          prompt: aiPrompt.trim(),
          screenName: activeScreen.name,
          existingComponents: activeScreen.components,
        }
      );
      let data: { primaryColor?: string; summary?: string; components?: any[] };
      if (result.ok) {
        data = result.data;
      } else if (result.fallbackToLocal) {
        data = buildLocalDesignResponse(aiPrompt.trim(), activeScreen.name, project.primaryColor);
      } else {
        throw new Error(result.error);
      }

      const nextComponents: UiComponent[] = (data.components || []).map((c: any, idx: number) => ({
        id: `ai-${Date.now()}-${idx}`,
        type: [
          'toolbar',
          'text',
          'button',
          'input',
          'card',
          'image',
          'list',
          'tabs',
          'switch',
          'chip_group',
          'fab',
          'stat_row',
        ].includes(c.type)
          ? c.type
          : 'text',
        viewId: c.viewId || `view${idx + 1}`,
        label: c.label || 'View',
        hint: c.hint || undefined,
        widthMode: c.widthMode === 'wrap_content' ? 'wrap_content' : 'match_parent',
        marginTopDp: idx === 0 ? 0 : 12,
      }));

      onUpdateProject({
        ...project,
        primaryColor: data.primaryColor || project.primaryColor,
        screens: project.screens.map((s) =>
          s.id === activeScreen.id ? { ...s, components: nextComponents } : s
        ),
        updatedAt: new Date().toISOString(),
      });
      setSelectedCompId(nextComponents[0]?.id || null);
      setAiPrompt('');
      onNotify(data.summary || 'Screen layout & XML updated by AI.');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to update layout.');
    } finally {
      setIsDesigning(false);
    }
  };

  if (!activeScreen) {
    return (
      <div className="p-8 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <p className="text-sm text-slate-500">No screens in this project yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'manual'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Manual Design Mode
            </button>
            <button
              type="button"
              onClick={() => setMode('ai')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'ai'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              AI Design Mode
            </button>
          </div>

          <select
            value={activeScreen.id}
            onChange={(e) => {
              setSelectedScreenId(e.target.value);
              const target = project.screens.find((s) => s.id === e.target.value);
              setSelectedCompId(target?.components[0]?.id || null);
            }}
            aria-label="Select screen"
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500"
          >
            {project.screens.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.layoutName}.xml)
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Accent</span>
            <input
              type="color"
              value={project.primaryColor}
              onChange={(e) =>
                onUpdateProject({ ...project, primaryColor: e.target.value, updatedAt: new Date().toISOString() })
              }
              className="w-7 h-7 rounded cursor-pointer border border-slate-300 dark:border-slate-700 bg-transparent"
            />
          </label>
          <button
            type="button"
            onClick={() => setPreviewTheme(previewTheme === 'dark' ? 'light' : 'dark')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {previewTheme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            Preview: {previewTheme === 'dark' ? 'Dark' : 'Light'}
          </button>
        </div>
      </div>

      {/* Main 3-Column Designer Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Component Palette / AI Prompt / Add Screen */}
        <div className="xl:col-span-3 space-y-5">
          {mode === 'manual' ? (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Component Palette
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click to add to {activeScreen.layoutName}.xml
              </p>
              <div className="grid grid-cols-2 gap-2">
                {PALETTE.map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => handleAddComponent(item.type, item.defaultText)}
                    className="flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-left rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:border-teal-500/60 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleAiDesign}
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                AI Design Mode
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Describe how this screen should look. Both Preview and XML Source Code update together.
              </p>
              <textarea
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                rows={4}
                placeholder="e.g. Add a search bar, equalizer shortcut card, 3 playback tabs, and a sleep timer button."
                className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500"
              />
              <button
                type="submit"
                disabled={isDesigning || !aiPrompt.trim()}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {isDesigning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {isDesigning ? 'Updating Layout...' : 'Apply AI Layout'}
              </button>
              {aiError && (
                <div className="flex items-start gap-2 text-xs text-rose-500">
                  <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{aiError}</span>
                </div>
              )}
            </form>
          )}

          {/* Inspector for Selected Component */}
          {selectedComp && (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  View Properties
                </h3>
                <span className="text-xs font-mono text-slate-400">{selectedComp.type}</span>
              </div>

              <div className="space-y-2.5 text-xs">
                <label className="block">
                  <span className="text-slate-500 dark:text-slate-400">android:id</span>
                  <input
                    type="text"
                    value={selectedComp.viewId}
                    onChange={(e) => handleUpdateComp({ viewId: e.target.value })}
                    className="mt-1 w-full px-2.5 py-1.5 font-mono rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500 dark:text-slate-400">Label / Text</span>
                  <input
                    type="text"
                    value={selectedComp.label}
                    onChange={(e) => handleUpdateComp({ label: e.target.value })}
                    className="mt-1 w-full px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </label>
                {(selectedComp.type === 'input' || selectedComp.type === 'card') && (
                  <label className="block">
                    <span className="text-slate-500 dark:text-slate-400">Hint / Subtitle</span>
                    <input
                      type="text"
                      value={selectedComp.hint || ''}
                      onChange={(e) => handleUpdateComp({ hint: e.target.value })}
                      className="mt-1 w-full px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </label>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-slate-500 dark:text-slate-400">Width</span>
                    <select
                      value={selectedComp.widthMode}
                      onChange={(e) =>
                        handleUpdateComp({
                          widthMode: e.target.value === 'wrap_content' ? 'wrap_content' : 'match_parent',
                        })
                      }
                      className="mt-1 w-full px-2 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="match_parent">match_parent</option>
                      <option value="wrap_content">wrap_content</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-slate-500 dark:text-slate-400">Top Margin (dp)</span>
                    <input
                      type="number"
                      min={0}
                      max={64}
                      value={selectedComp.marginTopDp ?? 12}
                      onChange={(e) => handleUpdateComp({ marginTopDp: Number(e.target.value) || 0 })}
                      className="mt-1 w-full px-2 py-1.5 font-mono tabular-nums rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* Add New Screen */}
          <form
            onSubmit={handleAddScreen}
            className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex gap-2"
          >
            <input
              type="text"
              value={newScreenName}
              onChange={(e) => setNewScreenName(e.target.value)}
              placeholder="New screen name..."
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={!newScreenName.trim()}
              className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 rounded-md disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Add
            </button>
          </form>
        </div>

        {/* Center: Responsive Android Screen Preview */}
        <div className="xl:col-span-4 flex flex-col items-center gap-3">
          <div className="flex flex-wrap items-center justify-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            {(
              [
                { width: 320 as const, label: '320dp', icon: 'phone' },
                { width: 360 as const, label: '360dp', icon: 'phone' },
                { width: 412 as const, label: '412dp', icon: 'phone' },
                { width: 768 as const, label: '768dp', icon: 'tablet' },
              ] as const
            ).map((preset) => (
              <button
                key={preset.width}
                type="button"
                onClick={() => setPreviewWidth(preset.width)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                  previewWidth === preset.width
                    ? 'bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {preset.icon === 'tablet' ? (
                  <Tablet className="w-3 h-3" />
                ) : (
                  <Smartphone className="w-3 h-3" />
                )}
                {preset.label}
              </button>
            ))}
          </div>

          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
            Simulated browser preview ({previewWidth}dp) — not an actual Android device rendering.
          </p>

          <div
            style={{ maxWidth: previewWidth === 768 ? '100%' : `${previewWidth}px` }}
            className={`w-full rounded-[28px] border-[6px] p-4 transition-all ${
              previewTheme === 'dark'
                ? 'bg-slate-950 border-slate-800 text-slate-100'
                : 'bg-white border-slate-300 text-slate-900'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-mono opacity-60 pb-3 mb-2 border-b border-current/10">
              <span>9:41</span>
              <span className="truncate px-1">{activeScreen.layoutName}</span>
              <span>{previewWidth}dp · API {project.targetSdk}</span>
            </div>

            <div className="space-y-2.5 min-h-[460px]">
              {activeScreen.components.map((comp, index) => {
                const isSelected = comp.id === selectedCompId;
                return (
                  <div
                    key={comp.id}
                    onClick={() => setSelectedCompId(comp.id)}
                    className={`group relative rounded-lg transition-colors cursor-pointer ${
                      isSelected ? 'ring-2 ring-teal-500 ring-offset-1 ring-offset-transparent' : ''
                    }`}
                  >
                    {comp.type === 'toolbar' && (
                      <div className="py-2 px-1 font-semibold text-base border-b border-current/10">
                        {comp.label}
                      </div>
                    )}
                    {comp.type === 'text' && (
                      <p className="px-1 py-1 text-sm opacity-90">{comp.label}</p>
                    )}
                    {comp.type === 'input' && (
                      <div
                        className={`px-3 py-2 text-xs rounded-lg border ${
                          previewTheme === 'dark'
                            ? 'bg-slate-900 border-slate-700 text-slate-400'
                            : 'bg-slate-50 border-slate-300 text-slate-500'
                        }`}
                      >
                        {comp.hint || comp.label}
                      </div>
                    )}
                    {comp.type === 'card' && (
                      <div
                        className={`p-3.5 rounded-xl border ${
                          previewTheme === 'dark'
                            ? 'bg-slate-900 border-slate-800'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="text-sm font-semibold">{comp.label}</div>
                        <div className="text-xs opacity-65 mt-0.5">
                          {comp.hint || 'Tap to view details'}
                        </div>
                      </div>
                    )}
                    {comp.type === 'tabs' && (
                      <div className="flex items-center gap-3 overflow-x-auto border-b border-current/10 px-1">
                        {comp.label
                          .split('|')
                          .map((t) => t.trim())
                          .filter(Boolean)
                          .map((tab, ti) => (
                            <span
                              key={ti}
                              className={`text-xs py-2 whitespace-nowrap ${
                                ti === 0 ? 'font-semibold border-b-2' : 'opacity-60'
                              }`}
                              style={ti === 0 ? { borderColor: project.primaryColor } : undefined}
                            >
                              {tab}
                            </span>
                          ))}
                      </div>
                    )}
                    {comp.type === 'image' && (
                      <div
                        className={`h-28 rounded-xl flex items-center justify-center text-xs opacity-70 border border-dashed ${
                          previewTheme === 'dark' ? 'border-slate-700 bg-slate-900' : 'border-slate-300 bg-slate-100'
                        }`}
                      >
                        {comp.label}
                      </div>
                    )}
                    {comp.type === 'stat_row' && (
                      <div className="grid grid-cols-3 gap-1.5">
                        {comp.label
                          .split('|')
                          .map((t) => t.trim())
                          .filter(Boolean)
                          .slice(0, 3)
                          .map((pair, pi) => {
                            const [k, v] = pair.includes(':') ? pair.split(':') : [pair, '—'];
                            return (
                              <div
                                key={pi}
                                className={`p-2 rounded-lg border ${
                                  previewTheme === 'dark'
                                    ? 'bg-slate-900 border-slate-800'
                                    : 'bg-slate-50 border-slate-200'
                                }`}
                              >
                                <div className="text-sm font-semibold tabular-nums">{(v || '0').trim()}</div>
                                <div className="text-[10px] opacity-60 truncate">{(k || 'Item').trim()}</div>
                              </div>
                            );
                          })}
                      </div>
                    )}
                    {comp.type === 'chip_group' && (
                      <div className="flex flex-wrap gap-1.5 px-0.5">
                        {comp.label
                          .split('|')
                          .map((t) => t.trim())
                          .filter(Boolean)
                          .map((chip, ci) => (
                            <span
                              key={ci}
                              className={`text-[11px] px-2.5 py-1 rounded-full border ${
                                ci === 0
                                  ? 'text-white border-transparent'
                                  : previewTheme === 'dark'
                                    ? 'border-slate-700 opacity-75'
                                    : 'border-slate-300 opacity-80'
                              }`}
                              style={ci === 0 ? { backgroundColor: project.primaryColor } : undefined}
                            >
                              {chip}
                            </span>
                          ))}
                      </div>
                    )}
                    {comp.type === 'switch' && (
                      <div className="flex items-center justify-between px-1 py-1.5 text-xs">
                        <span>{comp.label}</span>
                        <span
                          className="w-9 h-5 rounded-full p-0.5 flex justify-end"
                          style={{ backgroundColor: project.primaryColor }}
                        >
                          <span className="w-4 h-4 rounded-full bg-white" />
                        </span>
                      </div>
                    )}
                    {comp.type === 'fab' && (
                      <div className="flex justify-end pt-1">
                        <span
                          className="inline-flex items-center gap-1 px-4 py-2 text-xs font-semibold text-white rounded-xl"
                          style={{ backgroundColor: project.primaryColor }}
                        >
                          + {comp.label}
                        </span>
                      </div>
                    )}
                    {comp.type === 'list' && (
                      <div
                        className={`rounded-xl border divide-y ${
                          previewTheme === 'dark'
                            ? 'border-slate-800 divide-slate-800 bg-slate-900/60'
                            : 'border-slate-200 divide-slate-200 bg-slate-50'
                        }`}
                      >
                        {(project.sampleItems && project.sampleItems.length > 0
                          ? project.sampleItems.slice(0, 3)
                          : [`${comp.label} #1`, `${comp.label} #2`, `${comp.label} #3`]
                        ).map((row, rIdx) => (
                          <div key={rIdx} className="px-3 py-2 text-xs flex justify-between opacity-85">
                            <span className="truncate">{row}</span>
                            <span className="font-mono opacity-45 shrink-0 ml-2">saved</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {comp.type === 'button' && (
                      <button
                        type="button"
                        className={`px-4 py-2 text-xs font-semibold text-white rounded-lg ${
                          comp.widthMode === 'match_parent' ? 'w-full' : 'w-auto'
                        }`}
                        style={{ backgroundColor: project.primaryColor }}
                      >
                        {comp.label}
                      </button>
                    )}

                    {/* Quick Reorder & Delete Overlay */}
                    {isSelected && (
                      <div className="absolute -top-3 right-1 flex items-center gap-0.5 rounded-md bg-slate-900 border border-slate-700 p-0.5 text-white">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveComp(index, -1);
                          }}
                          title="Move up"
                          className="p-1 hover:bg-slate-700 rounded cursor-pointer"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveComp(index, 1);
                          }}
                          title="Move down"
                          className="p-1 hover:bg-slate-700 rounded cursor-pointer"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteComp(comp.id);
                          }}
                          title="Delete view"
                          className="p-1 hover:bg-rose-600 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Compatibility & Layout Diagnostics */}
          <div className="w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Compatibility Diagnostics
              </h4>
              <span className="text-[10px] font-mono text-slate-500">
                {compatibilityChecks.filter((c) => c.status === 'ok').length}/{compatibilityChecks.length} OK
              </span>
            </div>
            <div className="space-y-1.5">
              {compatibilityChecks.map((check) => (
                <div
                  key={check.id}
                  className={`flex items-start gap-2 p-2 rounded-lg text-[11px] border ${
                    check.status === 'ok'
                      ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {check.status === 'ok' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold">{check.label}</div>
                    <div className="opacity-85 leading-snug">{check.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Live Synced Android XML & Jetpack Compose Source */}
        <div className="xl:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-mono text-slate-700 dark:text-slate-300 truncate">
              {previewCodeFormat === 'xml'
                ? `app/src/main/res/layout/${activeScreen.layoutName}.xml`
                : `ui/compose/${activeScreen.name.replace(/Activity$/i, '')}Screen.kt`}
            </span>
            <div className="flex items-center gap-1 p-0.5 rounded-md bg-slate-100 dark:bg-slate-800 shrink-0">
              {(['xml', 'compose'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setPreviewCodeFormat(fmt)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                    previewCodeFormat === fmt
                      ? 'bg-white dark:bg-slate-950 text-teal-600 dark:text-teal-400 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  {fmt === 'xml' ? 'XML' : 'Compose'}
                </button>
              ))}
            </div>
          </div>
          <div className="p-2">
            <UniversalEditor
              filePath={
                previewCodeFormat === 'xml'
                  ? `res/layout/${activeScreen.layoutName}.xml`
                  : `${activeScreen.name.replace(/\s+/g, '')}Screen.kt`
              }
              locationLabel={`${project.name} · live ${previewCodeFormat.toUpperCase()} preview`}
              content={
                previewCodeFormat === 'xml'
                  ? liveXml
                  : generateComposePreviewForScreen(activeScreen, project)
              }
              readOnly
              initialMode="read"
              saveStatus="saved-memory"
              saveStatusDetail="Live preview"
              minHeightClass="min-h-[360px]"
              maxHeightClass="max-h-[540px]"
              onCopyNotify={onNotify}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
