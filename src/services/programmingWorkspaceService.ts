import JSZip from 'jszip';
import { getApiUrl, isNativeApk, postAiJson, saveOrShareBlob } from './aiClient';
import {
  isSafeRelativePath,
  normalizeRelativePath,
  shouldIgnoreWorkspacePath,
} from './workspaceDiff';

import { applyLineEnding, detectEncodingAndEol } from './codeHighlight';

export type WorkspaceMode = 'offline' | 'online';
export type WorkspaceTask = 'generate' | 'fix' | 'explain' | 'modify_selection' | 'scaffold';

export interface WorkspaceFile {
  path: string;
  content: string;
  originalContent: string;
  source: 'saf' | 'fs-handle' | 'memory';
  modified?: boolean;
  isNew?: boolean;
  hasBom?: boolean;
  eol?: 'LF' | 'CRLF';
  sizeBytes?: number;
  truncated?: boolean;
  /** Android SAF content:// document URI when opened via ACTION_OPEN_DOCUMENT or saved via ACTION_CREATE_DOCUMENT */
  contentUri?: string;
  mimeType?: string;
  /** File System Access API handle when opened via showDirectoryPicker() */
  fsHandle?: FileSystemFileHandle;
}

export interface WorkspaceIssue {
  filePath: string;
  line?: number;
  severity: 'error' | 'warning' | 'info';
  title: string;
  cause: string;
  suggestion: string;
}

export interface WorkspaceProposedChange {
  id: string;
  path: string;
  action: 'create' | 'modify';
  reason: string;
  content: string;
  status: 'pending' | 'applied' | 'rejected';
}

export interface WorkspaceAiResponse {
  source: 'online-gemini' | 'local-server' | 'native-local-llm';
  modelLabel?: string;
  summary: string;
  chosenStack: string[];
  issues: WorkspaceIssue[];
  changes: WorkspaceProposedChange[];
  notes: string[];
}

export interface LocalModelCatalogItem {
  id: 'qwen2.5-coder-0.5b' | 'qwen2.5-coder-1.5b' | 'qwen2.5-coder-3b';
  displayName: string;
  fileName: string;
  approxMb: number;
  minRamMb: number;
  specialization: string;
  installed: boolean;
  sizeBytes: number;
}

export interface LocalAiRuntimeStatus {
  source: 'native-android' | 'browser-sandbox';
  nativeRuntimePresent: boolean;
  runtimeDetail: string;
  totalRamMb: number;
  availableRamMb: number;
  freeStorageMb: number;
  modelsDir: string;
  models: LocalModelCatalogItem[];
}

export type LocalEndpointScope = 'device-loopback' | 'emulator-host' | 'lan-server' | 'invalid';

export type LocalServerFailureKind =
  | 'invalid-url'
  | 'public-host-blocked'
  | 'mixed-content-risk'
  | 'timeout'
  | 'unreachable-or-cors'
  | 'http-error'
  | 'incompatible-api'
  | 'no-models-installed'
  | 'invalid-response';

export interface LocalServerCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface LocalServerHealth {
  reachable: boolean;
  provider: 'ollama' | 'llamacpp' | 'unknown';
  endpoint: string;
  endpointScope: LocalEndpointScope;
  models: string[];
  latencyMs?: number;
  httpStatus?: number;
  failureKind?: LocalServerFailureKind;
  checks: LocalServerCheck[];
  remediation: string[];
  error?: string;
}

export const DEFAULT_LOCAL_MODEL_CATALOG: LocalModelCatalogItem[] = [
  {
    id: 'qwen2.5-coder-0.5b',
    displayName: 'Qwen2.5-Coder 0.5B Instruct (Q4_K_M)',
    fileName: 'qwen2.5-coder-0.5b-instruct-q4_k_m.gguf',
    approxMb: 490,
    minRamMb: 4096,
    specialization: 'Lightweight Python, NumPy, Pandas, Matplotlib helper for 4 GB+ RAM phones.',
    installed: false,
    sizeBytes: 0,
  },
  {
    id: 'qwen2.5-coder-1.5b',
    displayName: 'Qwen2.5-Coder 1.5B Instruct (Q4_K_M)',
    fileName: 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf',
    approxMb: 1120,
    minRamMb: 6144,
    specialization: 'Recommended offline Data Science, Scikit-learn, and debugging assistant (6 GB+ RAM).',
    installed: false,
    sizeBytes: 0,
  },
  {
    id: 'qwen2.5-coder-3b',
    displayName: 'Qwen2.5-Coder 3B Instruct (Q4_K_M)',
    fileName: 'qwen2.5-coder-3b-instruct-q4_k_m.gguf',
    approxMb: 2100,
    minRamMb: 8192,
    specialization: 'Higher-accuracy ML/DL & multi-file refactoring for 8 GB+ RAM flagship phones.',
    installed: false,
    sizeBytes: 0,
  },
];

