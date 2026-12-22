// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which decimal text a JavaScript number can stand in for without naming a
 * different value.
 *
 * A table another system created may key its rows by a 64-bit integer. Past
 * 2^53 a JavaScript number skips integers: `Number('9007199254740993')` is
 * `9007199254740992`, which is another row's key. For an amount that is a
 * rounding; for a key it is a different record, so every seam that turns a
 * key's text into a number asks {@link exactNumberOf} first and keeps the text
 * when there is no such number: the engine's `where.id`, and the SQL driver's
 * read of the `id` column.
 */

/** A decimal literal, as a database client or a JSON number spells one. */
const DECIMAL_TEXT = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** One spelling per value: its significant digits and the power of ten they are scaled by. */
function decimalValue(text: string): string | undefined {
  const parts = DECIMAL_TEXT.exec(text);
  if (!parts) return undefined;
  const [, sign, whole, fraction = '', exponent = '0'] = parts;
  let digits = whole + fraction;
  let start = 0;
  while (start < digits.length && digits[start] === '0') start += 1;
  let end = digits.length;
  while (end > start && digits[end - 1] === '0') end -= 1;
  const scale = Number(exponent) - fraction.length + (digits.length - end);
  digits = digits.slice(start, end);
  return digits === '' ? '0' : `${sign}${digits}e${scale}`;
}

/**
 * The number `text` names, when that number names `text` back; else
 * `undefined`.
 *
 * `undefined` for text that is not a decimal literal, for an integer outside
 * the safe range (±(2^53 − 1)), and for a fraction with more digits than a
 * double carries. `2^53` itself is excluded because `2^53 + 1` reads as it.
 */
export function exactNumberOf(text: string): number | undefined {
  const value = decimalValue(text);
  if (value === undefined) return undefined;
  const read = Number(text);
  if (!Number.isFinite(read) || isInexactInteger(read)) return undefined;
  return decimalValue(String(read)) === value ? read : undefined;
}

/**
 * Whether `value` is a number whose own digits can no longer be trusted: an
 * integer outside the safe range, which more than one integer reads as.
 */
export function isInexactInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value);
}
