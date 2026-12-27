import assert from 'node:assert/strict';
import { withGeminiRetry } from '../server/geminiRetry.ts';

async function run() {
  const waits: number[] = [];
  let attempts = 0;
  const value = await withGeminiRetry(async () => {
    attempts += 1;
    if (attempts < 3) throw Object.assign(new Error('Gemini overloaded'), { status: 503 });
    return 'ok';
  }, {
    sleep: async (ms) => { waits.push(ms); },
    random: () => 0,
  });
  assert.equal(value, 'ok');
  assert.equal(attempts, 3);
  assert.deepEqual(waits, [3_000, 6_000]);

  const retryAfterWaits: number[] = [];
  let retryAfterAttempts = 0;
  await withGeminiRetry(async () => {
    retryAfterAttempts += 1;
    if (retryAfterAttempts === 1) {
      throw Object.assign(new Error('Rate limited'), {
        status: 429,
        headers: { 'Retry-After': '7' },
      });
    }
    return true;
  }, {
    sleep: async (ms) => { retryAfterWaits.push(ms); },
    random: () => 0,
  });
  assert.deepEqual(retryAfterWaits, [7_000]);

  let authAttempts = 0;
  await assert.rejects(() => withGeminiRetry(async () => {
    authAttempts += 1;
    throw Object.assign(new Error('Invalid API key'), { status: 403 });
  }, { sleep: async () => { throw new Error('Auth errors must not retry'); } }));
  assert.equal(authAttempts, 1);

  let exhaustedAttempts = 0;
  await assert.rejects(() => withGeminiRetry(async () => {
    exhaustedAttempts += 1;
    throw Object.assign(new Error('Busy'), { status: 503 });
  }, { sleep: async () => undefined, random: () => 0 }));
  assert.equal(exhaustedAttempts, 6);

  console.log('Gemini retry verification passed.');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
