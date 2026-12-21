import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TEMP_CLEAR_CONFIRMATION = 'Temporary screenshots and attachments have been cleared.';
export const DEFAULT_TEMP_TTL_MS = clampTtlMs(
  Number(process.env.TEMP_SESSION_TTL_MS) || 6 * 60 * 60 * 1000
);
export const MAX_TEMP_ATTACHMENT_BYTES = 4 * 1024 * 1024; // 4 MB per attachment

const SAFE_SESSION_ID = /^[a-zA-Z0-9_-]{8,64}$/;
const SAFE_FILE_NAME = /^[a-zA-Z0-9._-]{1,80}$/;

export interface TempFileMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'file' | 'thumbnail';
  createdAt: number;
}

export interface TempSessionMeta {
  sessionId: string;
  state: 'active' | 'marked_for_cleanup';
  createdAt: number;
  lastActivityAt: number;
  ttlMs: number;
  files: TempFileMeta[];
}

export interface TempClearResult {
  sessionId: string;
  cleared: boolean;
  verified: boolean;
  remainingCount: number;
  attempts: number;
  message: string;
  error?: string;
}

export interface TempSweepResult {
  scanned: number;
  removedSessions: number;
  skippedActive: number;
  failedSessions: number;
  errors: string[];
}

export function clampTtlMs(value: number): number {
  const minMs = 60 * 1000; // 1 minute minimum
  const maxMs = 24 * 60 * 60 * 1000; // 24 hours maximum
  if (!Number.isFinite(value) || value <= 0) return 6 * 60 * 60 * 1000;
  return Math.max(minMs, Math.min(maxMs, Math.floor(value)));
}

export function getDefaultTempRoot(): string {
  return path.join(os.tmpdir(), 'nice-app-factory-temp-sessions');
}

export function isValidSessionId(sessionId: string): boolean {
  return typeof sessionId === 'string' && SAFE_SESSION_ID.test(sessionId);
}

export function sanitizeTempFileName(rawName: string): string {
  const base = path.basename(String(rawName || 'attachment.bin')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const trimmed = base.slice(0, 80);
  if (!trimmed || trimmed === '.' || trimmed === '..' || !SAFE_FILE_NAME.test(trimmed)) {
    return `attachment-${Date.now()}.bin`;
  }
  return trimmed;
}

function isSafeChild(baseDir: string, candidate: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidate);
  return resolvedCandidate === resolvedBase || resolvedCandidate.startsWith(resolvedBase + path.sep);
}

function ensureRoot(rootDir: string): void {
  if (!fs.existsSync(rootDir)) {
    fs.mkdirSync(rootDir, { recursive: true, mode: 0o700 });
  }
}

function sessionDirPath(rootDir: string, sessionId: string): string {
  const dir = path.join(rootDir, sessionId);
  if (!isSafeChild(rootDir, dir) || path.resolve(dir) === path.resolve(rootDir)) {
    throw new Error('Invalid temporary session path.');
  }
  return dir;
}

function metaFilePath(dir: string): string {
  return path.join(dir, 'session.json');
}

function readMeta(dir: string): TempSessionMeta | null {
  try {
    const raw = fs.readFileSync(metaFilePath(dir), 'utf8');
    const parsed = JSON.parse(raw) as TempSessionMeta;
    if (!parsed || !isValidSessionId(parsed.sessionId)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeMeta(dir: string, meta: TempSessionMeta): void {
  fs.writeFileSync(metaFilePath(dir), JSON.stringify(meta), { encoding: 'utf8', mode: 0o600 });
}

function countRemainingEntries(targetDir: string): number {
  if (!fs.existsSync(targetDir)) return 0;
  let count = 0;
  const entries = fs.readdirSync(targetDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      count += 1 + countRemainingEntries(full);
    } else {
      count += 1;
    }
  }
  return count;
}

function removeDirWithRetry(dir: string, maxAttempts = 3): {
  cleared: boolean;
  verified: boolean;
  remainingCount: number;
  attempts: number;
  error?: string;
} {
  let lastError: string | undefined;
  let attempts = 0;
  for (let i = 1; i <= maxAttempts; i++) {
    attempts = i;
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
      }
      if (!fs.existsSync(dir)) {
        return { cleared: true, verified: true, remainingCount: 0, attempts };
      }
      const remaining = countRemainingEntries(dir);
      if (remaining === 0) {
        try {
          fs.rmdirSync(dir);
        } catch {
          // Ignore final rmdir race
        }
      }
      if (!fs.existsSync(dir)) {
        return { cleared: true, verified: true, remainingCount: 0, attempts };
      }
      lastError = `Directory still contains ${remaining} item(s) after cleanup attempt ${i}.`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Failed to delete temporary session directory.';
    }
  }

  let remainingCount = 0;
  try {
    remainingCount = fs.existsSync(dir) ? Math.max(1, countRemainingEntries(dir)) : 0;
  } catch {
    remainingCount = 1;
  }
  const verified = remainingCount === 0 && !fs.existsSync(dir);
  return {
    cleared: verified,
    verified,
    remainingCount,
    attempts,
    error: verified ? undefined : lastError || 'Temporary directory could not be removed.',
  };
}

