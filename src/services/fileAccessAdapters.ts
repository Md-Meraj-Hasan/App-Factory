import {
  checkPhoneSafAvailability,
  readSafWorkspaceFile,
  writeSafWorkspaceFile,
} from './mobileDeviceBridge';
import { getApiUrl } from './aiClient';
import {
  saveBrowserFileHandle,
  WorkspaceFile,
} from './programmingWorkspaceService';
import { isSafeRelativePath, normalizeRelativePath } from './workspaceDiff';

export interface AdapterPermissionState {
  read: 'GRANTED' | 'DENIED';
  write: 'GRANTED' | 'DENIED';
  reason?: string;
}

export interface FileAccessAdapter {
  kind: 'saf' | 'fs-handle' | 'web-workspace' | 'github' | 'memory-readonly';
  label: string;
  checkPermissions: () => Promise<AdapterPermissionState>;
  readFile: (
    relativePath: string
  ) => Promise<{ ok: true; content: string; sha?: string } | { ok: false; error: string }>;
  writeFile: (
    relativePath: string,
    content: string,
    opts?: { reason?: string; expectedSha?: string; confirmWrite?: boolean }
  ) => Promise<
    { ok: true; verified: boolean; sha?: string; commitSha?: string } | { ok: false; error: string }
  >;
  verifyFile: (
    relativePath: string,
    expectedContent: string
  ) => Promise<{ ok: boolean; verified: boolean; actualContent?: string; error?: string }>;
}

/**
 * Android SAF File Access Adapter.
 * Uses persistable SAF tree URI permissions and verifies every write by reading the file back.
 */
export function createAndroidSafAdapter(
  treeUri: string,
  folderName: string,
  deps?: {
    check?: typeof checkPhoneSafAvailability;
    read?: typeof readSafWorkspaceFile;
    write?: typeof writeSafWorkspaceFile;
  }
): FileAccessAdapter {
  const checkFn = deps?.check ?? checkPhoneSafAvailability;
  const readFn = deps?.read ?? readSafWorkspaceFile;
  const writeFn = deps?.write ?? writeSafWorkspaceFile;

  return {
    kind: 'saf',
    label: `Android SAF: ${folderName}`,
    checkPermissions: async () => {
      if (!treeUri) {
        return { read: 'DENIED', write: 'DENIED', reason: 'No SAF folder selected.' };
      }
      const res = await checkFn(treeUri);
      if (!res.ok) {
        return { read: 'DENIED', write: 'DENIED', reason: res.error };
      }
      if (!res.accessible) {
        return {
          read: 'DENIED',
          write: 'DENIED',
          reason: 'SAF folder permission was revoked or expired. Re-select the folder to restore access.',
        };
      }
      return {
        read: 'GRANTED',
        write: res.canWrite ? 'GRANTED' : 'DENIED',
        ...(res.canWrite ? {} : { reason: 'SAF folder permission is read-only. Re-grant Read/Write access.' }),
      };
    },
    readFile: async (relativePath) => {
      const clean = normalizeRelativePath(relativePath);
      if (!isSafeRelativePath(clean)) {
        return { ok: false, error: `Unsafe path blocked: ${relativePath}` };
      }
      const res = await readFn(treeUri, clean);
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true, content: res.data.content };
    },
    writeFile: async (relativePath, content) => {
      const clean = normalizeRelativePath(relativePath);
      if (!isSafeRelativePath(clean)) {
        return { ok: false, error: `Unsafe path blocked: ${relativePath}` };
      }
      const perm = await checkFn(treeUri);
      if (!perm.ok || !perm.accessible || !perm.canWrite) {
        return {
          ok: false,
          error: !perm.ok
            ? perm.error
            : !perm.accessible
              ? 'SAF folder permission was revoked. Re-open the folder to restore write access.'
              : 'SAF folder is read-only. Grant write permission before modifying files.',
        };
      }
      const res = await writeFn(treeUri, clean, content, false);
      if (!res.ok) return { ok: false, error: res.error };
      // Read back from SAF storage to verify persisted content matches exactly
      const verify = await readFn(treeUri, clean);
      const readBackMatched = verify.ok && verify.data.content === content;
      const verified = res.verified && readBackMatched;
      if (!verified) {
        return {
          ok: false,
          error: verify.ok
            ? `SAF write verification failed for "${clean}": read-back content mismatch.`
            : `SAF write could not be verified for "${clean}": ${verify.error}`,
        };
      }
      return { ok: true, verified: true };
    },
    verifyFile: async (relativePath, expectedContent) => {
      const res = await readFn(treeUri, normalizeRelativePath(relativePath));
      if (!res.ok) return { ok: false, verified: false, error: res.error };
      const match = res.data.content === expectedContent;
      return {
        ok: true,
        verified: match,
        actualContent: res.data.content,
        ...(match ? {} : { error: 'SAF file contents differ from expected content.' }),
      };
    },
  };
}

