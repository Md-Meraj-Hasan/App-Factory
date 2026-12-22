import fs from 'node:fs';
import path from 'node:path';

export type ServerAiProviderId = 'gemini' | 'deepseek' | 'openai' | 'openrouter' | 'groq';

export interface ProviderDefinition {
  id: ServerAiProviderId;
  name: string;
  envVar: string;
  modelEnvVar?: string;
  defaultModel: string;
  endpointLabel: string;
  apiBaseUrl?: string;
  description: string;
}

export interface ProviderUsageMetrics {
  requests: number;
  successes: number;
  failures: number;
  lastLatencyMs: number | null;
  lastUsedAt: string | null;
  lastStatus: 'untested' | 'ok' | 'error';
  lastError: string | null;
}

export interface ProviderRoutingPreferences {
  primaryProvider: ServerAiProviderId;
  backupProvider: ServerAiProviderId | 'none';
  autoFallback: boolean;
}

export interface PublicProviderStatus {
  id: ServerAiProviderId;
  name: string;
  envVar: string;
  defaultModel: string;
  endpointLabel: string;
  description: string;
  configured: boolean;
  keySource: 'env' | 'none';
  usage: ProviderUsageMetrics;
}

export const PROVIDER_DEFINITIONS: ProviderDefinition[] = [
  {
    id: 'gemini',
    name: 'Gemini API',
    envVar: 'GEMINI_API_KEY',
    defaultModel: 'gemini-helium',
    endpointLabel: 'Google GenAI Interactions API',
    description: 'Primary multimodal & structured code/app generation backend.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek API',
    envVar: 'DEEPSEEK_API_KEY',
    modelEnvVar: 'DEEPSEEK_MODEL',
    defaultModel: 'deepseek-chat',
    endpointLabel: 'https://api.deepseek.com/chat/completions',
    apiBaseUrl: 'https://api.deepseek.com/chat/completions',
    description: 'Fast, cost-effective coding and reasoning backup provider.',
  },
  {
    id: 'openai',
    name: 'OpenAI API',
    envVar: 'OPENAI_API_KEY',
    modelEnvVar: 'OPENAI_MODEL',
    defaultModel: 'gpt-4o-mini',
    endpointLabel: 'https://api.openai.com/v1/chat/completions',
    apiBaseUrl: 'https://api.openai.com/v1/chat/completions',
    description: 'OpenAI-compatible cloud coding and chat provider.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    envVar: 'OPENROUTER_API_KEY',
    modelEnvVar: 'OPENROUTER_MODEL',
    defaultModel: 'deepseek/deepseek-chat',
    endpointLabel: 'https://openrouter.ai/api/v1/chat/completions',
    apiBaseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    description: 'Unified gateway for multiple open and commercial coding models.',
  },
  {
    id: 'groq',
    name: 'Groq API',
    envVar: 'GROQ_API_KEY',
    modelEnvVar: 'GROQ_MODEL',
    defaultModel: 'llama-3.3-70b-versatile',
    endpointLabel: 'https://api.groq.com/openai/v1/chat/completions',
    apiBaseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    description: 'Low-latency inference for fast code explanations and edits.',
  },
];

const PREFS_DIR = path.join(process.cwd(), '.cache');
const PREFS_FILE = path.join(PREFS_DIR, 'ai-provider-prefs.json');

const DEFAULT_PREFS: ProviderRoutingPreferences = {
  primaryProvider: 'gemini',
  backupProvider: 'deepseek',
  autoFallback: true,
};

function createEmptyMetrics(): ProviderUsageMetrics {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    lastLatencyMs: null,
    lastUsedAt: null,
    lastStatus: 'untested',
    lastError: null,
  };
}

const usageMap = new Map<ServerAiProviderId, ProviderUsageMetrics>();
for (const def of PROVIDER_DEFINITIONS) {
  usageMap.set(def.id, createEmptyMetrics());
}

export function isValidProviderId(value: unknown): value is ServerAiProviderId {
  return PROVIDER_DEFINITIONS.some((d) => d.id === value);
}

export function getProviderDefinition(id: ServerAiProviderId): ProviderDefinition | undefined {
  return PROVIDER_DEFINITIONS.find((d) => d.id === id);
}

export function getProviderApiKey(id: ServerAiProviderId): string | null {
  const def = getProviderDefinition(id);
  if (!def) return null;
  const val = (process.env[def.envVar] || '').trim();
  return val.length > 0 ? val : null;
}

export function getProviderModel(id: ServerAiProviderId): string {
  const def = getProviderDefinition(id);
  if (!def) return '';
  if (def.modelEnvVar) {
    const custom = (process.env[def.modelEnvVar] || '').trim();
    if (custom) return custom;
  }
  return def.defaultModel;
}

