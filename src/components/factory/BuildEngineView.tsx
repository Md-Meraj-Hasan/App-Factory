import React, { useEffect, useMemo, useState } from 'react';
import { Download, FolderArchive, Check } from 'lucide-react';
import { AndroidProject } from '../../types/factory';
import { generateProjectFiles } from '../../services/androidGenerator';
import { computeProjectSha256 } from '../../services/hybridRouter';

interface BuildEngineViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onExportAndroidZip: () => void;
  onDownloadRepoZip: () => void;
}

const TOOLCHAIN = [
  { name: 'JDK 17', role: 'Java & Kotlin bytecode compilation' },
  { name: 'Gradle 8.7', role: 'Build graph orchestration & offline cache' },
  { name: 'Android SDK (API 35)', role: 'Android APIs, platforms & build tools' },
  { name: 'AAPT2', role: 'XML resource compilation & linking' },
  { name: 'D8 / R8', role: 'DEX conversion, shrinking & optimization' },
  { name: 'apksigner', role: 'Debug & user-controlled Release signing' },
  { name: 'zipalign / ZIP Tools', role: 'Byte alignment & final APK packaging' },
];

const PIPELINE_STEPS = [
  'Prepare Kotlin/Java source files and AndroidManifest.xml',
  'Assemble Gradle KTS project files and version config',
  'Verify offline dependency cache and resource references',
  'Compile Java/Kotlin sources with JDK 17',
  'Link XML resources (AAPT2) and build DEX via D8/R8',
  'Package and sign APK (Debug or Release keystore)',
  'Verify installability, permissions & manifest integrity',
  'Save final APK to user-selected storage folder',
];

export const BuildEngineView: React.FC<BuildEngineViewProps> = ({
  project,
  onUpdateProject,
  onExportAndroidZip,
  onDownloadRepoZip,
}) => {
  const cfg = project.buildConfig;
  const files = useMemo(() => generateProjectFiles(project), [project]);
  const gradlePreview = files.find((f) => f.path === 'app/build.gradle.kts')?.content || '';
  const [bundleHash, setBundleHash] = useState('Computing...');

  useEffect(() => {
    let active = true;
    void computeProjectSha256(files).then((h) => {
      if (active) setBundleHash(h);
    });
    return () => {
      active = false;
    };
  }, [files]);

  const updateCfg = (patch: Partial<AndroidProject['buildConfig']>) => {
    onUpdateProject({
      ...project,
      buildConfig: { ...cfg, ...patch },
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Local Android Build Engine
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure Gradle memory limits, offline cache mode, and Debug/Release separation. Exports directly to GitHub Actions or local on-device compilation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExportAndroidZip}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Android Project ZIP
          </button>
          <button
            type="button"
            onClick={onDownloadRepoZip}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            Download GitHub Repo ZIP
          </button>
        </div>
      </div>

      {/* Build Configuration Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 space-y-5">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Build Configuration
            </h3>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="block">
                <span className="text-slate-500 dark:text-slate-400">Build Variant</span>
                <select
                  value={cfg.variant}
                  onChange={(e) =>
                    updateCfg({ variant: e.target.value === 'release' ? 'release' : 'debug' })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="debug">Debug (.debug suffix)</option>
                  <option value="release">Release (User Keystore)</option>
                </select>
              </label>

              <label className="block col-span-2">
                <span className="text-slate-500 dark:text-slate-400">CI Artifact Output</span>
                <select
                  value={cfg.artifactType || 'apk_debug'}
                  onChange={(e) =>
                    updateCfg({
                      artifactType: e.target.value as AndroidProject['buildConfig']['artifactType'],
                      variant: e.target.value === 'apk_debug' ? 'debug' : 'release',
                    })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="apk_debug">Debug APK + SHA-256</option>
                  <option value="apk_release">Release APK + SHA-256</option>
                  <option value="aab">Android App Bundle (AAB) + SHA-256</option>
                </select>
              </label>

              <label className="block">
                <span className="text-slate-500 dark:text-slate-400">Device RAM Profile</span>
                <select
                  value={cfg.ramProfile}
                  onChange={(e) =>
                    updateCfg({
                      ramProfile: e.target.value as AndroidProject['buildConfig']['ramProfile'],
                    })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="low-ram">Low RAM (-Xmx1024m, sequential)</option>
                  <option value="balanced">Balanced (-Xmx2048m)</option>
                  <option value="performance">High RAM (-Xmx4096m)</option>
                </select>
              </label>

              <label className="block">
                <span className="text-slate-500 dark:text-slate-400">Version Code</span>
                <input
                  type="number"
                  min={1}
                  value={cfg.versionCode}
                  onChange={(e) => updateCfg({ versionCode: Math.max(1, Number(e.target.value) || 1) })}
                  className="mt-1 w-full px-3 py-2 font-mono tabular-nums rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="text-slate-500 dark:text-slate-400">Version Name</span>
                <input
                  type="text"
                  value={cfg.versionName}
                  onChange={(e) => updateCfg({ versionName: e.target.value })}
                  className="mt-1 w-full px-3 py-2 font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
              </label>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-700 dark:text-slate-300">
                  Prefer Offline Gradle Cache (<code className="font-mono">--offline</code>)
                </span>
                <input
                  type="checkbox"
                  checked={cfg.offlineCache}
                  onChange={(e) => updateCfg({ offlineCache: e.target.checked })}
                  className="accent-teal-600 w-4 h-4"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-700 dark:text-slate-300">
                  Enable R8 shrinking & obfuscation on Release
                </span>
                <input
                  type="checkbox"
                  checked={cfg.minifyEnabled}
                  onChange={(e) => updateCfg({ minifyEnabled: e.target.checked })}
                  className="accent-teal-600 w-4 h-4"
                />
              </label>
            </div>
          </div>

          {/* Toolchain Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100">
              On-Device Toolchain Components
            </div>
            <table className="w-full text-left text-xs">
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {TOOLCHAIN.map((tool) => (
                  <tr key={tool.name}>
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {tool.name}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{tool.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: 8-step Pipeline & Generated Gradle Preview */}
        <div className="lg:col-span-6 space-y-5">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
              8-Step APK Build Pipeline
            </h3>
            <ol className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
              {PIPELINE_STEPS.map((step, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="font-mono text-slate-400 tabular-nums w-5 shrink-0">
                    0{i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              <strong className="text-slate-700 dark:text-slate-300">Browser Note:</strong> Browsers cannot run JDK, AAPT2, or D8 directly. Export your project ZIP and push to GitHub Actions (included workflow builds the real APK automatically) or run Gradle locally with JDK 17 + Android SDK installed. AI providers are never required for APK compilation.
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="font-mono text-slate-700 dark:text-slate-300">
                app/build.gradle.kts
              </span>
              <span className="inline-flex items-center gap-1 text-teal-600 dark:text-teal-400">
                <Check className="w-3.5 h-3.5" /> Synced
              </span>
            </div>
            <pre className="p-4 font-mono text-xs leading-relaxed overflow-auto max-h-[300px] bg-slate-50 dark:bg-[#080D1A] text-slate-800 dark:text-slate-200">
              <code>{gradlePreview}</code>
            </pre>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Source Bundle SHA-256 Checksum
            </div>
            <code className="block font-mono text-[11px] text-teal-600 dark:text-teal-400 break-all">
              {bundleHash}
            </code>
          </div>
        </div>
      </div>
    </div>
  );
};