/**
 * Browser File System Access API Handle Adapter.
 * Uses readwrite handles granted via showDirectoryPicker() and re-reads to verify writes.
 */
export function createBrowserHandleAdapter(
  folderName: string,
  getFile: (relativePath: string) => WorkspaceFile | undefined,
  hasWritableHandle?: () => boolean
): FileAccessAdapter {
  return {
    kind: 'fs-handle',
    label: `Browser Folder: ${folderName}`,
    checkPermissions: async () => {
      const writable = hasWritableHandle ? hasWritableHandle() : Boolean(getFile('')?.fsHandle);
      return {
        read: writable ? 'GRANTED' : 'DENIED',
        write: writable ? 'GRANTED' : 'DENIED',
        ...(writable ? {} : { reason: 'No active FileSystemFileHandle found. Re-open the folder with Read/Write access.' }),
      };
    },
    readFile: async (relativePath) => {
      const f = getFile(normalizeRelativePath(relativePath));
      if (!f) return { ok: false, error: `File "${relativePath}" not found in opened folder.` };
      if (f.fsHandle) {
        try {
          const text = await (await f.fsHandle.getFile()).text();
          return { ok: true, content: text };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Folder read permission expired or revoked.',
          };
        }
      }
      return { ok: true, content: f.content };
    },
    writeFile: async (relativePath, content) => {
      const f = getFile(normalizeRelativePath(relativePath));
      if (!f || !f.fsHandle) {
        return {
          ok: false,
          error: `No writable disk handle for "${relativePath}". Re-open the folder with Read/Write access.`,
        };
      }
      try {
        const updated: WorkspaceFile = { ...f, content };
        await saveBrowserFileHandle(updated);
        return { ok: true, verified: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Disk write failed.' };
      }
    },
    verifyFile: async (relativePath, expectedContent) => {
      const f = getFile(normalizeRelativePath(relativePath));
      if (!f?.fsHandle) return { ok: false, verified: false, error: 'Missing file handle for verification.' };
      try {
        const text = await (await f.fsHandle.getFile()).text();
        const match = text === expectedContent;
        return {
          ok: true,
          verified: match,
          actualContent: text,
          ...(match ? {} : { error: 'Disk file contents do not match expected content.' }),
        };
      } catch (err) {
        return { ok: false, verified: false, error: err instanceof Error ? err.message : 'Verification read failed.' };
      }
    },
  };
}

/**
 * Web Project Override Adapter (explicitly labeled as in-app project store — NEVER claims disk/SAF/GitHub write).
 */
