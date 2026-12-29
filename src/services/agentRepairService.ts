import { isSafeRelativePath, normalizeRelativePath } from './workspaceDiff';

export type AccessGrant = 'GRANTED' | 'DENIED';
export type AvailabilityState = 'AVAILABLE' | 'UNAVAILABLE';
export type StepOutcome = 'SUCCESS' | 'FAILED' | 'NOT RUN';
export type VerificationOutcome = 'PASS' | 'FAIL' | 'NOT RUN';
export type FinalBuildOutcome = 'SUCCESS' | 'FAILED' | 'NOT VERIFIED';

export interface MissingPermissionInfo {
  permission: string;
  reason: string;
  howToGrant: string;
}

export interface AgentAccessReport {
  storageMode: 'saf' | 'fs-handle' | 'project-overrides' | 'memory-readonly' | 'none';
  storageModeLabel: string;
  readAccess: AccessGrant;
  writeAccess: AccessGrant;
  projectAccess: AvailabilityState;
  logAccess: AvailabilityState;
  sourceModification: StepOutcome;
  fileSaveVerification: VerificationOutcome;
  buildRepair: VerificationOutcome;
  finalBuild: FinalBuildOutcome;
  missingPermissions: MissingPermissionInfo[];
}

export function evaluateWorkspaceAccessStatus(params: {
  storageMode: AgentAccessReport['storageMode'];
  hasFiles: boolean;
  canWrite: boolean;
  safRevoked?: boolean;
  hasLogSource: boolean;
  logAccessReason?: string;
  sourceModification?: StepOutcome;
  fileSaveVerification?: VerificationOutcome;
  buildRepair?: VerificationOutcome;
  finalBuild?: FinalBuildOutcome;
}): AgentAccessReport {
  const missing: MissingPermissionInfo[] = [];
  const readGranted = params.hasFiles && !params.safRevoked && params.storageMode !== 'none';
  const writeGranted = readGranted && params.canWrite && params.storageMode !== 'memory-readonly';

  if (params.safRevoked) {
    missing.push({
      permission: 'Android SAF Persistable Folder Permission (Revoked/Expired)',
      reason: 'The previously granted folder URI is no longer accessible for reading or writing.',
      howToGrant: 'Tap Open Folder and re-select the project folder (Internal Storage or SD card) to re-grant persistable access.',
    });
  } else if (!params.hasFiles || params.storageMode === 'none') {
    missing.push({
      permission: 'Project Folder Access',
      reason: 'No project folder or workspace files are currently loaded for inspection.',
      howToGrant: 'Open a folder via Android SAF, Browser Directory Picker, or load a generated project.',
    });
  }

  if (readGranted && !writeGranted) {
    if (params.storageMode === 'memory-readonly') {
      missing.push({
        permission: 'Direct Disk Write Access',
        reason: 'Files were imported as a browser memory copy; edits will not persist directly to disk.',
        howToGrant: 'Use Chrome/Edge Folder Picker (read/write), Android SAF inside the APK, or Export ZIP after editing.',
      });
    } else {
      missing.push({
        permission: 'Folder Write Permission',
        reason: 'The active folder handle or SAF URI does not allow writing changes.',
        howToGrant: 'Re-open the folder and approve Read & Write permission when prompted.',
      });
    }
  }

  if (!params.hasLogSource) {
    missing.push({
      permission: 'Build / Diagnostic Log Source',
      reason: params.logAccessReason || 'No live CI log, native build log, or pasted error log is connected yet.',
      howToGrant: 'Paste a Gradle/Kotlin/Java/API error log, fetch native APK logs, or connect GitHub OAuth to pull GitHub Actions logs.',
    });
  }

  const labelMap: Record<AgentAccessReport['storageMode'], string> = {
    saf: 'Android SAF Folder (Persistable)',
    'fs-handle': 'Browser Read/Write Directory Handle',
    'project-overrides': 'Project File Overrides (In-App Project Store)',
    'memory-readonly': 'Read-Only Memory Import (Export ZIP to Save)',
    none: 'No Project Connected',
  };

  return {
    storageMode: params.storageMode,
    storageModeLabel: labelMap[params.storageMode],
    readAccess: readGranted ? 'GRANTED' : 'DENIED',
    writeAccess: writeGranted ? 'GRANTED' : 'DENIED',
    projectAccess: readGranted ? 'AVAILABLE' : 'UNAVAILABLE',
    logAccess: params.hasLogSource ? 'AVAILABLE' : 'UNAVAILABLE',
    sourceModification: params.sourceModification ?? 'NOT RUN',
    fileSaveVerification: params.fileSaveVerification ?? 'NOT RUN',
    buildRepair: params.buildRepair ?? 'NOT RUN',
    finalBuild: params.finalBuild ?? 'NOT VERIFIED',
    missingPermissions: missing,
  };
}

