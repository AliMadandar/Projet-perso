import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { observe, traces } from '../tests/sketch-cases.mjs';

const output = process.argv[2];
if (!output) throw new Error('Usage : node scripts/run-sketch-corpus.mjs <nouveau-dossier>');
const read = path => readFileSync(new URL('../' + path, import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = read('datasets/DS-04.json');
const fixture = sha256(bytes);
assert.equal(fixture, JSON.parse(read('evidence/EXP-001/hashes.json'))['datasets/DS-04.json']);
const dataset = JSON.parse(bytes);
const rows = traces(dataset);
const variants = [
  ['TDD', {}],
  ...[1, 2, 4].map(px => [px + 'px', { simplifyPx: px, simplifyRatio: 0 }]),
  ...[0.005, 0.01, 0.02].map(ratio => [100 * ratio + '%', { simplifyPx: 0, simplifyRatio: ratio }])
].flatMap(([name, options]) => [10, 15, 20].map(tolerance => ({ name, options: { ...options, tolerance } })));
const results = variants.map(({ name, options }) => {
  const cases = rows.map(row => {
    const actual = observe(row, options);
    const matches = actual.walls === row.expected.walls && actual.reflex === row.expected.reflex;
    return { id: row.id, actual, matches };
  });
  return { name, options, cases };
});
const defaultRun = results.find(run => run.name === 'TDD' && run.options.tolerance === 15);
const counts = cases => ({
  matches: cases.filter(c => c.matches).length,
  needsCorrection: cases.filter(c => c.actual.status === 'correction').length,
  reviewed: cases.filter(c => c.actual.review).length,
  silentMismatch: cases.filter(c => !c.matches && c.actual.status === 'proposal' && !c.actual.review).length
});
const summary = { seed: 20261221, runtime: process.version, os: process.platform, fixture,
  implementationSha256: sha256(read('src/sketch.mjs')), traces: rows.length, default: counts(defaultRun.cases),
  variants: results.map(({ name, options, cases }) => ({ name, options, ...counts(cases) })) };
mkdirSync(output);
const save = (name, data) => writeFileSync(join(output, name), JSON.stringify(data, null, 2) + '\n');
const saveRows = (name, values) => writeFileSync(join(output, name),
  '[\n' + values.map(value => JSON.stringify(value)).join(',\n') + '\n]\n');
saveRows('pointer-traces.json', rows);
saveRows('variants.json', results);
save('summary.json', summary);
console.log(JSON.stringify({ traces: rows.length, variants: results.length, ...summary.default }));
assert.equal(summary.default.silentMismatch, 0);
