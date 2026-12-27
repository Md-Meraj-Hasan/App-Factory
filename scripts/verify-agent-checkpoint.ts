import assert from 'node:assert/strict';
import { recoverAgentTaskCheckpoint } from '../src/services/chatStore.ts';

const running = {
  id: 'task-restart-check',
  status: 'running' as const,
  mode: 'apk-create' as const,
  prompt: 'Create a sample APK',
  projectId: null,
  attachmentCount: 0,
  startedAt: '2026-12-27T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
};

const recovered = recoverAgentTaskCheckpoint(running);
assert.equal(recovered?.status, 'interrupted');
assert.equal(recovered?.id, running.id);
assert.equal(recovered?.prompt, running.prompt);
assert.ok(Date.parse(recovered?.updatedAt || '') >= Date.parse(running.updatedAt));

const completed = { ...running, status: 'completed' as const };
assert.deepEqual(recoverAgentTaskCheckpoint(completed), completed);
assert.equal(recoverAgentTaskCheckpoint(undefined), undefined);

console.log('Agent task checkpoint recovery verification passed.');
