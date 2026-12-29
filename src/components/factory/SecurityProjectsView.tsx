import React, { useMemo, useRef, useState } from 'react';
import { Download, Github, Loader2, Plus, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { AndroidProject, PluginId, ScreenSpec } from '../../types/factory';
import { analyzeProjectSecurity, generateProjectFiles } from '../../services/androidGenerator';
import { PERMISSION_EXPLANATIONS, PLUGIN_CATALOG } from '../../data/plugins';
import { postAiJson } from '../../services/aiClient';
import { saveAs } from 'file-saver';

interface SecurityViewProps {
  project: AndroidProject;
  focusedSection?: 'all' | 'manifest' | 'dependencies';
}

export const SecurityView: React.FC<SecurityViewProps> = ({
  project,
  focusedSection = 'all',
}) => {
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
      {(focusedSection === 'all' || focusedSection === 'manifest') && (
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
      )}

      <div className={`grid grid-cols-1 ${focusedSection === 'all' ? 'lg:grid-cols-2' : ''} gap-6`}>
        {/* Permission Analyzer */}
        {(focusedSection === 'all' || focusedSection === 'manifest') && (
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
        )}

        {/* Dependency License Checker */}
        {(focusedSection === 'all' || focusedSection === 'dependencies') && (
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
        )}
      </div>
    </div>
  );
};

interface GitHubImportResponse {
  ok: boolean;
  repo: string;
  branch: string;
  subPath?: string;
  isPrivate: boolean;
  appName: string;
  packageName: string;
  description: string;
  language: 'kotlin' | 'java';
  minSdk: number;
  targetSdk: number;
  primaryColor: string;
  screens: ScreenSpec[];
  plugins: string[];
  features: string[];
  fileCount: number;
  skippedCount: number;
  truncated: boolean;
  files: Record<string, string>;
}

interface ProjectsManagerViewProps {
  projects: AndroidProject[];
  activeProjectId: string;
  conversationCounts?: Record<string, number>;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string) => void;
  onAddProject?: (project: AndroidProject) => void;
  onUpdateProject?: (updated: AndroidProject) => void;
  onBuildProject?: (project: AndroidProject) => void;
  onExportProject?: (project: AndroidProject) => void;
  onDeleteProject: (id: string) => void;
  onImportProjects: (imported: AndroidProject[]) => void;
  onNotify: (msg: string) => void;
}

