import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Download,
  FolderArchive,
  LayoutGrid,
  Loader2,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { AndroidProject, CodeLanguage, ModuleId, PluginId } from '../../types/factory';
import { PLUGIN_CATALOG } from '../../data/plugins';
import { analyzeProjectSecurity, generateProjectFiles } from '../../services/androidGenerator';

interface AgentViewProps {
  activeProject: AndroidProject | null;
  onCreateProjectFromAgent: (project: AndroidProject) => void;
  onUpdateProjectFromAgent: (project: AndroidProject) => void;
  onNavigate: (module: ModuleId) => void;
  onExportAndroidZip: (project: AndroidProject) => void;
  onDownloadRepoZip: () => void;
  onNotify: (msg: string) => void;
}

interface AgentLogItem {
  id: string;
  mode: 'create' | 'modify';
  command: string;
  actionTaken: string;
  steps: string[];
  appName: string;
  packageName: string;
  screenCount: number;
  tableCount: number;
  fileCount: number;
  securityNote: string;
  timestamp: string;
}

const EXAMPLE_COMMANDS = [
  'Ek offline Attendance Register app banao jisme Student list, Present/Absent toggle, date picker aur monthly summary ho.',
  'Ek Simple Offline Expense Tracker app banao jisme income/expense entry, category filter aur Room SQLite storage ho.',
  'Build a standalone native Android QR & Document Notes app using CameraX and local SQLite database.',
];

function bumpPatch(versionName: string): string {
  const parts = versionName.split('.').map((n) => parseInt(n, 10));
  if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
    return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  }
  return `${versionName}.1`;
}

