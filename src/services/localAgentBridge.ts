import { GeneratedFile } from '../types/factory';

export interface LocalEnvComponent {
  id: string;
  name: string;
  state: 'READY' | 'PARTIALLY READY' | 'NOT READY';
  detail: string;
}

export interface LocalEnvReadiness {
  agentVersion: string;
  platform: string;
  runtime?: string;
  isTermux?: boolean;
  aapt2OverridePath?: string | null;
  totalRamMb?: number;
  freeRamMb?: number;
  arch: string;
  nodeVersion: string;
  workspaceDir: string;
  modelsDir: string;
  sdkDir: string | null;
  overallOfflineBuild: 'READY' | 'PARTIALLY READY' | 'NOT READY';
  components: LocalEnvComponent[];
}

export interface LocalAiProviderStatus {
  id: 'ollama' | 'llamacpp';
  name: string;
  baseUrl: string;
  online: boolean;
  models: string[];
  error?: string;
}

export interface AdbDeviceEntry {
  serial: string;
  state: string;
  model: string;
  raw: string;
}

export interface AdbDeviceInfo {
  serial: string;
  model: string;
  androidVersion: string;
  sdkInt: string;
  abi: string;
}

export interface LocalBuildResponse {
  ok: boolean;
  artifactType: string;
  offline: boolean;
  artifactPath: string | null;
  sha256: string | null;
  exitCode: number;
  logs: string;
}

export interface LocalLogcatResponse {
  ok: boolean;
  logs: string;
  crashes: Array<{ lineNumber: number; text: string }>;
}

export function isValidLocalAgentUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

export function toProjectSlug(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || 'android-app';
}

export type LocalAgentResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

async function callLocalAgent<T>(
  baseUrl: string,
  token: string,
  endpoint: string,
  init: RequestInit = {}
): Promise<LocalAgentResult<T>> {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  if (!isValidLocalAgentUrl(cleanBase)) {
    return { ok: false, error: 'Local Developer Agent URL must be a loopback address (http://127.0.0.1 or http://localhost).' };
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  try {
    const res = await fetch(`${cleanBase}${endpoint}`, {
      ...init,
      headers,
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      return { ok: false, error: 'Local agent returned non-JSON response.' };
    }
    if (!res.ok) {
      return { ok: false, error: parsed?.error || `Local agent HTTP ${res.status}` };
    }
    return { ok: true, data: parsed as T };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Cannot reach Local Developer Agent (${err.message}). Start local-agent/server.mjs on your PC first.`
          : 'Cannot reach Local Developer Agent.',
    };
  }
}

export const localAgentApi = {
  health: (baseUrl: string) =>
    callLocalAgent<{ ok: boolean; version: string; platform: string }>(baseUrl, '', '/health'),
  readiness: (baseUrl: string, token: string) =>
    callLocalAgent<LocalEnvReadiness>(baseUrl, token, '/env/readiness'),
  syncProject: (baseUrl: string, token: string, slug: string, files: GeneratedFile[]) =>
    callLocalAgent<{ ok: boolean; projectDir: string; written: number; backup: { backupId: string } | null }>(
      baseUrl,
      token,
      '/projects/sync',
      { method: 'POST', body: JSON.stringify({ slug, files: files.map((f) => ({ path: f.path, content: f.content })) }) }
    ),
  listBackups: (baseUrl: string, token: string, slug: string) =>
    callLocalAgent<{ slug: string; backups: string[] }>(baseUrl, token, `/projects/${slug}/backups`),
  restoreBackup: (baseUrl: string, token: string, slug: string, backupId: string) =>
    callLocalAgent<{ ok: boolean; restoredFrom: string }>(baseUrl, token, `/projects/${slug}/restore`, {
      method: 'POST',
      body: JSON.stringify({ backupId }),
    }),
  compileBuild: (
    baseUrl: string,
    token: string,
    params: { slug: string; artifactType: 'apk_debug' | 'apk_release' | 'aab'; offline: boolean; runTests: boolean }
  ) =>
    callLocalAgent<LocalBuildResponse>(baseUrl, token, '/build/compile', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  aiProviders: (baseUrl: string, token: string) =>
    callLocalAgent<{ providers: LocalAiProviderStatus[] }>(baseUrl, token, '/ai/providers'),
  aiInfer: (
    baseUrl: string,
    token: string,
    params: { provider: 'auto' | 'ollama' | 'llamacpp'; model?: string; prompt: string }
  ) =>
    callLocalAgent<{ ok: boolean; provider: string; model: string; output: string }>(baseUrl, token, '/ai/infer', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  adbDevices: (baseUrl: string, token: string) =>
    callLocalAgent<{ ok: boolean; devices: AdbDeviceEntry[] }>(baseUrl, token, '/adb/devices'),
  adbDeviceInfo: (baseUrl: string, token: string, serial: string) =>
    callLocalAgent<AdbDeviceInfo>(baseUrl, token, `/adb/device-info?serial=${encodeURIComponent(serial)}`),
  adbInstall: (baseUrl: string, token: string, serial: string, slug: string, apkPath?: string) =>
    callLocalAgent<{ ok: boolean; output: string }>(baseUrl, token, '/adb/install', {
      method: 'POST',
      body: JSON.stringify({ serial, slug, apkPath }),
    }),
  adbLaunch: (baseUrl: string, token: string, serial: string, packageName: string) =>
    callLocalAgent<{ ok: boolean; output: string }>(baseUrl, token, '/adb/launch', {
      method: 'POST',
      body: JSON.stringify({ serial, packageName }),
    }),
  adbLogcat: (baseUrl: string, token: string, serial: string, lines = 200) =>
    callLocalAgent<LocalLogcatResponse>(baseUrl, token, '/adb/logcat', {
      method: 'POST',
      body: JSON.stringify({ serial, lines }),
    }),
  adbScreenshot: (baseUrl: string, token: string, serial: string) =>
    callLocalAgent<{ ok: boolean; mimeType: string; imageBase64: string }>(baseUrl, token, '/adb/screenshot', {
      method: 'POST',
      body: JSON.stringify({ serial }),
    }),
  adbUninstall: (baseUrl: string, token: string, serial: string, packageName: string) =>
    callLocalAgent<{ ok: boolean; output: string }>(baseUrl, token, '/adb/uninstall', {
      method: 'POST',
      body: JSON.stringify({ serial, packageName, confirmUninstall: true }),
    }),
  emulatorAvds: (baseUrl: string, token: string) =>
    callLocalAgent<{ ok: boolean; avds: string[] }>(baseUrl, token, '/emulator/avds'),
  emulatorStart: (baseUrl: string, token: string, avd: string) =>
    callLocalAgent<{ ok: boolean; avd: string }>(baseUrl, token, '/emulator/start', {
      method: 'POST',
      body: JSON.stringify({ avd }),
    }),
};
