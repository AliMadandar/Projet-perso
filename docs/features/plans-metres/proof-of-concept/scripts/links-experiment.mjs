import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lab, makeCommercialClone, commercialCommit, fixtureHash } from './links-fixture.mjs';
import { atomicFailures, faultControls, identicalLines, independentDrafts, sourceAndTerms, unlinkRoles } from '../tests/links-cases.mjs';

export async function runLinksExperiment(output) {
  const clone = await makeCommercialClone(output, true);
  const cases = [];
  const save = (name, value) => writeFileSync(join(output, name), value);
  try {
    const historical = execFileSync(process.execPath, ['--test', '--test-reporter=tap'], {
      cwd: clone.path, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOST: '127.0.0.1', DB_PATH: ':memory:', TZ: 'UTC',
        ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot }) }
    });
    save('patched-commercial.tap', historical);
    assert.match(historical, /^# pass 47\r?$/m);
    assert.match(historical, /^# fail 0\r?$/m);
    for (const scenario of [independentDrafts, identicalLines, unlinkRoles, sourceAndTerms, atomicFailures]) {
      const fault = faultControls();
      const t = lab(clone, { checkpoint: fault.checkpoint });
      const started = performance.now();
      try {
        cases.push({ scenario: scenario.name, ...await scenario(t, fault), elapsedMs: performance.now() - started });
      } finally {
        t.close();
      }
    }
  } finally {
    clone.close();
  }
  const summary = { experiment: 'EXP-008', source: 'SYNTHETIC', node: process.version, os: process.platform,
    sqlite: process.versions.sqlite, commercialCommit, commercialTestsPassed: 47, fixtureHash, cases };
  const faults = cases.find(item => item.scenario === 'atomicFailures').triggered;
  save('summary.json', JSON.stringify(summary, null, 2) + '\n');
  save('transaction-results.csv', 'checkpoint,before_sha256,after_sha256,rollback\n' +
    faults.map(({ stage, before, after }) => [stage, before, after, before === after].join(',')).join('\n') + '\n');
  return summary;
}
