// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `PhoneDigits`: one branded comparand value of `$icontains`, meaning "this
 * column holds these digits in a row once its telephone signs are left out".
 *
 * ```ts
 * { phone: { $icontains: PhoneDigits.of('2025550133') } }
 * ```
 *
 * A telephone number is stored in the spelling somebody typed, so `+1
 * 202-555-0133` and `(202) 555 0133` are one number and two texts. The `$search`
 * expansion (`@objectstack/objectql`, `search-filter.ts`) writes this comparand
 * on a `phone` field, and a driver compares the column without its
 * {@link PHONE_SIGNS}. The stored value is never changed, so a record written
 * before this existed is found as well.
 *
 * ## No request can spell it
 *
 * It mirrors `./readable-ids.ts`: no operator is added, and the brand is a
 * symbol-keyed, non-enumerable property, which no JSON document can carry. A
 * copy that lost the brand is a plain object in an `$icontains` slot, which
 * every backend refuses as a comparand that is not a string.
 *
 * ## Who may receive it
 *
 * Only a driver that declares `DriverCapabilities.phoneDigitsMatch`. On any
 * other the expansion writes the plain text clause.
 */

/**
 * The characters that make no difference between two spellings of a telephone
 * number. Each is one a `phone` field may hold (`PHONE_FIELD_VALUE_RE`).
 */
export const PHONE_SIGNS: readonly string[] = Object.freeze([' ', '-', '(', ')', '.', '+']);

/** The symbol key the {@link PhoneDigits} brand lives under. */
export const PHONE_DIGITS_BRAND: unique symbol = Symbol.for('objectstack.filter.phoneDigits');

/** The digits a telephone column is searched for. Built only by {@link PhoneDigits.of}. */
export interface PhoneDigits {
  /** One or more ASCII digits, and nothing else. */
  readonly digits: string;
  /** The brand. Non-enumerable at runtime, so a copy of the value drops it. */
  readonly [PHONE_DIGITS_BRAND]: true;
}

const DIGITS_RE = /^[0-9]+$/;

/** Is `value` a branded {@link PhoneDigits}? `false` for every copy, primitive and degraded shape. */
export function isPhoneDigits(value: unknown): value is PhoneDigits {
  if (value === null || typeof value !== 'object') return false;
  if (!Object.prototype.hasOwnProperty.call(value, PHONE_DIGITS_BRAND)) return false;
  if ((value as Record<symbol, unknown>)[PHONE_DIGITS_BRAND] !== true) return false;
  const digits = (value as { digits?: unknown }).digits;
  return typeof digits === 'string' && DIGITS_RE.test(digits);
}

/** The constructor of the {@link PhoneDigits} comparand. */
export const PhoneDigits: { readonly of: (digits: string) => PhoneDigits } = Object.freeze({
  of(digits: string): PhoneDigits {
    if (typeof digits !== 'string' || !DIGITS_RE.test(digits)) {
      throw new TypeError('PhoneDigits.of takes one or more digits and nothing else.');
    }
    const value = { digits };
    Object.defineProperty(value, PHONE_DIGITS_BRAND, { value: true });
    return Object.freeze(value) as PhoneDigits;
  },
});

/** Digits, whitespace and {@link PHONE_SIGNS}, and nothing else. */
const PHONE_TEXT_RE = /^[\s\-().+0-9]+$/;

/**
 * The fewest digits after a leading `00` for it to be read as the
 * international prefix. Below it, `00` is part of what was typed: `0055` looks
 * for those four digits, not for `55`.
 */
const MIN_DIGITS_AFTER_INTERNATIONAL_PREFIX = 7;

/** Is `text` written with the characters of a telephone number only? */
export function isPhoneText(text: string): boolean {
  return PHONE_TEXT_RE.test(text);
}

/**
 * The digits to look for when `text` was typed into a search, or `null` when it
 * holds no digit or any character a telephone number has not.
 *
 * A leading `00` of a whole number is left out, as `+` is: a stored number that
 * was written with either still contains the rest.
 */
export function phoneDigitsOfText(text: string): string | null {
  if (!isPhoneText(text)) return null;
  const digits = text.replace(/[^0-9]/g, '');
  if (digits === '') return null;
  return digits.startsWith('00') && digits.length >= 2 + MIN_DIGITS_AFTER_INTERNATIONAL_PREFIX
    ? digits.slice(2)
    : digits;
}

/**
 * The regular expression source that answers a {@link PhoneDigits} comparand on
 * a backend that matches by pattern: the digits in order, with nothing but
 * {@link PHONE_SIGNS} between them.
 */
export function phoneDigitsRegexSource(comparand: PhoneDigits): string {
  return comparand.digits.split('').join('[ \\-().+]*');
}
