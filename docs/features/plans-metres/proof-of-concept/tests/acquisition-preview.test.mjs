import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wallAcquisition } from '../src/acquisition-contract.mjs';

const fixture = JSON.parse(readFileSync(new URL('../datasets/DS-10.json', import.meta.url)));
const scenarios = Object.fromEntries(fixture.cases.map(item => [item.id, item]));

test('deux tirs de même longueur avec des identifiants distincts renseignent deux murs', () => {
  const mock = wallAcquisition('s1');
  const [first, duplicate, second] = scenarios['B-equal'].sequence;
  mock.arm('AB');
  assert.equal(mock.receive(first).measure.mm, 2500);
  assert.equal(mock.receive(duplicate).status, 'ignored');
  mock.arm('BC');
  assert.equal(mock.receive(second).measure.mm, 2500);
});

test('l’armement exclut le tir précédent, les parasites et les distances invalides', () => {
  const mock = wallAcquisition('session');
  const target = mock.arm('AB');
  const event = { ...target, event_id: 'shot', kind: 'distance', final: true, unit: 'm', value: '۳٫۰۰۰' };
  const invalid = [
    { final: false }, { kind: 'area' }, { kind: 'volume' }, { generation: 0 },
    { session: 'old' }, { event_id: '' }, { target: 'other' }, { value: '0' }, { unit: 'cm' }
  ];
  for (const change of invalid) assert.equal(mock.receive({ ...event, ...change }).status, 'ignored');
  mock.cancel();
  assert.equal(mock.receive(event).status, 'ignored');
  const next = mock.arm('BC');
  assert.equal(mock.receive(event).status, 'ignored');
  assert.deepEqual(mock.receive({ ...event, ...next }), {
    status: 'accepted', target: 'BC', measure: { mm: 3000, raw: '۳٫۰۰۰', unit: 'm', source: 'simulated' }
  });
  const third = mock.arm('CD');
  assert.equal(mock.receive({ ...event, ...third }).status, 'ignored');
});

test('cinquante tirs synthétiques restent associés au mur armé', () => {
  const { count } = scenarios['B-sim50'];
  const mock = wallAcquisition('sequence');
  const expected = [];
  const captured = [];
  for (let i = 0; i < count; i++) {
    const target = mock.arm('mur-' + (i % 6 + 1));
    const event = { ...target, event_id: 'sim-' + i, kind: 'distance', final: true, unit: 'mm', value: '2000' };
    expected.push(target.target);
    assert.equal(mock.receive({ ...event, generation: target.generation - 1 }).status, 'ignored');
    const result = mock.receive(event);
    assert.equal(result.status, 'accepted');
    captured.push(result.target);
    assert.equal(mock.receive(event).status, 'ignored');
  }
  assert.deepEqual(captured, expected);
});
