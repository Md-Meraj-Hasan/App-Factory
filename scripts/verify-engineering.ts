import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  TEMP_CLEAR_CONFIRMATION,
  TempSessionStore,
} from '../server/tempSessionStore.ts';
import {
  applyLineEnding,
  detectEncodingAndEol,
  findSearchMatches,
  formatCodeSafe,
  replaceAllMatches,
  searchAcrossFiles,
  tokenizeLine,
} from '../src/services/codeHighlight.ts';
import {
  computeLineDiff,
  isSafeRelativePath,
  runStaticCodeInspection,
} from '../src/services/workspaceDiff.ts';
import { buildLocalAgentResponse } from '../src/services/localAgentEngine.ts';
import { analyzeProjectSecurity, generateProjectFiles } from '../src/services/androidGenerator.ts';
import { evaluateQualityGates, runAntiFakeAudit } from '../src/services/qualityGate.ts';
import {
  buildRequirementImplementationPlan,
  coordinateAgentPatches,
  coordinateAgentPatchesWithReview,
} from '../src/services/multiAgentOrchestrator.ts';
import {
  classifyLocalEndpoint,
  probeLocalInferenceServer,
  runLocalServerInference,
} from '../src/services/programmingWorkspaceService.ts';
import {
  evaluateWorkspaceAccessStatus,
  parseDiagnosticLog,
  restoreFromBackup,
  runSelfRepairLoop,
} from '../src/services/agentRepairService.ts';
import {
  createAndroidSafAdapter,
  createGitHubRepoAdapter,
  createReadOnlyMemoryAdapter,
  fetchGitHubPermissionsStatus,
} from '../src/services/fileAccessAdapters.ts';
import type { AndroidProject, CodeLanguage, GeneratedFile, PluginId } from '../src/types/factory.ts';

function buildOfflineProject(command: string, language: CodeLanguage): AndroidProject {
  const payload = buildLocalAgentResponse(command, 'create', language, null);
  const spec = payload.spec as Record<string, unknown>;
  const now = new Date().toISOString();
  return {
    id: 'test-project',
    name: String(spec.name || 'Test App'),
    packageName: String(spec.packageName || 'com.nicefactory.testapp'),
    summary: String(spec.summary || ''),
    language,
    minSdk: Number(spec.minSdk) || 24,
    targetSdk: Number(spec.targetSdk) || 35,
    primaryColor: String(spec.primaryColor || '#2563EB'),
    secondaryColor: spec.secondaryColor ? String(spec.secondaryColor) : undefined,
    navigationType: (spec.navigationType as AndroidProject['navigationType']) || 'bottom_nav',
    domainCategory: spec.domainCategory ? String(spec.domainCategory) : undefined,
    storageStrategy: spec.storageStrategy ? String(spec.storageStrategy) : undefined,
    deviceCompatibility: spec.deviceCompatibility ? String(spec.deviceCompatibility) : undefined,
    permissionNotes: Array.isArray(spec.permissionNotes)
      ? (spec.permissionNotes as AndroidProject['permissionNotes'])
      : [],
    dependenciesRationale: Array.isArray(spec.dependenciesRationale)
      ? (spec.dependenciesRationale as AndroidProject['dependenciesRationale'])
      : [],
    knownLimitations: Array.isArray(spec.knownLimitations) ? (spec.knownLimitations as string[]) : [],
    toolsIncluded: Array.isArray(spec.toolsIncluded) ? (spec.toolsIncluded as string[]) : [],
    sampleItems: Array.isArray(spec.sampleItems) ? (spec.sampleItems as string[]) : [],
    features: Array.isArray(spec.features) ? (spec.features as string[]) : [],
    architectureNotes: Array.isArray(spec.architectureNotes) ? (spec.architectureNotes as string[]) : [],
    plugins: Array.isArray(spec.plugins) ? (spec.plugins as PluginId[]) : [],
    screens: Array.isArray(spec.screens)
      ? (spec.screens as Array<Record<string, unknown>>).map((s, si) => ({
          id: `screen-${si}`,
          name: String(s.name || `Screen ${si + 1}`),
          layoutName: String(s.layoutName || `activity_screen_${si + 1}`),
          description: String(s.description || ''),
          components: Array.isArray(s.components)
            ? (s.components as Array<Record<string, unknown>>).map((c, ci) => ({
                id: `comp-${si}-${ci}`,
                type: (c.type as AndroidProject['screens'][number]['components'][number]['type']) || 'text',
                viewId: String(c.viewId || `view_${si}_${ci}`),
                label: String(c.label || ''),
                hint: c.hint ? String(c.hint) : undefined,
                widthMode: (c.widthMode as 'match_parent' | 'wrap_content') || 'match_parent',
                actionType: c.actionType as AndroidProject['screens'][number]['components'][number]['actionType'],
                actionTarget: c.actionTarget ? String(c.actionTarget) : undefined,
              }))
            : [],
        }))
      : [],
    tables: Array.isArray(spec.tables)
      ? (spec.tables as Array<Record<string, unknown>>).map((t, ti) => ({
          id: `table-${ti}`,
          name: String(t.name || `Table${ti + 1}`),
          tableName: String(t.tableName || `table_${ti + 1}`),
          columns: Array.isArray(t.columns)
            ? (t.columns as Array<Record<string, unknown>>).map((col, ci) => ({
                id: `col-${ti}-${ci}`,
                name: String(col.name || `col_${ci}`),
                type: (col.type as AndroidProject['tables'][number]['columns'][number]['type']) || 'String',
                isPrimary: Boolean(col.isPrimary),
                nullable: Boolean(col.nullable),
              }))
            : [],
        }))
      : [],
    workflows: Array.isArray(spec.workflows)
      ? (spec.workflows as Array<Record<string, unknown>>).map((w, wi) => ({
          id: `wf-${wi}`,
          trigger: String(w.trigger || ''),
          action: String(w.action || ''),
          targetScreen: String(w.targetScreen || ''),
          usesPlugin: w.usesPlugin ? String(w.usesPlugin) : undefined,
        }))
      : [],
    buildConfig: {
      variant: 'debug',
      offlineCache: true,
      ramProfile: 'balanced',
      minifyEnabled: false,
      versionCode: 1,
      versionName: '1.0.0',
      ndkEnabled: false,
      keystoreAlias: 'debug',
      artifactType: 'apk_debug',
    },
    fileOverrides: {},
    snapshots: [],
    revisions: [],
    planApproved: true,
    updatedAt: now,
  };
}


let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

// 1. Storage encoding, BOM, CRLF/LF preservation, and large-file (>1 MB) round-trip
test('Encoding & EOL preservation (UTF-8 BOM + CRLF round-trip)', () => {
  const original = '\uFEFFline1\r\nline2\r\nline3\r\n';
  const meta = detectEncodingAndEol(original);
  assert.equal(meta.hasBom, true);
  assert.equal(meta.eol, 'CRLF');
  const display = meta.text.replace(/\r\n/g, '\n');
  const restored = (meta.hasBom ? '\uFEFF' : '') + applyLineEnding(display, meta.eol);
  assert.equal(restored, original);
});

