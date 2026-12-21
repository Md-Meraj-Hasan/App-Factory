import {
  AgentReportItem,
  AndroidProject,
  FeatureVerificationItem,
  GeneratedFile,
  HonestFeatureStatus,
  MemoryEntry,
  PluginId,
  RequirementPlanItem,
} from '../types/factory';
import { analyzeProjectSecurity, runProjectQualityAudit } from './androidGenerator';
import { getDomainEngineDescriptors } from './nativeDomainEngines';
import { analyzeAndroidProject } from './projectAnalyzer';
import { evaluateQualityGates, runAntiFakeAudit } from './qualityGate';

export { evaluateQualityGates, runAntiFakeAudit };

export function createMemoryEntry(
  category: MemoryEntry['category'],
  title: string,
  detail: string,
  source: MemoryEntry['source']
): MemoryEntry {
  return {
    id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    category,
    title,
    detail,
    source,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Deterministic 10-agent specialized audit & engineering coordinator over the real project & generated source files.
 */
export function runMultiAgentOrchestrator(
  project: AndroidProject,
  files: GeneratedFile[]
): AgentReportItem[] {
  const analysis = analyzeAndroidProject(project, files);
  const audit = runProjectQualityAudit(project, files);
  const securityFindings = analyzeProjectSecurity(project, files);
  const antiFakeViolations = runAntiFakeAudit(project, files);
  const antiFakeErrors = antiFakeViolations.filter((v) => v.severity === 'error');

  const manifest = files.find((f) => f.path === 'app/src/main/AndroidManifest.xml')?.content || '';
  const hasInternet = manifest.includes('android.permission.INTERNET');
  const hasBroadStorage = manifest.includes('MANAGE_EXTERNAL_STORAGE');
  const hasRoomPkWarning = project.tables.some((t) => {
    const pk = t.columns.find((c) => c.isPrimary);
    return pk && pk.type !== 'Long' && pk.type !== 'Int';
  });

  const doublePrefixFiles = files
    .filter((f) => f.content.includes('MainActivity.MainActivity.'))
    .map((f) => f.path.split('/').pop());
  const stubCheck = audit.find((a) => a.id === 'no-dummy-stubs');
  const fakeAudioCheck = audit.find((a) => a.id === 'no-fake-audio-lists');
  const junitFile = files.find((f) => f.path.endsWith('AppVerificationTest.kt'));
  const testCount = junitFile ? (junitFile.content.match(/@Test/g) || []).length : 0;

  const hasBackgroundExec = files.some(
    (f) => f.path.endsWith('Activity.kt') && f.content.includes('Executors.newSingleThreadExecutor')
  );
  const hasChunkedStreaming = files.some(
    (f) => f.content.includes('64 * 1024') || f.content.includes('65536') || f.content.includes('128 * 1024')
  );

  const architect: AgentReportItem = {
    roleId: 'architect',
    name: 'Architect Agent',
    responsibility: 'Domain blueprint, screen structure, storage & compatibility plan',
    status: project.screens.length >= 2 && project.storageStrategy ? 'passed' : 'warning',
    summary: `${project.domainCategory || 'custom'} app with ${project.screens.length} screen(s), API ${project.minSdk}–${project.targetSdk}.`,
    findings: [
      `Screens: ${project.screens.map((s) => s.name).join(', ')}`,
      project.storageStrategy
        ? `Storage strategy defined: ${project.storageStrategy.slice(0, 120)}${project.storageStrategy.length > 120 ? '…' : ''}`
        : 'Missing explicit storageStrategy note — review in App Spec.',
      `Known honest limitations tracked: ${(project.knownLimitations || []).length}`,
    ],
    targetModule: 'architect',
  };

  const requiredEngines = getDomainEngineDescriptors(project);
  const pkgPath = project.packageName.replace(/\./g, '/');
  const filePaths = new Set(files.map((f) => f.path));
  const missingDomainEngines = requiredEngines.filter(
    (eng) => !filePaths.has(`app/src/main/java/${pkgPath}/${eng.relativePath}`)
  );

  const developer: AgentReportItem = {
    roleId: 'developer',
    name: 'Developer Agent',
    responsibility: 'Real Kotlin/Java source generation, custom edits & domain engines',
    status:
      stubCheck?.status === 'passed' &&
      fakeAudioCheck?.status !== 'warning' &&
      antiFakeErrors.length === 0 &&
      missingDomainEngines.length === 0
        ? 'passed'
        : 'warning',
    summary: `${analysis.totalFiles} files (${analysis.activitiesCount} Activities, ${requiredEngines.length - missingDomainEngines.length}/${requiredEngines.length} domain engines, ${antiFakeErrors.length} anti-fake error(s)).`,
    findings: [
      `Language: ${project.language.toUpperCase()}`,
      `SAF helper: ${analysis.hasSafHelper ? 'included' : 'not required/missing'}`,
      `MP3 streaming engine: ${analysis.hasMp3Processor ? 'included' : 'not enabled'}`,
      requiredEngines.length > 0
        ? `Domain engines: ${requiredEngines.map((e) => `${e.relativePath.split('/').pop()} (${filePaths.has(`app/src/main/java/${pkgPath}/${e.relativePath}`) ? 'ok' : 'missing'})`).join(', ')}`
        : 'Domain engines: general-purpose Android template.',
      stubCheck ? stubCheck.detail : 'Stub scan unavailable.',
      ...(antiFakeErrors.length > 0
        ? antiFakeErrors.slice(0, 4).map((v) => `BLOCKED (${v.rule}): ${v.filePath.split('/').pop()} — ${v.message}`)
        : ['Anti-fake validator: 0 error(s) (no placeholder listeners, empty handlers, or hardcoded storage paths).']),
    ],
    targetModule: 'code',
  };

  const uiux: AgentReportItem = {
    roleId: 'uiux',
    name: 'UI/UX Agent',
    responsibility: 'Day/Night themes, RTL localization, accessibility & responsive layout',
    status:
      analysis.supportsRtl &&
      analysis.locales.length >= 4 &&
      audit.find((a) => a.id === 'accessibility-touch')?.status === 'passed'
        ? 'passed'
        : 'warning',
    summary: `${analysis.locales.length} locale(s), RTL ${analysis.supportsRtl ? 'enabled' : 'disabled'}, ${analysis.layoutsCount} XML layout(s).`,
    findings: [
      `Locales: ${analysis.locales.join(', ')}`,
      `Material 3 Day/Night: ${audit.find((a) => a.id === 'day-night-theme')?.status || 'pending'}`,
      `48dp touch targets: ${audit.find((a) => a.id === 'accessibility-touch')?.status || 'pending'}`,
    ],
    targetModule: 'designer',
  };

  const database: AgentReportItem = {
    roleId: 'database',
    name: 'Database Agent',
    responsibility: 'Room SQLite schema, primary key safety & migrations',
    status: project.tables.length > 0 && !hasRoomPkWarning ? 'passed' : hasRoomPkWarning ? 'warning' : 'pending',
    summary: `${project.tables.length} Room table(s), ${analysis.entitiesCount} entity class(es).`,
    findings: [
      hasRoomPkWarning
        ? 'Non-numeric primary key detected — ensure @PrimaryKey does NOT use autoGenerate = true.'
        : 'Primary keys compile cleanly with Room KSP.',
      `Database tables: ${project.tables.map((t) => t.tableName).join(', ') || 'none'}`,
      'Remember to add explicit Room Migration objects before changing schema versions in production.',
    ],
    targetModule: 'database',
  };

  const api: AgentReportItem = {
    roleId: 'api',
    name: 'API Agent',
    responsibility: 'REST/WebSocket readiness, permissions & network safety',
    status: hasInternet ? 'warning' : 'passed',
    summary: hasInternet
      ? 'INTERNET permission declared — verify HTTPS-only endpoints and error handling.'
      : 'Offline-first app (no INTERNET permission required).',
    findings: [
      hasInternet
        ? 'Keep API keys on a server proxy and validate TLS certificates.'
        : 'Zero remote API dependencies required for core features.',
      `Configured plugins: ${project.plugins.join(', ') || 'none'}`,
    ],
    targetModule: 'logic',
  };

  const security: AgentReportItem = {
    roleId: 'security',
    name: 'Security Agent',
    responsibility: 'Secrets, Keystore encryption, permissions & exported components',
    status:
      !hasBroadStorage &&
      analysis.hasKeystoreHelper &&
      !securityFindings.some((f) => f.severity === 'critical')
        ? 'passed'
        : 'warning',
    summary: securityFindings[0]?.title || 'Baseline static security scan complete.',
    findings: [
      `Keystore AES-256-GCM helper: ${analysis.hasKeystoreHelper ? 'present' : 'missing (Kotlin only)'}`,
      `MANAGE_EXTERNAL_STORAGE: ${hasBroadStorage ? 'detected (avoid!)' : 'none (scoped storage safe)'}`,
      `Exported components: ${analysis.exportedComponents.length}`,
    ],
    targetModule: 'security',
  };

  const testing: AgentReportItem = {
    roleId: 'testing',
    name: 'Testing Agent',
    responsibility: 'Automated JUnit coverage & honest runtime testing gaps',
    status: testCount > 0 ? 'pending' : 'warning',
    summary: `${testCount} JUnit test case(s) generated. Physical Android runtime test still pending.`,
    findings: [
      testCount > 0
        ? `AppVerificationTest.kt contains ${testCount} @Test method(s) run during CI build.`
        : 'No JUnit @Test methods found.',
      'Physical device checks (SD card writes, permissions, large-file latency, audio playback) must be verified manually.',
    ],
    targetModule: 'tools',
  };

  const debug: AgentReportItem = {
    roleId: 'debug',
    name: 'Debug Agent',
    responsibility: 'Static code defects, duplicate prefixes & dependency conflicts',
    status:
      doublePrefixFiles.length === 0 &&
      analysis.dependencyConflicts.length === 0 &&
      stubCheck?.status === 'passed'
        ? 'passed'
        : 'warning',
    summary:
      doublePrefixFiles.length === 0 && analysis.dependencyConflicts.length === 0
        ? 'Zero dependency conflicts or codegen prefix errors detected.'
        : `${doublePrefixFiles.length} prefix issue(s), ${analysis.dependencyConflicts.length} dependency conflict(s).`,
    findings: [
      doublePrefixFiles.length > 0
        ? `Double MainActivity prefix in: ${doublePrefixFiles.join(', ')}`
        : 'No double MainActivity.MainActivity prefixes found.',
      ...analysis.dependencyConflicts,
      `Rollback snapshots available: ${project.snapshots.length}`,
    ],
    targetModule: 'repair',
  };

  const performance: AgentReportItem = {
    roleId: 'performance',
    name: 'Performance Agent',
    responsibility: 'RAM profile, chunked streaming I/O, background threading & R8',
    status: project.buildConfig.ramProfile === 'low-ram' || hasChunkedStreaming ? 'passed' : 'pending',
    summary: `RAM profile: ${project.buildConfig.ramProfile}, R8 minify: ${project.buildConfig.minifyEnabled ? 'on' : 'off'}.`,
    findings: [
      `Background Executor I/O: ${hasBackgroundExec ? 'enabled in Activities' : 'not required/manual check'}`,
      `Chunked streaming buffers (64–128 KB): ${hasChunkedStreaming ? 'active' : 'standard file handling'}`,
      project.buildConfig.variant === 'release' && !project.buildConfig.minifyEnabled
        ? 'Enable R8 minification for smaller Release APKs.'
        : 'Build profile aligned with current variant.',
    ],
    targetModule: 'build',
  };

  const specialists = [architect, developer, uiux, database, api, security, testing, debug, performance];
  const passedCount = specialists.filter((s) => s.status === 'passed').length;
  const warningCount = specialists.filter((s) => s.status === 'warning').length;
  const pendingCount = specialists.filter((s) => s.status === 'pending').length;

  const orchestrator: AgentReportItem = {
    roleId: 'orchestrator',
    name: 'Main Orchestrator',
    responsibility: 'Coordinates all 9 specialized agents and tracks project readiness',
    status: warningCount === 0 ? 'pending' : 'warning',
    summary: `${passedCount} passed · ${warningCount} warning(s) · ${pendingCount} pending real CI/device verification.`,
    findings: [
      'Static code generation & audit complete — APK compilation & real-device runtime tests must still run before shipping.',
      ...(warningCount > 0
        ? specialists.filter((s) => s.status === 'warning').map((s) => `Action needed in ${s.name}: ${s.summary}`)
        : ['No static warnings blocking CI build.']),
    ],
    targetModule: 'engine',
  };

  return [orchestrator, ...specialists];
}

/**
 * Strict, honest 5-state Feature Verification Matrix.
 * Rule: Never mark a feature PASSED just because Kotlin/XML code was generated.
 * - FAILED: concrete defect, stub, fake list, or missing required engine detected.
 * - IMPLEMENTED: real native source code generated, runtime execution not yet proven.
 * - TESTED: static check or automated unit test exists and verified locally in generator audit.
 * - PASSED: verified by automated static checks with zero defects (never used for unrun device tests).
 * - NOT TESTED: requires physical Android device, emulator, or Gradle CI execution not run here.
 */
export function evaluateFeatureVerificationMatrix(
  project: AndroidProject,
  files: GeneratedFile[]
): FeatureVerificationItem[] {
  const pkgPath = project.packageName.replace(/\./g, '/');
  const filePaths = new Set(files.map((f) => f.path));
  const audit = runProjectQualityAudit(project, files);
  const analysis = analyzeAndroidProject(project, files);
  const junitContent = files.find((f) => f.path.endsWith('AppVerificationTest.kt'))?.content || '';
  const stubCheck = audit.find((a) => a.id === 'no-dummy-stubs');
  const fakeAudioCheck = audit.find((a) => a.id === 'no-fake-audio-lists');
  const requiredEngines = getDomainEngineDescriptors(project);

  const items: FeatureVerificationItem[] = [];

  // 1. Button & Action Integrity (static scan actually ran right now)
  items.push({
    id: 'button-integrity',
    area: 'Code Integrity',
    feature: 'No Snackbar-only dummy buttons in Activities',
    status: stubCheck?.status === 'passed' ? 'PASSED' : 'FAILED',
    backingFile: `app/src/main/java/${pkgPath}/MainActivity.kt`,
    evidence: stubCheck?.detail || 'Static button scan ran against generated Kotlin Activities.',
    nextStep:
      stubCheck?.status === 'passed'
        ? 'Confirm interactive flows on device via ADB.'
        : 'Wire flagged placeholder buttons to real Android intents/helpers.',
  });

  // 2. Domain-specific native engines (Audio Waveform, Video, PDF, Game, Image)
  for (const eng of requiredEngines) {
    const fullPath = `app/src/main/java/${pkgPath}/${eng.relativePath}`;
    const present = filePaths.has(fullPath);
    const hasUnitTest =
      (eng.id === 'waveform' && junitContent.includes('waveformRmsNormalizationWorks')) ||
      (eng.id === 'video-processor' && junitContent.includes('videoTrimRangeValidationWorks')) ||
      (eng.id === 'pdf-engine' && junitContent.includes('pdfPageScalingPreservesAspectRatio')) ||
      (eng.id === 'game-engine' && junitContent.includes('gameAabbCollisionDetectsOverlap')) ||
      (eng.id === 'image-editor' && junitContent.includes('imageEditorSampleSizePreventsOom'));

    let status: HonestFeatureStatus = 'NOT TESTED';
    if (!present) status = 'FAILED';
    else if (hasUnitTest) status = 'TESTED';
    else status = 'IMPLEMENTED';

    items.push({
      id: `engine-${eng.id}`,
      area: 'Feature Engine',
      feature: eng.label,
      status,
      backingFile: fullPath,
      evidence: !present
        ? 'Required native Kotlin engine file is missing (switch to Kotlin mode to generate it).'
        : hasUnitTest
          ? 'Real native SDK engine generated with matching JUnit @Test method in AppVerificationTest.kt. Awaiting Gradle CI run.'
          : 'Real native SDK engine generated; unit test pending.',
      nextStep: !present
        ? 'Use Auto-Attach Missing Domain Engines or switch language to Kotlin.'
        : 'Run Gradle testDebugUnitTest + install APK on Android device to verify runtime behavior.',
    });
  }

  // 3. MP3 / Media3 specific operations
  if (project.plugins.includes('media3')) {
    const hasMp3 = filePaths.has(`app/src/main/java/${pkgPath}/media/Mp3FrameProcessor.kt`);
    const hasScanner = filePaths.has(`app/src/main/java/${pkgPath}/media/MediaStoreAudioScanner.kt`);
    const hasPlayback = filePaths.has(`app/src/main/java/${pkgPath}/media/AudioPlaybackHelper.kt`);
    const hasMp3Tests =
      junitContent.includes('mp3StreamTrimSkipsId3AndTrimsByTime') &&
      junitContent.includes('mp3StreamJoinStripsTagsAndMergesTracks');

    items.push({
      id: 'mp3-cut-join',
      area: 'Audio Editor',
      feature: 'MP3 Frame-Sync Cut, Join & ID3 Stripping',
      status: !hasMp3 ? 'FAILED' : hasMp3Tests ? 'TESTED' : 'IMPLEMENTED',
      backingFile: `app/src/main/java/${pkgPath}/media/Mp3FrameProcessor.kt`,
      evidence: !hasMp3
        ? 'Mp3FrameProcessor.kt missing.'
        : 'Streaming frame-sync trim/join code and JUnit synthetic MP3 tests generated (not yet executed in Gradle here).',
      nextStep: 'Execute testDebugUnitTest via GitHub Actions or Local PC Agent, then test with large real MP3s.',
    });

    items.push({
      id: 'mp3-mediastore',
      area: 'Audio Editor',
      feature: 'Real Device Audio Listing (MediaStore, no fake names)',
      status: !hasScanner || fakeAudioCheck?.status === 'warning' ? 'FAILED' : 'IMPLEMENTED',
      backingFile: `app/src/main/java/${pkgPath}/media/MediaStoreAudioScanner.kt`,
      evidence:
        fakeAudioCheck?.status === 'warning'
          ? fakeAudioCheck.detail
          : 'MediaStoreAudioScanner queries real device audio URIs.',
      nextStep: 'Grant READ_MEDIA_AUDIO on Android 13+ device and confirm real songs appear.',
    });

    items.push({
      id: 'mp3-playback',
      area: 'Audio Editor',
      feature: 'Audio Playback & Background Service (Media3)',
      status: hasPlayback ? 'IMPLEMENTED' : 'FAILED',
      backingFile: `app/src/main/java/${pkgPath}/media/AudioPlaybackHelper.kt`,
      evidence: hasPlayback
        ? 'AudioPlaybackHelper.kt and PlaybackService.kt generated.'
        : 'Playback helper missing.',
      nextStep: 'Verify audio output, pause/seek, and background playback on a physical phone.',
    });
  }

  // 4. Storage & SD Card Export (SAF)
  if (analysis.hasSafHelper || project.storageStrategy) {
    items.push({
      id: 'saf-export',
      area: 'Storage & SD Card',
      feature: 'SAF Internal / SD Card Pick & Export',
      status: analysis.hasSafHelper ? 'IMPLEMENTED' : 'NOT TESTED',
      backingFile: analysis.hasSafHelper ? `app/src/main/java/${pkgPath}/storage/SafStorageManager.kt` : undefined,
      evidence: analysis.hasSafHelper
        ? 'SafStorageManager.kt uses OpenDocument/CreateDocument with persistable URI grants and 64 KB streaming copy.'
        : 'SAF helper not included in current language/config.',
      nextStep: 'Test picking and exporting files to both Internal Storage and SD Card on Android.',
    });
  }

  // 5. Room Database
  if (project.tables.length > 0) {
    const hasBadPk = project.tables.some((t) => {
      const pk = t.columns.find((c) => c.isPrimary);
      return pk && pk.type !== 'Long' && pk.type !== 'Int';
    });
    const dbExists = filePaths.has(`app/src/main/java/${pkgPath}/data/AppDatabase.kt`);
    items.push({
      id: 'room-database',
      area: 'Database',
      feature: `Room SQLite Schema (${project.tables.length} table(s))`,
      status: !dbExists || hasBadPk ? 'FAILED' : 'IMPLEMENTED',
      backingFile: `app/src/main/java/${pkgPath}/data/AppDatabase.kt`,
      evidence: hasBadPk
        ? 'Non-numeric primary key detected — Room KSP requires careful autoGenerate handling.'
        : dbExists
          ? 'Entity, DAO, and AppDatabase classes generated cleanly.'
          : 'AppDatabase.kt missing.',
      nextStep: 'Compile with KSP and test CRUD persistence across app restarts.',
    });
  }

  // 6. Security & RTL Localization (static file checks actually executed)
  items.push({
    id: 'security-keystore',
    area: 'Security',
    feature: 'Keystore AES-256-GCM Storage & Scoped Permissions',
    status: analysis.hasKeystoreHelper && !analysis.permissions.includes('android.permission.MANAGE_EXTERNAL_STORAGE')
      ? 'PASSED'
      : 'FAILED',
    backingFile: analysis.hasKeystoreHelper ? `app/src/main/java/${pkgPath}/security/SecureStorageHelper.kt` : undefined,
    evidence: analysis.hasKeystoreHelper
      ? 'SecureStorageHelper.kt present and no broad MANAGE_EXTERNAL_STORAGE permission requested.'
      : 'Keystore helper missing or broad storage permission present.',
    nextStep: 'Audit any external API endpoints and secrets before Release build.',
  });

  items.push({
    id: 'rtl-i18n',
    area: 'UI & Localization',
    feature: 'EN / HI / UR (RTL) / AR (RTL) String Resources',
    status: analysis.supportsRtl && analysis.locales.length >= 4 ? 'PASSED' : 'FAILED',
    backingFile: 'app/src/main/res/values/strings.xml',
    evidence: `${analysis.locales.length} locale(s) detected (${analysis.locales.join(', ')}), supportsRtl=${analysis.supportsRtl}.`,
    nextStep: 'Visually inspect RTL screen mirroring in Android Studio or on device.',
  });

  // 7. Honest unexecuted compile & real-device checks
  items.push({
    id: 'gradle-ci-build',
    area: 'Build & Tests',
    feature: 'Gradle Offline/Cloud APK Compilation & JUnit Execution',
    status: 'NOT TESTED',
    backingFile: 'app/build.gradle.kts',
    evidence: 'Browser environment cannot run JDK 17 / Android SDK / Gradle.',
    nextStep: 'Run Build APK via GitHub Actions or Local PC & ADB Agent.',
  });

  items.push({
    id: 'adb-device-qa',
    area: 'Real Device QA',
    feature: 'Physical Android Phone Install, Launch & Logcat Verification',
    status: 'NOT TESTED',
    evidence: 'No physical Android device or emulator connected in this cloud environment.',
    nextStep: 'Connect your phone via USB to the Windows Local Developer Agent and run Install + Logcat.',
  });

  return items;
}

/**
 * Autonomous upgrade action: ensures required plugins/language/tools metadata
 * are attached so every domain engine is emitted cleanly on next generation,
 * while preserving a rollback snapshot.
 */
export function buildAutonomousUpgradePatch(
  project: AndroidProject
): { updated: AndroidProject; addedItems: string[] } {
  const addedItems: string[] = [];
  let nextLanguage = project.language;
  const nextPlugins = new Set<PluginId>(project.plugins);
  const nextTools = new Set<string>(project.toolsIncluded || []);

  if (nextLanguage !== 'kotlin') {
    nextLanguage = 'kotlin';
    addedItems.push('Switched project language to Kotlin for full native helpers & domain engines');
  }

  const cat = (project.domainCategory || '').toLowerCase();
  if ((cat === 'audio-editor' || cat === 'music-player' || cat === 'video-editor' || cat === 'video-player') && !nextPlugins.has('media3')) {
    nextPlugins.add('media3');
    addedItems.push('Enabled Media3 plugin for real playback & media handling');
  }

  if (project.tables.length > 0 && !nextPlugins.has('room')) {
    nextPlugins.add('room');
    addedItems.push('Enabled Room SQLite plugin for local database persistence');
  }

  const requiredDescriptors = getDomainEngineDescriptors({
    ...project,
    language: nextLanguage,
    plugins: Array.from(nextPlugins),
  });

  for (const desc of requiredDescriptors) {
    if (!nextTools.has(desc.label)) {
      nextTools.add(desc.label);
      addedItems.push(`Attached ${desc.label}`);
    }
  }

  const memEntry = createMemoryEntry(
    'feature',
    'Autonomous Domain Upgrade',
    addedItems.length > 0 ? addedItems.join(' · ') : 'All recommended native domain engines are already attached.',
    'orchestrator'
  );

  const updated: AndroidProject = {
    ...project,
    language: nextLanguage,
    plugins: Array.from(nextPlugins),
    toolsIncluded: Array.from(nextTools),
    memory: [memEntry, ...(project.memory || [])].slice(0, 60),
    updatedAt: new Date().toISOString(),
  };

  return { updated, addedItems };
}

/**
 * Requirement Traceability Plan:
 * Maps every requested feature, screen, storage layer, permission, database table, and plugin
 * to its concrete generated backing file so no requirement is silently omitted.
 */
export function buildRequirementImplementationPlan(
  project: AndroidProject,
  files: GeneratedFile[]
): RequirementPlanItem[] {
  const pkgPath = project.packageName.replace(/\./g, '/');
  const filePaths = new Set(files.map((f) => f.path));
  const combinedSource = files
    .filter((f) => f.path.endsWith('.kt') || f.path.endsWith('.java') || f.path.endsWith('.xml'))
    .map((f) => f.content.toLowerCase())
    .join('\n');

  const items: RequirementPlanItem[] = [];

  for (let i = 0; i < project.screens.length; i++) {
    const s = project.screens[i];
    const layoutPath = `app/src/main/res/layout/${s.layoutName}.xml`;
    const exists = filePaths.has(layoutPath);
    items.push({
      id: `req-screen-${i}`,
      category: 'screen',
      requirement: s.name,
      status: exists ? 'mapped' : 'missing',
      backingFile: exists ? layoutPath : undefined,
      note: exists ? `${s.components.length} UI component(s) generated.` : 'Layout XML not found.',
    });
  }

  for (let i = 0; i < project.features.length; i++) {
    const feat = project.features[i];
    const keywords = feat
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4);
    const matched = keywords.filter((w) => combinedSource.includes(w));
    const ratio = keywords.length === 0 ? 1 : matched.length / keywords.length;
    items.push({
      id: `req-feat-${i}`,
      category: 'feature',
      requirement: feat,
      status: ratio >= 0.5 ? 'mapped' : matched.length > 0 ? 'partial' : 'missing',
      note:
        ratio >= 0.5
          ? `Backed in generated source (${matched.slice(0, 3).join(', ')}).`
          : matched.length > 0
            ? `Partially matched (${matched.slice(0, 2).join(', ')}); review logic before build.`
            : 'Needs explicit native handler verification.',
    });
  }

  const safPath = `app/src/main/java/${pkgPath}/storage/SafStorageManager.kt`;
  items.push({
    id: 'req-storage-saf',
    category: 'storage',
    requirement: project.storageStrategy || 'Android SAF / scoped app storage',
    status: filePaths.has(safPath) ? 'mapped' : project.language === 'java' ? 'partial' : 'missing',
    backingFile: filePaths.has(safPath) ? safPath : undefined,
    note: filePaths.has(safPath)
      ? 'SafStorageManager.kt generated with persistable URIs and 64 KB buffered streaming.'
      : 'Kotlin mode provides full reusable SafStorageManager.kt.',
  });

  const tempPath =
    project.language === 'java'
      ? `app/src/main/java/${pkgPath}/storage/TempAttachmentManager.java`
      : `app/src/main/java/${pkgPath}/storage/TempAttachmentManager.kt`;
  items.push({
    id: 'req-storage-temp',
    category: 'storage',
    requirement: 'Temporary attachment auto-deletion on chat/session end',
    status: filePaths.has(tempPath) ? 'mapped' : 'missing',
    backingFile: filePaths.has(tempPath) ? tempPath : undefined,
    note: filePaths.has(tempPath)
      ? 'Wired into MainActivity onCreate() launch sweep and onDestroy() cleanup marker.'
      : 'Missing TempAttachmentManager.',
  });

  for (const table of project.tables) {
    const dbPath = `app/src/main/java/${pkgPath}/data/AppDatabase.kt`;
    items.push({
      id: `req-db-${table.id}`,
      category: 'database',
      requirement: `Room table: ${table.tableName} (${table.columns.length} columns)`,
      status: filePaths.has(dbPath) ? 'mapped' : 'missing',
      backingFile: filePaths.has(dbPath) ? dbPath : undefined,
      note: filePaths.has(dbPath) ? 'Entity, DAO, and AppDatabase generated.' : 'AppDatabase.kt missing.',
    });
  }

  for (const perm of project.permissionNotes || []) {
    const manifest = files.find((f) => f.path === 'app/src/main/AndroidManifest.xml')?.content || '';
    const declared = manifest.includes(perm.permission);
    items.push({
      id: `req-perm-${perm.permission}`,
      category: 'permission',
      requirement: perm.permission,
      status: declared ? 'mapped' : 'partial',
      backingFile: 'app/src/main/AndroidManifest.xml',
      note: declared ? perm.reason : `Declared conditionally or review rationale: ${perm.reason}`,
    });
  }

  return items;
}

export interface AgentPatchProposal {
  agentRole: string;
  filePath: string;
  content: string;
  reason: string;
}

export interface OrchestratorMergeResult {
  applied: AgentPatchProposal[];
  conflicts: Array<{ filePath: string; ownerAgent: string; competingAgent: string; reason: string }>;
  mergedFiles: Record<string, string>;
}

/**
 * Prevents collaborating agents from silently overwriting each other's changes.
 * Assigns explicit per-file ownership locks and reports conflicts for orchestrator resolution.
 */
export function coordinateAgentPatches(
  baseFiles: Record<string, string>,
  proposals: AgentPatchProposal[]
): OrchestratorMergeResult {
  const mergedFiles: Record<string, string> = { ...baseFiles };
  const ownerByPath = new Map<string, string>();
  const applied: AgentPatchProposal[] = [];
  const conflicts: OrchestratorMergeResult['conflicts'] = [];

  for (const prop of proposals) {
    const existingOwner = ownerByPath.get(prop.filePath);
    if (existingOwner && existingOwner !== prop.agentRole) {
      conflicts.push({
        filePath: prop.filePath,
        ownerAgent: existingOwner,
        competingAgent: prop.agentRole,
        reason: `Blocked overwrite: ${prop.filePath} is already owned by ${existingOwner} in this orchestration pass.`,
      });
      continue;
    }
    ownerByPath.set(prop.filePath, prop.agentRole);
    mergedFiles[prop.filePath] = prop.content;
    applied.push(prop);
  }

  return { applied, conflicts, mergedFiles };
}

export interface AgentPatchReview {
  approved: boolean;
  reviewer: 'code_review_agent';
  issues: string[];
}

export interface AgentChangeRecord {
  timestamp: string;
  agentRole: string;
  filePath: string;
  reason: string;
  outcome: 'applied' | 'conflict-blocked' | 'review-rejected';
  detail: string;
}

export interface ReviewedOrchestratorMergeResult extends OrchestratorMergeResult {
  rejected: Array<{ proposal: AgentPatchProposal; review: AgentPatchReview }>;
  changeLog: AgentChangeRecord[];
}

/**
 * Deterministic Code Review Agent gate executed before any agent patch is accepted.
 * Blocks regressions such as empty click listeners, hardcoded storage paths, secrets,
 * sensitive Logcat leaks, or unresolved TODO stubs.
 */
export function reviewAgentPatch(proposal: AgentPatchProposal): AgentPatchReview {
  const issues: string[] = [];
  const src = proposal.content;
  const isAndroidSource = /\.(kt|java)$/i.test(proposal.filePath);

  if (isAndroidSource) {
    if (/setOnClickListener\s*\{\s*\}/.test(src) || /setOnClickListener\s*\([^)]*->\s*\{\s*\}\s*\)/.test(src)) {
      issues.push('Contains an empty click listener stub.');
    }
    if (/\/storage\/emulated\/0\//.test(src)) {
      issues.push('Contains hardcoded /storage/emulated/0/ path instead of SAF/MediaStore.');
    }
    if (/\/\/\s*(TODO|FIXME)\b/i.test(src)) {
      issues.push('Contains unresolved TODO/FIXME placeholder comment.');
    }
    if (/Log\.(d|i|v|w|e)\s*\([^)]*(password|secret|token|apiKey)/i.test(src)) {
      issues.push('Logs sensitive credential or token data.');
    }
  }
  if (/AIza[0-9A-Za-z\-_]{30,}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{20,}/.test(src)) {
    issues.push('Contains a possible hardcoded API key or token.');
  }
  if (proposal.filePath.endsWith('AndroidManifest.xml') && /MANAGE_EXTERNAL_STORAGE/.test(src)) {
    issues.push('Introduces MANAGE_EXTERNAL_STORAGE broad storage permission.');
  }

  return {
    approved: issues.length === 0,
    reviewer: 'code_review_agent',
    issues,
  };
}

