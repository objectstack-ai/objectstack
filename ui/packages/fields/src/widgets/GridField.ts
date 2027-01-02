// A `.ts` file, JSX-free: the widget body that used to be `GridField.tsx` moved
// to `./grid-field/GridFieldWidget.tsx`, and every import of `./GridField.js`
// still lands here (objectstack#36102).
import React from 'react';
import { divideToPlaces, formatScaledDecimal, toScaledDecimal } from '@objectstack/formula';
import { CURRENCY_FRACTION_DIGITS } from '@objectstack/spec/browser-safe';
import type { InlineGridColumn } from '@objectstack/spec/data';
import { evalFieldPredicate, evaluateExpressionDefault, readsOnlyOwnFields, recordFieldsRead, type FieldRulePredicate } from '@object-ui/core';
import { resolveFieldCurrency, currencyFractionDigits } from '../currency.js';
import {
  declaredPickWrites,
  judgePickWrites,
  writesPastLocks,
  type AutofillCurrencyContext,
  type LookupAutofillPair,
  type LookupAutofillPlan,
  type PickTargetLock,
  type PickWrite,
} from './lookupAutofill.js';
import { isEmptyValue, pickMayFill, sameValue } from './pickOverwriteRule.js';
import { fieldHelpText } from '../fieldHelpText.js';
import { decimalSum } from './decimalSum.js';
// Type-only: erased at build, so it adds no edge to the bundle graph. The one
// RUNTIME edge to the widget body is the `import()` in `loadGridFieldWidget`.
import type { GridFieldWidgetProps } from './grid-field/GridFieldWidget.js';

/**
 * GridField / LineItemsField — the public face of the line-item grid, and its
 * pure half.
 *
 * ## Why the widget body is in another file (objectstack#36102)
 *
 * The grid's body (`./grid-field/GridFieldWidget.tsx`, the cells, the column
 * chooser, the row drag, the in-cell panels' host) is the largest field widget
 * in this package, and a record form with line items is the only page that
 * draws it. It used to sit on the console's EAGER `ui-components` line anyway:
 * the package entry imported it lazily for the `grid` field type AND exported
 * it by name, and the package declares `"sideEffects": true`, so the named
 * export was a static edge from the entry that no bundler may drop. This
 * module is what the entry exports instead, so both names keep their meaning
 * and their props:
 *
 *  - `GridField` / `LineItemsField` here render the body through ONE loader,
 *    {@link loadGridFieldWidget}. A mount after the body has loaded renders it
 *    directly, in the same render, with no boundary in between; only a mount
 *    that finds it still loading shows {@link GridFieldLoading} until it
 *    arrives. Each mount decides once, so a row the user is editing is never
 *    remounted by the load finishing.
 *  - {@link preloadGridField} starts that load early. The record forms that
 *    draw line items (`@object-ui/plugin-form`) call it when they mount, and
 *    the two that derive a grid's columns from the child object's schema
 *    (`MasterDetailForm`, `RecordBodyTableEditor`) also wait for it together
 *    with that schema, so their grid never mounts on the placeholder.
 *  - The pure helpers below stay in this file, in the eager chunk, because the
 *    entry exports them by name and they import nothing heavy.
 *
 * ⛔ Never import `./grid-field/GridFieldWidget.js` statically from outside
 * that directory (its tests excepted): a static edge from the eager graph
 * undoes the split, and the console build's chunk-membership check
 * (`PER_CHUNK_MEMBERSHIP_CARVE_OUTS`) is what reports it.
 */

/**
 * One grid column — `@objectstack/spec`'s inline grid column
 * (`InlineGridColumn`, the element of a placing field group's `formColumns`), BY
 * REFERENCE (objectui#11070). The spec declares that shape as the strict
 * mirror of this widget's column, so the widget's type IS the spec's: one
 * declaration, the same one `GridFieldMetadata.columns` and
 * `FormField.columns` (`@object-ui/types`) carry. This widget reads each
 * column by exactly the spec's keys — every key below is one the spec
 * declares, and there is no second spelling of any of them.
 *
 * How the widget reads the keys (the spec's own descriptions say what each
 * MEANS; these are the renderer's notes):
 *
 *  - `name` — the key a column reads and writes on each row object. There is
 *    deliberately no tolerant alias bridging the spelling objectui#3951
 *    retired to this one: a single spelling, enforced at the producer —
 *    AGENTS.md #0.1 (the spec refuses the retired spelling by name).
 *    (Wording note: do not restate that rule as an alternation expression over
 *    the two key names. `column-identity.ratchet.test.ts` (objectui#3104) scans
 *    these files line by line and cannot tell prose from code, so spelling the
 *    shape out here registers as a new dual read and fails the gate.)
 *  - `type` — the cell control and its read/write adapter. `date` /
 *    `datetime` / `time` are three DISTINCT controls, not one
 *    (objectui#3569): `<input type="date">` hands back a bare `YYYY-MM-DD` on
 *    change, so collapsing `datetime` onto it silently DELETED the time
 *    component from the record.
 *  - `prefix` — a symbol shown in a `currency` cell IN PLACE OF the resolved
 *    currency's own symbol. When absent, the cell shows the symbol of the
 *    currency it resolves (objectui#10355); there is no default symbol.
 *  - `defaultHidden` — collapsed into the column chooser, not dropped
 *    (`deriveColumns` sets it beyond the default-visible budget). Required
 *    columns are never default-hidden.
 *  - `visibleWhen` — one CEL predicate for the whole grid, over the header as
 *    `parent` alone. FALSE takes the column out of the grid and out of the
 *    chooser, unless a line holds a value in it (`./columnsInView.ts`).
 *  - `computed` + `expr` — a read-only column recomputed live from sibling
 *    cells, and written back into the row so it persists and any running total
 *    reflects it. Arithmetic (`+ - * / %`, parentheses, numeric literals,
 *    `record.qty` or bare `qty`) by this file's own safe evaluator; any other
 *    expression over the line's own fields by the engine the server stores it
 *    with. One that reads more than the line waits for the save
 *    ({@link AWAITS_SAVE}).
 *  - `scale` — decimal places for a computed `number` result. ⛔ Not read on
 *    a `currency` column (objectui#10783): the resolved currency's CLDR
 *    fraction digits decide both the stored and the shown width
 *    (`currencyWidth`), and the spec refuses `scale` on a column declaring
 *    `type: 'currency'`. A column that takes `currency` from its child field
 *    at render time is reported by `hydrateColumns` in
 *    `@object-ui/plugin-form` instead of being read in silence.
 *  - `autofill` — for a `lookup` column: picking a record copies its fields
 *    into sibling columns of the same name. On unless set `false`.
 *  - `readonlyWhen` / `requiredWhen` — CEL predicates evaluated per row
 *    against the row as `record` plus the header as `parent`. Client-side UX;
 *    a predicate that faults fails open.
 */
