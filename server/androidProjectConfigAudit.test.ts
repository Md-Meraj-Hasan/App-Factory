import test from 'node:test';
import assert from 'node:assert/strict';
import { auditAndroidProjectConfig } from './androidProjectConfigAudit.ts';

test('accepts matching Media3 Gradle declaration and SDK configuration', () => {
  const result = auditAndroidProjectConfig([
    { path: 'app/build.gradle.kts', content: 'android { compileSdk = 35; defaultConfig { minSdk = 24; targetSdk = 35 } }; dependencies { implementation("androidx.media3:media3-exoplayer:1.5.0") }' },
    { path: 'app/src/main/java/MainActivity.kt', content: 'import androidx.media3.exoplayer.ExoPlayer' },
  ]);
  assert.equal(result.findings.length, 0, JSON.stringify(result.findings));
});

test('warns when imported Android libraries are not declared in supplied Gradle files', () => {
  const result = auditAndroidProjectConfig([
    { path: 'app/build.gradle', content: 'android { compileSdk 35; defaultConfig { minSdk 24; targetSdk 35 } }' },
    { path: 'app/src/main/java/MainActivity.kt', content: 'import androidx.room.Room\\nimport androidx.work.WorkManager' },
  ]);
  assert.ok(result.findings.some((f) => /Room/.test(f.message)));
  assert.ok(result.findings.some((f) => /WorkManager/.test(f.message)));
});

test('warns when feature source lacks matching manifest permissions', () => {
  const result = auditAndroidProjectConfig([
    { path: 'app/build.gradle', content: 'android { compileSdk 35; defaultConfig { minSdk 24; targetSdk 35 } }' },
    { path: 'app/src/main/AndroidManifest.xml', content: '<manifest><application /></manifest>' },
    { path: 'app/src/main/java/MainActivity.kt', content: 'val manager = NotificationManagerCompat.from(this); manager.notify(1, notification)' },
  ]);
  assert.ok(result.findings.some((f) => /POST_NOTIFICATIONS/.test(f.message)));
});

test('warns for missing SDK declarations without blocking the project', () => {
  const result = auditAndroidProjectConfig([
    { path: 'app/build.gradle.kts', content: 'plugins { id("com.android.application") }' },
  ]);
  assert.equal(result.valid, true);
  assert.ok(result.findings.length >= 3);
});

test('does not require permissions for a simple SAF-based picker', () => {
  const result = auditAndroidProjectConfig([
    { path: 'app/build.gradle', content: 'android { compileSdk 35; defaultConfig { minSdk 24; targetSdk 35 } }' },
    { path: 'app/src/main/AndroidManifest.xml', content: '<manifest><application /></manifest>' },
    { path: 'app/src/main/java/MainActivity.kt', content: 'val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)' },
  ]);
  assert.equal(result.findings.length, 0, JSON.stringify(result.findings));
});

test('recognizes Kotlin DSL build.gradle.kts files and their dependency declarations', () => {
  const result = auditAndroidProjectConfig([
    { path: 'app/build.gradle.kts', content: 'android { compileSdk = 35; defaultConfig { minSdk = 24; targetSdk = 35 } }; dependencies { implementation("androidx.room:room-runtime:2.6.1") }' },
    { path: 'app/src/main/java/MainActivity.kt', content: 'import androidx.room.Room' },
  ]);
  assert.equal(result.findings.length, 0, JSON.stringify(result.findings));
});
