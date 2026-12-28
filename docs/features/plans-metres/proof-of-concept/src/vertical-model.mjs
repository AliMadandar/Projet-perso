import { solve } from './geometry.mjs';
import { evaluate } from './quantities.mjs';
import { isDistance, parseDistance, reject } from './units.mjs';

export const verticalInstallation = 'rivqo-exp015';
const pieceIds = {
  P1: '15000000-0000-4000-8000-000000000001',
  P2: '15000000-0000-4000-8000-000000000002'
};
const known = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(key => keys.includes(key));
const extent = value => Number.isInteger(value) && value >= 0 && value <= 200000;
export const bathFields = ['ceilingMm', 'leftMm', 'rightMm', 'poseMm', 'offsetMm', 'widthMm', 'sillMm', 'heightMm'];

export function bathExample(item) {
  return { ceilingMm: item.ceiling_mm, leftMm: item.wall_mm[0], rightMm: item.wall_mm[1], poseMm: item.pose_mm,
    offsetMm: item.opening.offset_mm, widthMm: item.opening.width_mm, sillMm: item.opening.sill_mm, heightMm: item.opening.height_mm };
}

function validSketch(s) {
  if (!known(s, ['vertices', 'measurements', 'openings', 'demoLengths']) ||
      !Array.isArray(s.vertices) || s.vertices.length > 100 || !Array.isArray(s.openings) || s.openings.length > 100 ||
      !s.vertices.every(v => known(v, ['id', 'point']) && /^\d{1,9}$/.test(v.id) &&
        Array.isArray(v.point) && v.point.length === 2 && v.point.every(n => Number.isFinite(n) && Math.abs(n) <= 10000))) return false;
  const ids = s.vertices.map(v => v.id);
  if (new Set(ids).size !== ids.length || !known(s.measurements, ids) ||
      !Object.values(s.measurements).every(m => known(m, ['mm', 'raw', 'unit', 'source']) && isDistance(m.mm) &&
        m.source === 'manual' && parseDistance(m.raw, m.unit) === m.mm)) return false;
  const openings = s.openings.map(o => o?.id);
  return new Set(openings).size === openings.length && s.openings.every(o =>
    known(o, ['id', 'wall', 'kind', 'width', 'height', 'position']) && /^\d{1,9}$/.test(o.id) && ids.includes(o.wall) &&
    ['Porte', 'Fenêtre'].includes(o.kind) && (o.width === null || isDistance(o.width)) &&
    (o.height === null || isDistance(o.height)) && Number.isInteger(o.position) && o.position >= 1 && o.position <= 99) &&
    (s.demoLengths === undefined || (Array.isArray(s.demoLengths) && s.demoLengths.length === ids.length && s.demoLengths.every(mm => isDistance(mm))));
}

export function decodePlan(room, serialized) {
  try {
    const data = JSON.parse(serialized);
    if (room === 'P1' && known(data, ['ceilingMm', 'sketch']) && isDistance(data.ceilingMm) && validSketch(data.sketch)) return data;
    if (room === 'P2' && known(data, bathFields) && bathFields.every(key =>
      ['offsetMm', 'sillMm'].includes(key) ? extent(data[key]) : isDistance(data[key]))) return data;
  } catch { /* La saisie importée reste hors du journal si elle est invalide. */ }
  return null;
}

function wallsOf(sketch) {
  const shape = sketch.vertices;
  const edges = shape.map(({ point: [x, y] }, i) => {
    const [nx, ny] = shape[(i + 1) % shape.length].point;
    const length = Math.hypot(ny - y, nx - x);
    if (length <= 0.01) reject('floor-geometry');
    // La projection enregistre les sommets au millième de pixel.
    return { angle: Math.atan2(ny - y, nx - x), rounding: Math.asin(Math.SQRT2 * 0.001 / length) };
  });
  const compass = ['E', 'S', 'W', 'N'], rightAngle = Math.PI / 2;
  return shape.map(({ id }, i) => {
    const difference = edges[i].angle - edges[0].angle;
    const quarter = Math.round(difference / rightAngle);
    if (Math.abs(difference - quarter * rightAngle) > edges[0].rounding + edges[i].rounding) reject('floor-geometry');
    return { id, mm: sketch.measurements[id]?.mm ?? null, dir: compass[(quarter + 4) % 4] };
  });
}

export async function planResults(room, data) {
  const snapshot = { roomId: pieceIds[room], ceilingMm: data.ceilingMm };
  if (room === 'P2') {
    const { leftMm, rightMm, poseMm, offsetMm, widthMm, sillMm, heightMm } = data;
    snapshot.walls = [{ id: 'm0', mm: leftMm }, { id: 'm1', mm: rightMm }];
    snapshot.openings = [{ id: 'fenetre', wallId: 'm0', type: 'window', offsetMm, widthMm, sillMm, heightMm }];
    const expression = { op: 'wall-area', wallIds: ['m0', 'm1'], openingIds: ['fenetre'], poseMm };
    const net = await evaluate(expression, snapshot);
    const purchase = await evaluate(expression, snapshot, { purpose: 'purchase', marginBps: 1000 });
    return { snapshot, expression, net, purchase };
  }
  const walls = wallsOf(data.sketch);
  snapshot.walls = walls;
  const model = solve(walls);
  if (model.status !== 'exact-hypothesis') reject('floor-geometry');
  const floor = await evaluate({ op: 'floor' }, snapshot);
  const purchase = await evaluate({ op: 'floor' }, snapshot, { purpose: 'purchase', marginBps: 1000 });
  snapshot.openings = data.sketch.openings.filter(o => o.kind === 'Porte').map(o => {
    const wall = walls.find(w => w.id === o.wall);
    return { id: o.id, wallId: o.wall, type: 'door', widthMm: o.width, heightMm: o.height,
      offsetMm: Math.round((wall.mm - o.width) * o.position / 100) };
  });
  const net = await evaluate({ op: 'wall-area', wallIds: walls.map(w => w.id),
    openingIds: snapshot.openings.map(o => o.id), poseMm: null }, snapshot);
  return { floor, purchase, net, perimeterMm: model.perimeterMm };
}
