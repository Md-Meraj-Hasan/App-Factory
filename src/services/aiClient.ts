import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { saveAs } from 'file-saver';

export type ApiCallResult<T> =
  | { ok: true; data: T }
  | { ok: false; fallbackToLocal: true; reason: string }
  | { ok: false; fallbackToLocal: false; error: string };

function getApiBaseUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
      ? String(import.meta.env.VITE_API_BASE_URL).trim()
      : '';
  return configured.replace(/\/+$/, '');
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

export async function getApiJson<T>(endpoint: string): Promise<ApiCallResult<T>> {
  const baseUrl = getApiBaseUrl();
  if (isNativeApk() && !baseUrl) {
    return {
      ok: false,
      fallbackToLocal: true,
      reason: 'Running offline inside the Android APK.',
    };
  }
  try {
    const res = await fetch(getApiUrl(endpoint));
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
    return {
      ok: false,
      fallbackToLocal: true,
      reason: err instanceof Error ? err.message : 'Network error.',
    };
  }
}

export async function postAiJson<T>(endpoint: string, body: unknown): Promise<ApiCallResult<T>> {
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

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      // If server explicitly reports missing GEMINI_API_KEY (503), surface it on web
      // rather than silently masking server misconfiguration.
      return {
        ok: false,
        fallbackToLocal: false,
        error: parsed?.error || `Request failed (${res.status}).`,
      };
    }

    return { ok: true, data: parsed as T };
  } catch (err) {
    return {
      ok: false,
      fallbackToLocal: true,
      reason: err instanceof Error ? err.message : 'Network error reaching backend API.',
    };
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
