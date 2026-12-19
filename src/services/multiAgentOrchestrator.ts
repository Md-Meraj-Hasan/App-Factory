import { AgentReportItem, AndroidProject, GeneratedFile, MemoryEntry } from '../types/factory';
import { analyzeProjectSecurity, runProjectQualityAudit } from './androidGenerator';
import { analyzeAndroidProject } from './projectAnalyzer';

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

  const developer: AgentReportItem = {
    roleId: 'developer',
    name: 'Developer Agent',
    responsibility: 'Real Kotlin/Java source generation, custom edits & helpers',
    status: stubCheck?.status === 'passed' && fakeAudioCheck?.status !== 'warning' ? 'passed' : 'warning',
    summary: `${analysis.totalFiles} files (${analysis.activitiesCount} Activities, ${analysis.customFilesCount} custom, ${analysis.modifiedFilesCount} edited).`,
    findings: [
      `Language: ${project.language.toUpperCase()}`,
      `SAF helper: ${analysis.hasSafHelper ? 'included' : 'not required/missing'}`,
      `MP3 streaming engine: ${analysis.hasMp3Processor ? 'included' : 'not enabled'}`,
      stubCheck ? stubCheck.detail : 'Stub scan unavailable.',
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
