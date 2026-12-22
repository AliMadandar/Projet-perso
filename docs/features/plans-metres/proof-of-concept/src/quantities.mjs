import { solve } from './geometry.mjs';
import { MeterError, isDistance, reject } from './units.mjs';
import { decimal, fraction, roundHundredths, showHundredths } from './fractions.mjs';

const engine = 'rivqo-quantities-v1';
const conversions = {
  length: { scale: 1000n, unit: 'ml' },
  area: { scale: 1000000n, unit: 'm²' },
  scalar: { scale: 1n, unit: 'scalar' }
};
const binary = new Set(['add', 'sub', 'mul', 'div']);
const exactKeys = (node, fields) => {
  if (Object.keys(node).length !== fields.length || !fields.every(key => Object.hasOwn(node, key)))
    reject('expression-fields');
};
const isId = id => typeof id === 'string' && id.length > 0 && id.length <= 120;
const distance = (mm, minimum = 1) => {
  if (!isDistance(mm, minimum)) reject(mm == null ? 'measure-missing' : 'measure-range');
  return mm;
};
const optionalDistance = (mm, minimum) => mm == null ? null : distance(mm, minimum);
const typed = (dimension, n, d = 1n) => ({ dimension, ...fraction(n, d) });

function index(items) {
  if (!Array.isArray(items) || items.length > 100) reject('sources');
  const map = new Map();
  for (const item of items) {
    if (!isId(item?.id) || map.has(item.id)) reject('sources');
    map.set(item.id, item);
  }
  return map;
}

function uniqueIds(ids, allowEmpty) {
  if (!Array.isArray(ids) || ids.length > 100 || (!allowEmpty && !ids.length)) reject('selection');
  for (const id of ids) if (!isId(id)) reject('selection');
  return [...new Set(ids)];
}

function arithmetic(op, a, b) {
  if (op === 'add' || op === 'sub') {
    if (a.dimension !== b.dimension) reject('dimension');
    const delta = op === 'add' ? b.n : -b.n;
    return typed(a.dimension, a.n * b.d + delta * a.d, a.d * b.d);
  }
  if (op === 'div') {
    if (b.dimension !== 'scalar') reject('dimension');
    return typed(a.dimension, a.n * b.d, a.d * b.n);
  }
  if (a.dimension === 'scalar' || b.dimension === 'scalar') {
    const dimension = a.dimension === 'scalar' ? b.dimension : a.dimension;
    return typed(dimension, a.n * b.n, a.d * b.d);
  }
  if (a.dimension === 'length' && b.dimension === 'length') return typed('area', a.n * b.n, a.d * b.d);
  reject('dimension');
}

function interval(start, span) {
  return start == null ? null : [start, start + span];
}

function overlaps(a, b) {
  return !a || !b || (a[0] < b[1] && b[0] < a[1]);
}

function validateDisjoint(items) {
  for (const [i, a] of items.entries()) {
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      if (a.wallId === b.wallId && overlaps(a.x, b.x) && overlaps(a.y, b.y)) {
        reject(a.x && a.y && b.x && b.y ? 'opening-overlap' : 'opening-position');
      }
    }
  }
}

function toMeasure(kind, amount) {
  const { scale, unit } = conversions[kind];
  const final = fraction(amount.n, amount.d * scale);
  return { numerator: String(final.n), denominator: String(final.d), unit,
    displayed: showHundredths(final) };
}

