import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  GitCompare,
  Globe,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import {
  applyLineEnding,
  detectEncodingAndEol,
  searchAcrossFiles,
} from '../../services/codeHighlight';
import {
  computeLineDiff,
  isSafeRelativePath,
  normalizeRelativePath,
  runStaticCodeInspection,
  shouldIgnoreWorkspacePath,
  StaticIssueFinding,
} from '../../services/workspaceDiff';
import {
  DEFAULT_LOCAL_MODEL_CATALOG,
  exportWorkspaceZip,
  isRunningInsideApk,
  LocalAiRuntimeStatus,
  LocalServerHealth,
  OFFLINE_DS_PROMPTS,
  ONLINE_PROGRAMMING_FIELDS,
  openBrowserDirectory,
  probeLocalInferenceServer,
  runLocalServerInference,
  runOnlineWorkspaceAssistant,
  saveBrowserFileHandle,
  supportsBrowserDirectoryPicker,
  WorkspaceAiResponse,
  WorkspaceFile,
  WorkspaceMode,
  WorkspaceProposedChange,
  WorkspaceTask,
} from '../../services/programmingWorkspaceService';
import { evaluateWorkspaceAccessStatus } from '../../services/agentRepairService';
import { createAndroidSafAdapter } from '../../services/fileAccessAdapters';
import { checkPhoneSafAvailability } from '../../services/mobileDeviceBridge';
import {
  createSafWorkspaceEntry,
  deleteLocalGgufModel,
  deleteSafWorkspaceEntry,
  downloadLocalGgufModel,
  fetchLocalAiStatus,
  getPersistedPhoneSafFolders,
  listSafWorkspaceFiles,
  PersistedSafFolder,
  pickPhoneSafFolder,
  readSafWorkspaceFile,
  renameSafWorkspaceEntry,
  subscribeLocalModelProgress,
  writeSafWorkspaceFile,
} from '../../services/mobileDeviceBridge';
import { CodeEditorPane } from './CodeEditorPane';

interface ProgrammingWorkspaceViewProps {
  onNotify: (msg: string) => void;
}

type MobileTab = 'files' | 'editor' | 'assistant' | 'changes';

interface UndoSnapshot {
  path: string;
  hadFile: boolean;
  previousContent: string;
}

const TASK_OPTIONS: Array<{ id: WorkspaceTask; label: string }> = [
  { id: 'generate', label: 'Generate Code' },
  { id: 'fix', label: 'Find & Fix Issues' },
  { id: 'explain', label: 'Explain Code' },
  { id: 'modify_selection', label: 'Modify Selection' },
  { id: 'scaffold', label: 'Missing Files / Structure' },
];