export const AgentView: React.FC<AgentViewProps> = ({
  activeProject,
  onCreateProjectFromAgent,
  onUpdateProjectFromAgent,
  onNavigate,
  onExportAndroidZip,
  onDownloadRepoZip,
  onNotify,
}) => {
  const [command, setCommand] = useState('');
  const [mode, setMode] = useState<'create' | 'modify'>('create');
  const [language, setLanguage] = useState<CodeLanguage>('kotlin');
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [logs, setLogs] = useState<AgentLogItem[]>([]);

  const activeFileCount = useMemo(
    () => (activeProject ? generateProjectFiles(activeProject).length : 0),
    [activeProject]
  );

  const handleRunAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = command.trim();
    if (!text) return;

    const effectiveMode: 'create' | 'modify' =
      mode === 'modify' && activeProject ? 'modify' : 'create';

    setIsRunning(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/ai/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command: text,
          mode: effectiveMode,
          language,
          activeProject: effectiveMode === 'modify' ? activeProject : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'AI Agent failed to process command.');
      }

      const spec = data.spec;
      const validPlugins = new Set(PLUGIN_CATALOG.map((p) => p.id));
      const sanitizedPlugins = (Array.isArray(spec.plugins) ? spec.plugins : []).filter(
        (p: string): p is PluginId => validPlugins.has(p as PluginId)
      );

      const screens = (Array.isArray(spec.screens) ? spec.screens : []).map((s: any, si: number) => ({
        id: `scr-${Date.now()}-${si}`,
        name: s.name || `Screen ${si + 1}`,
        layoutName: (s.layoutName || `activity_screen_${si + 1}`)
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_'),
        description: s.description || '',
        components: (Array.isArray(s.components) ? s.components : []).map((c: any, ci: number) => ({
          id: `cmp-${Date.now()}-${si}-${ci}`,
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
          viewId: c.viewId || `view${si}_${ci}`,
          label: c.label || 'View',
          hint: c.hint || undefined,
          widthMode: c.widthMode === 'wrap_content' ? 'wrap_content' : 'match_parent',
          marginTopDp: ci === 0 ? 0 : 12,
          actionType: [
            'none',
            'navigate',
            'add_record',
            'toggle_theme',
            'filter',
            'share',
            'search',
            'open_plugin',
          ].includes(c.actionType)
            ? c.actionType
            : 'none',
          actionTarget: c.actionTarget || undefined,
        })),
      }));

      const tables = (Array.isArray(spec.tables) ? spec.tables : []).map((t: any, ti: number) => ({
        id: `tbl-${Date.now()}-${ti}`,
        name: t.name || `Entity${ti + 1}`,
        tableName: (t.tableName || `table_${ti + 1}`)
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_'),
        columns: (Array.isArray(t.columns) ? t.columns : []).map((c: any, ci: number) => ({
          id: `col-${Date.now()}-${ti}-${ci}`,
          name: c.name || `field${ci + 1}`,
          type: ['Int', 'Long', 'String', 'Boolean', 'Double'].includes(c.type) ? c.type : 'String',
          isPrimary: Boolean(c.isPrimary),
          nullable: Boolean(c.nullable),
        })),
      }));

      const workflows = (Array.isArray(spec.workflows) ? spec.workflows : []).map(
        (w: any, wi: number) => ({
          id: `wf-${Date.now()}-${wi}`,
          trigger: w.trigger || 'User action',
          action: w.action || 'Run native handler',
          targetScreen: w.targetScreen || screens[0]?.name || 'Main Screen',
          usesPlugin: w.usesPlugin || undefined,
        })
      );

      let resultProject: AndroidProject;

      if (effectiveMode === 'modify' && activeProject) {
        const nextVersionCode = activeProject.buildConfig.versionCode + 1;
        const nextVersionName = bumpPatch(activeProject.buildConfig.versionName);

        resultProject = {
          ...activeProject,
          name: spec.name || activeProject.name,
          packageName: spec.packageName || activeProject.packageName,
          summary: spec.summary || activeProject.summary,
          primaryColor: spec.primaryColor || activeProject.primaryColor,
          secondaryColor: spec.secondaryColor || activeProject.secondaryColor,
          navigationType: ['bottom_nav', 'tabs', 'single', 'drawer'].includes(spec.navigationType)
            ? spec.navigationType
            : activeProject.navigationType || 'single',
          toolsIncluded: Array.isArray(spec.toolsIncluded)
            ? spec.toolsIncluded
            : activeProject.toolsIncluded || [],
          sampleItems: Array.isArray(spec.sampleItems)
            ? spec.sampleItems
            : activeProject.sampleItems || [],
          features: Array.isArray(spec.features) ? spec.features : activeProject.features,
          architectureNotes: Array.isArray(spec.architectureNotes)
            ? spec.architectureNotes
            : activeProject.architectureNotes,
          plugins: sanitizedPlugins,
          screens,
          tables,
          workflows,
          buildConfig: {
            ...activeProject.buildConfig,
            versionCode: nextVersionCode,
            versionName: nextVersionName,
          },
          revisions: [
            {
              id: `rev-${Date.now()}`,
              versionCode: activeProject.buildConfig.versionCode,
              versionName: activeProject.buildConfig.versionName,
              timestamp: new Date().toISOString(),
              prompt: text,
              summary: data.actionTaken || 'Updated via AI Agent command.',
              changedAreas: ['Screens', 'Code', 'Manifest'],
              snapshotSpec: {
                name: activeProject.name,
                packageName: activeProject.packageName,
                summary: activeProject.summary,
                primaryColor: activeProject.primaryColor,
                features: activeProject.features,
                plugins: activeProject.plugins,
                screens: activeProject.screens,
                tables: activeProject.tables,
                workflows: activeProject.workflows,
              },
            },
            ...(activeProject.revisions || []),
          ].slice(0, 20),
          updatedAt: new Date().toISOString(),
        };

        onUpdateProjectFromAgent(resultProject);
        onNotify(`Updated ${resultProject.name} to v${nextVersionName}.`);
      } else {
        const slug =
          (spec.name || 'custom-app')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '')
            .slice(0, 24) || 'customapp';

        resultProject = {
          id: `proj-${Date.now()}`,
          name: spec.name || 'Custom Android App',
          packageName: spec.packageName || `com.nicefactory.${slug}`,
          summary: spec.summary || `Standalone native Android app generated from command: ${text}`,
          language,
          minSdk: Number(spec.minSdk) || 24,
          targetSdk: Number(spec.targetSdk) || 35,
          primaryColor: spec.primaryColor || '#0D9488',
          secondaryColor: spec.secondaryColor || '#334155',
          navigationType: ['bottom_nav', 'tabs', 'single', 'drawer'].includes(spec.navigationType)
            ? spec.navigationType
            : 'single',
          toolsIncluded: Array.isArray(spec.toolsIncluded) ? spec.toolsIncluded : [],
          sampleItems: Array.isArray(spec.sampleItems) ? spec.sampleItems : [],
          planApproved: true,
          features: Array.isArray(spec.features) ? spec.features : [],
          architectureNotes: Array.isArray(spec.architectureNotes) ? spec.architectureNotes : [],
          plugins: sanitizedPlugins,
          screens,
          tables,
          workflows,
          buildConfig: {
            variant: 'debug',
            offlineCache: true,
            ramProfile: 'balanced',
            minifyEnabled: false,
            versionCode: 1,
            versionName: '1.0.0',
            ndkEnabled: false,
            keystoreAlias: 'nice-release-key',
          },
          fileOverrides: {},
          snapshots: [],
          revisions: [
            {
              id: `rev-${Date.now()}`,
              versionCode: 1,
              versionName: '1.0.0',
              timestamp: new Date().toISOString(),
              prompt: text,
              summary: data.actionTaken || 'Created brand-new native Android project from command.',
              changedAreas: ['Screens', 'Code', 'Gradle', 'Manifest'],
              snapshotSpec: {
                name: spec.name || 'Custom Android App',
                packageName: spec.packageName || `com.nicefactory.${slug}`,
                summary: spec.summary || '',
                primaryColor: spec.primaryColor || '#0D9488',
                features: Array.isArray(spec.features) ? spec.features : [],
                plugins: sanitizedPlugins,
                screens: [],
                tables: [],
                workflows: [],
              },
            },
          ],
          updatedAt: new Date().toISOString(),
        };

        onCreateProjectFromAgent(resultProject);
        onNotify(`Built brand-new standalone project: ${resultProject.name}`);
      }

      const generatedFiles = generateProjectFiles(resultProject);
      const findings = analyzeProjectSecurity(resultProject, generatedFiles);

      const logItem: AgentLogItem = {
        id: `log-${Date.now()}`,
        mode: effectiveMode,
        command: text,
        actionTaken: data.actionTaken || 'Generated complete native Android project.',
        steps: Array.isArray(data.agentSteps) ? data.agentSteps : [],
        appName: resultProject.name,
        packageName: resultProject.packageName,
        screenCount: resultProject.screens.length,
        tableCount: resultProject.tables.length,
        fileCount: generatedFiles.length,
        securityNote: findings[0]?.title || 'Security scan passed.',
        timestamp: new Date().toISOString(),
      };

      setLogs((prev) => [logItem, ...prev]);
      setCommand('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Agent command failed.');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-teal-600 dark:text-teal-400 mb-1.5">
            Command-Driven Native Android Agent
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            Command दो, बिल्कुल नया Android App बनाओ
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            कोई पुराना ऐप merge नहीं होगा। आप जो command लिखेंगे, AI Agent बिल्कुल शुरुआत से उसी के लिए नया Kotlin/Java + XML + Room SQLite + GitHub Actions APK प्रोजेक्ट बनाएगा।
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadRepoZip}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderArchive className="w-4 h-4" />
          Download Factory Repo ZIP
        </button>
      </section>

      {/* Main Agent Command Composer */}
      <section className="p-5 sm:p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setMode('create')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'create'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Build Brand-New App
            </button>
            <button
              type="button"
              disabled={!activeProject}
              onClick={() => setMode('modify')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                mode === 'modify'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {activeProject ? `Modify: ${activeProject.name}` : 'Modify Active App'}
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(['kotlin', 'java'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLanguage(lang)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  language === lang
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {lang === 'kotlin' ? 'Kotlin' : 'Java'}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleRunAgent} className="space-y-3">
          <textarea
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            rows={4}
            placeholder={
              mode === 'modify' && activeProject
                ? `Command लिखें: "${activeProject.name}" में क्या नया जोड़ना या बदलना है?`
                : 'अपना command लिखें — जैसे: "Ek offline Attendance Register app banao jisme Student list, Present/Absent button aur SQLite report ho."'
            }
            className="w-full px-4 py-3 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500 resize-y"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {EXAMPLE_COMMANDS.map((ex, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setMode('create');
                    setCommand(ex);
                  }}
                  className="text-slate-500 dark:text-slate-400 hover:text-teal-600 dark:hover:text-teal-400 underline underline-offset-4 cursor-pointer"
                >
                  Idea {i + 1}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={isRunning || !command.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              {isRunning
                ? mode === 'modify'
                  ? 'Updating app...'
                  : 'Building new app...'
                : mode === 'modify'
                  ? 'Apply Command to App'
                  : 'Generate Standalone App'}
            </button>
          </div>
        </form>

        {errorMsg && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Active Generated App Summary & Built-in Tools */}
      {activeProject && (
        <section className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-1.5 min-w-0">
              <div className="text-xs font-mono text-teal-600 dark:text-teal-400 tabular-nums">
                Active Standalone App · v{activeProject.buildConfig.versionName} (build{' '}
                {activeProject.buildConfig.versionCode})
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50 truncate">
                {activeProject.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                {activeProject.packageName} · {activeProject.screens.length} screens ·{' '}
                {activeProject.tables.length} tables · {activeFileCount} native files
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => onExportAndroidZip(activeProject)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download APK Project ZIP
              </button>
              <button
                type="button"
                onClick={() => onNavigate('designer')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                GUI Designer
              </button>
              <button
                type="button"
                onClick={() => onNavigate('code')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                Source Code
              </button>
            </div>
          </div>

          {activeProject.toolsIncluded && activeProject.toolsIncluded.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              <span className="font-medium text-slate-900 dark:text-slate-200 mr-2">
                Included tools:
              </span>
              {activeProject.toolsIncluded.join(' · ')}
            </div>
          )}
        </section>
      )}

      {/* Live Agent Execution History */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Agent Execution Log
        </h2>

        {logs.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-center text-sm text-slate-500 dark:text-slate-400">
            ऊपर कोई command लिखकर <strong>Generate Standalone App</strong> दबाएँ। Agent बिल्कुल नया, स्वतंत्र Android प्रोजेक्ट तैयार करेगा और यहाँ हर step का report दिखाएगा।
          </div>
        ) : (
          <div className="space-y-3">
            {logs.map((log) => (
              <div
                key={log.id}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-mono text-teal-600 dark:text-teal-400">
                      {log.mode === 'create' ? 'Created Brand-New App' : 'Modified Existing App'} ·{' '}
                      {log.packageName}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {log.appName} — {log.actionTaken}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Command: “{log.command}”
                    </p>
                  </div>
                  <div className="text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap">
                    {log.screenCount} screens · {log.tableCount} tables · {log.fileCount} files
                  </div>
                </div>

                <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                  {log.steps.map((step, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>

                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                  <span>{log.securityNote}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
