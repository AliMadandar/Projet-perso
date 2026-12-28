import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runRestoreExperiment } from '../scripts/restore-experiment.mjs';

test('la migration est atomique et le vrai serveur relit preuves, liens et reçus après restauration', async () => {
  const output = mkdtempSync(join(tmpdir(), 'rivqo-exp014-'));
  try {
    const summary = await runRestoreExperiment(output, { repetitions: 1 });
    assert.equal(summary.status, 'PASS');
    const { runs: [run] } = JSON.parse(readFileSync(join(output, 'comparisons.json'), 'utf8'));
    assert.equal(run.before.schemaSha256, run.migrationRollback.schemaSha256);
    assert.ok(run.pagesAtWrite > 0);
    assert.equal(run.postFailure.tables.signatures.count, 2);
    assert.ok(run.postFailure.tables.measure_links.count >= 5);
    assert.ok(run.postFailure.tables.meter_requests.count >= 2);
    assert.equal(run.legacyAfterLinkDocumentWritesBlocked, 4);
    assert.ok(run.oldSignedProofMatches && run.linkedSignedProofMatches && run.savedReceiptReplayed && run.legacyClientBlocked);
  } finally { rmSync(output, { recursive: true, force: true }); }
});
