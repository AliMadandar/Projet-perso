// Exécution synthétique EXP-002 depuis n'importe quel répertoire.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { cases, generatedContours } from '../tests/topology-cases.mjs';

const [id, output] = process.argv.slice(2);
if (id !== 'EXP-002' || !output || process.versions.node.split('.')[0] !== '24') {
  throw new Error('Node 24 requis. Usage : node scripts/run-exp.mjs EXP-002 <nouveau-dossier>');
}
const read = path => readFileSync(new URL(path, import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = read('../datasets/DS-02.json');
const fixture = sha256(bytes);
const baseline = JSON.parse(read('../evidence/EXP-001/hashes.json'));
if (fixture !== baseline['datasets/DS-02.json']) throw new Error('Empreinte DS-02 différente.');
const dataset = JSON.parse(bytes);
const seed = 20261221;
const dir = resolve(output);
mkdirSync(dir);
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
