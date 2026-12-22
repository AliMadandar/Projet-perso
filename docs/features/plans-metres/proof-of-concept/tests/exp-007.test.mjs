import test from 'node:test';
import assert from 'node:assert/strict';
import { runSyncExperiment } from '../scripts/sync-experiment.mjs';
import { retryDelaysMs } from '../src/local-session.mjs';

test('la synchronisation SQLite vérifie les rejeux, la charge et la concurrence', async () => {
  const result = await runSyncExperiment();
  assert.equal(result.duplicateWrites, 0);
  assert.equal(result.acknowledgedWritesLost, 0);
  assert.equal(result.sameCommandRetries, 100);
  assert.equal(result.distinctCommands, 100);
});

test('la temporisation est bornée à cinq reprises automatiques', () => {
  assert.deepEqual(retryDelaysMs, [2000, 5000, 15000, 30000, 60000]);
});
