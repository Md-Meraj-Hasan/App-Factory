export type WorkspaceDiffLine = {
  type: 'equal' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
};

export interface WorkspaceDiffResult {
  lines: WorkspaceDiffLine[];
  added: number;
  removed: number;
  truncated: boolean;
}

export interface StaticIssueFinding {
  filePath: string;
  line?: number;
  severity: 'error' | 'warning' | 'info';
  title: string;
  cause: string;
  suggestion: string;
}

const IGNORED_SEGMENTS = new Set([
  'node_modules',
  '.git',
  '__pycache__',
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
  'dist',
  'build',
  '.gradle',
  '.idea',
  '.DS_Store',
]);

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tiff',
  'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'mp4', 'mkv', 'mov', 'avi',
  'zip', 'tar', 'gz', '7z', 'rar', 'apk', 'aab', 'jar', 'aar', 'dex', 'class',
  'so', 'dll', 'exe', 'bin', 'gguf', 'pt', 'pth', 'onnx', 'h5', 'pkl', 'parquet',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ttf', 'otf', 'woff', 'woff2', 'db', 'sqlite',
]);

export function normalizeRelativePath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
}

export function isSafeRelativePath(raw: string): boolean {
  const clean = normalizeRelativePath(raw);
  if (!clean) return false;
  if (clean.startsWith('/') || /^[A-Za-z]:/.test(clean)) return false;
  const parts = clean.split('/');
  return parts.every((p) => p.length > 0 && p !== '.' && p !== '..');
}

export function shouldIgnoreWorkspacePath(raw: string): boolean {
  const clean = normalizeRelativePath(raw);
  if (!clean) return true;
  const parts = clean.split('/');
  if (parts.some((p) => IGNORED_SEGMENTS.has(p))) return true;
  const last = parts[parts.length - 1] || '';
  const dot = last.lastIndexOf('.');
  if (dot >= 0) {
    const ext = last.slice(dot + 1).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

export function detectFileLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  const map: Record<string, string> = {
    py: 'python',
    ipynb: 'json',
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'jsx',
    ts: 'typescript',
    tsx: 'tsx',
    kt: 'kotlin',
    kts: 'kotlin',
    java: 'java',
    c: 'c',
    h: 'c',
    cpp: 'cpp',
    hpp: 'cpp',
    cc: 'cpp',
    cs: 'csharp',
    html: 'html',
    htm: 'html',
    css: 'css',
    scss: 'scss',
    sql: 'sql',
    json: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    xml: 'xml',
    md: 'markdown',
    txt: 'text',
    csv: 'csv',
    toml: 'toml',
    ini: 'ini',
    cfg: 'ini',
    sh: 'shell',
    gradle: 'gradle',
    r: 'r',
  };
  return map[ext] || 'text';
}

/**
 * Pure TypeScript LCS line diff for reviewing exact code changes before applying.
 * Gracefully bounds matrix work on very large files so mobile browsers stay responsive.
 */
export function computeLineDiff(oldText: string, newText: string): WorkspaceDiffResult {
  const oldLines = oldText.length === 0 ? [] : oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.length === 0 ? [] : newText.replace(/\r\n/g, '\n').split('\n');

  if (oldLines.length === newLines.length && oldLines.every((l, i) => l === newLines[i])) {
    return {
      lines: oldLines.map((text, idx) => ({ type: 'equal', text, oldLine: idx + 1, newLine: idx + 1 })),
      added: 0,
      removed: 0,
      truncated: false,
    };
  }

  // Trim shared prefix and suffix to keep LCS fast on large real-world files.
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldLines[oldEnd - 1] === newLines[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }

  const midOld = oldLines.slice(prefix, oldEnd);
  const midNew = newLines.slice(prefix, newEnd);
  const result: WorkspaceDiffLine[] = [];
  let added = 0;
  let removed = 0;
  let truncated = false;

  for (let i = 0; i < prefix; i++) {
    result.push({ type: 'equal', text: oldLines[i], oldLine: i + 1, newLine: i + 1 });
  }

  const MAX_MATRIX = 90000;
  if (midOld.length * midNew.length > MAX_MATRIX) {
    truncated = true;
    for (let i = 0; i < midOld.length; i++) {
      result.push({ type: 'remove', text: midOld[i], oldLine: prefix + i + 1 });
      removed++;
    }
    for (let j = 0; j < midNew.length; j++) {
      result.push({ type: 'add', text: midNew[j], newLine: prefix + j + 1 });
      added++;
    }
  } else {
    const m = midOld.length;
    const n = midNew.length;
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        result.push({
          type: 'equal',
          text: midOld[i],
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
        });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        result.push({ type: 'remove', text: midOld[i], oldLine: prefix + i + 1 });
        removed++;
        i++;
      } else {
        result.push({ type: 'add', text: midNew[j], newLine: prefix + j + 1 });
        added++;
        j++;
      }
    }
    while (i < m) {
      result.push({ type: 'remove', text: midOld[i], oldLine: prefix + i + 1 });
      removed++;
      i++;
    }
    while (j < n) {
      result.push({ type: 'add', text: midNew[j], newLine: prefix + j + 1 });
      added++;
      j++;
    }
  }

  for (let k = 0; k < oldLines.length - oldEnd; k++) {
    result.push({
      type: 'equal',
      text: oldLines[oldEnd + k],
      oldLine: oldEnd + k + 1,
      newLine: newEnd + k + 1,
    });
  }

  return { lines: result, added, removed, truncated };
}

