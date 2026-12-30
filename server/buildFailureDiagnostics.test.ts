import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseAndroidBuildFailure } from './buildFailureDiagnostics.ts';

test('detects unresolved dependency failures', () => {
  const result = diagnoseAndroidBuildFailure('Could not resolve all files for configuration :app:debugRuntimeClasspath.\nCould not find com.example:missing:1.0.');
  assert.equal(result.category, 'dependency-resolution');
  assert.equal(result.requiresSourceInspection, true);
});

test('detects Kotlin compile errors', () => {
  const result = diagnoseAndroidBuildFailure('e: app/src/main/java/MainActivity.kt:42:9: Unresolved reference: player');
  assert.equal(result.category, 'kotlin-java-compile');
  assert.ok(result.evidence.length > 0);
});

test('detects manifest merge errors', () => {
  const result = diagnoseAndroidBuildFailure('Manifest merger failed : uses-sdk:minSdkVersion 23 cannot be smaller than version 26 declared in library');
  assert.equal(result.category, 'manifest-merge');
});

test('detects missing Android SDK platforms', () => {
  const result = diagnoseAndroidBuildFailure('Failed to find target with hash string android-36 in: /opt/android-sdk');
  assert.equal(result.category, 'android-sdk');
});

test('unknown logs stay explicitly unknown', () => {
  const result = diagnoseAndroidBuildFailure('Some custom build task stopped unexpectedly.');
  assert.equal(result.category, 'unknown');
  assert.equal(result.confidence, 'low');
});

test('retains multiple independent failure categories from one log', () => {
  const result = diagnoseAndroidBuildFailure([
    'Could not resolve all files for configuration :app:debugRuntimeClasspath.',
    'e: app/src/main/java/MainActivity.kt:42:9: Unresolved reference: player',
    'Manifest merger failed : uses-sdk:minSdkVersion conflict',
  ].join('\\n'));
  assert.ok(['dependency-resolution', 'kotlin-java-compile', 'manifest-merge'].includes(result.category));
  assert.ok(result.relatedFailures.some((item) => item.category === 'manifest-merge'));
  assert.ok(result.relatedFailures.some((item) => item.category === 'kotlin-java-compile'));
});
