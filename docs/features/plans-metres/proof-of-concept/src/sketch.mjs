export const maxSamples = 4096;
const radians = Math.PI / 180;
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round = value => Math.round(value * 1000) / 1000;
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const area2 = points => points.reduce((sum, [x, y], i) => {
  const [nextX, nextY] = points[(i + 1) % points.length];
  return sum + x * nextY - y * nextX;
}, 0);

function pointToSegment(point, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  if (!length2) return distance(point, a);
  const fraction = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length2));
  return Math.hypot(point[0] - a[0] - fraction * dx, point[1] - a[1] - fraction * dy);
}

function simplify(points, tolerance) {
  const keep = new Set([0, points.length - 1]);
  const pending = [[0, points.length - 1]];
  while (pending.length) {
    const [start, end] = pending.pop();
    let farthest = start, max = tolerance;
    for (let i = start + 1; i < end; i++) {
      const error = pointToSegment(points[i], points[start], points[end]);
      if (error <= max) continue;
      max = error;
      farthest = i;
    }
    if (farthest !== start) {
      keep.add(farthest);
      pending.push([start, farthest], [farthest, end]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}

function boundsDiagonal(points) {
  const x = points.map(p => p[0]), y = points.map(p => p[1]);
  return Math.hypot(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y));
}

// Seuil expérimental du TDD, en pixels CSS.
const closingRadius = diagonal => Math.max(12, 0.03 * diagonal);
export const strokeClosingRadius = points => closingRadius(boundsDiagonal(points));

function intersectionPoint(a, b, c, d) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const [ex, ey] = [d[0] - c[0], d[1] - c[1]];
  const determinant = dx * ey - dy * ex;
  if (determinant) {
    const fraction = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / determinant;
    return [a[0] + fraction * dx, a[1] + fraction * dy];
  }
  // Pour deux segments colinéaires, prendre le milieu de leur zone commune.
  return a.map((_, i) => (Math.max(Math.min(a[i], b[i]), Math.min(c[i], d[i])) +
    Math.min(Math.max(a[i], b[i]), Math.max(c[i], d[i]))) / 2);
}

// Trier les segments par abscisse pour écarter rapidement les paires hors emprise.
export function firstCrossing(points, closed = true) {
  const size = points.length;
  if (size < 4) return null;
  const edges = (closed ? points : points.slice(0, -1)).map((a, i) => {
    const b = points[(i + 1) % size];
    return { a, b, i, min: Math.min(a[0], b[0]), max: Math.max(a[0], b[0]) };
  }).sort((a, b) => a.min - b.min);
  for (const [index, first] of edges.entries()) {
    for (let j = index + 1; j < edges.length && edges[j].min <= first.max; j++) {
      const second = edges[j];
      const gap = Math.abs(first.i - second.i);
      if (gap === 1 || (closed && gap === size - 1)) continue;
      const { a, b } = first, { a: c, b: d } = second;
      if (Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
      if (Math.sign(cross(a, b, c)) * Math.sign(cross(a, b, d)) <= 0 &&
          Math.sign(cross(c, d, a)) * Math.sign(cross(c, d, b)) <= 0) {
        return { point: intersectionPoint(a, b, c, d), first: Math.min(first.i, second.i), last: Math.max(first.i, second.i) };
      }
    }
  }
  return null;
}

function shapeIssue(points) {
  if (points.length < 4) return 'few-corners';
  if (points.some((point, i) => distance(point, points[(i + 1) % points.length]) < 0.01)) return 'zero-edge';
  if (firstCrossing(points)) return 'crossing';
  if (Math.abs(area2(points)) < 0.01) return 'flat';
  return null;
}

function rotate([x, y], angle) {
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

export function projectCorners(corners, tolerance = 15, { mergeStraight = false } = {}) {
  const invalid = reason => ({ status: 'correction', reason, points: corners });
  if (corners.length > 100) return invalid('too-many-corners');
  const issue = shapeIssue(corners);
  if (issue) return invalid(issue);

  const edges = corners.map((a, i) => {
    const b = corners[(i + 1) % corners.length];
    return { angle: Math.atan2(b[1] - a[1], b[0] - a[0]), length: distance(a, b) };
  });
  const cosine = edges.reduce((sum, edge) => sum + edge.length * Math.cos(4 * edge.angle), 0);
  const sine = edges.reduce((sum, edge) => sum + edge.length * Math.sin(4 * edge.angle), 0);
  const total = edges.reduce((sum, edge) => sum + edge.length, 0);
  if (Math.hypot(cosine, sine) < total * 0.5) return invalid('ambiguous');
  const angle = Math.atan2(sine, cosine) / 4;
  const local = corners.map(point => rotate(point, -angle));
  const supports = edges.map((edge, i) => {
    const turn = Math.round((edge.angle - angle) / (Math.PI / 2));
    const direction = ((turn % 4) + 4) % 4;
    const axis = 1 - direction % 2;
    const offset = (local[i][axis] + local[(i + 1) % local.length][axis]) / 2;
    return { direction, axis, offset, offAxis: Math.abs(edge.angle - angle - turn * Math.PI / 2) };
  });
  if (supports.some(s => s.offAxis > tolerance * radians)) return invalid('ambiguous');

  // Deux murs scindés peuvent partager un support. Les fusionner visuellement
  // sur le même axe tout en conservant le sommet et les deux identifiants.
  const start = supports.findIndex((s, i) => s.direction !== supports[(i + supports.length - 1) % supports.length].direction);
  if (start < 0) return invalid('flat');
  let group = [];
  for (let k = 0; k <= supports.length; k++) {
    const support = supports[(start + k) % supports.length];
    if (group.length && (k === supports.length || support.direction !== group[0].direction)) {
      const mean = group.reduce((sum, item) => sum + item.offset, 0) / group.length;
      for (const item of group) item.offset = mean;
      group = [];
    }
    group.push(support);
  }
  const aligned = supports.map((current, i) => {
    const before = supports[(i + supports.length - 1) % supports.length];
    const point = [...local[i]];
    point[before.axis] = before.offset;
    point[current.axis] = current.offset;
    return point;
  });
  for (const [i, point] of aligned.entries()) {
    const support = supports[i], next = aligned[(i + 1) % aligned.length];
    const sign = support.direction < 2 ? 1 : -1;
    if (sign * (next[1 - support.axis] - point[1 - support.axis]) < 0.01) return invalid('fold');
  }
  const projectedIssue = shapeIssue(aligned);
  if (projectedIssue) return invalid(projectedIssue);
  const points = aligned.map(point => rotate(point, angle).map(round));
  // En main levée, le geste peut commencer au milieu d’un mur.
  const reversed = area2(aligned) < 0;
  const order = points.map((_, i) => i).filter(i =>
    !mergeStraight || supports[(i + supports.length - 1) % supports.length].direction !== supports[i].direction);
  if (reversed) order.splice(1, order.length - 1, ...order.slice(1).reverse());
  return {
    status: 'proposal', points: order.map(i => points[i]), order,
    reflexCorners: order.filter(i => Math.sign(area2(aligned)) *
      cross(aligned[(i + aligned.length - 1) % aligned.length], aligned[i], aligned[(i + 1) % aligned.length]) < -0.01).length
  };
}

function simplifyRing(points, threshold) {
  let split = 1;
  for (let i = 2; i < points.length; i++) {
    if (distance(points[0], points[i]) > distance(points[0], points[split])) split = i;
  }
  return [
    ...simplify(points.slice(0, split + 1), threshold).slice(0, -1),
    ...simplify([...points.slice(split), points[0]], threshold).slice(0, -1)
  ];
}

function freehandProjection(corners, tolerance) {
  const result = projectCorners(corners, tolerance, { mergeStraight: true });
  if (result.status !== 'proposal') return { ...result, corners };
  return { ...result, corners: result.points, order: result.points.map((_, i) => i) };
}

function withoutClosingTail(corners, radius) {
  let end = corners.length - 1;
  while (end > 0 && distance(corners[end], corners[0]) <= radius) end--;
  return end >= 3 && end < corners.length - 1 ? corners.slice(0, end + 1) : corners;
}

export function analyseStroke(input, { close = false, tolerance = 15, simplifyPx, simplifyRatio } = {}) {
  const raw = input.filter((point, i) => i === 0 || distance(point, input[i - 1]) >= 0.01);
  const blocked = (reason, extra) => ({ status: 'correction', reason, raw, points: [], ...extra });
  if (raw.length < 4) return blocked('few-corners');
  const diagonal = boundsDiagonal(raw);
  const gap = distance(raw[0], raw.at(-1));
  const radius = closingRadius(diagonal);
  const ring = gap < 0.01 ? raw.slice(0, -1) : raw;
  if (ring.length < 4) return blocked('few-corners');

  const threshold = Math.max(simplifyPx ?? 2, (simplifyRatio ?? 0.01) * diagonal);
  const corners = simplifyRing(ring, threshold);
  const detail = simplifyRing(ring, Math.min(0.25, threshold));
  const crossed = firstCrossing(ring, gap < 0.01);
  const nearStart = p => distance(p, raw[0]) <= radius;
  const adjusted = candidate => ({
    ...candidate, raw, detail, review: true, closureAdjusted: true
  });
  if (crossed) {
    // Un dépassement à la fermeture est récupérable uniquement si le
    // croisement touche le début et que le bout du trait reste dans le repère.
    if (gap >= 0.01 && nearStart(crossed.point) &&
        ring.slice(0, crossed.first + 1).every(nearStart) &&
        ring.slice(crossed.last + 1).every(nearStart)) {
      const repaired = withoutClosingTail(corners, radius);
      const shortened = ring.slice(0, crossed.last + 1);
      const trimmedRing = shortened.slice(0, shortened.findLastIndex(point => !nearStart(point)) + 1);
      if (repaired !== corners && trimmedRing.length >= 4 && !firstCrossing(trimmedRing)) {
        const candidate = freehandProjection(repaired, tolerance);
        if (candidate.status === 'proposal') return adjusted(candidate);
      }
    }
    return blocked('crossing', { corners, detail, crossing: crossed.point, review: true });
  }
  if (gap > radius && !close) return blocked('open', { corners, detail });

  const joined = gap < 0.01 ? null : firstCrossing(ring);
  if (joined) return blocked('crossing', { corners, detail, crossing: joined.point, review: true });
  const result = freehandProjection(corners, tolerance);
  // Un petit raccord oblique peut faire apparaître un angle fictif.
  if (result.reason === 'ambiguous' && gap >= 0.01 && gap <= radius) {
    const snapped = withoutClosingTail(corners, radius);
    if (snapped !== corners) {
      const candidate = freehandProjection(snapped, tolerance);
      if (candidate.status === 'proposal') return adjusted(candidate);
    }
  }
  return { ...result, raw, detail, review: detail.length !== result.corners.length || (close && gap > radius) };
}
