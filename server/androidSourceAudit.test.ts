import test from 'node:test';
import assert from 'node:assert/strict';
import { auditAndroidSourceFiles } from './androidSourceAudit.ts';

test('accepts ordinary native source without obvious placeholder markers', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun open() { startActivity(intent) } }' },
    { path: 'app/src/main/AndroidManifest.xml', content: '<manifest><application /></manifest>' },
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_open" /></LinearLayout>' },
  ]);
  assert.equal(result.valid, true);
});

test('blocks TODO and empty click handlers', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'TODO implement\nbutton.setOnClickListener { }' },
  ]);
  assert.equal(result.valid, false);
  assert.match(result.findings.map((item) => item.message).join(' '), /placeholder marker/);
  assert.match(result.findings.map((item) => item.message).join(' '), /empty click listener/);
});

test('blocks a malformed Android manifest', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/AndroidManifest.xml', content: '<manifest></manifest>' },
  ]);
  assert.equal(result.valid, false);
  assert.match(result.findings[0].message, /application root/);
});

test('does not fail when source files are not supplied', () => {
  assert.deepEqual(auditAndroidSourceFiles([]), { valid: true, findings: [] });
});

test('warns when native source has no manifest or layout files', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity' },
  ]);
  assert.equal(result.valid, true);
  assert.equal(result.findings.length, 3);
  assert.ok(result.findings.every((item) => item.severity === 'warning'));
  assert.ok(result.findings.some((item) => /No Gradle build file/.test(item.message)));
});

test('blocks Kotlin R.id references missing from supplied XML layouts', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { val view = findViewById(R.id.btn_missing) }' },
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_open" /></LinearLayout>' },
  ]);
  assert.equal(result.valid, false);
  assert.match(result.findings.map((item) => item.message).join(' '), /btn_missing/);
});

test('accepts matching ViewBinding camelCase and XML snake_case IDs', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun bind() { binding.btnOpenFile.setOnClickListener { openFile() } } }' },
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_open_file" /></LinearLayout>' },
  ]);
  assert.equal(result.valid, true);
});

test('warns when a manifest component class is not present in supplied sources', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/AndroidManifest.xml', content: '<manifest><application><activity android:name=".MissingActivity" /></application></manifest>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity' },
  ]);
  assert.ok(result.findings.some((item) => item.severity === 'warning' && /MissingActivity/.test(item.message)));
});
