import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runLoadExperiment } from '../scripts/load-experiment.mjs';
import { load, canary, maxBody } from '../scripts/load-fixture.mjs';

test('la charge HTTP conserve les révisions et reçus avec et sans index et rejoue après un verrou SQLite', async () => {
  const output = mkdtempSync(join(tmpdir(), 'rivqo-exp013-'));
  const config = { ...load, visits: 2, writers: 2, reads: 8, writes: 8, warmups: 2, repetitions: 1 };
  try {
    const result = await runLoadExperiment(output, config, config);
    assert.equal(result.corpus.rooms, 20);
    assert.equal(result.corpus.revisions, 236);
    for (const series of result.standard) {
      assert.equal(series.acknowledgedWritesVerified, 11);
      assert.equal(series.reads.httpMs.n, 8);
      assert.equal(series.writes.httpMs.n, 8);
      assert.equal(series.integrity, 'ok');
    }
    assert.ok(result.standard[1].plan.some(row => row.includes('load_room_page')));
    assert.ok(result.standard[0].plan.every(row => !row.includes('load_room_page')));
    assert.equal(result.exploratory.series.busyRecovered, true);
    assert.equal(result.exploratory.series.acknowledgedWritesVerified, 12);
    assert.ok(result.exploratory.series.writes.largestRequestBytes > 400 * 1024);
    assert.ok(result.exploratory.series.writes.largestRequestBytes < maxBody);
    const raw = readFileSync(join(output, 'raw-latency.csv'), 'utf8');
    assert.match(raw, /503,503,STORE_BUSY/);
    assert.doesNotMatch(raw, new RegExp(canary));
  } finally { rmSync(output, { recursive: true, force: true }); }
});
