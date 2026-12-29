/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { toScaledDecimal, formatScaledDecimal } from '@objectstack/formula';

/**
 * The exact sum of `values`, with as many decimals as the one that has the
 * most. Binary addition gives `71.05 + 720 + 1451851.84` as
 * `1452642.8900000001`, and a field with two decimals refuses that
 * (objectstack#45063).
 *
 * The sum is never rounded to a field's scale: a value with too many decimals
 * gives a total with too many, and the server still says so. A value that is
 * not a finite number adds nothing.
 */
export function decimalSum(values: readonly number[]): number {
  let digits = 0n;
  let scale = 0;
  for (const value of values) {
    const read = toScaledDecimal(value);
    if (!read) continue;
    if (read.scale > scale) {
      digits *= 10n ** BigInt(read.scale - scale);
      scale = read.scale;
    }
    digits += read.digits * 10n ** BigInt(scale - read.scale);
  }
  return Number(formatScaledDecimal({ digits, scale }));
}
