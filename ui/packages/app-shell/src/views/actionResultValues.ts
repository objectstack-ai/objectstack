/**
 * How a value of an action's answer is read and tested against its declared
 * format: one set of rules for the result dialog and for its paper and file
 * (objectstack#45170).
 */
import { isRealCalendarDate, type ResultDialogFieldSpec } from '@object-ui/core';

export type FieldFormat = NonNullable<ResultDialogFieldSpec['format']>;
/**
 * A `table` column, as the runner's field spec derives it from the contract's
 * answer-field row (objectstack#34391). Both callers hand the declared row
 * through whole (the result dialog's localized spec spreads each row; the
 * preflight panel's rows are the contract's own), so `columns` arrives as
 * written.
 */
export type AnswerTableColumn = NonNullable<ResultDialogFieldSpec['columns']>[number];

/**
 * The rows of a stored `fields` or `columns` that can be read. A stored action
 * is not parsed again, so either may be anything. What is not a row is passed
 * over here, for a reader that only asks about the answer; the dialog that
 * draws it is what refuses it.
 */
export function readableRows<Row extends object>(rows: readonly Row[] | undefined): Row[] {
  return Array.isArray(rows) ? rows.filter(isPlainObject) as Row[] : [];
}

export function readPath(root: unknown, path: string): unknown {
  if (root == null) return undefined;
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc == null) return undefined;
    return (acc as Record<string, unknown>)[key];
  }, root);
}

/**
 * Whether a present value fits a format the way the contract's renderer
 * contract says (`resultDialog` in `@objectstack/spec`): `qrcode`, `secret`
 * and `text` take a string, `code-list` an array of strings, `datetime` an
 * ISO 8601 instant string ({@link isIsoInstant}), `json` anything. A value
 * that does not fit draws as JSON instead.
 */
export function valueFitsFormat(format: Exclude<FieldFormat, 'table'>, value: unknown): boolean {
  switch (format) {
    case 'qrcode':
    case 'secret':
    case 'text':
      return typeof value === 'string';
    case 'code-list':
      return Array.isArray(value) && value.every((item) => typeof item === 'string');
    case 'json':
      return true;
    case 'datetime':
      return isIsoInstant(value);
  }
}

/**
 * The instant spelling `datetime` takes, exactly as the contract writes it:
 * `YYYY-MM-DDTHH:mm`, then optional `:ss` and fraction, then `Z` or `±hh:mm`
 * (what `Date.prototype.toISOString` answers). Stricter on purpose than the
 * display path's own `ISO_DATETIME_RE` (`@object-ui/core`'s date-display),
 * which also admits a space separator and a value with no zone designator:
 * that pattern sniffs a stored cell value, while this one decides whether an
 * answer is an instant at all, and the contract names the `T` form with a
 * zone only. Hours run 00-23, minutes and seconds 00-59.
 */
const ISO_INSTANT_RE =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/**
 * Whether a value is an ISO 8601 instant the `datetime` format draws
 * (objectstack#39428): a string of {@link ISO_INSTANT_RE}'s shape that also
 * names a real instant. The shape alone admits a day its month does not have
 * (`2026-02-30T10:00:00Z`), which the engine would roll into March, so the
 * date is read back through the display path's own `isRealCalendarDate`, the
 * check its `toDisplayDate` refuses such a day with. The clock and the offset
 * are range-checked by the pattern itself (no hour 24 or 25, no minute 60).
 */
function isIsoInstant(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_INSTANT_RE.exec(value);
  return match !== null && isRealCalendarDate(match[1]);
}

/**
 * The fields an answer draws, each with its value. A field whose path does not
 * resolve is left out: the value is response-shape dependent (e.g.
 * `temporaryPassword` only exists when the server generated one), and a
 * labelled `undefined` row helps nobody.
 */
export function answeredFields(
  fields: readonly ResultDialogFieldSpec[],
  data: unknown,
): Array<{ field: ResultDialogFieldSpec; value: unknown }> {
  return fields
    .map((field) => ({ field, value: field.path === '' ? data : readPath(data, field.path) }))
    .filter(({ field, value }) => field.path === '' || value !== undefined);
}

/** The formats of a value the user must keep now, because the server does not show it again. */
const ONE_TIME_FORMATS: ReadonlySet<FieldFormat> = new Set(['secret', 'qrcode', 'code-list']);

/** Whether an answer draws a value that is shown once, in a field or in a table's column. */
export function holdsOneTimeValue(
  fields: ReadonlyArray<{ field: ResultDialogFieldSpec }>,
  defaultFormat: FieldFormat | undefined,
): boolean {
  return fields.some(({ field }) =>
    [field.format ?? defaultFormat, ...readableRows(field.columns).map((column) => column.format)]
      .some((format) => format !== undefined && ONE_TIME_FORMATS.has(format)));
}

/** A plain object: the only element a column `path` is read in. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One line of JSON text: how `json`, and any value that does not fit its format, draws in a cell. */
export function compactJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