export const ONLINE_PROGRAMMING_FIELDS = [
  { id: 'auto', label: 'Auto-Detect Stack' },
  { id: 'data-science-ml', label: 'Data Science & ML/DL' },
  { id: 'python', label: 'Python' },
  { id: 'android-kotlin-java', label: 'Android (Kotlin / Java)' },
  { id: 'js-ts', label: 'JavaScript / TypeScript' },
  { id: 'react-node', label: 'React / Node.js / Backend' },
  { id: 'c-cpp-csharp', label: 'C / C++ / C#' },
  { id: 'sql-api', label: 'Database / SQL / API' },
  { id: 'html-css', label: 'HTML / CSS / Web' },
  { id: 'game-dev', label: 'Game Development' },
  { id: 'ai-automation', label: 'AI & Automation' },
  { id: 'desktop-mobile', label: 'Desktop & Mobile Apps' },
] as const;

export const OFFLINE_DS_PROMPTS = [
  {
    label: 'Clean CSV & EDA (Pandas/Seaborn)',
    prompt:
      'Generate a complete Python data cleaning and exploratory data analysis script using Pandas, NumPy, Matplotlib, and Seaborn. Handle missing values, outliers, duplicates, and save clean plots.',
  },
  {
    label: 'Scikit-learn Pipeline (No Leakage)',
    prompt:
      'Generate a modular Scikit-learn training and evaluation pipeline using ColumnTransformer, Pipeline, train_test_split with random_state=42, cross-validation, and clear metrics without data leakage.',
  },
  {
    label: 'Deep Learning Starter (PyTorch)',
    prompt:
      'Create a clean PyTorch tabular/image classification training script with Dataset/DataLoader, training/validation loops, early stopping, and checkpoint saving.',
  },
  {
    label: 'Fix Bugs in Active File',
    prompt:
      'Inspect my loaded Python/ML files carefully. Identify syntax errors, missing imports, shape/data leakage bugs, and logical issues. Explain each cause and propose minimal fixes.',
  },
];

export async function runOnlineWorkspaceAssistant(params: {
  prompt: string;
  task: WorkspaceTask;
  field: string;
  activeFilePath: string;
  selectedCode: string;
  files: Array<{ path: string; content: string }>;
}): Promise<{ ok: true; data: WorkspaceAiResponse } | { ok: false; error: string }> {
  const res = await postAiJson<{
    source: 'online-gemini';
    summary: string;
    chosenStack: string[];
    issues: WorkspaceIssue[];
    changes: Array<{ path: string; action: 'create' | 'modify'; reason: string; content: string }>;
    notes: string[];
  }>('/api/ai/workspace', params);

  if (!res.ok) {
    return {
      ok: false,
      error: res.fallbackToLocal
        ? `Online AI server is unreachable (${res.reason}). Check your internet connection or Settings > Server URL.`
        : res.error,
    };
  }

  return {
    ok: true,
    data: {
      source: 'online-gemini',
      modelLabel: 'Online AI (Gemini)',
      summary: res.data.summary,
      chosenStack: res.data.chosenStack || [],
      issues: res.data.issues || [],
      changes: (res.data.changes || []).map((c, idx) => ({
        id: `chg-${Date.now()}-${idx}`,
        path: normalizeRelativePath(c.path),
        action: c.action === 'create' ? 'create' : 'modify',
        reason: c.reason,
        content: c.content,
        status: 'pending',
      })),
      notes: res.data.notes || [],
    },
  };
}

