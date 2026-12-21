import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { proposeEstimate, confirmEstimate, prepareEstimatedReport } from '../src/estimation.mjs';

const fixture = JSON.parse(readFileSync(new URL('../datasets/DS-03.json', import.meta.url)));
const lengths = fixture.cases.find(item => item.id === 'A-002').raw_mm;
const rectangle = ['E', 'S', 'W', 'N'];
const walls = (mm, dirs = rectangle) => mm.map((length, i) => Object.freeze({
  id: 'm' + i, dir: dirs[i], mm: length
}));
const uniform = { method: 'uniform', maxCorrectionMm: 20, maxCorrectionBps: 100 };
const relative = { ...uniform, method: 'relative' };
const source = { id: 'room-a', version: 3 };

test('A-002 conserve les cotes et sépare le modèle estimé', () => {
  const raw = Object.freeze(walls(lengths));
  const result = proposeEstimate(raw, uniform);
  assert.equal(result.status, 'estimated-candidate');
  assert.deepEqual(result.residualMm, [-2, 0]);
  assert.deepEqual(result.derived.residualMm, [0, 0]);
  assert.equal(result.derived.areaMm2, '12004000');
  assert.deepEqual(result.derived.walls.map(wall => wall.mm), [3001, 4000, 3001, 4000]);
  assert.deepEqual(raw.map(wall => wall.mm), lengths);
  assert.equal(result.areaMm2, undefined);
});

test('la quantification ferme un résidu impair sur les deux axes', () => {
  const raw = walls([3000, 4000, 3003, 3997]);
  for (const policy of [uniform, relative]) {
    const result = proposeEstimate(raw, policy);
    assert.equal(result.status, 'estimated-candidate');
    assert.deepEqual(result.derived.residualMm, [0, 0]);
    const shifted = proposeEstimate([...raw.slice(1), raw[0]], policy);
    const normalize = estimate => estimate.derived.walls.map(({ id, mm }) => [id, mm]).sort();
    assert.deepEqual(normalize(shifted), normalize(result));
  }
});

test('la pondération relative répartit davantage la correction vers les murs longs', () => {
  const raw = walls([3018, 4000, 3200, 3000, 200, 1000], ['E','S','W','N','E','N']);
  const absolute = proposeEstimate(raw, uniform);
  const weighted = proposeEstimate(raw, relative);
  assert.equal(absolute.status, 'remeasure');
  assert.equal(absolute.reason, 'threshold');
  assert.equal(weighted.status, 'estimated-candidate');
  assert.equal(weighted.derived.walls[4].mm, 200);
});

test('A-100 et A-shrink dépassent la grille dans les deux méthodes', () => {
  for (const item of fixture.cases.filter(row => ['A-100', 'A-shrink'].includes(row.id))) {
    for (const policy of [uniform, relative]) {
      const result = proposeEstimate(walls(item.raw_mm), policy);
      assert.equal(result.status, 'remeasure', item.id);
      assert.equal(result.reason, 'threshold');
      assert.equal(result.derived, undefined);
    }
  }
});

test('une cote manquante, une topologie invalide et une cote hors domaine bloquent', () => {
  assert.equal(proposeEstimate(walls([3000, 4000, null, null]), uniform).reason, 'incomplete');
  assert.equal(proposeEstimate(walls([0, 4000, 3000, 4000]), uniform).status, 'remeasure');
  const crossing = walls([2000, 2000, 1000, 3001, 1000, 1000], ['E','S','W','N','W','S']);
  assert.equal(proposeEstimate(crossing, uniform).reason, 'intersection');
  const narrow = walls([4, 4000, 6, 3000, 1, 1000], ['E','S','W','N','E','N']);
  const widePolicy = { ...uniform, maxCorrectionBps: 10000 };
  assert.equal(proposeEstimate(narrow, widePolicy).reason, 'policy');
});

test('une diagonale incompatible empêche de masquer un angle oblique', () => {
  const oblique = walls([3000, 4000, 3000, 4000]);
  assert.equal(proposeEstimate(oblique, uniform).status, 'exact-hypothesis');
  assert.equal(proposeEstimate(oblique, uniform, [{ corner: 1, mm: 3606 }]).reason, 'diagonal');
  assert.equal(proposeEstimate(walls(lengths), uniform, [{ corner: 1, mm: 5001 }]).status, 'estimated-candidate');
  assert.equal(proposeEstimate(walls(lengths), uniform, [{ corner: 1, mm: 5002 }]).reason, 'diagonal');
});

test('accorder une estimation puis un report exige deux confirmations liées au modèle courant', async () => {
  const input = { walls: walls(lengths), policy: uniform, source };
  const proposal = await confirmEstimate(input);
  assert.equal(proposal.status, 'confirmation-required');
  assert.equal(proposal.areaMm2, undefined);
  const consent = { action: 'confirm-estimate', fingerprint: proposal.fingerprint };
  const reportConsent = { action: 'confirm-report', fingerprint: proposal.fingerprint };
  const confirmed = await confirmEstimate(input, consent);
  assert.equal(confirmed.status, 'estimated');
  assert.equal(confirmed.areaMm2, '12004000');
  assert.equal((await prepareEstimatedReport(input, consent)).status, 'report-confirmation-required');
  assert.equal((await prepareEstimatedReport(input, reportConsent, consent)).status, 'confirmation-required');
  assert.deepEqual(await prepareEstimatedReport(input, consent, reportConsent), {
    status: 'estimated-report', fingerprint: proposal.fingerprint, areaMm2: '12004000'
  });
  for (const updated of [
    { ...input, source: { ...source, version: 4 } },
    { ...input, source: { ...source, id: 'room-b' } },
    { ...input, walls: walls([3000, 4000, 3003, 4000]) },
    { ...input, diagonals: [{ corner: 1, mm: 5001 }] },
    { ...input, policy: relative }
  ]) {
    assert.equal((await prepareEstimatedReport(updated, consent, reportConsent)).status, 'confirmation-required');
  }
});

test('un biais commun sur de longs murs peut dépasser le seuil surfacique malgré une faible correction', () => {
  const result = proposeEstimate(walls([100001, 100000, 100002, 100000]), uniform);
  assert.equal(result.status, 'estimated-candidate');
  assert.equal(result.metrics.maxCorrectionMm, 1);
  const trueAreaMm2 = 100000 * 100000;
  assert.ok(Number(result.derived.areaMm2) - trueAreaMm2 > 50000);
});
