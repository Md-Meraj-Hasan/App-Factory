export type TokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'type'
  | 'annotation'
  | 'operator';

export interface HighlightToken {
  kind: TokenKind;
  text: string;
}

export interface FileEncodingMeta {
  hasBom: boolean;
  eol: 'LF' | 'CRLF';
  text: string;
}

export function detectEncodingAndEol(raw: string): FileEncodingMeta {
  const hasBom = raw.charCodeAt(0) === 0xfeff;
  const withoutBom = hasBom ? raw.slice(1) : raw;
  const eol: 'LF' | 'CRLF' = withoutBom.includes('\r\n') ? 'CRLF' : 'LF';
  return { hasBom, eol, text: withoutBom };
}

export function applyLineEnding(text: string, eol: 'LF' | 'CRLF'): string {
  const normalized = text.replace(/\r\n/g, '\n');
  return eol === 'CRLF' ? normalized.replace(/\n/g, '\r\n') : normalized;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const KEYWORD_MAP: Record<string, Set<string>> = {
  python: new Set([
    'def', 'class', 'import', 'from', 'as', 'return', 'if', 'elif', 'else', 'for', 'while',
    'break', 'continue', 'pass', 'try', 'except', 'finally', 'raise', 'with', 'yield', 'lambda',
    'and', 'or', 'not', 'in', 'is', 'None', 'True', 'False', 'async', 'await', 'global', 'nonlocal',
  ]),
  kotlin: new Set([
    'package', 'import', 'class', 'interface', 'object', 'data', 'sealed', 'enum', 'fun', 'val', 'var',
    'override', 'private', 'public', 'protected', 'internal', 'open', 'abstract', 'companion', 'return',
    'if', 'else', 'when', 'for', 'while', 'do', 'try', 'catch', 'finally', 'throw', 'null', 'true', 'false',
    'this', 'super', 'is', 'as', 'in', 'suspend', 'lateinit', 'const',
  ]),
  java: new Set([
    'package', 'import', 'public', 'private', 'protected', 'class', 'interface', 'enum', 'extends',
    'implements', 'static', 'final', 'abstract', 'void', 'return', 'new', 'if', 'else', 'switch', 'case',
    'for', 'while', 'do', 'try', 'catch', 'finally', 'throw', 'throws', 'null', 'true', 'false', 'this',
    'super', 'boolean', 'int', 'long', 'double', 'float', 'byte', 'char', 'short',
  ]),
  js: new Set([
    'import', 'export', 'default', 'from', 'const', 'let', 'var', 'function', 'return', 'if', 'else',
    'switch', 'case', 'for', 'while', 'do', 'break', 'continue', 'try', 'catch', 'finally', 'throw',
    'new', 'class', 'extends', 'implements', 'interface', 'type', 'enum', 'async', 'await', 'typeof',
    'instanceof', 'in', 'of', 'null', 'undefined', 'true', 'false', 'this', 'super', 'readonly', 'as',
  ]),
  c: new Set([
    'include', 'define', 'struct', 'typedef', 'enum', 'union', 'class', 'public', 'private', 'protected',
    'virtual', 'override', 'const', 'static', 'inline', 'template', 'typename', 'namespace', 'using',
    'return', 'if', 'else', 'switch', 'case', 'for', 'while', 'do', 'break', 'continue', 'void', 'int',
    'long', 'float', 'double', 'char', 'bool', 'auto', 'nullptr', 'NULL', 'true', 'false', 'new', 'delete',
  ]),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE',
    'ALTER', 'DROP', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ON', 'GROUP', 'BY', 'ORDER', 'HAVING',
    'LIMIT', 'OFFSET', 'AS', 'AND', 'OR', 'NOT', 'NULL', 'PRIMARY', 'KEY', 'FOREIGN', 'INDEX', 'DISTINCT',
  ]),
};

function getKeywordsForLang(lang: string): Set<string> | null {
  if (lang === 'python') return KEYWORD_MAP.python;
  if (lang === 'kotlin' || lang === 'gradle') return KEYWORD_MAP.kotlin;
  if (lang === 'java') return KEYWORD_MAP.java;
  if (['javascript', 'jsx', 'typescript', 'tsx'].includes(lang)) return KEYWORD_MAP.js;
  if (['c', 'cpp', 'csharp'].includes(lang)) return KEYWORD_MAP.c;
  if (lang === 'sql') return KEYWORD_MAP.sql;
  return null;
}

/**
 * Pure TypeScript, zero-DOM syntax tokenizer safe for React rendering (no dangerouslySetInnerHTML).
 */
