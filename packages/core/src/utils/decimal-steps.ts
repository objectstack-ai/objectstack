// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47904] The decimal places a number may be found to have, finest last, read
 * by the SQL that SQLite runs (`aggregateCallSql`) and by `decimalTotal`. One
 * table, so both find the same and round to the same double. Not exported from
 * the package.
 *
 * Steps and not every place, because SQLite tries them one by one for each row;
 * a place between two steps takes the finer one. None above 15: a double holds
 * 15 significant digits whatever they are.
 */
export const DECIMAL_STEPS = [0, 2, 3, 4, 5, 6, 8, 10, 12, 15].map((places) => ({ places, scale: Number(`1e${places}`) }));

/** The places of a number with more than the steps know: what the platform's decimal columns hold. */
export const MAX_DECIMAL_PLACES = 30;

/** The scale of such a number: a power of two, which multiplies without rounding. */
export const BINARY_SCALE = 2 ** 200;

/** From here on a double holds no fraction, and SQLite's `round` leaves it as it is. */
export const WHOLE_FROM = 2 ** 52;