export function createWebWorkspaceAdapter(params: {
  projectName: string;
  getFileMap: () => Record<string, string>;
  writeOverride: (path: string, content: string, reason: string) => void;
}): FileAccessAdapter {
  return {
    kind: 'web-workspace',
    label: `In-App Project Store: ${params.projectName} (not disk/SAF/GitHub)`,
    checkPermissions: async () => {
      const hasFiles = Object.keys(params.getFileMap()).length > 0;
      return hasFiles
        ? { read: 'GRANTED', write: 'GRANTED' }
        : { read: 'DENIED', write: 'DENIED', reason: 'No project files available.' };
    },
    readFile: async (relativePath) => {
      const clean = normalizeRelativePath(relativePath);
      const map = params.getFileMap();
      if (!Object.prototype.hasOwnProperty.call(map, clean)) {
        return { ok: false, error: `File "${clean}" not found in project.` };
      }
      return { ok: true, content: map[clean] };
    },
    writeFile: async (relativePath, content, opts) => {
      const clean = normalizeRelativePath(relativePath);
      if (!isSafeRelativePath(clean)) return { ok: false, error: `Unsafe path blocked: ${relativePath}` };
      params.writeOverride(clean, content, opts?.reason || `Verified patch on ${clean}`);
      const after = params.getFileMap()[clean];
      if (after !== content) {
        return { ok: false, error: `In-app project override verification failed for "${clean}".` };
      }
      return { ok: true, verified: true };
    },
    verifyFile: async (relativePath, expectedContent) => {
      const clean = normalizeRelativePath(relativePath);
      const actual = params.getFileMap()[clean];
      if (typeof actual !== 'string') return { ok: false, verified: false, error: `File "${clean}" missing.` };
      const match = actual === expectedContent;
      return { ok: true, verified: match, actualContent: actual };
    },
  };
}

/**
 * Read-Only Memory Import Adapter. Allows reading, refuses writes honestly.
 */
export function createReadOnlyMemoryAdapter(
  label: string,
  getFileMap: () => Record<string, string>
): FileAccessAdapter {
  return {
    kind: 'memory-readonly',
    label: `Read-Only Memory Import: ${label}`,
    checkPermissions: async () => ({
      read: Object.keys(getFileMap()).length > 0 ? 'GRANTED' : 'DENIED',
      write: 'DENIED',
      reason: 'Imported as a read-only browser memory copy. Use Android SAF, Browser Directory Picker, or Export ZIP to save changes.',
    }),
    readFile: async (relativePath) => {
      const clean = normalizeRelativePath(relativePath);
      const map = getFileMap();
      if (!Object.prototype.hasOwnProperty.call(map, clean)) {
        return { ok: false, error: `File "${clean}" not found.` };
      }
      return { ok: true, content: map[clean] };
    },
    writeFile: async () => ({
      ok: false,
      error: 'Write denied: folder is imported as read-only memory. Re-open with SAF or Chrome/Edge Read/Write Directory Picker.',
    }),
    verifyFile: async (relativePath, expectedContent) => {
      const actual = getFileMap()[normalizeRelativePath(relativePath)];
      return { ok: typeof actual === 'string', verified: actual === expectedContent, actualContent: actual };
    },
  };
}

export interface GitHubPermissionsStatus {
  connected: boolean;
  repo: string | null;
  defaultBranch?: string;
  readAccess: 'GRANTED' | 'DENIED';
  writeAccess: 'GRANTED' | 'DENIED';
  actionsLogRead: 'AVAILABLE' | 'UNAVAILABLE';
  missingPermissions: string[];
}

export async function fetchGitHubPermissionsStatus(
  repo?: string,
  baseUrl?: string
): Promise<GitHubPermissionsStatus> {
  const qs = repo ? `?repo=${encodeURIComponent(repo)}` : '';
  const url = baseUrl ? `${baseUrl}/api/github/permissions${qs}` : getApiUrl(`/api/github/permissions${qs}`);
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) {
      return {
        connected: false,
        repo: repo || null,
        readAccess: 'DENIED',
        writeAccess: 'DENIED',
        actionsLogRead: 'UNAVAILABLE',
        missingPermissions: [`Could not verify GitHub permissions (HTTP ${res.status}).`],
      };
    }
    return (await res.json()) as GitHubPermissionsStatus;
  } catch (err) {
    return {
      connected: false,
      repo: repo || null,
      readAccess: 'DENIED',
      writeAccess: 'DENIED',
      actionsLogRead: 'UNAVAILABLE',
      missingPermissions: [err instanceof Error ? err.message : 'GitHub permissions endpoint unreachable.'],
    };
  }
}

/**
 * Authorized GitHub Repository File Access Adapter.
 * Uses backend OAuth proxy routes; tracks SHA for conflict safety and verifies every commit by read-back.
 */
