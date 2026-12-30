import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeBuildDiagnosisReport } from './buildDiagnosisReport.ts';

test('rejects non-object diagnosis payloads', () => {
  assert.equal(sanitizeBuildDiagnosisReport(null), null);
  assert.equal(sanitizeBuildDiagnosisReport('failure'), null);
  assert.equal(sanitizeBuildDiagnosisReport([]), null);
});

test('keeps supported report fields and bounds evidence', () => {
  const result = sanitizeBuildDiagnosisReport({
    status: 'failure',
    primaryCategory: 'kotlin-java-compile',
    evidence: ['x'.repeat(700), 'Unresolved reference'],
    relatedFailures: [{ category: 'manifest-merge', evidence: ['merge failed'] }],
    unitTestsOutcome: 'success',
    assembleOutcome: 'failure',
    verifyOutcome: 'skipped',
    requiresSourceInspection: true,
    diagnosticFiles: ['gradle-build.log', '../../unsafe.log'],
  });
  assert.ok(result);
  assert.equal(result.primaryCategory, 'kotlin-java-compile');
  assert.equal(result.evidence[0].length, 500);
  assert.equal(result.relatedFailures[0].category, 'manifest-merge');
  assert.deepEqual(result.diagnosticFiles, ['gradle-build.log', 'unsafe.log']);
});

test('caps arrays and string lengths and supplies safe defaults', () => {
  const result = sanitizeBuildDiagnosisReport({
    primaryCategory: 'z'.repeat(200),
    evidence: Array.from({ length: 20 }, (_, i) => String(i)),
    relatedFailures: Array.from({ length: 12 }, () => ({ category: 'compile', evidence: ['x'] })),
    diagnosticFiles: Array.from({ length: 20 }, (_, i) => `log-${i}.txt`),
  });
  assert.ok(result);
  assert.equal(result.primaryCategory.length, 80);
  assert.equal(result.evidence.length, 12);
  assert.equal(result.relatedFailures.length, 8);
  assert.equal(result.diagnosticFiles.length, 10);
  assert.equal(result.requiresSourceInspection, true);
  assert.equal(result.status, 'unknown');
});

test('normalizes traversal-like diagnostic filenames to safe basenames', () => {
  const result = sanitizeBuildDiagnosisReport({
    diagnosticFiles: ['../../../../unsafe.log', '..\\\\..\\\\secret.txt', 'report name?.log', '....', 'safe.log'],
  });
  assert.ok(result);
  assert.deepEqual(result.diagnosticFiles, ['unsafe.log', 'secret.txt', 'report_name_.log', 'safe.log']);
});
