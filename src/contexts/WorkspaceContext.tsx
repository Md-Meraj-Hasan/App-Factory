import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AndroidProject } from '../types/factory';
import { generateProjectFiles } from '../services/androidGenerator';
import { applyLineEnding, detectEncodingAndEol } from '../services/codeHighlight';
import {
  isSafeRelativePath,
  normalizeRelativePath,
  shouldIgnoreWorkspacePath,
} from '../services/workspaceDiff';
import {
  exportWorkspaceZip,
  isRunningInsideApk,
  openBrowserDirectory,
  saveBrowserFileHandle,
  supportsBrowserDirectoryPicker,
  WorkspaceFile,
  WorkspaceMode,
  WorkspaceProposedChange,
} from '../services/programmingWorkspaceService';
import { createAndroidSafAdapter } from '../services/fileAccessAdapters';
import { evaluateWorkspaceAccessStatus } from '../services/agentRepairService';
import {
  checkPhoneSafAvailability,
  createPhoneSafDocument,
  createSafWorkspaceEntry,
  deleteSafWorkspaceEntry,
  getPersistedPhoneSafFolders,
  listSafWorkspaceFiles,
  PersistedSafFolder,
  pickPhoneSafDocuments,
  pickPhoneSafFolder,
  readSafDocumentUri,
  readSafWorkspaceFile,
  renameSafWorkspaceEntry,
  writeSafDocumentUri,
} from '../services/mobileDeviceBridge';

export interface UndoSnapshot {
  path: string;
  hadFile: boolean;
  previousContent: string;
}

