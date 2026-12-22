import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { bath, observeCase, referenceCases } from '../tests/quantity-cases.mjs';
import { evaluate } from '../src/quantities.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';

function compareNumbers(cases, results) {
  const mismatches = [];
  for (const [i, row] of cases.entries()) {
    if (row.action !== 'round') continue;
    const value = Number(row.input);
    const cents = Math.round(value * 100);
    const actual = cents < 1 || cents > 1000000 ? { error: 'quote-range' } : { cents };
    const exact = results[i].actual;
    if (JSON.stringify(actual) !== JSON.stringify(exact)) mismatches.push({ id: row.id, input: row.input, exact, actual });
  }
  return mismatches;
}

export async function runQuantities(dir) {
  const save = (name, data) => writeFileSync(join(dir, name), data);
  const saveJson = (name, data) => save(name, JSON.stringify(data, null, 2) + '\n');
  const hashes = JSON.parse(read('evidence/EXP-001/hashes.json'));
  const fixtures = {};
  for (const id of ['DS-02', 'DS-05']) {
    const bytes = read('datasets/' + id + '.json');
    assert.equal(sha256(bytes), hashes['datasets/' + id + '.json']);
    fixtures[id] = JSON.parse(bytes);
  }
  const python = process.env.RIVQO_PYTHON || (process.platform === 'win32' ? 'py' : 'python3');
  const runner = fileURLToPath(new URL('./quantity-oracle.py', import.meta.url));
  const generatedRaw = execFileSync(python, [runner], {
    encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
  }).replace(/\r\n/g, '\n');
  const generated = generatedRaw.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(generated.length, 1000);
  const references = referenceCases(fixtures['DS-05'], fixtures['DS-02']);
  const cases = [...references, ...generated];
  const inputs = jsonl(cases);
  save('cases.jsonl.gz', gzipSync(inputs));

  const results = [];
  for (const row of cases) {
    const actual = await observeCase(row);
    let pass = true;
    try {
      assert.partialDeepStrictEqual(actual, row.expected);
    } catch (error) {
      if (!(error instanceof assert.AssertionError)) throw error;
      pass = false;
    }
    results.push({ id: row.id, actual, pass });
  }
  const raw = jsonl(results);
  save('units-quantities-oracles.jsonl.gz', gzipSync(raw));
  const floating = compareNumbers(cases, results);
  const math = prematureRoundingExample();
  saveJson('number-comparison.json', { prematureRounding: math, mismatches: floating });

  const { snapshot, expression } = bath(fixtures['DS-05']);
  for (let i = 0; i < 10; i++) await evaluate(expression, snapshot);
  const samples = [];
  const memoryBefore = process.memoryUsage();
  const cpu = process.cpuUsage();
  for (let i = 0; i < 100; i++) {
    const start = performance.now();
    await evaluate(expression, snapshot);
    samples.push(performance.now() - start);
  }
  const cpuUs = process.cpuUsage(cpu);
  const memoryAfter = process.memoryUsage();
  save('benchmark-node.csv', 'sample,ms\n' + samples.map((value, i) => (i + 1) + ',' + value).join('\n') + '\n');
  const summary = {
    experiment: 'EXP-005', source: 'SYNTHETIC', node: process.version, os: process.platform, arch: process.arch,
    seed: 20261221, fixtures: { DS02: hashes['datasets/DS-02.json'], DS05: hashes['datasets/DS-05.json'] },
    references: references.length, generated: generated.length, invalid: cases.filter(row => row.expected.error).length,
    failures: results.filter(row => !row.pass).length, numberRoundMismatches: floating.length,
    generatedSha256: sha256(generatedRaw), casesSha256: sha256(inputs), resultsSha256: sha256(raw),
    modules: Object.fromEntries(['quantities', 'units', 'fractions', 'geometry'].map(name =>
      [name, sha256(read('src/' + name + '.mjs'))])),
    benchmark: { warmups: 10, samples: 100, p95Ms: [...samples].sort((a, b) => a - b)[94], cpuUs,
      memoryBytes: { rssBefore: memoryBefore.rss, rssAfter: memoryAfter.rss,
        heapUsedBefore: memoryBefore.heapUsed, heapUsedAfter: memoryAfter.heapUsed } }
  };
  saveJson('summary.json', summary);
  return summary;
}

// Une longueur de 1,005 m multipliée par 100. L’oracle rationnel donne 100,50 m.
function prematureRoundingExample() {
  const intermediate = 1005 / 1000;
  return { input: '1.005 m × 100', expectedCents: 10050,
    earlyRoundCents: Math.round(intermediate * 100) * 100,
    lateRoundNumberCents: Math.round(intermediate * 100 * 100) };
}
