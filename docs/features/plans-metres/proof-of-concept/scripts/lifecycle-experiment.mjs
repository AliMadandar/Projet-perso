import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env, instrument } from './lifecycle-fixture.mjs';
import { commercialCommit, makeCommercialClone } from './links-fixture.mjs';
import { fixtureHash, replayLifecycle } from '../tests/lifecycle-cases.mjs';

export async function runLifecycleExperiment(output, browser) {
  const write = (name, data) => writeFileSync(join(output, name), data);
  const json = (name, data) => write(name, JSON.stringify(data, null, 2) + '\n');
  const csv = (name, columns, rows) => {
    const cell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
    write(name, [columns, ...rows.map(row => columns.map(key => row[key]))].map(row => row.map(cell).join(',')).join('\n') + '\n');
  };
  const clone = await makeCommercialClone(output, true);
  try {
    for (const phase of ['baseline', 'experimental']) {
      if (phase === 'experimental') instrument(clone);
      const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], {
        cwd: clone.path, encoding: 'utf8', env: { ...env, DB_PATH: ':memory:' }
      });
      write(phase + '-commercial.tap', result.stdout);
      if (result.error) throw result.error;
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /^# pass 47\r?$/m);
      assert.match(result.stdout, /^# fail 0\r?$/m);
    }
  } finally {
    clone.close();
  }
  const scenarios = await replayLifecycle(output, browser);
  const { roles, versions, scans, proofHashes, mocks, browser: browserResult, mailState, mailAttemptsAfterLocalFailure } = scenarios;
  csv('role-matrix.csv', ['role', 'action', 'http'], roles);
  csv('status-transitions.csv', ['stage', 'status', 'version', 'links', 'timestamp', 'total', 'commercialSha256'], versions);
  csv('canary-scan.csv', ['channel', 'matches', 'bytes', 'sha256'], scans);
  json('proof-hashes.json', proofHashes);
  write('mocks.log', mocks.map((service, index) => (index + 1) + ' ' + service).join('\n') + '\n');
  const summary = { experiment: 'EXP-009', source: 'SYNTHETIC', node: process.version,
    os: process.platform, sqlite: process.versions.sqlite, commercialCommit, fixtureHash, historicalTests: { baseline: 47, experimental: 47 },
    versionsObserved: versions.length, roleChecks: roles.length, scannedChannels: scans.length,
    privateLeaks: scans.reduce((total, row) => total + row.matches, 0), mailState, mailAttemptsAfterLocalFailure,
    browser: browserResult, gmailPdfRenderer: browser ? 'Playwright Chromium, real export HTML' : 'transaction fixture, PDF not verified' };
  json('summary.json', summary);
  return summary;
}
