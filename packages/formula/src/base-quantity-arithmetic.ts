// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0158 U7 R2, Open items 3, 4 and 6] The base-quantity conversion
 * arithmetic: a quantity in its record's unit, converted into its base unit by
 * a factor the app supplies or by the ratios of the two units.
 *
 * Published beside the home-amount arithmetic, and on its exact decimals
 * (`home-amount-arithmetic.ts`), so that the engine's write-time projection
 * (`@objectstack/objectql`'s `base-quantity-projection.ts`) and any preview of
 * the same conversion give the same answer.
 *
 * ## One rounding
 *
 * Every conversion multiplies and divides exactly and rounds ONCE, half away
 * from zero, to the base field's `scale`. By ratio that means the quantity is
 * multiplied by one ratio and divided by the other. ⛔ Never multiply by
 * {@link unitRatioFactor}'s answer instead: that factor is itself rounded to
 * {@link UNIT_FACTOR_PLACES}, and a second rounding on top of it moves a tie (3
 * pieces are 0.25 dozen, 0.3 at one decimal; by the rounded factor
 * 0.083333333333 they are 0.249999999999, which rounds to 0.2).
 */

import { divideToPlaces, type ScaledDecimal } from './home-amount-arithmetic';

/** The decimals a factor taken from two ratios is stored with, a ratio's own (`decimal, scale 12`, U7 R2). */
export const UNIT_FACTOR_PLACES = 12;

const ONE: ScaledDecimal = { digits: 1n, scale: 0 };

/** `a × b`, exact. */
const multiply = (a: ScaledDecimal, b: ScaledDecimal): ScaledDecimal => ({
  digits: a.digits * b.digits,
  scale: a.scale + b.scale,
});

/**
 * `quantity × factor`, rounded once to `places` decimals. `factor` is how many
 * base units one unit of the quantity holds: 200 for a box of 200 pieces.
 */
export function baseQuantityByFactor(quantity: ScaledDecimal, factor: ScaledDecimal, places: number): ScaledDecimal {
  return divideToPlaces(multiply(quantity, factor), ONE, places);
}

/**
 * `quantity × unitRatio ÷ baseUnitRatio`, rounded once to `places` decimals.
 * Each ratio is U1's (`1 CODE = ratio × BASE` of their one dimension) and
 * greater than zero; the caller has checked that both units have one in the
 * same dimension.
 */
export function baseQuantityByRatio(
  quantity: ScaledDecimal,
  unitRatio: ScaledDecimal,
  baseUnitRatio: ScaledDecimal,
  places: number,
): ScaledDecimal {
  return divideToPlaces(multiply(quantity, unitRatio), baseUnitRatio, places);
}

/**
 * The factor two ratios give, `unitRatio ÷ baseUnitRatio` at
 * {@link UNIT_FACTOR_PLACES} decimals: the value stored to say which factor a
 * conversion used, never the value it multiplies by. `undefined` when it
 * rounds to zero, because a stored factor of 0 would describe no conversion.
 */
export function unitRatioFactor(unitRatio: ScaledDecimal, baseUnitRatio: ScaledDecimal): ScaledDecimal | undefined {
  const factor = divideToPlaces(unitRatio, baseUnitRatio, UNIT_FACTOR_PLACES);
  return factor.digits === 0n ? undefined : factor;
}
