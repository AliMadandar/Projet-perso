import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate, confirmResult, prepareQuoteLine } from '../src/quantities.mjs';
import { parseDistance } from '../src/units.mjs';
import { bath, mm, observeCase, operation, referenceCases, scalar, wall } from './quantity-cases.mjs';

const read = id => JSON.parse(readFileSync(new URL('../datasets/' + id + '.json', import.meta.url)));
const fixture = read('DS-05');
for (const row of referenceCases(fixture, read('DS-02'))) {
  test(row.id, async () => assert.partialDeepStrictEqual(await observeCase(row), row.expected));
}

test('la saisie ne modifie pas la cote numérique après un refus', () => {
  const previous = parseDistance('۲٫۵۰', 'm');
  assert.throws(() => parseDistance('0', 'm'), { code: 'distance-range' });
  assert.equal(previous, 2500);
  assert.throws(() => parseDistance('10\n', 'mm'), { code: 'distance-format' });
  assert.throws(() => parseDistance('10.0', 'mm'), { code: 'distance-precision' });
  assert.throws(() => parseDistance('10', 'ft'), { code: 'unit' });
  assert.equal(parseDistance('٠', 'mm', { position: true }), 0);
});

test('la modification pertinente exige une nouvelle confirmation sans toucher au prix', async () => {
  const { expression, snapshot } = bath(fixture);
  const result = await evaluate(expression, snapshot);
  const confirmed = await confirmResult(expression, snapshot, result);
  const line = Object.freeze({ id: 1, unit: 'm²', quantity: 1100, price: 4500 });
  assert.deepEqual(await prepareQuoteLine(line, expression, snapshot, confirmed), { ...line, quantity: 894 });
  assert.equal(line.quantity, 1100);
  const renamed = { ...snapshot, name: 'Bain renommé', version: 8,
    walls: snapshot.walls.map(item => ({ ...item, name: 'autre libellé' })) };
  assert.equal((await evaluate(expression, renamed)).sourceHash, result.sourceHash);
  assert.deepEqual(await prepareQuoteLine(line, expression, renamed, confirmed), { ...line, quantity: 894 });
  for (const updated of [
    { ...snapshot, walls: [{ ...snapshot.walls[0], mm: 3001 }, snapshot.walls[1]] },
    { ...snapshot, openings: [] },
    { ...snapshot, roomId: 'autre-pièce' }
  ]) {
    await assert.rejects(prepareQuoteLine(line, expression, updated, confirmed), { code: 'result-changed' });
  }
  await assert.rejects(prepareQuoteLine({ ...line, unit: 'ml' }, expression, snapshot, confirmed), { code: 'quote-unit' });
  await assert.rejects(prepareQuoteLine(line, expression, snapshot, { ...confirmed, numerator: '1' }),
    { code: 'result-changed' });
});

test('la hauteur de pose sans plafond donne un aperçu et demande confirmation', async () => {
  const { expression, snapshot } = bath(fixture);
  const unknown = { ...snapshot, ceilingMm: null };
  const result = await evaluate(expression, unknown);
  await assert.rejects(confirmResult(expression, unknown, result), { code: 'height-confirmation' });
  const confirmed = await confirmResult(expression, unknown, { ...result, heightAcknowledged: true });
  const line = { unit: 'm²', quantity: 1, price: 4500 };
  assert.equal((await prepareQuoteLine(line, expression, unknown, confirmed)).quantity, 894);
});

test('seules les dépendances consommées affectent un calcul et les achats restent à part', async () => {
  const { expression, snapshot } = bath(fixture);
  const simple = operation('mul', wall('m0'), mm(1800));
  const result = await evaluate(simple, snapshot);
  const changed = { ...snapshot, walls: [snapshot.walls[0], { id: 'm1', mm: 3000 }], ceilingMm: null, openings: [] };
  assert.equal((await evaluate(simple, changed)).sourceHash, result.sourceHash);
  const purchase = { purpose: 'purchase', marginBps: 1000 };
  const shopping = await evaluate(expression, snapshot, purchase);
  const confirmed = await confirmResult(expression, snapshot, shopping, purchase);
  await assert.rejects(prepareQuoteLine({ unit: 'm²' }, expression, snapshot, confirmed, purchase), { code: 'quote-unit' });
  await assert.rejects(evaluate(expression, snapshot, { purpose: 'purchase', marginBps: 10001 }), { code: 'margin' });
});

test('le calcul confirmé du L est reporté à 33,31 et zéro reste non transférable', async () => {
  const row = referenceCases(fixture, read('DS-02')).find(row => row.id === 'L murs nets');
  const view = await evaluate(row.expression, row.snapshot);
  const confirmed = await confirmResult(row.expression, row.snapshot, view);
  assert.deepEqual(await prepareQuoteLine({ unit: 'm²', quantity: 3500, price: 4500 },
    row.expression, row.snapshot, confirmed), { unit: 'm²', quantity: 3331, price: 4500 });
  const zero = operation('mul', mm(15), scalar('0'));
  const zeroView = await evaluate(zero, row.snapshot);
  assert.equal(zeroView.displayed, '0.00');
  const confirmedZero = await confirmResult(zero, row.snapshot, zeroView);
  await assert.rejects(prepareQuoteLine({ unit: 'ml' }, zero, row.snapshot, confirmedZero), { code: 'quote-range' });
});

test('un changement de source invalide aussi un report dont la quantité affichée est identique', async () => {
  const { expression, snapshot } = bath(fixture);
  const original = await evaluate(expression, snapshot);
  const confirmed = await confirmResult(expression, snapshot, original);
  const changed = { ...snapshot, openings: [{ ...snapshot.openings[0], offsetMm: 401 }] };
  const current = await evaluate(expression, changed);
  assert.equal(current.displayed, original.displayed);
  assert.notEqual(current.sourceHash, original.sourceHash);
  await assert.rejects(prepareQuoteLine({ unit: 'm²' }, expression, changed, confirmed), { code: 'result-changed' });
});
