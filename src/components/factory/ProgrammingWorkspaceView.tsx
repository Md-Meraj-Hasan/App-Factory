import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  GitCompare,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AndroidProject } from '../../types/factory';
import { computeLineDiff } from '../../services/workspaceDiff';
import {
  ONLINE_PROGRAMMING_FIELDS,
  probeLocalInferenceServer,
  runLocalServerInference,
  runOnlineWorkspaceAssistant,
  WorkspaceAiResponse,
  WorkspaceTask,
} from '../../services/programmingWorkspaceService';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { CodeEditorPane } from './CodeEditorPane';
import { UI_TOKENS } from '../../ui/designTokens';

interface ProgrammingWorkspaceViewProps {
  projects: AndroidProject[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onOpenAiProviders: () => void;
  onOpenFileManager: () => void;
  onNotify: (msg: string) => void;
}

type MobileTab = 'files' | 'editor' | 'assistant' | 'changes';

const TASK_OPTIONS: Array<{ id: WorkspaceTask; label: string }> = [
  { id: 'generate', label: 'Generate Code' },
  { id: 'fix', label: 'Find & Fix Issues' },
  { id: 'explain', label: 'Explain Code' },
  { id: 'modify_selection', label: 'Modify Selection' },
  { id: 'scaffold', label: 'Missing Files / Structure' },
];

/**
 * Focused Programming Workspace containing ONLY essential workspace functions:
 * Project selection, Open Project, Import Files, New File, File Explorer,
 * Editor, AI Code Assistant, and Diff Viewer.
 * Advanced provider setup, GGUF downloads, SAF permissions, and analyzers live
 * in AI Providers, File Manager, and Developer Tools.
 */
export const ProgrammingWorkspaceView: React.FC<ProgrammingWorkspaceViewProps> = ({
  projects,
  activeProjectId,
  onSelectProject,
  onOpenAiProviders,
  onOpenFileManager,
  onNotify,
}) => {
  const ws = useWorkspace();
  const [mobileTab, setMobileTab] = useState<MobileTab>(ws.files.length > 0 ? 'editor' : 'files');
  const [desktopShowFiles, setDesktopShowFiles] = useState(true);
  const [desktopShowAssistant, setDesktopShowAssistant] = useState(true);
  const [fileFilter, setFileFilter] = useState('');
  const [showNewFile, setShowNewFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [selectedSnippet, setSelectedSnippet] = useState('');
  const [includeSiblings, setIncludeSiblings] = useState(true);

  const [task, setTask] = useState<WorkspaceTask>('generate');
  const [field, setField] = useState<string>('auto');
  const [prompt, setPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResponse, setAiResponse] = useState<WorkspaceAiResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    return q ? ws.files.filter((f) => f.path.toLowerCase().includes(q)) : ws.files;
  }, [ws.files, fileFilter]);

  const pendingOnly = useMemo(
    () => ws.pendingChanges.filter((c) => c.status === 'pending'),
    [ws.pendingChanges]
  );

  const handleSelectProject = (projectId: string) => {
    if (!projectId) return;
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    onSelectProject(projectId);
    ws.loadAndroidProject(target);
    setMobileTab('editor');
  };

  const handleCreateNewFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await ws.createFile(newFilePath);
    if (ok) {
      setNewFilePath('');
      setShowNewFile(false);
      setMobileTab('editor');
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent, oldPath: string) => {
    e.preventDefault();
    const ok = await ws.renameFile(oldPath, renameValue);
    if (ok) setRenamingPath(null);
  };

  const collectContextFiles = (): Array<{ path: string; content: string }> => {
    const picked: Array<{ path: string; content: string }> = [];
    if (ws.activeFile) {
      picked.push({ path: ws.activeFile.path, content: ws.activeFile.content });
    }
    if (includeSiblings) {
      for (const f of ws.files) {
        if (f.path === ws.activePath) continue;
        if (picked.length >= 6) break;
        if (f.content.length <= 24000) picked.push({ path: f.path, content: f.content });
      }
    }
    return picked;
  };

