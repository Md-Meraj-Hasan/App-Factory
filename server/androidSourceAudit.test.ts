import test from 'node:test';
import assert from 'node:assert/strict';
import { auditAndroidSourceFiles } from './androidSourceAudit.ts';

test('accepts ordinary native source without obvious placeholder markers', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun open() { startActivity(intent) }; fun bind() { binding.btnOpen.setOnClickListener { open() } } }' },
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
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { val view = findViewById(R.id.btn_missing); fun bind() { binding.btnOpen.setOnClickListener { open() } } }' },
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


test('blocks XML buttons without a matching native click listener', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><com.google.android.material.button.MaterialButton android:id="@+id/btn_export" android:text="Export" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun setup() { binding.btnPlay.setOnClickListener { play() } } }' },
  ]);
  assert.equal(result.valid, false);
  assert.match(result.findings.map((item) => item.message).join(' '), /btn_export.*no matching Kotlin/);
});

test('does not accept an unrelated listener near an XML ID reference', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun setup() { val id = R.id.btn_export; binding.btnOther.setOnClickListener { exportFile() } } }' },
  ]);
  assert.equal(result.valid, false);
  assert.match(result.findings.map((item) => item.message).join(' '), /btn_export.*no matching Kotlin/);
});

test('accepts a direct findViewById XML ID click listener', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun setup() { findViewById<Button>(R.id.btn_export).setOnClickListener { exportFile() } } }' },
  ]);
  assert.equal(result.valid, true);
});

test('accepts XML buttons wired through matching ViewBinding listeners', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><com.google.android.material.button.MaterialButton android:id="@+id/btn_export_file" android:text="Export" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun setup() { binding.btnExportFile.setOnClickListener { exportFile() } } }' },
  ]);
  assert.equal(result.valid, true);
});

test('accepts XML android:onClick when the matching native method is declared', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun exportFile(view: View) { export() } }' },
  ]);
  assert.equal(result.valid, true);
});

test('blocks XML android:onClick when its native method is missing', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun open() { } }' },
  ]);
  assert.equal(result.valid, false);
  assert.match(result.findings.map((item) => item.message).join(' '), /android:onClick method/);
});

test('rejects empty and comment-only Kotlin android:onClick handlers', () => {
  const xml = { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' };
  for (const body of ['', '// nothing implemented', '/* not implemented */']) {
    const result = auditAndroidSourceFiles([
      xml,
      { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun exportFile(view: View) { ' + body + ' } }' },
    ]);
    assert.equal(result.valid, false, 'empty/comment-only Kotlin handler must be rejected');
  }
});

test('rejects multiline comment-only and return-only XML click handlers', () => {
  const xml = { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' };
  for (const body of ['\n  // no operation\n  ', '\n  /* no operation */\n  ', 'return;', 'return Unit;']) {
    const result = auditAndroidSourceFiles([
      xml,
      { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun exportFile(view: View) {' + body + '} }' },
    ]);
    assert.equal(result.valid, false, 'no-op handler body must be rejected');
  }
});

test('rejects empty Java android:onClick handlers', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.java', content: 'public class MainActivity { public void exportFile(View view) { /* no operation */ } }' },
  ]);
  assert.equal(result.valid, false);
});

test('accepts a public Java android:onClick method with a View parameter', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.java', content: 'public class MainActivity { public void exportFile(View view) { export(); } }' },
  ]);
  assert.equal(result.valid, true);
});

test('rejects private or incorrectly typed android:onClick methods', () => {
  const privateResult = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { private fun exportFile(view: View) { export() } }' },
  ]);
  const wrongTypeResult = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { fun exportFile(view: String) { export() } }' },
  ]);
  assert.equal(privateResult.valid, false);
  assert.equal(wrongTypeResult.valid, false);
});

test('rejects private Java and incorrectly typed Java android:onClick methods', () => {
  const xml = { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' };
  const privateResult = auditAndroidSourceFiles([
    xml,
    { path: 'app/src/main/java/com/example/MainActivity.java', content: 'public class MainActivity { private void exportFile(View view) { export(); } }' },
  ]);
  const wrongTypeResult = auditAndroidSourceFiles([
    xml,
    { path: 'app/src/main/java/com/example/MainActivity.java', content: 'public class MainActivity { public void exportFile(String value) { export(); } }' },
  ]);
  assert.equal(privateResult.valid, false);
  assert.equal(wrongTypeResult.valid, false);
});

test('rejects protected and internal Kotlin android:onClick methods', () => {
  const xml = { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><Button android:id="@+id/btn_export" android:onClick="exportFile" /></LinearLayout>' };
  for (const visibility of ['protected', 'internal']) {
    const result = auditAndroidSourceFiles([
      xml,
      { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity { ' + visibility + ' fun exportFile(view: View) { export() } }' },
    ]);
    assert.equal(result.valid, false, visibility + ' Kotlin method must not satisfy android:onClick');
  }
});

test('does not require click listeners for input fields or passive list views', () => {
  const result = auditAndroidSourceFiles([
    { path: 'app/src/main/res/layout/activity_main.xml', content: '<LinearLayout><com.google.android.material.textfield.TextInputEditText android:id="@+id/input_name" /><androidx.recyclerview.widget.RecyclerView android:id="@+id/list_items" /></LinearLayout>' },
    { path: 'app/src/main/java/com/example/MainActivity.kt', content: 'class MainActivity' },
  ]);
  assert.equal(result.valid, true);
});
