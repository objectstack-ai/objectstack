/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The fewest and the most decimals a numeral pattern draws. */
export interface PatternDecimals {
  min: number;
  max: number;
}

/**
 * One pair of brackets holding zeros only, after the point and any fixed
 * zeros, with no digit after it: `0,0.[00000]`, `$0,0.00[000]`, `0.[00]%`.
 */
const OPTIONAL_DECIMALS = /^[^.[\]]*\.(0*)\[(0+)\][^.[\]\d]*$/;

/**
 * The decimals of a numeral pattern with an OPTIONAL part, as numeral writes
 * it: zeros in brackets are drawn only when the number has them
 * (objectstack#44681). `0,0.[00000]` draws none to five decimals and
 * `0,0.00[000]` two to five, so 12 reads `12` and `12.00`.
 *
 * `undefined` for every other pattern, a malformed bracket (`0.[00`, two
 * pairs) included: the caller then counts the pattern's fixed decimals the way
 * it always has. The one place this rule is decided, read by `formatMeasure`
 * and by the chart axis formatters of `@object-ui/plugin-charts`.
 */
export function optionalDecimals(format: string | undefined): PatternDecimals | undefined {
  const match = format ? OPTIONAL_DECIMALS.exec(format) : null;
  if (!match) return undefined;
  const min = match[1].length;
  return { min, max: min + match[2].length };
}
