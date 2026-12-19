import { AndroidProject, GeneratedFile } from '../types/factory';

export interface ProjectDependencyInfo {
  coordinate: string;
  version: string;
  group: string;
  artifact: string;
  conflict?: boolean;
}

export interface ProjectAnalysisReport {
  totalFiles: number;
  customFilesCount: number;
  modifiedFilesCount: number;
  totalBytes: number;
  byLanguage: { language: string; count: number }[];
  activitiesCount: number;
  layoutsCount: number;
  entitiesCount: number;
  testFilesCount: number;
  permissions: string[];
  exportedComponents: string[];
  supportsRtl: boolean;
  locales: string[];
  hasKeystoreHelper: boolean;
  hasSafHelper: boolean;
  hasMp3Processor: boolean;
  hasMediaStoreScanner: boolean;
  dependencies: ProjectDependencyInfo[];
  dependencyConflicts: string[];
  estimatedSourceSizeLabel: string;
}

export interface CrashDiagnosis {
  category: string;
  severity: 'critical' | 'warning' | 'info';
  rootCause: string;
  matchedFile: string;
  matchedLine: string | null;
  steps: string[];
  verifyCommand: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function analyzeAndroidProject(
  project: AndroidProject,
  files: GeneratedFile[]
): ProjectAnalysisReport {
  const langCounts = new Map<string, number>();
  let totalBytes = 0;
  let activitiesCount = 0;
  let layoutsCount = 0;
  let entitiesCount = 0;
  let testFilesCount = 0;
  let modifiedFilesCount = 0;
  let customFilesCount = 0;
  const locales: string[] = [];

  for (const f of files) {
    totalBytes += f.content.length;
    langCounts.set(f.language, (langCounts.get(f.language) || 0) + 1);
    if (f.modified) modifiedFilesCount += 1;
    if (f.path.endsWith('Activity.kt') || f.path.endsWith('Activity.java')) activitiesCount += 1;
    if (f.path.includes('/res/layout/') && f.path.endsWith('.xml')) layoutsCount += 1;
    if (f.path.includes('/data/entity/') && f.path.endsWith('.kt')) entitiesCount += 1;
    if (f.path.includes('/src/test/')) testFilesCount += 1;
    const locMatch = f.path.match(/res\/values-([a-z]{2}(?:-r[A-Z]{2})?)\/strings\.xml$/);
    if (locMatch) locales.push(locMatch[1]);
    if (f.path === 'app/src/main/res/values/strings.xml') locales.unshift('en (default)');
    if ((f as GeneratedFile & { custom?: boolean }).custom) customFilesCount += 1;
  }

  const manifest = files.find((f) => f.path === 'app/src/main/AndroidManifest.xml')?.content || '';
  const permMatches = Array.from(manifest.matchAll(/uses-permission[^>]*android:name="([^"]+)"/g));
  const permissions = Array.from(new Set(permMatches.map((m) => m[1])));
  const supportsRtl = manifest.includes('android:supportsRtl="true"');

  const exportedComponents: string[] = [];
  const compMatches = Array.from(
    manifest.matchAll(/<(activity|service|receiver)[^>]*android:name="([^"]+)"[^>]*android:exported="true"/g)
  );
  for (const m of compMatches) {
    exportedComponents.push(`${m[1]}: ${m[2]}`);
  }

