export interface AndroidPatchInput { path: string; content: string }
export interface AndroidPatchValidation {
  accepted: boolean;
  status: 'accepted' | 'review_required' | 'blocked';
  checkedCount: number;
  findings: Array<{ severity: 'warning' | 'error'; file: string; code: string; message: string }>;
}
export function validateAndroidPatches(patches: AndroidPatchInput[], existingFiles: AndroidPatchInput[] = []): AndroidPatchValidation {
  const findings: AndroidPatchValidation['findings'] = [];
  const existing = new Map(existingFiles.map((file) => [normalize(file.path), file.content]));
  const seen = new Set<string>();
  for (const patch of patches) {
    if (!patch || typeof patch.path !== 'string' || typeof patch.content !== 'string') {
      findings.push({ severity: 'error', file: '(invalid patch)', code: 'invalid_patch_shape', message: 'Each patch must contain a string project-relative path and string file content.' });
      continue;
    }
    const file = normalize(patch.path);
    if (!isSafeRelativePath(patch.path)) {
      findings.push({ severity: 'error', file: file || '(invalid path)', code: 'unsafe_patch_path', message: 'Patch path must be a safe project-relative path without absolute prefixes, parent traversal, or empty segments.' });
      continue;
    }
    if (seen.has(file)) { findings.push({ severity: 'error', file, code: 'duplicate_patch', message: 'The same file is patched more than once; merge changes into one complete file.' }); continue; }
    seen.add(file);
    const content = patch.content;
    if (!content.trim()) { findings.push({ severity: 'error', file, code: 'empty_patch', message: 'The replacement file is empty.' }); continue; }
    const previous = existing.get(file);
    if (previous === undefined) continue;
    if (content.trim() === previous.trim()) { findings.push({ severity: 'warning', file, code: 'unchanged_patch', message: 'The patch is identical to the supplied source; it does not demonstrate a fix.' }); continue; }
    const removed = findRemovedPublicDeclarations(previous, content);
    if (removed.length) findings.push({ severity: 'warning', file, code: 'removed_declaration', message: `Replacement removes existing public declarations: ${removed.slice(0, 8).join(', ')}${removed.length > 8 ? ', …' : ''}. Review whether these features or APIs were unintentionally deleted.` });
    const oldSize = previous.trim().length, newSize = content.trim().length;
    if (oldSize >= 500 && newSize < oldSize * 0.25) { findings.push({ severity: 'error', file, code: 'destructive_shrink', message: `Replacement removes more than 75% of supplied source (${oldSize} to ${newSize} characters); refusing a likely source wipe.` }); continue; }
    if (oldSize >= 500 && newSize < oldSize * 0.5) findings.push({ severity: 'warning', file, code: 'large_shrink', message: 'Replacement removes more than half of supplied source; verify existing features were preserved.' });
  }
  const errors = findings.some((item) => item.severity === 'error'), warnings = findings.some((item) => item.severity === 'warning');
  return { accepted: !errors, status: errors ? 'blocked' : warnings ? 'review_required' : 'accepted', checkedCount: patches.length, findings };
}
function normalize(value: string): string { return value.replace(/\\/g, '/').replace(/^\.\//, '').trim().toLowerCase(); }
function isSafeRelativePath(value: string): boolean {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) return false;
  const path = value.trim().replace(/\\/g, '/');
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.startsWith('~')) return false;
  const segments = path.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

function findRemovedPublicDeclarations(previous: string, replacement: string): string[] {
  const stripComments = (source: string) => source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^[ \t]*\/\/.*$/gm, ' ');
  const declarationPatterns = [
    /^[ \t]*(?:(?:public|protected|internal|private|abstract|final|open|sealed|data)\s+)*(?:class|interface|object|enum\s+class)\s+([A-Za-z_$][\w$]*)/gm,
    /^[ \t]*(?:(?:public|protected|internal|override|open|suspend|inline|final|abstract)\s+)*fun\s+(?:<[^>]+>\s*)?([A-Za-z_$][\w$]*)\s*\(/gm,
    /^[ \t]*(?:public|protected)\s+(?:(?:static|final|abstract|synchronized)\s+)*[\w$<>?,.\[\]]+\s+([A-Za-z_$][\w$]*)\s*\(/gm
  ];
  const collect = (source: string) => {
    const clean = stripComments(source), names = new Set<string>();
    for (const pattern of declarationPatterns) {
      for (const match of clean.matchAll(pattern)) if (match[1]) names.add(match[0].trim().replace(/\s+/g, ' ').slice(0, 180));
    }
    return names;
  };
  const next = collect(replacement);
  return [...collect(previous)].filter((declaration) => !next.has(declaration));
}
