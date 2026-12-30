import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCloudBuildVerification } from './cloudBuildVerification';

describe('evaluateCloudBuildVerification', () => {
  it('accepts a non-empty APK and diagnostics artifact', () => {
    const result = evaluateCloudBuildVerification([
      { name: 'Nice-App-Factory-Debug-APK', sizeInBytes: 123456 },
      { name: 'Nice-App-Factory-Build-Diagnostics', sizeInBytes: 2048 },
    ]);
    assert.equal(result.accepted, true);
    assert.equal(result.apkSize, 123456);
  });

  it('rejects success when APK artifact is missing or empty', () => {
    const result = evaluateCloudBuildVerification([
      { name: 'Nice-App-Factory-Debug-APK', sizeInBytes: 0 },
      { name: 'Nice-App-Factory-Build-Diagnostics', sizeInBytes: 2048 },
    ]);
    assert.equal(result.accepted, false);
    assert.match(result.reason, /APK artifact/);
  });

  it('rejects success when diagnostics artifact is missing', () => {
    const result = evaluateCloudBuildVerification([
      { name: 'Nice-App-Factory-Debug-APK', sizeInBytes: 123456 },
    ]);
    assert.equal(result.accepted, false);
    assert.match(result.reason, /diagnostics artifact/);
  });

  it('rejects absent or malformed artifact lists safely', () => {
    assert.equal(evaluateCloudBuildVerification(undefined).accepted, false);
    assert.equal(evaluateCloudBuildVerification([{ name: '', sizeInBytes: 20 }]).accepted, false);
  });
});