function evaluateTree(expression, snapshot) {
  if (!isId(snapshot?.roomId)) reject('room');
  const walls = index(snapshot.walls), openings = index(snapshot.openings ?? []);
  const dependencies = new Map();
  let visited = 0, needsHeightConfirmation = false, floorHypothesis = false;
  const depend = (kind, id, fields) => {
    const source = [kind, id, ...fields];
    dependencies.set(JSON.stringify(source), source);
  };

  function wall(id) {
    if (!isId(id) || !walls.has(id)) reject('wall-reference');
    const mm = distance(walls.get(id).mm);
    depend('wall', id, [mm]);
    return mm;
  }

  function ceiling(required) {
    const mm = required ? distance(snapshot.ceilingMm) : optionalDistance(snapshot.ceilingMm, 1);
    depend('ceiling', '', [mm]);
    return mm;
  }

  function placedOpening(item, length, physicalHeight, pose, fullHeight) {
    const width = distance(item.widthMm), height = distance(item.heightMm);
    const offset = optionalDistance(item.offsetMm, 0);
    const sill = optionalDistance(item.sillMm ?? (item.type === 'door' ? 0 : null), 0);
    if (width > length || (offset ?? 0) + width > length ||
        (physicalHeight !== null && (sill ?? 0) + height > physicalHeight)) reject('opening-bounds');
    if ((offset === null || sill === null) && !(fullHeight && item.included === true))
      reject('opening-position');
    depend('opening', item.id, [item.wallId, item.type, width, height, offset, sill,
      offset === null || sill === null ? true : null]);
    return {
      wallId: item.wallId, x: interval(offset, width), y: interval(sill, height),
      areaRemoved: BigInt(width) * BigInt(sill === null ? height : Math.max(0, Math.min(height, pose - sill)))
    };
  }

  function selectedOpening(id, lengths) {
    const item = openings.get(id);
    if (!item || !lengths.has(item.wallId)) reject('opening-reference');
    if (!['door', 'window'].includes(item.type)) reject('opening-type');
    return item;
  }

  function wallArea(wallIds, openingIds, poseMm) {
    const lengths = new Map(wallIds.map(id => [id, wall(id)]));
    if (poseMm === undefined) reject('measure-missing');
    const physicalHeight = ceiling(poseMm === null);
    const pose = poseMm === null ? physicalHeight : distance(poseMm);
    if (physicalHeight === null) needsHeightConfirmation = true;
    if (physicalHeight !== null && pose > physicalHeight) reject('pose-above-ceiling');
    const items = openingIds.map(id => {
      const item = selectedOpening(id, lengths);
      return placedOpening(item, lengths.get(item.wallId), physicalHeight, pose, pose === physicalHeight);
    });
    validateDisjoint(items);
    const gross = Array.from(lengths.values()).reduce((sum, length) => sum + BigInt(length) * BigInt(pose), 0n);
    const removed = items.reduce((sum, item) => sum + item.areaRemoved, 0n);
    return { gross, removed };
  }

  function skirting(wallIds, openingIds) {
    const lengths = new Map(wallIds.map(id => [id, wall(id)]));
    const passages = [];
    for (const id of openingIds) {
      const item = selectedOpening(id, lengths);
      const sill = item.type === 'door' ? optionalDistance(item.sillMm ?? 0, 0) : null;
      if (sill !== 0) {
        depend('opening', id, [item.wallId, item.type, sill]);
        continue;
      }
      const width = distance(item.widthMm);
      const offset = optionalDistance(item.offsetMm, 0);
      if ((offset ?? 0) + width > lengths.get(item.wallId)) reject('opening-bounds');
      if (offset === null && item.included !== true) reject('opening-position');
      depend('opening', id, [item.wallId, item.type, sill, width, offset, offset === null ? true : null]);
      passages.push({ wallId: item.wallId, x: interval(offset, width), y: [0, 1], width });
    }
    validateDisjoint(passages);
    const gross = Array.from(lengths.values()).reduce((sum, length) => sum + BigInt(length), 0n);
    const removed = passages.reduce((sum, item) => sum + BigInt(item.width), 0n);
    return { gross, removed };
  }

  function visit(node, depth) {
    if (++visited > 64 || depth > 12) reject('expression-limit');
    if (!node || typeof node !== 'object' || Array.isArray(node)) reject('expression');
    const { op } = node;
    if (binary.has(op)) {
      exactKeys(node, ['op', 'left', 'right']);
      const left = visit(node.left, depth + 1), right = visit(node.right, depth + 1);
      return { value: arithmetic(op, left.value, right.value), canonical: [op, left.canonical, right.canonical] };
    }

    let value, breakdown, canonical = [op];
    switch (op) {
      case 'literal':
        exactKeys(node, ['op', 'unit', 'value']);
        if (node.unit === 'mm') value = typed('length', BigInt(distance(node.value)));
        else if (node.unit === 'scalar') value = { dimension: 'scalar', ...decimal(node.value) };
        else reject('unit');
        canonical.push(node.unit, String(value.n), String(value.d));
        break;
      case 'wall':
        exactKeys(node, ['op', 'id']);
        value = typed('length', BigInt(wall(node.id)));
        canonical.push(node.id);
        break;
      case 'height':
        exactKeys(node, ['op']);
        value = typed('length', BigInt(ceiling(true)));
        break;
      case 'floor': {
        exactKeys(node, ['op']);
        const shape = Array.from(walls.values(), ({ id, dir, mm }) => ({ id, dir, mm }));
        const model = solve(shape);
        if (model.status !== 'exact-hypothesis') reject('floor-geometry');
        depend('floor', '', [shape.map(({ id, dir, mm }) => [id, dir, mm])]);
        floorHypothesis = true;
        value = typed('area', BigInt(model.areaMm2));
        break;
      }
      case 'wall-area':
      case 'opening':
      case 'skirting': {
        if (op === 'opening') exactKeys(node, ['op', 'id', 'poseMm']);
        else if (op === 'skirting') exactKeys(node, ['op', 'wallIds', 'openingIds']);
        else exactKeys(node, ['op', 'wallIds', 'openingIds', 'poseMm']);
        const openingIds = uniqueIds(op === 'opening' ? [node.id] : node.openingIds, true);
        const wallIds = uniqueIds(op === 'opening' ? [openings.get(node.id)?.wallId] : node.wallIds, false);
        const dimension = op === 'skirting' ? 'length' : 'area';
        const { gross, removed } = op === 'skirting'
          ? skirting(wallIds, openingIds) : wallArea(wallIds, openingIds, node.poseMm);
        value = typed(dimension, op === 'opening' ? removed : gross - removed);
        if (op !== 'opening') breakdown = {
          gross: toMeasure(dimension, fraction(gross)), deduction: toMeasure(dimension, fraction(removed))
        };
        canonical.push(wallIds.sort(), openingIds.sort(), node.poseMm ?? null);
        break;
      }
      default:
        reject('expression-operation');
    }
    return { value, canonical, breakdown };
  }

  const result = visit(expression, 1);
  const sources = [...dependencies.keys()].sort().map(key => dependencies.get(key));
  return { ...result, sources, needsHeightConfirmation, floorHypothesis };
}

