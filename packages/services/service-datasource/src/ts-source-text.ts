// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How a value becomes text in a generated TypeScript file.
 *
 * The rule the renderer in `external-datasource-service.ts` holds to: a value
 * it did not write itself (a remote schema, table, column or type name, a
 * caller's rename, a namespace) reaches the file through one of these
 * functions and never by bare interpolation. {@link quoteTs} for a value,
 * {@link propertyKeyTs} for an object key, {@link commentTextTs} for a line
 * comment. An ordinary name comes out of each byte for byte as it went in.
 */

/**
 * The characters written as `\uXXXX` wherever they appear: the control
 * characters and the line and paragraph separators, which end a line comment
 * or a string literal; the bidirectional controls, which make a line read in
 * another order than it parses, in a file whose header asks for a review; and a
 * lone surrogate, which UTF-8 cannot carry to disk. Every one is a single
 * UTF-16 unit, so four hex digits spell it.
 */
const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Bidi_Control}]/gu;

function escapeUnprintable(text: string): string {
  return text.replace(UNPRINTABLE, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** A single-quoted TypeScript string literal for `value`. */
export function quoteTs(value: string): string {
  return `'${escapeUnprintable(value.replace(/\\/g, '\\\\').replace(/'/g, "\\'"))}'`;
}

/** An object-literal key: bare when `key` is a plain identifier, else a quoted literal. */
export function propertyKeyTs(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : quoteTs(key);
}

/**
 * `value` as the text of a `//` comment: on one line, so what follows it on
 * the next line is still the generator's. ⛔ Not for a block comment, whose
 * terminator this leaves alone.
 */
export function commentTextTs(value: string): string {
  return escapeUnprintable(value);
}