export type DiagnosticLogCategory =
  | 'kotlin-compiler'
  | 'java-compiler'
  | 'typescript-compiler'
  | 'aapt2-resource'
  | 'manifest-merger'
  | 'dependency-resolution'
  | 'gradle-build'
  | 'github-actions'
  | 'backend-server'
  | 'offline-inference'
  | 'android-crash'
  | 'unknown';

export interface ParsedDiagnosticLog {
  hasError: boolean;
  category: DiagnosticLogCategory;
  firstError: string;
  filePath: string | null;
  line: number | null;
  column: number | null;
  rootCauseHint: string;
  excerpt: string;
  rawLineCount: number;
}

export function extractErrorDigest(rawLog: string, maxChars = 10000): string {
  const normalized = (rawLog || '').replace(/\r\n/g, '\n');
  if (normalized.length <= maxChars) return normalized;
  const lines = normalized.split('\n');
  const keep = new Set<number>();
  const errRe =
    /(^\s*e:\s+|:\d+:\s*error:|FAILURE:|BUILD FAILED|What went wrong|Execution failed for task|Unresolved reference|cannot find symbol|ERROR:\s*AAPT|error:\s*resource|Android resource linking failed|Manifest merger failed|Could not resolve|Could not find|Failed to resolve|room\.schemaLocation|FATAL EXCEPTION|FAILED$)/i;
  for (let i = 0; i < lines.length; i++) {
    if (errRe.test(lines[i])) {
      for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 3); j++) {
        keep.add(j);
      }
    }
  }
  const digest = Array.from(keep)
    .sort((a, b) => a - b)
    .map((i) => lines[i])
    .join('\n')
    .trim();
  const tailBudget = Math.floor(maxChars * 0.55);
  const digestBudget = Math.max(1000, maxChars - tailBudget - 80);
  if (!digest) return normalized.slice(-maxChars);
  return `=== KEY ERROR LINES ===\n${digest.slice(0, digestBudget)}\n\n=== LOG TAIL ===\n${normalized.slice(-tailBudget)}`.slice(
    0,
    maxChars
  );
}

