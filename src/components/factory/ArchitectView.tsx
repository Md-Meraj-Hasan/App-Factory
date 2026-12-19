import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  Download,
  FolderArchive,
  Layers,
  Loader2,
  Database,
  Plug,
  AlertCircle,
} from 'lucide-react';
import { AndroidProject, ModuleId, PluginId } from '../../types/factory';
import { PLUGIN_CATALOG } from '../../data/plugins';
import { postAiJson } from '../../services/aiClient';
import { buildLocalAgentResponse } from '../../services/localAgentEngine';

interface ArchitectViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onNavigate: (module: ModuleId) => void;
  onExportAndroidZip: () => void;
  onDownloadRepoZip: () => void;
  onNotify: (msg: string) => void;
}

const PHASES = [
  { id: 1, title: 'Understand', desc: 'Parse user idea & goals' },
  { id: 2, title: 'Plan', desc: 'Define screens, tables & plugins' },
  { id: 3, title: 'Design', desc: 'Sync XML layouts & theme' },
  { id: 4, title: 'Develop', desc: 'Generate Kotlin/Java & Room code' },
  { id: 5, title: 'Verify', desc: 'Build check, security & ZIP export' },
];

const QUICK_IDEAS = [
  'मुझे एक Advanced Offline Music Player बनाना है।',
  'एक Offline Expense & Budget Tracker ऐप बनाओ जिसमें Room Database और Charts हों।',
  'A native Android Field Scanner app with CameraX, GPS tagging, and offline sync.',
];

