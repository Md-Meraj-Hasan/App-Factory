import { getApiJson, getApiUrl, isNativeApk, postAiJson } from './aiClient';
import {
  clearNativeTempSession,
  createNativeTempSession,
  markNativeTempSessionForCleanup,
  saveNativeTempAttachment,
  sweepNativeExpiredTempSessions,
} from './mobileDeviceBridge';

export const TEMP_CLEAR_CONFIRMATION = 'Temporary screenshots and attachments have been cleared.';
export const DEFAULT_TEMP_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours fallback retention
export const MAX_TEMP_ATTACHMENT_BYTES = 4 * 1024 * 1024; // 4 MB per attachment

const ACTIVE_MARKERS_STORAGE_KEY = 'nice_app_factory_temp_session_markers_v1';

const ALLOWED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
  '.log',
  '.md',
  '.json',
  '.xml',
  '.pdf',
]);

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/markdown',
  'application/json',
  'application/xml',
  'text/xml',
  'application/pdf',
  'text/x-log',
]);

export interface TempAttachmentItem {
  id: string;
  sessionId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  previewUrl?: string; // Revocable blob: object URL only (never persisted)
  textExcerpt?: string; // In-memory text excerpt for active bug chat only (never persisted)
  width?: number;
  height?: number;
  storedNative: boolean;
  storedServer: boolean;
  serverFileId?: string;
}

export interface TempSessionClearReport {
  sessionId: string;
  cleared: boolean;
  verified: boolean;
  remainingCount: number;
  message: string;
  errors: string[];
}

interface SessionMarker {
  sessionId: string;
  createdAt: number;
  ttlMs: number;
  state: 'active' | 'marked_for_cleanup';
}

// Tracks active sessions in-memory for the current tab so crash-recovery sweeps never touch active chats.
const activeInMemorySessions = new Set<string>();
const sessionObjectUrls = new Map<string, Set<string>>();