  const handleAskAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = prompt.trim();
    if (!cleaned) return;
    if (task === 'modify_selection' && !selectedSnippet.trim()) {
      ws.setErrorMsg('Highlight code in the Editor first when using "Modify Selection".');
      return;
    }

    setAiBusy(true);
    ws.setErrorMsg(null);
    try {
      const contextFiles = collectContextFiles();
      if (ws.mode === 'online') {
        const res = await runOnlineWorkspaceAssistant({
          prompt: cleaned,
          task,
          field,
          activeFilePath: ws.activePath,
          selectedCode: task === 'modify_selection' ? selectedSnippet : '',
          files: contextFiles,
        });
        if (!res.ok) {
          ws.setErrorMsg(res.error);
          return;
        }
        setAiResponse(res.data);
        ws.setPendingChanges(res.data.changes);
        if (res.data.changes.length > 0) {
          setMobileTab('changes');
          onNotify(`Proposed ${res.data.changes.length} file change(s). Review diff before applying.`);
        } else {
          onNotify('AI response ready.');
        }
        return;
      }

      // Offline Mode strictly uses configured local Ollama / llama.cpp server (never switches to cloud AI)
      let endpoint = 'http://127.0.0.1:11434';
      let savedModel = '';
      try {
        endpoint = localStorage.getItem('naf_offline_server_url') || endpoint;
        savedModel = localStorage.getItem('naf_offline_selected_model') || '';
      } catch {
        // Ignore
      }
      const health = await probeLocalInferenceServer(endpoint);
      if (!health.reachable || health.provider === 'unknown' || health.models.length === 0) {
        ws.setErrorMsg(
          'Offline AI server is not connected or has no models installed. Open AI Providers to configure Ollama / llama.cpp (Offline Mode never calls cloud AI).'
        );
        return;
      }
      const modelToUse = savedModel && health.models.includes(savedModel) ? savedModel : health.models[0];
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const res = await runLocalServerInference({
        endpoint: health.endpoint,
        provider: health.provider,
        model: modelToUse,
        task,
        prompt: cleaned,
        activeFilePath: ws.activePath,
        selectedCode: task === 'modify_selection' ? selectedSnippet : '',
        files: contextFiles,
        signal: controller.signal,
      });
      if (abortRef.current === controller) abortRef.current = null;
      if (!res.ok) {
        ws.setErrorMsg(res.error);
        return;
      }
      setAiResponse(res.data);
      ws.setPendingChanges(res.data.changes);
      if (res.data.changes.length > 0) {
        setMobileTab('changes');
        onNotify(`Local model proposed ${res.data.changes.length} change(s). Review diff before applying.`);
      } else {
        onNotify('Offline model response ready.');
      }
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 min-w-0 w-full max-w-[1600px] mx-auto gap-1.5 sm:gap-2.5 overflow-hidden">
      {/* Ultra-compact Workspace Action Bar */}
      <div className={`rounded-xl px-2 py-1.5 sm:px-3 sm:py-2 flex flex-col gap-1.5 sm:gap-2 shrink-0 ${UI_TOKENS.surface}`}>
        <div className="flex items-center justify-between gap-1.5 overflow-x-auto no-scrollbar">
          {/* Project Selector & Essential Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setDesktopShowFiles((v) => !v)}
              className={`${UI_TOKENS.iconBtn} hidden lg:inline-flex`}
              title={desktopShowFiles ? 'Collapse File Explorer' : 'Expand File Explorer'}
              aria-label={desktopShowFiles ? 'Collapse File Explorer' : 'Expand File Explorer'}
            >
              {desktopShowFiles ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
            </button>
            <select
              value={ws.linkedProjectId || (projects.some((p) => p.id === activeProjectId) ? activeProjectId : '')}
              onChange={(e) => handleSelectProject(e.target.value)}
              aria-label="Select project"
              className={`px-2 py-1.5 text-xs font-medium min-w-[120px] max-w-[165px] sm:max-w-[230px] ${UI_TOKENS.input}`}
            >
              <option value="">
                {ws.files.length > 0 && !ws.linkedProjectId ? `Folder: ${ws.workspaceName}` : 'Select project…'}
              </option>
              {projects.filter((p) => !p.archived).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void ws.openFolder()}
              disabled={ws.busy !== null}
              className="inline-flex items-center justify-center gap-1 min-h-[34px] px-2.5 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
              title="Open project folder"
              aria-label="Open project folder"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Open</span>
            </button>
            <button
              type="button"
              onClick={() => void ws.importFiles()}
              disabled={ws.busy !== null}
              className="inline-flex items-center justify-center gap-1 min-h-[34px] px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
              title="Import files"
              aria-label="Import files"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Import</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setShowNewFile(true);
                setDesktopShowFiles(true);
                setMobileTab('files');
              }}
              className="inline-flex items-center justify-center gap-1 min-h-[34px] px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] whitespace-nowrap shrink-0 cursor-pointer"
              title="New file"
              aria-label="New file"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">New</span>
            </button>
            {ws.dirtyFiles.length > 0 && (
              <button
                type="button"
                onClick={() => void ws.saveAllFiles()}
                disabled={ws.busy !== null}
                className="inline-flex items-center justify-center gap-1 min-h-[34px] px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
                title="Save all modified files"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save ({ws.dirtyFiles.length})</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {ws.undoStack.length > 0 && (
              <button
                type="button"
                onClick={ws.undoLastApply}
                className="inline-flex items-center justify-center gap-1 min-h-[34px] px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Undo</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenFileManager}
              className="hidden sm:inline text-xs text-slate-500 hover:text-teal-600 dark:hover:text-teal-400 cursor-pointer whitespace-nowrap px-1"
            >
              File Manager →
            </button>
            <button
              type="button"
              onClick={() => setDesktopShowAssistant((v) => !v)}
              className={`${UI_TOKENS.iconBtn} hidden lg:inline-flex`}
              title={desktopShowAssistant ? 'Collapse AI Assistant' : 'Expand AI Assistant'}
              aria-label={desktopShowAssistant ? 'Collapse AI Assistant' : 'Expand AI Assistant'}
            >
              {desktopShowAssistant ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Exclusive Panel Switcher */}
        <div className="grid grid-cols-4 gap-1 lg:hidden text-[11px]">
          {(
            [
              { id: 'files', label: `Files (${ws.files.length})` },
              { id: 'editor', label: 'Editor' },
              { id: 'assistant', label: 'AI Assist' },
              { id: 'changes', label: `Diff (${pendingOnly.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`min-h-[32px] py-1 px-1 rounded-lg font-medium border cursor-pointer truncate transition-colors ${
                mobileTab === tab.id
                  ? 'border-teal-500 bg-teal-500/12 text-teal-800 dark:text-teal-300'
                  : 'border-slate-200 dark:border-[#2a2f3b] text-slate-600 dark:text-[#9ca3af]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {ws.errorMsg && (
          <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-300 flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="break-words min-w-0">{ws.errorMsg}</span>
            </div>
            <button type="button" onClick={() => ws.setErrorMsg(null)} aria-label="Dismiss" className="cursor-pointer shrink-0 p-0.5">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Viewport-Filling Workspace Area (exclusive panel switching on mobile, collapsible 3-col on desktop) */}
      <div
        className={`min-h-0 min-w-0 flex-col lg:flex-row gap-2 overflow-hidden ${
          mobileTab === 'changes' ? 'hidden lg:flex lg:flex-1' : 'flex flex-1'
        }`}
      >
        {/* FILE EXPLORER */}
        <section
          className={`rounded-xl overflow-hidden flex-col min-h-0 min-w-0 ${UI_TOKENS.surface} ${
            mobileTab === 'files' ? 'flex flex-1' : 'hidden'
          } ${desktopShowFiles ? 'lg:flex lg:w-[240px] xl:w-[265px] lg:shrink-0 lg:flex-none' : 'lg:hidden'}`}
        >
          <div className="p-3 border-b border-slate-200 dark:border-[#2a2f3b] space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-[#eceef2]">
              <span className="truncate">{ws.workspaceName} ({ws.files.length})</span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder="Filter files…"
                className={`w-full pl-8 pr-2.5 py-1.5 text-xs ${UI_TOKENS.input}`}
              />
            </div>
            {showNewFile && (
              <form onSubmit={(e) => void handleCreateNewFile(e)} className="flex gap-1.5">
                <input
                  type="text"
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  placeholder="src/Main.kt"
                  autoFocus
                  className={`flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono ${UI_TOKENS.input}`}
                />
                <button type="submit" className={UI_TOKENS.btnPrimary}>Add</button>
                <button
                  type="button"
                  onClick={() => setShowNewFile(false)}
                  className={UI_TOKENS.iconBtn}
                  aria-label="Cancel"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-[#20242e]">
            {filteredFiles.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-[#848d9e] space-y-2">
                <FileCode2 className="w-6 h-6 mx-auto opacity-50" />
                <p>Select a project, open a folder, import files, or create a new file.</p>
              </div>
            ) : (
              (() => {
                const seenDirs = new Set<string>();
                const rows: React.ReactNode[] = [];
                for (const f of filteredFiles) {
                  const parts = f.path.split('/');
                  let hidden = false;
                  let accum = '';
                  for (let i = 0; i < parts.length - 1; i++) {
                    accum = accum ? `${accum}/${parts[i]}` : parts[i];
                    if (collapsedDirs[accum]) hidden = true;
                    if (!seenDirs.has(accum) && !fileFilter.trim()) {
                      seenDirs.add(accum);
                      const dirKey = accum;
                      const isCollapsed = Boolean(collapsedDirs[dirKey]);
                      rows.push(
                        <button
                          key={`dir:${dirKey}`}
                          type="button"
                          onClick={() => setCollapsedDirs((prev) => ({ ...prev, [dirKey]: !prev[dirKey] }))}
                          style={{ paddingLeft: `${10 + i * 12}px` }}
                          className="w-full pr-3 py-1.5 text-left text-[11px] font-medium flex items-center gap-1.5 text-slate-600 dark:text-[#9ca3af] hover:bg-slate-50 dark:hover:bg-[#1a1d25] cursor-pointer"
                        >
                          {isCollapsed ? <ChevronRight className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
                          <Folder className="w-3.5 h-3.5 text-amber-500/80 shrink-0" />
                          <span className="truncate font-mono">{parts[i]}</span>
                        </button>
                      );
                    }
                  }
                  if (hidden && !fileFilter.trim()) continue;
                  const isActive = f.path === ws.activePath;
                  const hasPending = pendingOnly.some((c) => c.path === f.path);
                  const fileName = parts[parts.length - 1];
                  const indent = fileFilter.trim() ? 10 : 12 + (parts.length - 1) * 12;

                  rows.push(
                    <div
                      key={f.path}
                      className={`group flex items-center justify-between gap-1 pr-2 text-xs transition-colors ${
                        isActive
                          ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300 font-medium'
                          : 'text-slate-700 dark:text-[#b4bac6] hover:bg-slate-50 dark:hover:bg-[#1a1d25]'
                      }`}
                    >
                      {renamingPath === f.path ? (
                        <form
                          onSubmit={(e) => void handleRenameSubmit(e, f.path)}
                          className="flex items-center gap-1 flex-1 py-1 pl-2"
                        >
                          <input
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            className={`flex-1 min-w-0 px-1.5 py-0.5 text-xs font-mono ${UI_TOKENS.input}`}
                            autoFocus
                          />
                          <button type="submit" className="text-[10px] px-1.5 py-0.5 bg-teal-600 text-white rounded cursor-pointer">
                            OK
                          </button>
                          <button type="button" onClick={() => setRenamingPath(null)} className="text-slate-400 cursor-pointer">
                            <X className="w-3 h-3" />
                          </button>
                        </form>
                      ) : confirmDeletePath === f.path ? (
                        <div className="flex items-center justify-between gap-1 flex-1 py-1.5 pl-3 text-[11px]">
                          <span className="text-rose-500 truncate">Delete {fileName}?</span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                void ws.deleteFile(f.path);
                                setConfirmDeletePath(null);
                              }}
                              className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] cursor-pointer"
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePath(null)}
                              className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[10px] cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              ws.setActivePath(f.path);
                              setSelectedSnippet('');
                              setMobileTab('editor');
                            }}
                            style={{ paddingLeft: `${indent}px` }}
                            className="flex-1 min-w-0 py-2 text-left flex items-center gap-1.5 cursor-pointer"
                          >
                            <span className="font-mono truncate">{fileFilter.trim() ? f.path : fileName}</span>
                            {hasPending && <span className="text-amber-500 font-mono text-[9px] shrink-0">DIFF</span>}
                            {f.modified && <span className="text-teal-500 font-mono text-[10px] shrink-0">●</span>}
                          </button>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingPath(f.path);
                                setRenameValue(fileName);
                                setConfirmDeletePath(null);
                              }}
                              className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 cursor-pointer"
                              title="Rename file"
                              aria-label={`Rename ${fileName}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeletePath(f.path);
                                setRenamingPath(null);
                              }}
                              className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                              title="Delete file"
                              aria-label={`Delete ${fileName}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                }
                return rows;
              })()
            )}
          </div>
        </section>

        {/* CODE EDITOR (Maximum Available Viewport Height) */}
        <section
          className={`rounded-xl overflow-hidden flex-col flex-1 min-h-0 min-w-0 ${UI_TOKENS.surface} ${
            mobileTab === 'editor' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {ws.activeFile ? (
            <>
              <div className="flex items-center gap-0.5 px-1.5 py-1 border-b border-slate-200 dark:border-[#2a2f3b] bg-slate-100/80 dark:bg-[#111318] overflow-x-auto no-scrollbar shrink-0">
                {(ws.openTabs.length > 0 ? ws.openTabs : [ws.activeFile.path]).map((tabPath) => {
                  const tf = ws.files.find((f) => f.path === tabPath);
                  if (!tf) return null;
                  const isAct = tabPath === ws.activeFile!.path;
                  const shortName = tabPath.split('/').pop() || tabPath;
                  return (
                    <div
                      key={tabPath}
                      className={`flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-t-md text-[11px] font-mono shrink-0 border-b-2 transition-colors ${
                        isAct
                          ? 'bg-white dark:bg-[#181b22] border-teal-500 text-slate-900 dark:text-[#eceef2] font-medium'
                          : 'border-transparent text-slate-500 hover:bg-white/60 dark:hover:bg-[#181b22]/60'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => ws.setActivePath(tabPath)}
                        className="cursor-pointer whitespace-nowrap min-h-[26px]"
                        title={tabPath}
                      >
                        {tf.modified && <span className="text-amber-500 mr-1">●</span>}
                        {shortName}
                      </button>
                      <button
                        type="button"
                        aria-label={`Close ${shortName}`}
                        onClick={() => ws.closeTab(tabPath)}
                        className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
              <CodeEditorPane
                filePath={ws.activeFile.path}
                content={ws.activeFile.content}
                modified={Boolean(ws.activeFile.modified)}
                saveStatus={
                  ws.busy !== null
                    ? 'saving'
                    : ws.activeFile.modified
                      ? 'unsaved'
                      : ws.lastSaveVerification === 'PASS' && (ws.activeFile.contentUri || (ws.safTreeUri && ws.activeFile.source === 'saf'))
                        ? 'saved-verified'
                        : 'saved-memory'
                }
                hasBom={Boolean(ws.activeFile.hasBom)}
                eol={ws.activeFile.eol || 'LF'}
                sizeBytes={ws.activeFile.sizeBytes}
                truncated={Boolean(ws.activeFile.truncated)}
                canUndo={(ws.historyByPath[ws.activeFile.path]?.undo.length || 0) > 0}
                canRedo={(ws.historyByPath[ws.activeFile.path]?.redo.length || 0) > 0}
                busy={ws.busy !== null}
                fillHeight
                onChange={(val) => ws.updateFileContent(ws.activeFile!.path, val)}
                onSelectionChange={setSelectedSnippet}
                onToggleEol={() => ws.toggleEol(ws.activeFile!.path)}
                onUndo={() => ws.undoFile(ws.activeFile!.path)}
                onRedo={() => ws.redoFile(ws.activeFile!.path)}
                onSave={() => void ws.saveActiveFile()}
                onSaveAs={() => void ws.saveFileAs(ws.activeFile)}
                onOpenFile={() => void ws.importFiles()}
                onNewFile={() => {
                  setShowNewFile(true);
                  setDesktopShowFiles(true);
                  setMobileTab('files');
                }}
                onRevert={() => ws.revertFile(ws.activeFile!.path)}
                onStaticCheck={() => undefined}
                onCopyNotify={onNotify}
                errorMarkers={[]}
              />
            </>
          ) : (
            <div className="flex-1 min-h-[260px] flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500 dark:text-[#848d9e] gap-3">
              <FileCode2 className="w-8 h-8 opacity-40" />
              <p className="max-w-xs">Select a project, open a folder, or import files to begin editing.</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button type="button" onClick={() => void ws.openFolder()} className={UI_TOKENS.btnPrimary}>
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Open Folder</span>
                </button>
                <button type="button" onClick={() => void ws.importFiles()} className={UI_TOKENS.btnSecondary}>
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import Files</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* COMPACT AI CODE ASSISTANT */}
        <section
          className={`rounded-xl p-3.5 space-y-3 overflow-y-auto min-h-0 min-w-0 ${UI_TOKENS.surface} ${
            mobileTab === 'assistant' ? 'flex flex-col flex-1' : 'hidden'
          } ${desktopShowAssistant ? 'lg:flex lg:flex-col lg:w-[300px] xl:w-[340px] lg:shrink-0 lg:flex-none' : 'lg:hidden'}`}
        >
          <div className="flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
              <Sparkles className="w-4 h-4 text-teal-500" />
              <span>AI Code Assistant</span>
            </div>
            <button
              type="button"
              onClick={onOpenAiProviders}
              className="text-[11px] text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
            >
              AI Providers →
            </button>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111318] text-xs w-full">
            <button
              type="button"
              onClick={() => ws.setMode('online')}
              className={`flex-1 py-1.5 rounded-md font-medium cursor-pointer ${
                ws.mode === 'online'
                  ? 'bg-white dark:bg-[#181b22] text-teal-700 dark:text-teal-300 shadow-sm'
                  : 'text-slate-500 dark:text-[#848d9e]'
              }`}
            >
              Online AI
            </button>
            <button
              type="button"
              onClick={() => ws.setMode('offline')}
              className={`flex-1 py-1.5 rounded-md font-medium cursor-pointer ${
                ws.mode === 'offline'
                  ? 'bg-white dark:bg-[#181b22] text-amber-700 dark:text-amber-300 shadow-sm'
                  : 'text-slate-500 dark:text-[#848d9e]'
              }`}
            >
              Offline AI
            </button>
          </div>

          <form onSubmit={(e) => void handleAskAssistant(e)} className="space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
              <select
                value={task}
                onChange={(e) => setTask(e.target.value as WorkspaceTask)}
                aria-label="Assistant task"
                className={`w-full px-2.5 py-2 ${UI_TOKENS.input}`}
              >
                {TASK_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
              {ws.mode === 'online' && (
                <select
                  value={field}
                  onChange={(e) => setField(e.target.value)}
                  aria-label="Programming field"
                  className={`w-full px-2.5 py-2 ${UI_TOKENS.input}`}
                >
                  {ONLINE_PROGRAMMING_FIELDS.map((opt) => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
              )}
            </div>

            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={4}
              placeholder="Ask to generate, explain, refactor, or fix code in your active files…"
              className={`w-full p-3 rounded-xl resize-y ${UI_TOKENS.input}`}
            />

            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-[#9ca3af] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSiblings}
                  onChange={(e) => setIncludeSiblings(e.target.checked)}
                  className="accent-teal-600"
                />
                <span>Include related files</span>
              </label>
              <button
                type="submit"
                disabled={!prompt.trim() || aiBusy}
                className={UI_TOKENS.btnPrimary}
              >
                {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>Ask AI</span>
              </button>
            </div>
          </form>

          {aiResponse && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#111318] border border-teal-500/30 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-[#eceef2]">
                  {aiResponse.modelLabel || 'Assistant Response'}
                </span>
                {aiResponse.changes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMobileTab('changes')}
                    className="font-mono text-[10px] font-semibold text-teal-600 dark:text-teal-400 cursor-pointer"
                  >
                    {pendingOnly.length} diff(s)
                  </button>
                )}
              </div>
              <div className="text-slate-700 dark:text-[#cbd5e1] whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto">
                {aiResponse.summary}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* DIFF VIEWER (Exclusive tab on mobile so it NEVER stacks under Editor) */}
      <section
        className={`rounded-xl overflow-hidden flex-col min-w-0 ${UI_TOKENS.surface} ${
          mobileTab === 'changes'
            ? 'flex flex-1 min-h-0'
            : ws.pendingChanges.length > 0
              ? 'hidden lg:flex lg:max-h-[34vh] lg:shrink-0'
              : 'hidden'
        }`}
      >
        <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-[#2a2f3b] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
            <GitCompare className="w-4 h-4 text-teal-500" />
            <span>Diff Viewer ({pendingOnly.length} pending)</span>
          </div>
          {pendingOnly.length > 1 && (
            <button
              type="button"
              onClick={() => void ws.applyAllPendingChanges()}
              className={UI_TOKENS.btnPrimary}
            >
              <Check className="w-3.5 h-3.5" />
              <span>Apply All ({pendingOnly.length})</span>
            </button>
          )}
        </div>

        {ws.pendingChanges.length === 0 ? (
          <div className="p-5 text-xs text-slate-500 dark:text-[#848d9e]">
            Proposed file edits from the AI Code Assistant appear here as line-by-line diffs before modifying any file.
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-200 dark:divide-[#2a2f3b]">
            {ws.pendingChanges.map((chg) => {
              const existing = ws.files.find((f) => f.path === chg.path);
              const diff = computeLineDiff(existing?.content || '', chg.content);
              return (
                <div key={chg.id} className="p-3 sm:p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-slate-900 dark:text-[#eceef2] break-all">
                        {chg.path}{' '}
                        <span className="text-[10px] uppercase text-teal-600 dark:text-teal-400">
                          [{existing ? 'modify' : 'create'}]
                        </span>
                        <span className="ml-2 text-[10px] text-emerald-600 dark:text-emerald-400">+{diff.added}</span>
                        <span className="ml-1.5 text-[10px] text-rose-600 dark:text-rose-400">-{diff.removed}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">{chg.reason}</div>
                    </div>
                    {chg.status === 'pending' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => ws.rejectProposedChange(chg.id)}
                          className={UI_TOKENS.btnSecondary}
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => void ws.applyProposedChange(chg)}
                          className={UI_TOKENS.btnPrimary}
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Apply Change</span>
                        </button>
                      </div>
                    ) : (
                      <span
                        className={`font-mono text-[10px] font-semibold uppercase ${
                          chg.status === 'applied' ? 'text-teal-600 dark:text-teal-400' : 'text-slate-400'
                        }`}
                      >
                        {chg.status}
                      </span>
                    )}
                  </div>
                  <div className="rounded-xl bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto max-h-64 border border-slate-800">
                    {diff.lines.slice(0, 260).map((line, li) => (
                      <div
                        key={li}
                        className={`px-3 py-0.5 whitespace-pre ${
                          line.type === 'add'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : line.type === 'remove'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'text-slate-400'
                        }`}
                      >
                        {line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  '}
                        {line.text}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
