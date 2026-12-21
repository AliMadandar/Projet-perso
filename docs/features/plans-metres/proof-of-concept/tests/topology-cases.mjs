import { solve, checkDiagonal } from '../src/geometry.mjs';

const compass = ['E', 'S', 'W', 'N'];
const rectangle = ['E', 'S', 'W', 'N'];
const walls = (dirs, lengths) => dirs.map((dir, i) => ({ id: 'm' + i, dir, mm: lengths[i] }));

function fromPoints(points) {
  return points.map(([x, y], i) => {
    const next = points[(i + 1) % points.length];
    const dx = next[0] - x;
    const dy = next[1] - y;
    const dir = dx ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N');
    return { id: 'm' + i, dir, mm: Math.abs(dx) + Math.abs(dy) };
  });
}

// La projection inclut toujours l'aire pour détecter un sol publié sur un refus.
const floor = result => [result.status, result.areaMm2 ?? null, result.perimeterMm ?? null];
const exact = (area, perimeter) => ['exact-hypothesis', String(area), perimeter];
const rejected = ['inconsistent', null, null];
const record = (id, actual, expected) => ({ id, expected, actual });

export function* cases(dataset, seed = 20261221) {
  const fixtures = new Map(dataset.cases.map(item => [item.id, item]));
  const l = fixtures.get('G-L');
  const r = fixtures.get('G-R');
  for (const shape of [l, r]) {
    const solution = solve(fromPoints(shape.points_mm));
    yield record(shape.id, floor(solution), exact(shape.expected_area_mm2, shape.expected_perimeter_mm));
    if (shape === l) yield record('L-rentrant', solution.reflexCorners, ['m5']);
  }

  for (const [id, lengthIndex, deduction, surface] of [
    ['G-R-1', 2, 3000, 12000000], ['G-R-negative', 4, 3000, 9000000]
  ]) {
    const item = fixtures.get(id);
    const input = walls(item.directions, item.lengths_mm);
    const solution = solve(input);
    yield record(id, [floor(solution), solution.deductions, input[lengthIndex].mm],
      [exact(surface, 14000), [{ id: 'm' + lengthIndex, mm: deduction }], null]);
  }
  const negative = fixtures.get('G-R-negative');
  yield record('G-R-negative-variante', floor(solve(walls(negative.directions, negative.variant_lengths_mm))), rejected);
  const two = fixtures.get('G-L-2');
  yield record(two.id, floor(solve(walls(two.directions, two.lengths_mm))), ['partial', null, null]);
  yield record('inconnue-par-axe', floor(solve(walls(rectangle, [null, 4000, 3000, null]))), exact(12000000, 14000));
  for (const id of ['G-cross', 'G-zero']) {
    yield record(id, floor(solve(fromPoints(fixtures.get(id).points_mm))), rejected);
  }
  const open = solve(walls(rectangle, [3001, 4000, 3000, 4000]));
  yield record('fermeture-1-mm', [floor(open), open.residualMm], [rejected, [1, 0]]);
  yield record('rebroussement', floor(solve(walls(['E','W','S','W','N'], [3000,1000,2000,2000,2000]))), rejected);
  yield record('contact-sans-croisement', floor(solve(fromPoints([
    [0,0],[2,0],[2,2],[4,2],[4,4],[2,4],[2,2],[0,2]
  ]))), rejected);
  const diag = fixtures.get('G-diag');
  const model = solve(walls(rectangle, [diag.a_mm, diag.b_mm, diag.a_mm, diag.b_mm]));
  const right = checkDiagonal(model, 1, diag.valid_c_mm);
  yield record(diag.id, [right.status, right.angleDeg, right.deviationMm], ['local', 90, 0]);
  for (const c of diag.invalid_c_mm) yield record('triangle-' + c, checkDiagonal(model, 1, c).status, 'invalid');
  yield record('diagonale-exterieure', checkDiagonal(solve(fromPoints(l.points_mm)), 5, 1414).status, 'not-visible');
  const notched = solve(fromPoints([[0,0],[10,0],[10,10],[6,10],[6,3],[4,3],[4,10],[0,10]]));
  yield record('diagonale-traverse-mur', checkDiagonal(notched, 1, 14).status, 'not-visible');
  const oblique = fixtures.get('G-oblique');
  const predicted = solve(walls(rectangle, oblique.sides_mm));
  const trueArea = oblique.sides_mm[0] * oblique.sides_mm[1] * Math.sin(oblique.angle_deg * Math.PI / 180);
  yield record(oblique.id, [floor(predicted), Math.round(trueArea)], [exact(12000000, 14000), 10392305]);
  for (const mm of [0, -1, 0.1, 200001, NaN, Infinity, '3000']) {
    yield record('longueur-' + mm, floor(solve(walls(rectangle, [mm, 4000, 3000, 4000]))), rejected);
  }

  for (const { id, input, expected } of generatedContours(l.directions, seed)) {
    yield record(id, floor(solve(input)), expected);
  }
}

export function* generatedContours(directions, seed) {
  // Rectangle avec découpe rectangulaire dans un coin. L'oracle utilise une différence d'aires.
  function random(limit) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  }
  for (let i = 0; i < 100; i++) {
    const width = 2 + random(199999), height = 2 + random(199999);
    const cutWidth = 1 + random(width - 1), cutHeight = 1 + random(height - 1);
    const lengths = [width - cutWidth, height, width, height - cutHeight, cutWidth, cutHeight];
    const turns = i % 4;
    const dirs = directions.map(dir => compass[(compass.indexOf(dir) + turns) % 4]);
    if (i % 2) {
      dirs.reverse();
      lengths.reverse();
      for (let j = 0; j < dirs.length; j++) dirs[j] = compass[(compass.indexOf(dirs[j]) + 2) % 4];
    }
    const offset = i % dirs.length;
    const rotate = arr => arr.slice(offset).concat(arr.slice(0, offset));
    yield { id: 'L-genere-' + i, input: walls(rotate(dirs), rotate(lengths)),
      expected: exact(width * height - cutWidth * cutHeight, 2 * (width + height)) };
  }
}