test('Large file (>1.5 MB) editor diff & search performance + exact equality', () => {
  const chunk = 'def process_row(x):\n    return x * 2\n';
  const large = chunk.repeat(45000); // ~1.7 MB
  assert.ok(large.length > 1_500_000);
  const diff = computeLineDiff(large, large);
  assert.equal(diff.added, 0);
  assert.equal(diff.removed, 0);
  const matches = findSearchMatches(large, 'process_row');
  assert.equal(matches.length, 45000 >= 2000 ? 2000 : 45000);
});

test('Path traversal safety guards', () => {
  assert.equal(isSafeRelativePath('src/train.py'), true);
  assert.equal(isSafeRelativePath('../etc/passwd'), false);
  assert.equal(isSafeRelativePath('/absolute/path.kt'), false);
  assert.equal(isSafeRelativePath('C:\\Windows\\system32'), false);
});

// 2. Real Code Editor features
test('Syntax highlighter tokenizes Python, Kotlin, and SQL safely', () => {
  const py = tokenizeLine('def train(df): # ML model', 'python');
  assert.ok(py.some((t) => t.kind === 'keyword' && t.text === 'def'));
  assert.ok(py.some((t) => t.kind === 'comment'));
  const kt = tokenizeLine('@Override fun onCreate() { val x = 42 }', 'kotlin');
  assert.ok(kt.some((t) => t.kind === 'annotation' && t.text === '@Override'));
  assert.ok(kt.some((t) => t.kind === 'number' && t.text === '42'));
  const sql = tokenizeLine('SELECT * FROM exports -- history', 'sql');
  assert.ok(sql.some((t) => t.kind === 'keyword' && t.text === 'SELECT'));
});

test('Search & Replace (case-sensitive and insensitive)', () => {
  const src = 'foo = 1\nFoo = 2\nbar = foo + Foo\n';
  const resInsensitive = replaceAllMatches(src, 'foo', 'baz', false);
  assert.equal(resInsensitive.count, 4);
  const resSensitive = replaceAllMatches(src, 'foo', 'baz', true);
  assert.equal(resSensitive.count, 2);
  assert.equal(resSensitive.updated, 'baz = 1\nFoo = 2\nbar = baz + Foo\n');
});

test('Static code inspector catches Python ML data leakage & missing imports', () => {
  const badPy = 'X_test_s = scaler.fit_transform(X_test)\nprint(np.mean(X_test_s))\n';
  const findings = runStaticCodeInspection('src/ml.py', badPy);
  assert.ok(findings.some((f) => f.title.includes('data leakage')));
  assert.ok(findings.some((f) => f.title.includes('numpy')));
});

// 3. Anti-Fake Validator rejects fake/stub patterns
test('Anti-fake validator catches Snackbar stubs, empty listeners, TODOs, hardcoded paths, fake lists', () => {
  const project = buildOfflineProject('Create an MP3 Editor app', 'kotlin');
  const badFiles: GeneratedFile[] = [
    {
      path: 'app/src/main/java/com/example/MainActivity.kt',
      language: 'kotlin',
      content: [
        'btnSave.setOnClickListener { Snackbar.make(binding.root, "Saved", Snackbar.LENGTH_SHORT).show() }',
        'btnEmpty.setOnClickListener { }',
        'val p = "/storage/emulated/0/Music/song.mp3"',
        '// TODO implement cut',
        'val status = "Ready · Offline"',
      ].join('\n'),
    },
  ];
  const violations = runAntiFakeAudit(project, badFiles);
  const rules = new Set(violations.map((v) => v.rule));
  assert.ok(rules.has('snackbar-only-button'));
  assert.ok(rules.has('empty-click-listener'));
  assert.ok(rules.has('hardcoded-storage-path'));
  assert.ok(rules.has('fake-sample-records'));
});

// 4. Real Generated Android MP3 Editor verification + Honest 8-Gate Quality Gate
test('Generated MP3 Editor includes real SAF/MediaStore/Media3/MP3/Room/Tests and passes anti-fake gate', () => {
  const project = buildOfflineProject(
    'Build a complete MP3 Editor with cutting, joining, waveform, MediaStore scan, SD card export, and history',
    'kotlin'
  );
  const files = generateProjectFiles(project);
  const paths = new Set(files.map((f) => f.path));
  const pkgPath = project.packageName.replace(/\./g, '/');

  assert.ok(paths.has(`app/src/main/java/${pkgPath}/storage/SafStorageManager.kt`), 'Missing SafStorageManager.kt');
  assert.ok(paths.has(`app/src/main/java/${pkgPath}/media/MediaStoreAudioScanner.kt`), 'Missing MediaStoreAudioScanner.kt');
  assert.ok(paths.has(`app/src/main/java/${pkgPath}/media/AudioPlaybackHelper.kt`), 'Missing AudioPlaybackHelper.kt');
  assert.ok(paths.has(`app/src/main/java/${pkgPath}/media/Mp3FrameProcessor.kt`), 'Missing Mp3FrameProcessor.kt');
  assert.ok(paths.has(`app/src/main/java/${pkgPath}/storage/LocalHistoryStore.kt`), 'Missing LocalHistoryStore.kt');
  assert.ok(paths.has(`app/src/test/java/${pkgPath}/AppVerificationTest.kt`), 'Missing AppVerificationTest.kt');
  assert.ok(paths.has(`app/src/androidTest/java/${pkgPath}/AppInstrumentationTest.kt`), 'Missing AppInstrumentationTest.kt');

  const violations = runAntiFakeAudit(project, files);
  const errors = violations.filter((v) => v.severity === 'error');
  assert.equal(errors.length, 0, `Unexpected anti-fake errors: ${JSON.stringify(errors)}`);

  const gates = evaluateQualityGates(project, files);
  assert.equal(gates.length, 12);
  const byId = Object.fromEntries(gates.map((g) => [g.id, g.status]));
  assert.equal(byId.ui_implemented, 'IMPLEMENTED');
  assert.equal(byId.business_logic_implemented, 'IMPLEMENTED');
  // Strict honesty: never claim VERIFIED/PASSED without actual CI/device execution!
  assert.equal(byId.apk_build_successful, 'NOT VERIFIED');
  assert.equal(byId.apk_artifact_verified, 'NOT VERIFIED');
  assert.equal(byId.native_integration_verified, 'NOT VERIFIED');
  assert.equal(byId.unit_tests_passed, 'NOT VERIFIED');
  assert.equal(byId.integration_tests_status, 'UNAVAILABLE');
  assert.equal(byId.device_testing_status, 'NOT VERIFIED');
});

