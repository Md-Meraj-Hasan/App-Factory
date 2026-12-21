import {
  AndroidProject,
  AntiFakeViolation,
  GeneratedFile,
  QualityGateItem,
} from '../types/factory';
import { getDomainEngineDescriptors } from './nativeDomainEngines';

export interface QualityGateEvidence {
  unitTestsPassed?: boolean;
  gradleBuildPassed?: boolean;
  apkVerified?: boolean;
  apkPackageId?: string;
  apkVersion?: string;
  storageVerifiedOnDevice?: boolean;
  editorVerified?: boolean;
  nativeIntegrationVerified?: boolean;
}

/**
 * Strict Anti-Fake Code Validator.
 * Automatically detects placeholder buttons, empty click listeners, TODO/FIXME stubs,
 * hardcoded sample audio names, fake progress loops, and hardcoded /storage/emulated/0/ paths.
 */
export function runAntiFakeAudit(
  project: AndroidProject,
  files: GeneratedFile[]
): AntiFakeViolation[] {
  const violations: AntiFakeViolation[] = [];

  for (const file of files) {
    const isCode =
      file.path.endsWith('.kt') ||
      file.path.endsWith('.java') ||
      file.path.endsWith('.ts') ||
      file.path.endsWith('.tsx');
    if (!isCode) continue;
    const isTestFile = file.path.includes('/test/') || file.path.includes('/androidTest/');
    if (isTestFile) continue;

    const lines = file.content.replace(/\r\n/g, '\n').split('\n');

    // 1. Snackbar-only placeholder button listeners (Kotlin & Java)
    const ktSnackbarRe = /setOnClickListener\s*\{\s*Snackbar\.make\([^)]+\)\.show\(\)\s*\}/g;
    const javaSnackbarRe = /setOnClickListener\s*\(\s*[a-zA-Z_][a-zA-Z0-9_]*\s*->\s*Snackbar\.make\([^)]+\)\.show\(\)\s*;?\s*\)/g;
    if (ktSnackbarRe.test(file.content) || javaSnackbarRe.test(file.content)) {
      violations.push({
        rule: 'snackbar-only-button',
        severity: 'error',
        filePath: file.path,
        message: 'Found Snackbar-only placeholder click listener instead of real business logic.',
      });
    }

    // 2. Empty click listeners
    const emptyListenerRe = /setOnClickListener\s*(?:\{\s*\}|\(\s*[a-zA-Z_][a-zA-Z0-9_]*\s*->\s*\{\s*\}\s*\))/g;
    if (emptyListenerRe.test(file.content)) {
      violations.push({
        rule: 'empty-click-listener',
        severity: 'error',
        filePath: file.path,
        message: 'Found empty setOnClickListener {} with no real action.',
      });
    }

    // 3. Hardcoded /storage/emulated/0/ path assumptions
    lines.forEach((line, idx) => {
      if (line.trim().startsWith('//') || line.trim().startsWith('*')) return;
      if (line.includes('/storage/emulated/0')) {
        violations.push({
          rule: 'hardcoded-storage-path',
          severity: 'error',
          filePath: file.path,
          line: idx + 1,
          message: 'Hardcoded /storage/emulated/0 path detected; use Android SAF / MediaStore URIs instead.',
        });
      }
      if (/\b(TODO|FIXME|PLACEHOLDER_IMPL)\b/.test(line)) {
        violations.push({
          rule: 'todo-stub',
          severity: 'warning',
          filePath: file.path,
          line: idx + 1,
          message: `Unfinished implementation marker found: "${line.trim().slice(0, 90)}"`,
        });
      }
      if (/Thread\.sleep\s*\(/.test(line) && /progress/i.test(file.content)) {
        violations.push({
          rule: 'fake-progress',
          severity: 'warning',
          filePath: file.path,
          line: idx + 1,
          message: 'Thread.sleep() detected in file referencing progress; verify no simulated progress bar.',
        });
      }
    });

    // 4. Hardcoded sample MP3 / fake user records
    if (project.plugins.includes('media3') && /"Ready · Offline"/.test(file.content)) {
      violations.push({
        rule: 'fake-sample-records',
        severity: 'error',
        filePath: file.path,
        message: 'Hardcoded sample audio list entry ("Ready · Offline") found instead of real MediaStore/SAF data.',
      });
    }
  }

  return violations;
}

