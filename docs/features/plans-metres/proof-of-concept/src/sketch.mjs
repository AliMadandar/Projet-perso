export const maxSamples = 4096;
const radians = Math.PI / 180;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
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

// Trier les segments par abscisse pour écarter rapidement les paires hors emprise.
function crosses(points) {
  const size = points.length;
  const edges = points.map((a, i) => {
    const b = points[(i + 1) % size];
    return { a, b, i, min: Math.min(a[0], b[0]), max: Math.max(a[0], b[0]) };
  }).sort((a, b) => a.min - b.min);
  for (const [index, first] of edges.entries()) {
    for (let j = index + 1; j < edges.length && edges[j].min <= first.max; j++) {
      const second = edges[j];
      const gap = Math.abs(first.i - second.i);
      if (gap === 1 || gap === size - 1) continue;
      const { a, b } = first, { a: c, b: d } = second;
      if (Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
      if (Math.sign(cross(a, b, c)) * Math.sign(cross(a, b, d)) <= 0 &&
          Math.sign(cross(c, d, a)) * Math.sign(cross(c, d, b)) <= 0) return true;
    }
  }
  return false;
}

function shapeIssue(points) {
  if (points.length < 4) return 'few-corners';
  if (points.some((point, i) => distance(point, points[(i + 1) % points.length]) < 0.01)) return 'zero-edge';
  if (crosses(points)) return 'crossing';
  if (Math.abs(area2(points)) < 0.01) return 'flat';
  return null;
}

function rotate([x, y], angle) {
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

export function projectCorners(corners, tolerance = 15) {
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
  // Garder le point de départ. Le tracé horaire fixe ensuite l’ordre des murs.
  const reversed = area2(aligned) < 0;
  const order = [0, ...points.slice(1).map((_, i) => i + 1)];
  if (reversed) order.splice(1, order.length - 1, ...order.slice(1).reverse());
  return {
    status: 'proposal', points: order.map(i => points[i]), order,
    reflexCorners: order.filter(i => Math.sign(area2(aligned)) *
      cross(aligned[(i + aligned.length - 1) % aligned.length], aligned[i], aligned[(i + 1) % aligned.length]) < -0.01).length
  };
}

export function analyseStroke(input, { close = false, tolerance = 15, simplifyPx, simplifyRatio } = {}) {
  const raw = input.filter((point, i) => i === 0 || distance(point, input[i - 1]) >= 0.01);
  const blocked = reason => ({ status: 'correction', reason, raw, points: [] });
  if (raw.length < 4) return blocked('few-corners');
  const xs = raw.map(p => p[0]), ys = raw.map(p => p[1]);
  const diagonal = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const gap = distance(raw[0], raw.at(-1));
  const closingRadius = Math.max(12, 0.03 * diagonal);
  if (gap > closingRadius && !close) return blocked('open');

  const ring = gap < 0.01 ? raw.slice(0, -1) : raw;
  if (crosses(ring)) return blocked('crossing');
  const simplifyRing = (points, threshold) => {
    let split = 1;
    for (let i = 2; i < points.length; i++) {
      if (distance(points[0], points[i]) > distance(points[0], points[split])) split = i;
    }
    return [
      ...simplify(points.slice(0, split + 1), threshold).slice(0, -1),
      ...simplify([...points.slice(split), points[0]], threshold).slice(0, -1)
    ];
  };
  const threshold = Math.max(simplifyPx ?? 2, (simplifyRatio ?? 0.01) * diagonal);
  const corners = simplifyRing(ring, threshold);
  const detail = simplifyRing(ring, Math.min(0.25, threshold));
  const result = projectCorners(corners, tolerance);

  // Un petit raccord oblique peut faire apparaître un angle fictif. Tester
  // un retour direct au départ depuis le dernier point hors de la zone de
  // fermeture, uniquement lorsque le contour complet est ambigu.
  if (result.reason === 'ambiguous' && gap >= 0.01 && gap <= closingRadius) {
    let end = corners.length - 1;
    while (end > 0 && distance(corners[end], corners[0]) <= closingRadius) end--;
    if (end >= 3 && end < corners.length - 1) {
      const snapped = corners.slice(0, end + 1);
      const proposal = projectCorners(snapped, tolerance);
      if (proposal.status === 'proposal') {
        return { ...proposal, raw, detail, corners: snapped, review: true, closureAdjusted: true };
      }
    }
  }
  return { ...result, raw, corners, detail, review: detail.length !== corners.length };
}