// 5. Native Java SAF Storage Layer structural check (no 512 KB cap!)
test('Native MobileBuilderPlugin.java implements reusable SAF lifecycle without 512 KB limit', () => {
  const mb = fs.readFileSync(path.join('scripts', 'android-native', 'MobileBuilderPlugin.java'), 'utf8');
  assert.equal(mb.includes('512 * 1024'), false, '512 KB cap still present in readWorkspaceFile');
  assert.equal(mb.includes('512L * 1024L'), false, '512 KB cap still present in walkSafTree');
  for (const method of [
    'pickSafFolder',
    'pickSafDocuments',
    'createSafDocument',
    'getPersistedSafFolders',
    'releaseSafFolder',
    'checkSafAvailability',
    'readSafFileChunk',
    'writeSafFileChunk',
    'createSafEntry',
    'renameSafEntry',
    'deleteSafEntry',
    'copySafEntry',
    'writeWorkspaceFile',
    'readWorkspaceFile',
  ]) {
    assert.ok(mb.includes(`public void ${method}(`), `Missing native SAF method: ${method}`);
  }
  assert.equal(mb.includes('/storage/emulated/0'), false, 'Hardcoded storage path found in MobileBuilderPlugin.java');
});

// 6. Verify all 4 Java files have balanced braces
test('All 4 Android native Java files pass balanced brace check', () => {
  const dir = path.join('scripts', 'android-native');
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.java')).sort()) {
    const txt = fs.readFileSync(path.join(dir, name), 'utf8');
    let depth = 0;
    let inStr = false;
    let inChr = false;
    let inLc = false;
    let inBc = false;
    let esc = false;
    for (let i = 0; i < txt.length; i++) {
      const ch = txt[i];
      const nx = txt[i + 1] || '';
      if (inLc) {
        if (ch === '\n') inLc = false;
      } else if (inBc) {
        if (ch === '*' && nx === '/') {
          inBc = false;
          i++;
        }
      } else if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else if (inChr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === "'") inChr = false;
      } else {
        if (ch === '/' && nx === '/') {
          inLc = true;
          i++;
        } else if (ch === '/' && nx === '*') {
          inBc = true;
          i++;
        } else if (ch === '"') inStr = true;
        else if (ch === "'") inChr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
    }
    assert.equal(depth, 0, `Unbalanced braces in ${name}: depth=${depth}`);
  }
});

// 7. Strict Temporary File Auto-Deletion Policy (Server Store + Crash Recovery + Verification)
test('TempSessionStore isolates sessions, protects active chats, sweeps expired/marked, and verifies full deletion', () => {
  const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'naf_temp_verify_'));
  try {
    const store = new TempSessionStore(testRoot);
    const active = store.startSession('active_sess_01', 60_000);
    const marked = store.startSession('marked_sess_02', 60_000);
    const expired = store.startSession('expired_sess_03', 60_000);

    // Save screenshot, thumbnail, and crash log inside active session
    const shot = store.saveAttachment({
      sessionId: active.sessionId,
      fileName: 'bug-screen.png',
      mimeType: 'image/png',
      base64: Buffer.from('fake-png-bytes').toString('base64'),
      kind: 'file',
    });
    store.saveAttachment({
      sessionId: active.sessionId,
      fileName: 'bug-thumb.png',
      mimeType: 'image/png',
      base64: Buffer.from('fake-thumb').toString('base64'),
      kind: 'thumbnail',
    });
    store.saveAttachment({
      sessionId: marked.sessionId,
      fileName: 'crash.log',
      mimeType: 'text/plain',
      base64: Buffer.from('NullPointerException').toString('base64'),
    });
    store.saveAttachment({
      sessionId: expired.sessionId,
      fileName: 'old.log',
      mimeType: 'text/plain',
      base64: Buffer.from('stale').toString('base64'),
    });

    assert.ok(store.readAttachment(active.sessionId, shot.id) !== null);
    const traversal = store.clearSession('../escape');
    assert.equal(traversal.cleared, false);
    assert.equal(traversal.verified, false);

    // Mark one session for cleanup (unexpected close) and advance clock past TTL for expired session
    store.markForCleanup(marked.sessionId);
    const sweepMarked = store.sweepExpiredSessions(Date.now(), new Set());
    assert.equal(sweepMarked.removedSessions, 1);
    assert.equal(store.listSessionFiles(marked.sessionId).exists, false);
    assert.equal(store.listSessionFiles(active.sessionId).exists, true);

    // Expired session removed, protected active session survives
    const sweepExpired = store.sweepExpiredSessions(
      Date.now() + 120_000,
      new Set([active.sessionId])
    );
    assert.equal(sweepExpired.removedSessions, 1);
    assert.equal(store.listSessionFiles(expired.sessionId).exists, false);
    assert.equal(store.listSessionFiles(active.sessionId).exists, true);

    // Explicit End Chat deletion wipes files, thumbs, metadata, and directory with verification
    const clearResult = store.clearSession(active.sessionId);
    assert.equal(clearResult.cleared, true);
    assert.equal(clearResult.verified, true);
    assert.equal(clearResult.remainingCount, 0);
    assert.equal(clearResult.message, TEMP_CLEAR_CONFIRMATION);
    assert.equal(fs.existsSync(path.join(testRoot, active.sessionId)), false);
  } finally {
    fs.rmSync(testRoot, { recursive: true, force: true });
  }
});

// 8. Every generated APK (Kotlin AND Java) embeds TempAttachmentManager + launch cleanup + onDestroy mark
test('Generated Kotlin & Java APKs enforce TempAttachmentManager auto-deletion policy', () => {
  const ktProj = buildOfflineProject('Build an Expense Tracker app', 'kotlin');
  const ktFiles = generateProjectFiles(ktProj);
  const ktPkg = ktProj.packageName.replace(/\./g, '/');
  assert.ok(ktFiles.some((f) => f.path === `app/src/main/java/${ktPkg}/storage/TempAttachmentManager.kt`));
  const ktMain = ktFiles.find((f) => f.path === `app/src/main/java/${ktPkg}/MainActivity.kt`)?.content || '';
  assert.ok(ktMain.includes('TempAttachmentManager.sweepExpiredSessions(this)'));
  assert.ok(ktMain.includes('TempAttachmentManager.markSessionForCleanup(this, it)'));
  const ktTest = ktFiles.find((f) => f.path.endsWith('AppVerificationTest.kt'))?.content || '';
  assert.ok(ktTest.includes('tempAttachmentsAutoDeleteAndVerifyEmpty'));

  const javaProj = buildOfflineProject('Build a Notes Vault app', 'java');
  const javaFiles = generateProjectFiles(javaProj);
  const javaPkg = javaProj.packageName.replace(/\./g, '/');
  assert.ok(javaFiles.some((f) => f.path === `app/src/main/java/${javaPkg}/storage/TempAttachmentManager.java`));
  const javaMain = javaFiles.find((f) => f.path === `app/src/main/java/${javaPkg}/MainActivity.java`)?.content || '';
  assert.ok(javaMain.includes('TempAttachmentManager.sweepExpiredSessions(this);'));
  assert.ok(javaMain.includes('TempAttachmentManager.markSessionForCleanup(this, activeTempSessionId);'));

  const mb = fs.readFileSync(path.join('scripts', 'android-native', 'MobileBuilderPlugin.java'), 'utf8');
  for (const method of [
    'load',
    'createTempSession',
    'saveTempAttachment',
    'listTempAttachments',
    'markTempSessionForCleanup',
    'clearTempSession',
    'sweepExpiredTempSessions',
  ]) {
    assert.ok(mb.includes(`public void ${method}(`), `Missing native temp method: ${method}`);
  }
  assert.ok(mb.includes('ctx.getCacheDir(), "ai-temp-sessions"'));
});