export function loadProviderPreferences(): ProviderRoutingPreferences {
  try {
    if (!fs.existsSync(PREFS_FILE)) return { ...DEFAULT_PREFS };
    const raw = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')) as Partial<ProviderRoutingPreferences>;
    return {
      primaryProvider: isValidProviderId(raw.primaryProvider) ? raw.primaryProvider : DEFAULT_PREFS.primaryProvider,
      backupProvider:
        raw.backupProvider === 'none' || isValidProviderId(raw.backupProvider)
          ? raw.backupProvider
          : DEFAULT_PREFS.backupProvider,
      autoFallback: typeof raw.autoFallback === 'boolean' ? raw.autoFallback : DEFAULT_PREFS.autoFallback,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveProviderPreferences(
  patch: Partial<ProviderRoutingPreferences>
): ProviderRoutingPreferences {
  const current = loadProviderPreferences();
  const next: ProviderRoutingPreferences = {
    primaryProvider: isValidProviderId(patch.primaryProvider)
      ? patch.primaryProvider
      : current.primaryProvider,
    backupProvider:
      patch.backupProvider === 'none' || isValidProviderId(patch.backupProvider)
        ? patch.backupProvider
        : current.backupProvider,
    autoFallback:
      typeof patch.autoFallback === 'boolean' ? patch.autoFallback : current.autoFallback,
  };
  try {
    if (!fs.existsSync(PREFS_DIR)) fs.mkdirSync(PREFS_DIR, { recursive: true });
    fs.writeFileSync(PREFS_FILE, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Non-fatal if filesystem is read-only
  }
  return next;
}

export function recordProviderUsage(
  id: ServerAiProviderId,
  result: { ok: boolean; latencyMs: number; error?: string }
): void {
  const cur = usageMap.get(id) || createEmptyMetrics();
  usageMap.set(id, {
    requests: cur.requests + 1,
    successes: cur.successes + (result.ok ? 1 : 0),
    failures: cur.failures + (result.ok ? 0 : 1),
    lastLatencyMs: Math.round(result.latencyMs),
    lastUsedAt: new Date().toISOString(),
    lastStatus: result.ok ? 'ok' : 'error',
    lastError: result.ok ? null : (result.error || 'Request failed').slice(0, 260),
  });
}

export function getPublicProvidersSnapshot(): {
  providers: PublicProviderStatus[];
  preferences: ProviderRoutingPreferences;
  securityNote: string;
} {
  const providers: PublicProviderStatus[] = PROVIDER_DEFINITIONS.map((def) => {
    const hasKey = Boolean(getProviderApiKey(def.id));
    return {
      id: def.id,
      name: def.name,
      envVar: def.envVar,
      defaultModel: getProviderModel(def.id),
      endpointLabel: def.endpointLabel,
      description: def.description,
      configured: hasKey,
      keySource: hasKey ? 'env' : 'none',
      usage: usageMap.get(def.id) || createEmptyMetrics(),
    };
  });
  return {
    providers,
    preferences: loadProviderPreferences(),
    securityNote:
      'API keys are read strictly from server-side environment variables (.env / hosting Secrets). They are never saved in browser localStorage or sent to the client.',
  };
}

export async function callOpenAiCompatibleProvider(params: {
  providerId: Exclude<ServerAiProviderId, 'gemini'>;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}): Promise<{ ok: true; text: string; model: string; latencyMs: number } | { ok: false; error: string; status: number; latencyMs: number }> {
  const def = getProviderDefinition(params.providerId);
  const apiKey = getProviderApiKey(params.providerId);
  const start = Date.now();
  if (!def || !def.apiBaseUrl) {
    return { ok: false, error: `Unknown provider: ${params.providerId}`, status: 400, latencyMs: 0 };
  }
  if (!apiKey) {
    const msg = `${def.envVar} is not configured in the server environment.`;
    recordProviderUsage(params.providerId, { ok: false, latencyMs: 0, error: msg });
    return { ok: false, error: msg, status: 503, latencyMs: 0 };
  }
  const model = getProviderModel(params.providerId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 45000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    };
    if (params.providerId === 'openrouter') {
      headers['HTTP-Referer'] = process.env.APP_URL || 'http://localhost:3000';
      headers['X-Title'] = 'Nice App Factory';
    }
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
      max_tokens: params.maxTokens ?? 4096,
      temperature: 0.2,
    };
    if (params.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    const response = await fetch(def.apiBaseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    const raw = await response.text();
    let json: any = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
    if (!response.ok) {
      const errMsg = json?.error?.message || json?.message || `${def.name} returned HTTP ${response.status}.`;
      recordProviderUsage(params.providerId, { ok: false, latencyMs, error: errMsg });
      return { ok: false, error: errMsg, status: response.status, latencyMs };
    }
    const text = String(json?.choices?.[0]?.message?.content || '').trim();
    if (!text) {
      const errMsg = `${def.name} returned an empty response.`;
      recordProviderUsage(params.providerId, { ok: false, latencyMs, error: errMsg });
      return { ok: false, error: errMsg, status: 502, latencyMs };
    }
    recordProviderUsage(params.providerId, { ok: true, latencyMs });
    return { ok: true, text, model, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? `${def.name} request timed out.`
        : err instanceof Error
          ? err.message
          : `${def.name} request failed.`;
    recordProviderUsage(params.providerId, { ok: false, latencyMs, error: msg });
    return { ok: false, error: msg, status: 502, latencyMs };
  } finally {
    clearTimeout(timer);
  }
}

export function buildProviderOrder(): ServerAiProviderId[] {
  const prefs = loadProviderPreferences();
  const order: ServerAiProviderId[] = [prefs.primaryProvider];
  if (prefs.autoFallback) {
    if (prefs.backupProvider !== 'none' && !order.includes(prefs.backupProvider)) {
      order.push(prefs.backupProvider);
    }
    for (const def of PROVIDER_DEFINITIONS) {
      if (!order.includes(def.id) && getProviderApiKey(def.id)) {
        order.push(def.id);
      }
    }
  }
  return order;
}