export const ProgrammingWorkspaceView: React.FC<ProgrammingWorkspaceViewProps> = ({ onNotify }) => {
  const inApk = isRunningInsideApk();

  const [mode, setMode] = useState<WorkspaceMode>('online');
  const [mobileTab, setMobileTab] = useState<MobileTab>('assistant');
  const [workspaceName, setWorkspaceName] = useState<string>('Untitled Workspace');
  const [safTreeUri, setSafTreeUri] = useState<string | null>(null);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [activePath, setActivePath] = useState<string>('');
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [fileFilter, setFileFilter] = useState('');
  const [projectSearchQuery, setProjectSearchQuery] = useState('');
  const [showNewFile, setShowNewFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderPath, setNewFolderPath] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [confirmDiscardAction, setConfirmDiscardAction] = useState<'open-folder' | 'clear' | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({});
  const [persistedFolders, setPersistedFolders] = useState<PersistedSafFolder[]>([]);
  const [historyByPath, setHistoryByPath] = useState<Record<string, { undo: string[]; redo: string[] }>>({});
  const [selectedSnippet, setSelectedSnippet] = useState('');
  const [includeSiblings, setIncludeSiblings] = useState(true);

  const [task, setTask] = useState<WorkspaceTask>('generate');
  const [field, setField] = useState<string>('auto');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [aiResponse, setAiResponse] = useState<WorkspaceAiResponse | null>(null);
  const [pendingChanges, setPendingChanges] = useState<WorkspaceProposedChange[]>([]);
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [staticFindings, setStaticFindings] = useState<StaticIssueFinding[] | null>(null);

  // Genuine Local AI Model Runtime State
  const [localStatus, setLocalStatus] = useState<LocalAiRuntimeStatus>({
    source: inApk ? 'native-android' : 'browser-sandbox',
    nativeRuntimePresent: false,
    runtimeDetail: inApk
      ? 'Tap Refresh Runtime to inspect device RAM, storage, and packaged llama.cpp runtime.'
      : 'Browser mode cannot store GGUF models in Android app-private storage or load native libllama_jni.so. Connect a local 127.0.0.1 Ollama/llama.cpp server, or use Online AI.',
    totalRamMb: 0,
    availableRamMb: 0,
    freeStorageMb: 0,
    modelsDir: 'filesDir/local-ai/models',
    models: DEFAULT_LOCAL_MODEL_CATALOG,
  });
  const [modelProgress, setModelProgress] = useState<{ modelId: string; percent: number; message: string } | null>(null);
  const [failedDownloads, setFailedDownloads] = useState<Record<string, string>>({});
  const [localServerUrl, setLocalServerUrl] = useState(() => {
    try {
      return localStorage.getItem('naf_offline_server_url') || 'http://127.0.0.1:11434';
    } catch {
      return 'http://127.0.0.1:11434';
    }
  });
  const [localServerHealth, setLocalServerHealth] = useState<LocalServerHealth | null>(null);
  const [selectedLocalModel, setSelectedLocalModel] = useState(() => {
    try {
      return localStorage.getItem('naf_offline_selected_model') || '';
    } catch {
      return '';
    }
  });

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const inferenceAbortRef = useRef<AbortController | null>(null);
  const [safRevoked, setSafRevoked] = useState(false);
  const [lastSaveVerification, setLastSaveVerification] = useState<'PASS' | 'FAIL' | 'NOT RUN'>('NOT RUN');

  const activeFile = useMemo(
    () => files.find((f) => f.path === activePath) || null,
    [files, activePath]
  );

  const workspaceAccess = useMemo(() => {
    const hasFsHandle = files.some((f) => Boolean(f.fsHandle));
    const storageMode = safTreeUri
      ? 'saf'
      : hasFsHandle
        ? 'fs-handle'
        : files.length > 0
          ? 'memory-readonly'
          : 'none';
    return evaluateWorkspaceAccessStatus({
      storageMode,
      hasFiles: files.length > 0,
      canWrite: Boolean(safTreeUri || hasFsHandle),
      safRevoked,
      hasLogSource: staticFindings !== null,
    });
  }, [safTreeUri, files, safRevoked, staticFindings]);

  const dirtyFiles = useMemo(() => files.filter((f) => f.modified), [files]);

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase();
    return q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files;
  }, [files, fileFilter]);

  const projectSearchHits = useMemo(() => {
    if (!projectSearchQuery.trim()) return [];
    return searchAcrossFiles(files, projectSearchQuery, false, 60);
  }, [files, projectSearchQuery]);

  const pendingOnly = useMemo(
    () => pendingChanges.filter((c) => c.status === 'pending'),
    [pendingChanges]
  );

  // Warn before closing tab/window with unsaved edits
  useEffect(() => {
    if (dirtyFiles.length === 0) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirtyFiles.length]);

  // Restore previously granted Android SAF folders on mount
  useEffect(() => {
    if (!inApk) return;
    void getPersistedPhoneSafFolders().then((res) => {
      if (res.ok) setPersistedFolders(res.folders);
    });
  }, [inApk]);

  // Keep open multi-file tabs synchronized with activePath and existing files
  useEffect(() => {
    const validPaths = new Set(files.map((f) => f.path));
    setOpenTabs((prev) => {
      const pruned = prev.filter((p) => validPaths.has(p));
      if (activePath && validPaths.has(activePath) && !pruned.includes(activePath)) {
        return [...pruned, activePath];
      }
      if (pruned.length !== prev.length) return pruned;
      return prev;
    });
  }, [activePath, files]);

  useEffect(() => {
    let active = true;
    let removeFn: (() => Promise<void>) | null = null;
    void subscribeLocalModelProgress((ev) => {
      if (active) setModelProgress(ev);
    }).then((unsub) => {
      if (active) removeFn = unsub;
      else void unsub();
    });
    return () => {
      active = false;
      if (removeFn) void removeFn();
    };
  }, []);

  const refreshLocalRuntime = async () => {
    setBusy('local-status');
    setErrorMsg(null);
    try {
      const res = await fetchLocalAiStatus();
      if (res.ok) {
        setLocalStatus({ source: 'native-android', ...res.data });
        onNotify('Refreshed device RAM, storage, and local model status.');
      } else {
        setErrorMsg(res.error);
      }
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem('naf_offline_server_url', localServerUrl);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [localServerUrl]);

  useEffect(() => {
    try {
      localStorage.setItem('naf_offline_selected_model', selectedLocalModel);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [selectedLocalModel]);

  useEffect(() => {
    return () => {
      inferenceAbortRef.current?.abort();
    };
  }, []);

  const handleCancelActiveRequest = () => {
    inferenceAbortRef.current?.abort();
    inferenceAbortRef.current = null;
  };

  const handleDisconnectLocalServer = () => {
    handleCancelActiveRequest();
    setLocalServerHealth(null);
    onNotify('Disconnected local inference server status.');
  };

  const handleDownloadModel = async (modelId: string) => {
    setBusy(`dl-${modelId}`);
    setErrorMsg(null);
    setFailedDownloads((prev) => {
      const next = { ...prev };
      delete next[modelId];
      return next;
    });
    setModelProgress({ modelId, percent: 0, message: `Starting ${modelId} download…` });
    try {
      const res = await downloadLocalGgufModel(modelId);
      if (!res.ok) {
        setFailedDownloads((prev) => ({ ...prev, [modelId]: res.error }));
        setErrorMsg(res.error);
        setModelProgress(null);
        return;
      }
      onNotify(`Downloaded & verified ${modelId} (SHA-256: ${res.sha256.slice(0, 12)}…).`);
      await refreshLocalRuntime();
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    setBusy(`del-${modelId}`);
    try {
      const ok = await deleteLocalGgufModel(modelId);
      if (ok) {
        setFailedDownloads((prev) => {
          const next = { ...prev };
          delete next[modelId];
          return next;
        });
        onNotify(`Deleted local model ${modelId}.`);
        await refreshLocalRuntime();
      } else {
        setErrorMsg('Could not delete model file.');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleCheckLocalServer = async (endpointOverride?: string) => {
    const targetUrl = (endpointOverride ?? localServerUrl).trim();
    if (endpointOverride !== undefined) {
      setLocalServerUrl(endpointOverride);
    }
    inferenceAbortRef.current?.abort();
    const controller = new AbortController();
    inferenceAbortRef.current = controller;

    setBusy('probe-server');
    setErrorMsg(null);
    try {
      const health = await probeLocalInferenceServer(targetUrl, { signal: controller.signal });
      setLocalServerHealth(health);
      if (health.reachable) {
        if (health.models.length > 0) {
          setSelectedLocalModel((prev) =>
            health.models.includes(prev) ? prev : health.models[0]
          );
          onNotify(
            `Connected to local ${health.provider} server (${health.models.length} model(s), ${health.latencyMs ?? 0} ms).`
          );
        } else {
          setSelectedLocalModel('');
          setErrorMsg(
            health.error || 'Server is online, but zero models are installed yet.'
          );
        }
      } else {
        setSelectedLocalModel('');
        setErrorMsg(health.error || 'Local inference server not reachable.');
      }
    } finally {
      if (inferenceAbortRef.current === controller) {
        inferenceAbortRef.current = null;
      }
      setBusy(null);
    }
  };

  const loadSafTree = async (treeUri: string, folderLabel: string) => {
    const listRes = await listSafWorkspaceFiles(treeUri);
    if (!listRes.ok) {
      setErrorMsg(listRes.error);
      return;
    }
    const loaded: WorkspaceFile[] = [];
    for (const entry of listRes.files.slice(0, 120)) {
      const readRes = await readSafWorkspaceFile(treeUri, entry.path);
      if (readRes.ok) {
        const display = readRes.data.content.replace(/\r\n/g, '\n');
        loaded.push({
          path: normalizeRelativePath(entry.path),
          content: display,
          originalContent: display,
          source: 'saf',
          hasBom: readRes.data.hasBom,
          eol: readRes.data.eol,
          sizeBytes: readRes.data.sizeBytes,
          truncated: readRes.data.truncated,
        });
      }
    }
    setSafTreeUri(treeUri);
    setWorkspaceName(folderLabel);
    setFiles(loaded.sort((a, b) => a.path.localeCompare(b.path)));
    setActivePath(loaded[0]?.path || '');
    setHistoryByPath({});
    setPendingChanges([]);
    setStaticFindings(null);
    setMobileTab('files');
    onNotify(`Loaded ${loaded.length} readable file(s) from ${folderLabel}.`);
  };

  const handleOpenFolder = async (bypassDirtyCheck = false) => {
    setErrorMsg(null);
    if (!bypassDirtyCheck && dirtyFiles.length > 0) {
      setConfirmDiscardAction('open-folder');
      return;
    }
    setConfirmDiscardAction(null);
    if (inApk) {
      setBusy('open-folder');
      try {
        const picked = await pickPhoneSafFolder();
        if (!picked.ok) {
          setErrorMsg(picked.error);
          return;
        }
        await loadSafTree(picked.uri, picked.name || 'Android SAF Folder');
        const refreshed = await getPersistedPhoneSafFolders();
        if (refreshed.ok) setPersistedFolders(refreshed.folders);
      } finally {
        setBusy(null);
      }
      return;
    }

    if (supportsBrowserDirectoryPicker()) {
      setBusy('open-folder');
      try {
        const result = await openBrowserDirectory();
        setSafTreeUri(null);
        setWorkspaceName(result.folderName);
        setFiles(result.files);
        setActivePath(result.files[0]?.path || '');
        setHistoryByPath({});
        setPendingChanges([]);
        setStaticFindings(null);
        setMobileTab('files');
        onNotify(`Opened folder "${result.folderName}" (${result.files.length} file(s)).`);
      } catch (err) {
        if (err instanceof Error && err.name !== 'AbortError') {
          setErrorMsg(err.message);
        }
      } finally {
        setBusy(null);
      }
      return;
    }

    folderInputRef.current?.click();
  };

  const handleImportFileList = async (list: FileList | null, fromFolder: boolean) => {
    if (!list || list.length === 0) return;
    setBusy('import-files');
    setErrorMsg(null);
    try {
      const collected: WorkspaceFile[] = [];
      const MAX_READ_BYTES = 8 * 1024 * 1024;
      let detectedName = fromFolder ? 'Imported Folder' : workspaceName;
      for (const fileObj of Array.from(list).slice(0, 500)) {
        const relRaw =
          fromFolder && (fileObj as File & { webkitRelativePath?: string }).webkitRelativePath
            ? (fileObj as File & { webkitRelativePath?: string }).webkitRelativePath!
            : fileObj.name;
        const parts = normalizeRelativePath(relRaw).split('/');
        if (fromFolder && parts.length > 1) {
          detectedName = parts[0];
        }
        const rel = fromFolder && parts.length > 1 ? parts.slice(1).join('/') : parts.join('/');
        if (!isSafeRelativePath(rel) || shouldIgnoreWorkspacePath(rel)) continue;
        const truncated = fileObj.size > MAX_READ_BYTES;
        const rawText = truncated
          ? await fileObj.slice(0, MAX_READ_BYTES).text()
          : await fileObj.text();
        const meta = detectEncodingAndEol(rawText);
        const display = meta.text.replace(/\r\n/g, '\n');
        collected.push({
          path: rel,
          content: display,
          originalContent: display,
          source: 'memory',
          hasBom: meta.hasBom,
          eol: meta.eol,
          sizeBytes: fileObj.size,
          truncated,
        });
      }
      if (fromFolder) {
        setSafTreeUri(null);
        setWorkspaceName(detectedName);
        setFiles(collected.sort((a, b) => a.path.localeCompare(b.path)));
        setActivePath(collected[0]?.path || '');
        setHistoryByPath({});
        setPendingChanges([]);
      } else {
        setFiles((prev) => {
          const map = new Map(prev.map((f) => [f.path, f]));
          for (const item of collected) map.set(item.path, item);
          return Array.from(map.values()).sort((a, b) => a.path.localeCompare(b.path));
        });
        if (!activePath && collected[0]) setActivePath(collected[0].path);
      }
      setStaticFindings(null);
      setMobileTab('files');
      onNotify(`Loaded ${collected.length} file(s).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed reading selected files.');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateNewFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeRelativePath(newFilePath);
    if (!isSafeRelativePath(cleaned)) {
      setErrorMsg('Enter a valid relative file path (e.g., src/train.py or utils/clean.py).');
      return;
    }
    if (files.some((f) => f.path === cleaned)) {
      setActivePath(cleaned);
      setShowNewFile(false);
      setNewFilePath('');
      return;
    }
    if (safTreeUri) {
      const res = await createSafWorkspaceEntry(safTreeUri, cleaned, false);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
    }
    const created: WorkspaceFile = {
      path: cleaned,
      content: '',
      originalContent: '',
      source: safTreeUri ? 'saf' : 'memory',
      isNew: !safTreeUri,
      modified: !safTreeUri,
      hasBom: false,
      eol: 'LF',
      sizeBytes: 0,
    };
    setFiles((prev) => [...prev, created].sort((a, b) => a.path.localeCompare(b.path)));
    setActivePath(cleaned);
    setNewFilePath('');
    setShowNewFile(false);
    setMobileTab('editor');
    onNotify(safTreeUri ? `Created ${cleaned} in storage.` : `Created ${cleaned}`);
  };

  const handleCreateNewFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeRelativePath(newFolderPath).replace(/\/+$/, '');
    if (!isSafeRelativePath(cleaned)) {
      setErrorMsg('Enter a valid relative folder path (e.g., src/models).');
      return;
    }
    if (safTreeUri) {
      const res = await createSafWorkspaceEntry(safTreeUri, cleaned, true);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      onNotify(`Created folder "${cleaned}" in storage.`);
    } else {
      const placeholderPath = `${cleaned}/.keep`;
      if (!files.some((f) => f.path === placeholderPath)) {
        setFiles((prev) =>
          [...prev, { path: placeholderPath, content: '', originalContent: '', source: 'memory' as const, modified: true, isNew: true, eol: 'LF' as const }].sort((a, b) =>
            a.path.localeCompare(b.path)
          )
        );
      }
      onNotify(`Created folder "${cleaned}".`);
    }
    setNewFolderPath('');
    setShowNewFolder(false);
  };

  const handleRenameSubmit = async (e: React.FormEvent, oldPath: string) => {
    e.preventDefault();
    const newBase = renameValue.trim();
    if (!newBase || newBase.includes('/') || newBase.includes('\\') || newBase === '.' || newBase === '..') {
      setErrorMsg('Enter a valid file name without slashes.');
      return;
    }
    const dir = oldPath.includes('/') ? oldPath.slice(0, oldPath.lastIndexOf('/')) : '';
    const nextPath = dir ? `${dir}/${newBase}` : newBase;
    if (nextPath === oldPath) {
      setRenamingPath(null);
      return;
    }
    if (files.some((f) => f.path === nextPath)) {
      setErrorMsg(`A file named "${nextPath}" already exists.`);
      return;
    }
    const targetFile = files.find((f) => f.path === oldPath);
    if (safTreeUri && targetFile?.source === 'saf') {
      const res = await renameSafWorkspaceEntry(safTreeUri, oldPath, newBase);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
    }
    setFiles((prev) =>
      prev
        .map((f) => (f.path === oldPath ? { ...f, path: nextPath } : f))
        .sort((a, b) => a.path.localeCompare(b.path))
    );
    if (activePath === oldPath) setActivePath(nextPath);
    setRenamingPath(null);
    onNotify(`Renamed to ${nextPath}`);
  };

  const handleDeleteFile = async (targetPath: string) => {
    const targetFile = files.find((f) => f.path === targetPath);
    if (safTreeUri && targetFile?.source === 'saf') {
      const res = await deleteSafWorkspaceEntry(safTreeUri, targetPath);
      if (!res.ok) {
        setErrorMsg(res.error);
        setConfirmDeletePath(null);
        return;
      }
    }
    setFiles((prev) => {
      const next = prev.filter((f) => f.path !== targetPath);
      if (activePath === targetPath) setActivePath(next[0]?.path || '');
      return next;
    });
    setConfirmDeletePath(null);
    onNotify(`Deleted ${targetPath}`);
  };

  const handleEditorChange = (value: string) => {
    if (!activePath || !activeFile) return;
    if (value === activeFile.content) return;
    const prevContent = activeFile.content;
    setHistoryByPath((prev) => {
      const cur = prev[activePath] || { undo: [], redo: [] };
      return {
        ...prev,
        [activePath]: {
          undo: [...cur.undo, prevContent].slice(-60),
          redo: [],
        },
      };
    });
    setFiles((prev) =>
      prev.map((f) =>
        f.path === activePath
          ? { ...f, content: value, sizeBytes: value.length, modified: value !== f.originalContent || f.isNew }
          : f
      )
    );
  };

  const handleEditorUndo = () => {
    if (!activePath || !activeFile) return;
    const cur = historyByPath[activePath];
    if (!cur || cur.undo.length === 0) return;
    const prevVal = cur.undo[cur.undo.length - 1];
    setHistoryByPath((prev) => ({
      ...prev,
      [activePath]: {
        undo: cur.undo.slice(0, -1),
        redo: [...cur.redo, activeFile.content].slice(-60),
      },
    }));
    setFiles((prev) =>
      prev.map((f) =>
        f.path === activePath ? { ...f, content: prevVal, modified: prevVal !== f.originalContent || f.isNew } : f
      )
    );
  };

  const handleEditorRedo = () => {
    if (!activePath || !activeFile) return;
    const cur = historyByPath[activePath];
    if (!cur || cur.redo.length === 0) return;
    const nextVal = cur.redo[cur.redo.length - 1];
    setHistoryByPath((prev) => ({
      ...prev,
      [activePath]: {
        undo: [...cur.undo, activeFile.content].slice(-60),
        redo: cur.redo.slice(0, -1),
      },
    }));
    setFiles((prev) =>
      prev.map((f) =>
        f.path === activePath ? { ...f, content: nextVal, modified: nextVal !== f.originalContent || f.isNew } : f
      )
    );
  };

  const handleToggleEol = () => {
    if (!activeFile) return;
    const nextEol: 'LF' | 'CRLF' = activeFile.eol === 'CRLF' ? 'LF' : 'CRLF';
    setFiles((prev) =>
      prev.map((f) => (f.path === activeFile.path ? { ...f, eol: nextEol, modified: true } : f))
    );
    onNotify(`Line endings set to ${nextEol} (applied on save).`);
  };

  const handleVerifySafPermission = async () => {
    if (!safTreeUri) return;
    setBusy('check-saf');
    try {
      const check = await checkPhoneSafAvailability(safTreeUri);
      if (!check.ok || !check.accessible || !check.canWrite) {
        setSafRevoked(true);
        setErrorMsg(
          check.ok
            ? 'SAF folder permission was revoked or is read-only. Tap Open Folder to re-grant read/write access.'
            : check.error
        );
      } else {
        setSafRevoked(false);
        onNotify(`Verified read/write SAF permission for "${check.name || workspaceName}".`);
      }
    } finally {
      setBusy(null);
    }
  };

  const persistFileToDiskIfSupported = async (file: WorkspaceFile): Promise<boolean> => {
    const formattedContent = applyLineEnding(file.content, file.eol || 'LF');
    if (safTreeUri && file.source === 'saf') {
      const safAdapter = createAndroidSafAdapter(safTreeUri, workspaceName);
      const writeRes = await safAdapter.writeFile(file.path, formattedContent);
      if (!writeRes.ok) {
        if (/permission|revoked|security|denied/i.test(writeRes.error)) setSafRevoked(true);
        setLastSaveVerification('FAIL');
        throw new Error(writeRes.error);
      }
      setLastSaveVerification(writeRes.verified ? 'PASS' : 'FAIL');
      return writeRes.verified;
    }
    if (file.fsHandle) {
      try {
        const ok = await saveBrowserFileHandle(file);
        setLastSaveVerification(ok ? 'PASS' : 'FAIL');
        return ok;
      } catch (err) {
        setLastSaveVerification('FAIL');
        throw err;
      }
    }
    setLastSaveVerification('NOT RUN');
    return false;
  };

  const handleSaveActiveFile = async () => {
    if (!activeFile) return;
    setBusy('save-file');
    setErrorMsg(null);
    try {
      const wroteDisk = await persistFileToDiskIfSupported(activeFile);
      setFiles((prev) =>
        prev.map((f) =>
          f.path === activeFile.path
            ? { ...f, originalContent: f.content, modified: false, isNew: false }
            : f
        )
      );
      onNotify(
        wroteDisk
          ? `Saved & verified ${activeFile.path} on device storage.`
          : `Saved ${activeFile.path} in workspace memory only — link a folder or Export ZIP to write to disk.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed saving file.');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveAllFiles = async () => {
    if (dirtyFiles.length === 0) return;
    setBusy('save-all');
    setErrorMsg(null);
    let diskCount = 0;
    let memoryCount = 0;
    const savedPaths = new Set<string>();
    const failures: string[] = [];
    try {
      for (const file of dirtyFiles) {
        try {
          const wroteDisk = await persistFileToDiskIfSupported(file);
          if (wroteDisk) diskCount++;
          else memoryCount++;
          savedPaths.add(file.path);
        } catch (err) {
          failures.push(`${file.path}: ${err instanceof Error ? err.message : 'write failed'}`);
        }
      }
      setFiles((prev) =>
        prev.map((f) =>
          savedPaths.has(f.path) ? { ...f, originalContent: f.content, modified: false, isNew: false } : f
        )
      );
      if (failures.length > 0) {
        setErrorMsg(`Failed saving: ${failures.join('; ')}`);
      }
      onNotify(
        diskCount > 0
          ? `Saved & verified ${diskCount} file(s) to storage${memoryCount > 0 ? ` (${memoryCount} in memory only)` : ''}.`
          : `Saved ${memoryCount} file(s) in workspace memory. Use Export ZIP to download.`
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRevertActiveFile = () => {
    if (!activeFile) return;
    setFiles((prev) =>
      prev.map((f) =>
        f.path === activeFile.path
          ? { ...f, content: f.originalContent, modified: false }
          : f
      )
    );
    onNotify(`Reverted ${activeFile.path} to last saved state.`);
  };

  const handleExportZip = async () => {
    if (files.length === 0) {
      setErrorMsg('Open or create at least one file before exporting.');
      return;
    }
    setBusy('export-zip');
    try {
      const name = await exportWorkspaceZip(workspaceName, files);
      onNotify(`Exported ${name}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleRunStaticCheck = () => {
    if (!activeFile) {
      setErrorMsg('Select a file in the editor to inspect.');
      return;
    }
    const findings = runStaticCodeInspection(activeFile.path, activeFile.content);
    setStaticFindings(findings);
    setMobileTab('assistant');
    onNotify(
      findings.length === 0
        ? `Static check passed for ${activeFile.path} (no heuristic errors found).`
        : `Static check found ${findings.length} item(s) in ${activeFile.path}.`
    );
  };

  const collectContextFiles = (): Array<{ path: string; content: string }> => {
    const picked: Array<{ path: string; content: string }> = [];
    if (activeFile) {
      picked.push({ path: activeFile.path, content: activeFile.content });
    }
    if (includeSiblings) {
      for (const f of files) {
        if (f.path === activePath) continue;
        if (picked.length >= 6) break;
        if (f.content.length <= 24000) {
          picked.push({ path: f.path, content: f.content });
        }
      }
    }
    return picked;
  };

  const handleAskAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPrompt = prompt.trim();
    if (!cleanedPrompt) return;
    if (task === 'modify_selection' && !selectedSnippet.trim()) {
      setErrorMsg('Highlight a code snippet in the Editor first when using "Modify Selection".');
      return;
    }

    setBusy('assistant');
    setErrorMsg(null);
    try {
      const contextFiles = collectContextFiles();
      if (mode === 'online') {
        const res = await runOnlineWorkspaceAssistant({
          prompt: cleanedPrompt,
          task,
          field,
          activeFilePath: activePath,
          selectedCode: task === 'modify_selection' ? selectedSnippet : '',
          files: contextFiles,
        });
        if (!res.ok) {
          setErrorMsg(res.error);
          return;
        }
        setAiResponse(res.data);
        setPendingChanges(res.data.changes);
        if (res.data.changes.length > 0) {
          setMobileTab('changes');
          onNotify(`Proposed ${res.data.changes.length} file change(s). Review diff before applying.`);
        } else {
          onNotify('Online AI analysis ready.');
        }
      } else {
        // Offline AI: STRICTLY requires a genuine local model server or native llama.cpp runtime.
        // Never pretends rule-based templates are AI output.
        if (
          localServerHealth?.reachable &&
          localServerHealth.provider !== 'unknown' &&
          localServerHealth.models.length > 0 &&
          selectedLocalModel &&
          localServerHealth.models.includes(selectedLocalModel)
        ) {
          inferenceAbortRef.current?.abort();
          const controller = new AbortController();
          inferenceAbortRef.current = controller;
          const res = await runLocalServerInference({
            endpoint: localServerHealth.endpoint,
            provider: localServerHealth.provider,
            model: selectedLocalModel,
            task,
            prompt: cleanedPrompt,
            activeFilePath: activePath,
            selectedCode: task === 'modify_selection' ? selectedSnippet : '',
            files: contextFiles,
            signal: controller.signal,
          });
          if (inferenceAbortRef.current === controller) {
            inferenceAbortRef.current = null;
          }
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          setAiResponse(res.data);
          setPendingChanges(res.data.changes);
          if (res.data.changes.length > 0) {
            setMobileTab('changes');
            onNotify(`Local model proposed ${res.data.changes.length} change(s). Review before applying.`);
          } else {
            onNotify('Local offline model response ready.');
          }
          return;
        }

        if (localServerHealth?.reachable && localServerHealth.models.length === 0) {
          setErrorMsg(
            `Connected to ${localServerHealth.provider}, but no model is installed yet. Pull a model (e.g., ollama pull qwen2.5-coder:1.5b) and tap Connect again.`
          );
          return;
        }

        setErrorMsg(
          localStatus.nativeRuntimePresent
            ? 'Native runtime detected, but JNI binding verification is pending on a physical device. Connect a local Ollama/llama.cpp server below (Offline Mode never switches to cloud AI).'
            : 'No verified local AI model server is connected. Connect Ollama or llama.cpp below (Offline Mode never silently calls cloud AI), or switch to Online AI explicitly.'
        );
      }
    } finally {
      setBusy(null);
    }
  };

  const applySingleChange = async (chg: WorkspaceProposedChange) => {
    if (!isSafeRelativePath(chg.path)) {
      setErrorMsg(`Blocked unsafe path: ${chg.path}`);
      return;
    }
    const existing = files.find((f) => f.path === chg.path);
    setUndoStack((prev) => [
      {
        path: chg.path,
        hadFile: Boolean(existing),
        previousContent: existing?.content ?? '',
      },
      ...prev,
    ].slice(0, 20));

    const updatedFile: WorkspaceFile = existing
      ? { ...existing, content: chg.content, modified: true }
      : {
          path: chg.path,
          content: chg.content,
          originalContent: '',
          source: safTreeUri ? 'saf' : 'memory',
          modified: true,
          isNew: true,
        };

    let wroteDisk = false;
    try {
      wroteDisk = await persistFileToDiskIfSupported(updatedFile);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Applied in memory, but failed saving ${chg.path} to disk.`);
    }

    setFiles((prev) => {
      const next = prev.filter((f) => f.path !== chg.path);
      next.push({
        ...updatedFile,
        originalContent: wroteDisk ? updatedFile.content : updatedFile.originalContent,
        modified: !wroteDisk,
        isNew: wroteDisk ? false : updatedFile.isNew,
      });
      return next.sort((a, b) => a.path.localeCompare(b.path));
    });
    setPendingChanges((prev) => prev.map((c) => (c.id === chg.id ? { ...c, status: 'applied' } : c)));
    setActivePath(chg.path);
    onNotify(wroteDisk ? `Applied & saved ${chg.path}` : `Applied ${chg.path} (remember to Export ZIP)`);
  };

  const handleApplyAllPending = async () => {
    for (const chg of pendingOnly) {
      await applySingleChange(chg);
    }
  };

  const handleRejectChange = (id: string) => {
    setPendingChanges((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'rejected' } : c)));
  };

  const handleUndoLastApply = () => {
    const [latest, ...rest] = undoStack;
    if (!latest) return;
    setUndoStack(rest);
    setFiles((prev) => {
      if (!latest.hadFile) return prev.filter((f) => f.path !== latest.path);
      return prev.map((f) =>
        f.path === latest.path ? { ...f, content: latest.previousContent, modified: true } : f
      );
    });
    onNotify(`Reverted last applied change on ${latest.path}.`);
  };

  return (
    <div className="flex flex-col gap-4 max-w-[1360px] mx-auto">
      {/* Hidden browser file inputs */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        // @ts-expect-error webkitdirectory is supported by Chromium/Safari/Firefox mobile browsers
        webkitdirectory=""
        onChange={(e) => {
          void handleImportFileList(e.target.files, true);
          e.target.value = '';
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleImportFileList(e.target.files, false);
          e.target.value = '';
        }}
      />

      {/* Top Workspace Control Bar */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-50">
                Programming Workspace
              </h1>
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-teal-600 dark:text-teal-400">
                Generation &amp; Fixing Only · No Code Runner
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {workspaceName} · {files.length} file(s)
              {safTreeUri ? ' · Android SAF Linked' : ''}
            </p>
          </div>

          {/* Offline vs Online AI Switch */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => {
                setMode('offline');
                setErrorMsg(null);
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'offline'
                  ? 'bg-white dark:bg-slate-950 text-amber-600 dark:text-amber-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <WifiOff className="w-3.5 h-3.5" />
              Offline AI (DS / ML)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('online');
                setErrorMsg(null);
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'online'
                  ? 'bg-white dark:bg-slate-950 text-teal-600 dark:text-teal-400 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Online AI (All Fields)
            </button>
          </div>
        </div>

        {/* Project File Actions */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <button
            type="button"
            onClick={() => void handleOpenFolder()}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            {inApk ? 'Open Folder (SAF / SD)' : 'Open Project Folder'}
          </button>
          <button
            type="button"
            onClick={() => filesInputRef.current?.click()}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import Files
          </button>
          <button
            type="button"
            onClick={() => {
              setShowNewFile(true);
              setShowNewFolder(false);
              setMobileTab('files');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            New File
          </button>
          <button
            type="button"
            onClick={() => {
              setShowNewFolder(true);
              setShowNewFile(false);
              setMobileTab('files');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            New Folder
          </button>
          {dirtyFiles.length > 0 && (
            <button
              type="button"
              onClick={() => void handleSaveAllFiles()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              Save All ({dirtyFiles.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleExportZip()}
            disabled={files.length === 0 || busy !== null}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            Export ZIP
          </button>
          {undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndoLastApply}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 cursor-pointer ml-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Undo Last Apply
            </button>
          )}
        </div>

        {/* Persisted Android SAF Folders (restored across restarts) */}
        {inApk && persistedFolders.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] pt-1">
            <span className="text-slate-500 font-medium">Saved folders:</span>
            {persistedFolders.map((pf) => (
              <button
                key={pf.uri}
                type="button"
                onClick={() => {
                  if (!pf.accessible) {
                    setErrorMsg(`Folder "${pf.name}" is unavailable or permission was revoked. Tap Open Folder to re-grant access.`);
                    return;
                  }
                  setBusy('open-folder');
                  void loadSafTree(pf.uri, pf.name).finally(() => setBusy(null));
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border cursor-pointer ${
                  pf.accessible
                    ? 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                    : 'border-rose-500/40 text-rose-600 dark:text-rose-400'
                }`}
              >
                <Folder className="w-3 h-3" />
                {pf.name}{!pf.accessible ? ' (Revoked)' : ''}
              </button>
            ))}
          </div>
        )}

        {/* Mobile Tab Switcher */}
        <div className="grid grid-cols-4 gap-1 lg:hidden pt-1 text-xs">
          {(
            [
              { id: 'files', label: `Files (${files.length})` },
              { id: 'editor', label: 'Editor' },
              { id: 'assistant', label: 'AI Assist' },
              { id: 'changes', label: `Diff (${pendingOnly.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`py-2 px-1 rounded-lg font-medium border cursor-pointer truncate ${
                mobileTab === tab.id
                  ? 'border-teal-500 bg-teal-500/10 text-teal-700 dark:text-teal-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {confirmDiscardAction && (
          <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              You have {dirtyFiles.length} unsaved file(s). Continue and discard unsaved changes?
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const action = confirmDiscardAction;
                  setConfirmDiscardAction(null);
                  if (action === 'clear') {
                    setFiles([]);
                    setActivePath('');
                    setHistoryByPath({});
                    setPendingChanges([]);
                    setSafTreeUri(null);
                    setWorkspaceName('Untitled Workspace');
                  } else if (action === 'open-folder') {
                    void handleOpenFolder(true);
                  }
                }}
                className="px-2.5 py-1 font-medium rounded bg-amber-600 text-white cursor-pointer"
              >
                Discard &amp; Continue
              </button>
              <button
                type="button"
                onClick={() => setConfirmDiscardAction(null)}
                className="px-2.5 py-1 rounded border border-amber-500/40 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
            <button type="button" onClick={() => setErrorMsg(null)} aria-label="Dismiss" className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Responsive Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* FILES PANE (Collapsible Nested Tree + Rename / Delete) */}
        <section
          className={`lg:col-span-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden ${
            mobileTab === 'files' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
              <span>Project Tree ({files.length})</span>
              {files.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (dirtyFiles.length > 0) {
                      setConfirmDiscardAction('clear');
                      return;
                    }
                    setFiles([]);
                    setActivePath('');
                    setHistoryByPath({});
                    setPendingChanges([]);
                    setSafRevoked(false);
                    setSafTreeUri(null);
                    setWorkspaceName('Untitled Workspace');
                  }}
                  className="text-[11px] font-normal text-slate-400 hover:text-rose-500 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Honest File Access & Permission Summary */}
            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-slate-500">
              <span>
                R:{' '}
                <strong className={workspaceAccess.readAccess === 'GRANTED' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}>
                  {workspaceAccess.readAccess}
                </strong>{' '}
                · W:{' '}
                <strong className={workspaceAccess.writeAccess === 'GRANTED' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                  {workspaceAccess.writeAccess}
                </strong>
                {lastSaveVerification !== 'NOT RUN' && (
                  <>
                    {' '}· SAVE:{' '}
                    <strong className={lastSaveVerification === 'PASS' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}>
                      {lastSaveVerification}
                    </strong>
                  </>
                )}
              </span>
              {safTreeUri && inApk && (
                <button
                  type="button"
                  onClick={() => void handleVerifySafPermission()}
                  disabled={busy !== null}
                  className="underline text-teal-600 dark:text-teal-400 cursor-pointer"
                >
                  Verify SAF
                </button>
              )}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder="Filter files..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>
            {showNewFile && (
              <form onSubmit={(e) => void handleCreateNewFile(e)} className="flex gap-1.5">
                <input
                  type="text"
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  placeholder="src/model.py"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-teal-500/50"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1.5 text-xs font-medium text-white bg-teal-600 rounded-lg cursor-pointer"
                >
                  Add
                </button>
              </form>
            )}
            {showNewFolder && (
              <form onSubmit={(e) => void handleCreateNewFolder(e)} className="flex gap-1.5">
                <input
                  type="text"
                  value={newFolderPath}
                  onChange={(e) => setNewFolderPath(e.target.value)}
                  placeholder="src/utils"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-teal-500/50"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1.5 text-xs font-medium text-white bg-teal-600 rounded-lg cursor-pointer"
                >
                  Mkdir
                </button>
              </form>
            )}
            <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={projectSearchQuery}
                  onChange={(e) => setProjectSearchQuery(e.target.value)}
                  placeholder="Search inside all files..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-[11px] font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
              {projectSearchQuery.trim() && (
                <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {projectSearchHits.length === 0 ? (
                    <div className="px-2.5 py-2 text-[11px] text-slate-400">No matches across workspace files.</div>
                  ) : (
                    projectSearchHits.map((hit, idx) => (
                      <button
                        key={`${hit.filePath}:${hit.line}:${idx}`}
                        type="button"
                        onClick={() => {
                          setActivePath(hit.filePath);
                          setMobileTab('editor');
                          onNotify(`Opened ${hit.filePath} (line ${hit.line}).`);
                        }}
                        className="w-full text-left px-2.5 py-1.5 hover:bg-teal-500/10 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-teal-600 dark:text-teal-400">
                          <span className="truncate">{hit.filePath.split('/').pop()}</span>
                          <span className="shrink-0">L{hit.line}</span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 truncate">
                          {hit.snippet}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {filteredFiles.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-400 space-y-2">
                <FileCode2 className="w-6 h-6 mx-auto opacity-50" />
                <p>Open a project folder, import files, or create a new file to inspect and edit.</p>
              </div>
            ) : (
              (() => {
                const seenDirs = new Set<string>();
                const rows: React.ReactNode[] = [];
                for (const f of filteredFiles) {
                  const parts = f.path.split('/');
                  let hiddenByCollapse = false;
                  let accum = '';
                  for (let i = 0; i < parts.length - 1; i++) {
                    accum = accum ? `${accum}/${parts[i]}` : parts[i];
                    if (collapsedDirs[accum]) hiddenByCollapse = true;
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
                          className="w-full pr-3 py-1.5 text-left text-[11px] font-medium flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                        >
                          {isCollapsed ? <ChevronRight className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
                          <Folder className="w-3.5 h-3.5 text-amber-500/80 shrink-0" />
                          <span className="truncate font-mono">{parts[i]}</span>
                        </button>
                      );
                    }
                  }
                  if (hiddenByCollapse && !fileFilter.trim()) continue;
                  const isActive = f.path === activePath;
                  const hasPending = pendingOnly.some((c) => c.path === f.path);
                  const fileName = parts[parts.length - 1];
                  const indent = fileFilter.trim() ? 10 : 12 + (parts.length - 1) * 12;

                  rows.push(
                    <div
                      key={f.path}
                      className={`group flex items-center justify-between gap-1 pr-2 text-xs transition-colors ${
                        isActive
                          ? 'bg-teal-500/10 text-teal-700 dark:text-teal-300 font-medium'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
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
                            className="flex-1 min-w-0 px-1.5 py-0.5 text-xs font-mono rounded border border-teal-500 bg-white dark:bg-slate-950"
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
                              onClick={() => void handleDeleteFile(f.path)}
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
                              setActivePath(f.path);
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
                          <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingPath(f.path);
                                setRenameValue(fileName);
                                setConfirmDeletePath(null);
                              }}
                              className="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-700/60 cursor-pointer"
                              title="Rename file"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeletePath(f.path);
                                setRenamingPath(null);
                              }}
                              className="p-1 rounded text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                              title="Delete file"
                            >
                              <Trash2 className="w-3 h-3" />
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

        {/* REAL CODE EDITOR PANE */}
        <section
          className={`lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col ${
            mobileTab === 'editor' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {activeFile ? (
            <>
              <div className="flex items-center gap-0.5 px-2 py-1 border-b border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950 overflow-x-auto">
                {(openTabs.length > 0 ? openTabs : [activeFile.path]).map((tabPath) => {
                  const tf = files.find((f) => f.path === tabPath);
                  if (!tf) return null;
                  const isAct = tabPath === activeFile.path;
                  const shortName = tabPath.split('/').pop() || tabPath;
                  return (
                    <div
                      key={tabPath}
                      className={`group flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-t-md text-[11px] font-mono shrink-0 border-b-2 transition-colors ${
                        isAct
                          ? 'bg-white dark:bg-slate-900 border-teal-500 text-slate-900 dark:text-slate-100 font-medium'
                          : 'border-transparent text-slate-500 hover:bg-white/60 dark:hover:bg-slate-900/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActivePath(tabPath)}
                        className="cursor-pointer whitespace-nowrap"
                        title={tabPath}
                      >
                        {tf.modified && <span className="text-amber-500 mr-1">●</span>}
                        {shortName}
                      </button>
                      <button
                        type="button"
                        aria-label={`Close ${shortName}`}
                        onClick={() => {
                          setOpenTabs((prev) => {
                            const next = prev.filter((p) => p !== tabPath);
                            if (activePath === tabPath) {
                              setActivePath(next[next.length - 1] || '');
                            }
                            return next;
                          });
                        }}
                        className="p-0.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
              <CodeEditorPane
                filePath={activeFile.path}
                content={activeFile.content}
                modified={Boolean(activeFile.modified)}
                hasBom={Boolean(activeFile.hasBom)}
                eol={activeFile.eol || 'LF'}
                sizeBytes={activeFile.sizeBytes}
                truncated={Boolean(activeFile.truncated)}
                canUndo={(historyByPath[activeFile.path]?.undo.length || 0) > 0}
                canRedo={(historyByPath[activeFile.path]?.redo.length || 0) > 0}
                busy={busy !== null}
                onChange={handleEditorChange}
                onSelectionChange={setSelectedSnippet}
                onToggleEol={handleToggleEol}
                onUndo={handleEditorUndo}
                onRedo={handleEditorRedo}
                onSave={() => void handleSaveActiveFile()}
                onRevert={handleRevertActiveFile}
                onStaticCheck={handleRunStaticCheck}
                errorMarkers={staticFindings || []}
              />
            </>
          ) : (
            <div className="min-h-[460px] flex items-center justify-center p-6 text-center text-xs text-slate-400">
              Open a folder, import a file, or create a new file on the left to inspect and edit code with syntax highlighting, line numbers, search &amp; replace, undo/redo, and verified saving.
            </div>
          )}
        </section>

        {/* AI ASSISTANT PANE */}
        <section
          className={`lg:col-span-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-4 ${
            mobileTab === 'assistant' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Mode Disclosure Header */}
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              {mode === 'offline' ? (
                <>
                  <Cpu className="w-4 h-4 text-amber-500" />
                  Offline Data Science &amp; ML Assistant
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-teal-500" />
                  Online Full-Stack Programming Assistant
                </>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {mode === 'offline'
                ? 'Specializes in Python, NumPy, Pandas, Matplotlib, Seaborn, Scikit-learn, PyTorch & ML debugging using a real local model (no fake rule-based AI).'
                : 'Uses Gemini online for Kotlin, Java, Python, C/C++/C#, JS/TS, React, Node.js, SQL/APIs, Game Dev, Data Science, ML, Desktop & Mobile.'}
            </p>
          </div>

          {/* Offline Local Model Runtime & Download Manager */}
          {mode === 'offline' && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Local AI Model Runtime
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[9px] uppercase tracking-wide">
                    No Cloud Fallback
                  </span>
                  {inApk && (
                    <button
                      type="button"
                      onClick={() => void refreshLocalRuntime()}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Check
                    </button>
                  )}
                </div>
              </div>

              <p className="text-slate-600 dark:text-slate-400">{localStatus.runtimeDetail}</p>

              {!localStatus.nativeRuntimePresent && (
                <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-[10px]">
                  Embedded <code>libllama_jni.so</code> is not packaged in this APK build yet. Downloaded GGUF files are stored and verified locally, and real offline inference runs via a connected Ollama or llama.cpp server below.
                </div>
              )}

              {localStatus.totalRamMb > 0 && (
                <div className="font-mono text-[10px] text-slate-500">
                  RAM: {localStatus.totalRamMb} MB total ({localStatus.availableRamMb} MB free) · Storage: {localStatus.freeStorageMb} MB free
                </div>
              )}

              {/* Downloadable GGUF Model Catalog */}
              <div className="space-y-1.5">
                {localStatus.models.map((m) => {
                  const dlError = failedDownloads[m.id];
                  return (
                    <div
                      key={m.id}
                      className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{m.displayName}</div>
                          <div className="text-[10px] text-slate-500">
                            ~{m.approxMb} MB · Min {Math.round(m.minRamMb / 1024)} GB RAM
                            {m.installed ? ' · Installed' : ''}
                          </div>
                        </div>
                        {m.installed ? (
                          <button
                            type="button"
                            onClick={() => void handleDeleteModel(m.id)}
                            disabled={busy !== null}
                            className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded cursor-pointer"
                            title="Delete model and sidecars"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleDownloadModel(m.id)}
                            disabled={!inApk || busy !== null}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-teal-500/40 text-teal-700 dark:text-teal-300 disabled:opacity-40 cursor-pointer shrink-0"
                            title={inApk ? 'Download GGUF model when online' : 'Available inside the Android APK'}
                          >
                            {busy === `dl-${m.id}` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            {dlError ? 'Retry' : 'Get'}
                          </button>
                        )}
                      </div>
                      {dlError && (
                        <div className="text-[10px] text-rose-600 dark:text-rose-400 flex items-start gap-1">
                          <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                          <span>{dlError}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {modelProgress && busy?.startsWith('dl-') && (
                <div className="space-y-1">
                  <div className="flex justify-between font-mono text-[10px] text-slate-500">
                    <span className="truncate pr-2">{modelProgress.message}</span>
                    <span>{modelProgress.percent}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-teal-500 transition-all"
                      style={{ width: `${Math.max(0, Math.min(100, modelProgress.percent))}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Local Inference Server (Ollama / llama.cpp) */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    Local Inference Server (Ollama / llama.cpp)
                  </span>
                  {localServerHealth?.reachable && (
                    <button
                      type="button"
                      onClick={handleDisconnectLocalServer}
                      className="text-[10px] text-slate-500 hover:text-rose-500 cursor-pointer"
                    >
                      Disconnect
                    </button>
                  )}
                </div>

                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  On a phone, <code>127.0.0.1</code> points to the phone itself—not your PC. Use your PC Wi-Fi IP (e.g. <code>http://192.168.1.25:11434</code>) or <code>10.0.2.2</code> on Android Emulator.
                </p>

                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => void handleCheckLocalServer('http://127.0.0.1:11434')}
                    disabled={busy !== null}
                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono text-[10px] hover:border-teal-500/50 cursor-pointer disabled:opacity-40"
                  >
                    127.0.0.1:11434
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCheckLocalServer('http://10.0.2.2:11434')}
                    disabled={busy !== null}
                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono text-[10px] hover:border-teal-500/50 cursor-pointer disabled:opacity-40"
                  >
                    10.0.2.2:11434
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCheckLocalServer('http://127.0.0.1:8080')}
                    disabled={busy !== null}
                    className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono text-[10px] hover:border-teal-500/50 cursor-pointer disabled:opacity-40"
                  >
                    127.0.0.1:8080
                  </button>
                </div>

                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={localServerUrl}
                    onChange={(e) => setLocalServerUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434"
                    className="flex-1 min-w-0 px-2.5 py-1.5 font-mono rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                  />
                  {busy === 'probe-server' ? (
                    <button
                      type="button"
                      onClick={handleCancelActiveRequest}
                      className="px-2.5 py-1.5 font-medium rounded-lg border border-rose-400 text-rose-600 dark:text-rose-400 cursor-pointer shrink-0"
                    >
                      Cancel
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleCheckLocalServer()}
                      disabled={busy !== null}
                      className="px-2.5 py-1.5 font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 cursor-pointer shrink-0 disabled:opacity-40"
                    >
                      Connect
                    </button>
                  )}
                </div>

                {localServerHealth && (
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                      <span
                        className={
                          localServerHealth.reachable && localServerHealth.models.length > 0
                            ? 'text-teal-600 dark:text-teal-400'
                            : localServerHealth.reachable
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }
                      >
                        {localServerHealth.reachable && localServerHealth.models.length > 0
                          ? `Connected (${localServerHealth.provider}) · ${localServerHealth.models.length} model(s)`
                          : localServerHealth.reachable
                            ? `Online (${localServerHealth.provider}) · No models installed`
                            : `Disconnected (${localServerHealth.failureKind || 'error'})`}
                      </span>
                      <span className="text-slate-400 shrink-0">
                        {localServerHealth.endpointScope === 'device-loopback'
                          ? 'Device Loopback'
                          : localServerHealth.endpointScope === 'emulator-host'
                            ? 'Emulator Host PC'
                            : localServerHealth.endpointScope === 'lan-server'
                              ? 'Local Wi-Fi LAN'
                              : 'Invalid URL'}
                        {typeof localServerHealth.latencyMs === 'number'
                          ? ` · ${localServerHealth.latencyMs}ms`
                          : ''}
                      </span>
                    </div>

                    {localServerHealth.reachable && localServerHealth.models.length > 0 && (
                      <select
                        value={selectedLocalModel}
                        onChange={(e) => setSelectedLocalModel(e.target.value)}
                        className="w-full px-2.5 py-1.5 font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                      >
                        {localServerHealth.models.map((mn) => (
                          <option key={mn} value={mn}>
                            {mn}
                          </option>
                        ))}
                      </select>
                    )}

                    {/* Connection Diagnostic Checks */}
                    {localServerHealth.checks.length > 0 && (
                      <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                        {localServerHealth.checks.map((chk) => (
                          <div key={chk.id} className="flex items-start gap-1.5 text-[10px]">
                            <span className={chk.ok ? 'text-teal-500' : 'text-rose-500'}>
                              {chk.ok ? '✓' : '✗'}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">
                              <strong className="font-medium text-slate-800 dark:text-slate-200">{chk.label}:</strong>{' '}
                              {chk.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Actionable Remediation */}
                    {localServerHealth.remediation.length > 0 && (
                      <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                        <div className="font-medium text-slate-700 dark:text-slate-300">Next steps:</div>
                        {localServerHealth.remediation.map((step, idx) => (
                          <div key={idx} className="font-mono break-words">
                            • {step}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Task & Field Form */}
          <form onSubmit={(e) => void handleAskAssistant(e)} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">Task</span>
                <select
                  value={task}
                  onChange={(e) => setTask(e.target.value as WorkspaceTask)}
                  className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  {TASK_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {mode === 'online' && (
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">Field / Stack</span>
                  <select
                    value={field}
                    onChange={(e) => setField(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    {ONLINE_PROGRAMMING_FIELDS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {mode === 'offline' && (
              <div className="flex flex-wrap gap-1.5">
                {OFFLINE_DS_PROMPTS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => setPrompt(chip.prompt)}
                    className="px-2 py-1 text-[10px] rounded-md border border-slate-200 dark:border-slate-700 hover:border-teal-500/60 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={4}
              placeholder={
                mode === 'offline'
                  ? 'Describe your Data Science / ML task, Pandas cleaning pipeline, Scikit-learn model, or bug to explain & fix…'
                  : 'Describe what to build, explain, refactor, or fix across any language or framework…'
              }
              className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-teal-500 focus:outline-none resize-y"
            />

            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeSiblings}
                  onChange={(e) => setIncludeSiblings(e.target.checked)}
                  className="accent-teal-600"
                />
                Read related project files
              </label>
              <div className="flex items-center gap-2">
                {busy === 'assistant' && mode === 'offline' && (
                  <button
                    type="button"
                    onClick={handleCancelActiveRequest}
                    className="px-3 py-2 font-medium rounded-lg border border-rose-400 text-rose-600 dark:text-rose-400 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={!prompt.trim() || busy !== null}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  {busy === 'assistant' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {task === 'fix' ? 'Analyze & Propose Fix' : task === 'explain' ? 'Explain Code' : 'Generate Code'}
                </button>
              </div>
            </div>
          </form>

          {/* Static Inspector Findings (explicitly NOT AI) */}
          {staticFindings !== null && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-[11px]">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Static Code Inspector (Heuristic · Not AI)
              </div>
              {staticFindings.length === 0 ? (
                <div className="text-teal-600 dark:text-teal-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  No delimiter, JSON, or common Python ML issues detected.
                </div>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {staticFindings.map((f, idx) => (
                    <div key={idx} className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        <span className={f.severity === 'error' ? 'text-rose-500' : f.severity === 'warning' ? 'text-amber-500' : 'text-sky-500'}>
                          [{f.severity.toUpperCase()}]
                        </span>{' '}
                        {f.title} {f.line ? `(L${f.line})` : ''}
                      </div>
                      <div className="text-slate-500 mt-0.5">{f.cause}</div>
                      <div className="text-teal-700 dark:text-teal-300 mt-0.5">{f.suggestion}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* AI Response Summary & Issues */}
          {aiResponse && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-teal-500/30 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {aiResponse.modelLabel || 'Assistant Response'}
                </span>
                {aiResponse.changes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMobileTab('changes')}
                    className="font-mono text-[10px] font-semibold text-teal-600 dark:text-teal-400 cursor-pointer"
                  >
                    {pendingOnly.length} pending diff(s)
                  </button>
                )}
              </div>

              {aiResponse.chosenStack.length > 0 && (
                <div className="text-[11px] font-mono text-slate-500">
                  Stack: {aiResponse.chosenStack.join(' · ')}
                </div>
              )}

              <div className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                {aiResponse.summary}
              </div>

              {aiResponse.issues.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="font-semibold text-[11px] text-slate-900 dark:text-slate-100">
                    Issues Found ({aiResponse.issues.length})
                  </div>
                  {aiResponse.issues.map((iss, idx) => (
                    <div key={idx} className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        <span className={iss.severity === 'error' ? 'text-rose-500' : 'text-amber-500'}>
                          [{iss.severity.toUpperCase()}]
                        </span>{' '}
                        {iss.title} — <span className="font-mono text-slate-400">{iss.filePath}{iss.line ? `:${iss.line}` : ''}</span>
                      </div>
                      <div className="text-slate-500 mt-0.5">{iss.cause}</div>
                      <div className="text-teal-700 dark:text-teal-300 mt-0.5">{iss.suggestion}</div>
                    </div>
                  ))}
                </div>
              )}

              {aiResponse.notes.length > 0 && (
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-500">
                  {aiResponse.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>

      {/* DIFF & CHANGE REVIEW PANEL (Always review before applying!) */}
      <section
        className={`rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden ${
          mobileTab === 'changes' || pendingChanges.length > 0 ? 'block' : 'hidden lg:block'
        }`}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <GitCompare className="w-4 h-4 text-teal-500" />
            Proposed File Changes (Review Diff Before Applying)
          </div>
          {pendingOnly.length > 1 && (
            <button
              type="button"
              onClick={() => void handleApplyAllPending()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              Apply All ({pendingOnly.length})
            </button>
          )}
        </div>

        {pendingChanges.length === 0 ? (
          <div className="p-5 text-xs text-slate-400">
            No proposed file changes yet. Ask the assistant to generate or fix code — every file edit will appear here as an exact line-by-line diff before touching your project.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {pendingChanges.map((chg) => {
              const existing = files.find((f) => f.path === chg.path);
              const diff = computeLineDiff(existing?.content || '', chg.content);
              return (
                <div key={chg.id} className="p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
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
                          onClick={() => handleRejectChange(chg.id)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => void applySingleChange(chg)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Apply Change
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
                    {diff.lines.length > 260 && (
                      <div className="px-3 py-1.5 text-[10px] text-slate-500 border-t border-slate-800">
                        Preview truncated to first 260 lines ({diff.lines.length} total).
                      </div>
                    )}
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