export interface EndpointClassification {
  ok: boolean;
  endpoint: string;
  scope: LocalEndpointScope;
  error?: string;
  remediation: string[];
}

function isRfc1918Ipv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function classifyLocalEndpoint(raw: string): EndpointClassification {
  const endpoint = raw.trim().replace(/\/+$/, '');
  if (!endpoint) {
    return {
      ok: false,
      endpoint: '',
      scope: 'invalid',
      error: 'Enter a local inference server URL such as http://127.0.0.1:11434.',
      remediation: [
        'For Ollama on the same device: http://127.0.0.1:11434',
        'For Android Emulator connecting to PC: http://10.0.2.2:11434',
        'For a phone connecting to PC on Wi-Fi: http://<PC-LAN-IP>:11434',
      ],
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return {
      ok: false,
      endpoint,
      scope: 'invalid',
      error: `Invalid server URL "${endpoint}". Include http:// or https:// and a valid host.`,
      remediation: [
        'Example Ollama URL: http://127.0.0.1:11434',
        'Example llama.cpp URL: http://127.0.0.1:8080',
      ],
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      endpoint,
      scope: 'invalid',
      error: `Unsupported URL scheme "${parsed.protocol}". Only http:// and https:// are allowed.`,
      remediation: ['Use http://127.0.0.1:11434 (Ollama) or http://127.0.0.1:8080 (llama.cpp).'],
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]') {
    return { ok: true, endpoint, scope: 'device-loopback', remediation: [] };
  }
  if (host === '10.0.2.2' || host === '10.0.3.2') {
    return { ok: true, endpoint, scope: 'emulator-host', remediation: [] };
  }
  if (isRfc1918Ipv4(host) || host.endsWith('.local')) {
    return { ok: true, endpoint, scope: 'lan-server', remediation: [] };
  }

  return {
    ok: false,
    endpoint,
    scope: 'invalid',
    error: `Blocked public host "${parsed.hostname}". Offline Mode only allows loopback (127.0.0.1/localhost), emulator host (10.0.2.2), or private LAN addresses.`,
    remediation: [
      'Use http://127.0.0.1:11434 when Ollama/llama.cpp runs on this same device.',
      'Use a private Wi-Fi IP (e.g., 192.168.1.25:11434) when connecting to your PC.',
      'Switch to Online AI if you want cloud inference.',
    ],
  };
}

function buildScopeRemediation(scope: LocalEndpointScope, isMixedContent: boolean): string[] {
  const steps: string[] = [];
  if (isMixedContent) {
    steps.push(
      'This app is loaded over HTTPS while the server URL uses HTTP. Browsers often block mixed HTTP requests—use the Android APK or an HTTPS local proxy.'
    );
  }
  if (scope === 'device-loopback') {
    steps.push('On a phone, 127.0.0.1 refers to the phone itself—not your PC. Use your PC Wi-Fi IP (e.g., 192.168.x.x:11434) if Ollama runs on a computer.');
    steps.push('Start Ollama with: ollama serve (or llama-server -m model.gguf --port 8080).');
  } else if (scope === 'emulator-host') {
    steps.push('Start Ollama on your host PC bound to all interfaces: OLLAMA_HOST=0.0.0.0:11434 ollama serve');
    steps.push('Ensure your PC firewall allows TCP port 11434 (or 8080 for llama.cpp).');
  } else if (scope === 'lan-server') {
    steps.push('Confirm your phone and PC are on the same Wi-Fi network.');
    steps.push('Bind Ollama to LAN: OLLAMA_HOST=0.0.0.0:11434 OLLAMA_ORIGINS=* ollama serve');
    steps.push('Allow incoming port 11434 (or 8080) in your PC firewall.');
  }
  return steps;
}

function createCombinedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void; wasTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Request cancelled.'));
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    wasTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

async function readServerErrorDetail(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text) as { error?: string | { message?: string }; message?: string };
      if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error.trim();
      if (parsed.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') {
        return parsed.error.message.trim();
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim();
    } catch {
      // Fall back to plain text excerpt
    }
    return text.slice(0, 180);
  } catch {
    return '';
  }
}

