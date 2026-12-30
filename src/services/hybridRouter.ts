import { AndroidProject, CodeLanguage, EngineMode, GeneratedFile } from '../types/factory';
import { getApiJson, isNativeApk, postAiJson } from './aiClient';
import { AgentApiPayload, buildLocalAgentResponse } from './localAgentEngine';

export const ENGINE_MODE_STORAGE_KEY = 'nice_app_factory_engine_mode_v1';

export type ReadinessState = 'READY' | 'PARTIALLY READY' | 'NOT READY';

export interface OfflineReadinessItem {
  id: string;
  component: string;
  state: ReadinessState;
  detail: string;
}

export interface OfflineReadinessReport {
  overall: ReadinessState;
  items: OfflineReadinessItem[];
}

export interface HybridAgentRunResult {
  payload: AgentApiPayload;
  runSource: 'cloud' | 'local';
  switchedOfflineReason?: string;
}

export function getSavedEngineMode(): EngineMode {
  try {
    const val = localStorage.getItem(ENGINE_MODE_STORAGE_KEY);
    if (val === 'offline' || val === 'online_pro' || val === 'auto') return val;
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function setSavedEngineMode(mode: EngineMode): void {
  try {
    localStorage.setItem(ENGINE_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export async function probeOnlineEngine(): Promise<{
  browserOnline: boolean;
  backendReachable: boolean;
  detail: string;
}> {
  const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  if (!browserOnline) {
    return {
      browserOnline: false,
      backendReachable: false,
      detail: 'Device reports offline. Hybrid router will use the Offline Developer Engine.',
    };
  }
  const status = await getApiJson<{ connected: boolean; oauthConfigured?: boolean }>('/api/auth/status');
  if (status.ok) {
    return {
      browserOnline: true,
      backendReachable: true,
      detail: 'Backend server reachable. Online Pro requests will route via /api/ai/* when GEMINI_API_KEY is configured.',
    };
  }
  return {
    browserOnline: true,
    backendReachable: false,
    detail: status.fallbackToLocal
      ? `Backend unreachable (${status.reason}). Auto mode falls back to Offline Developer Engine.`
      : status.error,
  };
}

export async function runHybridAgentCommand(params: {
  command: string;
  mode: 'create' | 'modify';
  language: CodeLanguage;
  activeProject: AndroidProject | null;
  engineMode: EngineMode;
}): Promise<HybridAgentRunResult> {
  const { command, mode, language, activeProject, engineMode } = params;

  // Explicit Offline Developer Engine: zero network requests
  if (engineMode === 'offline') {
    const localPayload = buildLocalAgentResponse(command, mode, language, activeProject);
    return { payload: localPayload, runSource: 'local' };
  }

  // Auto mode checks browser connectivity first for instant switchover
  if (engineMode === 'auto' && typeof navigator !== 'undefined' && !navigator.onLine) {
    const localPayload = buildLocalAgentResponse(command, mode, language, activeProject);
    return {
      payload: localPayload,
      runSource: 'local',
      switchedOfflineReason: 'Internet unavailable — switched automatically to Offline Developer Engine.',
    };
  }

  // Use a server-side background job so Android/WebView request lifetimes do not cancel long AI work.
  const requestId = `agent_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const result = await postAiJson<{ status?: string; requestId?: string; result?: AgentApiPayload }>(
    '/api/ai/agent',
    {
      requestId,
      command,
      mode,
      language,
      activeProject: mode === 'modify' ? activeProject : null,
    },
    30000
  );

  if (!result.ok) {
    if (engineMode === 'online_pro' && !result.fallbackToLocal) throw new Error(result.error);
    if (result.fallbackToLocal) {
      const localPayload = buildLocalAgentResponse(command, mode, language, activeProject);
      return { payload: localPayload, runSource: 'local', switchedOfflineReason: result.reason };
    }
    throw new Error(result.error);
  }

  // Backward compatibility: older backend revisions may still return the final payload directly.
  if (result.data && 'spec' in (result.data as object)) {
    const payload = result.data as unknown as AgentApiPayload;
    return { payload, runSource: payload.source === 'local' ? 'local' : 'cloud' };
  }

  const jobId = result.data.requestId || requestId;
  const deadline = Date.now() + 570000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const status = await getApiJson<{ status: 'running' | 'done' | 'error' | 'not_found'; result?: AgentApiPayload }>(
      `/api/ai/agent/job/${encodeURIComponent(jobId)}`,
      20000
    );
    if (!status.ok) {
      if (status.fallbackToLocal) throw new Error(status.reason);
      throw new Error(status.error);
    }
    if (status.data.status === 'done' && status.data.result) {
      const payload = status.data.result;
      return { payload, runSource: payload.source === 'local' ? 'local' : 'cloud' };
    }
    if (status.data.status === 'error') throw new Error('APK Agent background job failed.');
    if (status.data.status === 'not_found') throw new Error('APK Agent job expired or server restarted. Please retry.');
  }

  throw new Error('APK Agent is still processing after 9.5 minutes. Please retry; the server may still finish this job.');
}

/**
 * Honest Offline Readiness evaluator.
 * NEVER reports READY for offline APK compilation inside a browser or standalone APK without JDK/SDK/Gradle.
 */
export function computeOfflineReadiness(
  project: AndroidProject | null,
  files: GeneratedFile[]
): OfflineReadinessReport {
  const hasLocalEngine = true;
  const hasProjectSource = Boolean(project && files.length > 0);
  const hasGradleBuild = files.some((f) => f.path === 'app/build.gradle.kts');
  const hasUnitTest = files.some((f) => f.path.includes('/src/test/'));
  const hasCiWorkflow = files.some((f) => f.path.includes('.github/workflows/'));
  const hasLocalHelpers = project
    ? files.some((f) => f.path.endsWith('PermissionHelper.kt') || f.path.endsWith('MainActivity.java'))
    : false;

  const items: OfflineReadinessItem[] = [
    {
      id: 'local-ai-engine',
      component: 'Offline Developer Engine (Blueprints & Codegen)',
      state: hasLocalEngine ? 'READY' : 'NOT READY',
      detail: 'Deterministic Kotlin/Java/XML/Room/SAF/MP3 generator and rule-based Crash/Repair engine run 100% locally with zero internet.',
    },
    {
      id: 'project-workspace',
      component: 'Offline Project Workspace & Memory',
      state: hasProjectSource ? 'READY' : 'PARTIALLY READY',
      detail: hasProjectSource
        ? `${files.length} project file(s), revisions, rollback snapshots, and AI memory are saved locally in browser/device storage.`
        : 'Create or open a project to populate local workspace files.',
    },
    {
      id: 'source-bundle',
      component: 'Android Project Bundle (Gradle KTS + Tests + Helpers)',
      state: hasGradleBuild && hasLocalHelpers && hasUnitTest ? 'READY' : hasGradleBuild ? 'PARTIALLY READY' : 'NOT READY',
      detail:
        hasGradleBuild && hasLocalHelpers && hasUnitTest
          ? 'Ready to export ZIP or push to GitHub Actions for compilation & JUnit testing.'
          : 'Generate a Kotlin Android project to include full native helpers and JUnit suite.',
    },
    {
      id: 'local-toolchain',
      component: 'In-App Android Build Engine (No Termux / No PC Required)',
      state: 'NOT READY',
      detail: isNativeApk()
        ? 'Use the In-App Setup Wizard to initialize build-engine storage, import SDK/compiler JARs, and check bundled native libaapt2.so (jniLibs). Offline compilation is NOT READY until physically tested on a phone.'
        : 'Web browser cannot run Android native compilation. Install the Android APK for the In-App Setup Wizard, or use GitHub Actions cloud builds directly.',
    },
    {
      id: 'remote-ci-build',
      component: 'GitHub API & GitHub Actions Cloud APK/AAB Build',
      state: hasCiWorkflow ? 'PARTIALLY READY' : 'NOT READY',
      detail: hasCiWorkflow
        ? 'Primary zero-setup build path (no Termux or PC needed). Push via GitHub OAuth to build Debug APK, Release APK, or AAB + SHA-256.'
        : 'Missing workflow YAML in project.',
    },
    {
      id: 'offline-apk-test',
      component: 'Physical Android Phone Offline Compile Verification',
      state: 'NOT READY',
      detail: 'Offline on-device compilation has NOT been physically tested on an Android phone yet. Status remains strictly NOT READY.',
    },
  ];

  // Strict honesty: overall can never claim READY when local compiler & offline build test aren't verified.
  const anyReady = items.some((i) => i.state === 'READY');
  const anyNotReady = items.some((i) => i.state === 'NOT READY');
  const overall: ReadinessState = anyNotReady
    ? anyReady
      ? 'PARTIALLY READY'
      : 'NOT READY'
    : 'READY';

  return { overall, items };
}

export async function computeProjectSha256(files: GeneratedFile[]): Promise<string> {
  const canonical = [...files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((f) => `${f.path}:${f.content.length}:${f.content}`)
    .join('\n---FILE---\n');

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(canonical);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Fallback FNV-1a hex if SubtleCrypto unavailable (non-cryptographic fallback clearly labeled by caller)
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
