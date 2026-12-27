// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The digits an import stores on its number fields, and what a repeated import
 * says of them.
 *
 * A field that declares `precision` and `scale` refuses a value with more
 * digits (`max_precision`, `max_scale`). An imported object without them handed
 * such a value on, PostgreSQL and MySQL rounded it, and the write was answered
 * as saved. A draft keeps the digits beside its definition
 * (`ObjectDraft.digits`): there they are the author's to choose.
 */

import type { IntrospectedColumn, ObjectDraft } from '@objectstack/spec/contracts';

/** The digits a field declares; each absent where the field sets no such limit. */
interface FieldDigits {
  precision?: number;
  scale?: number;
}

/**
 * A drafted object's fields as an import saves them: each number with the
 * digits its column declares. A column that became a lookup holds a key, and
 * gets none.
 */
export function fieldsWithDigits(draft: ObjectDraft): Record<string, { type: string } & FieldDigits> {
  return Object.fromEntries(
    Object.entries(draft.definition.fields as Record<string, { type: string }>).map(([name, field]) => [
      name,
      field.type === 'number' ? { ...field, ...draft.digits?.[name] } : field,
    ]),
  );
}

/**
 * Whether `next` refuses a number that `held` takes: it has fewer decimal
 * places, or fewer digits before the point. A `decimal(12,4)` in place of a
 * `decimal(12,2)` is the second: both have 12 digits, and 1234567890 fits only
 * the first of the two columns.
 */
function narrows(held: FieldDigits, next: FieldDigits): boolean {
  const places = (d: FieldDigits) => d.scale ?? Infinity;
  const whole = (d: FieldDigits) => (d.precision === undefined ? Infinity : d.precision - (d.scale ?? 0));
  return places(next) < places(held) || whole(next) < whole(held);
}

/**
 * What a repeated import says: one review note for each field that takes fewer
 * digits than it did on the object the import replaces. A field that object
 * does not have narrows nothing.
 *
 * @param held      the fields of the object as it was before this import
 * @param saved     the fields this import saves ({@link fieldsWithDigits})
 * @param columns   the remote table's columns
 * @param columnMap the saved binding's: remote column → field, where the names differ
 */
export function newDigitLimits(
  held: Readonly<Record<string, FieldDigits>> | undefined,
  saved: Readonly<Record<string, FieldDigits>>,
  columns: readonly Pick<IntrospectedColumn, 'name' | 'type'>[],
  columnMap: Readonly<Record<string, string>> = {},
): ObjectDraft['review'] {
  return columns.flatMap(({ name: column, type: remoteType }) => {
    const name = Object.prototype.hasOwnProperty.call(columnMap, column) ? columnMap[column]! : column;
    const [before, field] = [held?.[name], saved[name]];
    if (!before || field?.scale === undefined || !narrows(before, field)) return [];
    const places = field.scale === 0 ? 'whole numbers only' : `at most ${field.scale} decimal place${field.scale === 1 ? '' : 's'}`;
    const total = field.precision === undefined ? '' : ` and at most ${field.precision} digits in total`;
    return [{
      column,
      remoteType,
      note: `field '${name}' now takes ${places}${total}, as this column declares. A write with more is refused, not rounded.`,
    }];
  });
}
