import { MeterError, parseDistance } from '../src/units.mjs';
import { evaluate, quoteHundredths } from '../src/quantities.mjs';

export const scalar = value => ({ op: 'literal', unit: 'scalar', value });
export const mm = value => ({ op: 'literal', unit: 'mm', value });
export const wall = id => ({ op: 'wall', id });
export const operation = (op, left, right) => ({ op, left, right });
export const wallArea = (wallIds, openingIds, poseMm) => ({ op: 'wall-area', wallIds, openingIds, poseMm });
export const skirting = (wallIds, openingIds) => ({ op: 'skirting', wallIds, openingIds });

export function bath(fixture) {
  const item = fixture.cases.find(row => row.id === 'S-room');
  const snapshot = {
    roomId: 'bain', ceilingMm: item.ceiling_mm, walls: item.wall_mm.map((mm, i) => ({ id: 'm' + i, mm })),
    openings: [{ id: 'window', wallId: 'm' + (item.opening.wall - 1), type: 'window',
      offsetMm: item.opening.offset_mm, widthMm: item.opening.width_mm,
      sillMm: item.opening.sill_mm, heightMm: item.opening.height_mm }]
  };
  return { snapshot, item, expression: wallArea(['m0', 'm1'], ['window'], item.pose_mm) };
}

const empty = { roomId: 'empty', walls: [] };
const calc = (id, expression, expected, snapshot = empty, options) => ({
  id, action: 'calculate', expression, snapshot, options, expected
});
const error = code => ({ error: code });
const shown = displayed => ({ displayed });
const exact = (numerator, denominator, unit) => ({ numerator, denominator, unit });