export const ArchitectView: React.FC<ArchitectViewProps> = ({
  project,
  onUpdateProject,
  onNavigate,
  onExportAndroidZip,
  onDownloadRepoZip,
  onNotify,
}) => {
  const [prompt, setPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGeneratePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const idea = prompt.trim();
    if (!idea) return;

    setIsGenerating(true);
    setErrorMsg(null);
    try {
      const result = await postAiJson<{ spec: any }>('/api/ai/architect', {
        prompt: idea,
        language: project.language,
      });
      let data: { spec: any };
      if (result.ok) {
        data = result.data;
      } else if (result.fallbackToLocal) {
        const local = buildLocalAgentResponse(idea, 'create', project.language, null);
        data = { spec: local.spec };
      } else {
        throw new Error(result.error);
      }

      const spec = data.spec;
      const validPluginIds = new Set(PLUGIN_CATALOG.map((p) => p.id));
      const sanitizedPlugins = (Array.isArray(spec.plugins) ? spec.plugins : []).filter(
        (p: string): p is PluginId => validPluginIds.has(p as PluginId)
      );

      const updated: AndroidProject = {
        ...project,
        name: spec.name || project.name,
        packageName: spec.packageName || project.packageName,
        summary: spec.summary || project.summary,
        minSdk: Number(spec.minSdk) || 24,
        targetSdk: Number(spec.targetSdk) || 35,
        primaryColor: spec.primaryColor || project.primaryColor,
        planApproved: false,
        features: Array.isArray(spec.features) ? spec.features : [],
        architectureNotes: Array.isArray(spec.architectureNotes) ? spec.architectureNotes : [],
        plugins: sanitizedPlugins,
        screens: (Array.isArray(spec.screens) ? spec.screens : []).map((s: any, si: number) => ({
          id: `screen-${Date.now()}-${si}`,
          name: s.name || `Screen ${si + 1}`,
          layoutName: (s.layoutName || `activity_screen_${si + 1}`).toLowerCase().replace(/[^a-z0-9_]/g, '_'),
          description: s.description || '',
          components: (Array.isArray(s.components) ? s.components : []).map((c: any, ci: number) => ({
            id: `comp-${Date.now()}-${si}-${ci}`,
            type: ['toolbar', 'text', 'button', 'input', 'card', 'image', 'list', 'tabs'].includes(c.type)
              ? c.type
              : 'text',
            viewId: c.viewId || `view${si}_${ci}`,
            label: c.label || 'Component',
            hint: c.hint || undefined,
            widthMode: c.widthMode === 'wrap_content' ? 'wrap_content' : 'match_parent',
            marginTopDp: 12,
          })),
        })),
        tables: (Array.isArray(spec.tables) ? spec.tables : []).map((t: any, ti: number) => ({
          id: `tbl-${Date.now()}-${ti}`,
          name: t.name || `Entity${ti + 1}`,
          tableName: (t.tableName || `table_${ti + 1}`).toLowerCase().replace(/[^a-z0-9_]/g, '_'),
          columns: (Array.isArray(t.columns) ? t.columns : []).map((c: any, ci: number) => ({
            id: `col-${Date.now()}-${ti}-${ci}`,
            name: c.name || `field${ci + 1}`,
            type: ['Int', 'Long', 'String', 'Boolean', 'Double'].includes(c.type) ? c.type : 'String',
            isPrimary: Boolean(c.isPrimary),
            nullable: Boolean(c.nullable),
          })),
        })),
        workflows: (Array.isArray(spec.workflows) ? spec.workflows : []).map((w: any, wi: number) => ({
          id: `wf-${Date.now()}-${wi}`,
          trigger: w.trigger || 'User action',
          action: w.action || 'Run native handler',
          targetScreen: w.targetScreen || 'Home Screen',
          usesPlugin: w.usesPlugin || undefined,
        })),
        fileOverrides: {},
        updatedAt: new Date().toISOString(),
      };

      onUpdateProject(updated);
      setPrompt('');
      onNotify(`Plan generated for ${updated.name}. Review and approve to generate code.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reach AI Architect.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApprovePlan = () => {
    onUpdateProject({
      ...project,
      planApproved: true,
      updatedAt: new Date().toISOString(),
    });
    onNotify('Plan approved. Native Android source files are ready in Code Studio.');
  };

  const activePhase = project.planApproved ? 4 : 2;

  return (
    <div className="space-y-8">
      {/* Hero Export Strip for GitHub ZIP Request */}
      <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-teal-600 dark:text-teal-400 mb-1.5">
            Modular Native Android Architecture
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            {project.name}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            {project.summary}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{project.packageName}</span>
            <span aria-hidden="true">·</span>
            <span>{project.language === 'kotlin' ? 'Kotlin' : 'Java'}</span>
            <span aria-hidden="true">·</span>
            <span>API {project.minSdk}–{project.targetSdk}</span>
            <span aria-hidden="true">·</span>
            <span>{project.screens.length} screens</span>
            <span aria-hidden="true">·</span>
            <span>{project.tables.length} tables</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onDownloadRepoZip}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderArchive className="w-4 h-4" />
            Download GitHub Repo ZIP
          </button>
          <button
            type="button"
            onClick={onExportAndroidZip}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Export Android Project ZIP
          </button>
        </div>
      </section>

      {/* 5-Stage Architect Pipeline */}
      <section aria-label="AI Architect workflow">
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          {PHASES.map((phase) => {
            const done = phase.id < activePhase;
            const current = phase.id === activePhase;
            return (
              <div
                key={phase.id}
                className={`p-3.5 rounded-lg border transition-colors ${
                  current
                    ? 'bg-teal-500/10 border-teal-600/40 dark:border-teal-400/40'
                    : done
                      ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                      : 'bg-slate-100/60 dark:bg-slate-900/50 border-slate-200/70 dark:border-slate-800/70'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mb-1">
                  <span>0{phase.id}</span>
                  {done && <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />}
                  {current && (
                    <span className="text-teal-700 dark:text-teal-400 font-sans font-medium">
                      Active
                    </span>
                  )}
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {phase.title}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {phase.desc}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* AI Architect Prompt Input */}
      <section className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              AI App Architect
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              अपना Native Android App idea हिंदी, Hinglish या English में लिखें। पहले पूरा Plan बनेगा, फिर आपकी अनुमति से Code तैयार होगा।
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0">
            {(['kotlin', 'java'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => onUpdateProject({ ...project, language: lang, updatedAt: new Date().toISOString() })}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  project.language === lang
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {lang === 'kotlin' ? 'Kotlin' : 'Java'}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleGeneratePlan} className="space-y-3">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            placeholder="उदाहरण: मुझे एक Advanced Offline Music Player बनाना है जिसमें Equalizer, Background Playback, Playlists और Sleep Timer हो।"
            className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500 resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {QUICK_IDEAS.map((idea, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPrompt(idea)}
                  className="text-xs text-slate-600 dark:text-slate-400 hover:text-teal-600 dark:hover:text-teal-400 underline underline-offset-4 decoration-slate-300 dark:decoration-slate-700 cursor-pointer"
                >
                  Sample {idx + 1}
                </button>
              ))}
            </div>
            <button
              type="submit"
              disabled={isGenerating || !prompt.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isGenerating && <Loader2 className="w-4 h-4 animate-spin" />}
              {isGenerating ? 'Planning architecture...' : 'Generate Project Plan'}
            </button>
          </div>
        </form>

        {errorMsg && (
          <div className="mt-4 flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-sm text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Generated Specification Breakdown */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="pb-5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Generated Project Specification
              </h2>
              {!project.planApproved ? (
                <button
                  type="button"
                  onClick={handleApprovePlan}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Approve Plan & Unlock Code
                </button>
              ) : (
                <span className="text-xs font-medium text-teal-700 dark:text-teal-400">
                  Approved · Ready for generation
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5">
              {project.features.map((feat, i) => (
                <div
                  key={i}
                  className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-300"
                >
                  <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                  <span>{feat}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Screens Overview Table */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-400" />
                Planned Native Screens
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('designer')}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Open GUI Designer
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Screen</th>
                    <th className="py-2.5 px-4 font-medium">XML Layout</th>
                    <th className="py-2.5 px-4 font-medium text-right">Views</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {project.screens.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => onNavigate('designer')}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {s.name}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                        res/layout/{s.layoutName}.xml
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                        {s.components.length}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right Column: Architecture & Data Summary */}
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
              Architecture Decisions
            </h3>
            <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-400">
              {project.architectureNotes.map((note, idx) => (
                <li key={idx} className="leading-snug">
                  {note}
                </li>
              ))}
            </ul>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Database className="w-4 h-4 text-slate-400" />
                Database Tables
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('database')}
                className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Edit
              </button>
            </div>
            <div className="space-y-2 text-xs font-mono">
              {project.tables.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between text-slate-700 dark:text-slate-300"
                >
                  <span>{t.name}</span>
                  <span className="text-slate-400 tabular-nums">{t.columns.length} cols</span>
                </div>
              ))}
              {project.tables.length === 0 && (
                <p className="text-slate-400 font-sans">No SQLite tables configured yet.</p>
              )}
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Plug className="w-4 h-4 text-slate-400" />
                  Active Plugins
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigate('logic')}
                  className="text-xs font-medium text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Manage
                </button>
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {project.plugins.length > 0
                  ? project.plugins
                      .map((id) => PLUGIN_CATALOG.find((p) => p.id === id)?.name || id)
                      .join(' · ')
                  : 'Core AndroidX & Material 3 only'}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