export async function evaluate(expression, snapshot, { purpose = 'work', marginBps = 0 } = {}) {
  if (!['work', 'purchase'].includes(purpose) || !Number.isInteger(marginBps) ||
      marginBps < 0 || marginBps > 10000 || (purpose === 'work' && marginBps !== 0)) reject('margin');
  const { value, canonical, sources, breakdown, needsHeightConfirmation, floorHypothesis } = evaluateTree(expression, snapshot);
  if (purpose === 'purchase' && value.dimension === 'scalar') reject('dimension');
  const final = fraction(value.n * BigInt(10000 + marginBps), value.d * 10000n);
  const payload = JSON.stringify([engine, snapshot.roomId, canonical, purpose, marginBps, sources]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  const sourceHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return { ...toMeasure(value.dimension, final), sourceHash, purpose, needsHeightConfirmation,
    ...(floorHypothesis && { geometry: 'orthogonal-hypothesis' }), ...(breakdown && { breakdown }) };
}

export function quoteHundredths(decimalValue) {
  return boundQuote(roundHundredths(decimal(decimalValue)));
}

function boundQuote(cents) {
  if (cents < 1n || cents > 1000000n) reject('quote-range');
  return Number(cents);
}

export async function confirmResult(expression, snapshot, approval, options) {
  const result = await evaluate(expression, snapshot, options);
  if (approval?.sourceHash !== result.sourceHash) reject('result-changed');
  if (result.needsHeightConfirmation && approval.heightAcknowledged !== true) reject('height-confirmation');
  return { ...result, heightAcknowledged: result.needsHeightConfirmation };
}

export async function prepareQuoteLine(line, expression, snapshot, confirmed, options) {
  let current;
  try {
    current = await evaluate(expression, snapshot, options);
  } catch (error) {
    if (error instanceof MeterError) reject('result-changed');
    throw error;
  }
  if (!confirmed || ['sourceHash', 'numerator', 'denominator', 'unit', 'purpose'].some(key =>
    current[key] !== confirmed[key])) reject('result-changed');
  if (current.needsHeightConfirmation && confirmed.heightAcknowledged !== true) reject('height-confirmation');
  if (current.purpose !== 'work' || current.unit === 'scalar' || current.unit !== line?.unit) reject('quote-unit');
  const quantity = boundQuote(roundHundredths({ n: BigInt(current.numerator), d: BigInt(current.denominator) }));
  return { ...line, quantity };
}
