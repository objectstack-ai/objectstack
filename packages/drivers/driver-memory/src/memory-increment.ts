// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The arithmetic of `InMemoryDriver#incrementById`: what the change asks for,
 * and the numbers one stored row would hold after it. The contract is
 * `IDataDriver.incrementById`.
 *
 * Nothing here awaits, and the driver calls it and stores the row in the same
 * turn. That is the whole guard against a second writer in this driver: one
 * process holds the table, and no other call runs between the check and the
 * write.
 *
 * The change is refused in the same words as `driver-sql` refuses it
 * (`assertIncrementChange` there), and the sum is the one the engine judged
 * (`decimalSum` in objectql). Neither package is a dependency of this one.
 */

import type { DriverIncrement, DriverIncrementChange } from '@objectstack/spec/contracts';

const hasOwn = (bag: object, key: string): boolean => Object.prototype.hasOwnProperty.call(bag, key);

/** A change the caller spelled wrong is refused before the store is read: a plain error, for the developer. */
export function assertIncrementChange(object: string, change: DriverIncrementChange): void {
  const wrong = (says: string): never => {
    throw new TypeError(`incrementById('${object}'): ${says}`);
  };
  const entries = Object.entries(change?.increment ?? {});
  if (entries.length === 0) wrong('`increment` names no field.');
  const set = change.set ?? {};
  if (hasOwn(change.increment, 'id') || hasOwn(set, 'id')) wrong('a row keeps its `id`: take it out of the change.');
  for (const [field, { by, min, max }] of entries as Array<[string, DriverIncrement]>) {
    if (typeof by !== 'number' || !Number.isFinite(by) || by === 0) wrong(`\`by\` of '${field}' must be a finite number other than 0.`);
    for (const [name, bound] of [['min', min], ['max', max]] as const) {
      if (bound !== undefined && (typeof bound !== 'number' || !Number.isFinite(bound))) wrong(`\`${name}\` of '${field}' must be a finite number.`);
    }
    if (min !== undefined && max !== undefined && min > max) wrong(`\`min\` of '${field}' is above its \`max\`.`);
    if (hasOwn(set, field)) wrong(`'${field}' is in both \`increment\` and \`set\`.`);
  }
}

/** The decimal places of a number as JavaScript writes it: 2 for 1.25, 7 for 1e-7, 0 for 3. */
function decimalPlaces(value: number): number {
  const [mantissa, exponent = '0'] = String(value).split('e');
  return Math.max(0, (mantissa!.split('.')[1] ?? '').length - Number(exponent));
}

/**
 * `stored + by` as a decimal. The store keeps JavaScript numbers, and the plain
 * sum of 0.3 less 0.1 three times ends below 0. A sum of two decimals has no
 * more places than the longer of the two, so it is rounded to that many.
 * `toFixed` takes 100 at most.
 */
function decimalSum(stored: number, by: number): number {
  const sum = stored + by;
  const places = Math.max(decimalPlaces(stored), decimalPlaces(by));
  return places > 100 ? sum : Number(sum.toFixed(places));
}

/**
 * The new numbers of `row`, or `null` when one of them may not be written: the
 * field is empty, or the sum is outside a bound. A stored value that is no
 * number is refused, as a database refuses to add to text.
 */
export function incrementedNumbers(object: string, row: Record<string, unknown>, increment: DriverIncrementChange['increment']): Record<string, number> | null {
  const numbers: Record<string, number> = {};
  for (const [field, { by, min, max }] of Object.entries(increment) as Array<[string, DriverIncrement]>) {
    const stored = row[field];
    if (stored === null || stored === undefined) return null;
    if (typeof stored !== 'number' || !Number.isFinite(stored)) {
      throw new TypeError(`incrementById('${object}'): the stored value of '${field}' is not a number. Nothing was written.`);
    }
    const sum = decimalSum(stored, by);
    if (!Number.isFinite(sum)) throw new RangeError(`incrementById('${object}'): the result of '${field}' is too large to store. Nothing was written.`);
    if ((min !== undefined && sum < min) || (max !== undefined && sum > max)) return null;
    numbers[field] = sum;
  }
  return numbers;
}
