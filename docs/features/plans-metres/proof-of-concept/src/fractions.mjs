import { reject } from './units.mjs';

export function fraction(n, d = 1n) {
  if (d === 0n) reject('division-zero');
  if (n < 0n) reject('negative');
  let a = n, b = d;
  while (b !== 0n) [a, b] = [b, a % b];
  return { n: n / a, d: d / a };
}

export function decimal(value) {
  if (typeof value !== 'string' || value.length > 20 || !/^\d+(?:\.\d+)?$/u.test(value))
    reject('decimal-format');
  const [whole, part = ''] = value.split('.');
  return fraction(BigInt(whole + part), 10n ** BigInt(part.length));
}

export function roundHundredths({ n, d }) {
  return (200n * n + d) / (2n * d);
}

export function showHundredths(value) {
  const cents = roundHundredths(value);
  return String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0');
}
