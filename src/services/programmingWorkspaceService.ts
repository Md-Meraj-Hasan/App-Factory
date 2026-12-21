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

export interface LocalServerHealth {
  reachable: boolean;
  provider: 'ollama' | 'llamacpp' | 'unknown';
  endpoint: string;
  models: string[];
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

function isAllowedLoopbackEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  } catch {
    return false;
  }
}

export async function probeLocalInferenceServer(rawEndpoint: string): Promise<LocalServerHealth> {
  const endpoint = rawEndpoint.trim().replace(/\/+$/, '');
  if (!isAllowedLoopbackEndpoint(endpoint)) {
    return {
      reachable: false,
      provider: 'unknown',
      endpoint,
      models: [],
      error: 'Only local loopback endpoints (http://127.0.0.1:... or http://localhost:...) are allowed for offline inference.',
    };
  }

  // Try Ollama /api/tags first
  try {
    const res = await fetch(`${endpoint}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const json = (await res.json()) as { models?: Array<{ name?: string }> };
      const models = (json.models || []).map((m) => m.name || '').filter(Boolean);
      return { reachable: true, provider: 'ollama', endpoint, models };
    }
  } catch {
    // Fall through to llama.cpp / OpenAI-compatible check
  }

  // Try llama.cpp server /v1/models
  try {
    const res = await fetch(`${endpoint}/v1/models`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = (json.data || []).map((m) => m.id || '').filter(Boolean);
      return { reachable: true, provider: 'llamacpp', endpoint, models };
    }
  } catch (err) {
    return {
      reachable: false,
      provider: 'unknown',
      endpoint,
      models: [],
      error: err instanceof Error ? err.message : 'Local inference server not reachable.',
    };
  }

  return {
    reachable: false,
    provider: 'unknown',
    endpoint,
    models: [],
    error: 'Server responded, but neither /api/tags (Ollama) nor /v1/models (llama.cpp) was available.',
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
}): Promise<{ ok: true; data: WorkspaceAiResponse } | { ok: false; error: string }> {
  const endpoint = params.endpoint.trim().replace(/\/+$/, '');
  if (!isAllowedLoopbackEndpoint(endpoint)) {
    return { ok: false, error: 'Only loopback endpoints (127.0.0.1 / localhost) are permitted.' };
  }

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

  try {
    let rawOutput = '';
    if (params.provider === 'ollama') {
      const res = await fetch(`${endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: params.model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `Ollama returned HTTP ${res.status}.` };
      }
      const json = (await res.json()) as { message?: { content?: string } };
      rawOutput = json.message?.content || '';
    } else {
      const res = await fetch(`${endpoint}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: params.model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `llama.cpp server returned HTTP ${res.status}.` };
      }
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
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
        modelLabel: `${params.provider === 'ollama' ? 'Ollama' : 'llama.cpp'} · ${params.model}`,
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
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Local model request failed.',
    };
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
  const writable = await (
    file.fsHandle as FileSystemFileHandle & {
      createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
    }
  ).createWritable();
  const formatted = applyLineEnding(file.content, file.eol || 'LF');
  const payload = file.hasBom ? `\uFEFF${formatted}` : formatted;
  await writable.write(payload);
  await writable.close();
  return true;
}

export function getOnlineApiReachableHint(): string {
  return getApiUrl('/api/ai/workspace');
}

export function isRunningInsideApk(): boolean {
  return isNativeApk();
}
