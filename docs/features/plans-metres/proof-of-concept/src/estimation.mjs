import { checkDiagonal, solve } from './geometry.mjs';

const absoluteGrid = [2, 5, 10, 20];
const relativeGrid = [10, 25, 50, 100]; // Points de base : 100 = 1 %.
const remeasure = (reason, details = {}) => ({ status: 'remeasure', reason, ...details });
const positiveDirection = dir => dir === 'E' || dir === 'S';

function distribute(walls, changes, directions, residual, method) {
  const members = walls.flatMap((wall, index) => {
    if (!directions.includes(wall.dir)) return [];
    const weight = method === 'uniform' ? 1n : BigInt(wall.mm) ** 2n;
    return [{ wall, index, weight }];
  });
  const total = members.reduce((sum, member) => sum + member.weight, 0n);
  const target = BigInt(Math.abs(residual));
  let remainder = Math.abs(residual);
  for (const member of members) {
    const numerator = target * member.weight;
    member.whole = Number(numerator / total);
    member.fraction = numerator % total;
    remainder -= member.whole;
  }
  members.sort((a, b) => {
    if (a.fraction !== b.fraction) return a.fraction > b.fraction ? -1 : 1;
    return a.wall.id < b.wall.id ? -1 : 1;
  });
  for (const [rank, { wall, index, whole }] of members.entries()) {
    const delta = (whole + Number(rank < remainder)) * -Math.sign(residual);
    changes[index] = positiveDirection(wall.dir) ? delta : -delta;
  }
}

function diagonalConsistent(model, diagonals) {
  return diagonals.every(diagonal => {
    if (!diagonal) return false;
    const check = checkDiagonal(model, diagonal.corner, diagonal.mm);
    return check.status === 'local' && Math.abs(check.deviationMm) <= 1;
  });
}

/** Tester un seuil sur les corrections entières, sans arrondir le pourcentage. */
export function withinPolicy(metrics, policy) {
  return metrics.maxCorrectionMm <= policy.maxCorrectionMm &&
    metrics.relativeNumerator * 10000 <= policy.maxCorrectionBps * metrics.relativeDenominator;
}

export function proposeEstimate(walls, policy, diagonals = []) {
  if (!policy || !['uniform', 'relative'].includes(policy.method) ||
      !absoluteGrid.includes(policy.maxCorrectionMm) || !relativeGrid.includes(policy.maxCorrectionBps)) {
    return remeasure('policy');
  }
  if (!Array.isArray(diagonals) || diagonals.length > 100) return remeasure('diagonal');
  const strict = solve(walls);
  if (!Array.isArray(walls)) return remeasure(strict.reason);
  if (strict.status === 'partial' || walls.some(wall => wall?.mm === null)) {
    return remeasure('incomplete');
  }
  if (strict.status === 'exact-hypothesis') {
    return diagonalConsistent(strict, diagonals) ? strict : remeasure('diagonal');
  }
  if (strict.reason !== 'closure') return remeasure(strict.reason);

  const residualMm = strict.residualMm;
  const changes = walls.map(() => 0);
  for (const [axis, directions] of [['E', 'W'], ['S', 'N']].entries()) {
    if (residualMm[axis]) distribute(walls, changes, directions, residualMm[axis], policy.method);
  }
  const metrics = { maxCorrectionMm: 0, relativeNumerator: 0, relativeDenominator: 1 };
  const adjusted = walls.map(({ id, dir, mm }, index) => {
    const absolute = Math.abs(changes[index]);
    metrics.maxCorrectionMm = Math.max(metrics.maxCorrectionMm, absolute);
    if (absolute * metrics.relativeDenominator > metrics.relativeNumerator * mm) {
      metrics.relativeNumerator = absolute;
      metrics.relativeDenominator = mm;
    }
    return { id, dir, mm: mm + changes[index] };
  });
  const details = { residualMm, metrics };
  if (!withinPolicy(metrics, policy)) return remeasure('threshold', details);

  const derived = solve(adjusted);
  if (derived.status !== 'exact-hypothesis') return remeasure(derived.reason, details);
  if (!diagonalConsistent(derived, diagonals)) return remeasure('diagonal', details);
  return { status: 'estimated-candidate', ...details, changes,
    derived: { walls: adjusted, points: derived.points, residualMm: derived.residualMm,
      areaMm2: derived.areaMm2, perimeterMm: derived.perimeterMm } };
}

async function estimateFingerprint({ walls, policy, source, diagonals = [] }, result) {
  const envelope = [
    'rivqo-estimation-v1', source.id, source.version,
    walls.map(({ id, dir, mm }) => [id, dir, mm]),
    diagonals.map(({ corner, mm }) => [corner, mm]),
    [policy.method, policy.maxCorrectionMm, policy.maxCorrectionBps],
    result.derived.walls.map(wall => wall.mm), result.derived.areaMm2
  ];
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(envelope)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function confirmed(consent, action, fingerprint) {
  return consent?.action === action && consent.fingerprint === fingerprint;
}

export async function confirmEstimate(input, consent) {
  const { walls, policy, source, diagonals } = input;
  if (typeof source?.id !== 'string' || !source.id ||
      !Number.isSafeInteger(source.version) || source.version < 1) return remeasure('source');
  const result = proposeEstimate(walls, policy, diagonals);
  if (result.status !== 'estimated-candidate') return { status: result.status, reason: result.reason };
  const fingerprint = await estimateFingerprint(input, result);
  if (!confirmed(consent, 'confirm-estimate', fingerprint)) {
    return { status: 'confirmation-required', fingerprint };
  }
  return { status: 'estimated', fingerprint, areaMm2: result.derived.areaMm2 };
}

export async function prepareEstimatedReport(input, estimationConsent, reportConsent) {
  const result = await confirmEstimate(input, estimationConsent);
  if (result.status !== 'estimated') return result;
  const { fingerprint, areaMm2 } = result;
  if (!confirmed(reportConsent, 'confirm-report', fingerprint)) {
    return { status: 'report-confirmation-required', fingerprint };
  }
  return { status: 'estimated-report', fingerprint, areaMm2 };
}