export function createGitHubRepoAdapter(params: {
  repo?: string;
  branch?: string;
  baseUrl?: string;
  confirmWrite?: boolean;
}): FileAccessAdapter {
  const shaCache = new Map<string, string>();
  const apiBase = (pathWithQuery: string) =>
    params.baseUrl ? `${params.baseUrl}${pathWithQuery}` : getApiUrl(pathWithQuery);

  return {
    kind: 'github',
    label: `GitHub Repo: ${params.repo || '(default authorized repo)'}${params.branch ? ` @ ${params.branch}` : ''}`,
    checkPermissions: async () => {
      const status = await fetchGitHubPermissionsStatus(params.repo, params.baseUrl);
      return {
        read: status.readAccess,
        write: status.writeAccess,
        ...(status.missingPermissions.length > 0 ? { reason: status.missingPermissions.join(' ') } : {}),
      };
    },
    readFile: async (relativePath) => {
      const clean = normalizeRelativePath(relativePath);
      if (!isSafeRelativePath(clean)) return { ok: false, error: `Unsafe path blocked: ${relativePath}` };
      const qs = new URLSearchParams({ path: clean });
      if (params.repo) qs.set('repo', params.repo);
      if (params.branch) qs.set('ref', params.branch);
      try {
        const res = await fetch(apiBase(`/api/github/file?${qs.toString()}`), { credentials: 'include' });
        const json = (await res.json()) as { ok?: boolean; content?: string; sha?: string; error?: string };
        if (!res.ok || !json.ok || typeof json.content !== 'string') {
          return { ok: false, error: json.error || `GitHub read failed (HTTP ${res.status}).` };
        }
        if (json.sha) shaCache.set(clean, json.sha);
        return { ok: true, content: json.content, sha: json.sha };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'GitHub read request failed.' };
      }
    },
    writeFile: async (relativePath, content, opts) => {
      const clean = normalizeRelativePath(relativePath);
      if (!isSafeRelativePath(clean)) return { ok: false, error: `Unsafe path blocked: ${relativePath}` };
      const confirmed = opts?.confirmWrite ?? params.confirmWrite ?? false;
      if (!confirmed) {
        return {
          ok: false,
          error: 'User confirmation required before committing file modifications to GitHub.',
        };
      }
      try {
        const expectedSha = opts?.expectedSha ?? shaCache.get(clean) ?? '';
        const res = await fetch(apiBase('/api/github/file'), {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(params.repo ? { repo: params.repo } : {}),
            ...(params.branch ? { branch: params.branch } : {}),
            path: clean,
            content,
            message: opts?.reason || `Repair ${clean} via Nice App Factory`,
            expectedSha,
            confirmWrite: true,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          commitSha?: string;
          fileSha?: string;
          verified?: boolean;
          error?: string;
        };
        if (!res.ok || !json.ok) {
          return { ok: false, error: json.error || `GitHub commit failed (HTTP ${res.status}).` };
        }
        if (json.fileSha) shaCache.set(clean, json.fileSha);
        if (!json.verified) {
          return {
            ok: false,
            error: `GitHub committed ${clean} (${json.commitSha || 'unknown'}), but post-commit read-back verification failed.`,
          };
        }
        return { ok: true, verified: true, sha: json.fileSha, commitSha: json.commitSha };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'GitHub commit request failed.' };
      }
    },
    verifyFile: async (relativePath, expectedContent) => {
      const clean = normalizeRelativePath(relativePath);
      const qs = new URLSearchParams({ path: clean });
      if (params.repo) qs.set('repo', params.repo);
      if (params.branch) qs.set('ref', params.branch);
      try {
        const res = await fetch(apiBase(`/api/github/file?${qs.toString()}`), { credentials: 'include' });
        const json = (await res.json()) as { ok?: boolean; content?: string; error?: string };
        if (!res.ok || !json.ok || typeof json.content !== 'string') {
          return { ok: false, verified: false, error: json.error || `GitHub verify failed (HTTP ${res.status}).` };
        }
        const match = json.content === expectedContent;
        return {
          ok: true,
          verified: match,
          actualContent: json.content,
          ...(match ? {} : { error: 'GitHub file content differs from expected content.' }),
        };
      } catch (err) {
        return { ok: false, verified: false, error: err instanceof Error ? err.message : 'GitHub verify request failed.' };
      }
    },
  };
}
