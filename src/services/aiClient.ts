import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import FileSaver from 'file-saver';

const saveAs: typeof FileSaver.saveAs = FileSaver.saveAs ?? FileSaver;

export type ApiCallResult<T> =
  | { ok: true; data: T }
  | { ok: false; fallbackToLocal: true; reason: string }
  | { ok: false; fallbackToLocal: false; error: string };

export const SERVER_URL_STORAGE_KEY = 'nice_app_factory_server_url_v1';

export function isValidBackendUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getSavedServerUrl(): string {
  try {
    const stored = localStorage.getItem(SERVER_URL_STORAGE_KEY) || '';
    const normalized = stored.trim().replace(/\/+$/, '');
    return isValidBackendUrl(normalized) ? normalized : '';
  } catch {
    return '';
  }
}

export function setSavedServerUrl(raw: string): void {
  const trimmed = raw.trim().replace(/\/+$/, '');
  try {
    if (!trimmed) {
      localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    } else if (isValidBackendUrl(trimmed)) {
      localStorage.setItem(SERVER_URL_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors
  }
}

export const DEFAULT_BACKEND_URL = 'https://app-factory-c7il.onrender.com';

export function getApiBaseUrl(): string {
  const saved = getSavedServerUrl();
  if (saved) return saved;
  const configured =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
      ? String(import.meta.env.VITE_API_BASE_URL).trim()
      : '';
  return (configured || DEFAULT_BACKEND_URL).replace(/\/+$/, '');
}

export function isNativeApk(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getApiUrl(endpoint: string): string {
  const baseUrl = getApiBaseUrl();
  return baseUrl ? `${baseUrl}${endpoint}` : endpoint;
}

export function isTransientFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    err.name === 'TypeError' &&
    (msg.includes('failed to fetch') ||
      msg.includes('network') ||
      msg.includes('load failed') ||
      msg.includes('fetch'))
  );
}

export function waitForForeground(maxWaitMs = 15000): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      document.removeEventListener('visibilitychange', onChange);
      window.removeEventListener('online', onOnline);
      clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (document.visibilityState === 'visible') finish();
    };
    const onOnline = () => finish();
    const timer = setTimeout(finish, maxWaitMs);
    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('online', onOnline);
  });
}

export async function getApiJson<T>(endpoint: string, timeoutMs = 30000): Promise<ApiCallResult<T>> {
  const baseUrl = getApiBaseUrl();
  if (isNativeApk() && !baseUrl) {
    return {
      ok: false,
      fallbackToLocal: true,
      reason: 'Running offline inside the Android APK.',
    };
  }
  const runOnce = async (): Promise<ApiCallResult<T> | { retry: true }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(getApiUrl(endpoint), { credentials: 'include', signal: controller.signal });
      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text();
      const trimmed = rawText.trim();
      if (
        contentType.includes('text/html') ||
        trimmed.startsWith('<!doctype') ||
        trimmed.startsWith('<!DOCTYPE') ||
        trimmed.startsWith('<html')
      ) {
        return { ok: false, fallbackToLocal: true, reason: 'Backend returned HTML instead of JSON.' };
      }
      const parsed = trimmed ? JSON.parse(trimmed) : null;
      if (!res.ok) {
        return { ok: false, fallbackToLocal: false, error: parsed?.error || `Request failed (${res.status}).` };
      }
      return { ok: true, data: parsed as T };
    } catch (err) {
      if (isTransientFetchError(err)) {
        return { retry: true };
      }
      const isTimeout = (err as Error)?.name === 'AbortError';
      return {
        ok: false,
        fallbackToLocal: true,
        reason: isTimeout
          ? 'Backend request timed out.'
          : err instanceof Error
            ? err.message
            : 'Network error.',
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const first = await runOnce();
  if (!('retry' in first)) return first;
  await waitForForeground(10000);
  await new Promise((r) => setTimeout(r, 800));
  const second = await runOnce();
  if (!('retry' in second)) return second;
  return {
    ok: false,
    fallbackToLocal: true,
    reason: 'Connection paused while app was in background. Please try again when online.',
  };
}

export async function postAiJson<T>(endpoint: string, body: unknown, timeoutMs = 60000): Promise<ApiCallResult<T>> {
  const baseUrl = getApiBaseUrl();

  // Inside an installed Capacitor APK with no remote backend URL configured,
  // skip the guaranteed-missing local /api/* call and run the on-device generator.
  if (isNativeApk() && !baseUrl) {
    return {
      ok: false,
      fallbackToLocal: true,
      reason: 'Running offline inside the Android APK.',
    };
  }

  const url = baseUrl ? `${baseUrl}${endpoint}` : endpoint;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    const contentType = res.headers.get('content-type') || '';
    const rawText = await res.text();
    const trimmed = rawText.trim();
    const looksLikeHtml =
      contentType.includes('text/html') ||
      trimmed.startsWith('<!doctype') ||
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<html');

    if (looksLikeHtml) {
      return {
        ok: false,
        fallbackToLocal: true,
        reason: 'Backend API returned an HTML page instead of JSON.',
      };
    }

    let parsed: any = null;
    try {
      parsed = trimmed ? JSON.parse(trimmed) : null;
    } catch {
      return {
        ok: false,
        fallbackToLocal: true,
        reason: 'Backend API returned an invalid JSON response.',
      };
    }

    if (!res.ok) {
      const errorMsg = String(parsed?.error || `Request failed (${res.status}).`);
      if (
        res.status === 503 &&
        endpoint.startsWith('/api/ai/') &&
        errorMsg.includes('GEMINI_API_KEY')
      ) {
        return {
          ok: false,
          fallbackToLocal: true,
          reason: 'GEMINI_API_KEY is not configured on the server; using built-in generator.',
        };
      }
      return {
        ok: false,
        fallbackToLocal: false,
        error: errorMsg,
      };
    }

    return { ok: true, data: parsed as T };
  } catch (err) {
    const isTimeout = (err as Error)?.name === 'AbortError';
    return {
      ok: false,
      fallbackToLocal: true,
      reason: isTimeout
        ? 'Backend AI request timed out.'
        : err instanceof Error
          ? err.message
          : 'Network error reaching backend API.',
    };
  } finally {
    clearTimeout(timer);
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Failed to encode file for saving.'));
    reader.readAsDataURL(blob);
  });
}

export async function saveOrShareBlob(blob: Blob, fileName: string): Promise<'shared' | 'downloaded'> {
  if (isNativeApk()) {
    try {
      const base64Data = await blobToBase64(blob);
      const written = await Filesystem.writeFile({
        path: fileName,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true,
      });

      await Share.share({
        title: fileName,
        text: `Generated Android project ZIP: ${fileName}`,
        url: written.uri,
        dialogTitle: 'Save or share Android project ZIP',
      });
      return 'shared';
    } catch {
      // Fall back to standard browser download if share/filesystem plugin is unavailable
      saveAs(blob, fileName);
      return 'downloaded';
    }
  }

  saveAs(blob, fileName);
  return 'downloaded';
}