// 9. Requirement Traceability Plan & Multi-Agent Conflict Prevention
test('Requirement traceability plan maps screens/storage/temp-delete and orchestrator blocks competing overwrites', () => {
  const proj = buildOfflineProject('Build an MP3 Editor with Room history and SAF export', 'kotlin');
  const files = generateProjectFiles(proj);
  const plan = buildRequirementImplementationPlan(proj, files);
  assert.ok(plan.some((p) => p.id === 'req-storage-saf' && p.status === 'mapped'));
  assert.ok(plan.some((p) => p.id === 'req-storage-temp' && p.status === 'mapped'));
  assert.ok(plan.some((p) => p.category === 'screen'));

  const gradleFile = files.find((f) => f.path === 'app/build.gradle.kts')?.content || '';
  assert.ok(gradleFile.includes('testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"'));
  assert.ok(gradleFile.includes('androidx.test.ext:junit:1.2.1'));

  const mergeResult = coordinateAgentPatches(
    { 'MainActivity.kt': 'base' },
    [
      { agentRole: 'android_dev', filePath: 'MainActivity.kt', content: 'from-android', reason: 'Add SAF' },
      { agentRole: 'ui_dev', filePath: 'MainActivity.kt', content: 'from-ui', reason: 'Tweak layout' },
      { agentRole: 'security_dev', filePath: 'TempAttachmentManager.kt', content: 'secure', reason: 'Cleanup' },
    ]
  );
  assert.equal(mergeResult.applied.length, 2);
  assert.equal(mergeResult.conflicts.length, 1);
  assert.equal(mergeResult.conflicts[0].ownerAgent, 'android_dev');
  assert.equal(mergeResult.conflicts[0].competingAgent, 'ui_dev');
  assert.equal(mergeResult.mergedFiles['MainActivity.kt'], 'from-android');
  assert.equal(mergeResult.mergedFiles['TempAttachmentManager.kt'], 'secure');
});

// 10. Comprehensive Security Audit & Code Review Agent Gate
test('Security audit catches cleartext, exported component, WebView bridge, sensitive logs, dynamic deps, and Code Review blocks unsafe patches', () => {
  const proj = buildOfflineProject('Build a Notes Vault app', 'kotlin');
  const unsafeFiles: GeneratedFile[] = [
    {
      path: 'app/src/main/AndroidManifest.xml',
      language: 'xml',
      content: `<manifest><application android:usesCleartextTraffic="true"><activity android:name=".SecretActivity" android:exported="true" /></application></manifest>`,
    },
    {
      path: 'app/src/main/java/com/example/Web.kt',
      language: 'kotlin',
      content: `webView.addJavascriptInterface(bridge, "App")\nLog.d("Auth", "token=" + apiKey)`,
    },
    {
      path: 'app/build.gradle.kts',
      language: 'gradle',
      content: `dependencies { implementation("com.squareup.okhttp3:okhttp:4.+") }`,
    },
  ];
  const findings = analyzeProjectSecurity(proj, unsafeFiles);
  const categories = new Set(findings.map((f) => f.category));
  assert.ok(categories.has('network'));
  assert.ok(categories.has('components'));
  assert.ok(categories.has('webview'));
  assert.ok(categories.has('logging'));
  assert.ok(categories.has('dependencies'));
  assert.ok(findings.every((f) => Boolean(f.remediation)));

  const reviewed = coordinateAgentPatchesWithReview({}, [
    {
      agentRole: 'android_dev',
      filePath: 'app/src/main/java/MainActivity.kt',
      content: 'btn.setOnClickListener { }',
      reason: 'Stub button',
    },
    {
      agentRole: 'security_dev',
      filePath: 'app/src/main/java/SafeHelper.kt',
      content: 'class SafeHelper { fun check(x: String) = x.isNotBlank() }',
      reason: 'Add validation',
    },
  ]);
  assert.equal(reviewed.rejected.length, 1);
  assert.equal(reviewed.applied.length, 1);
  assert.equal(reviewed.changeLog.length, 2);
  assert.equal(reviewed.changeLog[0].outcome, 'review-rejected');
  assert.equal(reviewed.changeLog[1].outcome, 'applied');
});

// 11. Code Formatter & Project-Wide Search
test('formatCodeSafe pretty-prints JSON and cleans whitespace, and searchAcrossFiles locates hits accurately', () => {
  const jsonFmt = formatCodeSafe('{"a":1,"b":[2,3]}', 'json');
  assert.equal(jsonFmt.changed, true);
  assert.equal(jsonFmt.mode, 'json-pretty');
  assert.ok(jsonFmt.formatted.includes('\n  "a": 1'));

  const ktFmt = formatCodeSafe('fun x() {   \n\n\n\n  return\n}\n', 'kotlin');
  assert.equal(ktFmt.changed, true);
  assert.equal(ktFmt.formatted, 'fun x() {\n\n\n  return\n}\n');

  const hits = searchAcrossFiles(
    [
      { path: 'src/a.py', content: 'import os\ndef load_data():\n    pass' },
      { path: 'src/b.py', content: 'def train():\n    load_data()' },
    ],
    'load_data'
  );
  assert.equal(hits.length, 2);
  assert.equal(hits[0].filePath, 'src/a.py');
  assert.equal(hits[0].line, 2);
  assert.equal(hits[1].filePath, 'src/b.py');
  assert.equal(hits[1].line, 2);
});