export class TempSessionStore {
  private readonly rootDir: string;
  private readonly activeMemoryLocks = new Set<string>();

  constructor(rootDir: string = getDefaultTempRoot()) {
    this.rootDir = path.resolve(rootDir);
  }

  getRootDir(): string {
    return this.rootDir;
  }

  startSession(rawSessionId?: string, ttlMs: number = DEFAULT_TEMP_TTL_MS): TempSessionMeta {
    ensureRoot(this.rootDir);
    const sessionId =
      rawSessionId && isValidSessionId(rawSessionId)
        ? rawSessionId
        : `sess_${crypto.randomBytes(12).toString('hex')}`;
    const dir = sessionDirPath(this.rootDir, sessionId);
    const filesDir = path.join(dir, 'files');
    const thumbsDir = path.join(dir, 'thumbs');
    fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(thumbsDir, { recursive: true, mode: 0o700 });

    const now = Date.now();
    const existing = readMeta(dir);
    const meta: TempSessionMeta = existing
      ? { ...existing, state: 'active', lastActivityAt: now, ttlMs: clampTtlMs(ttlMs) }
      : {
          sessionId,
          state: 'active',
          createdAt: now,
          lastActivityAt: now,
          ttlMs: clampTtlMs(ttlMs),
          files: [],
        };
    writeMeta(dir, meta);
    this.activeMemoryLocks.add(sessionId);
    return meta;
  }