export async function probeLocalInferenceServer(
  rawEndpoint: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<LocalServerHealth> {
  const classification = classifyLocalEndpoint(rawEndpoint);
  const endpoint = classification.endpoint;
  const checks: LocalServerCheck[] = [];

  if (!classification.ok) {
    checks.push({
      id: 'endpoint',
      label: 'Endpoint validation',
      ok: false,
      detail: classification.error || 'Invalid local endpoint.',
    });
    return {
      reachable: false,
      provider: 'unknown',
      endpoint,
      endpointScope: classification.scope,
      models: [],
      failureKind: endpoint.startsWith('http') && !classification.error?.includes('Invalid') && !classification.error?.includes('Unsupported')
        ? 'public-host-blocked'
        : 'invalid-url',
      checks,
      remediation: classification.remediation,
      error: classification.error,
    };
  }

  checks.push({
    id: 'endpoint',
    label: 'Endpoint validation',
    ok: true,
    detail: `Allowed scope: ${classification.scope}.`,
  });

  const isMixedContent =
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    endpoint.startsWith('http://');

  if (isMixedContent) {
    checks.push({
      id: 'transport',
      label: 'Browser HTTPS transport',
      ok: false,
      detail: 'HTTPS page targeting HTTP local server (may be blocked as mixed content by browser).',
    });
  } else {
    checks.push({
      id: 'transport',
      label: 'Transport compatibility',
      ok: true,
      detail: endpoint.startsWith('https://') ? 'HTTPS endpoint.' : 'Direct HTTP local connection.',
    });
  }

  const timeoutMs = options?.timeoutMs ?? 4500;
  const startedAt = Date.now();
  let lastHttpStatus: number | undefined;
  let lastHttpDetail = '';
  let anyResponseReceived = false;
  let sawInvalidJson = false;
  let lastFailureKind: LocalServerFailureKind | undefined;
  let lastNetworkErr = '';

  // 1) Probe Ollama /api/tags
  {
    const { signal, cleanup, wasTimeout } = createCombinedSignal(timeoutMs, options?.signal);
    try {
      const res = await fetch(`${endpoint}/api/tags`, { signal });
      anyResponseReceived = true;
      lastHttpStatus = res.status;
      if (res.ok) {
        let json: unknown;
        try {
          json = await res.json();
        } catch {
          sawInvalidJson = true;
          checks.push({
            id: 'ollama',
            label: 'Ollama API (/api/tags)',
            ok: false,
            detail: `HTTP ${res.status}, but response body was not valid JSON.`,
          });
          json = null;
        }

        if (json && typeof json === 'object' && Array.isArray((json as { models?: unknown }).models)) {
          const rawModels = (json as { models: Array<{ name?: string; model?: string }> }).models;
          const models = rawModels.map((m) => (m.name || m.model || '').trim()).filter(Boolean);
          const latencyMs = Math.max(0, Date.now() - startedAt);
          checks.push({
            id: 'ollama',
            label: 'Ollama API (/api/tags)',
            ok: true,
            detail: `Responded in ${latencyMs} ms with ${models.length} model(s).`,
          });
          if (models.length === 0) {
            checks.push({
              id: 'models',
              label: 'Installed model check',
              ok: false,
              detail: 'Server is online, but zero models are pulled yet.',
            });
            return {
              reachable: true,
              provider: 'ollama',
              endpoint,
              endpointScope: classification.scope,
              models: [],
              latencyMs,
              httpStatus: res.status,
              failureKind: 'no-models-installed',
              checks,
              remediation: [
                'Pull a Qwen2.5-Coder model: ollama pull qwen2.5-coder:1.5b',
                'Low-RAM alternative: ollama pull qwen2.5-coder:0.5b',
                'Tap Connect again after the download completes.',
              ],
              error: 'Ollama is running, but no models are installed yet.',
            };
          }
          checks.push({
            id: 'models',
            label: 'Installed model check',
            ok: true,
            detail: `${models.length} model(s) ready for offline code generation.`,
          });
          return {
            reachable: true,
            provider: 'ollama',
            endpoint,
            endpointScope: classification.scope,
            models,
            latencyMs,
            httpStatus: res.status,
            checks,
            remediation: [],
          };
        }

        if (json !== null) {
          checks.push({
            id: 'ollama',
            label: 'Ollama API (/api/tags)',
            ok: false,
            detail: 'Unexpected JSON shape (missing "models" array).',
          });
        }
      } else {
        lastHttpDetail = await readServerErrorDetail(res);
        checks.push({
          id: 'ollama',
          label: 'Ollama API (/api/tags)',
          ok: false,
          detail: `HTTP ${res.status}${lastHttpDetail ? `: ${lastHttpDetail}` : ''}.`,
        });
      }
    } catch (err) {
      if (options?.signal?.aborted) {
        return {
          reachable: false,
          provider: 'unknown',
          endpoint,
          endpointScope: classification.scope,
          models: [],
          latencyMs: Math.max(0, Date.now() - startedAt),
          failureKind: 'timeout',
          checks: [
            ...checks,
            { id: 'ollama', label: 'Ollama API (/api/tags)', ok: false, detail: 'Connection test cancelled.' },
          ],
          remediation: ['Tap Connect to retry when ready.'],
          error: 'Connection check cancelled.',
        };
      }
      lastFailureKind = wasTimeout()
        ? 'timeout'
        : isMixedContent
          ? 'mixed-content-risk'
          : 'unreachable-or-cors';
      lastNetworkErr = err instanceof Error ? err.message : 'Network error';
      checks.push({
        id: 'ollama',
        label: 'Ollama API (/api/tags)',
        ok: false,
        detail: wasTimeout() ? `Timed out after ${timeoutMs} ms.` : lastNetworkErr,
      });
    } finally {
      cleanup();
    }
  }

  // 2) Probe llama.cpp / OpenAI-compatible /v1/models
  {
    const { signal, cleanup, wasTimeout } = createCombinedSignal(timeoutMs, options?.signal);
    try {
      const res = await fetch(`${endpoint}/v1/models`, { signal });
      anyResponseReceived = true;
      lastHttpStatus = res.status;
      if (res.ok) {
        let json: unknown;
        try {
          json = await res.json();
        } catch {
          sawInvalidJson = true;
          checks.push({
            id: 'llamacpp',
            label: 'llama.cpp API (/v1/models)',
            ok: false,
            detail: `HTTP ${res.status}, but response body was not valid JSON.`,
          });
          json = null;
        }

        if (json && typeof json === 'object' && Array.isArray((json as { data?: unknown }).data)) {
          const rawModels = (json as { data: Array<{ id?: string }> }).data;
          const models = rawModels.map((m) => (m.id || '').trim()).filter(Boolean);
          const latencyMs = Math.max(0, Date.now() - startedAt);
          checks.push({
            id: 'llamacpp',
            label: 'llama.cpp API (/v1/models)',
            ok: true,
            detail: `Responded in ${latencyMs} ms with ${models.length} model(s).`,
          });
          if (models.length === 0) {
            checks.push({
              id: 'models',
              label: 'Installed model check',
              ok: false,
              detail: 'Server is online, but returned zero models.',
            });
            return {
              reachable: true,
              provider: 'llamacpp',
              endpoint,
              endpointScope: classification.scope,
              models: [],
              latencyMs,
              httpStatus: res.status,
              failureKind: 'no-models-installed',
              checks,
              remediation: [
                'Start llama-server with a loaded GGUF model: llama-server -m qwen2.5-coder-1.5b-instruct-q4_k_m.gguf --port 8080',
              ],
              error: 'llama.cpp server is running, but no models are loaded.',
            };
          }
          checks.push({
            id: 'models',
            label: 'Installed model check',
            ok: true,
            detail: `${models.length} model(s) ready for offline code generation.`,
          });
          return {
            reachable: true,
            provider: 'llamacpp',
            endpoint,
            endpointScope: classification.scope,
            models,
            latencyMs,
            httpStatus: res.status,
            checks,
            remediation: [],
          };
        }

        if (json !== null) {
          checks.push({
            id: 'llamacpp',
            label: 'llama.cpp API (/v1/models)',
            ok: false,
            detail: 'Unexpected JSON shape (missing "data" array).',
          });
        }
      } else {
        const detail = await readServerErrorDetail(res);
        if (detail) lastHttpDetail = detail;
        checks.push({
          id: 'llamacpp',
          label: 'llama.cpp API (/v1/models)',
          ok: false,
          detail: `HTTP ${res.status}${detail ? `: ${detail}` : ''}.`,
        });
      }
    } catch (err) {
      if (options?.signal?.aborted) {
        return {
          reachable: false,
          provider: 'unknown',
          endpoint,
          endpointScope: classification.scope,
          models: [],
          latencyMs: Math.max(0, Date.now() - startedAt),
          failureKind: 'timeout',
          checks: [
            ...checks,
            { id: 'llamacpp', label: 'llama.cpp API (/v1/models)', ok: false, detail: 'Connection test cancelled.' },
          ],
          remediation: ['Tap Connect to retry when ready.'],
          error: 'Connection check cancelled.',
        };
      }
      if (!anyResponseReceived) {
        lastFailureKind = wasTimeout()
          ? 'timeout'
          : isMixedContent
            ? 'mixed-content-risk'
            : 'unreachable-or-cors';
        lastNetworkErr = err instanceof Error ? err.message : 'Network error';
      }
      checks.push({
        id: 'llamacpp',
        label: 'llama.cpp API (/v1/models)',
        ok: false,
        detail: wasTimeout() ? `Timed out after ${timeoutMs} ms.` : (err instanceof Error ? err.message : 'Network error'),
      });
    } finally {
      cleanup();
    }
  }

  const latencyMs = Math.max(0, Date.now() - startedAt);
  let failureKind: LocalServerFailureKind;
  let error: string;
  if (sawInvalidJson) {
    failureKind = 'invalid-response';
    error = 'Server responded, but returned invalid JSON for both /api/tags and /v1/models.';
  } else if (anyResponseReceived && lastHttpStatus && lastHttpStatus >= 500) {
    failureKind = 'http-error';
    error = `Local server returned HTTP ${lastHttpStatus}${lastHttpDetail ? `: ${lastHttpDetail}` : ''}.`;
  } else if (anyResponseReceived && lastHttpStatus && lastHttpStatus !== 404 && lastHttpStatus !== 405 && lastHttpStatus >= 400) {
    failureKind = 'http-error';
    error = `Local server rejected the request (HTTP ${lastHttpStatus}${lastHttpDetail ? `: ${lastHttpDetail}` : ''}).`;
  } else if (anyResponseReceived) {
    failureKind = 'incompatible-api';
    error = 'Server responded, but neither /api/tags (Ollama) nor /v1/models (llama.cpp) was available.';
  } else {
    failureKind = lastFailureKind || 'unreachable-or-cors';
    error =
      failureKind === 'timeout'
        ? `Timed out waiting for ${endpoint} (${timeoutMs} ms).`
        : failureKind === 'mixed-content-risk'
          ? `Could not reach ${endpoint} from an HTTPS page (mixed-content or CORS blocked).`
          : `Could not reach ${endpoint}${lastNetworkErr ? ` (${lastNetworkErr})` : ''}. Verify the local server is running and allows CORS.`;
  }

  return {
    reachable: false,
    provider: 'unknown',
    endpoint,
    endpointScope: classification.scope,
    models: [],
    latencyMs,
    httpStatus: lastHttpStatus,
    failureKind,
    checks,
    remediation: buildScopeRemediation(classification.scope, isMixedContent),
    error,
  };
}

function buildOfflineDsSystemPrompt(task: WorkspaceTask): string {
  const taskLine: Record<WorkspaceTask, string> = {
    generate: 'Generate clean, complete Python Data Science / ML code with imports and structure.',
    fix: 'Identify syntax errors, logical bugs, missing imports, or ML data leakage and provide corrected code.',
    explain: 'Explain the code, errors, and ML concepts clearly without modifying unrelated code.',
    modify_selection: 'Modify ONLY the selected snippet while keeping all unrelated lines unchanged.',
    scaffold: 'Design the missing files and folder layout for this Data Science / ML project.',
  };
  return [
    'You are an offline Data Science & Machine Learning coding assistant inside Nice App Factory.',
    'Specialize in Python, NumPy, Pandas, Matplotlib, Seaborn, Scikit-learn, PyTorch, and TensorFlow.',
    'STRICT RULE: You are ONLY a code generation and fixing assistant. Never pretend you executed code.',
    `Task: ${taskLine[task]}`,
    'When returning complete files, format each file as a heading line "### FILE: relative/path.py" followed by a fenced code block.',
  ].join('\n');
}

function parseMarkdownFileBlocks(text: string): WorkspaceProposedChange[] {
  const out: WorkspaceProposedChange[] = [];
  const regex = /###\s*FILE:\s*([^\n\r]+)\r?\n```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = regex.exec(text)) !== null) {
    const rawPath = normalizeRelativePath(match[1].trim().replace(/[`'"]/g, ''));
    if (!isSafeRelativePath(rawPath)) continue;
    out.push({
      id: `loc-${Date.now()}-${idx++}`,
      path: rawPath,
      action: 'modify',
      reason: 'Proposed by local AI model (review diff carefully before applying).',
      content: match[2],
      status: 'pending',
    });
  }
  return out;
}

export async function runLocalServerInference(params: {
  endpoint: string;
  provider: 'ollama' | 'llamacpp';
  model: string;
  task: WorkspaceTask;
  prompt: string;
  activeFilePath: string;
  selectedCode: string;
  files: Array<{ path: string; content: string }>;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; data: WorkspaceAiResponse } | { ok: false; error: string }> {
  const classification = classifyLocalEndpoint(params.endpoint);
  if (!classification.ok) {
    return { ok: false, error: classification.error || 'Endpoint is not allowed for offline inference.' };
  }
  if (!params.model.trim()) {
    return { ok: false, error: 'Select an installed local model before generating code.' };
  }
  if (!params.prompt.trim()) {
    return { ok: false, error: 'Enter a programming request before sending it to the local model.' };
  }

  const endpoint = classification.endpoint;
  const systemPrompt = buildOfflineDsSystemPrompt(params.task);
  const userContent = [
    params.activeFilePath ? `Active File: ${params.activeFilePath}` : '',
    params.selectedCode ? `Selected Snippet:\n\`\`\`\n${params.selectedCode}\n\`\`\`` : '',
    params.files.length > 0
      ? `Context Files:\n${params.files.map((f) => `--- ${f.path} ---\n${f.content}`).join('\n\n')}`
      : '',
    `Request: ${params.prompt}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const timeoutMs = params.timeoutMs ?? 120000;
  const { signal, cleanup, wasTimeout } = createCombinedSignal(timeoutMs, params.signal);

  try {
    let rawOutput = '';
    if (params.provider === 'ollama') {
      const res = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          model: params.model.trim(),
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      });
      if (!res.ok) {
        const detail = await readServerErrorDetail(res);
        return {
          ok: false,
          error: `Ollama returned HTTP ${res.status}${detail ? `: ${detail}` : '.'}`,
        };
      }
      let json: { message?: { content?: string } };
      try {
        json = (await res.json()) as { message?: { content?: string } };
      } catch {
        return { ok: false, error: 'Ollama returned invalid JSON instead of a chat completion.' };
      }
      rawOutput = json.message?.content || '';
    } else {
      const res = await fetch(`${endpoint}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          model: params.model.trim(),
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      });
      if (!res.ok) {
        const detail = await readServerErrorDetail(res);
        return {
          ok: false,
          error: `llama.cpp server returned HTTP ${res.status}${detail ? `: ${detail}` : '.'}`,
        };
      }
      let json: { choices?: Array<{ message?: { content?: string } }> };
      try {
        json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      } catch {
        return { ok: false, error: 'llama.cpp server returned invalid JSON instead of a completion.' };
      }
      rawOutput = json.choices?.[0]?.message?.content || '';
    }

    if (!rawOutput.trim()) {
      return { ok: false, error: 'Local model returned an empty response.' };
    }

    const changes = parseMarkdownFileBlocks(rawOutput);
    return {
      ok: true,
      data: {
        source: 'local-server',
        modelLabel: `${params.provider === 'ollama' ? 'Ollama' : 'llama.cpp'} · ${params.model.trim()}`,
        summary: rawOutput,
        chosenStack: ['Local Offline Model', 'Python / Data Science'],
        issues: [],
        changes,
        notes: [
          'Response generated by your real local model server. Always review diffs before applying.',
          ...(changes.length === 0 ? ['No "### FILE:" blocks detected; copy snippets directly from the summary or ask the model to output complete file blocks.'] : []),
        ],
      },
    };
  } catch (err) {
    if (params.signal?.aborted) {
      return { ok: false, error: 'Local model request cancelled.' };
    }
    if (wasTimeout()) {
      return {
        ok: false,
        error: `Local model timed out after ${Math.round(timeoutMs / 1000)}s. Try a smaller model (0.5B/1.5B) or reduce context files.`,
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Local model request failed.',
    };
  } finally {
    cleanup();
  }
}

export async function exportWorkspaceZip(
  projectName: string,
  files: WorkspaceFile[]
): Promise<string> {
  const zip = new JSZip();
  for (const f of files) {
    if (!isSafeRelativePath(f.path)) continue;
    zip.file(normalizeRelativePath(f.path), f.content);
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const safeName = (projectName.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'workspace-project').slice(0, 40);
  const fileName = `${safeName}.zip`;
  await saveOrShareBlob(blob, fileName);
  return fileName;
}

/**
 * Browser File System Access API folder loader (Chrome/Edge desktop & compatible WebViews).
 * Returns null if unsupported so caller cleanly falls back to <input webkitdirectory>.
 */
export function supportsBrowserDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export async function openBrowserDirectory(): Promise<{
  folderName: string;
  files: WorkspaceFile[];
}> {
  const picker = (
    window as unknown as {
      showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  const rootHandle = await picker({ mode: 'readwrite' });
  const collected: WorkspaceFile[] = [];
  const MAX_FILES = 1000;
  const MAX_READ_BYTES = 8 * 1024 * 1024;

  async function walk(dir: FileSystemDirectoryHandle, prefix: string, depth: number) {
    if (depth > 8 || collected.length >= MAX_FILES) return;
    const entries = (dir as FileSystemDirectoryHandle & {
      entries: () => AsyncIterable<[string, FileSystemHandle]>;
    }).entries();
    for await (const [name, handle] of entries) {
      if (collected.length >= MAX_FILES) break;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (shouldIgnoreWorkspacePath(rel)) continue;
      if (handle.kind === 'directory') {
        await walk(handle as FileSystemDirectoryHandle, rel, depth + 1);
      } else if (handle.kind === 'file') {
        try {
          const fh = handle as FileSystemFileHandle;
          const fileObj = await fh.getFile();
          const truncated = fileObj.size > MAX_READ_BYTES;
          const rawText = truncated
            ? await fileObj.slice(0, MAX_READ_BYTES).text()
            : await fileObj.text();
          const meta = detectEncodingAndEol(rawText);
          const normalizedDisplay = meta.text.replace(/\r\n/g, '\n');
          collected.push({
            path: normalizeRelativePath(rel),
            content: normalizedDisplay,
            originalContent: normalizedDisplay,
            source: 'fs-handle',
            hasBom: meta.hasBom,
            eol: meta.eol,
            sizeBytes: fileObj.size,
            truncated,
            fsHandle: fh,
          });
        } catch {
          // Skip unreadable file
        }
      }
    }
  }

  await walk(rootHandle, '', 0);
  collected.sort((a, b) => a.path.localeCompare(b.path));
  return { folderName: rootHandle.name, files: collected };
}

export async function saveBrowserFileHandle(file: WorkspaceFile): Promise<boolean> {
  if (!file.fsHandle) return false;
  const fh = file.fsHandle as FileSystemFileHandle & {
    createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
  };
  const writable = await fh.createWritable();
  const formatted = applyLineEnding(file.content, file.eol || 'LF');
  const payload = file.hasBom ? `\uFEFF${formatted}` : formatted;
  await writable.write(payload);
  await writable.close();

  // Read back from disk handle to verify the save actually persisted
  const readBack = await (await fh.getFile()).text();
  if (readBack !== payload) {
    throw new Error(`Save verification failed for "${file.path}": disk contents do not match written content.`);
  }
  return true;
}

export function getOnlineApiReachableHint(): string {
  return getApiUrl('/api/ai/workspace');
}

export function isRunningInsideApk(): boolean {
  return isNativeApk();
}
