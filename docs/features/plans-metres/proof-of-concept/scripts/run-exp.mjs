// Exécution synthétique depuis n'importe quel répertoire.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { cases, generatedContours } from '../tests/topology-cases.mjs';
import { runEstimation } from './estimation-experiment.mjs';
import { runQuantities } from './quantity-experiment.mjs';
import { runSyncExperiment } from './sync-experiment.mjs';
import { runLinksExperiment } from './links-experiment.mjs';
import { runLifecycleExperiment } from './lifecycle-experiment.mjs';
import { runAcquisitionExperiment } from './acquisition-experiment.mjs';
import { seed as acquisitionSeed } from '../tests/acquisition-cases.mjs';
import { runLoadExperiment } from './load-experiment.mjs';
import { load } from './load-fixture.mjs';
import { runRestoreExperiment } from './restore-experiment.mjs';

const [id, output, setting, seed, ...extra] = process.argv.slice(2);
const browserOption = id === 'EXP-009' && setting === '--browser' && !seed;
const acquisitionOption = id === 'EXP-010' && setting === '--seed' && seed === String(acquisitionSeed);
const loadOption = id === 'EXP-013' && setting === '--seed' && seed === String(load.seed);
const restoreOption = id === 'EXP-014' && setting === '--test-db' && !seed;
const noOptions = !setting && !seed;
if (!['EXP-002', 'EXP-003', 'EXP-005', 'EXP-007', 'EXP-008', 'EXP-009', 'EXP-010', 'EXP-013', 'EXP-014'].includes(id) ||
    !output || extra.length || !(noOptions || browserOption || acquisitionOption || loadOption || restoreOption) || process.versions.node.split('.')[0] !== '24') {
  throw new Error('Node 24 requis. Usage : node scripts/run-exp.mjs EXP-002|EXP-003|EXP-005|EXP-007|EXP-008|EXP-009|EXP-010|EXP-013|EXP-014 <nouveau-dossier> [--browser | --seed 20261221 | --test-db]');
}
const dir = resolve(output);
mkdirSync(dir);
if (id === 'EXP-003') {
  const summary = runEstimation(dir);
  console.log(JSON.stringify(summary));
  if (!summary.syntheticCriterionMet) process.exitCode = 1;
} else if (id === 'EXP-005') {
  const summary = await runQuantities(dir);
  console.log(JSON.stringify(summary));
  if (summary.failures) process.exitCode = 1;
} else if (id === 'EXP-007') {
  console.log(JSON.stringify(await runSyncExperiment(dir)));
} else if (id === 'EXP-008') {
  console.log(JSON.stringify(await runLinksExperiment(dir)));
} else if (id === 'EXP-009') {
  console.log(JSON.stringify(await runLifecycleExperiment(dir, browserOption)));
} else if (id === 'EXP-010') {
  console.log(JSON.stringify(runAcquisitionExperiment(dir)));
} else if (id === 'EXP-013') {
  const summary = await runLoadExperiment(dir);
  const ranges = summary.standard.map(row => ({ variant: row.variant, repetition: row.repetition,
    readP95Ms: row.reads.httpMs.p95, writeP95Ms: row.writes.httpMs.p95 }));
  console.log(JSON.stringify({ experiment: id, thresholdMet: summary.thresholdMet, series: ranges,
    stressBusyRecovered: summary.exploratory.series.busyRecovered }));
  if (!summary.thresholdMet) process.exitCode = 1;
} else if (id === 'EXP-014') {
  console.log(JSON.stringify(await runRestoreExperiment(dir)));
} else {
  runTopology();
}

function runTopology() {
  const read = path => readFileSync(new URL(path, import.meta.url));
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const bytes = read('../datasets/DS-02.json');
  const fixture = sha256(bytes);
  const baseline = JSON.parse(read('../evidence/EXP-001/hashes.json'));
  if (fixture !== baseline['datasets/DS-02.json']) throw new Error('Empreinte DS-02 différente.');
  const dataset = JSON.parse(bytes);
  const seed = 20261221;
  const save = (name, data) => writeFileSync(join(dir, name), data);
  const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  const contours = [...generatedContours(dataset.cases.find(item => item.id === 'G-L').directions, seed)];
  save('generated.jsonl', jsonl(contours));
  const rows = [...cases(dataset, seed)].map(row => ({
    ...row, pass: isDeepStrictEqual(row.expected, row.actual)
  }));
  const raw = jsonl(rows);
  save('topology-cases.jsonl', raw);
  const summary = { experiment: id, date: new Date().toISOString(), source: 'SYNTHETIC',
    seed, node: process.version, os: process.platform, arch: process.arch, fixture,
    geometrySha256: sha256(read('../src/geometry.mjs')), rawSha256: sha256(raw),
    cases: rows.length, failures: rows.filter(row => !row.pass).length };
  save('summary.json', JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(summary));
  if (summary.failures) process.exitCode = 1;
}
