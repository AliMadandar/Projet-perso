const precision = new Map([['m', 3], ['cm', 1], ['mm', 0]]);
export const maxDistanceMm = 200000;

export class MeterError extends Error {
  constructor(code) {
    super(code);
    this.name = 'MeterError';
    this.code = code;
  }
}

export function reject(code) {
  throw new MeterError(code);
}

export function isDistance(mm, minimum = 1) {
  return Number.isInteger(mm) && mm >= minimum && mm <= maxDistanceMm;
}

export function parseDistance(input, unit, { position = false } = {}) {
  const decimals = precision.get(unit);
  if (decimals === undefined) reject('unit');
  if (typeof input !== 'string' || input.length > 20) reject('distance-format');
  const normalized = input.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[٫,]/g, '.');
  if (!/^\d+(?:\.\d+)?$/u.test(normalized)) reject('distance-format');
  const [whole, fraction = ''] = normalized.split('.');
  if (fraction.length > decimals) reject('distance-precision');
  const base = 10 ** decimals;
  const mm = Number(whole) * base + Number(fraction.padEnd(decimals, '0'));
  if (!isDistance(mm, position ? 0 : 1)) reject('distance-range');
  return mm;
}