export function createTempSessionId(prefix = 'bug'): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'bug';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${safePrefix}_${rand}`;
}

function readMarkers(): SessionMarker[] {
  try {
    const raw = sessionStorage.getItem(ACTIVE_MARKERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeMarkers(markers: SessionMarker[]): void {
  try {
    if (markers.length === 0) {
      sessionStorage.removeItem(ACTIVE_MARKERS_STORAGE_KEY);
    } else {
      // Stores ONLY session ID + timestamps (never attachment bytes or screenshots!).
      sessionStorage.setItem(ACTIVE_MARKERS_STORAGE_KEY, JSON.stringify(markers));
    }
  } catch {
    // Ignore storage errors
  }
}

function upsertMarker(sessionId: string, state: 'active' | 'marked_for_cleanup', ttlMs = DEFAULT_TEMP_TTL_MS): void {
  const existing = readMarkers().filter((m) => m.sessionId !== sessionId);
  existing.push({ sessionId, createdAt: Date.now(), ttlMs, state });
  writeMarkers(existing);
}

function removeMarker(sessionId: string): void {
  writeMarkers(readMarkers().filter((m) => m.sessionId !== sessionId));
}

function trackObjectUrl(sessionId: string, url: string): void {
  let set = sessionObjectUrls.get(sessionId);
  if (!set) {
    set = new Set<string>();
    sessionObjectUrls.set(sessionId, set);
  }
  set.add(url);
}

export function revokeSessionObjectUrls(sessionId: string): void {
  const set = sessionObjectUrls.get(sessionId);
  if (!set) return;
  for (const url of set) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore already-revoked URL
    }
  }
  set.clear();
  sessionObjectUrls.delete(sessionId);
}

export function isSupportedTempAttachment(file: File): { ok: boolean; mimeType: string; error?: string } {
  const extMatch = /\.[^.]+$/.exec(file.name.toLowerCase());
  const ext = extMatch ? extMatch[0] : '';
  const mime = (file.type || '').toLowerCase();

  const resolvedMime = ALLOWED_MIME_TYPES.has(mime)
    ? mime
    : ext === '.log' || ext === '.txt'
      ? 'text/plain'
      : ext === '.md'
        ? 'text/markdown'
        : ext === '.json'
          ? 'application/json'
          : ext === '.xml'
            ? 'application/xml'
            : ext === '.pdf'
              ? 'application/pdf'
              : ext === '.png'
                ? 'image/png'
                : ext === '.jpg' || ext === '.jpeg'
                  ? 'image/jpeg'
                  : ext === '.webp'
                    ? 'image/webp'
                    : '';

  if (!resolvedMime || (!ALLOWED_MIME_TYPES.has(resolvedMime) && !ALLOWED_EXTENSIONS.has(ext))) {
    return {
      ok: false,
      mimeType: 'application/octet-stream',
      error: 'Only PNG, JPEG, WebP screenshots, PDF/XML/JSON/MD docs, and TXT/LOG files are allowed.',
    };
  }
  if (file.size <= 0 || file.size > MAX_TEMP_ATTACHMENT_BYTES) {
    return {
      ok: false,
      mimeType: resolvedMime,
      error: 'Temporary attachment must be under 4 MB.',
    };
  }
  return { ok: true, mimeType: resolvedMime };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.readAsDataURL(file);
  });
}

function measureImage(url: string): Promise<{ width: number; height: number } | undefined> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(undefined);
    img.src = url;
  });
}

export async function startTempSession(sessionId: string, ttlMs = DEFAULT_TEMP_TTL_MS): Promise<void> {
  activeInMemorySessions.add(sessionId);
  upsertMarker(sessionId, 'active', ttlMs);

  if (isNativeApk()) {
    try {
      await createNativeTempSession(sessionId, ttlMs);
    } catch {
      // Continue with server/in-memory session handling
    }
  }
  try {
    await postAiJson('/api/temp-session/start', { sessionId, ttlMs });
  } catch {
    // Offline mode: native/in-memory session still active
  }
}

export async function attachFileToTempSession(
  sessionId: string,
  file: File
): Promise<{ ok: true; item: TempAttachmentItem } | { ok: false; error: string }> {
  const check = isSupportedTempAttachment(file);
  if (!check.ok) {
    return { ok: false, error: check.error || 'Unsupported attachment.' };
  }

  if (!activeInMemorySessions.has(sessionId)) {
    await startTempSession(sessionId);
  }

  const isImage = check.mimeType.startsWith('image/');
  let previewUrl: string | undefined;
  let dims: { width: number; height: number } | undefined;
  if (isImage && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    previewUrl = URL.createObjectURL(file);
    trackObjectUrl(sessionId, previewUrl);
    dims = await measureImage(previewUrl);
  }

  let textExcerpt: string | undefined;
  if (!isImage && check.mimeType !== 'application/pdf') {
    try {
      const fullText = await file.text();
      textExcerpt = fullText.slice(0, 12000);
    } catch {
      textExcerpt = undefined;
    }
  }

  let base64 = '';
  try {
    base64 = await fileToBase64(file);
  } catch (err) {
    if (previewUrl) {
      try {
        URL.revokeObjectURL(previewUrl);
      } catch {
        // Ignore
      }
    }
    return { ok: false, error: err instanceof Error ? err.message : 'Failed reading attachment.' };
  }

  let storedNative = false;
  if (isNativeApk()) {
    try {
      const nRes = await saveNativeTempAttachment({
        sessionId,
        fileName: file.name,
        mimeType: check.mimeType,
        base64,
        isThumbnail: false,
      });
      storedNative = Boolean(nRes?.ok);
    } catch {
      storedNative = false;
    }
  }

  let storedServer = false;
  let serverFileId: string | undefined;
  try {
    const sRes = await postAiJson<{ ok: boolean; file: { id: string } }>('/api/temp-session/upload', {
      sessionId,
      fileName: file.name,
      mimeType: check.mimeType,
      base64,
      kind: 'file',
    });
    if (sRes.ok && sRes.data?.file?.id) {
      storedServer = true;
      serverFileId = sRes.data.file.id;
    }
  } catch {
    storedServer = false;
  }

  const item: TempAttachmentItem = {
    id: serverFileId || `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    sessionId,
    name: file.name,
    mimeType: check.mimeType,
    sizeBytes: file.size,
    isImage,
    previewUrl,
    textExcerpt,
    width: dims?.width,
    height: dims?.height,
    storedNative,
    storedServer,
    serverFileId,
  };
  return { ok: true, item };
}

export function markTempSessionForCleanupBeacon(sessionId: string): void {
  if (!sessionId) return;
  upsertMarker(sessionId, 'marked_for_cleanup');
  activeInMemorySessions.delete(sessionId);

  if (isNativeApk()) {
    void markNativeTempSessionForCleanup(sessionId).catch(() => {});
  }
  try {
    const url = getApiUrl('/api/temp-session/mark-cleanup');
    const body = JSON.stringify({ sessionId });
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      navigator.sendBeacon(url, blob);
    }
  } catch {
    // Fallback handled by launch sweep + TTL
  }
}

