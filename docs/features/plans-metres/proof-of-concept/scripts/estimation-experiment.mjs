import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { generateCorpus } from './estimation-corpus.mjs';
import { proposeEstimate, withinPolicy } from '../src/estimation.mjs';
import { solve } from '../src/geometry.mjs';

const read = path => readFileSync(new URL(path, import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
const methods = ['uniform', 'relative'];
const policyKey = p => [p.method, p.maxCorrectionMm, p.maxCorrectionBps].join('/');
const maxErrorMm2 = 50000;
const maxRelativePct = 1;

function cohorts(row) {
  return ['total', 'forme:' + row.shape, 'residu:' + row.bin, 'bruit:' + row.profile,
    'echelle:' + row.scale, [row.shape, row.bin, row.profile].join('/')];
}

function observe(rows, method, ceiling) {
  return rows.map(({ walls, truthAreaMm2, truthPoints, ...row }) => {
    const before = JSON.stringify(walls);
    const proposal = proposeEstimate(walls, { method, ...ceiling });
    const errorMm2 = proposal.derived ? Number(proposal.derived.areaMm2) - truthAreaMm2 : null;
    const reference = truthPoints.map(([x, y], index) => {
      const [nextX, nextY] = truthPoints[(index + 1) % truthPoints.length];
      return { ...walls[index], mm: Math.abs(x - nextX) + Math.abs(y - nextY) };
    });
    assert.equal(solve(reference).areaMm2, String(truthAreaMm2), row.id);
    assert.equal(JSON.stringify(walls), before, row.id);
    if (!row.bin) {
      assert.equal(proposal.status, 'exact-hypothesis', row.id);
      assert.equal(proposal.areaMm2, String(truthAreaMm2), row.id);
    } else {
      assert.equal(Math.max(...proposal.residualMm.map(Math.abs)), row.bin, row.id);
    }
    if (proposal.derived) assert.deepEqual(proposal.derived.residualMm, [0, 0], row.id);

    return { ...row, method, truthAreaMm2, status: proposal.status, reason: proposal.reason,
      residualMm: proposal.residualMm, metrics: proposal.metrics, changesMm: proposal.changes,
      derivedMm: proposal.derived?.walls.map(wall => wall.mm), derivedAreaMm2: proposal.derived?.areaMm2,
      errorMm2 };
  });
}

function measures(observations, policy, byStratum) {
  const strata = new Map();
  for (const row of observations) {
    const groups = byStratum ? cohorts(row) : ['total'];
    const admitted = row.status === 'estimated-candidate' && withinPolicy(row.metrics, policy);
    for (const name of groups) {
      if (!strata.has(name)) strata.set(name, { stratum: name, exact: 0, eligible: 0,
        admitted: 0, rejected: 0, violations: 0, errors: [] });
      const stat = strata.get(name);
      if (!row.bin) {
        stat.exact++;
        continue;
      }
      stat.eligible++;
      if (!admitted) {
        stat.rejected++;
        continue;
      }
      stat.admitted++;
      const absolute = Math.abs(row.errorMm2);
      const relativePct = absolute * 100 / row.truthAreaMm2;
      if (absolute > maxErrorMm2 || absolute * 100 > row.truthAreaMm2 * maxRelativePct) stat.violations++;
      stat.errors.push([row.errorMm2, absolute, relativePct]);
    }
  }
  return Array.from(strata.values(), ({ errors, ...stat }) => {
    const abs = errors.map(row => row[1]).sort((a, b) => a - b);
    const rel = errors.map(row => row[2]).sort((a, b) => a - b);
    const average = errors.length ? errors.reduce((sum, row) => sum + row[0], 0) / errors.length : null;
    const percentile = (values, pct) => values.length ? values[Math.ceil(values.length * pct) - 1] : null;
    return { ...stat, admittedPct: stat.eligible ? stat.admitted * 100 / stat.eligible : null,
      biasMm2: average, p50AbsMm2: percentile(abs, 0.5), p95AbsMm2: percentile(abs, 0.95),
      maxAbsMm2: abs.at(-1) ?? null, p95RelPct: percentile(rel, 0.95), maxRelPct: rel.at(-1) ?? null };
  });
}

export function runEstimation(dir) {
  const save = (name, data) => writeFileSync(join(dir, name), data);
  const saveJson = (name, data) => save(name, JSON.stringify(data, null, 2) + '\n');
  const csv = rows => [Object.keys(rows[0]).join(','),
    ...rows.map(row => Object.values(row).join(','))].join('\n') + '\n';
  const hashes = JSON.parse(read('../evidence/EXP-001/hashes.json'));
  for (const id of ['DS-02', 'DS-03']) {
    assert.equal(sha256(read('../datasets/' + id + '.json')), hashes['datasets/' + id + '.json']);
  }
  const fixture = JSON.parse(read('../datasets/DS-03.json'));
  const grid = fixture.cases.find(row => row.id === 'A-grid');
  assert.equal(Number(grid.area_candidate_absolute_m2) * 1000000, maxErrorMm2);
  assert.equal(grid.area_candidate_relative_pct, maxRelativePct);

  const limits = {
    maxCorrectionMm: Math.max(...grid.absolute_correction_grid_mm),
    maxCorrectionBps: Math.max(...grid.relative_correction_grid_pct) * 100
  };
  const policies = methods.flatMap(method => grid.absolute_correction_grid_mm.flatMap(maxCorrectionMm =>
    grid.relative_correction_grid_pct.map(pct => ({ method, maxCorrectionMm, maxCorrectionBps: pct * 100 }))));
  const usedShapes = new Set();
  const inputs = [
    generateCorpus(grid, grid.seed, usedShapes),
    generateCorpus(grid, grid.seed + 1, usedShapes)
  ];
  assert.equal(usedShapes.size, inputs[0].length + inputs[1].length);
  const corpus = inputs.map((rows, index) => {
    const name = index === 0 ? 'calibration' : 'test';
    const raw = jsonl(rows);
    save(name + '-corpus.jsonl.gz', gzipSync(raw));
    return { name, seed: grid.seed + index, count: rows.length, sha256: sha256(raw) };
  });
  saveJson('corpus-manifest.json', corpus);

  const calibration = Object.fromEntries(methods.map(method => [method, observe(inputs[0], method, limits)]));
  const stats = (data, phase) => policies.map(policy => ({ phase, ...policy,
    ...measures(data[policy.method], policy, false)[0] }));
  const calibrationStats = stats(calibration, 'calibration');
  const ranked = calibrationStats.filter(row => row.admitted && !row.violations)
    .sort((a, b) => b.admitted - a.admitted || a.maxCorrectionMm - b.maxCorrectionMm ||
      a.maxCorrectionBps - b.maxCorrectionBps || methods.indexOf(a.method) - methods.indexOf(b.method));
  const selection = policies.find(policy => ranked.length && policyKey(policy) === policyKey(ranked[0])) ?? null;
  saveJson('selection.json', { policy: selection, calibration: ranked[0] ?? null });

  const trial = Object.fromEntries(methods.map(method => [method, observe(inputs[1], method, limits)]));
  const testStats = stats(trial, 'test');
  save('grid-results.csv', csv([...calibrationStats, ...testStats]));
  const distribution = policies.flatMap(policy => [
    ...measures(calibration[policy.method], policy, true).map(row => ({ phase: 'calibration', ...policy, ...row })),
    ...measures(trial[policy.method], policy, true).map(row => ({ phase: 'test', ...policy, ...row }))
  ]);
  save('error-distribution.csv.gz', gzipSync(csv(distribution)));
  const raw = jsonl([...Object.values(calibration).flat().map(row => ({ phase: 'calibration', ...row })),
    ...Object.values(trial).flat().map(row => ({ phase: 'test', ...row }))]);
  save('raw-vs-derived.jsonl.gz', gzipSync(raw));
  const evaluation = selection ? testStats.find(row => policyKey(row) === policyKey(selection)) : null;
  const summary = { experiment: 'EXP-003', date: new Date().toISOString(), source: 'SYNTHETIC',
    node: process.version, os: process.platform, arch: process.arch, corpus, policy: selection,
    evaluation, syntheticCriterionMet: Boolean(evaluation?.admitted && !evaluation.violations),
    rawSha256: sha256(raw), estimationSha256: sha256(read('../src/estimation.mjs')),
    geometrySha256: sha256(read('../src/geometry.mjs')), protocolSha256: sha256(read('../evidence/EXP-003/protocol.md')) };
  saveJson('summary.json', summary);
  return summary;
}
