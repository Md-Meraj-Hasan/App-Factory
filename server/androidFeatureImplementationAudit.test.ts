import test from 'node:test';
import assert from 'node:assert/strict';
import { auditAndroidFeatureImplementation } from './androidFeatureImplementationAudit.ts';

const spec = (features: string[]) => ({ features, toolsIncluded: [], screens: [], workflows: [] });
const file = (content: string) => [{ path: 'app/src/main/java/com/example/MainActivity.kt', content }];

test('accepts claimed SAF picker when Android document picker API is present', () => {
  const result = auditAndroidFeatureImplementation(spec(['File picker and import documents']), file('val picker = ActivityResultContracts.OpenDocument()'));
  assert.equal(result.valid, true);
});

test('blocks claimed file picker without native picker evidence', () => {
  const result = auditAndroidFeatureImplementation(spec(['File picker and import documents']), file('button.setOnClickListener { showDialog() }'));
  assert.equal(result.valid, false);
  assert.match(result.findings[0].message, /document-picker or SAF/);
});

test('accepts claimed playback with Media3 evidence', () => {
  const result = auditAndroidFeatureImplementation(spec(['Audio playback']), file('import androidx.media3.exoplayer.ExoPlayer'));
  assert.equal(result.valid, true);
});

test('blocks claimed playback without a media API', () => {
  const result = auditAndroidFeatureImplementation(spec(['Audio playback']), file('fun play() { status = "Playing" }'));
  assert.equal(result.valid, false);
});

test('accepts claimed export when a real output stream API is present', () => {
  const result = auditAndroidFeatureImplementation(spec(['Export audio file']), file('contentResolver.openOutputStream(uri)'));
  assert.equal(result.valid, true);
});

test('blocks claimed export when source only reports success', () => {
  const result = auditAndroidFeatureImplementation(spec(['Export audio file']), file('Toast.makeText(context, "Exported", Toast.LENGTH_SHORT).show()'));
  assert.equal(result.valid, false);
});

test('accepts claimed database persistence with Room evidence', () => {
  const result = auditAndroidFeatureImplementation(spec(['Room database persistence']), file('@Database(entities = [], version = 1) abstract class AppDb'));
  assert.equal(result.valid, true);
});

test('blocks claimed database persistence without database API evidence', () => {
  const result = auditAndroidFeatureImplementation(spec(['Local database records']), file('val records = mutableListOf<String>()'));
  assert.equal(result.valid, false);
});

test('does not impose unrelated native APIs on apps that do not claim those features', () => {
  const result = auditAndroidFeatureImplementation(spec(['Calculator']), file('fun add(a: Int, b: Int) = a + b'));
  assert.equal(result.valid, true);
});
