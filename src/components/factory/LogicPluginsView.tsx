import React, { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { AndroidProject, PluginId, WorkflowRule } from '../../types/factory';
import { PLUGIN_CATALOG } from '../../data/plugins';

interface LogicPluginsViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onNotify: (msg: string) => void;
}

export const LogicPluginsView: React.FC<LogicPluginsViewProps> = ({
  project,
  onUpdateProject,
  onNotify,
}) => {
  const [trigger, setTrigger] = useState('');
  const [action, setAction] = useState('');
  const [targetScreen, setTargetScreen] = useState(project.screens[0]?.name || 'Home Screen');

  const handleTogglePlugin = (id: PluginId) => {
    const exists = project.plugins.includes(id);
    const next = exists
      ? project.plugins.filter((p) => p !== id)
      : [...project.plugins, id];
    onUpdateProject({
      ...project,
      plugins: next,
      updatedAt: new Date().toISOString(),
    });
    const label = PLUGIN_CATALOG.find((p) => p.id === id)?.name || id;
    onNotify(
      exists
        ? `Removed ${label} (Gradle & Manifest updated).`
        : `Added ${label} (Gradle deps & permissions synced).`
    );
  };

  const handleAddWorkflow = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trigger.trim() || !action.trim()) return;
    const rule: WorkflowRule = {
      id: `wf-${Date.now()}`,
      trigger: trigger.trim(),
      action: action.trim(),
      targetScreen,
    };
    onUpdateProject({
      ...project,
      workflows: [...project.workflows, rule],
      updatedAt: new Date().toISOString(),
    });
    setTrigger('');
    setAction('');
    onNotify('Added logic workflow rule.');
  };

  const handleDeleteWorkflow = (id: string) => {
    onUpdateProject({
      ...project,
      workflows: project.workflows.filter((w) => w.id !== id),
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div className="space-y-8">
      {/* Native Plugins */}
      <section className="space-y-4">
        <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Plugin Manager
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Toggle native Android hardware and Jetpack integrations. Each plugin updates <code className="font-mono">app/build.gradle.kts</code> and <code className="font-mono">AndroidManifest.xml</code> automatically.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {PLUGIN_CATALOG.map((plugin) => {
            const enabled = project.plugins.includes(plugin.id);
            return (
              <div
                key={plugin.id}
                className={`p-4 rounded-xl border transition-colors ${
                  enabled
                    ? 'bg-teal-500/5 border-teal-600/40 dark:border-teal-400/40'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {plugin.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {plugin.category} · {plugin.license} · Risk: {plugin.riskLevel}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleTogglePlugin(plugin.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      enabled
                        ? 'bg-teal-600 text-white hover:bg-teal-500'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {enabled && <Check className="w-3.5 h-3.5" />}
                    {enabled ? 'Enabled' : 'Enable'}
                  </button>
                </div>
                <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {plugin.description}
                </p>
                {plugin.permissions.length > 0 && (
                  <p className="mt-2 text-[11px] font-mono text-slate-500 dark:text-slate-500 truncate">
                    {plugin.permissions.map((p) => p.split('.').pop()).join(' · ')}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Logic Builder */}
      <section className="space-y-4">
        <div className="pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Logic Builder (App Workflows)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Define event-to-action flows across screens and hardware services.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2.5 px-4 font-medium">Trigger</th>
                <th className="py-2.5 px-4 font-medium">Action</th>
                <th className="py-2.5 px-4 font-medium">Target Screen</th>
                <th className="py-2.5 px-4 font-medium text-right"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {project.workflows.map((wf) => (
                <tr key={wf.id}>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 text-xs">
                    {wf.trigger}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-400 text-xs">
                    {wf.action}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-500 dark:text-slate-400">
                    {wf.targetScreen}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleDeleteWorkflow(wf.id)}
                      className="text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form
          onSubmit={handleAddWorkflow}
          className="grid grid-cols-1 md:grid-cols-12 gap-2.5 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <input
            type="text"
            value={trigger}
            onChange={(e) => setTrigger(e.target.value)}
            placeholder="When (e.g. User taps Save button)"
            className="md:col-span-4 px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
          />
          <input
            type="text"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            placeholder="Then do (e.g. Insert row in Room DB)"
            className="md:col-span-4 px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
          />
          <select
            value={targetScreen}
            onChange={(e) => setTargetScreen(e.target.value)}
            className="md:col-span-2 px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
          >
            {project.screens.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!trigger.trim() || !action.trim()}
            className="md:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Rule
          </button>
        </form>
      </section>
    </div>
  );
};