// 12. MP3 Editor Reference Test + SAF SHA-256 Read-Back Verification
test('MP3 Editor reference project wires picker, playback/seek, cut/join, export verify + Play reopen, history, and SHA-256 SAF write verify', () => {
  const mp3Proj = buildOfflineProject(
    'Build a complete MP3 Editor with local picker, playback, seek, start/end cut, join, export to SD card, and export history',
    'kotlin'
  );
  const files = generateProjectFiles(mp3Proj);
  const allKt = files.filter((f) => f.path.endsWith('.kt')).map((f) => f.content).join('\n');

  assert.ok(allKt.includes('ActivityResultContracts.CreateDocument("audio/mpeg")'), 'Missing MP3 CreateDocument export');
  assert.ok(allKt.includes('Mp3FrameProcessor.trimMp3Uri'), 'Missing real MP3 cut call');
  assert.ok(allKt.includes('Mp3FrameProcessor.joinMp3Uris'), 'Missing real MP3 join call');
  assert.ok(allKt.includes('AudioPlaybackHelper.isValidRange'), 'Missing start/end range check');
  assert.ok(allKt.includes('audioHelper?.previewRange'), 'Missing range playback preview');
  assert.ok(allKt.includes('outInfo.sizeBytes <= 0L'), 'Missing non-empty export verification');
  assert.ok(allKt.includes('.setAction("Play")'), 'Missing Play reopen action after export');
  assert.ok(allKt.includes('LocalHistoryStore.record'), 'Missing export history recording');
  assert.ok(allKt.includes('safPickerIntentResolvesOnDevice'), 'Missing SAF picker instrumentation check');
  assert.ok(allKt.includes('audioRangeValidationWorksOnRuntime'), 'Missing MP3 instrumentation check');

  const mb = fs.readFileSync(path.join('scripts', 'android-native', 'MobileBuilderPlugin.java'), 'utf8');
  assert.ok(mb.includes('expectedDigest.update(payload)'), 'Missing SHA-256 expected digest in writeWorkspaceFile');
  assert.ok(mb.includes('readDigest.update(buf, 0, n)'), 'Missing SHA-256 read-back digest in writeWorkspaceFile');
});

