import assert from 'node:assert/strict';
import test from 'node:test';
import { checkOrder, count, replayAcquisition } from './acquisition-cases.mjs';

test('DS-10 distingue les tirs égaux, rejette les parasites et affecte les 50 tirs légitimes', () => {
  const { output, events, checks } = replayAcquisition();
  assert.equal(output.length, count);
  assert.ok(events.filter(item => item.result.status === 'ignored').length > count);
  assert.ok(checks.includes('permission denied'));
  assert.ok(checks.includes('keyboard blur'));
});

test('le guidage horaire part du mur choisi, même si le contour a été tracé en sens inverse', checkOrder);