export function referenceCases(fixture, geometry) {
  const cases = [];
  for (const item of fixture.cases) {
    if (item.expected_mm) cases.push({ id: item.id, action: 'parse', input: item.input, unit: item.unit,
      expected: { mm: item.expected_mm } });
    if (item.id === 'S-invalid') {
      for (const [i, code] of ['distance-range','distance-format','distance-format','distance-format',
        'distance-format','distance-precision','distance-range','distance-format','distance-format','distance-format'].entries()) {
        cases.push({ id: item.id + '-' + i, action: 'parse', input: item.inputs[i], unit: item.unit, expected: error(code) });
      }
    }
    if (item.id === 'S-round') {
      for (const row of item.cases) cases.push({ id: 'S-round-' + row.q, action: 'round', input: row.q,
        expected: row.expected === 'reject' ? error('quote-range') : { cents: row.expected } });
    }
  }

  const { snapshot, item, expression } = bath(fixture);
  const gross = { breakdown: { gross: { displayed: item.expected_gross_m2 }, deduction: { displayed: '0.96' } } };
  cases.push(
    calc('Bain net', expression, { ...shown(item.expected_net_m2), ...exact('447', '50', 'm²'), ...gross }, snapshot),
    calc('Bain achats', expression, { ...shown(item.expected_purchase_shown), ...exact('4917', '500', 'm²') },
      snapshot, { purpose: 'purchase', marginBps: item.purchase_margin_pct * 100 }),
    calc('Bain pose à 2,10', { ...expression, poseMm: item.pose2_mm }, shown(item.expected_net2_m2), snapshot),
    calc('Bain plafond inchangé', { op: 'height' }, exact('5', '2', 'ml'), snapshot),
    calc('Bain déduction seule', { op: 'opening', id: 'window', poseMm: item.pose_mm }, shown('0.96'), snapshot),
    calc('Bain ouverture et pose tangentes', { ...expression, poseMm: 1000 }, shown('5.50'), snapshot),
    calc('Bain plafond inconnu', expression, { ...shown(item.expected_net_m2), needsHeightConfirmation: true },
      { ...snapshot, ceilingMm: null }),
    calc('Bain pose supérieure au plafond', { ...expression, poseMm: 2501 }, error('pose-above-ceiling'), snapshot),
    calc('Bain allège inconnue', expression, error('opening-position'),
      { ...snapshot, openings: [{ ...snapshot.openings[0], sillMm: null, included: true }] }),
    calc('Bain brut seul malgré allège inconnue', { ...expression, openingIds: [] }, shown(item.expected_gross_m2),
      { ...snapshot, openings: [{ ...snapshot.openings[0], sillMm: null }] }),
    calc('Bain deux ouvertures superposées', { ...expression, openingIds: ['window', 'window2'] }, error('opening-overlap'),
      { ...snapshot, openings: [...snapshot.openings, { ...snapshot.openings[0], id: 'window2', offsetMm: 500 }] }),
    calc('Bain ouvertures jointives', { ...expression, openingIds: ['window', 'window2'] }, shown('7.98'),
      { ...snapshot, openings: [...snapshot.openings, { ...snapshot.openings[0], id: 'window2', offsetMm: 1600 }] }),
    calc('Bain murs dédupliqués', { ...expression, wallIds: ['m0', 'm1', 'm0'], openingIds: ['window', 'window'] },
      shown(item.expected_net_m2), snapshot)
  );

  const doorRow = fixture.cases.find(row => row.id === 'S-L-wall');
  const geometryL = geometry.cases.find(row => row.id === 'G-L');
  const l = {
    roomId: 'L', ceilingMm: doorRow.ceiling_mm,
    walls: geometryL.directions.map((dir, i) => ({ id: 'm' + i, dir, mm: geometryL.lengths_mm[i] })),
    openings: [{ id: 'door', wallId: 'm0', type: 'door', widthMm: doorRow.door_mm[0],
      heightMm: doorRow.door_mm[1], offsetMm: null, included: true }]
  };
  const names = l.walls.map(row => row.id);
  const trimRow = fixture.cases.find(row => row.id === 'S-trim');
  const trim = { ...snapshot, openings: [...snapshot.openings, { ...l.openings[0], widthMm: trimRow.door_width_mm }] };
  cases.push(
    calc('L sol exact', { op: 'floor' }, { ...exact('11', '1', 'm²'), geometry: 'orthogonal-hypothesis' }, l),
    calc('L sol non fermé', { op: 'floor' }, error('floor-geometry'),
      { ...l, walls: [{ ...l.walls[0], mm: 3001 }, ...l.walls.slice(1)] }),
    calc('L murs nets', wallArea(names, ['door'], null), { ...shown('33.31'),
      ...exact('83267', '2500', 'm²'), breakdown: { gross: { numerator: doorRow.expected_gross_m2 } } }, l),
    calc('Plinthes brutes', skirting(['m0', 'm1'], []), shown(trimRow.expected_gross_ml), trim),
    calc('Plinthes nettes', skirting(['m0', 'm1'], ['door', 'window']), shown(trimRow.expected_net_ml), trim),
    calc('Plinthes fenêtre seule', skirting(['m0', 'm1'], ['window']), shown(trimRow.expected_gross_ml), trim),
    calc('Porte hors du mur', skirting(['m0', 'm1'], ['door']), error('opening-bounds'),
      { ...trim, openings: [{ ...trim.openings[1], offsetMm: 2900 }] }),
    calc('m + m²', operation('add', mm(20), operation('mul', mm(10), mm(10))), error('dimension')),
    calc('volume', operation('mul', operation('mul', mm(10), mm(10)), mm(20)), error('dimension')),
    calc('division par zéro', operation('div', mm(10), scalar('0')), error('division-zero')),
    calc('résultat négatif', operation('sub', mm(10), mm(20)), error('negative')),
    calc('valeur non finie', scalar('Infinity'), error('decimal-format')),
    calc('valeur NaN', scalar('NaN'), error('decimal-format')),
    calc('instruction inconnue', { op: 'code', value: 'alert(1)' }, error('expression-operation')),
    calc('clé superflue', { op: 'literal', unit: 'mm', value: 4, extra: true }, error('expression-fields')),
    calc('référence étrangère', wall('wall-elsewhere'), error('wall-reference'), snapshot),
    calc('longueur sur plan incomplet', wall('m0'), shown('3.00'), { ...snapshot,
      walls: [...snapshot.walls, { id: 'm2', mm: null }] })
  );
  function balanced(leaves) {
    if (leaves === 1) return mm(1);
    const count = Math.floor(leaves / 2);
    return operation('add', balanced(count), balanced(leaves - count));
  }
  let depth12 = mm(1);
  for (let i = 1; i < 12; i++) depth12 = operation('add', depth12, mm(1));
  cases.push(
    calc('63 nœuds', balanced(32), exact('4', '125', 'ml')),
    calc('65 nœuds', balanced(33), error('expression-limit')),
    calc('12 niveaux', depth12, exact('3', '250', 'ml')),
    calc('13 niveaux', operation('add', depth12, mm(1)), error('expression-limit'))
  );
  return cases;
}

export async function observeCase(row) {
  try {
    if (row.action === 'parse') return { mm: parseDistance(row.input, row.unit, row.options) };
    if (row.action === 'round') return { cents: quoteHundredths(row.input) };
    return await evaluate(row.expression, row.snapshot, row.options);
  } catch (error) {
    if (error instanceof MeterError) return { error: error.code };
    throw error;
  }
}