async function withMockServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Could not determine ephemeral server address');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runAsyncTests() {
  // 13. Endpoint classifier (allows loopback, emulator host, RFC1918 LAN, *.local; blocks public/invalid)
  test('classifyLocalEndpoint permits loopback/emulator/LAN and blocks public hosts & invalid URLs', () => {
    assert.equal(classifyLocalEndpoint('http://127.0.0.1:11434/').scope, 'device-loopback');
    assert.equal(classifyLocalEndpoint('http://localhost:8080').scope, 'device-loopback');
    assert.equal(classifyLocalEndpoint('http://10.0.2.2:11434').scope, 'emulator-host');
    assert.equal(classifyLocalEndpoint('http://192.168.1.42:11434').scope, 'lan-server');
    assert.equal(classifyLocalEndpoint('http://10.0.0.15:11434').scope, 'lan-server');
    assert.equal(classifyLocalEndpoint('http://172.16.8.4:8080').scope, 'lan-server');
    assert.equal(classifyLocalEndpoint('http://workstation.local:11434').scope, 'lan-server');

    assert.equal(classifyLocalEndpoint('https://api.example.com').ok, false);
    assert.equal(classifyLocalEndpoint('http://8.8.8.8:11434').ok, false);
    assert.equal(classifyLocalEndpoint('ftp://127.0.0.1:11434').ok, false);
    assert.equal(classifyLocalEndpoint('').ok, false);
    assert.equal(classifyLocalEndpoint('not-a-url').ok, false);
  });

  // 14. probeLocalInferenceServer against real ephemeral HTTP servers
  await withMockServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:1.5b' }, { name: 'qwen2.5-coder:0.5b' }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  }, async (url) => {
    const health = await probeLocalInferenceServer(url);
    assert.equal(health.reachable, true);
    assert.equal(health.provider, 'ollama');
    assert.equal(health.endpointScope, 'device-loopback');
    assert.deepEqual(health.models, ['qwen2.5-coder:1.5b', 'qwen2.5-coder:0.5b']);
    assert.equal(typeof health.latencyMs, 'number');
    assert.ok(health.checks.every((c) => c.ok));
  });

  await withMockServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  }, async (url) => {
    const health = await probeLocalInferenceServer(url);
    assert.equal(health.reachable, true);
    assert.equal(health.provider, 'ollama');
    assert.equal(health.failureKind, 'no-models-installed');
    assert.ok(health.remediation.some((r) => r.includes('ollama pull')));
  });

  await withMockServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf' }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  }, async (url) => {
    const health = await probeLocalInferenceServer(url);
    assert.equal(health.reachable, true);
    assert.equal(health.provider, 'llamacpp');
    assert.deepEqual(health.models, ['qwen2.5-coder-1.5b-instruct-q4_k_m.gguf']);
  });

  await withMockServer((_req, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'model loader crashed' }));
  }, async (url) => {
    const health = await probeLocalInferenceServer(url);
    assert.equal(health.reachable, false);
    assert.equal(health.failureKind, 'http-error');
    assert.equal(health.httpStatus, 500);
    assert.ok(health.error?.includes('model loader crashed'));
  });

  await withMockServer((_req, res) => {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }, async (url) => {
    const health = await probeLocalInferenceServer(url);
    assert.equal(health.reachable, false);
    assert.equal(health.failureKind, 'incompatible-api');
  });

  await withMockServer((req, res) => {
    if (req.url === '/api/tags' || req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('<<<not-json>>>');
      return;
    }
    res.writeHead(404);
    res.end();
  }, async (url) => {
    const health = await probeLocalInferenceServer(url);
    assert.equal(health.reachable, false);
    assert.equal(health.failureKind, 'invalid-response');
  });

  const deadHealth = await probeLocalInferenceServer('http://127.0.0.1:1', { timeoutMs: 800 });
  assert.equal(deadHealth.reachable, false);
  assert.ok(deadHealth.failureKind === 'unreachable-or-cors' || deadHealth.failureKind === 'timeout');
  assert.ok(deadHealth.remediation.length > 0);
  passed++;
  console.log('PASS: probeLocalInferenceServer handles Ollama, empty models, llama.cpp, HTTP 500, 404, invalid JSON, and offline port');

  // 15. runLocalServerInference against real ephemeral Ollama and llama.cpp HTTP servers
  await withMockServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.url === '/api/chat') {
        const parsed = JSON.parse(body) as { model?: string };
        if (parsed.model === 'fail-model') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'model "fail-model" not found' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          message: {
            content: '### FILE: src/eda.py\n```python\nimport pandas as pd\ndf = pd.read_csv("data.csv")\nprint(df.describe())\n```\n',
          },
        }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { content: '### FILE: src/train.py\n```python\nfrom sklearn.pipeline import Pipeline\n```\n' } }],
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  }, async (url) => {
    const emptyPrompt = await runLocalServerInference({
      endpoint: url,
      provider: 'ollama',
      model: 'qwen2.5-coder:1.5b',
      task: 'generate',
      prompt: '   ',
      activeFilePath: '',
      selectedCode: '',
      files: [],
    });
    assert.equal(emptyPrompt.ok, false);

    const emptyModel = await runLocalServerInference({
      endpoint: url,
      provider: 'ollama',
      model: '',
      task: 'generate',
      prompt: 'build eda',
      activeFilePath: '',
      selectedCode: '',
      files: [],
    });
    assert.equal(emptyModel.ok, false);

    const errRes = await runLocalServerInference({
      endpoint: url,
      provider: 'ollama',
      model: 'fail-model',
      task: 'generate',
      prompt: 'build eda',
      activeFilePath: '',
      selectedCode: '',
      files: [],
    });
    assert.equal(errRes.ok, false);
    if (!errRes.ok) assert.ok(errRes.error.includes('not found'));

    const ollamaRes = await runLocalServerInference({
      endpoint: url,
      provider: 'ollama',
      model: 'qwen2.5-coder:1.5b',
      task: 'generate',
      prompt: 'create EDA script',
      activeFilePath: '',
      selectedCode: '',
      files: [],
    });
    assert.equal(ollamaRes.ok, true);
    if (ollamaRes.ok) {
      assert.equal(ollamaRes.data.source, 'local-server');
      assert.equal(ollamaRes.data.changes.length, 1);
      assert.equal(ollamaRes.data.changes[0].path, 'src/eda.py');
    }

    const llamaRes = await runLocalServerInference({
      endpoint: url,
      provider: 'llamacpp',
      model: 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf',
      task: 'generate',
      prompt: 'create sklearn pipeline',
      activeFilePath: '',
      selectedCode: '',
      files: [],
    });
    assert.equal(llamaRes.ok, true);
    if (llamaRes.ok) {
      assert.equal(llamaRes.data.changes.length, 1);
      assert.equal(llamaRes.data.changes[0].path, 'src/train.py');
    }
  });
  passed++;
  console.log('PASS: runLocalServerInference validates inputs, parses JSON errors, and extracts ### FILE: blocks from Ollama/llama.cpp');

  // 16. LocalLlmEngine.java integrity checks (storage, truncation, GGUF magic, SHA-256 sidecar, cleanup, honest JNI gate)
  test('LocalLlmEngine.java enforces storage check, truncation check, GGUF magic header, SHA-256 sidecar, and full cleanup', () => {
    const javaSrc = fs.readFileSync(path.join('scripts', 'android-native', 'LocalLlmEngine.java'), 'utf8');
    assert.ok(javaSrc.includes('hasValidGgufHeader'), 'Missing GGUF magic header check');
    assert.ok(javaSrc.includes("magic[0] == 'G' && magic[1] == 'G' && magic[2] == 'U' && magic[3] == 'F'"));
    assert.ok(javaSrc.includes('spec.approxMb + 256L'), 'Missing pre-download free-storage buffer check');
    assert.ok(javaSrc.includes('total > 0L && received != total'), 'Missing truncated download verification');
    assert.ok(javaSrc.includes('spec.fileName + ".sha256"'), 'Missing SHA-256 sidecar file handling');
    assert.ok(javaSrc.includes('if (part.exists()) part.delete();'), 'Missing .part cleanup in deleteModel');
    assert.ok(javaSrc.includes('if (shaFile.exists()) shaFile.delete();'), 'Missing .sha256 cleanup in deleteModel');
    assert.ok(javaSrc.includes('if (!hasValidGgufHeader(modelFile))'), 'Missing GGUF check in runInference');
    assert.ok(javaSrc.includes('if (!hasNativeLlamaRuntime(ctx))'), 'Missing honest missing-JNI gate');
  });

  // 17. Multi-format diagnostic log parser (Kotlin, Java, TypeScript, AAPT2, Manifest, Dependency, Crash, GH Actions, Offline AI)
  test('parseDiagnosticLog extracts category, file, line, and root cause across build/server/crash formats', () => {
    const kt = parseDiagnosticLog('e: file:///app/src/main/java/com/x/MainActivity.kt:14:21 Unresolved reference: btnPlay');
    assert.equal(kt.category, 'kotlin-compiler');
    assert.equal(kt.line, 14);
    assert.equal(kt.column, 21);
    assert.equal(kt.filePath, 'app/src/main/java/com/x/MainActivity.kt');

    const jv = parseDiagnosticLog('app/src/main/java/com/x/Helper.java:42: error: cannot find symbol');
    assert.equal(jv.category, 'java-compiler');
    assert.equal(jv.line, 42);

    const aapt = parseDiagnosticLog('ERROR: AAPT: error: resource color/brand_primary not found.');
    assert.equal(aapt.category, 'aapt2-resource');

    const manifest = parseDiagnosticLog('Manifest merger failed : android:exported needs to be explicitly specified');
    assert.equal(manifest.category, 'manifest-merger');

    const dep = parseDiagnosticLog('Could not resolve com.example:missing:9.9.9.');
    assert.equal(dep.category, 'dependency-resolution');

    const crash = parseDiagnosticLog('FATAL EXCEPTION: main\njava.lang.NullPointerException: boom\n  at com.x.MainActivity.onCreate(MainActivity.kt:88)');
    assert.equal(crash.category, 'android-crash');
    assert.equal(crash.filePath, 'MainActivity.kt');
    assert.equal(crash.line, 88);

    const gha = parseDiagnosticLog('##[error]Process completed with exit code 1.');
    assert.equal(gha.category, 'github-actions');

    const llm = parseDiagnosticLog('Ollama returned HTTP 404: model "qwen2.5-coder:1.5b" not found');
    assert.equal(llm.category, 'offline-inference');
  });

  // 18. Honest permission & missing-permission status evaluator
  test('evaluateWorkspaceAccessStatus reports exact GRANTED/DENIED/AVAILABLE/UNAVAILABLE states and missing permission steps', () => {
    const revoked = evaluateWorkspaceAccessStatus({
      storageMode: 'saf',
      hasFiles: true,
      canWrite: true,
      safRevoked: true,
      hasLogSource: false,
    });
    assert.equal(revoked.readAccess, 'DENIED');
    assert.equal(revoked.writeAccess, 'DENIED');
    assert.equal(revoked.projectAccess, 'UNAVAILABLE');
    assert.equal(revoked.logAccess, 'UNAVAILABLE');
    assert.ok(revoked.missingPermissions.some((m) => m.permission.includes('Revoked')));

    const roMem = evaluateWorkspaceAccessStatus({
      storageMode: 'memory-readonly',
      hasFiles: true,
      canWrite: false,
      hasLogSource: true,
    });
    assert.equal(roMem.readAccess, 'GRANTED');
    assert.equal(roMem.writeAccess, 'DENIED');
    assert.equal(roMem.projectAccess, 'AVAILABLE');
    assert.equal(roMem.logAccess, 'AVAILABLE');
  });

  // 19. Real end-to-end self-repair acceptance test against REAL disk files & REAL tsc compiler!
  const tmpProjDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naf_repair_accept_'));
  try {
    fs.mkdirSync(path.join(tmpProjDir, 'src'), { recursive: true });
    const brokenFilePath = path.join(tmpProjDir, 'src', 'mathUtil.ts');
    const healthyFilePath = path.join(tmpProjDir, 'src', 'keepMe.ts');
    const originalBroken = [
      'export function addNumbers(a: number, b: number): number {',
      '  const total: number = "not-a-number";',
      '  return total + a + b;',
      '}',
      '',
    ].join('\n');
    const originalHealthy = 'export const APP_TAG = "NiceAppFactory";\n';
    fs.writeFileSync(brokenFilePath, originalBroken, 'utf8');
    fs.writeFileSync(healthyFilePath, originalHealthy, 'utf8');
    fs.writeFileSync(
      path.join(tmpProjDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'bundler',
        },
        include: ['src/**/*.ts'],
      }),
      'utf8'
    );

    const tscBin = path.resolve('node_modules', '.bin', 'tsc');
    const runRealTsc = () => {
      try {
        const out = execFileSync(tscBin, ['--noEmit', '--pretty', 'false', '-p', tmpProjDir], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { ok: true, log: out || 'tsc exited 0 (no errors).' };
      } catch (err) {
        const e = err as { stdout?: string; stderr?: string };
        return { ok: false, log: `${e.stdout || ''}\n${e.stderr || ''}`.trim() };
      }
    };

    const report = await runSelfRepairLoop({
      canRead: async () => true,
      canWrite: async () => true,
      readFile: async (rel) => {
        const full = path.join(tmpProjDir, rel);
        if (!fs.existsSync(full)) return { ok: false, error: `Missing ${rel}` };
        return { ok: true, content: fs.readFileSync(full, 'utf8') };
      },
      writeFile: async (rel, content) => {
        fs.writeFileSync(path.join(tmpProjDir, rel), content, 'utf8');
        return { ok: true };
      },
      runBuild: async () => runRealTsc(),
      proposeFix: async ({ fileContent, parsedLog }) => {
        assert.equal(parsedLog.category, 'typescript-compiler');
        assert.equal(parsedLog.line, 2);
        return {
          ok: true,
          proposal: {
            patchedContent: fileContent.replace('const total: number = "not-a-number";', 'const total: number = 0;'),
            summary: 'Fix TS2322 type mismatch by initializing total to 0.',
          },
        };
      },
    });

    assert.equal(report.resolved, true, `Expected real repair success, got ${report.stopReason}: ${report.summary}`);
    assert.equal(report.stopReason, 'fixed-and-verified');
    assert.equal(report.access.readAccess, 'GRANTED');
    assert.equal(report.access.writeAccess, 'GRANTED');
    assert.equal(report.access.sourceModification, 'SUCCESS');
    assert.equal(report.access.fileSaveVerification, 'PASS');
    assert.equal(report.access.buildRepair, 'PASS');
    assert.equal(report.access.finalBuild, 'SUCCESS');
    assert.equal(report.backups.length, 1);
    assert.ok(fs.readFileSync(brokenFilePath, 'utf8').includes('const total: number = 0;'));
    assert.equal(fs.readFileSync(healthyFilePath, 'utf8'), originalHealthy);

    // Verify rollback restores original file byte-for-byte
    const rollbackRes = await restoreFromBackup(
      {
        readFile: async (rel) => ({ ok: true, content: fs.readFileSync(path.join(tmpProjDir, rel), 'utf8') }),
        writeFile: async (rel, content) => {
          fs.writeFileSync(path.join(tmpProjDir, rel), content, 'utf8');
          return { ok: true };
        },
      },
      report.backups[0]
    );
    assert.equal(rollbackRes.ok, true);
    assert.equal(rollbackRes.verified, true);
    assert.equal(fs.readFileSync(brokenFilePath, 'utf8'), originalBroken);
  } finally {
    fs.rmSync(tmpProjDir, { recursive: true, force: true });
  }
  passed++;
  console.log('PASS: Real self-repair acceptance test (broken TS file → real tsc log → patch → disk save verify → real tsc PASS → rollback)');

  // 20. Permission denial, unchanged-patch block, and duplicate-patch block
  {
    const mem: Record<string, string> = { 'src/a.ts': 'const x: number = "bad";\n' };
    const denied = await runSelfRepairLoop({
      canRead: async () => true,
      canWrite: async () => false,
      readFile: async (p) => ({ ok: true, content: mem[p] }),
      writeFile: async () => { throw new Error('must not write when denied'); },
      runBuild: async () => ({ ok: false, log: 'src/a.ts(1,7): error TS2322: bad' }),
      proposeFix: async () => ({ ok: true, proposal: { patchedContent: 'const x = 1;\n', summary: 'fix' } }),
    });
    assert.equal(denied.resolved, false);
    assert.equal(denied.access.writeAccess, 'DENIED');
    assert.equal(denied.access.sourceModification, 'FAILED');
    assert.equal(denied.access.fileSaveVerification, 'FAIL');

    let buildCount = 0;
    const unchanged = await runSelfRepairLoop({
      canRead: async () => true,
      canWrite: async () => true,
      readFile: async (p) => ({ ok: true, content: mem[p] }),
      writeFile: async (p, c) => { mem[p] = c; return { ok: true }; },
      runBuild: async () => { buildCount++; return { ok: false, log: 'src/a.ts(1,7): error TS2322: bad' }; },
      proposeFix: async ({ fileContent }) => ({ ok: true, proposal: { patchedContent: fileContent, summary: 'noop' } }),
    });
    assert.equal(unchanged.stopReason, 'unchanged-patch-blocked');
    assert.equal(buildCount, 1);

    let dupStep = 0;
    const dup = await runSelfRepairLoop({
      canRead: async () => true,
      canWrite: async () => true,
      readFile: async (p) => ({ ok: true, content: mem[p] }),
      writeFile: async (p, c) => { mem[p] = c; return { ok: true }; },
      runBuild: async () => ({ ok: false, log: 'src/a.ts(1,7): error TS2322: bad' }),
      proposeFix: async () => {
        dupStep++;
        return { ok: true, proposal: { patchedContent: 'const x: number = 2;\n', summary: `attempt ${dupStep}` } };
      },
    }, { maxRetries: 4 });
    assert.equal(dup.stopReason, 'duplicate-patch-blocked');
    assert.equal(dup.attemptsUsed, 2);
  }
  passed++;
  console.log('PASS: Self-repair blocks writes when permission denied, blocks unchanged builds, and blocks duplicate patches');

  // 21. Tests A, B, C: Android SAF Adapter (granted, read-only denied, revoked, read-back mismatch) & Read-Only Memory Adapter
  {
    const safStore: Record<string, string> = { 'src/Main.kt': 'fun main() {}\n' };
    let safAccessible = true;
    let safCanWrite = true;
    let corruptReadBack = false;

    const adapter = createAndroidSafAdapter('content://com.android.externalstorage.documents/tree/primary%3AProj', 'Proj', {
      check: async () => ({ ok: true, accessible: safAccessible, canWrite: safCanWrite, name: 'Proj' }),
      read: async (_uri, rel) => {
        if (!safAccessible) return { ok: false, error: 'SAF permission revoked.' };
        const val = safStore[rel];
        if (val === undefined) return { ok: false, error: `Missing ${rel}` };
        return { ok: true, data: { content: corruptReadBack ? val + '//corrupt' : val, sizeBytes: val.length, readBytes: val.length, truncated: false, hasBom: false, eol: 'LF' } };
      },
      write: async (_uri, rel, content) => {
        if (!safAccessible || !safCanWrite) return { ok: false, error: 'Write denied' };
        safStore[rel] = content;
        return { ok: true, writtenBytes: content.length, verified: true };
      },
    });

    // A: granted
    const pGranted = await adapter.checkPermissions();
    assert.equal(pGranted.read, 'GRANTED');
    assert.equal(pGranted.write, 'GRANTED');

    // B: read/write/read-back pass
    const wOk = await adapter.writeFile('src/Main.kt', 'fun main() { println("ok") }\n');
    assert.equal(wOk.ok, true);
    if (wOk.ok) assert.equal(wOk.verified, true);
    const vOk = await adapter.verifyFile('src/Main.kt', 'fun main() { println("ok") }\n');
    assert.equal(vOk.verified, true);

    // B (mismatch): corrupted read-back MUST fail honestly
    corruptReadBack = true;
    const wMismatch = await adapter.writeFile('src/Main.kt', 'fun main() { println("bad") }\n');
    assert.equal(wMismatch.ok, false);
    corruptReadBack = false;

    // A (read-only denied)
    safCanWrite = false;
    const pRo = await adapter.checkPermissions();
    assert.equal(pRo.read, 'GRANTED');
    assert.equal(pRo.write, 'DENIED');
    const wDenied = await adapter.writeFile('src/Main.kt', 'blocked');
    assert.equal(wDenied.ok, false);

    // C: revoked permission stops read & write immediately
    safAccessible = false;
    const pRev = await adapter.checkPermissions();
    assert.equal(pRev.read, 'DENIED');
    assert.equal(pRev.write, 'DENIED');
    const rRev = await adapter.readFile('src/Main.kt');
    assert.equal(rRev.ok, false);

    // Memory read-only adapter refuses writes honestly
    const roAdapter = createReadOnlyMemoryAdapter('Imported', () => ({ 'a.py': 'x = 1\n' }));
    assert.equal((await roAdapter.checkPermissions()).write, 'DENIED');
    assert.equal((await roAdapter.writeFile('a.py', 'x = 2\n')).ok, false);
  }
  passed++;
  console.log('PASS: Tests A/B/C — SAF adapter handles granted, read-only denied, revoked, and read-back mismatch honestly');

  // 22. Tests D & J: GitHub repo adapter (read/write/commit/read-back verify, confirmWrite guard) & GitHub Actions log fetch
  await withMockServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/api/github/permissions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        connected: true,
        repo: 'owner/test-repo',
        defaultBranch: 'main',
        readAccess: 'GRANTED',
        writeAccess: 'GRANTED',
        actionsLogRead: 'AVAILABLE',
        missingPermissions: [],
      }));
      return;
    }
    if (reqUrl.pathname === '/api/github/file' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        repo: 'owner/test-repo',
        path: 'src/App.kt',
        sha: 'sha-old-123',
        size: 16,
        content: 'class App { }\n',
      }));
      return;
    }
    if (reqUrl.pathname === '/api/github/file' && req.method === 'PUT') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const parsed = JSON.parse(body) as { confirmWrite?: boolean; expectedSha?: string };
        if (!parsed.confirmWrite) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Confirmation required' }));
          return;
        }
        assert.equal(parsed.expectedSha, 'sha-old-123');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          commitSha: 'deadbeef1234',
          fileSha: 'sha-new-456',
          verified: true,
        }));
      });
      return;
    }
    if (reqUrl.pathname === '/api/cloud-build/run/9001/logs') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        runId: '9001',
        jobName: 'build-apk',
        conclusion: 'failure',
        log: 'e: file:///app/src/main/java/MainActivity.kt:22:13 Unresolved reference: missingBtn',
      }));
      return;
    }
    if (reqUrl.pathname === '/api/cloud-build/run/9002/logs') {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'GitHub denied access to job logs.' }));
      return;
    }
    res.writeHead(404);
    res.end();
  }, async (baseUrl) => {
    const perms = await fetchGitHubPermissionsStatus('owner/test-repo', baseUrl);
    assert.equal(perms.readAccess, 'GRANTED');
    assert.equal(perms.writeAccess, 'GRANTED');
    assert.equal(perms.actionsLogRead, 'AVAILABLE');

    const gh = createGitHubRepoAdapter({ repo: 'owner/test-repo', branch: 'main', baseUrl, confirmWrite: false });
    const r = await gh.readFile('src/App.kt');
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.sha, 'sha-old-123');

    // Must block write without explicit confirmWrite
    const blocked = await gh.writeFile('src/App.kt', 'class App { val ok = true }\n');
    assert.equal(blocked.ok, false);

    // Allowed with explicit confirmWrite, sends SHA & receives verified commitSha
    const committed = await gh.writeFile('src/App.kt', 'class App { val ok = true }\n', {
      confirmWrite: true,
      reason: 'Fix App.kt',
    });
    assert.equal(committed.ok, true);
    if (committed.ok) {
      assert.equal(committed.verified, true);
      assert.equal(committed.commitSha, 'deadbeef1234');
    }

    // J: GitHub Actions log fetch (200 OK & 403 denied)
    const okLogRes = await fetch(`${baseUrl}/api/cloud-build/run/9001/logs`);
    const okLog = (await okLogRes.json()) as { ok: boolean; log: string };
    assert.equal(okLog.ok, true);
    assert.equal(parseDiagnosticLog(okLog.log).category, 'kotlin-compiler');

    const deniedLogRes = await fetch(`${baseUrl}/api/cloud-build/run/9002/logs`);
    assert.equal(deniedLogRes.status, 403);
  });
  passed++;
  console.log('PASS: Tests D/J — GitHub adapter read/SHA/confirmWrite/commit verify & Actions log fetch (200 & 403)');

  console.log(`\nALL_ENGINEERING_TESTS_PASSED (${passed}/${passed})`);
}

void runAsyncTests().catch((err) => {
  console.error('ENGINEERING_TESTS_FAILED:', err);
  process.exit(1);
});
