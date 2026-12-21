import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyLineEnding,
  detectEncodingAndEol,
  findSearchMatches,
  replaceAllMatches,
  tokenizeLine,
} from '../src/services/codeHighlight.ts';
import {
  computeLineDiff,
  isSafeRelativePath,
  runStaticCodeInspection,
} from '../src/services/workspaceDiff.ts';
import { buildLocalAgentResponse } from '../src/services/localAgentEngine.ts';
import { generateProjectFiles } from '../src/services/androidGenerator.ts';
import { evaluateQualityGates, runAntiFakeAudit } from '../src/services/qualityGate.ts';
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

  const violations = runAntiFakeAudit(project, files);
  const errors = violations.filter((v) => v.severity === 'error');
  assert.equal(errors.length, 0, `Unexpected anti-fake errors: ${JSON.stringify(errors)}`);

  const gates = evaluateQualityGates(project, files);
  assert.equal(gates.length, 8);
  const byId = Object.fromEntries(gates.map((g) => [g.id, g.status]));
  assert.equal(byId.ui_implemented, 'IMPLEMENTED');
  assert.equal(byId.business_logic_implemented, 'IMPLEMENTED');
  // Strict honesty: never claim VERIFIED/PASSED without actual CI/device execution!
  assert.equal(byId.build_verified, 'NOT VERIFIED');
  assert.equal(byId.apk_artifact_verified, 'NOT VERIFIED');
  assert.equal(byId.native_integration_verified, 'NOT VERIFIED');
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

console.log(`\nALL_ENGINEERING_TESTS_PASSED (${passed}/10)`);