export type GridColumn = InlineGridColumn;

type Row = Record<string, any>;

/**
 * What the save does with the child fields of a line, answered by the host that
 * knows who edits. It leaves out a field the person may not write, so a value
 * the grid puts there, and an amount in the total, is one the line does not get
 * (objectstack#45309). Asked by field NAME: a pick and a copy also write fields
 * that have no column.
 */
export interface LineFieldAccess {
  /** May this person write the field: on a `'new'` line the right to create, on a `'stored'` one the right to edit. */
  mayWrite(fieldName: string, line: 'new' | 'stored'): boolean;
  /** Does the server work the field out itself on every write, whoever saves? */
  serverComputes(fieldName: string): boolean;
  /**
   * Does nobody write the field by hand, whatever their rights (`readonly`,
   * `uiReadonly`)? The save leaves it out for everyone, so `mayWrite` is `false`
   * for it too; this says that the person's rights are not the reason.
   */
  lockedForAll?(fieldName: string): boolean;
  /** Does a copy of a line start on the field as a new line does (`clone: false` on the field, objectstack#48461)? */
  leftOutOfCopy?(fieldName: string): boolean;
}

/** Does `line` hold after the save what the grid works out or copies into the field? */
const lineGets = (access: LineFieldAccess | undefined, fieldName: string, line: 'new' | 'stored'): boolean =>
  !access || access.mayWrite(fieldName, line) || access.serverComputes(fieldName);

// ── Safe arithmetic evaluator for computed columns ──────────────────────────
// A tiny recursive-descent parser over `+ - * / %`, parentheses, numeric
// literals and field references (`record.qty` or bare `qty`). Deliberately NOT
// eval()/Function() — only arithmetic, no code execution. Returns a finite
// number, or null when the expression is unparseable or any referenced cell is
// blank/non-numeric (so a computed amount reads "—" until its inputs exist).
type Tok = { t: 'num' | 'id' | 'op' | 'lp' | 'rp'; v: string };

function tokenize(s: string): Tok[] | null {
  const toks: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\n') { i++; continue; }
    if ((c >= '0' && c <= '9') || c === '.') {
      let j = i + 1;
      while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) j++;
      toks.push({ t: 'num', v: s.slice(i, j) }); i = j; continue;
    }
    if (/[a-zA-Z_]/.test(c)) {
      let j = i + 1;
      while (j < s.length && /[a-zA-Z0-9_.]/.test(s[j])) j++;
      toks.push({ t: 'id', v: s.slice(i, j) }); i = j; continue;
    }
    if (c === '+' || c === '-' || c === '*' || c === '/' || c === '%') { toks.push({ t: 'op', v: c }); i++; continue; }
    if (c === '(') { toks.push({ t: 'lp', v: c }); i++; continue; }
    if (c === ')') { toks.push({ t: 'rp', v: c }); i++; continue; }
    return null; // unsupported character → bail (treat as non-computable)
  }
  return toks;
}

/** The cell an identifier names: `quantity` for `record.quantity` / `quantity`. */
const cellOfRef = (id: string): string => (id.startsWith('record.') ? id.slice('record.'.length) : id);

