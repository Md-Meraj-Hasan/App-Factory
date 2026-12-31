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

// XML android:onClick methods must contain an implementation, not just a valid signature.
// This deliberately blocks only empty or comment-only brace bodies; it does not claim
// that a non-empty body proves the feature works at runtime.
const hasNonEmptyHandlerBody = (content: string, match: RegExpExecArray): boolean => {
  const open = content.indexOf('{', match.index + match[0].length);
  if (open < 0) return true; // Expression-bodied Kotlin methods are not empty brace handlers.
  let depth = 0;
  let close = -1;
  for (let index = open; index < content.length; index += 1) {
    if (content[index] === '{') depth += 1;
    if (content[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        close = index;
        break;
      }
    }
  }
  if (close < 0) return true; // Leave malformed bodies to the compiler/build diagnostics.
  const body = content.slice(open + 1, close)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .trim();
  return body !== '' && !/^(?:return(?:\s+Unit)?;?|Unit;?)$/.test(body);
};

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


  // Cross-file click wiring audit for XML buttons, FABs and explicitly clickable cards.
  // Inputs, switches, tabs and RecyclerViews are intentionally excluded because they use
  // different listener contracts and may be passive/data-entry controls.
  const clickTargets = new Map<string, { file: string; id: string; xmlOnClick?: string }>();
  const toBindingName = (id: string): string =>
    id.replace(/_([a-zA-Z0-9])/g, (_match, char: string) => char.toUpperCase());
  for (const file of sourceFiles.filter((item) => /(^|\/)res\/layout[^/]*\/[^/]+\.xml$/i.test(item.path))) {
    const tagPattern = /<(?:Button|ImageButton|MaterialButton|FloatingActionButton|ExtendedFloatingActionButton|com\.google\.android\.material\.button\.MaterialButton|com\.google\.android\.material\.floatingactionbutton\.ExtendedFloatingActionButton|com\.google\.android\.material\.card\.MaterialCardView)\b[^>]*>/gi;
    for (const tag of file.content.matchAll(tagPattern)) {
      const idMatch = tag[0].match(/android:id\s*=\s*["']@\+?id\/([A-Za-z0-9_]+)["']/i);
      if (!idMatch) continue;
      const isClickableCard = /MaterialCardView/i.test(tag[0]) && /android:clickable\s*=\s*["']true["']/i.test(tag[0]);
      if (/MaterialCardView/i.test(tag[0]) && !isClickableCard) continue;
      const onClickMatch = tag[0].match(/android:onClick\s*=\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/i);
      clickTargets.set(idMatch[1], { file: normalizePath(file.path), id: idMatch[1], xmlOnClick: onClickMatch?.[1] });
    }
  }
  const nativeFiles = sourceFiles.filter((file) => /\.(kt|java)$/i.test(file.path));
  for (const target of clickTargets.values()) {
    const bindingName = toBindingName(target.id);
    const bindingListener = new RegExp('\\bbinding\\s*\\.\\s*' + bindingName + '\\.setOnClickListener\\s*(?:\\(|\\{)');
    const idListener = new RegExp('R\\.id\\.' + target.id + '\\s*\\)\\s*\\.\\s*setOnClickListener\\s*(?:\\(|\\{)');
    const kotlinXmlMethod = target.xmlOnClick
      ? new RegExp('(?:^|[;{}]\\s*|\\n\\s*)(?:(public|private|protected|internal)\\s+)?fun\\s+' + target.xmlOnClick + '\\s*\\(\\s*[A-Za-z_][A-Za-z0-9_]*\\s*:\\s*(?:android\\.view\\.)?View\\??\\s*\\)', 'm')
      : null;
    const javaXmlMethod = target.xmlOnClick
      ? new RegExp('\\bpublic\\s+void\\s+' + target.xmlOnClick + '\\s*\\(\\s*(?:android\\.view\\.)?View\\s+[A-Za-z_][A-Za-z0-9_]*\\s*\\)')
      : null;
    const wired = nativeFiles.some((file) =>
      bindingListener.test(file.content) ||
      idListener.test(file.content) ||
      (kotlinXmlMethod !== null && (() => {
        const match = kotlinXmlMethod.exec(file.content);
        return match !== null && (match[1] === undefined || match[1] === 'public') && hasNonEmptyHandlerBody(file.content, match);
      })()) ||
      (javaXmlMethod !== null && (() => {
        const match = javaXmlMethod.exec(file.content);
        return match !== null && hasNonEmptyHandlerBody(file.content, match);
      })())
    );
    if (!wired) {
      add('error', target.file, `Clickable XML control "${target.id}" has no matching Kotlin/Java click listener or declared android:onClick method in the supplied source files.`);
    }
  }

  // Cross-file XML ID validation. Only enforce when matching layout resources are supplied.
  const layoutFiles = sourceFiles.filter((file) => /(^|\/)res\/layout[^/]*\/[^/]+\.xml$/i.test(file.path));
  const declaredIds = new Set<string>();
  for (const file of layoutFiles) {
    for (const match of file.content.matchAll(/android:id\s*=\s*["']@\+?id\/([A-Za-z0-9_]+)["']/g)) {
      declaredIds.add(match[1]);
    }
  }
  if (layoutFiles.length > 0) {
    for (const file of sourceFiles.filter((item) => /\.(kt|java)$/i.test(item.path))) {
      const refs = new Set<string>();
      for (const match of file.content.matchAll(/R\.id\.([A-Za-z0-9_]+)/g)) refs.add(match[1]);
      for (const match of file.content.matchAll(/binding\.([A-Za-z][A-Za-z0-9_]*)/g)) {
        if (match[1] === 'root') continue;
        const snake = match[1].replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase());
        if (!declaredIds.has(snake)) {
          add('warning', normalizePath(file.path), `ViewBinding property "${match[1]}" has no matching ID in the supplied layout files; verify all included layouts were provided.`);
        }
      }
      for (const id of refs) {
        if (!declaredIds.has(id)) {
          add('error', normalizePath(file.path), `Native view reference "${id}" has no matching ID in the supplied layout XML files.`);
        }
      }
    }
  }

  // Manifest component references should resolve to a class in the supplied Kotlin/Java sources.
  if (manifest && hasKotlinOrJava) {
    const classNames = new Set<string>();
    for (const file of sourceFiles.filter((item) => /\.(kt|java)$/i.test(item.path))) {
      for (const match of file.content.matchAll(/\bclass\s+([A-Za-z_][A-Za-z0-9_]*)/g)) classNames.add(match[1]);
      for (const match of file.content.matchAll(/\bobject\s+([A-Za-z_][A-Za-z0-9_]*)/g)) classNames.add(match[1]);
    }
    const componentPattern = /<(?:activity|activity-alias|service|receiver|provider)\b[^>]*android:name\s*=\s*["']([^"']+)["']/g;
    for (const match of manifest.content.matchAll(componentPattern)) {
      const declared = match[1].split('.').filter(Boolean).pop() || '';
      if (declared && !classNames.has(declared) && !declared.startsWith('${')) {
        add('warning', normalizePath(manifest.path), `Manifest component "${match[1]}" was not found among the supplied source classes; verify it exists in another project file.`);
      }
    }
  }

  // Library imports without any Gradle build file are surfaced for review, not blocked.
  const gradleFiles = sourceFiles.filter((file) => /(^|\/)(?:build\.gradle|build\.gradle\.kts|settings\.gradle|settings\.gradle\.kts)$/i.test(file.path));
  if (hasKotlinOrJava && gradleFiles.length === 0) {
    add('warning', '(project)', 'No Gradle build file was supplied; imported Android libraries and plugin dependencies cannot be cross-checked.');
  }

  return { valid: !findings.some((finding) => finding.severity === 'error'), findings };
}