/**
 * Mandatory 8-Gate AI Agent Quality Gate.
 * Strict honesty rule: NO gate receives VERIFIED / PASSED status without matching test evidence.
 */
export function evaluateQualityGates(
  project: AndroidProject,
  files: GeneratedFile[],
  evidence: QualityGateEvidence = {}
): QualityGateItem[] {
  const pkgPath = project.packageName.replace(/\./g, '/');
  const filePaths = new Set(files.map((f) => f.path));
  const violations = runAntiFakeAudit(project, files);
  const errorViolations = violations.filter((v) => v.severity === 'error');
  const requiredEngines = getDomainEngineDescriptors(project);
  const missingEngines = requiredEngines.filter(
    (eng) => !filePaths.has(`app/src/main/java/${pkgPath}/${eng.relativePath}`)
  );

  const hasLayouts = files.some((f) => f.path.startsWith('app/src/main/res/layout/') && f.path.endsWith('.xml'));
  const hasActivities = files.some((f) => f.path.endsWith('Activity.kt') || f.path.endsWith('Activity.java'));
  const hasSafHelper = filePaths.has(`app/src/main/java/${pkgPath}/storage/SafStorageManager.kt`);
  const hasTempCleanupManager =
    filePaths.has(`app/src/main/java/${pkgPath}/storage/TempAttachmentManager.kt`) ||
    filePaths.has(`app/src/main/java/${pkgPath}/storage/TempAttachmentManager.java`);
  const hasRoomDb = project.tables.length === 0 || filePaths.has(`app/src/main/java/${pkgPath}/data/AppDatabase.kt`);
  const hasJUnit = files.some((f) => f.path.includes('/test/') && f.content.includes('@Test'));
  const hasGradle = filePaths.has('build.gradle.kts') && filePaths.has('app/build.gradle.kts');

  const gates: QualityGateItem[] = [
    {
      id: 'ui_implemented',
      label: 'UI IMPLEMENTED',
      status: project.screens.length > 0 && hasLayouts && hasActivities ? 'IMPLEMENTED' : 'FAILED',
      evidence: `${project.screens.length} screen spec(s), XML layouts=${hasLayouts}, Activities=${hasActivities}.`,
      blockers: hasLayouts && hasActivities ? [] : ['Missing XML layout or Activity source file.'],
    },
    {
      id: 'business_logic_implemented',
      label: 'BUSINESS LOGIC IMPLEMENTED',
      status:
        errorViolations.length === 0 && missingEngines.length === 0 && hasRoomDb && hasTempCleanupManager
          ? 'IMPLEMENTED'
          : 'FAILED',
      evidence:
        errorViolations.length === 0
          ? `Zero anti-fake violations; ${requiredEngines.length - missingEngines.length}/${requiredEngines.length} domain engine(s) present; Room DB ready=${hasRoomDb}; Temp auto-delete=${hasTempCleanupManager}.`
          : `${errorViolations.length} anti-fake error(s) detected in generated source.`,
      blockers: [
        ...errorViolations.slice(0, 5).map((v) => `${v.filePath.split('/').pop()}: ${v.message}`),
        ...missingEngines.map((m) => `Missing native engine: ${m.relativePath}`),
        ...(hasRoomDb ? [] : ['Missing Room AppDatabase.kt']),
        ...(hasTempCleanupManager ? [] : ['Missing TempAttachmentManager auto-deletion policy']),
      ],
    },
    {
      id: 'native_integration_verified',
      label: 'NATIVE INTEGRATION VERIFIED',
      status: evidence.nativeIntegrationVerified
        ? 'VERIFIED'
        : missingEngines.length > 0
          ? 'FAILED'
          : 'NOT VERIFIED',
      evidence: evidence.nativeIntegrationVerified
        ? 'Verified on Android runtime (permissions, intents, and native plugin bridges).'
        : 'Native Kotlin/Java code exists; requires Android device/emulator runtime test to verify.',
      blockers: evidence.nativeIntegrationVerified
        ? []
        : ['Physical Android device or emulator instrumentation test has not executed yet.'],
    },
    {
      id: 'storage_verified',
      label: 'STORAGE VERIFIED',
      status: evidence.storageVerifiedOnDevice
        ? 'VERIFIED'
        : hasSafHelper
          ? 'IMPLEMENTED'
          : project.language === 'java'
            ? 'NOT VERIFIED'
            : 'FAILED',
      evidence: evidence.storageVerifiedOnDevice
        ? 'Verified SAF internal + SD card read/write/rename/delete/restore on Android device.'
        : hasSafHelper
          ? 'SafStorageManager.kt generated with persistable URI grants and 64 KB buffered streaming. Pending device test.'
          : 'No reusable SafStorageManager.kt detected.',
      blockers: evidence.storageVerifiedOnDevice
        ? []
        : ['Pending real Android SAF read/write/restart persistence test.'],
    },
    {
      id: 'editor_verified',
      label: 'EDITOR VERIFIED',
      status: evidence.editorVerified ? 'VERIFIED' : 'NOT VERIFIED',
      evidence: evidence.editorVerified
        ? 'Workspace editor automated tests passed (highlight, search/replace, undo/redo, encoding/EOL preservation, exact round-trip).'
        : 'Run automated editor test suite (scripts/verify-engineering.ts) to verify.',
      blockers: evidence.editorVerified ? [] : ['Automated editor verification not yet run.'],
    },
    {
      id: 'functional_tests_passed',
      label: 'FUNCTIONAL TESTS PASSED',
      status: evidence.unitTestsPassed
        ? 'PASSED'
        : hasJUnit
          ? 'NOT VERIFIED'
          : 'FAILED',
      evidence: evidence.unitTestsPassed
        ? 'Gradle testDebugUnitTest passed in CI.'
        : hasJUnit
          ? 'JUnit test suite generated (AppVerificationTest.kt), awaiting Gradle execution in CI or device.'
          : 'No JUnit @Test suite generated.',
      blockers: evidence.unitTestsPassed
        ? []
        : hasJUnit
          ? ['Execute Gradle testDebugUnitTest in GitHub Actions before releasing.']
          : ['Add unit tests covering core business logic.'],
    },
    {
      id: 'build_verified',
      label: 'BUILD VERIFIED',
      status: evidence.gradleBuildPassed
        ? 'VERIFIED'
        : hasGradle
          ? 'NOT VERIFIED'
          : 'FAILED',
      evidence: evidence.gradleBuildPassed
        ? 'Gradle assembleDebug succeeded with full build log archived.'
        : 'Gradle project files exist; Android SDK build has not executed in this environment.',
      blockers: evidence.gradleBuildPassed
        ? []
        : ['Run GitHub Actions build-generated-apk.yml or on-device compiler to verify Gradle compilation.'],
    },
    {
      id: 'apk_artifact_verified',
      label: 'APK ARTIFACT VERIFIED',
      status: evidence.apkVerified ? 'VERIFIED' : 'NOT VERIFIED',
      evidence: evidence.apkVerified
        ? `Verified APK (${evidence.apkPackageId || project.packageName} v${evidence.apkVersion || project.buildConfig.versionName}) via apksigner + badging.`
        : 'No verified compiled APK artifact recorded yet.',
      blockers: evidence.apkVerified
        ? []
        : ['Compile and verify APK existence, package ID, version, and signature before marking complete.'],
    },
  ];

  return gates;
}