export function tokenizeLine(line: string, lang: string): HighlightToken[] {
  if (!line) return [];
  const tokens: HighlightToken[] = [];
  const keywords = getKeywordsForLang(lang);
  const hashComment = lang === 'python' || lang === 'shell' || lang === 'yaml' || lang === 'toml' || lang === 'ini';
  const dashComment = lang === 'sql';
  const isMarkup = lang === 'xml' || lang === 'html';

  let i = 0;
  const n = line.length;

  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) prev.text += text;
    else tokens.push({ kind, text });
  };

  while (i < n) {
    const ch = line[i];
    const next = line[i + 1];

    // Comments
    if (hashComment && ch === '#') {
      push('comment', line.slice(i));
      break;
    }
    if (dashComment && ch === '-' && next === '-') {
      push('comment', line.slice(i));
      break;
    }
    if (!hashComment && !isMarkup && ch === '/' && next === '/') {
      push('comment', line.slice(i));
      break;
    }
    if (isMarkup && line.startsWith('<!--', i)) {
      const endIdx = line.indexOf('-->', i + 4);
      const sliceEnd = endIdx === -1 ? n : endIdx + 3;
      push('comment', line.slice(i, sliceEnd));
      i = sliceEnd;
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < n) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j++;
          break;
        }
        j++;
      }
      push('string', line.slice(i, j));
      i = j;
      continue;
    }

    // Markup tags
    if (isMarkup && ch === '<') {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_:/!-]/.test(line[j])) j++;
      push('keyword', line.slice(i, j));
      i = j;
      continue;
    }

    // Annotations / decorators
    if (ch === '@' && /[A-Za-z_]/.test(next || '')) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(line[j])) j++;
      push('annotation', line.slice(i, j));
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < n && /[0-9._xXa-fA-FLf]/.test(line[j])) j++;
      push('number', line.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers & keywords
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (keywords && (keywords.has(word) || (lang === 'sql' && keywords.has(word.toUpperCase())))) {
        push('keyword', word);
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && lang !== 'sql') {
        push('type', word);
      } else {
        push('plain', word);
      }
      i = j;
      continue;
    }

    // Operators & punctuation
    if (/[=+\-*/%<>!&|?:;.,()[\]{}]/.test(ch)) {
      push('operator', ch);
      i++;
      continue;
    }

    push('plain', ch);
    i++;
  }

  return tokens;
}

export interface SearchMatch {
  start: number;
  end: number;
  line: number;
}

export function findSearchMatches(
  text: string,
  query: string,
  caseSensitive = false
): SearchMatch[] {
  if (!query) return [];
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: SearchMatch[] = [];
  let idx = 0;
  let line = 1;
  let lastScan = 0;
  while (idx <= haystack.length - needle.length && matches.length < 2000) {
    const found = haystack.indexOf(needle, idx);
    if (found === -1) break;
    for (let k = lastScan; k < found; k++) {
      if (text.charCodeAt(k) === 10) line++;
    }
    lastScan = found;
    matches.push({ start: found, end: found + needle.length, line });
    idx = found + Math.max(1, needle.length);
  }
  return matches;
}

export function replaceAllMatches(
  text: string,
  query: string,
  replacement: string,
  caseSensitive = false
): { updated: string; count: number } {
  if (!query) return { updated: text, count: 0 };
  const matches = findSearchMatches(text, query, caseSensitive);
  if (matches.length === 0) return { updated: text, count: 0 };
  let out = '';
  let cursor = 0;
  for (const m of matches) {
    out += text.slice(cursor, m.start) + replacement;
    cursor = m.end;
  }
  out += text.slice(cursor);
  return { updated: out, count: matches.length };
}

/**
 * Deterministic, safe code formatter:
 * - Pretty-prints valid JSON with 2-space indent
 * - Normalizes trailing whitespace and collapses excessive blank lines (>2) for source files
 * - Preserves file semantics without risking broken AST rewrites on Kotlin/Python/XML
 */
export function formatCodeSafe(
  content: string,
  lang: string
): { formatted: string; changed: boolean; mode: 'json-pretty' | 'whitespace-clean' | 'unchanged' } {
  const normalized = content.replace(/\r\n/g, '\n');
  if (lang === 'json' && normalized.trim().length > 0) {
    try {
      const parsed = JSON.parse(normalized);
      const pretty = `${JSON.stringify(parsed, null, 2)}\n`;
      return {
        formatted: pretty,
        changed: pretty !== normalized,
        mode: pretty !== normalized ? 'json-pretty' : 'unchanged',
      };
    } catch {
      return { formatted: normalized, changed: false, mode: 'unchanged' };
    }
  }

  const lines = normalized.split('\n').map((l) => l.replace(/[ \t]+$/, ''));
  const collapsed: string[] = [];
  let blankStreak = 0;
  for (const line of lines) {
    if (line.length === 0) {
      blankStreak++;
      if (blankStreak <= 2) collapsed.push(line);
    } else {
      blankStreak = 0;
      collapsed.push(line);
    }
  }
  const formatted = collapsed.join('\n');
  return {
    formatted,
    changed: formatted !== normalized,
    mode: formatted !== normalized ? 'whitespace-clean' : 'unchanged',
  };
}

export interface ProjectSearchHit {
  filePath: string;
  line: number;
  snippet: string;
}

export function searchAcrossFiles(
  files: Array<{ path: string; content: string }>,
  query: string,
  caseSensitive = false,
  maxHits = 80
): ProjectSearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const needle = caseSensitive ? q : q.toLowerCase();
  const hits: ProjectSearchHit[] = [];

  for (const file of files) {
    if (hits.length >= maxHits) break;
    const lines = file.content.replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
      if (hay.includes(needle)) {
        hits.push({
          filePath: file.path,
          line: i + 1,
          snippet: lines[i].trim().slice(0, 140),
        });
        if (hits.length >= maxHits) break;
      }
    }
  }

  return hits;
}