/**
 * Deterministic static code inspector (strictly NOT an AI model).
 * Checks delimiter balance, common Python Data Science / ML pitfalls, and JSON syntax.
 */
export function runStaticCodeInspection(filePath: string, content: string): StaticIssueFinding[] {
  const findings: StaticIssueFinding[] = [];
  const lang = detectFileLanguage(filePath);
  const lines = content.replace(/\r\n/g, '\n').split('\n');

  if (lang === 'json' && content.trim().length > 0) {
    try {
      JSON.parse(content);
    } catch (err) {
      findings.push({
        filePath,
        severity: 'error',
        title: 'Invalid JSON syntax',
        cause: err instanceof Error ? err.message : 'JSON parser failed.',
        suggestion: 'Check trailing commas, missing quotes, or unclosed braces/brackets.',
      });
    }
    return findings;
  }

  // Delimiter balance scan (ignores line comments and simple string literals)
  const stack: Array<{ ch: string; line: number }> = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const isPy = lang === 'python';

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    let inQuote: string | null = null;
    for (let ci = 0; ci < line.length; ci++) {
      const ch = line[ci];
      const next = line[ci + 1];
      if (!inQuote && isPy && ch === '#') break;
      if (!inQuote && !isPy && ch === '/' && next === '/') break;
      if (inQuote) {
        if (ch === '\\') {
          ci++;
          continue;
        }
        if (ch === inQuote) inQuote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        // Ignore Python triple-quote heuristic lines safely
        if (isPy && line.slice(ci, ci + 3) === ch.repeat(3)) break;
        inQuote = ch;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        stack.push({ ch, line: li + 1 });
      } else if (ch === ')' || ch === ']' || ch === '}') {
        const top = stack.pop();
        if (!top || top.ch !== pairs[ch]) {
          findings.push({
            filePath,
            line: li + 1,
            severity: 'error',
            title: `Unmatched '${ch}'`,
            cause: top
              ? `Expected closing for '${top.ch}' opened at line ${top.line}, but found '${ch}'.`
              : `Found closing '${ch}' with no matching opening delimiter.`,
            suggestion: 'Match every opening and closing bracket, parenthesis, and brace.',
          });
          break;
        }
      }
    }
  }
  if (stack.length > 0) {
    const last = stack[stack.length - 1];
    findings.push({
      filePath,
      line: last.line,
      severity: 'error',
      title: `Unclosed '${last.ch}'`,
      cause: `Delimiter '${last.ch}' opened on line ${last.line} is never closed.`,
      suggestion: 'Close the open delimiter or inspect truncated code near the end of the file.',
    });
  }

  // Python Data Science / ML static checks
  if (isPy) {
    const hasNumpyImport = /\bimport\s+numpy\b|\bfrom\s+numpy\b/.test(content);
    const hasPandasImport = /\bimport\s+pandas\b|\bfrom\s+pandas\b/.test(content);
    const hasPltImport = /\bimport\s+matplotlib\.pyplot\b|\bfrom\s+matplotlib\s+import\s+pyplot\b/.test(content);
    const hasSnsImport = /\bimport\s+seaborn\b/.test(content);

    if (!hasNumpyImport && /\bnp\./.test(content)) {
      findings.push({
        filePath,
        severity: 'error',
        title: "Reference to 'np' without importing numpy",
        cause: "Code uses 'np.*' but no 'import numpy as np' statement was found.",
        suggestion: "Add 'import numpy as np' at the top of the file.",
      });
    }
    if (!hasPandasImport && /\bpd\./.test(content)) {
      findings.push({
        filePath,
        severity: 'error',
        title: "Reference to 'pd' without importing pandas",
        cause: "Code uses 'pd.*' but no 'import pandas as pd' statement was found.",
        suggestion: "Add 'import pandas as pd' at the top of the file.",
      });
    }
    if (!hasPltImport && /\bplt\./.test(content)) {
      findings.push({
        filePath,
        severity: 'error',
        title: "Reference to 'plt' without importing matplotlib.pyplot",
        cause: "Code uses 'plt.*' without importing pyplot.",
        suggestion: "Add 'import matplotlib.pyplot as plt' at the top of the file.",
      });
    }
    if (!hasSnsImport && /\bsns\./.test(content)) {
      findings.push({
        filePath,
        severity: 'error',
        title: "Reference to 'sns' without importing seaborn",
        cause: "Code uses 'sns.*' without importing seaborn.",
        suggestion: "Add 'import seaborn as sns' at the top of the file.",
      });
    }

    lines.forEach((line, idx) => {
      if (/\.(fit_transform)\s*\([^)]*(X_test|x_test|X_val|x_val|test_df|val_df)/i.test(line)) {
        findings.push({
          filePath,
          line: idx + 1,
          severity: 'warning',
          title: 'Potential ML data leakage (fit_transform on test/val split)',
          cause: 'Calling fit_transform() on validation or test data learns statistics from holdout data.',
          suggestion: 'Use fit_transform() only on training data, then call transform() on validation/test data.',
        });
      }
      if (/train_test_split\s*\(/.test(line) && !/random_state\s*=/.test(line)) {
        findings.push({
          filePath,
          line: idx + 1,
          severity: 'info',
          title: 'train_test_split without random_state',
          cause: 'Results will vary across runs without a fixed seed.',
          suggestion: 'Pass random_state=42 for reproducible train/test splits.',
        });
      }
      if (/^\s*[^\s#]+\[[^\]]+\]\[[^\]]+\]\s*=/.test(line) && !/\.loc\[/.test(line)) {
        findings.push({
          filePath,
          line: idx + 1,
          severity: 'warning',
          title: 'Possible Pandas chained assignment',
          cause: 'Chained indexing assignment can trigger SettingWithCopyWarning and fail to mutate the DataFrame.',
          suggestion: 'Prefer df.loc[row_indexer, col_name] = value.',
        });
      }
      if (/\t/.test(line)) {
        findings.push({
          filePath,
          line: idx + 1,
          severity: 'warning',
          title: 'Tab character found in Python indentation',
          cause: 'Mixing tabs and spaces causes TabError in Python 3.',
          suggestion: 'Use 4 spaces consistently for indentation.',
        });
      }
    });
  }

  return findings;
}
