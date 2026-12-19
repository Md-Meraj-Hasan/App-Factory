import React, { useState } from 'react';
import {
  AlertCircle,
  Download,
  FolderArchive,
  History,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { AndroidProject, PluginId, RevisionEntry } from '../../types/factory';
import { PLUGIN_CATALOG } from '../../data/plugins';
import { postAiJson } from '../../services/aiClient';
import { buildLocalAgentResponse } from '../../services/localAgentEngine';

interface ChangesRebuildViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onExportAndroidZip: () => void;
  onDownloadRepoZip: () => void;
  onNotify: (msg: string) => void;
}

const QUICK_CHANGES = [
  'Home Screen par Ek Favorite Songs card aur Quick Shuffle button add karo.',
  'Biometric App Lock plugin enable karo aur accent color royal blue (#2563EB) kar do.',
  'Ek Settings Screen add karo jisme Theme toggle, Sleep Timer default, aur Audio Quality option ho.',
];

function bumpPatchVersion(versionName: string): string {
  const parts = versionName.split('.').map((n) => parseInt(n, 10));
  if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
    return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  }
  return `${versionName}.1`;
}

export const ChangesRebuildView: React.FC<ChangesRebuildViewProps> = ({
  project,
  onUpdateProject,
  onExportAndroidZip,
  onDownloadRepoZip,
  onNotify,
}) => {
  const [changeRequest, setChangeRequest] = useState('');
  const [isApplying, setIsApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSummary, setLastSummary] = useState<{
    version: string;
    build: number;
    summary: string;
    areas: string[];
  } | null>(null);

  const revisions = project.revisions || [];

  const handleApplyChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const request = changeRequest.trim();
    if (!request) return;

    setIsApplying(true);
    setErrorMsg(null);
    setLastSummary(null);

    try {
      const result = await postAiJson<{
        spec: any;
        changeSummary?: string;
        changedAreas?: string[];
      }>('/api/ai/modify', {
        changeRequest: request,
        currentProject: project,
      });
      let data: { spec: any; changeSummary?: string; changedAreas?: string[] };
      if (result.ok) {
        data = result.data;
      } else if (result.fallbackToLocal) {
        const local = buildLocalAgentResponse(request, 'modify', project.language, project);
        data = {
          spec: local.spec,
          changeSummary: local.actionTaken,
          changedAreas: ['Screens', 'Code', 'Manifest'],
        };
      } else {
        throw new Error(result.error);
      }

      const spec = data.spec;
      const validPluginIds = new Set(PLUGIN_CATALOG.map((p) => p.id));
      const nextPlugins = (Array.isArray(spec.plugins) ? spec.plugins : project.plugins).filter(
        (p: string): p is PluginId => validPluginIds.has(p as PluginId)
      );

      const nextVersionCode = project.buildConfig.versionCode + 1;
      const nextVersionName = bumpPatchVersion(project.buildConfig.versionName);

      // Save current state as rollback point in revision history
      const prevSnapshot: RevisionEntry = {
        id: `rev-${Date.now()}`,
        versionCode: project.buildConfig.versionCode,
        versionName: project.buildConfig.versionName,
        timestamp: new Date().toISOString(),
        prompt: request,
        summary: data.changeSummary || 'Applied requested changes.',
        changedAreas: Array.isArray(data.changedAreas) ? data.changedAreas : ['Project'],
        snapshotSpec: {
          name: project.name,
          packageName: project.packageName,
          summary: project.summary,
          primaryColor: project.primaryColor,
          features: project.features,
          plugins: project.plugins,
          screens: project.screens,
          tables: project.tables,
          workflows: project.workflows,
        },
      };

      const nextProject: AndroidProject = {
        ...project,
        name: spec.name || project.name,
        packageName: spec.packageName || project.packageName,
        summary: spec.summary || project.summary,
        primaryColor: spec.primaryColor || project.primaryColor,
        features: Array.isArray(spec.features) ? spec.features : project.features,
        plugins: nextPlugins,
        screens: (Array.isArray(spec.screens) ? spec.screens : project.screens).map(
          (s: any, si: number) => ({
            id: `scr-${Date.now()}-${si}`,
            name: s.name || `Screen ${si + 1}`,
            layoutName: (s.layoutName || `activity_screen_${si + 1}`)
              .toLowerCase()
              .replace(/[^a-z0-9_]/g, '_'),
            description: s.description || '',
            components: (Array.isArray(s.components) ? s.components : []).map(
              (c: any, ci: number) => ({
                id: `cmp-${Date.now()}-${si}-${ci}`,
                type: ['toolbar', 'text', 'button', 'input', 'card', 'image', 'list', 'tabs'].includes(
                  c.type
                )
                  ? c.type
                  : 'text',
                viewId: c.viewId || `view${si}_${ci}`,
                label: c.label || 'View',
                hint: c.hint || undefined,
                widthMode: c.widthMode === 'wrap_content' ? 'wrap_content' : 'match_parent',
                marginTopDp: ci === 0 ? 0 : 12,
              })
            ),
          })
        ),
        tables: (Array.isArray(spec.tables) ? spec.tables : project.tables).map(
          (t: any, ti: number) => ({
            id: `tbl-${Date.now()}-${ti}`,
            name: t.name || `Entity${ti + 1}`,
            tableName: (t.tableName || `table_${ti + 1}`)
              .toLowerCase()
              .replace(/[^a-z0-9_]/g, '_'),
            columns: (Array.isArray(t.columns) ? t.columns : []).map((c: any, ci: number) => ({
              id: `col-${Date.now()}-${ti}-${ci}`,
              name: c.name || `field${ci + 1}`,
              type: ['Int', 'Long', 'String', 'Boolean', 'Double'].includes(c.type)
                ? c.type
                : 'String',
              isPrimary: Boolean(c.isPrimary),
              nullable: Boolean(c.nullable),
            })),
          })
        ),
        workflows: (Array.isArray(spec.workflows) ? spec.workflows : project.workflows).map(
          (w: any, wi: number) => ({
            id: `wf-${Date.now()}-${wi}`,
            trigger: w.trigger || 'Action',
            action: w.action || 'Execute handler',
            targetScreen: w.targetScreen || 'Home Screen',
            usesPlugin: w.usesPlugin || undefined,
          })
        ),
        buildConfig: {
          ...project.buildConfig,
          versionCode: nextVersionCode,
          versionName: nextVersionName,
        },
        revisions: [prevSnapshot, ...revisions].slice(0, 20),
        updatedAt: new Date().toISOString(),
      };

      onUpdateProject(nextProject);
      setChangeRequest('');
      setLastSummary({
        version: nextVersionName,
        build: nextVersionCode,
        summary: data.changeSummary || 'Updated project specification and source code.',
        areas: Array.isArray(data.changedAreas) ? data.changedAreas : [],
      });
      onNotify(`Updated to v${nextVersionName} (build ${nextVersionCode}). Ready to export new APK project.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to apply change request.');
    } finally {
      setIsApplying(false);
    }
  };

  const handleRollbackRevision = (rev: RevisionEntry) => {
    const snap = rev.snapshotSpec;
    if (!snap || snap.screens.length === 0) {
      onNotify('Initial seed snapshot has no previous screens to restore.');
      return;
    }
    onUpdateProject({
      ...project,
      name: snap.name,
      packageName: snap.packageName,
      summary: snap.summary,
      primaryColor: snap.primaryColor,
      features: snap.features,
      plugins: snap.plugins,
      screens: snap.screens,
      tables: snap.tables,
      workflows: snap.workflows,
      buildConfig: {
        ...project.buildConfig,
        versionCode: rev.versionCode,
        versionName: rev.versionName,
      },
      updatedAt: new Date().toISOString(),
    });
    onNotify(`Restored ${project.name} back to v${rev.versionName} (build ${rev.versionCode}).`);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-teal-600 dark:text-teal-400 mb-1 font-mono tabular-nums">
            Current Build: v{project.buildConfig.versionName} · Build {project.buildConfig.versionCode}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Change & Rebuild APK
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            जो भी बदलाव चाहिए उसे हिंदी, Hinglish या English में लिखें। AI पुराने काम करने वाले कोड को सुरक्षित रखते हुए बदलाव लागू करेगा, Version Code बढ़ाएगा, CHANGELOG अपडेट करेगा और नया APK-ready प्रोजेक्ट तैयार कर देगा।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onExportAndroidZip}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export v{project.buildConfig.versionName} ZIP
          </button>
          <button
            type="button"
            onClick={onDownloadRepoZip}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            Factory Repo ZIP
          </button>
        </div>
      </div>

      {/* Iterative Change Form */}
      <form
        onSubmit={handleApplyChange}
        className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="change-request-input"
            className="text-sm font-semibold text-slate-900 dark:text-slate-100"
          >
            What change do you want in {project.name}?
          </label>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            v{project.buildConfig.versionName} → v{bumpPatchVersion(project.buildConfig.versionName)}
          </span>
        </div>

        <textarea
          id="change-request-input"
          value={changeRequest}
          onChange={(e) => setChangeRequest(e.target.value)}
          rows={3}
          placeholder="उदाहरण: Settings screen जोड़ो, Sleep Timer को 30 min default करो, और Biometric lock enable कर दो।"
          className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500 resize-y"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {QUICK_CHANGES.map((sample, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setChangeRequest(sample)}
                className="text-xs text-slate-500 dark:text-slate-400 hover:text-teal-600 dark:hover:text-teal-400 underline underline-offset-4 cursor-pointer"
              >
                Example {idx + 1}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={isApplying || !changeRequest.trim()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isApplying && <Loader2 className="w-4 h-4 animate-spin" />}
            {isApplying ? 'Applying changes...' : 'Apply Change & Bump Version'}
          </button>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {lastSummary && (
          <div className="p-4 rounded-lg bg-teal-500/10 border border-teal-600/30 space-y-2 text-xs text-slate-800 dark:text-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-teal-700 dark:text-teal-300 font-mono">
                Ready: v{lastSummary.version} (build {lastSummary.build})
              </span>
              <button
                type="button"
                onClick={onExportAndroidZip}
                className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-300 underline cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download New Project ZIP
              </button>
            </div>
            <p className="leading-relaxed">{lastSummary.summary}</p>
            {lastSummary.areas.length > 0 && (
              <p className="text-slate-500 dark:text-slate-400">
                Updated: {lastSummary.areas.join(' · ')}
              </p>
            )}
          </div>
        )}
      </form>

      {/* How the Self-Building APK Loop Works */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-mono text-slate-400 mb-1">01</div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Requirement या Change लिखें
          </h3>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            चाहे नया ऐप हो या पुराने ऐप में बदलाव, AI Architect और Change Engine आपके Kotlin/Java, XML, Room DB और Gradle को तुरंत अपडेट करते हैं।
          </p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-mono text-slate-400 mb-1">02</div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Versioned ZIP डाउनलोड करें
          </h3>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            हर बदलाव पर versionCode और CHANGELOG.md अपने आप अपडेट होते हैं और पुराना वर्ज़न rollback के लिए सुरक्षित रहता है।
          </p>
        </div>
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-mono text-slate-400 mb-1">03</div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            GitHub Actions से नया APK पाएँ
          </h3>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            ZIP में शामिल <code className="font-mono">.github/workflows/build-android-apk.yml</code> हर push पर असली installable Debug APK compile करके डाउनलोड के लिए देता है।
          </p>
        </div>
      </section>

      {/* Revision History */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            APK Revision History
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2.5 px-4 font-medium">Version</th>
                <th className="py-2.5 px-4 font-medium">Change Request</th>
                <th className="py-2.5 px-4 font-medium">Updated Areas</th>
                <th className="py-2.5 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {revisions.map((rev) => (
                <tr key={rev.id}>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    v{rev.versionName} (#{rev.versionCode})
                  </td>
                  <td className="py-3 px-4 max-w-md">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {rev.summary}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {rev.prompt}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {rev.changedAreas.join(' · ')}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {rev.snapshotSpec.screens.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => handleRollbackRevision(rev)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Rollback
                      </button>
                    ) : (
                      <span className="text-slate-400">Baseline</span>
                    )}
                  </td>
                </tr>
              ))}
              {revisions.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-slate-400">
                    No revisions logged yet. Submit a change above to start versioned builds.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