  const gradle = files.find((f) => f.path === 'app/build.gradle.kts')?.content || '';
  const depMatches = Array.from(gradle.matchAll(/(?:implementation|ksp|testImplementation|androidTestImplementation)\("([^"]+)"\)/g));
  const depByArtifact = new Map<string, Set<string>>();
  const rawDeps: ProjectDependencyInfo[] = [];

  for (const m of depMatches) {
    const coord = m[1];
    const parts = coord.split(':');
    const group = parts[0] || '';
    const artifact = parts[1] || '';
    const version = parts[2] || 'managed';
    const key = `${group}:${artifact}`;
    if (!depByArtifact.has(key)) depByArtifact.set(key, new Set());
    depByArtifact.get(key)!.add(version);
    rawDeps.push({ coordinate: coord, group, artifact, version });
  }

  const dependencyConflicts: string[] = [];
  for (const [key, versions] of depByArtifact.entries()) {
    if (versions.size > 1) {
      dependencyConflicts.push(`${key} has multiple versions: ${Array.from(versions).join(', ')}`);
    }
  }

  const dependencies = rawDeps.map((d) => ({
    ...d,
    conflict: (depByArtifact.get(`${d.group}:${d.artifact}`)?.size || 0) > 1,
  }));

  const hasKeystoreHelper = files.some((f) => f.path.endsWith('/security/SecureStorageHelper.kt'));
  const hasSafHelper = files.some((f) => f.path.endsWith('/storage/SafStorageManager.kt'));
  const hasMp3Processor = files.some((f) => f.path.endsWith('/media/Mp3FrameProcessor.kt'));
  const hasMediaStoreScanner = files.some((f) => f.path.endsWith('/media/MediaStoreAudioScanner.kt'));

  // Honest estimate: raw source size only (actual APK depends on R8, DEX, resources, and libraries)
  const estimatedSourceSizeLabel = `${formatBytes(totalBytes)} source (${project.plugins.length} plugin(s))`;

  return {
    totalFiles: files.length,
    customFilesCount,
    modifiedFilesCount,
    totalBytes,
    byLanguage: Array.from(langCounts.entries())
      .map(([language, count]) => ({ language, count }))
      .sort((a, b) => b.count - a.count),
    activitiesCount,
    layoutsCount,
    entitiesCount,
    testFilesCount,
    permissions,
    exportedComponents,
    supportsRtl,
    locales: Array.from(new Set(locales)),
    hasKeystoreHelper,
    hasSafHelper,
    hasMp3Processor,
    hasMediaStoreScanner,
    dependencies,
    dependencyConflicts,
    estimatedSourceSizeLabel,
  };
}

export function parseCrashOrLogcat(logText: string, files: GeneratedFile[]): CrashDiagnosis {
  const text = logText.trim();
  const lower = text.toLowerCase();

  // Extract file + line if present (e.g. MainActivity.kt:42 or MainActivity.kt:42:18)
  const fileLineMatch = text.match(/([A-Za-z0-9_/-]+\.(?:kt|java|xml|kts)):(\d+)/);
  const hintFileName = fileLineMatch?.[1]?.split('/').pop() || '';
  const matchedLine = fileLineMatch?.[2] || null;
  const matchedFile =
    (hintFileName && files.find((f) => f.path.endsWith(`/${hintFileName}`) || f.path === hintFileName)?.path) ||
    files.find((f) => f.path.includes('MainActivity'))?.path ||
    files[0]?.path ||
    '';

  if (lower.includes('primarykey') && (lower.includes('autogenerate') || lower.includes('room'))) {
    return {
      category: 'Room Database Primary Key Error',
      severity: 'critical',
      rootCause: 'Room KSP rejected @PrimaryKey(autoGenerate = true) on a non-numeric column (e.g., String).',
      matchedFile: files.find((f) => f.path.includes('/data/entity/'))?.path || matchedFile,
      matchedLine,
      steps: [
        'Use Long or Int for auto-generated Room primary keys, OR remove autoGenerate = true on String IDs.',
        'Re-run Gradle KSP compilation and unit tests.',
      ],
      verifyCommand: './gradlew testDebugUnitTest assembleDebug --no-daemon',
    };
  }

  if (lower.includes('unresolved reference') || lower.includes('cannot find symbol')) {
    return {
      category: 'Kotlin / Java Symbol Error',
      severity: 'critical',
      rootCause: 'A class, import, or ViewBinding ID referenced in code does not match the generated XML layout or imports.',
      matchedFile,
      matchedLine,
      steps: [
        'Confirm the XML android:id matches the ViewBinding property in camelCase.',
        'Check package imports and helper class names (e.g., SafStorageManager, Mp3FrameProcessor).',
        'Run clean build to regenerate ViewBinding classes.',
      ],
      verifyCommand: './gradlew clean assembleDebug --no-daemon',
    };
  }

  if (lower.includes('securityexception') || lower.includes('permission denial')) {
    return {
      category: 'Android Runtime Permission / SAF Exception',
      severity: 'critical',
      rootCause: 'App attempted to read/write a URI or storage path without an active runtime permission or persistable SAF URI grant.',
      matchedFile: files.find((f) => f.path.endsWith('SafStorageManager.kt'))?.path || matchedFile,
      matchedLine,
      steps: [
        'Check Android 13+ uses READ_MEDIA_AUDIO / READ_MEDIA_VIDEO instead of legacy READ_EXTERNAL_STORAGE.',
        'Call takePersistableUriPermission after SAF OpenDocument / OpenDocumentTree.',
        'Re-test on a physical device or emulator running API 33+.',
      ],
      verifyCommand: 'adb logcat -s AndroidRuntime:E',
    };
  }

  if (lower.includes('outofmemoryerror')) {
    return {
      category: 'OutOfMemoryError (Heap Pressure)',
      severity: 'critical',
      rootCause: 'A large media file or bitmap was loaded entirely into memory instead of streaming in small chunks.',
      matchedFile: files.find((f) => f.path.endsWith('Mp3FrameProcessor.kt'))?.path || matchedFile,
      matchedLine,
      steps: [
        'Stream large audio/files using 64 KB buffers (Mp3FrameProcessor / SafStorageManager.copyUriSafely).',
        'Downsample bitmaps with inSampleSize before decoding.',
        'Run file I/O on a background Executor, never on the main UI thread.',
      ],
      verifyCommand: 'adb shell dumpsys meminfo',
    };
  }

  if (lower.includes('networkonmainthreadexception')) {
    return {
      category: 'Main Thread Blocking (Network)',
      severity: 'critical',
      rootCause: 'An HTTP or socket call ran directly on the Android UI thread.',
      matchedFile,
      matchedLine,
      steps: [
        'Move all network calls to a background Executor or Kotlin coroutine Dispatchers.IO.',
        'Post results back with runOnUiThread or LiveData/StateFlow.',
      ],
      verifyCommand: 'adb logcat -s AndroidRuntime:E',
    };
  }

  if (lower.includes('activitynotfoundexception')) {
    return {
      category: 'Missing Activity Declaration',
      severity: 'critical',
      rootCause: 'An Intent tried to open an Activity that is missing from AndroidManifest.xml or misspelled.',
      matchedFile: 'app/src/main/AndroidManifest.xml',
      matchedLine,
      steps: [
        'Verify the Activity class is declared under <application> in AndroidManifest.xml.',
        'Ensure navigation targets match the generated Activity class name exactly.',
      ],
      verifyCommand: './gradlew assembleDebug --no-daemon',
    };
  }

  if (lower.includes('nullpointerexception') || lower.includes('lateinit property') || lower.includes('classcastexception')) {
    return {
      category: 'Runtime Crash (Null / Lateinit / Cast)',
      severity: 'critical',
      rootCause: 'A view binding, adapter, or nullable value was accessed before initialization or with the wrong type.',
      matchedFile,
      matchedLine,
      steps: [
        'Inspect the exact file and line number from the stack trace.',
        'Guard nullable references with ?. / ?: and initialize lateinit properties before onResume().',
        'Reproduce using adb logcat and verify with a unit test.',
      ],
      verifyCommand: 'adb logcat *:E',
    };
  }

  if (lower.includes('aapt') || lower.includes('resource') && lower.includes('not found')) {
    return {
      category: 'AAPT2 Resource Linking Error',
      severity: 'critical',
      rootCause: 'An XML layout, style, color, or string reference points to a missing resource name.',
      matchedFile: files.find((f) => f.path.includes('res/values/'))?.path || matchedFile,
      matchedLine,
      steps: [
        'Verify every @color/, @string/, @dimen/, and @drawable/ reference exists in res/values/.',
        'Ensure resource names use lowercase letters, numbers, and underscores only.',
      ],
      verifyCommand: './gradlew processDebugResources --no-daemon',
    };
  }

  if (lower.includes('manifest merger failed') || lower.includes('android:exported')) {
    return {
      category: 'Android Manifest Merger Error',
      severity: 'warning',
      rootCause: 'Missing android:exported attribute or conflicting manifest tag across dependencies.',
      matchedFile: 'app/src/main/AndroidManifest.xml',
      matchedLine,
      steps: [
        'Add explicit android:exported="true" (launcher/exported) or "false" on activities/services/receivers with intent filters.',
        'Check merged manifest report in build/outputs/logs/.',
      ],
      verifyCommand: './gradlew processDebugMainManifest --no-daemon',
    };
  }

  return {
    category: 'General Android / Build Diagnostic',
    severity: 'info',
    rootCause: 'No known crash signature matched directly. Use AI Diagnosis (when GEMINI_API_KEY is configured) or inspect the full stack trace.',
    matchedFile,
    matchedLine,
    steps: [
      'Copy the full "Caused by:" lines from Gradle or Logcat.',
      'Check the failing file and line in Code Studio.',
      'Run the full diagnosis inside AI Repair for a targeted source patch.',
    ],
    verifyCommand: './gradlew testDebugUnitTest assembleDebug --no-daemon --stacktrace',
  };
}

export const ANDROID_DOCS_LINKS = [
  { title: 'Android Developers Official Guide', url: 'https://developer.android.com/guide', topic: 'Architecture & Core' },
  { title: 'Storage Access Framework (SAF)', url: 'https://developer.android.com/training/data-storage/shared/documents-files', topic: 'Internal & SD Storage' },
  { title: 'Media3 & ExoPlayer', url: 'https://developer.android.com/media/media3/exoplayer', topic: 'Audio & Video' },
  { title: 'Room SQLite Persistence', url: 'https://developer.android.com/training/data-storage/room', topic: 'Database' },
  { title: 'Android Keystore System', url: 'https://developer.android.com/privacy-and-security/keystore', topic: 'Security' },
  { title: 'Localization & RTL Layouts', url: 'https://developer.android.com/guide/topics/resources/localization', topic: 'Hindi / Urdu / Arabic' },
  { title: 'App Accessibility Guidelines', url: 'https://developer.android.com/guide/topics/ui/accessibility', topic: 'Accessibility' },
  { title: 'ADB Command Reference', url: 'https://developer.android.com/tools/adb', topic: 'Real Device & Logs' },
];