export async function clearTempSessionAndVerify(
  sessionId: string,
  options?: { hadServerFiles?: boolean; hadNativeFiles?: boolean }
): Promise<TempSessionClearReport> {
  const errors: string[] = [];
  let remainingCount = 0;

  // 1. Always revoke browser object URLs / thumbnails / previews immediately
  revokeSessionObjectUrls(sessionId);
  activeInMemorySessions.delete(sessionId);

  // 2. Delete & verify native Android cacheDir session files (if on APK)
  if (isNativeApk() || options?.hadNativeFiles) {
    try {
      const nRes = await clearNativeTempSession(sessionId);
      if (!nRes.verified || !nRes.cleared) {
        remainingCount += nRes.remainingCount || 1;
        errors.push(nRes.error || nRes.message || 'Native temporary cache could not be verified empty.');
      }
    } catch (err) {
      if (isNativeApk()) {
        remainingCount += 1;
        errors.push(err instanceof Error ? err.message : 'Failed clearing native temporary attachments.');
      }
    }
  }

  // 3. Delete & verify server temp session files (if backend reachable / files uploaded)
  let serverCleared = true;
  if (options?.hadServerFiles !== false) {
    try {
      const sRes = await postAiJson<{
        cleared: boolean;
        verified: boolean;
        remainingCount: number;
        message: string;
        error?: string;
      }>('/api/temp-session/end', { sessionId });
      if (sRes.ok) {
        if (!sRes.data.verified || !sRes.data.cleared) {
          serverCleared = false;
          remainingCount += sRes.data.remainingCount || 1;
          errors.push(sRes.data.error || sRes.data.message || 'Server temporary session files remain.');
        } else {
          // Double-check verification status endpoint
          const verifyRes = await getApiJson<{ exists: boolean; fileCount: number }>(
            `/api/temp-session/status?sessionId=${encodeURIComponent(sessionId)}`
          );
          if (verifyRes.ok && verifyRes.data.exists) {
            serverCleared = false;
            remainingCount += Math.max(1, verifyRes.data.fileCount);
            errors.push('Server verification detected leftover temporary files.');
          }
        }
      } else if (!sRes.fallbackToLocal) {
        serverCleared = false;
        remainingCount += 1;
        errors.push(sRes.error);
      }
    } catch {
      // Offline / unreachable backend: mark for cleanup so next online launch sweeps it
      if (options?.hadServerFiles) {
        serverCleared = false;
        errors.push('Server unreachable; session marked for cleanup on next connection.');
      }
    }
  }

  const verified = serverCleared && errors.length === 0 && remainingCount === 0;
  if (verified) {
    removeMarker(sessionId);
  } else {
    upsertMarker(sessionId, 'marked_for_cleanup');
  }

  return {
    sessionId,
    cleared: verified,
    verified,
    remainingCount,
    message: verified
      ? TEMP_CLEAR_CONFIRMATION
      : `Cleanup incomplete (${remainingCount} item(s) unverified). Please retry.`,
    errors,
  };
}

/**
 * Crash-recovery & launch sweep.
 * Removes abandoned/expired temporary sessions WITHOUT touching any active session.
 */
export async function runLaunchTempCleanup(): Promise<void> {
  const markers = readMarkers();
  const activeIds = Array.from(activeInMemorySessions);

  // Clean up any session marked for cleanup from a prior crash/close
  for (const marker of markers) {
    const expired = Date.now() - marker.createdAt >= marker.ttlMs;
    if ((marker.state === 'marked_for_cleanup' || expired) && !activeInMemorySessions.has(marker.sessionId)) {
      await clearTempSessionAndVerify(marker.sessionId, {
        hadServerFiles: true,
        hadNativeFiles: isNativeApk(),
      });
    }
  }

  if (isNativeApk()) {
    try {
      await sweepNativeExpiredTempSessions(DEFAULT_TEMP_TTL_MS);
    } catch {
      // Non-fatal; retried next launch
    }
  }

  try {
    await postAiJson('/api/temp-session/sweep', { activeSessionIds: activeIds });
  } catch {
    // Server handles its own startup & periodic sweep independently
  }
}

export function getActiveTempSessionIds(): string[] {
  return Array.from(activeInMemorySessions);
}

export function readAttachmentFileAsBase64(file: File): Promise<string> {
  return fileToBase64(file);
}