/** Resolve an identifier (`record.quantity` / `quantity`) to a numeric cell. */
function resolveRef(id: string, row: Row): number | null {
  const raw = row?.[cellOfRef(id)];
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Evaluate an arithmetic `expr` against `row`. null when blank/unparseable. */
export function evalArith(expr: string, row: Row): number | null {
  return runArith(expr, (id) => resolveRef(id, row)).value;
}

/**
 * Can a line work `expr` out from its own cells: arithmetic
 * ({@link evalArith}'s) over cells of the row? `false` for a function call, a
 * comparison or a field of a referenced record. A blank cell is not asked here: it is the row's state, not the
 * expression's.
 */
export function isRowArithmetic(expr: string): boolean {
  let ownCells = true;
  const { parsed } = runArith(expr, (id) => {
    if (cellOfRef(id).includes('.')) ownCells = false;
    return 1;
  });
  return parsed && ownCells;
}

/** `parsed`: the whole of `expr` is arithmetic. `value`: its result, null when not, or when a referenced cell is blank. */
function runArith(expr: string, refOf: (id: string) => number | null): { parsed: boolean; value: number | null } {
  const toks = tokenize(expr);
  if (!toks || toks.length === 0) return { parsed: false, value: null };
  let pos = 0;
  let bad = false;
  let blank = false;
  const peek = () => toks[pos];
  const next = () => toks[pos++];

  function factor(): number {
    const tk = peek();
    if (!tk) { bad = true; return NaN; }
    if (tk.t === 'op' && tk.v === '-') { next(); return -factor(); }
    if (tk.t === 'op' && tk.v === '+') { next(); return factor(); }
    if (tk.t === 'num') { next(); return Number(tk.v); }
    if (tk.t === 'id') { next(); const v = refOf(tk.v); if (v === null) { blank = true; return NaN; } return v; }
    if (tk.t === 'lp') {
      next();
      const v = expression();
      const close = next();
      if (!close || close.t !== 'rp') bad = true;
      return v;
    }
    bad = true; return NaN;
  }
  function term(): number {
    let v = factor();
    while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/' || peek().v === '%')) {
      const op = next().v;
      const r = factor();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  }
  function expression(): number {
    let v = term();
    while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = next().v;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  const result = expression();
  const parsed = !bad && pos === toks.length;
  return { parsed, value: parsed && !blank && Number.isFinite(result) ? result : null };
}

/** The id of a line the server already stores (`id`, `_id` or `recordId`), else `undefined`. */
export function lineIdOf(row: Row): unknown {
  return [row.id, row._id, row.recordId].find((v) => v != null && v !== '');
}

/** Is the column drawn until somebody uses the column chooser? */
export function isShownByDefault(c: GridColumn): boolean {
  return !c.defaultHidden || !!c.required;
}

/**
 * The cells a pick in `col` fills by name: every other column that is neither a
 * lookup nor worked out, save the targets of the lookup's declared `pairs`,
 * which have their own source. None where the column opts out
 * (`autofill: false`).
 */
export function sameNamedCopyTargets(
  columns: readonly GridColumn[],
  col: GridColumn,
  pairs?: readonly LookupAutofillPair[],
): string[] {
  if (col.autofill === false) return [];
  return columns
    .filter((c) => c.name !== col.name && !c.computed && c.type !== 'lookup' && !pairs?.some((pair) => pair.target === c.name))
    .map((c) => c.name);
}

/**
 * What the same-named copy writes into the cell `name` on one pick: nothing or
 * one write, by the rule {@link planLookupAutofill} describes. `previous` is
 * what an earlier pick filled, `startedOn` the defaults nobody wrote.
 */
export function sameNamedPickWrites(
  name: string,
  record: unknown,
  row: Readonly<Row> | null | undefined,
  previous: Readonly<Row> | null | undefined,
  startedOn: Readonly<Row> | null | undefined,
): PickWrite[] {
  const value = record && typeof record === 'object' ? (record as Row)[name] : undefined;
  if (value === undefined) return [];
  const held = row?.[name];
  const mayFill = pickMayFill(held, name, previous);
  if (isEmptyValue(value)) return mayFill && !isEmptyValue(held) ? [{ target: name, source: name, value, held }] : [];
  const onItsDefault = !!startedOn && name in startedOn && sameValue(held, startedOn[name]);
  return mayFill || onItsDefault ? [{ target: name, source: name, value, held }] : [];
}

/**
 * Build the row patch for a lookup-cell selection: set the FK column to the
 * chosen record's id, and (unless the column opts out with `autofill: false`)
 * copy any of the record's fields whose names match a sibling column — the
 * catalog-typeahead behaviour (pick a product → its unit_price/description fill
 * in). Skips the lookup column itself and computed columns. Pure + exported so
 * it is unit-testable independent of the picker UI.
 *
 * `declared` carries the child field's `lookupAutofill` pairs, the row being
 * edited and the record the cell held from an earlier pick in this grid. Each
 * pair writes its target under the spec's overwrite rule
 * (`declaredLookupAutofillPatch`), whatever the column's `autofill` says, and
 * a declared target is taken out of the same-named copy, so one target never
 * has two writers on one pick.
 *
 * The same-named copy follows that rule too (`pickMayFill`, objectstack#43252):
 * it fills a cell only while the cell is empty or still holds what an earlier
 * pick filled in, so a value the user typed or the line already stored stays.
 * A field the picked record leaves empty takes an earlier pick's value back
 * out, and changes no other cell. `startedOn` carries the values a line that
 * is not saved yet started on (its fields' defaults): a cell still holding
 * its own was written by nobody, so the copy fills it. `filled` carries what
 * earlier picks left in the line's cells, by cell (`fillsAfterPick`); it then
 * answers for `previous`, which knows one record and so forgets a fill the
 * next pick left standing.
 *
 * `currency` is the pick's cross-currency rule (`crossCurrencyRefusal`): a
 * value it refuses is left out of the patch, the same-named copy and the
 * declared pairs alike, and listed under `withheld` so the grid says why the
 * cell stayed as it was. Every value is judged against the line with all of
 * this pick's writes applied (`judgePickWrites`), so a code the pick copies
 * puts the amount beside it in that code. Without it every value copies as
 * before.
 *
 * `declared.mayWrite` answers whether this person may write the field on the
 * line picked on ({@link LineFieldAccess}). One they may not is never filled, by the copy or by a declared pair, drawn or not: it keeps what it
 * holds (objectstack#44719, objectstack#45309). `declared.isLocked` says the
 * same of a field a `readonlyWhen` rule locks on a stored line
 * ({@link storedLineLock}); a line that is not saved yet has none.
 */
export function planLookupAutofill(
  columns: GridColumn[],
  col: GridColumn,
  record: any,
  declared?: { pairs?: readonly LookupAutofillPair[]; row?: Row; previous?: Row | null; startedOn?: Row | null; filled?: Row; mayWrite?: (fieldName: string) => boolean; isLocked?: PickTargetLock },
  currency?: AutofillCurrencyContext,
): LookupAutofillPlan {
  const writes: PickWrite[] = [];
  const mayWrite = declared?.mayWrite ?? (() => true);
  const filled = declared?.filled;
  const earlierFill = (target: string, source: string) => (filled ? { [source]: filled[target] } : declared?.previous);
  for (const name of sameNamedCopyTargets(columns, col, declared?.pairs)) {
    if (mayWrite(name)) writes.push(...sameNamedPickWrites(name, record, declared?.row, earlierFill(name, name), declared?.startedOn));
  }
  for (const pair of declared?.pairs ?? []) {
    if (!mayWrite(pair.target)) continue;
    writes.push(...declaredPickWrites([pair], record, declared?.row, earlierFill(pair.target, pair.source)));
  }
  const plan = judgePickWrites(writesPastLocks(writes, declared?.isLocked), currency);
  return { patch: { [col.name]: pickedId(col, record), ...plan.patch }, withheld: plan.withheld, ...(plan.copied ? { copied: plan.copied } : {}) };
}

/**
 * The `readonlyWhen` locks of a STORED line for one pick (objectstack#45719):
 * a cell is left alone while its rule holds on the line as stored, or on the
 * line with this pick applied (`recordOf` answers either, as the rules read
 * it): the server drops a locked field on both. The rule is the column's,
 * hidden ones included, else the child field's where the host handed its
 * definition over. A rule that cannot be evaluated locks nothing, as in the
 * cell.
 */
export function storedLineLock(
  columns: readonly GridColumn[],
  columnFields: Readonly<Record<string, unknown>> | undefined,
  recordOf: (picked?: Row) => Record<string, unknown>,
  parent: Record<string, unknown> | undefined,
): PickTargetLock {
  return (target, values) => {
    const rule = columns.find((c) => c.name === target)?.readonlyWhen
      ?? (columnFields?.[target] as { readonlyWhen?: FieldRulePredicate } | undefined)?.readonlyWhen;
    if (rule == null) return false;
    const holds = (record: Record<string, unknown>) =>
      evalFieldPredicate(rule, record, false, undefined, parent ? { parent } : undefined, { context: `readonlyWhen of field '${target}'` });
    return holds(recordOf()) || holds(recordOf(values));
  };
}

/**
 * The cell values a `boolean` / `toggle` field's write is stored as, each with
 * the boolean it stands for: the readings the engine's write normalisation
 * (`BOOLEAN_READINGS` in `@objectstack/objectql`'s record validator) turns into
 * a boolean before it validates a row, compared the same way (SameValueZero).
 * Every other value is no reading, and is left as it is.
 */
export const BOOLEAN_READINGS: ReadonlyMap<unknown, boolean> = new Map<unknown, boolean>([
  ['true', true],
  ['1', true],
  [1, true],
  ['false', false],
  ['0', false],
  [0, false],
]);

/**
 * A column over a `boolean` / `toggle` child field: the `select` column
 * `@object-ui/plugin-form` derives for one, whose two options store the
 * strings `'true'` / `'false'` (`optionsFor` in `deriveMasterDetail.ts`). A
 * grid column carries no field definition, so this option pair is what names
 * the field's type here.
 */
export function isBooleanSelectColumn(c: GridColumn): boolean {
  if (c.type !== 'select' || !Array.isArray(c.options) || c.options.length !== 2) return false;
  const values = new Set(c.options.map((o) => o.value));
  return values.has('true') && values.has('false');
}

/**
 * The row a column's `readonlyWhen` / `requiredWhen` predicate reads as
 * `record`: the row, with each boolean column's cell read as the boolean it
 * stands for. The select cell writes the string `'true'` / `'false'` into the
 * row, so `record.won == true` compared a string and the cell marker showed
 * the wrong state, while the server — which stores and judges the boolean —
 * refused the row. Only the predicate's view changes: the cell still shows,
 * and the row still saves, what the select wrote.
 */
export function ruleRecordOf(booleanColumns: readonly string[], row: Row | undefined): Record<string, unknown> {
  const base: Row = row || {};
  let out: Row | undefined;
  for (const name of booleanColumns) {
    const judged = BOOLEAN_READINGS.get(base[name]);
    if (judged !== undefined) (out ??= { ...base })[name] = judged;
  }
  return out ?? base;
}

/** The columns whose cells a rule reads as yes or no. */
export function booleanColumnsOf(columns: readonly GridColumn[]): string[] {
  return columns.filter((c) => c.type === 'boolean' || isBooleanSelectColumn(c)).map((c) => c.name);
}

/** What the lock of a pick's targets on a line is judged by. */
export interface LineLockContext {
  /** Every column, hidden ones included. */
  readonly columns: readonly GridColumn[];
  readonly columnFields?: Readonly<Record<string, unknown>>;
  readonly booleanColumns: readonly string[];
  /** The lines as the server holds them; a line not among them stands for itself. */
  readonly storedRows?: readonly Row[];
  readonly parent?: Record<string, unknown>;
}

/** {@link storedLineLock} for a pick of `picked` in `lookup` on `line`; `undefined` on a line that is not saved yet. */
export function lineLockAtPick(
  { columns, columnFields, booleanColumns, storedRows, parent }: LineLockContext,
  line: Row,
  lookup: string,
  picked: unknown,
): PickTargetLock | undefined {
  const lineId = lineIdOf(line);
  if (lineId === undefined) return undefined;
  const stored = storedRows?.find((r) => sameValue(lineIdOf(r), lineId)) ?? line;
  return storedLineLock(columns, columnFields, (filledIn) =>
    ruleRecordOf(booleanColumns, filledIn ? { ...line, ...filledIn, [lookup]: picked } : stored), parent);
}

/**
 * The cells a copy of `line` does not take from it, whether or not a column
 * draws them. The copy is a new line, so in a field the save leaves out of a
 * new line ({@link LineFieldAccess}), or whose author keeps it out of copies, it
 * holds what a new line holds there (`startsOn`) (objectstack#44719,
 * objectstack#45309, objectstack#48461).
 */
export function cellsNotCopied(line: Row, access: LineFieldAccess | undefined, startsOn?: Row): Row {
  return Object.fromEntries(
    Object.keys({ ...startsOn, ...line }).filter((name) => access?.leftOutOfCopy?.(name) || !lineGets(access, name, 'new')).map((name) => [name, startsOn?.[name] ?? null]),
  );
}

/**
 * The id `record` is stored under in `col`: the column's `idField` when it
 * names one, else the record's own id. A `value` key is read last, for an
 * authored option, which has no id: on a record it is an ordinary field and
 * must not be stored as the reference (objectstack#43251).
 */
function pickedId(col: GridColumn, record: any): unknown {
  return (col.idField ? record?.[col.idField] : undefined) ?? record?.id ?? record?._id ?? record?.value;
}

/** {@link planLookupAutofill}'s writes alone. */
export function lookupAutofillPatch(
  columns: GridColumn[],
  col: GridColumn,
  record: any,
  declared?: { pairs?: readonly LookupAutofillPair[]; row?: Row; previous?: Row | null },
  currency?: AutofillCurrencyContext,
): Row {
  return planLookupAutofill(columns, col, record, declared, currency).patch;
}

/**
 * The currency a `currency` column is denominated in (objectui#10355).
 *
 * Read through `resolveFieldCurrency` — the one precedence every currency face
 * shares (field `currency` → `currencyConfig.defaultCurrency` → a legacy
 * `defaultCurrency` → the tenant default) — ⛔ never a second copy of it.
 *
 * The field-level legs are handed nothing, deliberately: a grid column
 * declares none of those keys — not `GridColumn`, which is the spec's strict
 * `InlineGridColumnSchema` element by reference, and that schema refuses
 * them — and the column derivation in `@object-ui/plugin-form`
 * copies none of them from the child field. Reading them off the column would
 * add a renderer read that no authored metadata can reach. So the precedence
 * lands on the tenant default, and `undefined` when none is configured: the
 * caller then invents no currency, exactly as `CurrencyCellRenderer` does.
 */
function columnCurrency(tenantCurrency: string | undefined): string | undefined {
  return resolveFieldCurrency(undefined, tenantCurrency);
}

/**
 * The fraction width a `currency` column is shown at (objectui#10355). The
 * value a computed one stores is {@link storedValue}'s: the same digits, except
 * for a code CLDR does not list, which is shown at two decimals and stored whole.
 *
 * 1. The resolved currency's CLDR fraction digits (0 for JPY, 2 for USD, 3 for
 *    KWD), from `currencyFractionDigits`, the helper every currency face
 *    already uses. It replaced the old default of a literal `2`, under which a
 *    yen amount was stored with cents it does not have and a dinar amount lost
 *    its third digit (KWD 3 × 1.2345 stored `3.7`): a currency's decimal places
 *    are the currency's (ruling 乙 on objectstack-ai/objectstack#19910).
 * 2. Otherwise `undefined`: with no minor unit to round to, nothing is
 *    invented.
 *
 * ⛔ The column's own `scale` is not an input (objectui#10783). This read it
 * first, so an authored `scale` beat the minor unit. `@objectstack/spec` 17.5.0
 * refuses that key on a column declaring `type: 'currency'`, with the remedy
 * that the minor unit decides, so a spec-valid typed column never carries one.
 * A column that declares no `type` and hydrates to `currency` still can; its
 * `scale` is reported where the child field is known (`hydrateColumns` in
 * `@object-ui/plugin-form`), not read here.
 */
export function currencyWidth(currency: string | undefined): number | undefined {
  return currency ? currencyFractionDigits(currency) : undefined;
}

/**
 * A computed cell's value as the save stores it.
 *
 * - `currency` — rounded once, half away from zero, to its currency's decimal
 *   places: the server's rule for a stored computed amount
 *   (`stored-currency-rounding.ts` in `@objectstack/objectql`,
 *   objectstack#46822), with the same arithmetic and the same table, so the
 *   value sent is the value stored. With no currency, or a code the table does
 *   not list (a `fixed` business code), it stays as computed; what the cell
 *   shows is {@link currencyWidth}'s. The column's `scale` is not read
 *   (objectui#10783).
 * - every other type — rounded to the column's declared `scale`, as computed
 *   when absent.
 *
 * No clamp to the engine's `toFixed` ceiling: the objectui#10071 one retired at
 * the objectui#9808 SUNSET (objectui#11073), since `@objectstack/spec` 17.5.0
 * refuses a `scale` above 100 at the declaration.
 */
function storedValue(
  value: number,
  c: GridColumn,
  tenantCurrency: string | undefined,
  columnCurrencies?: ColumnCurrencies,
): number {
  if (c.type !== 'currency') return c.scale == null ? value : Number(value.toFixed(c.scale));
  const code = (currencyOfColumn(c, tenantCurrency, columnCurrencies) ?? '').trim();
  const exact = toScaledDecimal(value);
  if (!exact || !Object.prototype.hasOwnProperty.call(CURRENCY_FRACTION_DIGITS, code)) return value;
  return Number(formatScaledDecimal(divideToPlaces(exact, { digits: 1n, scale: 0 }, CURRENCY_FRACTION_DIGITS[code]!)));
}

/**
 * The currencies a host resolved for some of its `currency` columns, by column
 * name: a line amount that follows its header's currency through the
 * `master_detail` (ADR-0144 D2 as amended) is in the header's code, which only
 * the host holding the header record and the child schema can say. A name
 * mapped to `undefined` is a column with no known currency (the header holds
 * no code yet): it shows no symbol, never the tenant's.
 */
export type ColumnCurrencies = Readonly<Record<string, string | undefined>>;

/** `c`'s currency: the host's answer for it when it gave one, else {@link columnCurrency}. */
function currencyOfColumn(
  c: GridColumn,
  tenantCurrency: string | undefined,
  columnCurrencies: ColumnCurrencies | undefined,
): string | undefined {
  return columnCurrencies && Object.prototype.hasOwnProperty.call(columnCurrencies, c.name)
    ? columnCurrencies[c.name]
    : columnCurrency(tenantCurrency);
}

/** The child field definitions behind a grid's columns, by column name (`columnFields`). */
type ColumnFields = Readonly<Record<string, unknown>>;

/**
 * The currency of `c`'s amount on ONE line (objectstack#45940). The host's
 * answer for the column wins. A column whose child field definition the host
 * handed over is in that definition's currency read on the line, as the record
 * form and every list read it: the code a sibling field on the line holds, or
 * none when it holds no code or was not served to this reader. ⛔ Never the
 * tenant's then: it would name a currency the amount is not in. Any other
 * column is in the tenant's.
 */
export function currencyOfCell(
  c: GridColumn,
  line: Row | null | undefined,
  tenantCurrency: string | undefined,
  columnCurrencies: ColumnCurrencies | undefined,
  columnFields: ColumnFields | undefined,
): string | undefined {
  const named = !!columnCurrencies && Object.prototype.hasOwnProperty.call(columnCurrencies, c.name);
  const def = columnFields?.[c.name];
  return !named && def && typeof def === 'object'
    ? resolveFieldCurrency(def as Parameters<typeof resolveFieldCurrency>[0], tenantCurrency, line)
    : currencyOfColumn(c, tenantCurrency, columnCurrencies);
}

/** {@link currencyOfCell} of every `currency` column on one line: what {@link computeRow} rounds that line by. */
export function lineCurrencies(
  columns: readonly GridColumn[],
  line: Row,
  tenantCurrency: string | undefined,
  columnCurrencies: ColumnCurrencies | undefined,
  columnFields: ColumnFields | undefined,
): ColumnCurrencies {
  return Object.fromEntries(
    columns
      .filter((c) => c.type === 'currency')
      .map((c) => [c.name, currencyOfCell(c, line, tenantCurrency, columnCurrencies, columnFields)]),
  );
}

/** The cells `expr` reads. */
const cellsRead = (expr: string): readonly string[] => recordFieldsRead(expr) ?? [];

/** `computed` with each column after the ones its expression reads, whatever order they are listed in. */
function operandsFirst(computed: readonly GridColumn[]): GridColumn[] {
  const byName = new Map(computed.map((c) => [c.name, c]));
  const ordered = new Set<GridColumn>();
  const visit = (c: GridColumn, readers: readonly GridColumn[]) => {
    if (ordered.has(c) || readers.includes(c)) return;
    for (const name of cellsRead(c.expr!)) {
      const operand = byName.get(name);
      if (operand) visit(operand, [...readers, c]);
    }
    ordered.add(c);
  };
  for (const c of computed) visit(c, []);
  return [...ordered];
}

/**
 * objectstack#45360 — the computed cells of a line whose value only the save
 * knows, by name: the expression reads more than the line (a field of a
 * referenced record, today, the user) and what it reads was changed here. Such
 * a cell is blank, so a total over it is short until the save. A symbol key, as
 * {@link UNTOUCHED_NEW_ROW} is: it travels with the line and reaches no payload.
 */
const AWAITS_SAVE: unique symbol = Symbol.for('@object-ui/fields.awaitsSave');

const awaitsSave = (row: Row): readonly string[] => (row as { [AWAITS_SAVE]?: readonly string[] })[AWAITS_SAVE] ?? [];

/** Does a line that counts in the total of `field` hold no amount there before the save? */
export function totalAwaitsSave(rows: Row[], field: string): boolean {
  return Array.isArray(rows) && rows.some((r) => !!r && awaitsSave(r).includes(field) && !holdsNoInput(r));
}

/** The line as the server reads it: a blank cell is `null`, and a number typed as text is a number. */
function asStored(row: Row, columns: readonly GridColumn[]): Row {
  const numeric = new Set(columns.filter((c) => c.type === 'number' || c.type === 'currency').map((c) => c.name));
  return Object.fromEntries(Object.entries(row).map(([name, value]) => {
    if (value === '') return [name, null];
    return [name, typeof value === 'string' && numeric.has(name) && Number.isFinite(Number(value)) ? Number(value) : value];
  }));
}

/** `c`'s value on `row`, `null` where the server stores none; `undefined` when the line alone does not decide it. */
function workedOutCell(c: GridColumn, row: Row, columns: readonly GridColumn[]): unknown {
  const expr = c.expr!;
  if (isRowArithmetic(expr)) return evalArith(expr, row);
  if (!readsOnlyOwnFields(expr)) return undefined;
  const answer = evaluateExpressionDefault({ dialect: 'cel', source: expr }, { fieldType: c.type, record: asStored(row, columns) });
  return answer.status === 'value' ? answer.value : null;
}

/**
 * Recompute every {@link GridColumn.computed} cell in `row` from its sibling
 * inputs, returning a new row. Called after each edit so computed columns and
 * the running total stay live, and so the computed value persists in the batch.
 * `columns` need not be drawn: an amount behind the column chooser or left out
 * of the grid is worked out the same (objectstack#45096).
 *
 * A computed cell whose value the save leaves out ({@link LineFieldAccess})
 * stays as it is, so the line, and every total over it, reads what is stored
 * (objectstack#45309).
 *
 * A cell the line alone does not decide keeps its value while the cells it
 * reads hold what they held in `before`, the line as it was; once one changed,
 * or on a line with no `before`, it is blank and {@link AWAITS_SAVE}.
 *
 * @param tenantCurrency the tenant's default currency (`useLocalization()`),
 *   the resolver's last step for a `currency` column — see
 *   {@link storedValue}.
 */
export function computeRow(
  columns: GridColumn[],
  row: Row,
  tenantCurrency?: string,
  columnCurrencies?: ColumnCurrencies,
  access?: LineFieldAccess,
  before?: Row,
): Row {
  const line = isStoredLine(row) ? 'stored' : 'new';
  const computedCols = columns.filter((c) => c.computed && c.expr && lineGets(access, c.name, line));
  if (computedCols.length === 0) return row;
  const next: Row = { ...row };
  const awaits = new Set(awaitsSave(row));
  for (const c of operandsFirst(computedCols)) {
    const reads = cellsRead(c.expr!);
    const v = workedOutCell(c, next, columns);
    if (v === undefined && before && reads.every((name) => sameValue(before[name] ?? null, next[name] ?? null))) continue;
    if (v === undefined || (v === null && reads.some((name) => awaits.has(name)))) awaits.add(c.name);
    else awaits.delete(c.name);
    next[c.name] = typeof v === 'number' ? storedValue(v, c, tenantCurrency, columnCurrencies) : v ?? null;
  }
  if (awaits.size > 0 || awaitsSave(row).length > 0) Object.assign(next, { [AWAITS_SAVE]: [...awaits] });
  return next;
}

/**
 * Sum a numeric column across rows (ignoring blanks/NaN), exactly
 * ({@link decimalSum}).
 *
 * A line {@link holdsNoInput} is skipped: every host skips that line at save,
 * so counting an amount it holds by default would make the footer total
 * disagree with what is written (objectstack#41424, objectstack#44589).
 */
export function sumColumn(rows: Row[], field: string): number {
  if (!Array.isArray(rows)) return 0;
  return decimalSum(rows.filter((r) => !holdsNoInput(r)).map((r) => Number(r?.[field])));
}

/**
 * {@link sumColumn} for each currency the counted amounts are in, in the order
 * the lines bring them (objectstack#45940): amounts in two currencies have no
 * sum. A line with no amount brings no currency.
 */
export function sumColumnByCurrency(
  rows: Row[],
  field: string,
  currencyOf: (line: Row) => string | undefined,
): Map<string | undefined, number> {
  const lines = new Map<string | undefined, Row[]>();
  for (const line of Array.isArray(rows) ? rows : []) {
    if (holdsNoInput(line) || line[field] == null || line[field] === '') continue;
    const currency = currencyOf(line);
    lines.set(currency, [...(lines.get(currency) ?? []), line]);
  }
  return new Map([...lines].map(([currency, counted]) => [currency, sumColumn(counted, field)]));
}

/**
 * The help text of a grid's columns, by column name (objectstack#35804).
 * Each value is what the record form draws under the same field.
 */
export type ColumnHelp = Readonly<Record<string, string>>;

/**
 * The {@link ColumnHelp} of a child object's fields: each field's help read
 * through {@link fieldHelpText}, the ONE read the record form's help line uses
 * (objectui#12213), so a grid header and the form show the same text. Hand it
 * the child object's definition as the server serves it, the one the record
 * form reads: another package's `objectExtensions.fieldPatches` are already
 * applied there, and the help is in the reader's language. A field with no
 * help is left out.
 */
export function columnHelpByField(fields: Readonly<Record<string, unknown>> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [name, def] of Object.entries(fields)) {
    if (!def || typeof def !== 'object') continue;
    const help = fieldHelpText(def as Parameters<typeof fieldHelpText>[0]);
    if (help) out[name] = help;
  }
  return out;
}

/**
 * objectstack#35816 — marks a line that `Add` started on the host's
 * `newRowValues` and that nobody has edited since. Such a line holds only its
 * defaults, and a host may skip it at save like a blank one; any edit to the
 * line takes the mark off, so a value the user typed counts as input even when
 * it equals the default. A symbol key: `Object.keys`/`Object.entries` and
 * `JSON.stringify` (so every write payload) skip it, while the spread copies a
 * host or a renumbering makes keep it. Set only when the host passes
 * `newRowValues`, so a host that passes none sees rows exactly as before.
 */
export const UNTOUCHED_NEW_ROW: unique symbol = Symbol.for('@object-ui/fields.untouchedNewRow');

/** True for a line `Add` started on its defaults and nobody has edited ({@link UNTOUCHED_NEW_ROW}). */
export function isUntouchedNewRow(row: unknown): boolean {
  return row != null && typeof row === 'object' && (row as Record<symbol, unknown>)[UNTOUCHED_NEW_ROW] === true;
}

/**
 * objectstack#44589 — the cells of a new line whose value the HOST worked out
 * (a computed default), name → that value. A pick reads such a cell as empty
 * while it still holds that value, so it fills over it; a cell the pick fills
 * leaves the map. A symbol key, as {@link UNTOUCHED_NEW_ROW} is: it travels with
 * the line and reaches no write payload.
 */
export const HOST_FILLED_CELLS: unique symbol = Symbol.for('@object-ui/fields.hostFilledCells');

const ROW_ID_KEYS: ReadonlySet<string> = new Set(['id', '_id', 'recordId']);

const isStoredLine = (row: object): boolean =>
  Object.entries(row).some(([name, value]) => ROW_ID_KEYS.has(name) && value != null && value !== '');

/**
 * The {@link HOST_FILLED_CELLS} of a line that still hold the value the host
 * gave them. None on a stored line (one with an id): its values are the
 * record's, whoever filled them first.
 */
export function hostFilledCells(row: unknown): Record<string, unknown> {
  const cells = row != null && typeof row === 'object' && !isStoredLine(row) ? (row as Record<symbol, unknown>)[HOST_FILLED_CELLS] : undefined;
  if (!cells || typeof cells !== 'object') return {};
  return Object.fromEntries(Object.entries(cells).filter(([name, value]) => sameValue((row as Row)[name], value)));
}

/**
 * objectstack#44589 — the names of a line's computed columns, noted by a host
 * that fills cells. Such a column is worked out from the others, so what it
 * holds is never input: over form-filled cells alone it would make a line
 * nobody wrote count as written. A symbol key, as {@link HOST_FILLED_CELLS} is.
 */
export const COMPUTED_CELLS: unique symbol = Symbol.for('@object-ui/fields.computedCells');

/**
 * Does this line hold nothing a person gave it? The ONE answer the save (which
 * writes no such line) and every total over the lines read. True for a line
 * still on its defaults ({@link isUntouchedNewRow}), and for one whose every
 * cell is blank, once the ids, the parent reference (`relationshipField`), the
 * host-filled cells ({@link hostFilledCells}) and the noted computed columns
 * ({@link COMPUTED_CELLS}) are set aside. A stored line sets no cell aside.
 */
export function holdsNoInput(row: unknown, relationshipField?: string): boolean {
  if (row == null || typeof row !== 'object' || isUntouchedNewRow(row)) return true;
  const hostFilled = hostFilledCells(row);
  const computed = isStoredLine(row) ? [] : (row as { [COMPUTED_CELLS]?: readonly string[] })[COMPUTED_CELLS] ?? [];
  return Object.entries(row).every(
    ([name, value]) =>
      name === relationshipField || ROW_ID_KEYS.has(name) || name in hostFilled || computed.includes(name) ||
      value === null || value === undefined || value === '',
  );
}

type GridFieldWidgetModule = typeof import('./grid-field/GridFieldWidget.js');

/** The loaded body, once {@link loadGridFieldWidget} has resolved. */
let gridFieldWidgetModule: GridFieldWidgetModule | undefined;
let gridFieldWidgetLoad: Promise<GridFieldWidgetModule> | undefined;

/**
 * The ONE loader of the grid's body: the face below and {@link
 * preloadGridField} go through it (and the `grid` form-field loader in
 * `../index.tsx` reaches it through the face), so the body is requested once
 * and a mount after any of them has resolved renders without a boundary. A
 * failed load is forgotten, so the next caller asks again rather than
 * inheriting the failure.
 */
export function loadGridFieldWidget(): Promise<GridFieldWidgetModule> {
  gridFieldWidgetLoad ??= import('./grid-field/GridFieldWidget.js').then(
    (loaded) => {
      gridFieldWidgetModule = loaded;
      return loaded;
    },
    (error: unknown) => {
      gridFieldWidgetLoad = undefined;
      throw error;
    },
  );
  return gridFieldWidgetLoad;
}

/**
 * Start loading the line-item grid's body ahead of its first render. Call it
 * where a form that may draw line items mounts; idempotent. The promise
 * settles once the body has loaded, so a caller that must render in the same
 * tick (a test at module scope) can await it. ⛔ It never rejects, so a caller
 * may drop it: a failed preload is reported by the grid's own render, which
 * asks again and hands a second failure to the nearest error boundary, where
 * it can be seen.
 */
export function preloadGridField(): Promise<void> {
  return loadGridFieldWidget().then(
    () => undefined,
    () => undefined,
  );
}

/**
 * What a grid mounted before its body arrived shows meanwhile: a box of the
 * grid's header height, marked busy, so the form does not jump when the table
 * replaces it.
 */
function GridFieldLoading(): React.ReactElement {
  return React.createElement('div', {
    className: 'min-h-10 w-full rounded-md border border-dashed',
    'aria-busy': 'true',
    'data-testid': 'grid-field-loading',
  });
}

/**
 * The `grid` field widget and the master-detail subform's child grid. Same
 * props as the body, see `GridFieldWidgetProps`.
 */
export function GridField(props: GridFieldWidgetProps): React.ReactElement {
  // Decided once per mount: switching from the loading face to the direct
  // render when the load finishes would remount the body and drop the focused
  // cell.
  const [loadedAtMount] = React.useState(() => gridFieldWidgetModule);
  if (loadedAtMount) {
    const { GridFieldWidget } = loadedAtMount;
    return React.createElement(GridFieldWidget, props);
  }
  return React.createElement(GridFieldOnceLoaded, props);
}

type GridFieldLoadOutcome =
  | { readonly loaded: GridFieldWidgetModule }
  | { readonly failed: unknown };

/**
 * A grid mounted before its body arrived: {@link GridFieldLoading} until the
 * body loads, then the body. Each COMMITTED mount asks the loader once, from an
 * effect, and a failed load is thrown from the next render to the nearest
 * error boundary. Not `React.lazy`: a lazy component keeps its first outcome
 * for good, a rejection included, so a later mount would rethrow that failure
 * until the page is reloaded. A render React discards before it commits runs
 * no effect, so it requests nothing, and the loader forgets a failure, so the
 * next mount (an error boundary's reset, a reopened form) loads again.
 */
function GridFieldOnceLoaded(props: GridFieldWidgetProps): React.ReactElement {
  const [outcome, setOutcome] = React.useState<GridFieldLoadOutcome | undefined>(undefined);
  React.useEffect(() => {
    let mounted = true;
    loadGridFieldWidget().then(
      (loaded) => {
        if (mounted) setOutcome({ loaded });
      },
      (failed: unknown) => {
        if (mounted) setOutcome({ failed });
      },
    );
    return () => {
      mounted = false;
    };
  }, []);
  if (!outcome) return React.createElement(GridFieldLoading);
  if ('failed' in outcome) throw outcome.failed;
  return React.createElement(outcome.loaded.GridFieldWidget, props);
}

/** Semantic alias — the master-detail subform's child grid. */
export const LineItemsField = GridField;
