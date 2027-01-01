// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47111] `==` and `!=` between a date's text and a date, decided by the two
 * values when the comparison runs.
 *
 * A record holds a date as text, and cel-js never finds a text equal to a
 * Timestamp. The rewrites of `cel-engine.ts` put `date(…)` around an operand
 * before the run, so they reach only what names a place in the record
 * (`record.due == today()`). A name a macro binds
 * (`record.rows.exists(r, r.due == today())`) and a date the formula computes
 * (`coalesce(record.due, record.start) == today()`,
 * `record.items[record.n].due == today()`) have no value to look at then. Here
 * the comparison has both values in hand:
 *  - the text of a date or a date-time, as a record stores it, against a Date:
 *    the text is read as a date;
 *  - anything else (text that is no date, blank text, `null`, a number, a list,
 *    text against text): the answer cel-js gives on its own.
 *
 * Nothing is wrapped, so no value faults and the text of the formula does not
 * grow past a limit. The second reading of the compile check carries this
 * comparison too, and its verdict cannot move: `dyn<string>` matches only where an
 * operand has no known type, and such an operand was accepted beside a Timestamp
 * and beside text already. So `"2026-06-20" == today()` is refused as before.
 *
 * [#47316] `in` and the equality of two lists or maps compare their members inside
 * cel-js, where no overload reaches. {@link readMembersAsDates} asks cel-js first;
 * where it finds no equal, the texts that name the very date beside them are
 * exchanged for it and cel-js is asked again. So cel-js still decides everything,
 * lists in lists included, and only that one reading is added.
 *
 * [#47410] `<`, `<=`, `>` and `>=` read a date's text beside a date the same way
 * ({@link registerDateTextOrdering}). cel-js has no answer there but a fault.
 *
 * [#47500] So does `-` ({@link registerDateTextSubtraction}): the answer is the length
 * of time cel-js gives for two dates. No other arithmetic takes two dates.
 */

import type { ASTNode, Environment } from '@marcbachmann/cel-js';

// A global of every host this runs on; the package compiles without the DOM's typings.
declare const console: { warn(message: string): void };

/**
 * Where a date's text beside a date is read as a date. A row that faults is asked
 * again with the next, which is how it answered before (`celEngine.evaluate`):
 * first by a subtraction too (#47500), then by the ordering operators (#47410), then
 * by equality alone, also inside lists and maps (#47316), then only by the operator
 * itself (#47111), then nowhere.
 */
export const DATE_TEXT_REACHES = ['subtraction', 'ordering', 'members', 'operands', 'none'] as const;

/** How the evaluation now running reads a date's text beside a date. */
export interface DateTextReading {
  readonly reach: (typeof DATE_TEXT_REACHES)[number];
  /** Set once an answer depended on {@link reach}: with `none`, a comparison had come out the other way, or faulted. */
  decided: boolean;
  /** True while a list, a map or an `in` is compared: the ones inside it are part of that question. */
  comparing?: boolean;
}

type IsDateText = (text: string) => boolean;

/** The one rule: `text` is a date's, and the date is this one. */
function isTextOf(text: string, date: Date, isDateText: IsDateText): boolean {
  // The time first: it is the cheaper of the two, and most members of a long list fail it.
  return new Date(text.trim()).getTime() === date.getTime() && isDateText(text);
}

/**
 * Register the comparison on an environment that evaluates. `reading` answers for
 * the evaluation now running, none for a run outside one; `isDateText` says which
 * text is a date's.
 */
export function registerDateTextEquality(
  env: Environment, reading: () => DateTextReading | undefined, isDateText: IsDateText,
): Environment {
  // cel-js derives `!=` and the other order of the operands from this one.
  env.registerOperator('dyn<string> == google.protobuf.Timestamp', (text: string, date: Date): boolean => {
    const current = reading();
    if (!current || current.reach === 'none' || !isTextOf(text, date, isDateText)) return false;
    current.decided = true;
    return true;
  });
  // The operator above is the environment's own, so its overloads are too.
  readMembersAsDates(env, reading, isDateText);
  return env;
}

/** The answer of each ordering operator for two moments. */
const ORDERINGS: ReadonlyArray<readonly [operator: string, answer: (a: Date, b: Date) => boolean]> = [
  ['<', (a, b) => a < b], ['<=', (a, b) => a <= b], ['>', (a, b) => a > b], ['>=', (a, b) => a >= b],
];

/** A type as cel-js 8.0 hands it to {@link OverloadSet.findBinaryOverload}: `dyn<string>` unwraps to `string`. */
interface OperandType {
  readonly kind: string;
  readonly unwrappedType: { readonly name: string };
}

const TIMESTAMP = 'google.protobuf.Timestamp';

/** The run cel-js 8.0 hands an overload last: what makes its own faults. */
interface Evaluator {
  createError(code: string, message: string, node: unknown): Error;
}

/** The reaches at which an ordering, and a subtraction, reads a date's text. */
const READS_ORDERINGS: ReadonlySet<DateTextReading['reach']> = new Set(['subtraction', 'ordering']);
const READS_SUBTRACTIONS: ReadonlySet<DateTextReading['reach']> = new Set(['subtraction']);

/**
 * [#47410] `<`, `<=`, `>` and `>=` between a date's text and a date, by the rule of
 * {@link registerDateTextEquality}. cel-js has no overload for the pair and faults.
 * What is no date here (other text, an invalid Date) keeps that fault, so it never
 * passes for an answer. Text beside text is ordered as text, by cel-js.
 */
export function registerDateTextOrdering(
  env: Environment, reading: () => DateTextReading | undefined, isDateText: IsDateText,
): Environment {
  for (const [operator, answer] of ORDERINGS) {
    const overloads = overloadsOf(env, `1 ${operator} 1`);
    if (typeof overloads?.findBinaryOverload !== 'function') {
      warnUnknownOverloads(operator, 'not ordered beside a date where the formula computes it or reads it from a list row');
      continue;
    }
    answerBesideDate(overloads, operator, READS_ORDERINGS, answer, reading, isDateText);
  }
  return env;
}

/**
 * [#47500] `-` between a date's text and a date, in either order, as
 * {@link registerDateTextOrdering} reads the pair. The answer is cel-js's own for the
 * two dates, a length of time. Text minus text stays a fault, as it is for two fields,
 * and so does text beside a length of time.
 */
export function registerDateTextSubtraction(
  env: Environment, reading: () => DateTextReading | undefined, isDateText: IsDateText,
): Environment {
  const overloads = overloadsOf(env, '1 - 1');
  const ofDates = overloads?.declarations.find(
    ({ leftType, rightType }) => leftType?.name === TIMESTAMP && rightType?.name === TIMESTAMP,
  );
  if (typeof overloads?.findBinaryOverload !== 'function' || !ofDates) {
    warnUnknownOverloads('-', 'not subtracted from a date, nor a date from it, where the formula computes it or reads it from a list row');
    return env;
  }
  answerBesideDate(overloads, '-', READS_SUBTRACTIONS, ofDates.handler, reading, isDateText);
  return env;
}

/**
 * True for a length of time, and for a list or a map that holds one at any depth. No
 * field holds one: it is written out as `{}`, and a text or a number column refuses it.
 * So {@link registerDateTextSubtraction} never makes one the whole value of a formula
 * (`celEngine.evaluate`). `cel-js` does not export the class; it names itself.
 */
export function holdsLengthOfTime(value: unknown): boolean {
  if (value === null || typeof value !== 'object' || value instanceof Date) return false;
  if ((value as { [Symbol.toStringTag]?: unknown })[Symbol.toStringTag] === 'google.protobuf.Duration') return true;
  if (Array.isArray(value) || value instanceof Set) return [...value].some(holdsLengthOfTime);
  return [...(entriesOf(value)?.values() ?? [])].some(holdsLengthOfTime);
}

/** Told with the fault a row keeps because of {@link holdsLengthOfTime}. */
export const WHOLE_VALUE_IS_LENGTH_OF_TIME =
  'the whole value is a length of time, which no field holds: count the days with daysBetween(a, b)';

/**
 * Give `operator` an `answer` for a date's text beside a date, at the `reaches`.
 *
 * It answers where cel-js looks for an overload with the two values in hand, and not
 * through `registerOperator`: for these operators, unlike `==`, cel-js lets such an
 * overload match two operands whose types the check knows, and `"2026-06-20" < today()`
 * would be accepted. So the check never meets this, and its verdict cannot move. Like
 * {@link readMembersAsDates}, it lives in the overload sets of this environment alone.
 */
function answerBesideDate(
  overloads: OverloadSet, operator: string, reaches: ReadonlySet<DateTextReading['reach']>,
  answer: (a: Date, b: Date, ast: unknown, evaluator: unknown) => unknown,
  reading: () => DateTextReading | undefined, isDateText: IsDateText,
): void {
  const dateOf = (side: unknown): Date | undefined => {
    const date = side instanceof Date ? side : isDateText(side as string) ? new Date((side as string).trim()) : undefined;
    return date && !Number.isNaN(date.getTime()) ? date : undefined;
  };
  /** `left` and `right` print as cel-js names them in its own fault. */
  const handlerFor = (left: OperandType, right: OperandType): Handler => (a, b, ast, evaluator) => {
    const [first, second] = [dateOf(a), dateOf(b)];
    if (!first || !second) {
      throw (evaluator as Evaluator).createError(
        'no_such_overload', `no such overload: ${String(left)} ${operator} ${String(right)}`, ast,
      );
    }
    const current = reading();
    if (current) current.decided = true;
    return answer(first, second, ast, evaluator);
  };
  const find = overloads.findBinaryOverload!;
  overloads.findBinaryOverload = function findBesideDate(left, right) {
    const found = find.call(this, left, right);
    const reach = reading()?.reach;
    if (found || !reach || !reaches.has(reach) || (left.kind !== 'dyn' && right.kind !== 'dyn')) return found;
    const [a, b] = [left.unwrappedType.name, right.unwrappedType.name];
    return (a === 'string' && b === TIMESTAMP) || (a === TIMESTAMP && b === 'string')
      ? { handler: handlerFor(left, right) } : found;
  };
}

type Handler = (a: unknown, b: unknown, ast: unknown, evaluator: unknown) => unknown;
type Compare = (...operands: Parameters<Handler>) => boolean;

/**
 * An overload as cel-js 8.0 keeps it. Its typings name neither this nor
 * {@link OverloadSet}, so the package takes 8.0.x alone: read both again in its
 * source before that range moves.
 */
interface Overload {
  readonly leftType: { readonly name: string } | null;
  readonly rightType: { readonly kind: string; readonly name: string } | null;
  readonly handler: Compare;
}

/** The overloads of one operator, from which cel-js picks at the check and at the run. */
interface OverloadSet {
  declarations: Overload[];
  add(overload: Overload): void;
  /** The one overload for two operand types, or false. The run asks it where the check knew not both. */
  findBinaryOverload?(left: OperandType, right: OperandType): { readonly handler: Handler } | false;
}

/** The reaches at which a member of a list or a map is read as a date. */
const READS_MEMBERS: ReadonlySet<DateTextReading['reach']> = new Set(['subtraction', 'ordering', 'members']);

/**
 * Give `in` a list, and `==` and `!=` of two lists or two maps, the rule of
 * {@link registerDateTextEquality}. The wrap lives in the overload sets of this
 * environment's registry and not in its list of operators, so a clone that
 * registers an operator of its own would lose it.
 */
function readMembersAsDates(env: Environment, reading: () => DateTextReading | undefined, isDateText: IsDateText): void {
  const wrap = (equal: Compare, equalAsDates: Compare): Compare => (a, b, ast, evaluator) => {
    const current = reading();
    if (!current || !READS_MEMBERS.has(current.reach) || current.comparing) return equal(a, b, ast, evaluator);
    current.comparing = true;
    try {
      if (equal(a, b, ast, evaluator)) return true;
      let found = false;
      // It reads members the first look did not come to. One that cannot be read decides nothing.
      try { found = equalAsDates(a, b, ast, evaluator); } catch { /* the answer above stands */ }
      if (found) current.decided = true;
      return found;
    } finally {
      current.comparing = false;
    }
  };

  /** `equal`, asked again of `a` as it reads beside `b`. */
  const beside = (equal: Compare): Compare => wrap(equal, (a, b, ast, evaluator) => {
    const read = readBeside(a, b, isDateText);
    return read !== undefined && read !== a && equal(read, b, ast, evaluator);
  });

  const reread = (operator: string, kind: string | undefined, compare: Compare): Compare | undefined => {
    if (operator === 'in') {
      // The keys of a map are text or whole numbers: `in` a map stays as it is.
      return kind !== 'list' ? undefined : wrap(compare, (value, list, ast, evaluator) => includesAsDate(
        value, list, isDateText, (read, member) => compare(read, [member], ast, evaluator)));
    }
    if (kind !== 'list' && kind !== 'map') return undefined;
    return operator === '==' ? beside(compare) : not(beside(not(compare)));
  };

  for (const [operator, sample] of [['in', '1 in [1]'], ['==', '1 == 1'], ['!=', '1 != 1']] as const) {
    const overloads = overloadsOf(env, sample);
    if (!overloads) {
      warnUnknownOverloads(operator, 'not found equal to a date inside a list or a map');
      continue;
    }
    const declared = overloads.declarations;
    overloads.declarations = [];
    for (const overload of declared) {
      const handler = reread(operator, overload.rightType?.kind, overload.handler);
      // Through `add`, which also drops what the sample above left in the cache.
      overloads.add(handler ? { ...overload, handler } : overload);
    }
  }
}

/** A later cel-js can keep its overloads otherwise. Every formula then runs, and this rule is missing. */
function warnUnknownOverloads(operator: string, consequence: string): void {
  console.warn(
    `[formula] The installed @marcbachmann/cel-js does not show its overloads of \`${operator}\`, so a date stored as `
    + `text is ${consequence}, and no formula says so. `
    + 'Install the version @objectstack/formula was built with (8.0.x).',
  );
}

const not = (compare: Compare): Compare => (...operands) => !compare(...operands);

/** The overloads the environment picks from for the one operator of `sample`. */
function overloadsOf(env: Environment, sample: string): OverloadSet | undefined {
  const program = env.parse(sample);
  program.check();
  const { candidates } = program.ast as ASTNode & { candidates?: Partial<OverloadSet> };
  return Array.isArray(candidates?.declarations) && typeof candidates.add === 'function'
    && candidates.declarations.every((overload) => typeof overload.handler === 'function')
    ? candidates as OverloadSet : undefined;
}

/** Is a member of `list` equal to `value` once a date's text is read as a date? */
function includesAsDate(
  value: unknown, list: unknown, isDateText: IsDateText, equal: (value: unknown, member: unknown) => boolean,
): boolean {
  // Most lists are of names, keys and numbers: nothing in them is read twice.
  if (value === null || (typeof value !== 'object' && !(typeof value === 'string' && isDateText(value)))) return false;
  for (const member of list as Iterable<unknown>) {
    const read = readBeside(value, member, isDateText);
    if (read !== undefined && read !== value && equal(read, member)) return true;
  }
  return false;
}

/**
 * `a` as it reads beside `b`: where one holds a date and the other the text of that
 * date, `b`'s own value stands in for `a`'s, at every depth of lists and maps. `a`
 * itself when nothing changes, `undefined` when nothing can make the two equal. A
 * `Set` is left as it is.
 */
function readBeside(a: unknown, b: unknown, isDateText: IsDateText): unknown {
  if (typeof a === 'string') {
    if (typeof b === 'string') return a === b ? a : undefined;
    return b instanceof Date && isTextOf(a, b, isDateText) ? b : a;
  }
  if (a instanceof Date) return typeof b === 'string' && isTextOf(b, a, isDateText) ? b : a;
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) return a;
    if (a.length !== b.length) return undefined;
    let read: unknown[] | undefined;
    for (let i = 0; i < a.length; i++) {
      const member = readBeside(a[i], b[i], isDateText);
      if (member === undefined && a[i] !== undefined) return undefined;
      if (member !== a[i]) (read ??= [...a])[i] = member;
    }
    return read ?? a;
  }
  const left = entriesOf(a);
  const right = left && entriesOf(b);
  if (!left || !right) return a;
  if (left.size !== right.size) return undefined;
  let changed = false;
  for (const [key, value] of left) {
    if (!right.has(key)) return undefined;
    const member = readBeside(value, right.get(key), isDateText);
    if (member === undefined && value !== undefined) return undefined;
    if (member === value) continue;
    left.set(key, member);
    changed = true;
  }
  return changed ? left : a;
}

/** The entries of what cel-js reads as a map, in a `Map` of their own. */
function entriesOf(value: unknown): Map<unknown, unknown> | undefined {
  if (value instanceof Map) return new Map(value);
  if (value === null || typeof value !== 'object') return undefined;
  return value.constructor === undefined || value.constructor === Object ? new Map(Object.entries(value)) : undefined;
}
