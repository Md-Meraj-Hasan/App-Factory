/**
 * Static source audit for AI-generated Android file patches.
 * Findings are heuristic: this can catch obvious placeholders and wiring gaps,
 * but cannot compile or execute Android code.
 */
export type SourceAuditFinding = {
  severity: 'error' | 'warning';
  file: string;
  message: string;
};

export type SourceAuditResult = {
  valid: boolean;
  findings: SourceAuditFinding[];
};

type SourceFile = { path: string; content: string };

const normalizePath = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\\/g, '/').trim() : '';

const isAndroidSource = (path: string): boolean =>
  /\.(kt|java|xml|gradle|kts|properties)$/i.test(path);

export function auditAndroidSourceFiles(files: SourceFile[]): SourceAuditResult {
  const findings: SourceAuditFinding[] = [];
  const add = (severity: SourceAuditFinding['severity'], file: string, message: string) =>
    findings.push({ severity, file, message });

  const safeFiles = files.filter((file) => normalizePath(file.path) && typeof file.content === 'string');
  const sourceFiles = safeFiles.filter((file) => isAndroidSource(file.path));
  if (safeFiles.length === 0) {
    return { valid: true, findings: [] };
  }
  if (sourceFiles.length === 0) {
    add('warning', '(project)', 'No Kotlin, Java, XML, or Gradle source file was supplied for native source audit.');
  }

  const allText = sourceFiles.map((file) => file.content).join('\n');
  const manifest = sourceFiles.find((file) => /(^|\/)AndroidManifest\.xml$/i.test(file.path));
  const hasKotlinOrJava = sourceFiles.some((file) => /\.(kt|java)$/i.test(file.path));
  const hasLayoutXml = sourceFiles.some((file) => /(^|\/)res\/layout[^/]*\/[^/]+\.xml$/i.test(file.path));

  for (const file of sourceFiles) {
    const path = normalizePath(file.path);
    const content = file.content;
    const lower = content.toLowerCase();

    if (/\b(TODO|FIXME|IMPLEMENT ME|COMING SOON|NOT IMPLEMENTED|PLACEHOLDER)\b/i.test(content)) {
      add('error', path, 'Unfinished TODO/FIXME/placeholder marker exists in generated source.');
    }
    if (/setOnClickListener\s*\{\s*\}/.test(content) || /setOnClickListener\s*\(\s*\{\s*\}\s*\)/.test(content)) {
      add('error', path, 'An empty click listener is present; the visible control has no operation.');
    }
    if (/onClick\s*=\s*\{\s*\}/.test(content) || /onClick\s*\(\s*\)\s*\{\s*\}/.test(content)) {
      add('error', path, 'An empty onClick handler is present.');
    }
    if (/Toast\.makeText\([^;]*(?:success|saved|exported|completed)[^;]*\)\s*;?\s*$/im.test(content) &&
        !/(write|insert|update|export|save|commit)To(?:File|Uri|Database)|openOutputStream|FileOutputStream|ContentResolver/i.test(content)) {
      add('warning', path, 'Success messaging appears without an obvious persistence/export operation in this file; verify the real result is produced.');
    }
    if (/ProgressBar|progress\s*=/.test(content) && /Thread\.sleep|delay\s*\(/.test(content) &&
        !/(download|upload|export|import|encode|decode|process|transcod|workmanager)/i.test(content)) {
      add('warning', path, 'Progress may be simulated with a delay; verify it reflects real work.');
    }
    if (/\b(allowBackup\s*=\s*"true")/i.test(content) && /password|token|secret|credential/i.test(content)) {
      add('warning', path, 'Manifest enables backup while sensitive credential-like data is referenced; review backup/data-extraction rules.');
    }
    if (/\.xml$/i.test(path) && /<\s*(?:Button|ImageButton|MaterialButton)\b/i.test(content) &&
        !/android:id\s*=/.test(content)) {
      add('warning', path, 'A clickable XML control has no android:id, so it may not be addressable from native code.');
    }
    if (/\.(kt|java)$/i.test(path) && /findViewById\s*\(\s*R\.id\./.test(content) && !/R\.id\./.test(content)) {
      add('warning', path, 'Native code references view IDs; verify each referenced ID exists in the supplied layout resources.');
    }
    if (/\b(?:fake|mock|dummy)\s+(?:data|result|progress|playback|export|file)\b/i.test(lower)) {
      add('error', path, 'Generated source explicitly describes fake/mock/dummy app behavior.');
    }
  }

  if (hasKotlinOrJava && !manifest) {
    add('warning', '(project)', 'Native source was supplied without AndroidManifest.xml; verify activities, services, providers and permissions are declared.');
  }
  if (hasKotlinOrJava && !hasLayoutXml) {
    add('warning', '(project)', 'Native source was supplied without res/layout XML; verify the project intentionally uses Compose or programmatic UI.');
  }

  if (manifest) {
    const content = manifest.content;
    if (!/<manifest\b/i.test(content) || !/<application\b/i.test(content)) {
      add('error', normalizePath(manifest.path), 'AndroidManifest.xml is missing the manifest or application root element.');
    }
    if (/android:name\s*=\s*"android\.permission\.READ_MEDIA_(?:AUDIO|VIDEO|IMAGES)"/.test(content) &&
        !/android:exported\s*=/.test(content)) {
      add('warning', normalizePath(manifest.path), 'Review android:exported on every activity, service and receiver with an intent-filter.');
    }
  }

  return { valid: !findings.some((finding) => finding.severity === 'error'), findings };
}