  saveAttachment(params: {
    sessionId: string;
    fileName: string;
    mimeType: string;
    base64: string;
    kind?: 'file' | 'thumbnail';
  }): TempFileMeta {
    if (!isValidSessionId(params.sessionId)) {
      throw new Error('Invalid session ID.');
    }
    const kind = params.kind === 'thumbnail' ? 'thumbnail' : 'file';
    const cleanBase64 = String(params.base64 || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (!cleanBase64) {
      throw new Error('Attachment payload is empty.');
    }
    const buf = Buffer.from(cleanBase64, 'base64');
    if (buf.length === 0 || buf.length > MAX_TEMP_ATTACHMENT_BYTES) {
      throw new Error(`Attachment must be between 1 byte and ${MAX_TEMP_ATTACHMENT_BYTES / (1024 * 1024)} MB.`);
    }

    const dir = sessionDirPath(this.rootDir, params.sessionId);
    if (!fs.existsSync(dir)) {
      this.startSession(params.sessionId);
    }
    const subDir = path.join(dir, kind === 'thumbnail' ? 'thumbs' : 'files');
    fs.mkdirSync(subDir, { recursive: true, mode: 0o700 });

    const fileId = `${crypto.randomBytes(6).toString('hex')}-${sanitizeTempFileName(params.fileName)}`;
    const destPath = path.join(subDir, fileId);
    if (!isSafeChild(subDir, destPath)) {
      throw new Error('Rejected unsafe attachment filename.');
    }
    fs.writeFileSync(destPath, buf, { mode: 0o600 });

    const meta = readMeta(dir) || this.startSession(params.sessionId);
    const entry: TempFileMeta = {
      id: fileId,
      name: sanitizeTempFileName(params.fileName),
      mimeType: String(params.mimeType || 'application/octet-stream').slice(0, 100),
      sizeBytes: buf.length,
      kind,
      createdAt: Date.now(),
    };
    meta.files.push(entry);
    meta.lastActivityAt = Date.now();
    meta.state = 'active';
    writeMeta(dir, meta);
    this.activeMemoryLocks.add(params.sessionId);
    return entry;
  }

  readAttachment(sessionId: string, fileId: string): { meta: TempFileMeta; buffer: Buffer } | null {
    if (!isValidSessionId(sessionId) || !SAFE_FILE_NAME.test(fileId)) return null;
    const dir = sessionDirPath(this.rootDir, sessionId);
    const meta = readMeta(dir);
    if (!meta) return null;
    const entry = meta.files.find((f) => f.id === fileId);
    if (!entry) return null;
    const subDir = path.join(dir, entry.kind === 'thumbnail' ? 'thumbs' : 'files');
    const target = path.join(subDir, entry.id);
    if (!isSafeChild(subDir, target) || !fs.existsSync(target)) return null;
    return { meta: entry, buffer: fs.readFileSync(target) };
  }

  listSessionFiles(sessionId: string): { exists: boolean; fileCount: number; files: TempFileMeta[]; state?: string } {
    if (!isValidSessionId(sessionId)) {
      return { exists: false, fileCount: 0, files: [] };
    }
    const dir = sessionDirPath(this.rootDir, sessionId);
    if (!fs.existsSync(dir)) {
      return { exists: false, fileCount: 0, files: [] };
    }
    const meta = readMeta(dir);
    const remaining = countRemainingEntries(dir);
    return {
      exists: true,
      fileCount: meta ? meta.files.length : remaining,
      files: meta ? meta.files : [],
      state: meta?.state,
    };
  }

  markForCleanup(sessionId: string): boolean {
    if (!isValidSessionId(sessionId)) return false;
    const dir = sessionDirPath(this.rootDir, sessionId);
    if (!fs.existsSync(dir)) {
      this.activeMemoryLocks.delete(sessionId);
      return true;
    }
    const meta = readMeta(dir);
    if (meta) {
      meta.state = 'marked_for_cleanup';
      meta.lastActivityAt = Date.now();
      writeMeta(dir, meta);
    } else {
      fs.writeFileSync(path.join(dir, '.cleanup-pending'), String(Date.now()), { mode: 0o600 });
    }
    this.activeMemoryLocks.delete(sessionId);
    return true;
  }

  clearSession(sessionId: string): TempClearResult {
    if (!isValidSessionId(sessionId)) {
      return {
        sessionId,
        cleared: false,
        verified: false,
        remainingCount: 0,
        attempts: 0,
        message: 'Invalid temporary session ID.',
        error: 'Invalid temporary session ID.',
      };
    }
    this.activeMemoryLocks.delete(sessionId);
    const dir = sessionDirPath(this.rootDir, sessionId);
    if (!fs.existsSync(dir)) {
      return {
        sessionId,
        cleared: true,
        verified: true,
        remainingCount: 0,
        attempts: 1,
        message: TEMP_CLEAR_CONFIRMATION,
      };
    }
    const outcome = removeDirWithRetry(dir, 3);
    return {
      sessionId,
      cleared: outcome.cleared,
      verified: outcome.verified,
      remainingCount: outcome.remainingCount,
      attempts: outcome.attempts,
      message: outcome.verified
        ? TEMP_CLEAR_CONFIRMATION
        : `Failed to clear all temporary attachments (${outcome.remainingCount} item(s) remaining).`,
      error: outcome.error,
    };
  }

  sweepExpiredSessions(
    now: number = Date.now(),
    protectedSessionIds: Set<string> = new Set()
  ): TempSweepResult {
    const result: TempSweepResult = {
      scanned: 0,
      removedSessions: 0,
      skippedActive: 0,
      failedSessions: 0,
      errors: [],
    };
    if (!fs.existsSync(this.rootDir)) return result;

    const entries = fs.readdirSync(this.rootDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      result.scanned++;
      const sid = entry.name;
      const dir = path.join(this.rootDir, sid);
      if (!isSafeChild(this.rootDir, dir)) continue;

      if (protectedSessionIds.has(sid)) {
        result.skippedActive++;
        continue;
      }

      const meta = readMeta(dir);
      const pendingMarker = fs.existsSync(path.join(dir, '.cleanup-pending'));
      const ttlMs = meta ? clampTtlMs(meta.ttlMs) : DEFAULT_TEMP_TTL_MS;
      const statMtime = (() => {
        try {
          return fs.statSync(dir).mtimeMs;
        } catch {
          return 0;
        }
      })();
      const lastActivity = meta?.lastActivityAt || statMtime;
      const isExpired = now - lastActivity >= ttlMs;
      const isMarked = pendingMarker || meta?.state === 'marked_for_cleanup';

      // Never delete an active, non-expired session!
      if (!isMarked && !isExpired && (this.activeMemoryLocks.has(sid) || meta?.state === 'active')) {
        result.skippedActive++;
        continue;
      }

      const del = removeDirWithRetry(dir, 3);
      if (del.verified) {
        this.activeMemoryLocks.delete(sid);
        result.removedSessions++;
      } else {
        result.failedSessions++;
        result.errors.push(`${sid}: ${del.error || 'Cleanup verification failed'}`);
      }
    }
    return result;
  }
}

export const tempSessionStore = new TempSessionStore();