/**
 * Coordinates multi-agent patches with ownership conflict checks, mandatory Code Review Agent gate,
 * and a traceable change log of every accepted, conflicted, or rejected edit.
 */
export function coordinateAgentPatchesWithReview(
  baseFiles: Record<string, string>,
  proposals: AgentPatchProposal[]
): ReviewedOrchestratorMergeResult {
  const mergedFiles: Record<string, string> = { ...baseFiles };
  const ownerByPath = new Map<string, string>();
  const applied: AgentPatchProposal[] = [];
  const conflicts: OrchestratorMergeResult['conflicts'] = [];
  const rejected: ReviewedOrchestratorMergeResult['rejected'] = [];
  const changeLog: AgentChangeRecord[] = [];

  for (const prop of proposals) {
    const ts = new Date().toISOString();
    const existingOwner = ownerByPath.get(prop.filePath);
    if (existingOwner && existingOwner !== prop.agentRole) {
      const reason = `Blocked overwrite: ${prop.filePath} is already owned by ${existingOwner} in this orchestration pass.`;
      conflicts.push({
        filePath: prop.filePath,
        ownerAgent: existingOwner,
        competingAgent: prop.agentRole,
        reason,
      });
      changeLog.push({
        timestamp: ts,
        agentRole: prop.agentRole,
        filePath: prop.filePath,
        reason: prop.reason,
        outcome: 'conflict-blocked',
        detail: reason,
      });
      continue;
    }

    const review = reviewAgentPatch(prop);
    if (!review.approved) {
      rejected.push({ proposal: prop, review });
      changeLog.push({
        timestamp: ts,
        agentRole: prop.agentRole,
        filePath: prop.filePath,
        reason: prop.reason,
        outcome: 'review-rejected',
        detail: `Code Review Agent rejected patch: ${review.issues.join(' ')}`,
      });
      continue;
    }

    ownerByPath.set(prop.filePath, prop.agentRole);
    mergedFiles[prop.filePath] = prop.content;
    applied.push(prop);
    changeLog.push({
      timestamp: ts,
      agentRole: prop.agentRole,
      filePath: prop.filePath,
      reason: prop.reason,
      outcome: 'applied',
      detail: 'Approved by Code Review Agent and merged without conflicts.',
    });
  }

  return { applied, conflicts, rejected, changeLog, mergedFiles };
}