export function parseDiagnosticLog(rawLog: string): ParsedDiagnosticLog {
  const normalized = (rawLog || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const rawLineCount = normalized.trim() ? lines.length : 0;
  if (!normalized.trim()) {
    return {
      hasError: false,
      category: 'unknown',
      firstError: '',
      filePath: null,
      line: null,
      column: null,
      rootCauseHint: 'No log output supplied.',
      excerpt: '',
      rawLineCount: 0,
    };
  }

  const pickExcerpt = (idx: number) =>
    lines.slice(Math.max(0, idx - 2), Math.min(lines.length, idx + 4)).join('\n');

  const cleanFilePath = (p: string): string => {
    const trimmed = p.trim().replace(/^file:\/\/\/?/i, '').replace(/\\/g, '/');
    const appMatch = trimmed.match(/(?:^|\/)(app\/src\/.+)$/);
    if (appMatch) return appMatch[1];
    const gradleMatch = trimmed.match(/(?:^|\/)((?:app\/)?(?:build|settings)\.gradle(?:\.kts)?)$/);
    if (gradleMatch) return gradleMatch[1];
    const srcMatch = trimmed.match(/(?:^|\/)(src\/.+)$/);
    if (srcMatch) return srcMatch[1];
    return trimmed.replace(/^generated-apps\/[^/]+\//i, '').replace(/^\/+/, '');
  };

  let best: { priority: number; result: ParsedDiagnosticLog } | null = null;
  const record = (priority: number, result: ParsedDiagnosticLog) => {
    if (!best || priority < best.priority) {
      best = { priority, result };
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 1) Kotlin compiler: e: file:///.../Foo.kt:12:5 Unresolved reference: bar (highest priority)
    const ktMatch = line.match(/^\s*(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+)?e:\s+(?:file:\/\/\/?)?([^\s:]+\.kts?):(\d+)(?::(\d+))?\s+(.+)$/i);
    if (ktMatch) {
      const msg = ktMatch[4].trim();
      record(1, {
        hasError: true,
        category: 'kotlin-compiler',
        firstError: msg,
        filePath: cleanFilePath(ktMatch[1]),
        line: Number(ktMatch[2]),
        column: ktMatch[3] ? Number(ktMatch[3]) : null,
        rootCauseHint: /unresolved reference/i.test(msg)
          ? 'Missing import, renamed symbol, KSP plugin mismatch, or mismatched XML view ID.'
          : 'Kotlin compilation error at the reported file and line.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 2) Java compiler: Foo.java:42: error: cannot find symbol
    const javaMatch = line.match(/^\s*(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+)?([^\s:]+\.java):(\d+):\s*error:\s*(.+)$/i);
    if (javaMatch) {
      const msg = javaMatch[3].trim();
      record(1, {
        hasError: true,
        category: 'java-compiler',
        firstError: msg,
        filePath: cleanFilePath(javaMatch[1]),
        line: Number(javaMatch[2]),
        column: null,
        rootCauseHint: /cannot find symbol/i.test(msg)
          ? 'Missing import, wrong method signature, or undeclared variable.'
          : 'Java compilation error at the reported file and line.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 3) TypeScript compiler
    const tsMatch = line.match(/^\s*([^\s(]+\.(?:ts|tsx|js|jsx))\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/i);
    if (tsMatch) {
      record(1, {
        hasError: true,
        category: 'typescript-compiler',
        firstError: `${tsMatch[4]}: ${tsMatch[5].trim()}`,
        filePath: cleanFilePath(tsMatch[1]),
        line: Number(tsMatch[2]),
        column: Number(tsMatch[3]),
        rootCauseHint: `TypeScript diagnostic ${tsMatch[4]} in ${cleanFilePath(tsMatch[1])}.`,
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    const tsAlt = line.match(/^\s*([^\s:]+\.(?:ts|tsx|js|jsx)):(\d+):(\d+)\s*-\s*error\s+(TS\d+):\s*(.+)$/i);
    if (tsAlt) {
      record(1, {
        hasError: true,
        category: 'typescript-compiler',
        filePath: cleanFilePath(tsAlt[1]),
        firstError: `${tsAlt[4]}: ${tsAlt[5].trim()}`,
        line: Number(tsAlt[2]),
        column: Number(tsAlt[3]),
        rootCauseHint: `TypeScript diagnostic ${tsAlt[4]} in ${cleanFilePath(tsAlt[1])}.`,
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 4) AAPT2 / Android resource error
    if (/ERROR:\s*AAPT:|error:\s*resource\s+\S+\s+not found|Android resource linking failed/i.test(line)) {
      const fileRef = line.match(/([^\s:]+\.xml):(\d+)/i);
      record(2, {
        hasError: true,
        category: 'aapt2-resource',
        firstError: line.trim(),
        filePath: fileRef ? cleanFilePath(fileRef[1]) : null,
        line: fileRef ? Number(fileRef[2]) : null,
        column: null,
        rootCauseHint: 'Missing or invalid Android XML resource reference (color, string, drawable, layout, or id).',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 5) Manifest merger failure
    if (/Manifest merger failed/i.test(line)) {
      record(2, {
        hasError: true,
        category: 'manifest-merger',
        firstError: line.trim(),
        filePath: 'app/src/main/AndroidManifest.xml',
        line: null,
        column: null,
        rootCauseHint: 'Conflicting or missing attribute in AndroidManifest.xml (e.g. android:exported on API 31+).',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 6) Gradle dependency resolution
    if (/Could not resolve\s+|Could not find\s+|Failed to resolve:/i.test(line)) {
      record(3, {
        hasError: true,
        category: 'dependency-resolution',
        firstError: line.trim(),
        filePath: 'app/build.gradle.kts',
        line: null,
        column: null,
        rootCauseHint: 'Missing Maven repository, invalid artifact coordinate, or network failure during dependency resolution.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 7) Gradle build.gradle.kts / script unresolved reference
    if (/Unresolved reference:\s*(ksp|room|viewBinding|compileSdk|targetSdk)/i.test(line)) {
      record(2, {
        hasError: true,
        category: 'gradle-build',
        firstError: line.trim(),
        filePath: 'app/build.gradle.kts',
        line: null,
        column: null,
        rootCauseHint: 'Gradle plugin or DSL configuration mismatch in app/build.gradle.kts.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 8) Android runtime crash / stack trace
    if (/FATAL EXCEPTION:/i.test(line)) {
      let frameFile: string | null = null;
      let frameLine: number | null = null;
      for (let j = i + 1; j < Math.min(lines.length, i + 16); j++) {
        const frame = lines[j].match(/at\s+[\w.$]+\(([\w]+\.(?:kt|java)):(\d+)\)/);
        if (frame) {
          frameFile = frame[1];
          frameLine = Number(frame[2]);
          break;
        }
      }
      record(3, {
        hasError: true,
        category: 'android-crash',
        firstError: lines[i + 1]?.trim() || line.trim(),
        filePath: frameFile,
        line: frameLine,
        column: null,
        rootCauseHint: 'Runtime exception captured in Android crash stack trace.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 9) Offline inference server errors
    if (/(?:ollama|llama\.cpp|llama-server).*(?:error|failed|not found|http\s+[45]\d\d|econnrefused|timeout)/i.test(line)) {
      record(4, {
        hasError: true,
        category: 'offline-inference',
        firstError: line.trim(),
        filePath: null,
        line: null,
        column: null,
        rootCauseHint: 'Local inference server is unreachable, returned an HTTP error, or lacks the requested model.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 10) Generic Gradle task failure (include next > cause line if present)
    if (/Execution failed for task\s+'/i.test(line)) {
      const nextCause = lines[i + 1]?.trim()?.startsWith('>') ? ` ${lines[i + 1].trim()}` : '';
      record(5, {
        hasError: true,
        category: 'gradle-build',
        firstError: `${line.trim()}${nextCause}`,
        filePath: null,
        line: null,
        column: null,
        rootCauseHint: 'Gradle task failed; inspect lines immediately above/below for the root compiler or packaging error.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 11) Backend / Node uncaught error
    if (/\b(?:TypeError|ReferenceError|SyntaxError|Error):\s+/.test(line)) {
      const nextFrame = lines[i + 1]?.match(/\(([^\s():]+\.(?:ts|tsx|js|mjs|cjs)):(\d+):(\d+)\)/);
      record(6, {
        hasError: true,
        category: 'backend-server',
        firstError: line.trim(),
        filePath: nextFrame ? cleanFilePath(nextFrame[1]) : null,
        line: nextFrame ? Number(nextFrame[2]) : null,
        column: nextFrame ? Number(nextFrame[3]) : null,
        rootCauseHint: 'Backend server or JavaScript/TypeScript runtime error.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
      continue;
    }

    // 12) GitHub Actions annotation (lowest priority — often just "Process completed with exit code 1")
    if (/^\s*##\[error\]/i.test(line)) {
      record(7, {
        hasError: true,
        category: 'github-actions',
        firstError: line.replace(/^\s*##\[error\]/i, '').trim(),
        filePath: null,
        line: null,
        column: null,
        rootCauseHint: 'GitHub Actions workflow step failed.',
        excerpt: pickExcerpt(i),
        rawLineCount,
      });
    }
  }

  if (best) return (best as { priority: number; result: ParsedDiagnosticLog }).result;

  return {
    hasError: false,
    category: 'unknown',
    firstError: '',
    filePath: null,
    line: null,
    column: null,
    rootCauseHint: 'No recognized compiler, build, server, or crash error pattern found in the supplied log.',
    excerpt: lines.slice(-10).join('\n'),
    rawLineCount,
  };
}

export function extractSurroundingCode(
  content: string,
  targetLine: number | null,
  radius = 6
): { startLine: number; endLine: number; text: string } {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  if (lines.length === 0) return { startLine: 1, endLine: 1, text: '' };
  const center = targetLine && targetLine >= 1 ? Math.min(targetLine, lines.length) : 1;
  const start = Math.max(1, center - radius);
  const end = Math.min(lines.length, center + radius);
  const formatted = lines
    .slice(start - 1, end)
    .map((line, i) => `${String(start + i).padStart(4, ' ')} | ${line}`)
    .join('\n');
  return { startLine: start, endLine: end, text: formatted };
}

export function fingerprintContent(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')}-${text.length}`;
}

export interface SelfRepairStepRecord {
  stage:
    | 'ERROR_DETECTED'
    | 'READ_LOGS'
    | 'IDENTIFY_ROOT_CAUSE'
    | 'FIND_SOURCE_FILE'
    | 'READ_RELATED_CODE'
    | 'APPLY_CODE_FIX'
    | 'SAVE_FILE'
    | 'VERIFY_SAVED_FILE'
    | 'RUN_TESTS'
    | 'READ_NEW_LOGS'
    | 'CONFIRM_FIX'
    | 'ROLLBACK';
  ok: boolean;
  detail: string;
}

export interface SelfRepairBackup {
  filePath: string;
  originalContent: string;
  fingerprint: string;
  timestamp: string;
}

export interface SelfRepairBuildResult {
  ok: boolean;
  log: string;
}

export interface SelfRepairFixProposal {
  patchedContent: string;
  summary: string;
}

export interface SelfRepairAdapter {
  canRead: () => Promise<boolean>;
  canWrite: () => Promise<boolean>;
  readFile: (relativePath: string) => Promise<{ ok: true; content: string } | { ok: false; error: string }>;
  writeFile: (relativePath: string, content: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  runBuild: () => Promise<SelfRepairBuildResult>;
  proposeFix: (ctx: {
    attempt: number;
    parsedLog: ParsedDiagnosticLog;
    fullLog: string;
    filePath: string;
    fileContent: string;
    surroundingCode: string;
  }) => Promise<{ ok: true; proposal: SelfRepairFixProposal } | { ok: false; error: string }>;
  resolveFilePath?: (reportedPath: string | null) => Promise<string | null>;
}

export interface SelfRepairReport {
  resolved: boolean;
  attemptsUsed: number;
  maxRetries: number;
  stopReason:
    | 'fixed-and-verified'
    | 'already-passing'
    | 'permission-denied'
    | 'file-not-found'
    | 'no-fix-proposed'
    | 'duplicate-patch-blocked'
    | 'unchanged-patch-blocked'
    | 'write-failed'
    | 'save-verification-failed'
    | 'retry-limit-reached';
  access: {
    readAccess: AccessGrant;
    writeAccess: AccessGrant;
    projectAccess: AvailabilityState;
    logAccess: AvailabilityState;
    sourceModification: StepOutcome;
    fileSaveVerification: VerificationOutcome;
    buildRepair: VerificationOutcome;
    finalBuild: FinalBuildOutcome;
  };
  backups: SelfRepairBackup[];
  steps: SelfRepairStepRecord[];
  finalLog: string;
  summary: string;
}

export async function restoreFromBackup(
  adapter: Pick<SelfRepairAdapter, 'readFile' | 'writeFile'>,
  backup: SelfRepairBackup
): Promise<{ ok: boolean; verified: boolean; error?: string }> {
  const w = await adapter.writeFile(backup.filePath, backup.originalContent);
  if (!w.ok) return { ok: false, verified: false, error: w.error };
  const r = await adapter.readFile(backup.filePath);
  if (!r.ok) return { ok: true, verified: false, error: r.error };
  const match = r.content === backup.originalContent;
  return { ok: true, verified: match, ...(match ? {} : { error: 'Restored file content mismatch after read-back.' }) };
}

export async function runSelfRepairLoop(
  adapter: SelfRepairAdapter,
  options?: { maxRetries?: number; initialBuild?: SelfRepairBuildResult }
): Promise<SelfRepairReport> {
  const maxRetries = Math.max(1, Math.min(options?.maxRetries ?? 3, 5));
  const steps: SelfRepairStepRecord[] = [];
  const backups: SelfRepairBackup[] = [];
  const seenPatchHashes = new Set<string>();

  let sourceModification: StepOutcome = 'NOT RUN';
  let fileSaveVerification: VerificationOutcome = 'NOT RUN';
  let buildRepair: VerificationOutcome = 'NOT RUN';
  let finalBuild: FinalBuildOutcome = 'NOT VERIFIED';

  const canRead = await adapter.canRead();
  const canWrite = await adapter.canWrite();

  if (!canRead) {
    steps.push({ stage: 'FIND_SOURCE_FILE', ok: false, detail: 'Read permission denied for project workspace.' });
    return {
      resolved: false,
      attemptsUsed: 0,
      maxRetries,
      stopReason: 'permission-denied',
      access: {
        readAccess: 'DENIED',
        writeAccess: canWrite ? 'GRANTED' : 'DENIED',
        projectAccess: 'UNAVAILABLE',
        logAccess: 'UNAVAILABLE',
        sourceModification,
        fileSaveVerification,
        buildRepair,
        finalBuild,
      },
      backups,
      steps,
      finalLog: '',
      summary: 'Cannot inspect project files because read permission is denied.',
    };
  }

  let currentBuild = options?.initialBuild ?? (await adapter.runBuild());
  steps.push({
    stage: 'READ_LOGS',
    ok: true,
    detail: `Read ${currentBuild.log.split('\n').length} line(s) from build output.`,
  });

  if (currentBuild.ok) {
    steps.push({ stage: 'CONFIRM_FIX', ok: true, detail: 'Build is already passing; no modification needed.' });
    return {
      resolved: true,
      attemptsUsed: 0,
      maxRetries,
      stopReason: 'already-passing',
      access: {
        readAccess: 'GRANTED',
        writeAccess: canWrite ? 'GRANTED' : 'DENIED',
        projectAccess: 'AVAILABLE',
        logAccess: 'AVAILABLE',
        sourceModification: 'NOT RUN',
        fileSaveVerification: 'NOT RUN',
        buildRepair: 'PASS',
        finalBuild: 'SUCCESS',
      },
      backups,
      steps,
      finalLog: currentBuild.log,
      summary: 'Build already succeeded with no errors detected.',
    };
  }

  steps.push({ stage: 'ERROR_DETECTED', ok: false, detail: 'Build returned non-zero status.' });

  if (!canWrite) {
    steps.push({ stage: 'SAVE_FILE', ok: false, detail: 'Write permission denied; refusing to pretend code was modified.' });
    return {
      resolved: false,
      attemptsUsed: 0,
      maxRetries,
      stopReason: 'permission-denied',
      access: {
        readAccess: 'GRANTED',
        writeAccess: 'DENIED',
        projectAccess: 'AVAILABLE',
        logAccess: 'AVAILABLE',
        sourceModification: 'FAILED',
        fileSaveVerification: 'FAIL',
        buildRepair: 'FAIL',
        finalBuild: 'FAILED',
      },
      backups,
      steps,
      finalLog: currentBuild.log,
      summary: 'Read logs successfully, but write access is denied. Grant write permission before running auto-repair.',
    };
  }

  let attemptsUsed = 0;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const parsed = parseDiagnosticLog(currentBuild.log);
    steps.push({
      stage: 'IDENTIFY_ROOT_CAUSE',
      ok: parsed.hasError,
      detail: parsed.hasError
        ? `[${parsed.category}] ${parsed.firstError}`
        : 'No structured error pattern recognized; passing raw log.',
    });

    let targetPath = parsed.filePath;
    if (adapter.resolveFilePath) {
      targetPath = await adapter.resolveFilePath(parsed.filePath);
    }
    if (!targetPath || !isSafeRelativePath(targetPath)) {
      steps.push({
        stage: 'FIND_SOURCE_FILE',
        ok: false,
        detail: `Could not locate a safe project file matching "${parsed.filePath || 'unknown'}".`,
      });
      return {
        resolved: false,
        attemptsUsed,
        maxRetries,
        stopReason: 'file-not-found',
        access: {
          readAccess: 'GRANTED',
          writeAccess: 'GRANTED',
          projectAccess: 'AVAILABLE',
          logAccess: 'AVAILABLE',
          sourceModification,
          fileSaveVerification,
          buildRepair: 'FAIL',
          finalBuild: 'FAILED',
        },
        backups,
        steps,
        finalLog: currentBuild.log,
        summary: `Could not map build error to a safe source file (${parsed.filePath || 'none'}).`,
      };
    }

    const safeTarget = normalizeRelativePath(targetPath);
    steps.push({ stage: 'FIND_SOURCE_FILE', ok: true, detail: `Located ${safeTarget}${parsed.line ? `:${parsed.line}` : ''}.` });

    const readRes = await adapter.readFile(safeTarget);
    if (!readRes.ok) {
      steps.push({ stage: 'READ_RELATED_CODE', ok: false, detail: readRes.error });
      return {
        resolved: false,
        attemptsUsed,
        maxRetries,
        stopReason: 'file-not-found',
        access: {
          readAccess: 'GRANTED',
          writeAccess: 'GRANTED',
          projectAccess: 'AVAILABLE',
          logAccess: 'AVAILABLE',
          sourceModification,
          fileSaveVerification,
          buildRepair: 'FAIL',
          finalBuild: 'FAILED',
        },
        backups,
        steps,
        finalLog: currentBuild.log,
        summary: `Failed reading ${safeTarget}: ${readRes.error}`,
      };
    }

    const surrounding = extractSurroundingCode(readRes.content, parsed.line);
    steps.push({
      stage: 'READ_RELATED_CODE',
      ok: true,
      detail: `Read ${safeTarget} lines ${surrounding.startLine}-${surrounding.endLine}.`,
    });

    attemptsUsed = attempt;
    const fixRes = await adapter.proposeFix({
      attempt,
      parsedLog: parsed,
      fullLog: currentBuild.log,
      filePath: safeTarget,
      fileContent: readRes.content,
      surroundingCode: surrounding.text,
    });
    if (!fixRes.ok) {
      steps.push({ stage: 'APPLY_CODE_FIX', ok: false, detail: fixRes.error });
      return {
        resolved: false,
        attemptsUsed,
        maxRetries,
        stopReason: 'no-fix-proposed',
        access: {
          readAccess: 'GRANTED',
          writeAccess: 'GRANTED',
          projectAccess: 'AVAILABLE',
          logAccess: 'AVAILABLE',
          sourceModification,
          fileSaveVerification,
          buildRepair: 'FAIL',
          finalBuild: 'FAILED',
        },
        backups,
        steps,
        finalLog: currentBuild.log,
        summary: `No fix generated: ${fixRes.error}`,
      };
    }

    const proposed = fixRes.proposal.patchedContent;
    const patchFp = fingerprintContent(`${safeTarget}\n${proposed}`);
    if (seenPatchHashes.has(patchFp)) {
      steps.push({
        stage: 'APPLY_CODE_FIX',
        ok: false,
        detail: `Duplicate patch blocked (${patchFp}); refusing to repeat an ineffective fix.`,
      });
      return {
        resolved: false,
        attemptsUsed,
        maxRetries,
        stopReason: 'duplicate-patch-blocked',
        access: {
          readAccess: 'GRANTED',
          writeAccess: 'GRANTED',
          projectAccess: 'AVAILABLE',
          logAccess: 'AVAILABLE',
          sourceModification,
          fileSaveVerification,
          buildRepair: 'FAIL',
          finalBuild: 'FAILED',
        },
        backups,
        steps,
        finalLog: currentBuild.log,
        summary: `Blocked duplicate patch (${patchFp}) to prevent infinite repair loop.`,
      };
    }
    if (proposed === readRes.content) {
      steps.push({
        stage: 'APPLY_CODE_FIX',
        ok: false,
        detail: 'Proposed patch is identical to current file content; refusing to re-run unchanged build.',
      });
      return {
        resolved: false,
        attemptsUsed,
        maxRetries,
        stopReason: 'unchanged-patch-blocked',
        access: {
          readAccess: 'GRANTED',
          writeAccess: 'GRANTED',
          projectAccess: 'AVAILABLE',
          logAccess: 'AVAILABLE',
          sourceModification: 'FAILED',
          fileSaveVerification: 'NOT RUN',
          buildRepair: 'FAIL',
          finalBuild: 'FAILED',
        },
        backups,
        steps,
        finalLog: currentBuild.log,
        summary: 'Blocked re-running an unchanged build because the proposed patch made no changes.',
      };
    }
    seenPatchHashes.add(patchFp);

    // Preserve original file backup before first edit of each path
    if (!backups.some((b) => b.filePath === safeTarget)) {
      backups.push({
        filePath: safeTarget,
        originalContent: readRes.content,
        fingerprint: fingerprintContent(readRes.content),
        timestamp: new Date().toISOString(),
      });
    }

    steps.push({
      stage: 'APPLY_CODE_FIX',
      ok: true,
      detail: `Attempt ${attempt}/${maxRetries}: ${fixRes.proposal.summary} (#${patchFp})`,
    });

    const writeRes = await adapter.writeFile(safeTarget, proposed);
    if (!writeRes.ok) {
      sourceModification = 'FAILED';
      fileSaveVerification = 'FAIL';
      steps.push({ stage: 'SAVE_FILE', ok: false, detail: writeRes.error });
      return {
        resolved: false,
        attemptsUsed,
        maxRetries,
        stopReason: 'write-failed',
        access: {
          readAccess: 'GRANTED',
          writeAccess: 'DENIED',
          projectAccess: 'AVAILABLE',
          logAccess: 'AVAILABLE',
          sourceModification,
          fileSaveVerification,
          buildRepair: 'FAIL',
          finalBuild: 'FAILED',
        },
        backups,
        steps,
        finalLog: currentBuild.log,
        summary: `Failed writing ${safeTarget}: ${writeRes.error}`,
      };
    }

    sourceModification = 'SUCCESS';
    steps.push({ stage: 'SAVE_FILE', ok: true, detail: `Saved ${safeTarget} (${proposed.length} chars).` });

    const verifyRead = await adapter.readFile(safeTarget);
    if (!verifyRead.ok || verifyRead.content !== proposed) {
      fileSaveVerification = 'FAIL';
      steps.push({
        stage: 'VERIFY_SAVED_FILE',
        ok: false,
        detail: verifyRead.ok
          ? `Read-back content mismatch on ${safeTarget}.`
          : `Could not re-read ${safeTarget}: ${verifyRead.error}`,
      });
      return {
        resolved: false,
        attemptsUsed,
        maxRetries,
        stopReason: 'save-verification-failed',
        access: {
          readAccess: 'GRANTED',
          writeAccess: 'GRANTED',
          projectAccess: 'AVAILABLE',
          logAccess: 'AVAILABLE',
          sourceModification,
          fileSaveVerification,
          buildRepair: 'FAIL',
          finalBuild: 'FAILED',
        },
        backups,
        steps,
        finalLog: currentBuild.log,
        summary: `File save verification failed on ${safeTarget}. Refusing to claim repair succeeded.`,
      };
    }

    fileSaveVerification = 'PASS';
    steps.push({
      stage: 'VERIFY_SAVED_FILE',
      ok: true,
      detail: `Re-read ${safeTarget} and verified exact content (#${fingerprintContent(verifyRead.content)}).`,
    });

    currentBuild = await adapter.runBuild();
    steps.push({
      stage: 'RUN_TESTS',
      ok: currentBuild.ok,
      detail: currentBuild.ok ? 'Rebuild succeeded.' : 'Rebuild still reported error(s).',
    });
    steps.push({
      stage: 'READ_NEW_LOGS',
      ok: true,
      detail: `Read ${currentBuild.log.split('\n').length} line(s) from updated build output.`,
    });

    if (currentBuild.ok) {
      buildRepair = 'PASS';
      finalBuild = 'SUCCESS';
      steps.push({
        stage: 'CONFIRM_FIX',
        ok: true,
        detail: `Verified fix on attempt ${attempt}/${maxRetries} using updated build logs.`,
      });
      return {
        resolved: true,
        attemptsUsed,
        maxRetries,
        stopReason: 'fixed-and-verified',
        access: {
          readAccess: 'GRANTED',
          writeAccess: 'GRANTED',
          projectAccess: 'AVAILABLE',
          logAccess: 'AVAILABLE',
          sourceModification,
          fileSaveVerification,
          buildRepair,
          finalBuild,
        },
        backups,
        steps,
        finalLog: currentBuild.log,
        summary: `Repaired ${safeTarget}, verified saved contents, rebuilt, and confirmed clean build logs on attempt ${attempt}/${maxRetries}.`,
      };
    }
  }

  return {
    resolved: false,
    attemptsUsed,
    maxRetries,
    stopReason: 'retry-limit-reached',
    access: {
      readAccess: 'GRANTED',
      writeAccess: 'GRANTED',
      projectAccess: 'AVAILABLE',
      logAccess: 'AVAILABLE',
      sourceModification,
      fileSaveVerification,
      buildRepair: 'FAIL',
      finalBuild: 'FAILED',
    },
    backups,
    steps,
    finalLog: currentBuild.log,
    summary: `Reached retry limit (${maxRetries}) without a passing build. Backups remain available for rollback.`,
  };
}