interface WorkspaceContextValue {
  inApk: boolean;
  mode: WorkspaceMode;
  setMode: (mode: WorkspaceMode) => void;
  workspaceName: string;
  linkedProjectId: string | null;
  safTreeUri: string | null;
  safRevoked: boolean;
  lastSaveVerification: 'PASS' | 'FAIL' | 'NOT RUN';
  persistedFolders: PersistedSafFolder[];
  files: WorkspaceFile[];
  dirtyFiles: WorkspaceFile[];
  activePath: string;
  activeFile: WorkspaceFile | null;
  setActivePath: (path: string) => void;
  openTabs: string[];
  closeTab: (path: string) => void;
  historyByPath: Record<string, { undo: string[]; redo: string[] }>;
  pendingChanges: WorkspaceProposedChange[];
  setPendingChanges: React.Dispatch<React.SetStateAction<WorkspaceProposedChange[]>>;
  undoStack: UndoSnapshot[];
  busy: string | null;
  errorMsg: string | null;
  setErrorMsg: (msg: string | null) => void;
  accessStatus: ReturnType<typeof evaluateWorkspaceAccessStatus>;
  openFolder: () => Promise<void>;
  loadSafTree: (treeUri: string, folderLabel: string) => Promise<void>;
  importFileList: (list: FileList | null, fromFolder: boolean) => Promise<void>;
  loadAndroidProject: (project: AndroidProject) => void;
  createFile: (rawPath: string) => Promise<boolean>;
  createFolder: (rawPath: string) => Promise<boolean>;
  renameFile: (oldPath: string, newBaseName: string) => Promise<boolean>;
  deleteFile: (targetPath: string) => Promise<boolean>;
  updateFileContent: (path: string, value: string) => void;
  undoFile: (path: string) => void;
  redoFile: (path: string) => void;
  toggleEol: (path: string) => void;
  saveActiveFile: () => Promise<void>;
  saveFileAs: (file?: WorkspaceFile | null) => Promise<void>;
  saveAllFiles: () => Promise<void>;
  revertFile: (path: string) => void;
  exportZip: () => Promise<void>;
  verifySafPermission: () => Promise<void>;
  applyProposedChange: (chg: WorkspaceProposedChange) => Promise<void>;
  applyAllPendingChanges: () => Promise<void>;
  rejectProposedChange: (id: string) => void;
  undoLastApply: () => void;
  clearWorkspace: () => void;
  importFiles: () => Promise<void>;
  triggerBrowserFolderPicker: () => void;
  triggerBrowserFilePicker: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export const WorkspaceProvider: React.FC<{
  children: React.ReactNode;
  onNotify: (msg: string) => void;
}> = ({ children, onNotify }) => {
  const inApk = isRunningInsideApk();

  const [mode, setMode] = useState<WorkspaceMode>('online');
  const [workspaceName, setWorkspaceName] = useState('Untitled Workspace');
  const [linkedProjectId, setLinkedProjectId] = useState<string | null>(null);
  const [safTreeUri, setSafTreeUri] = useState<string | null>(null);
  const [safRevoked, setSafRevoked] = useState(false);
  const [lastSaveVerification, setLastSaveVerification] = useState<'PASS' | 'FAIL' | 'NOT RUN'>('NOT RUN');
  const [persistedFolders, setPersistedFolders] = useState<PersistedSafFolder[]>([]);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [activePath, setActivePath] = useState('');
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [historyByPath, setHistoryByPath] = useState<Record<string, { undo: string[]; redo: string[] }>>({});
  const [pendingChanges, setPendingChanges] = useState<WorkspaceProposedChange[]>([]);
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activePath) || null,
    [files, activePath]
  );

  const dirtyFiles = useMemo(() => files.filter((f) => f.modified), [files]);

  const accessStatus = useMemo(() => {
    const hasFsHandle = files.some((f) => Boolean(f.fsHandle));
    const hasContentUri = files.some((f) => Boolean(f.contentUri));
    const storageMode = safTreeUri || hasContentUri
      ? 'saf'
      : hasFsHandle
        ? 'fs-handle'
        : files.length > 0
          ? 'memory-readonly'
          : 'none';
    return evaluateWorkspaceAccessStatus({
      storageMode,
      hasFiles: files.length > 0,
      canWrite: Boolean(safTreeUri || hasFsHandle || hasContentUri),
      safRevoked,
      hasLogSource: false,
    });
  }, [safTreeUri, files, safRevoked]);

  useEffect(() => {
    if (dirtyFiles.length === 0) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirtyFiles.length]);

  useEffect(() => {
    if (!inApk) return;
    void getPersistedPhoneSafFolders().then((res) => {
      if (res.ok) setPersistedFolders(res.folders);
    });
  }, [inApk]);

  useEffect(() => {
    const valid = new Set(files.map((f) => f.path));
    setOpenTabs((prev) => {
      const pruned = prev.filter((p) => valid.has(p));
      if (activePath && valid.has(activePath) && !pruned.includes(activePath)) {
        return [...pruned, activePath];
      }
      return pruned.length !== prev.length ? pruned : prev;
    });
  }, [activePath, files]);

  const closeTab = useCallback((tabPath: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p !== tabPath);
      setActivePath((cur) => (cur === tabPath ? next[next.length - 1] || '' : cur));
      return next;
    });
  }, []);

  const loadSafTree = useCallback(async (treeUri: string, folderLabel: string) => {
    setBusy('open-folder');
    setErrorMsg(null);
    try {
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
      setSafRevoked(false);
      setLinkedProjectId(null);
      setWorkspaceName(folderLabel);
      setFiles(loaded.sort((a, b) => a.path.localeCompare(b.path)));
      setActivePath(loaded[0]?.path || '');
      setHistoryByPath({});
      setPendingChanges([]);
      onNotify(`Loaded ${loaded.length} readable file(s) from ${folderLabel}.`);
    } finally {
      setBusy(null);
    }
  }, [onNotify]);

  const openFolder = useCallback(async () => {
    setErrorMsg(null);
    if (inApk) {
      setBusy('open-folder');
      try {
        const picked = await pickPhoneSafFolder();
        if (!picked.ok) {
          if (/cancelled/i.test(picked.error)) {
            onNotify('Folder selection cancelled.');
          } else {
            setErrorMsg(picked.error);
          }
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
        setSafRevoked(false);
        setLinkedProjectId(null);
        setWorkspaceName(result.folderName);
        setFiles(result.files);
        setActivePath(result.files[0]?.path || '');
        setHistoryByPath({});
        setPendingChanges([]);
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
  }, [inApk, loadSafTree, onNotify]);

  const importFileList = useCallback(async (list: FileList | null, fromFolder: boolean) => {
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
        if (fromFolder && parts.length > 1) detectedName = parts[0];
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
        setSafRevoked(false);
        setLinkedProjectId(null);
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
        setActivePath((cur) => cur || collected[0]?.path || '');
      }
      onNotify(`Loaded ${collected.length} file(s).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed reading selected files.');
    } finally {
      setBusy(null);
    }
  }, [workspaceName, onNotify]);

  const importFiles = useCallback(async () => {
    setErrorMsg(null);
    if (!inApk) {
      filesInputRef.current?.click();
      return;
    }
    setBusy('import-files');
    try {
      const picked = await pickPhoneSafDocuments({ mimeType: '*/*', multiple: true });
      if (!picked.ok) {
        if (/cancelled/i.test(picked.error)) {
          onNotify('File selection cancelled.');
        } else {
          setErrorMsg(picked.error);
        }
        return;
      }
      const loaded: WorkspaceFile[] = [];
      const failed: string[] = [];
      for (const doc of picked.documents.slice(0, 120)) {
        const readRes = await readSafDocumentUri(doc.uri);
        if (readRes.ok) {
          const safeName = normalizeRelativePath(readRes.data.name || doc.name || 'imported-file.txt');
          const display = readRes.data.content.replace(/\r\n/g, '\n');
          loaded.push({
            path: safeName,
            content: display,
            originalContent: display,
            source: 'saf',
            contentUri: doc.uri,
            hasBom: readRes.data.hasBom,
            eol: readRes.data.eol,
            sizeBytes: readRes.data.sizeBytes,
            truncated: readRes.data.truncated,
          });
        } else {
          failed.push(`${doc.name}: ${readRes.error}`);
        }
      }
      if (loaded.length > 0) {
        setFiles((prev) => {
          const map = new Map(prev.map((f) => [f.path, f]));
          for (const item of loaded) map.set(item.path, item);
          return Array.from(map.values()).sort((a, b) => a.path.localeCompare(b.path));
        });
        setActivePath(loaded[0].path);
        onNotify(`Imported ${loaded.length} file(s) via Android Storage Access Framework.`);
      }
      if (failed.length > 0) {
        setErrorMsg(`Could not read: ${failed.join('; ')}`);
      }
    } finally {
      setBusy(null);
    }
  }, [inApk, onNotify]);

  const loadAndroidProject = useCallback((project: AndroidProject) => {
    const generated = generateProjectFiles(project);
    const loaded: WorkspaceFile[] = generated.map((g) => ({
      path: normalizeRelativePath(g.path),
      content: g.content,
      originalContent: g.content,
      source: 'memory',
      hasBom: false,
      eol: 'LF',
      sizeBytes: g.content.length,
      modified: Boolean(g.modified),
    }));
    setSafTreeUri(null);
    setSafRevoked(false);
    setLinkedProjectId(project.id);
    setWorkspaceName(project.name);
    setFiles(loaded.sort((a, b) => a.path.localeCompare(b.path)));
    const preferred =
      loaded.find((f) => f.path.includes('MainActivity'))?.path || loaded[0]?.path || '';
    setActivePath(preferred);
    setHistoryByPath({});
    setPendingChanges([]);
    setErrorMsg(null);
    onNotify(`Loaded ${loaded.length} files from project "${project.name}".`);
  }, [onNotify]);

  const createFile = useCallback(async (rawPath: string) => {
    const cleaned = normalizeRelativePath(rawPath);
    if (!isSafeRelativePath(cleaned)) {
      setErrorMsg('Enter a valid relative file path (e.g., src/main.kt or utils/clean.py).');
      return false;
    }
    if (files.some((f) => f.path === cleaned)) {
      setActivePath(cleaned);
      return true;
    }
    if (safTreeUri) {
      const res = await createSafWorkspaceEntry(safTreeUri, cleaned, false);
      if (!res.ok) {
        setErrorMsg(res.error);
        return false;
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
    onNotify(safTreeUri ? `Created ${cleaned} in storage.` : `Created ${cleaned}`);
    return true;
  }, [files, safTreeUri, onNotify]);

  const createFolder = useCallback(async (rawPath: string) => {
    const cleaned = normalizeRelativePath(rawPath).replace(/\/+$/, '');
    if (!isSafeRelativePath(cleaned)) {
      setErrorMsg('Enter a valid relative folder path (e.g., src/utils).');
      return false;
    }
    if (safTreeUri) {
      const res = await createSafWorkspaceEntry(safTreeUri, cleaned, true);
      if (!res.ok) {
        setErrorMsg(res.error);
        return false;
      }
      onNotify(`Created folder "${cleaned}" in storage.`);
      return true;
    }
    const placeholderPath = `${cleaned}/.keep`;
    if (!files.some((f) => f.path === placeholderPath)) {
      setFiles((prev) =>
        [
          ...prev,
          {
            path: placeholderPath,
            content: '',
            originalContent: '',
            source: 'memory' as const,
            modified: true,
            isNew: true,
            eol: 'LF' as const,
          },
        ].sort((a, b) => a.path.localeCompare(b.path))
      );
    }
    onNotify(`Created folder "${cleaned}".`);
    return true;
  }, [files, safTreeUri, onNotify]);

  const renameFile = useCallback(async (oldPath: string, newBaseName: string) => {
    const newBase = newBaseName.trim();
    if (!newBase || newBase.includes('/') || newBase.includes('\\') || newBase === '.' || newBase === '..') {
      setErrorMsg('Enter a valid file name without slashes.');
      return false;
    }
    const dir = oldPath.includes('/') ? oldPath.slice(0, oldPath.lastIndexOf('/')) : '';
    const nextPath = dir ? `${dir}/${newBase}` : newBase;
    if (nextPath === oldPath) return true;
    if (files.some((f) => f.path === nextPath)) {
      setErrorMsg(`A file named "${nextPath}" already exists.`);
      return false;
    }
    const targetFile = files.find((f) => f.path === oldPath);
    if (safTreeUri && targetFile?.source === 'saf') {
      const res = await renameSafWorkspaceEntry(safTreeUri, oldPath, newBase);
      if (!res.ok) {
        setErrorMsg(res.error);
        return false;
      }
    }
    setFiles((prev) =>
      prev
        .map((f) => (f.path === oldPath ? { ...f, path: nextPath } : f))
        .sort((a, b) => a.path.localeCompare(b.path))
    );
    setActivePath((cur) => (cur === oldPath ? nextPath : cur));
    onNotify(`Renamed to ${nextPath}`);
    return true;
  }, [files, safTreeUri, onNotify]);

  const deleteFile = useCallback(async (targetPath: string) => {
    const targetFile = files.find((f) => f.path === targetPath);
    if (safTreeUri && targetFile?.source === 'saf') {
      const res = await deleteSafWorkspaceEntry(safTreeUri, targetPath);
      if (!res.ok) {
        setErrorMsg(res.error);
        return false;
      }
    }
    setFiles((prev) => {
      const next = prev.filter((f) => f.path !== targetPath);
      setActivePath((cur) => (cur === targetPath ? next[0]?.path || '' : cur));
      return next;
    });
    onNotify(`Deleted ${targetPath}`);
    return true;
  }, [files, safTreeUri, onNotify]);

  const updateFileContent = useCallback((path: string, value: string) => {
    setFiles((prev) => {
      const existing = prev.find((f) => f.path === path);
      if (!existing || existing.content === value) return prev;
      setHistoryByPath((h) => {
        const cur = h[path] || { undo: [], redo: [] };
        return {
          ...h,
          [path]: {
            undo: [...cur.undo, existing.content].slice(-60),
            redo: [],
          },
        };
      });
      return prev.map((f) =>
        f.path === path
          ? { ...f, content: value, sizeBytes: value.length, modified: value !== f.originalContent || f.isNew }
          : f
      );
    });
  }, []);

  const undoFile = useCallback((path: string) => {
    const curFile = files.find((f) => f.path === path);
    const cur = historyByPath[path];
    if (!curFile || !cur || cur.undo.length === 0) return;
    const prevVal = cur.undo[cur.undo.length - 1];
    setHistoryByPath((prev) => ({
      ...prev,
      [path]: {
        undo: cur.undo.slice(0, -1),
        redo: [...cur.redo, curFile.content].slice(-60),
      },
    }));
    setFiles((prev) =>
      prev.map((f) =>
        f.path === path ? { ...f, content: prevVal, modified: prevVal !== f.originalContent || f.isNew } : f
      )
    );
  }, [files, historyByPath]);

  const redoFile = useCallback((path: string) => {
    const curFile = files.find((f) => f.path === path);
    const cur = historyByPath[path];
    if (!curFile || !cur || cur.redo.length === 0) return;
    const nextVal = cur.redo[cur.redo.length - 1];
    setHistoryByPath((prev) => ({
      ...prev,
      [path]: {
        undo: [...cur.undo, curFile.content].slice(-60),
        redo: cur.redo.slice(0, -1),
      },
    }));
    setFiles((prev) =>
      prev.map((f) =>
        f.path === path ? { ...f, content: nextVal, modified: nextVal !== f.originalContent || f.isNew } : f
      )
    );
  }, [files, historyByPath]);

  const toggleEol = useCallback((path: string) => {
    setFiles((prev) =>
      prev.map((f) => {
        if (f.path !== path) return f;
        const nextEol: 'LF' | 'CRLF' = f.eol === 'CRLF' ? 'LF' : 'CRLF';
        onNotify(`Line endings set to ${nextEol} (applied on save).`);
        return { ...f, eol: nextEol, modified: true };
      })
    );
  }, [onNotify]);

  const persistFileToDiskIfSupported = useCallback(async (file: WorkspaceFile): Promise<boolean> => {
    const formattedContent = applyLineEnding(file.content, file.eol || 'LF');
    if (file.contentUri && inApk) {
      const writeRes = await writeSafDocumentUri(file.contentUri, formattedContent, Boolean(file.hasBom));
      if (!writeRes.ok) {
        if (/permission|revoked|security|denied/i.test(writeRes.error)) setSafRevoked(true);
        setLastSaveVerification('FAIL');
        throw new Error(writeRes.error);
      }
      setLastSaveVerification(writeRes.verified ? 'PASS' : 'FAIL');
      return writeRes.verified;
    }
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
  }, [inApk, safTreeUri, workspaceName]);

  const saveFileAs = useCallback(async (target?: WorkspaceFile | null) => {
    const file = target ?? activeFile;
    if (!file) return;
    const suggestedName = file.path.split('/').pop() || 'untitled.txt';
    const formattedContent = applyLineEnding(file.content, file.eol || 'LF');
    setErrorMsg(null);

    if (inApk) {
      setBusy('save-as');
      try {
        const created = await createPhoneSafDocument({
          suggestedName,
          mimeType: file.mimeType,
        });
        if (!created.ok) {
          if (/cancelled/i.test(created.error)) {
            onNotify('Save As cancelled.');
          } else {
            setErrorMsg(created.error);
          }
          return;
        }
        const writeRes = await writeSafDocumentUri(created.uri, formattedContent, Boolean(file.hasBom));
        if (!writeRes.ok) {
          setLastSaveVerification('FAIL');
          setErrorMsg(writeRes.error);
          return;
        }
        setLastSaveVerification(writeRes.verified ? 'PASS' : 'FAIL');
        setFiles((prev) =>
          prev.map((f) =>
            f.path === file.path
              ? {
                  ...f,
                  contentUri: created.uri,
                  source: 'saf',
                  originalContent: f.content,
                  modified: false,
                  isNew: false,
                }
              : f
          )
        );
        onNotify(
          writeRes.verified
            ? `Saved & verified "${created.name || suggestedName}" via Android SAF.`
            : `Saved "${created.name || suggestedName}" (read-back verification incomplete).`
        );
      } finally {
        setBusy(null);
      }
      return;
    }

    // Browser download fallback
    const payload = file.hasBom ? `\uFEFF${formattedContent}` : formattedContent;
    const blob = new Blob([payload], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(`Downloaded ${suggestedName}.`);
  }, [activeFile, inApk, onNotify]);

  const saveActiveFile = useCallback(async () => {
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
          : `Saved ${activeFile.path} in workspace memory only — open a folder or Export ZIP to save to disk.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed saving file.');
    } finally {
      setBusy(null);
    }
  }, [activeFile, persistFileToDiskIfSupported, onNotify]);

  const saveAllFiles = useCallback(async () => {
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
      if (failures.length > 0) setErrorMsg(`Failed saving: ${failures.join('; ')}`);
      onNotify(
        diskCount > 0
          ? `Saved & verified ${diskCount} file(s) to storage${memoryCount > 0 ? ` (${memoryCount} in memory only)` : ''}.`
          : `Saved ${memoryCount} file(s) in workspace memory. Use File Manager to Export ZIP.`
      );
    } finally {
      setBusy(null);
    }
  }, [dirtyFiles, persistFileToDiskIfSupported, onNotify]);

  const revertFile = useCallback((path: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.path === path ? { ...f, content: f.originalContent, modified: false } : f))
    );
    onNotify(`Reverted ${path} to last saved state.`);
  }, [onNotify]);

  const exportZip = useCallback(async () => {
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
  }, [files, workspaceName, onNotify]);

  const verifySafPermission = useCallback(async () => {
    if (!safTreeUri) return;
    setBusy('check-saf');
    try {
      const check = await checkPhoneSafAvailability(safTreeUri);
      if (!check.ok || !check.accessible || !check.canWrite) {
        setSafRevoked(true);
        setErrorMsg(
          check.ok
            ? 'SAF folder permission was revoked or is read-only. Re-open the folder to restore read/write access.'
            : check.error
        );
      } else {
        setSafRevoked(false);
        onNotify(`Verified read/write SAF permission for "${check.name || workspaceName}".`);
      }
    } finally {
      setBusy(null);
    }
  }, [safTreeUri, workspaceName, onNotify]);

  const applyProposedChange = useCallback(async (chg: WorkspaceProposedChange) => {
    if (!isSafeRelativePath(chg.path)) {
      setErrorMsg(`Blocked unsafe path: ${chg.path}`);
      return;
    }
    const existing = files.find((f) => f.path === chg.path);
    setUndoStack((prev) => [
      { path: chg.path, hadFile: Boolean(existing), previousContent: existing?.content ?? '' },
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
      setErrorMsg(err instanceof Error ? err.message : `Applied in memory, but failed saving ${chg.path}.`);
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
    onNotify(wroteDisk ? `Applied & saved ${chg.path}` : `Applied ${chg.path} (in memory)`);
  }, [files, safTreeUri, persistFileToDiskIfSupported, onNotify]);

  const applyAllPendingChanges = useCallback(async () => {
    const pending = pendingChanges.filter((c) => c.status === 'pending');
    for (const chg of pending) {
      await applyProposedChange(chg);
    }
  }, [pendingChanges, applyProposedChange]);

  const rejectProposedChange = useCallback((id: string) => {
    setPendingChanges((prev) => prev.map((c) => (c.id === id ? { ...c, status: 'rejected' } : c)));
  }, []);

  const undoLastApply = useCallback(() => {
    setUndoStack((prev) => {
      const [latest, ...rest] = prev;
      if (!latest) return prev;
      setFiles((cur) => {
        if (!latest.hadFile) return cur.filter((f) => f.path !== latest.path);
        return cur.map((f) =>
          f.path === latest.path ? { ...f, content: latest.previousContent, modified: true } : f
        );
      });
      onNotify(`Reverted last applied change on ${latest.path}.`);
      return rest;
    });
  }, [onNotify]);

  const clearWorkspace = useCallback(() => {
    setFiles([]);
    setActivePath('');
    setOpenTabs([]);
    setHistoryByPath({});
    setPendingChanges([]);
    setSafRevoked(false);
    setSafTreeUri(null);
    setLinkedProjectId(null);
    setWorkspaceName('Untitled Workspace');
    onNotify('Cleared workspace session.');
  }, [onNotify]);

  const value: WorkspaceContextValue = {
    inApk,
    mode,
    setMode,
    workspaceName,
    linkedProjectId,
    safTreeUri,
    safRevoked,
    lastSaveVerification,
    persistedFolders,
    files,
    dirtyFiles,
    activePath,
    activeFile,
    setActivePath,
    openTabs,
    closeTab,
    historyByPath,
    pendingChanges,
    setPendingChanges,
    undoStack,
    busy,
    errorMsg,
    setErrorMsg,
    accessStatus,
    openFolder,
    loadSafTree,
    importFileList,
    loadAndroidProject,
    createFile,
    createFolder,
    renameFile,
    deleteFile,
    updateFileContent,
    undoFile,
    redoFile,
    toggleEol,
    saveActiveFile,
    saveFileAs,
    saveAllFiles,
    revertFile,
    exportZip,
    verifySafPermission,
    applyProposedChange,
    applyAllPendingChanges,
    rejectProposedChange,
    undoLastApply,
    clearWorkspace,
    importFiles,
    triggerBrowserFolderPicker: () => folderInputRef.current?.click(),
    triggerBrowserFilePicker: () => {
      if (inApk) {
        void importFiles();
      } else {
        filesInputRef.current?.click();
      }
    },
  };

  return (
    <WorkspaceContext.Provider value={value}>
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        // @ts-expect-error webkitdirectory is supported by Chromium/Safari/Firefox browsers
        webkitdirectory=""
        onChange={(e) => {
          void importFileList(e.target.files, true);
          e.target.value = '';
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void importFileList(e.target.files, false);
          e.target.value = '';
        }}
      />
      {children}
    </WorkspaceContext.Provider>
  );
};

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
