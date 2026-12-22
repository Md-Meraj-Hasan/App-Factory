import React, { useMemo } from 'react';
import { tokenizeLine, TokenKind } from '../../services/codeHighlight';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES } from '../../ui/designTokens';

/**
 * Pure-React token colors calibrated for both Light and Dark editor canvases.
 */
export const SYNTAX_TOKEN_CLASSES: Record<TokenKind, string> = {
  plain: 'text-slate-800 dark:text-[#e2e8f0]',
  keyword: 'text-violet-700 dark:text-violet-300 font-medium',
  string: 'text-emerald-700 dark:text-emerald-300',
  comment: 'text-slate-400 dark:text-[#6b7280] italic',
  number: 'text-amber-700 dark:text-amber-300',
  type: 'text-sky-700 dark:text-sky-300',
  annotation: 'text-teal-700 dark:text-teal-300',
  operator: 'text-slate-500 dark:text-[#9ca3af]',
};

export type UniversalFileCategory =
  | 'markdown'
  | 'code'
  | 'json'
  | 'log'
  | 'text'
  | 'image'
  | 'unsupported-binary';

const BINARY_EXTENSIONS = new Set([
  'apk', 'aab', 'dex', 'so', 'jar', 'zip', 'tar', 'gz', '7z', 'pdf',
  'mp3', 'wav', 'ogg', 'flac', 'mp4', 'mov', 'avi', 'mkv', 'gguf', 'bin', 'exe', 'keystore', 'jks',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico']);

export function classifyFileType(filePath: string, language?: string): UniversalFileCategory {
  const lower = filePath.toLowerCase();
  const ext = lower.includes('.') ? lower.split('.').pop() || '' : '';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (BINARY_EXTENSIONS.has(ext)) return 'unsupported-binary';
  if (ext === 'log' || lower.includes('build-log') || lower.includes('gradle-build') || lower.includes('logcat')) {
    return 'log';
  }
  if (ext === 'md' || ext === 'markdown' || language === 'markdown') return 'markdown';
  if (ext === 'json' || language === 'json') return 'json';
  if (ext === 'txt' || ext === 'csv' || language === 'plaintext') return 'text';
  return 'code';
}

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(text.slice(last, match.index));
    }
    const token = match[0];
    if (token.startsWith('`')) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#252a36] font-mono text-[0.88em] text-slate-800 dark:text-[#e2e8f0]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**')) {
      parts.push(<strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-slate-900 dark:text-white">{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('~~')) {
      parts.push(<del key={`${keyPrefix}-s-${idx++}`} className="opacity-70">{token.slice(2, -2)}</del>);
    } else if (token.startsWith('*')) {
      parts.push(<em key={`${keyPrefix}-i-${idx++}`}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m) {
        const href = m[2];
        const safe = /^https?:\/\//i.test(href) || href.startsWith('#');
        if (safe) {
          parts.push(
            <a
              key={`${keyPrefix}-a-${idx++}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-teal-700 dark:text-teal-400 underline underline-offset-2 hover:opacity-80"
            >
              {m[1]}
            </a>
          );
        } else {
          parts.push(m[1]);
        }
      } else {
        parts.push(token);
      }
    }
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

interface MarkdownBlocksProps {
  content: string;
  onCopyCode?: (code: string) => void;
  onOpenCode?: (code: string, lang: string) => void;
}

export const SafeMarkdownRenderer: React.FC<MarkdownBlocksProps> = ({
  content,
  onCopyCode,
  onOpenCode,
}) => {
  const CopyIcon = ACTION_ICONS.copy;
  const CodeIcon = ACTION_ICONS.codeFile;

  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const out: Array<
      | { kind: 'code'; lang: string; code: string }
      | { kind: 'heading'; level: number; text: string }
      | { kind: 'hr' }
      | { kind: 'quote'; lines: string[] }
      | { kind: 'list'; ordered: boolean; items: string[] }
      | { kind: 'table'; headers: string[]; rows: string[][] }
      | { kind: 'paragraph'; text: string }
    > = [];

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      if (line.trim().startsWith('```')) {
        const lang = line.trim().slice(3).trim() || 'plaintext';
        const buf: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          buf.push(lines[i]);
          i++;
        }
        i++; // skip closing fence
        out.push({ kind: 'code', lang, code: buf.join('\n') });
        continue;
      }

      if (!line.trim()) {
        i++;
        continue;
      }

      if (/^---+$/.test(line.trim())) {
        out.push({ kind: 'hr' });
        i++;
        continue;
      }

      const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
      if (hMatch) {
        out.push({ kind: 'heading', level: hMatch[1].length, text: hMatch[2] });
        i++;
        continue;
      }

      if (line.trim().startsWith('>')) {
        const qLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        out.push({ kind: 'quote', lines: qLines });
        continue;
      }

      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\|?\s*[-:]+(?:\s*\|\s*[-:]+)+\s*\|?$/.test(lines[i + 1].trim())
      ) {
        const splitRow = (row: string) =>
          row
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        const headers = splitRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(splitRow(lines[i]));
          i++;
        }
        out.push({ kind: 'table', headers, rows });
        continue;
      }

      const ulMatch = line.match(/^\s*[-*]\s+(.*)$/);
      if (ulMatch) {
        const items: string[] = [];
        while (i < lines.length) {
          const m = lines[i].match(/^\s*[-*]\s+(.*)$/);
          if (!m) break;
          items.push(m[1]);
          i++;
        }
        out.push({ kind: 'list', ordered: false, items });
        continue;
      }

      const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
      if (olMatch) {
        const items: string[] = [];
        while (i < lines.length) {
          const m = lines[i].match(/^\s*\d+\.\s+(.*)$/);
          if (!m) break;
          items.push(m[1]);
          i++;
        }
        out.push({ kind: 'list', ordered: true, items });
        continue;
      }

      const pLines: string[] = [line];
      i++;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !lines[i].match(/^(#{1,4})\s+/) &&
        !lines[i].match(/^\s*[-*]\s+/) &&
        !lines[i].match(/^\s*\d+\.\s+/) &&
        !lines[i].trim().startsWith('>')
      ) {
        pLines.push(lines[i]);
        i++;
      }
      out.push({ kind: 'paragraph', text: pLines.join('\n') });
    }
    return out;
  }, [content]);

  return (
    <div className="space-y-3 text-[14.5px] leading-[1.68] text-slate-800 dark:text-[#e2e5ec]">
      {blocks.map((block, idx) => {
        if (block.kind === 'heading') {
          const cls =
            block.level === 1
              ? 'text-xl font-semibold text-slate-900 dark:text-white pt-2'
              : block.level === 2
                ? 'text-lg font-semibold text-slate-900 dark:text-white pt-1.5'
                : 'text-sm font-semibold text-slate-900 dark:text-white pt-1';
          return (
            <div key={idx} className={cls}>
              {renderInlineMarkdown(block.text, `h-${idx}`)}
            </div>
          );
        }
        if (block.kind === 'hr') {
          return <hr key={idx} className="border-slate-200 dark:border-[#2a2f3b] my-3" />;
        }
        if (block.kind === 'quote') {
          return (
            <div
              key={idx}
              className="rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#1e222b] px-4 py-2.5 text-slate-600 dark:text-[#b4bac6] italic"
            >
              {block.lines.map((l, li) => (
                <p key={li}>{renderInlineMarkdown(l, `q-${idx}-${li}`)}</p>
              ))}
            </div>
          );
        }
        if (block.kind === 'list') {
          const Tag = block.ordered ? 'ol' : 'ul';
          return (
            <Tag
              key={idx}
              className={`pl-5 space-y-1 ${block.ordered ? 'list-decimal' : 'list-disc'}`}
            >
              {block.items.map((item, ii) => (
                <li key={ii}>{renderInlineMarkdown(item, `l-${idx}-${ii}`)}</li>
              ))}
            </Tag>
          );
        }
        if (block.kind === 'table') {
          return (
            <div key={idx} className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#2a2f3b]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 dark:bg-[#20242d]">
                  <tr>
                    {block.headers.map((h, hi) => (
                      <th key={hi} className="px-3 py-2 font-semibold text-slate-800 dark:text-[#eceef2] border-b border-slate-200 dark:border-[#2a2f3b]">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((r, ri) => (
                    <tr key={ri} className="border-b last:border-0 border-slate-200 dark:border-[#2a2f3b]">
                      {r.map((cell, ci) => (
                        <td key={ci} className="px-3 py-2 text-slate-700 dark:text-[#b4bac6]">
                          {renderInlineMarkdown(cell, `t-${idx}-${ri}-${ci}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.kind === 'code') {
          const codeLines = block.code.split('\n');
          return (
            <div
              key={idx}
              className="rounded-xl overflow-hidden border border-slate-200 dark:border-[#2a2f3b] bg-[#f8fafc] dark:bg-[#0b0d12]"
            >
              <div className="flex items-center justify-between px-3 py-1.5 bg-slate-100 dark:bg-[#171a22] border-b border-slate-200 dark:border-[#2a2f3b] text-[11px] text-slate-600 dark:text-[#9ca3af]">
                <span className="font-mono lowercase">{block.lang}</span>
                <div className="flex items-center gap-1.5">
                  {onOpenCode && (
                    <button
                      type="button"
                      onClick={() => onOpenCode(block.code, block.lang)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-200 dark:hover:bg-[#252a36] cursor-pointer"
                    >
                      <CodeIcon className={ICON_SIZES.xs} />
                      <span>Open</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(block.code).catch(() => undefined);
                      onCopyCode?.(block.code);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded hover:bg-slate-200 dark:hover:bg-[#252a36] cursor-pointer"
                  >
                    <CopyIcon className={ICON_SIZES.xs} />
                    <span>Copy code</span>
                  </button>
                </div>
              </div>
              <pre className="p-3.5 overflow-x-auto font-mono text-[12px] leading-[1.6] m-0">
                {codeLines.map((cl, li) => (
                  <div key={li} className="min-h-[19px]">
                    {tokenizeLine(cl, block.lang).map((t, ti) => (
                      <span key={ti} className={SYNTAX_TOKEN_CLASSES[t.kind]}>
                        {t.text}
                      </span>
                    ))}
                  </div>
                ))}
              </pre>
            </div>
          );
        }
        return (
          <p key={idx} className="whitespace-pre-wrap break-words">
            {renderInlineMarkdown(block.text, `p-${idx}`)}
          </p>
        );
      })}
    </div>
  );
};

interface FileTypeRendererProps {
  filePath: string;
  content: string;
  language: string;
  category: UniversalFileCategory;
  wordWrap: boolean;
  showLineNumbers: boolean;
  highlightSyntax: boolean;
  imageUrl?: string | null;
  errorLines?: Map<number, 'error' | 'warning' | 'info'>;
  onCopyCode?: (code: string) => void;
}

export const FileTypeRenderer: React.FC<FileTypeRendererProps> = ({
  filePath,
  content,
  language,
  category,
  wordWrap,
  showLineNumbers,
  highlightSyntax,
  imageUrl,
  errorLines,
  onCopyCode,
}) => {
  const FileIcon = ACTION_ICONS.file;

  if (category === 'image') {
    return (
      <div className="p-6 flex flex-col items-center justify-center min-h-[260px] bg-slate-50 dark:bg-[#0e1016]">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={filePath}
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[520px] rounded-xl border border-slate-200 dark:border-[#2a2f3b] object-contain"
          />
        ) : (
          <div className="text-center space-y-2 text-xs text-slate-500 dark:text-[#848d9e]">
            <FileIcon className="w-8 h-8 mx-auto opacity-60" />
            <p>Image preview unavailable without a loaded image URL or local file handle.</p>
          </div>
        )}
      </div>
    );
  }

  if (category === 'unsupported-binary') {
    return (
      <div className="p-8 flex flex-col items-center justify-center min-h-[220px] text-center space-y-2 bg-slate-50 dark:bg-[#0e1016]">
        <FileIcon className="w-8 h-8 text-slate-400" />
        <div className="text-sm font-medium text-slate-800 dark:text-[#eceef2]">
          Binary format preview not supported
        </div>
        <p className="text-xs text-slate-500 dark:text-[#848d9e] max-w-md">
          {filePath} is a binary asset. Use Download or Save As to open it with an external viewer.
        </p>
      </div>
    );
  }

  if (category === 'markdown') {
    return (
      <div className="p-5 sm:p-7 max-w-[820px] mx-auto">
        <SafeMarkdownRenderer content={content} onCopyCode={onCopyCode} />
      </div>
    );
  }

  const displayContent = (() => {
    if (category === 'json') {
      try {
        return JSON.stringify(JSON.parse(content), null, 2);
      } catch {
        return content;
      }
    }
    return content;
  })();

  const lines = displayContent.split('\n');

  if (category === 'log') {
    return (
      <div className="font-mono text-[12px] leading-[20px] bg-slate-50 dark:bg-[#0e1016] overflow-auto">
        {lines.map((line, i) => {
          const isErr = /\b(error|exception|fatal|failed|unresolved reference|e:)\b/i.test(line);
          const isWarn = !isErr && /\b(warn|warning|deprecated|w:)\b/i.test(line);
          return (
            <div
              key={i}
              className={`flex ${
                isErr
                  ? 'bg-red-500/10 text-red-700 dark:text-red-300'
                  : isWarn
                    ? 'bg-amber-500/10 text-amber-800 dark:text-amber-300'
                    : 'text-slate-800 dark:text-[#d1d5db]'
              }`}
            >
              {showLineNumbers && (
                <span className="select-none shrink-0 w-12 px-2 py-0.5 text-right text-slate-400 dark:text-[#5c6475] border-r border-slate-200 dark:border-[#20242e] tabular-nums">
                  {i + 1}
                </span>
              )}
              <span className={`px-3 py-0.5 flex-1 min-w-0 ${wordWrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}`}>
                {line || ' '}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="font-mono text-[12.5px] leading-[21px] bg-slate-50 dark:bg-[#0e1016] overflow-auto">
      {lines.map((line, i) => {
        const sev = errorLines?.get(i + 1);
        return (
          <div
            key={i}
            className={`flex ${
              sev === 'error'
                ? 'bg-red-500/10'
                : sev === 'warning'
                  ? 'bg-amber-500/10'
                  : ''
            }`}
          >
            {showLineNumbers && (
              <span
                className={`select-none shrink-0 w-12 px-2 text-right border-r border-slate-200 dark:border-[#20242e] tabular-nums ${
                  sev === 'error'
                    ? 'text-red-600 dark:text-red-400 font-semibold'
                    : sev === 'warning'
                      ? 'text-amber-600 dark:text-amber-400 font-semibold'
                      : 'text-slate-400 dark:text-[#5c6475]'
                }`}
              >
                {i + 1}
              </span>
            )}
            <span
              className={`px-3 flex-1 min-w-0 ${
                wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
              }`}
            >
              {highlightSyntax
                ? tokenizeLine(line, language).map((t, ti) => (
                    <span key={ti} className={SYNTAX_TOKEN_CLASSES[t.kind]}>
                      {t.text}
                    </span>
                  ))
                : <span className="text-slate-800 dark:text-[#e2e8f0]">{line || ' '}</span>}
              {!line && ' '}
            </span>
          </div>
        );
      })}
    </div>
  );
};