export const ProjectsManagerView: React.FC<ProjectsManagerViewProps> = ({
  projects,
  activeProjectId,
  conversationCounts = {},
  onSelectProject,
  onCreateProject,
  onAddProject,
  onUpdateProject,
  onBuildProject,
  onExportProject,
  onDeleteProject,
  onImportProjects,
  onNotify,
}) => {
  const [newName, setNewName] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [showGithubImport, setShowGithubImport] = useState(false);
  const [ghUrl, setGhUrl] = useState('');
  const [ghBranch, setGhBranch] = useState('');
  const [ghSubPath, setGhSubPath] = useState('');
  const [ghImporting, setGhImporting] = useState(false);
  const [ghError, setGhError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{ name: string; description: string; instructions: string; githubRepo: string }>({
    name: '',
    description: '',
    instructions: '',
    githubRepo: '',
  });
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreateProject(trimmed);
    setNewName('');
  };

  const handleStartEdit = (p: AndroidProject, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(p.id);
    setEditForm({
      name: p.name,
      description: p.description || p.summary || '',
      instructions: p.instructions || '',
      githubRepo: p.githubRepo || '',
    });
  };

  const handleSaveEdit = (p: AndroidProject) => {
    if (!onUpdateProject || !editForm.name.trim()) return;
    onUpdateProject({
      ...p,
      name: editForm.name.trim(),
      description: editForm.description.trim(),
      summary: editForm.description.trim() || p.summary,
      instructions: editForm.instructions.trim(),
      githubRepo: editForm.githubRepo.trim() || undefined,
      updatedAt: new Date().toISOString(),
    });
    setEditingId(null);
    onNotify(`Updated project "${editForm.name.trim()}".`);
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

  const closeGithubModal = () => {
    if (ghImporting) return;
    setShowGithubImport(false);
    setGhError('');
  };

  const handleImportGithubRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = ghUrl.trim();
    if (!trimmedUrl) {
      setGhError('Enter a GitHub repository URL (e.g. https://github.com/owner/repo or owner/repo).');
      return;
    }

    setGhImporting(true);
    setGhError('');
    try {
      const result = await postAiJson<GitHubImportResponse>(
        '/api/github/import-repo',
        {
          url: trimmedUrl,
          branch: ghBranch.trim() || undefined,
          subPath: ghSubPath.trim() || undefined,
        },
        90000
      );

      if (!result.ok) {
        setGhError(
          result.fallbackToLocal
            ? result.reason || 'Could not reach the backend server. Check your Server URL in Build & GitHub.'
            : result.error
        );
        return;
      }

      const data = result.data;
      const now = new Date().toISOString();
      const imported: AndroidProject = {
        id: `proj-gh-${Date.now()}`,
        name: data.appName,
        packageName: data.packageName,
        summary: data.description,
        description: data.description,
        language: data.language,
        minSdk: data.minSdk || 24,
        targetSdk: data.targetSdk || 35,
        primaryColor: data.primaryColor || '#0D9488',
        planApproved: true,
        features: data.features || [],
        architectureNotes: [
          `Imported from GitHub ${data.repo} (${data.branch}${data.subPath ? `/${data.subPath}` : ''})`,
        ],
        plugins: (data.plugins || []) as PluginId[],
        screens: data.screens || [],
        tables: [],
        workflows: [],
        buildConfig: {
          variant: 'debug',
          offlineCache: true,
          ramProfile: 'balanced',
          minifyEnabled: false,
          versionCode: 1,
          versionName: '1.0.0',
          ndkEnabled: false,
          keystoreAlias: 'debug',
          artifactType: 'apk_debug',
        },
        fileOverrides: data.files || {},
        snapshots: [],
        revisions: [],
        githubRepo: data.repo,
        importedFromGithub: {
          repo: data.repo,
          branch: data.branch,
          subPath: data.subPath,
          importedAt: now,
          fileCount: data.fileCount,
        },
        updatedAt: now,
      };

      if (onAddProject) {
        onAddProject(imported);
      } else {
        onImportProjects([imported, ...projects]);
      }

      setShowGithubImport(false);
      setGhUrl('');
      setGhBranch('');
      setGhSubPath('');
      setGhError('');

      const noteParts: string[] = [`Imported "${imported.name}" (${data.fileCount} files)`];
      if (data.truncated) noteParts.push('capped at 60 files');
      if (data.skippedCount > 0) noteParts.push(`${data.skippedCount} skipped`);
      onNotify(`${noteParts.join(' · ')}. Ready in APK Agent.`);
    } finally {
      setGhImporting(false);
    }
  };

  const visibleProjects = projects.filter((p) => (showArchived ? Boolean(p.archived) : !p.archived));

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#2a2f3b]">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-[#eceef2]">
            My APKs
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#848d9e]">
            Your Android APK projects. Select any APK to update features, fix screenshot bugs with AI, export ZIP, or build on GitHub.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] cursor-pointer"
          >
            {showArchived ? 'Show active' : `Archived (${projects.filter((p) => p.archived).length})`}
          </button>
          <button
            type="button"
            onClick={() => {
              setGhError('');
              setShowGithubImport(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-teal-600/40 dark:border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300 hover:bg-teal-500/20 cursor-pointer"
          >
            <Github className="w-3.5 h-3.5" />
            Import GitHub
          </button>
          <button
            type="button"
            onClick={handleBackupAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Backup JSON
          </button>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] cursor-pointer"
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
          placeholder="New Android project name…"
          className="flex-1 px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#181b22] border border-slate-200 dark:border-[#2a2f3b] text-slate-900 dark:text-[#eceef2] focus:outline-none focus:ring-2 focus:ring-teal-500/40"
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

      {visibleProjects.length === 0 ? (
        <div className="p-8 rounded-xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-center text-xs text-slate-500 dark:text-[#848d9e]">
          {showArchived ? 'No archived projects.' : 'No projects yet. Create a blank project above or ask the AI Agent in chat.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleProjects.map((p) => {
            const isActive = p.id === activeProjectId;
            const isEditing = editingId === p.id;
            const overrideCount = Object.keys(p.fileOverrides || {}).length;
            const chatCount = conversationCounts[p.id] || 0;

            return (
              <div
                key={p.id}
                onClick={() => !isEditing && onSelectProject(p.id)}
                className={`p-5 rounded-xl border transition-colors ${isEditing ? '' : 'cursor-pointer'} ${
                  isActive
                    ? 'bg-teal-500/5 border-teal-600/50 dark:border-teal-400/50'
                    : 'bg-white dark:bg-[#181b22] border-slate-200 dark:border-[#2a2f3b] hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {isEditing ? (
                  <div className="space-y-2.5 text-xs" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="text"
                      value={editForm.name}
                      onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="Project name"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#111318]"
                    />
                    <input
                      type="text"
                      value={editForm.description}
                      onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))}
                      placeholder="Description"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#111318]"
                    />
                    <textarea
                      value={editForm.instructions}
                      onChange={(e) => setEditForm((f) => ({ ...f, instructions: e.target.value }))}
                      rows={2}
                      placeholder="Project-specific AI instructions…"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#111318] resize-none"
                    />
                    <input
                      type="text"
                      value={editForm.githubRepo}
                      onChange={(e) => setEditForm((f) => ({ ...f, githubRepo: e.target.value }))}
                      placeholder="GitHub repo (owner/repo)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#111318] font-mono"
                    />
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-[#2a2f3b] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(p)}
                        className="px-3 py-1 rounded-md bg-teal-600 text-white font-medium cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-[#eceef2] truncate">
                        {p.name}
                      </h3>
                      <div className="flex items-center gap-1 shrink-0">
                        {onUpdateProject && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => handleStartEdit(p, e)}
                              className="px-1.5 py-0.5 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdateProject({ ...p, archived: !p.archived, updatedAt: new Date().toISOString() });
                                onNotify(p.archived ? `Restored "${p.name}".` : `Archived "${p.name}".`);
                              }}
                              className="px-1.5 py-0.5 text-[11px] text-slate-500 hover:text-amber-600 cursor-pointer"
                            >
                              {p.archived ? 'Restore' : 'Archive'}
                            </button>
                          </>
                        )}
                        {projects.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteProject(p.id);
                            }}
                            title="Delete project"
                            className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 mt-1 truncate">
                      {p.packageName}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-[#9ca3af] mt-2 line-clamp-2">
                      {p.description || p.summary}
                    </p>
                    {p.githubRepo && (
                      <p
                        className="font-mono text-[11px] text-teal-700 dark:text-teal-400 mt-1.5 truncate"
                        title={
                          p.importedFromGithub
                            ? `${p.importedFromGithub.repo} (${p.importedFromGithub.branch}${p.importedFromGithub.subPath ? `/${p.importedFromGithub.subPath}` : ''})`
                            : p.githubRepo
                        }
                      >
                        {p.githubRepo}
                        {p.importedFromGithub && (
                          <span className="font-sans text-[10.5px] text-slate-500 dark:text-[#848d9e] ml-1.5">
                            · GitHub import ({p.importedFromGithub.branch})
                          </span>
                        )}
                      </p>
                    )}
                    <div className="mt-4 pt-3 border-t border-slate-200 dark:border-[#2a2f3b] space-y-2.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                        <span>
                          {p.screens.length} scr · {overrideCount} fixes · {chatCount} chats
                        </span>
                        <span>{isActive ? 'Active' : p.language}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => onSelectProject(p.id)}
                          className="px-2.5 py-1.5 text-[11.5px] font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 transition-colors cursor-pointer"
                        >
                          Update with AI
                        </button>
                        {onBuildProject && (
                          <button
                            type="button"
                            onClick={() => onBuildProject(p)}
                            className="px-2.5 py-1.5 text-[11.5px] font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] transition-colors cursor-pointer"
                          >
                            Build APK
                          </button>
                        )}
                        {onExportProject && (
                          <button
                            type="button"
                            onClick={() => onExportProject(p)}
                            className="px-2.5 py-1.5 text-[11.5px] font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] transition-colors cursor-pointer"
                          >
                            ZIP
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {showGithubImport && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="github-import-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-[1px]"
          onClick={closeGithubModal}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeGithubModal();
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#2a2f3b]">
              <div className="flex items-center gap-2">
                <Github className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <h3 id="github-import-title" className="text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
                  Import from GitHub Repo
                </h3>
              </div>
              <button
                type="button"
                onClick={closeGithubModal}
                disabled={ghImporting}
                aria-label="Close modal"
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleImportGithubRepo} className="p-5 space-y-4">
              <p className="text-xs text-slate-500 dark:text-[#848d9e]">
                Load real Android source files from a public or connected private GitHub repository into APK Agent so you can update UI, add tools, push changes, and rebuild the APK.
              </p>

              <div className="space-y-1.5">
                <label htmlFor="gh-import-url" className="block text-xs font-medium text-slate-700 dark:text-[#d1d5db]">
                  Repository URL or owner/repo
                </label>
                <input
                  id="gh-import-url"
                  type="text"
                  autoFocus
                  value={ghUrl}
                  onChange={(e) => setGhUrl(e.target.value)}
                  disabled={ghImporting}
                  placeholder="https://github.com/owner/repo"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b] text-slate-900 dark:text-[#eceef2] focus:outline-none focus:ring-2 focus:ring-teal-500/40 disabled:opacity-60"
                />
                <p className="text-[11px] text-slate-400 dark:text-[#6b7280]">
                  Supports <span className="font-mono">/tree/branch/subfolder</span> links directly.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="gh-import-branch" className="block text-xs font-medium text-slate-700 dark:text-[#d1d5db]">
                    Branch <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="gh-import-branch"
                    type="text"
                    value={ghBranch}
                    onChange={(e) => setGhBranch(e.target.value)}
                    disabled={ghImporting}
                    placeholder="main"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b] text-slate-900 dark:text-[#eceef2] focus:outline-none focus:ring-2 focus:ring-teal-500/40 disabled:opacity-60"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="gh-import-subpath" className="block text-xs font-medium text-slate-700 dark:text-[#d1d5db]">
                    Subfolder <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="gh-import-subpath"
                    type="text"
                    value={ghSubPath}
                    onChange={(e) => setGhSubPath(e.target.value)}
                    disabled={ghImporting}
                    placeholder="generated-apps/my-app"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b] text-slate-900 dark:text-[#eceef2] focus:outline-none focus:ring-2 focus:ring-teal-500/40 disabled:opacity-60"
                  />
                </div>
              </div>

              {ghError && (
                <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-200">
                  {ghError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeGithubModal}
                  disabled={ghImporting}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={ghImporting || !ghUrl.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-teal-600 hover:bg-teal-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  {ghImporting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Importing…
                    </>
                  ) : (
                    <>
                      <Github className="w-3.5 h-3.5" />
                      Import Project
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
