import React, { useMemo, useRef, useState } from 'react';
import { Download, Plus, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { AndroidProject } from '../../types/factory';
import { analyzeProjectSecurity, generateProjectFiles } from '../../services/androidGenerator';
import { PERMISSION_EXPLANATIONS, PLUGIN_CATALOG } from '../../data/plugins';
import { saveAs } from 'file-saver';

interface SecurityViewProps {
  project: AndroidProject;
}

export const SecurityView: React.FC<SecurityViewProps> = ({ project }) => {
  const files = useMemo(() => generateProjectFiles(project), [project]);
  const findings = useMemo(() => analyzeProjectSecurity(project, files), [project, files]);
  const enabledPlugins = PLUGIN_CATALOG.filter((p) => project.plugins.includes(p.id));
  const permissions = Array.from(new Set(enabledPlugins.flatMap((p) => p.permissions)));

  const handleExportSecurityReport = () => {
    const report = {
      appName: project.name,
      packageName: project.packageName,
      scannedFiles: files.length,
      generatedAt: new Date().toISOString(),
      permissions,
      findings,
      note: 'Static source audit only. Does not replace runtime penetration or physical Android device testing.',
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' });
    saveAs(blob, `${project.packageName.replace(/[^a-z0-9._-]+/gi, '-')}-security-report.json`);
  };

  return (
    <div className="space-y-8">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Security, Permissions & Dependency Licenses
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Static audit of secrets, network config, exported components, permissions, file sharing, path traversal, temp files, logging, WebView bridges, and Gradle dependencies.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportSecurityReport}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Export Report (JSON)
        </button>
      </div>

      {/* Secret & Code Scanner */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          Automated Static Security Scanner ({findings.length})
        </h3>
        <div className="space-y-2.5">
          {findings.map((f) => (
            <div
              key={f.id}
              className={`p-4 rounded-xl border text-xs ${
                f.severity === 'critical'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-200'
                  : f.severity === 'warning'
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="font-semibold flex flex-wrap items-center gap-1.5">
                <span>
                  {f.severity === 'critical' ? 'Critical · ' : f.severity === 'warning' ? 'Warning · ' : ''}
                  {f.title}
                </span>
                {f.category && (
                  <span className="text-[10px] font-mono opacity-70 uppercase">[{f.category}]</span>
                )}
              </div>
              <p className="mt-1 opacity-85">{f.detail}</p>
              {f.evidence && (
                <p className="mt-1 font-mono text-[11px] opacity-75 break-all">Evidence: {f.evidence}</p>
              )}
              {f.remediation && (
                <p className="mt-1 opacity-90">
                  <strong>Remediation:</strong> {f.remediation}
                </p>
              )}
              {f.file && <p className="mt-1 font-mono opacity-65">{f.file}</p>}
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Permission Analyzer */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100">
            Manifest Permission Analyzer
          </div>
          <table className="w-full text-left text-xs">
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {permissions.map((perm) => {
                const info = PERMISSION_EXPLANATIONS[perm];
                return (
                  <tr key={perm}>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {info?.label || perm.split('.').pop()}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 mt-0.5">{perm}</div>
                      {info?.note && (
                        <div className="text-slate-500 dark:text-slate-400 mt-1">{info.note}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right align-top font-mono text-[11px]">
                      <span
                        className={
                          info?.risk === 'high'
                            ? 'text-rose-600 dark:text-rose-400'
                            : info?.risk === 'medium'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-teal-600 dark:text-teal-400'
                        }
                      >
                        {info?.risk || 'low'}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {permissions.length === 0 && (
                <tr>
                  <td className="p-4 text-slate-400">No extra Android permissions requested.</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        {/* Dependency License Checker */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-slate-100">
            Dependency License Checker
          </div>
          <table className="w-full text-left text-xs">
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              <tr>
                <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                  AndroidX Core / AppCompat / Material 3
                </td>
                <td className="py-3 px-4 text-right font-mono text-slate-500">Apache-2.0</td>
              </tr>
              {enabledPlugins.map((p) => (
                <tr key={p.id}>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {p.name}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-500">{p.license}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            Release APK signing keys stay strictly under user control (never committed to Git or bundled in source code).
          </div>
        </section>
      </div>
    </div>
  );
};

interface ProjectsManagerViewProps {
  projects: AndroidProject[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string) => void;
  onDeleteProject: (id: string) => void;
  onImportProjects: (imported: AndroidProject[]) => void;
  onNotify: (msg: string) => void;
}

export const ProjectsManagerView: React.FC<ProjectsManagerViewProps> = ({
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
  onImportProjects,
  onNotify,
}) => {
  const [newName, setNewName] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreateProject(trimmed);
    setNewName('');
  };

  const handleBackupAll = () => {
    const blob = new Blob([JSON.stringify(projects, null, 2)], { type: 'application/json' });
    saveAs(blob, `nice-app-factory-workspace-backup.json`);
    onNotify('Exported workspace JSON backup.');
  };

  const handleRestore = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].id && parsed[0].screens) {
          onImportProjects(parsed);
          onNotify(`Restored ${parsed.length} project(s) from backup.`);
        } else {
          onNotify('Invalid backup file structure.');
        }
      } catch {
        onNotify('Could not read JSON backup file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Isolated Project Workspaces
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Keep multiple Android apps isolated. Changes in one project never affect another.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleBackupAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Backup JSON
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Restore
          </button>
          <input ref={fileRef} type="file" accept="application/json" onChange={handleRestore} className="hidden" />
        </div>
      </div>

      <form onSubmit={handleCreate} className="flex gap-2 max-w-lg">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New Android project name..."
          className="flex-1 px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={!newName.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Project
        </button>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {projects.map((p) => {
          const isActive = p.id === activeProjectId;
          return (
            <div
              key={p.id}
              onClick={() => onSelectProject(p.id)}
              className={`p-5 rounded-xl border transition-colors cursor-pointer ${
                isActive
                  ? 'bg-teal-500/5 border-teal-600/50 dark:border-teal-400/50'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {p.name}
                </h3>
                {projects.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteProject(p.id);
                    }}
                    title="Delete project"
                    className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <p className="font-mono text-[11px] text-slate-500 mt-1 truncate">
                {p.packageName}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 line-clamp-2">
                {p.summary}
              </p>
              <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                <span>
                  {p.screens.length} screens · {p.tables.length} tables
                </span>
                <span>{isActive ? 'Active' : p.language}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
