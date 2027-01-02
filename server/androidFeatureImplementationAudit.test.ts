import test from 'node:test';
import assert from 'node:assert/strict';
import { auditAndroidFeatureImplementation } from './androidFeatureImplementationAudit.ts';

const spec = (features: string[]) => ({ features, toolsIncluded: [], screens: [], workflows: [] });
const file = (content: string) => [{ path: 'app/src/main/java/com/example/MainActivity.kt', content }];

test('accepts claimed SAF picker when returned URI is consumed', () => {
  const result = auditAndroidFeatureImplementation(spec(['File picker and import documents']), file('registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> contentResolver.openInputStream(uri) }; picker.launch(arrayOf("*/*"))'));
  assert.equal(result.valid, true);
});

test('blocks picker registration and launch when returned URI is ignored', () => {
  const result = auditAndroidFeatureImplementation(spec(['File picker and import documents']), file('registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> selected = uri }; picker.launch(arrayOf("*/*"))'));
  assert.equal(result.valid, false);
});

test('blocks claimed file picker without native picker evidence', () => {
  const result = auditAndroidFeatureImplementation(spec(['File picker and import documents']), file('button.setOnClickListener { showDialog() }'));
  assert.equal(result.valid, false);
  assert.match(result.findings[0].message, /launched picker whose returned URI is consumed or persisted/);
});

test('blocks picker API import/declaration without registration and launch', () => {
  const result = auditAndroidFeatureImplementation(spec(['File picker']), file('val contract = ActivityResultContracts.OpenDocument()'));
  assert.equal(result.valid, false);
});

test('accepts claimed playback with a configured and started Media3 flow', () => {
  const result = auditAndroidFeatureImplementation(spec(['Audio playback']), file('val player = ExoPlayer.Builder(context).build(); player.setMediaItem(item); player.prepare(); player.play()'));
  assert.equal(result.valid, true);
});

test('blocks playback when source only imports the media library', () => {
  const result = auditAndroidFeatureImplementation(spec(['Audio playback']), file('import androidx.media3.exoplayer.ExoPlayer'));
  assert.equal(result.valid, false);
});

test('blocks claimed playback without a media API', () => {
  const result = auditAndroidFeatureImplementation(spec(['Audio playback']), file('fun play() { status = "Playing" }'));
  assert.equal(result.valid, false);
});

test('accepts claimed export when an output stream is written', () => {
  const result = auditAndroidFeatureImplementation(spec(['Export audio file']), file('contentResolver.openOutputStream(uri)?.use { stream -> stream.write(bytes) }'));
  assert.equal(result.valid, true);
});

test('blocks export when output stream is opened but never written', () => {
  const result = auditAndroidFeatureImplementation(spec(['Export audio file']), file('contentResolver.openOutputStream(uri)'));
  assert.equal(result.valid, false);
});

test('blocks claimed export when source only reports success', () => {
  const result = auditAndroidFeatureImplementation(spec(['Export audio file']), file('Toast.makeText(context, "Exported", Toast.LENGTH_SHORT).show()'));
  assert.equal(result.valid, false);
});

test('accepts database persistence when Room is initialized and a DAO operation is called', () => {
  const result = auditAndroidFeatureImplementation(spec(['Room database persistence']), file('val db = Room.databaseBuilder(context, AppDb::class.java, "app.db").build(); db.recordDao().insert(record)'));
  assert.equal(result.valid, true);
});

test('blocks database annotation without initialization and data operation', () => {
  const result = auditAndroidFeatureImplementation(spec(['Room database persistence']), file('@Database(entities = [], version = 1) abstract class AppDb'));
  assert.equal(result.valid, false);
});

test('blocks database initialization without a data operation', () => {
  const result = auditAndroidFeatureImplementation(spec(['Local database records']), file('val db = Room.databaseBuilder(context, AppDb::class.java, "app.db").build()'));
  assert.equal(result.valid, false);
});

test('does not impose unrelated native APIs on apps that do not claim these features', () => {
  const result = auditAndroidFeatureImplementation(spec(['Calculator']), file('fun add(a: Int, b: Int) = a + b'));
  assert.equal(result.valid, true);
});

test('ignores commented-out API names as implementation evidence', () => {
  const result = auditAndroidFeatureImplementation(spec(['Audio playback']), file('// player.setMediaItem(item); player.prepare(); player.play()'));
  assert.equal(result.valid, false);
});
