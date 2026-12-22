import React, { useMemo, useState } from 'react';
import { AndroidProject } from '../../types/factory';
import { generateProjectFiles } from '../../services/androidGenerator';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { ACTION_ICONS } from '../../ui/iconRegistry';

interface FileManagerViewProps {
  activeProject: AndroidProject | null;
  onUpdateProject: (updated: AndroidProject) => void;
  onExportAndroidZip: (project: AndroidProject) => void;
  onDownloadRepoZip: () => void;
  onOpenInEditor: () => void;
  onNotify: (msg: string) => void;
}

type FileManagerTab = 'workspace' | 'project';

export const FileManagerView: React.FC<FileManagerViewProps> = ({
  activeProject,
  onUpdateProject,
  onExportAndroidZip,
  onDownloadRepoZip,
  onOpenInEditor,
  onNotify,
}) => {
  const ws = useWorkspace();
  const [tab, setTab] = useState<FileManagerTab>(ws.files.length > 0 || !activeProject ? 'workspace' : 'project');
  const [query, setQuery] = useState('');
  const [newFilePath, setNewFilePath] = useState('');
  const [newFolderPath, setNewFolderPath] = useState('');
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  // Android project file list
  const projectFiles = useMemo(
    () => (activeProject ? generateProjectFiles(activeProject) : []),
    [activeProject]
  );
  const generatedBasePaths = useMemo(() => {
    if (!activeProject) return new Set<string>();
    return new Set(generateProjectFiles({ ...activeProject, fileOverrides: {} }).map((f) => f.path));
  }, [activeProject]);

  const filteredWsFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? ws.files.filter((f) => f.path.toLowerCase().includes(q)) : ws.files;
  }, [ws.files, query]);

  const filteredProjectFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? projectFiles.filter((f) => f.path.toLowerCase().includes(q)) : projectFiles;
  }, [projectFiles, query]);

  const handleCreateWsFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFilePath.trim()) return;
    const ok = await ws.createFile(newFilePath);
    if (ok) setNewFilePath('');
  };

  const handleCreateWsFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderPath.trim()) return;
    const ok = await ws.createFolder(newFolderPath);
    if (ok) setNewFolderPath('');
  };

  const handleCreateProjectFile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    const cleaned = newFilePath.trim().replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..')) {
      onNotify('Enter a valid relative file path (no leading / or ..).');
      return;
    }
    if (projectFiles.some((f) => f.path === cleaned)) {
      onNotify(`File already exists: ${cleaned}`);
      return;
    }
    const starter = cleaned.endsWith('.kt')
      ? `package ${activeProject.packageName}\n\n// Added via File Manager\n`
      : '';
    onUpdateProject({
      ...activeProject,
      fileOverrides: { ...activeProject.fileOverrides, [cleaned]: starter },
      updatedAt: new Date().toISOString(),
    });
    setNewFilePath('');
    onNotify(`Created ${cleaned}.`);
  };

  const handleDeleteOrRevertProjectFile = (path: string) => {
    if (!activeProject) return;
    const isCustom = !generatedBasePaths.has(path);
    const nextOverrides = { ...activeProject.fileOverrides };
    delete nextOverrides[path];
    onUpdateProject({ ...activeProject, fileOverrides: nextOverrides, updatedAt: new Date().toISOString() });
    onNotify(isCustom ? `Deleted ${path}.` : `Reverted ${path}.`);
  };

  const handleRenameProjectFile = (oldPath: string) => {
    if (!activeProject) return;
    const target = renameValue.trim().replace(/^\/+/, '');
    if (!target || target.includes('..') || target === oldPath) {
      setRenameTarget(null);
      return;
    }
    const content = projectFiles.find((f) => f.path === oldPath)?.content || '';
    const nextOverrides = { ...activeProject.fileOverrides };
    if (!generatedBasePaths.has(oldPath)) delete nextOverrides[oldPath];
    nextOverrides[target] = content;
    onUpdateProject({ ...activeProject, fileOverrides: nextOverrides, updatedAt: new Date().toISOString() });
    setRenameTarget(null);
    onNotify(`Renamed to ${target}.`);
  };

  const handleDuplicateProjectFile = (path: string) => {
    if (!activeProject) return;
    const content = projectFiles.find((f) => f.path === path)?.content || '';
    const dot = path.lastIndexOf('.');
    const copyPath = dot > 0 ? `${path.slice(0, dot)}Copy${path.slice(dot)}` : `${path}.copy`;
    onUpdateProject({
      ...activeProject,
      fileOverrides: { ...activeProject.fileOverrides, [copyPath]: content },
      updatedAt: new Date().toISOString(),
    });
    onNotify(`Duplicated to ${copyPath}.`);
  };

  const OpenIcon = ACTION_ICONS.open;
  const UploadIcon = ACTION_ICONS.upload;
  const DownloadIcon = ACTION_ICONS.download;
  const SaveIcon = ACTION_ICONS.save;
  const NewFileIcon = ACTION_ICONS.newFile;
  const ZipIcon = ACTION_ICONS.zip;
  const SearchIcon = ACTION_ICONS.search;
  const SecurityIcon = ACTION_ICONS.security;
  const CodeIcon = ACTION_ICONS.codeFile;
  const DeleteIcon = ACTION_ICONS.delete;
  const RevertIcon = ACTION_ICONS.revert;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#2a2f3b]">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-[#eceef2] flex items-center gap-2">
            <OpenIcon className={ICON_SIZES.md} />
            <span>File Manager</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#848d9e]">
            Browse, import, export, organize folders, and verify storage / Android SAF permissions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onDownloadRepoZip} className={UI_TOKENS.btnSecondary}>
            <ZipIcon className={ICON_SIZES.xs} />
            <span>Repo ZIP</span>
          </button>
          {activeProject && (
            <button
              type="button"
              onClick={() => onExportAndroidZip(activeProject)}
              className={UI_TOKENS.btnSecondary}
            >
              <DownloadIcon className={ICON_SIZES.xs} />
              <span>Export App ZIP</span>
            </button>
          )}
        </div>
      </div>

      {/* Storage Permissions Status */}
      <section className={`rounded-xl p-4 space-y-3 ${UI_TOKENS.surface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
            <SecurityIcon className={`${ICON_SIZES.sm} text-teal-600 dark:text-teal-400`} />
            <span>Storage &amp; SAF Permissions</span>
          </div>
          {ws.safTreeUri && ws.inApk && (
            <button
              type="button"
              onClick={() => void ws.verifySafPermission()}
              disabled={ws.busy !== null}
              className={UI_TOKENS.btnSecondary}
            >
              Verify SAF Permission
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          {[
            { label: 'Read access', value: ws.accessStatus.readAccess },
            { label: 'Write access', value: ws.accessStatus.writeAccess },
            { label: 'Last save verify', value: ws.lastSaveVerification },
            {
              label: 'Storage mode',
              value: ws.safTreeUri ? 'Android SAF' : ws.inApk ? 'APK (No Folder)' : 'Browser Workspace',
            },
          ].map((stat) => {
            const ok = stat.value === 'GRANTED' || stat.value === 'PASS';
            const bad = stat.value === 'DENIED' || stat.value === 'FAIL';
            return (
              <div key={stat.label} className="p-3 rounded-lg bg-slate-50 dark:bg-[#111318] border border-slate-200 dark:border-[#2a2f3b]">
                <div className="text-[11px] text-slate-500 dark:text-[#848d9e]">{stat.label}</div>
                <div className={`font-mono font-semibold mt-1 ${ok ? UI_TOKENS.stateSuccess : bad ? UI_TOKENS.stateError : 'text-slate-800 dark:text-[#eceef2]'}`}>
                  {stat.value}
                </div>
              </div>
            );
          })}
        </div>
        {ws.safRevoked && (
          <p className="text-xs text-rose-600 dark:text-rose-400">
            SAF folder permission was revoked or became read-only. Tap <strong>Open Folder</strong> below to re-grant persistent read/write access.
          </p>
        )}
      </section>

      {/* Tab Switcher */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-[#2a2f3b] overflow-x-auto no-scrollbar">
        {[
          { id: 'workspace' as const, label: `Workspace Files (${ws.files.length})` },
          { id: 'project' as const, label: `Project Files (${projectFiles.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              tab === t.id
                ? 'border-teal-500 text-teal-700 dark:text-teal-300'
                : 'border-transparent text-slate-600 dark:text-[#9ca3af] hover:text-slate-900 dark:hover:text-[#eceef2]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filter Input */}
      <div className="relative max-w-sm">
        <SearchIcon className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter files by path…"
          className={`w-full pl-8 pr-3 py-2 text-xs ${UI_TOKENS.input}`}
        />
      </div>

      {tab === 'workspace' && (
        <div className="space-y-4">
          {/* Actions Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void ws.openFolder()}
              disabled={ws.busy !== null}
              className={UI_TOKENS.btnPrimary}
            >
              <OpenIcon className={ICON_SIZES.xs} />
              <span>{ws.inApk ? 'Open Folder (SAF / SD)' : 'Open Folder'}</span>
            </button>
            <button
              type="button"
              onClick={() => void ws.importFiles()}
              disabled={ws.busy !== null}
              className={UI_TOKENS.btnSecondary}
            >
              <UploadIcon className={ICON_SIZES.xs} />
              <span>Import Files</span>
            </button>
            {ws.dirtyFiles.length > 0 && (
              <button
                type="button"
                onClick={() => void ws.saveAllFiles()}
                disabled={ws.busy !== null}
                className={UI_TOKENS.btnSecondary}
              >
                <SaveIcon className={ICON_SIZES.xs} />
                <span>Save All ({ws.dirtyFiles.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void ws.exportZip()}
              disabled={ws.files.length === 0 || ws.busy !== null}
              className={UI_TOKENS.btnSecondary}
            >
              <DownloadIcon className={ICON_SIZES.xs} />
              <span>Export Workspace ZIP</span>
            </button>
            {ws.files.length > 0 && !confirmClear && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className={UI_TOKENS.btnDanger}
              >
                Clear
              </button>
            )}
            {confirmClear && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-rose-600 dark:text-rose-400">Clear open files?</span>
                <button
                  type="button"
                  onClick={() => {
                    ws.clearWorkspace();
                    setConfirmClear(false);
                  }}
                  className={UI_TOKENS.btnDanger}
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className={UI_TOKENS.btnSecondary}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {/* Persisted Android SAF Folders */}
          {ws.inApk && ws.persistedFolders.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500 font-medium">Saved SAF folders:</span>
              {ws.persistedFolders.map((pf) => (
                <button
                  key={pf.uri}
                  type="button"
                  onClick={() => {
                    if (!pf.accessible) {
                      onNotify(`Folder "${pf.name}" permission revoked. Re-open to restore access.`);
                      return;
                    }
                    void ws.loadSafTree(pf.uri, pf.name);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border cursor-pointer ${
                    pf.accessible
                      ? 'border-slate-200 dark:border-[#2a2f3b] hover:bg-slate-100 dark:hover:bg-[#232833]'
                      : 'border-rose-500/40 text-rose-600 dark:text-rose-400'
                  }`}
                >
                  <OpenIcon className="w-3 h-3" />
                  <span>{pf.name}{!pf.accessible ? ' (Revoked)' : ''}</span>
                </button>
              ))}
            </div>
          )}

          {/* Create File & Folder */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <form onSubmit={(e) => void handleCreateWsFile(e)} className="flex gap-2 min-w-0">
              <input
                type="text"
                value={newFilePath}
                onChange={(e) => setNewFilePath(e.target.value)}
                placeholder="New file (e.g. src/helper.kt)"
                className={`flex-1 min-w-0 px-3 py-2 text-xs font-mono ${UI_TOKENS.input}`}
              />
              <button type="submit" className={UI_TOKENS.btnSecondary}>
                <NewFileIcon className={ICON_SIZES.xs} />
                <span>File</span>
              </button>
            </form>
            <form onSubmit={(e) => void handleCreateWsFolder(e)} className="flex gap-2 min-w-0">
              <input
                type="text"
                value={newFolderPath}
                onChange={(e) => setNewFolderPath(e.target.value)}
                placeholder="New folder (e.g. src/utils)"
                className={`flex-1 min-w-0 px-3 py-2 text-xs font-mono ${UI_TOKENS.input}`}
              />
              <button type="submit" className={UI_TOKENS.btnSecondary}>
                <OpenIcon className={ICON_SIZES.xs} />
                <span>Folder</span>
              </button>
            </form>
          </div>

          {ws.errorMsg && <p className="text-xs text-rose-600 dark:text-rose-400">{ws.errorMsg}</p>}

          {/* Workspace File List */}
          <div className={`rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-[#2a2f3b] ${UI_TOKENS.surface}`}>
            {filteredWsFiles.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-[#848d9e]">
                No workspace files loaded. Open a folder, import files, or load a project inside Programming Workspace.
              </div>
            ) : (
              filteredWsFiles.map((f) => {
                const fileName = f.path.split('/').pop() || f.path;
                return (
                  <div key={f.path} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <CodeIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {renameTarget === f.path ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void ws.renameFile(f.path, renameValue).then((ok) => {
                              if (ok) setRenameTarget(null);
                            });
                          }}
                          className="flex items-center gap-1.5 flex-1"
                        >
                          <input
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            className={`flex-1 px-2 py-1 text-xs font-mono ${UI_TOKENS.input}`}
                            autoFocus
                          />
                          <button type="submit" className={UI_TOKENS.btnPrimary}>Save</button>
                          <button type="button" onClick={() => setRenameTarget(null)} className={UI_TOKENS.btnSecondary}>Cancel</button>
                        </form>
                      ) : (
                        <span className="font-mono truncate text-slate-800 dark:text-[#eceef2]">{f.path}</span>
                      )}
                      {f.modified && <span className="text-[10px] font-mono text-amber-500 shrink-0">unsaved</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          ws.setActivePath(f.path);
                          onOpenInEditor();
                        }}
                        className={UI_TOKENS.btnSecondary}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void ws.saveFileAs(f)}
                        className={UI_TOKENS.btnSecondary}
                        title={ws.inApk ? 'Save As via Android SAF' : 'Download file'}
                      >
                        Save As
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget(f.path);
                          setRenameValue(fileName);
                        }}
                        className={UI_TOKENS.btnSecondary}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => void ws.deleteFile(f.path)}
                        className={UI_TOKENS.btnDanger}
                        aria-label={`Delete ${fileName}`}
                      >
                        <DeleteIcon className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === 'project' && (
        <div className="space-y-4">
          {!activeProject ? (
            <div className={`rounded-xl p-8 text-center text-xs text-slate-500 dark:text-[#848d9e] ${UI_TOKENS.surface}`}>
              No active Android project selected. Create or select one inside App Builder.
            </div>
          ) : (
            <>
              <form onSubmit={handleCreateProjectFile} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  placeholder={`app/src/main/java/${activeProject.packageName.replace(/\./g, '/')}/Helper.kt`}
                  className={`flex-1 min-w-0 sm:min-w-[220px] px-3 py-2 text-xs font-mono ${UI_TOKENS.input}`}
                />
                <button type="submit" className={UI_TOKENS.btnPrimary}>
                  <NewFileIcon className={ICON_SIZES.xs} />
                  <span>Create file</span>
                </button>
              </form>

              <div className={`rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-[#2a2f3b] max-h-[540px] overflow-y-auto ${UI_TOKENS.surface}`}>
                {filteredProjectFiles.map((f) => {
                  const isCustom = !generatedBasePaths.has(f.path);
                  return (
                    <div key={f.path} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <CodeIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        {renameTarget === f.path ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleRenameProjectFile(f.path);
                            }}
                            className="flex items-center gap-1.5 flex-1"
                          >
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              className={`flex-1 px-2 py-1 text-xs font-mono ${UI_TOKENS.input}`}
                              autoFocus
                            />
                            <button type="submit" className={UI_TOKENS.btnPrimary}>Save</button>
                          </form>
                        ) : (
                          <span className="font-mono truncate text-slate-800 dark:text-[#eceef2]">{f.path}</span>
                        )}
                        {isCustom && <span className="text-[10px] font-mono text-teal-600 dark:text-teal-400">custom</span>}
                        {!isCustom && f.modified && <span className="text-[10px] font-mono text-amber-500">edited</span>}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            ws.loadAndroidProject(activeProject);
                            ws.setActivePath(f.path);
                            onOpenInEditor();
                          }}
                          className={UI_TOKENS.btnSecondary}
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenameTarget(f.path);
                            setRenameValue(f.path);
                          }}
                          className={UI_TOKENS.btnSecondary}
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateProjectFile(f.path)}
                          className={UI_TOKENS.btnSecondary}
                        >
                          Duplicate
                        </button>
                        {(isCustom || f.modified) && (
                          <button
                            type="button"
                            onClick={() => handleDeleteOrRevertProjectFile(f.path)}
                            className={UI_TOKENS.btnDanger}
                          >
                            {isCustom ? <DeleteIcon className="w-3 h-3" /> : <RevertIcon className="w-3 h-3" />}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
