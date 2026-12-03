// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One option list, one entry per stored value.
 *
 * A record stores an option's `value`; every reader that shows the record
 * (lists, chips, reports, the record validator's membership check) maps the
 * stored value back to its option. Two entries for one value make that map
 * ambiguous: which label, which colour, which `kind`. A shared `picklist`
 * whose options repeat a value has always been refused at registration
 * (`findDuplicatePicklistValue` in `@objectstack/objectql`). A field's inline
 * `options` is the same list, so it takes the same verdict, here at the
 * field's schema door, which every author door parses through: the metadata
 * save (draft or active), publish, `os build` and `os validate`.
 *
 * Values compare by their string form, the form the record validator matches
 * a written value against (`SelectOptionValueSchema` already holds a value to
 * one lowercase spelling, so no case folding is needed).
 */

/** An option entry as the field door sees it before its own shape is judged. */
interface OptionLike {
  value?: unknown;
}

/** The first value two entries of one option list both declare, with both positions. */
export interface RepeatedOptionValue {
  value: string;
  firstIndex: number;
  secondIndex: number;
}

/**
 * The first value an option list declares twice, in list order, or
 * `undefined` when every value is distinct. Entries without a `value` (a
 * shape the option schema refuses on its own) are skipped.
 */
export function findRepeatedOptionValue(options: readonly unknown[]): RepeatedOptionValue | undefined {
  const seen = new Map<string, number>();
  for (let index = 0; index < options.length; index += 1) {
    const option = options[index] as OptionLike | null | undefined;
    if (!option || typeof option !== 'object' || option.value === undefined) continue;
    const value = String(option.value);
    const firstIndex = seen.get(value);
    if (firstIndex !== undefined) return { value, firstIndex, secondIndex: index };
    seen.set(value, index);
  }
  return undefined;
}

/**
 * The refusal for a field whose inline `options` repeat a value. Worded as
 * the shared-picklist refusal is (the list "would carry the value twice",
 * remove it or give the new option a value of its own), so an author meets
 * one rule whichever of the two option sources they wrote.
 */
export function repeatedOptionValueMessage(repeat: RepeatedOptionValue): string {
  return (
    `This field's \`options\` would carry the value '${repeat.value}' twice: it is declared by option `
    + `${repeat.firstIndex} and again by option ${repeat.secondIndex}. A stored value maps back to exactly `
    + 'one option, so a repeated value leaves its label (and colour) ambiguous wherever the record is shown. '
    + 'Remove the repeated value, or give the new option a value of its own.'
  );
}
