// Géométrie expérimentale, coordonnées en mm, y positif vers le bas.
const axes = new Map([
  ['E', [0, 1]], ['W', [0, -1]], ['S', [1, 1]], ['N', [1, -1]]
]);
const validLength = mm => Number.isInteger(mm) && mm >= 1 && mm <= 200000;
const inconsistent = reason => ({ status: 'inconsistent', reason });
const cross = (a, b, c) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// Au plus 100 murs de 200 000 mm. Les déterminants de deux différences
// de coordonnées restent des entiers exacts dans un Number.
function intersects(a, b, c, d) {
  for (const axis of [0, 1]) {
    if (Math.max(a[axis], b[axis]) < Math.min(c[axis], d[axis]) ||
        Math.max(c[axis], d[axis]) < Math.min(a[axis], b[axis])) return false;
  }
  return Math.sign(cross(a, b, c)) * Math.sign(cross(a, b, d)) <= 0 &&
    Math.sign(cross(c, d, a)) * Math.sign(cross(c, d, b)) <= 0;
}

export function solve(walls) {
  if (!Array.isArray(walls) || walls.length > 100) return inconsistent('walls');
  const ids = new Set();
  const sums = [0, 0];
  const missing = [[], []];
  const lengths = [];
  let unresolved = false;
  for (const [i, wall] of walls.entries()) {
    if (!wall || typeof wall.id !== 'string' || !wall.id || ids.has(wall.id)) return inconsistent('id');
    ids.add(wall.id);
    if (wall.mm !== null && !validLength(wall.mm)) return inconsistent('length');
    lengths.push(wall.mm);
    if (wall.dir === 'unresolved') {
      unresolved = true;
      continue;
    }
    if (!axes.has(wall.dir)) return inconsistent('direction');
    const [axis, sign] = axes.get(wall.dir);
    if (wall.mm === null) missing[axis].push(i);
    else sums[axis] += sign * wall.mm;
  }
  if (walls.length < 4 || unresolved) return { status: 'partial', deductions: [] };

  const deductions = [];
  const residualMm = sums.map((sum, axis) => missing[axis].length ? null : sum);
  for (const axis of [0, 1]) {
    if (missing[axis].length === 0 && sums[axis] !== 0)
      return { ...inconsistent('closure'), residualMm };
    if (missing[axis].length !== 1) continue;
    const i = missing[axis][0];
    const mm = -sums[axis] * axes.get(walls[i].dir)[1];
    if (!validLength(mm)) return inconsistent('deduced-length');
    lengths[i] = mm;
    deductions.push({ id: walls[i].id, mm });
    residualMm[axis] = 0;
  }
  if (lengths.includes(null)) return { status: 'partial', deductions, residualMm };

  const points = [];
  let x = 0, y = 0;
  const n = walls.length;
  for (let i = 0; i < n; i++) {
    const [axis, sign] = axes.get(walls[i].dir);
    const [nextAxis, nextSign] = axes.get(walls[(i + 1) % n].dir);
    if (axis === nextAxis && sign !== nextSign) return inconsistent('backtrack');
    points.push([x, y]);
    if (axis === 0) x += sign * lengths[i];
    else y += sign * lengths[i];
  }

  let doubleArea = 0n;
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersects(a, b, points[j], points[(j + 1) % n])) return inconsistent('intersection');
    }
    doubleArea += BigInt(a[0]) * BigInt(b[1]) - BigInt(a[1]) * BigInt(b[0]);
  }
  if (doubleArea === 0n) return inconsistent('zero-area');
  const winding = doubleArea > 0n ? 1 : -1;
  const reflexCorners = walls.filter((_, i) =>
    winding * cross(points[(i + n - 1) % n], points[i], points[(i + 1) % n]) < 0
  ).map(wall => wall.id);
  return {
    status: 'exact-hypothesis', points, deductions, residualMm, reflexCorners,
    areaMm2: (doubleArea * BigInt(winding) / 2n).toString(),
    perimeterMm: lengths.reduce((total, mm) => total + mm, 0)
  };
}

export function checkDiagonal(model, corner, measuredMm) {
  if (model.status !== 'exact-hypothesis') return { status: 'incomplete' };
  const points = model.points, n = points.length;
  if (!validLength(measuredMm) || !Number.isInteger(corner) || corner < 0 || corner >= n)
    return { status: 'invalid' };
  const start = (corner + n - 1) % n, end = (corner + 1) % n;
  const a = points[start], b = points[corner], c = points[end];
  if (cross(a, b, c) === 0) return { status: 'not-visible' };

  // La corde oblique ne peut recouper un mur incident à une extrémité.
  // Sans autre contact avec la frontière, son milieu suffit pour tester l'intérieur.
  const mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2;
  let inside = false;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, p = points[i], q = points[j];
    if (i !== start && i !== end && j !== start && j !== end && intersects(a, c, p, q))
      return { status: 'not-visible' };
    if ((p[1] > my) !== (q[1] > my) && p[0] > mx) inside = !inside;
  }
  if (!inside) return { status: 'not-visible' };
  const left = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
  const right = Math.abs(c[0] - b[0]) + Math.abs(c[1] - b[1]);
  if (measuredMm <= Math.abs(left - right) || measuredMm >= left + right)
    return { status: 'invalid' };
  const cosine = (left ** 2 + right ** 2 - measuredMm ** 2) / (2 * left * right);
  return { status: 'local', angleDeg: Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI,
    deviationMm: measuredMm - Math.hypot(left, right) };
}
