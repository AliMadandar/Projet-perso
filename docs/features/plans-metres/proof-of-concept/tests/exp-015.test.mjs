import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { openSyncStore, syncVisit } from '../src/sync-store.mjs';
import { bathExample, decodePlan, planResults, verticalInstallation as installation } from '../src/vertical-model.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url));
const json = file => JSON.parse(read(file));

test('le parcours vertical emploie les oracles figés pour L, Bain, plafond et achat', async () => {
  const paths = ['DS-02', 'DS-05', 'DS-06', 'DS-08', 'DS-13'];
  for (const id of paths) {
    const path = 'datasets/' + id + '.json';
    assert.equal(createHash('sha256').update(read(path)).digest('hex'), json('evidence/EXP-001/hashes.json')[path]);
  }
  const fixture = json('datasets/DS-05.json').cases.find(row => row.id === 'S-room');
  const bath = bathExample(fixture);
  const a = await planResults('P2', bath);
  const b = await planResults('P2', { ...bath, poseMm: fixture.pose2_mm });
  assert.equal(a.net.displayed, fixture.expected_net_m2);
  assert.equal(a.purchase.displayed, fixture.expected_purchase_shown);
  assert.equal(b.net.displayed, fixture.expected_net2_m2);
  assert.equal(b.snapshot.ceilingMm, fixture.ceiling_mm);
  const shape = json('datasets/DS-02.json').cases.find(row => row.id === 'G-L');
  const vertices = [[100, 0], [400, 0], [400, 300], [0, 300], [0, 100], [100, 100]]
    .map((point, index) => ({ id: String(index + 1), point }));
  const measurements = Object.fromEntries(vertices.map((v, i) => [v.id,
    { mm: shape.lengths_mm[i], raw: String(shape.lengths_mm[i]), unit: 'mm', source: 'manual' }]));
  const sketch = { vertices, measurements, openings: [{ id: '7', wall: '1', kind: 'Porte', width: 830, height: 2040, position: 50 }] };
  const full = { ceilingMm: 2500, sketch };
  assert.deepEqual(decodePlan('P1', JSON.stringify(full)), full);
  const l = await planResults('P1', full);
  assert.equal(l.floor.displayed, '11.00');
  assert.equal(l.perimeterMm, 14000);
  assert.equal(l.net.displayed, '33.31');
  const open = structuredClone(full);
  open.sketch.measurements['1'].mm += 50;
  await assert.rejects(planResults('P1', open), { code: 'floor-geometry' });
  assert.equal(decodePlan('P1', JSON.stringify(open)), null);
  const oblique = structuredClone(full);
  oblique.sketch.vertices[1].point[1] += 12;
  await assert.rejects(planResults('P1', oblique), { code: 'floor-geometry' });
  assert.equal(decodePlan('P2', JSON.stringify({ ...bath, injected: true })), null);
});

test('la file de synchronisation conserve le relevé acquitté, version et reçu dans une transaction', () => {
  const store = openSyncStore(':memory:', { installation, validatePlan: decodePlan });
  const base = { requestId: 'test-vertical-plan', installation, visitId: syncVisit, roomId: 'P2', baseVersion: 3 };
  const bath = bathExample(json('datasets/DS-05.json').cases.find(row => row.id === 'S-room'));
  const plan = JSON.stringify(bath);
  const command = { ...base, changes: { plan } };
  try {
    assert.equal(store.save('A', { ...command, changes: { plan: '{' } }).status, 422);
    const saved = store.save('A', command);
    assert.equal(saved.status, 200);
    assert.equal(store.getRoom('P2').plan, plan);
    assert.deepEqual({ ...store.save('A', command).body }, saved.body);
    assert.equal(store.save('A', { ...command, requestId: 'new-id' }).status, 409);
    assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM plans').get().n, 1);
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM receipts').get().n, 1);
  } finally { store.close(); }
});
