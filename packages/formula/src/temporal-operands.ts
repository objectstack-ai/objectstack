// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46195] An operator handed a date, a moment or a length of time beside an
 * operand it has no overload for, whatever the row holds:
 * `now() - record.created_at < now()` (a length of time ordered against a
 * moment), `record.start_at + record.end_at > 5` (two dates added, the sum
 * ordered against a number).
 *
 * The checks in `cel-engine.ts` judge a date against a NUMBER
 * (`firstTypeMismatch`) and arithmetic on a date field's TEXT
 * (`firstDateTextVerdict`). Neither reads the shapes above. The Timestamp
 * typing faults on them, but on two types of which none is a number or a text,
 * so its verdict was dropped as another check's; the date-text typing faults on
 * an ordering, or reads the sum as text, and answers for arithmetic only. This
 * one is asked after both, and only about a source they pass.
 *
 * It aims to refuse only an operator that no row evaluates. A date field
 * reaches the evaluator as its text from every SQL driver, and as a JS `Date` from a
 * server-side writer or a MongoDB read, so the operator must fault with the
 * field typed as each:
 *  - as text (the `text` typing, where a call resolves on the text as it does
 *    at run time): the first operator the check faults on;
 *  - as a Timestamp: the same operator, on a moment or a length of time.
 * An operand the check cannot type (`dyn`: a lookup, a select, a text or a
 * formula field, a flow variable, `cond ? now() : null`) faults neither, so it
 * is accepted, and so is one it types a map or a list: a flow's `event` or
 * `result` is typed a map whatever the run binds there. Two numbers are not
 * judged either: this typing lacks the runtime's `int` beside `double`.
 * Equality is never judged: the checks of `cel-engine.ts` leave it alone too,
 * and a row that holds a `Date` answers it.
 */

import {
  buildTypedEnv,
  DATE_CEL_TYPES,
  offendingField,
  offendingRecordRead,
  rewriteIndexedHas,
  rewriteNullableTernary,
  UNSOUND_OVERLOAD_RE,
  type CelAstNode,
  type FieldCelType,
} from './cel-engine';
import { printCel } from './cel-printer';

/** The operator {@link firstTemporalOperandMismatch} found, and what it was handed. */
export interface TemporalOperandMismatch {
  readonly operator: string;
  /** The operand types as the evaluator names them on a row that holds the date's text: `string > int`. */
  readonly operands: string;
  /** The date field read at the operator, else the first one in the source. */
  readonly field: string | null;
  /** Set where `field` is read as `record.<field>` / `previous.<field>`. */
  readonly root?: 'record' | 'previous';
  /** Set where the operator joins a label to a number: the number, as written. */
  readonly joins?: string;
}

/** What each field of the object holds, as far as this check tells them apart. */
export type TemporalFieldKinds = Readonly<Record<string, 'date' | 'number' | 'other'>>;

type Types = Readonly<Record<string, FieldCelType>>;

interface CheckResult {
  valid?: boolean;
  type?: unknown;
  error?: { message?: string; node?: { start?: unknown; end?: unknown } };
}

/** The operators whose text overloads against a Timestamp exist only for a date field's text ({@link joinedTextAgainstMoment}). */
const TEXT_AGAINST_MOMENT_OPS: ReadonlySet<string> = new Set(['<', '<=', '>', '>=', '-']);

/** The operand types this check judges; two numbers it does not ({@link judged}). */
const NUMBERS: ReadonlySet<string> = new Set(['int', 'uint', 'double']);
const JUDGED_TYPES: ReadonlySet<string> = new Set([...NUMBERS, ...DATE_CEL_TYPES, 'string', 'bool', 'null']);

const judged = (left: string, right: string): boolean =>
  JUDGED_TYPES.has(left) && JUDGED_TYPES.has(right) && !(NUMBERS.has(left) && NUMBERS.has(right));

/** Whether a `+` operand is a text the author composes (`'Due ' + record.due`), not a sum of dates. */
function isLabel(node: unknown): boolean {
  const { op, args } = node as CelAstNode;
  if (op === '+' && Array.isArray(args)) return args.some(isLabel);
  return op === 'value' && typeof args === 'string';
}

/**
 * `node` as its author wrote it in `parsed`. A node's position leaves out a
 * bracket at its edge (`(a + 1.0) * 2.0` starts at `a`), so the cut grows over
 * the brackets beside it until it reads as this node; else the node is printed.
 */
function asWritten(node: unknown, parsed: string, env: ReturnType<typeof buildTypedEnv>): string {
  const printed = printCel(node);
  const { start, end } = node as { start?: unknown; end?: unknown };
  if (typeof start !== 'number' || typeof end !== 'number') return printed;
  const before = /[(\s]*$/.exec(parsed.slice(0, start))![0].length;
  const after = /^[)\s]*/.exec(parsed.slice(end))![0].length;
  for (let left = 0; left <= before; left += 1) {
    for (let right = 0; right <= after; right += 1) {
      const cut = parsed.slice(start - left, end + right);
      try {
        if (printCel(env.parse(cut).ast) === printed) return cut.trim();
      } catch { /* a bracket is still open: grow the cut */ }
      if (left + right > 16) return printed;
    }
  }
  return printed;
}

/** The number `+` cannot join to a label, as written, or `undefined` where this is no such pair. */
function joinedToLabel(
  node: CelAstNode,
  operands: string,
  parsed: string,
  env: ReturnType<typeof buildTypedEnv>,
): string | undefined {
  const args = node.args;
  if (node.op !== '+' || !Array.isArray(args) || args.length !== 2) return undefined;
  const [left, , right] = operands.split(' ');
  const text = left === 'string' && NUMBERS.has(right) ? 0 : right === 'string' && NUMBERS.has(left) ? 1 : -1;
  if (text < 0 || !isLabel(args[text])) return undefined;
  return asWritten(args[1 - text], parsed, env);
}

/** One node of a parsed expression, checked on its own in `env`. */
function checkNode(env: ReturnType<typeof buildTypedEnv>, node: unknown): CheckResult | undefined {
  return env.parse(printCel(node)).check?.() as CheckResult | undefined;
}

const ARITHMETIC_OPS: ReadonlySet<string> = new Set(['+', '-', '*', '/', '%']);

/** Whether `root` holds arithmetic over an operand of no known type, or one the checker never reached. */
function holdsUntypedArithmetic(root: unknown): boolean {
  if (root === null || typeof root !== 'object') return false;
  if (Array.isArray(root)) return root.some(holdsUntypedArithmetic);
  const { op, args } = root as CelAstNode;
  if (ARITHMETIC_OPS.has(op) && Array.isArray(args) && args.length === 2
    && args.some((arg) => (arg as { checkedType?: { hasDynType?: boolean } }).checkedType?.hasDynType !== false)) return true;
  return holdsUntypedArithmetic(args);
}

/**
 * Whether an operand of `node` has a type the checker only guessed. Handed one
 * operand of no known type, it takes the first overload that fits the other:
 * it types `cutoff + duration('1h')` a Duration, and a `cutoff` that holds a
 * moment makes it one, which orders against a date. Such an operator is
 * accepted. In a macro body the variable's type comes from the list, so there
 * the whole source is asked. `ast` is the checked source `node` is part of.
 */
function operandTypeGuessed(node: CelAstNode, ast: unknown): boolean {
  const inMacro = (at: unknown, macro: boolean): boolean => {
    if (at === node) return macro;
    if (at === null || typeof at !== 'object') return false;
    if (Array.isArray(at)) return at.some((child) => inMacro(child, macro));
    const { op, args } = at as CelAstNode;
    return inMacro(args, macro || op === 'rcall');
  };
  return holdsUntypedArithmetic(inMacro(ast, false) ? ast : node.args);
}

/** `node` with its first `? :` replaced by each of the branches, or `null` where it holds none. */
function branchesOf(node: unknown): [unknown, unknown] | null {
  if (node === null || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      const pair = branchesOf(node[i]);
      if (pair) return pair.map((one) => node.map((v, at) => (at === i ? one : v))) as [unknown, unknown];
    }
    return null;
  }
  const { op, args } = node as CelAstNode;
  if (op === '?:' && Array.isArray(args)) return [args[1], args[2]];
  const pair = branchesOf(args);
  return pair && (pair.map((one) => ({ ...(node as CelAstNode), args: one })) as [unknown, unknown]);
}

/**
 * Whether `node` faults on a moment or a length of time with its date fields
 * typed as Timestamps too: checked alone, or as the first fault of the whole
 * `parsed` source, which is where a macro's variable has a type. A `? :` in an
 * operand, at any depth, must fault in both its branches: a row takes one of
 * them, and a sum of dates in the other says nothing about it. `budget` bounds
 * the splits; an operator that needs more is accepted.
 *
 * `timestamp()` faults over a `Date`, but its field can hold text on a row
 * where another holds a `Date` (a server-side write of one field), and there
 * `(timestamp(record.a) - now()) + record.b` evaluates. So it is typed as a
 * moment here, on a clone: a built env is shared and takes no declaration.
 */
function faultsOnMoments(sharedEnv: ReturnType<typeof buildTypedEnv>, node: unknown, parsed: string, budget = { left: 64 }): boolean {
  const branches = branchesOf(node);
  if (branches) {
    budget.left -= 1;
    return budget.left > 0 && branches.every((branch) => faultsOnMoments(sharedEnv, branch, parsed, budget));
  }
  const timestampEnv = sharedEnv.clone()
    .registerFunction('timestamp(google.protobuf.Timestamp): google.protobuf.Timestamp', (moment: unknown) => moment);
  const onMoment = (r: CheckResult | undefined): boolean => {
    const m = r?.valid === false ? UNSOUND_OVERLOAD_RE.exec(r.error?.message ?? '') : null;
    return m !== null && (DATE_CEL_TYPES.has(m[1]) || DATE_CEL_TYPES.has(m[3]));
  };
  if (onMoment(checkNode(timestampEnv, node))) return true;
  const whole = timestampEnv.parse(parsed).check?.() as CheckResult | undefined;
  const [at, here] = [whole?.error?.node, node as { start?: unknown; end?: unknown }];
  return onMoment(whole) && typeof here.start === 'number' && at?.start === here.start && at?.end === here.end;
}

/**
 * Two date fields joined by `+`, against a moment: `record.start_at +
 * record.end_at < now()`. The `text` typing declares text against a Timestamp,
 * since the evaluator reads a date field's text as its instant there. It does
 * so for a field read, never for a text it computed, so a `+` faults on every
 * row and the check passes it. With the fields typed as Timestamps it faults
 * too: two moments never add, and a text is no moment. Returns the operator's node.
 */
function joinedTextAgainstMoment(
  ast: unknown,
  textEnv: ReturnType<typeof buildTypedEnv>,
): { node: CelAstNode; operands: string } | null {
  const isSum = (node: unknown): boolean => (node as CelAstNode | null)?.op === '+';
  const typeOf = (node: unknown): unknown => {
    const r = checkNode(textEnv, node);
    return r && r.valid !== false ? r.type : undefined;
  };
  let found: { node: CelAstNode; operands: string } | null = null;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach(visit); return; }
    const node = v as CelAstNode;
    const args = node.args;
    if (TEXT_AGAINST_MOMENT_OPS.has(node.op) && Array.isArray(args) && args.length === 2 && args.some(isSum)) {
      const [left, right] = args.map(typeOf);
      const moment = 'google.protobuf.Timestamp';
      if (
        ((isSum(args[0]) && left === 'string' && right === moment) || (isSum(args[1]) && right === 'string' && left === moment))
        && !operandTypeGuessed(node, ast)
      ) {
        found = { node, operands: `${String(left)} ${node.op} ${String(right)}` };
        return;
      }
    }
    visit(args);
  };
  visit(ast);
  return found;
}

/**
 * The first operator in `source` that faults on its date, moment or duration
 * operand on every row, or `null`.
 *
 * `fields` are the fields the scope reads by name. A number field is typed
 * only once the source checks clean without it, as `double` and then as `int`,
 * for the reason `dateNumberFieldOrdering` (`validate.ts`) gives: a branch
 * pair can unify with one and not the other. `recordRoots` (flattened scope)
 * are the fields `record.<field>` / `previous.<field>` read, where a flow
 * variable can shadow the bare name.
 */
export function firstTemporalOperandMismatch(
  source: string,
  fields: TemporalFieldKinds,
  scope: 'record' | 'flattened',
  recordRoots?: TemporalFieldKinds,
): TemporalOperandMismatch | null {
  const reads = (kind: 'date' | 'number'): boolean => [fields, recordRoots ?? {}].some((of) =>
    Object.entries(of).some(([name, k]) => k === kind && source.includes(name)));
  if (!reads('date')) return null;
  const typed = (of: TemporalFieldKinds, number: FieldCelType): Types => Object.fromEntries(
    Object.entries(of).map(([name, kind]): [string, FieldCelType] =>
      [name, kind === 'date' ? 'timestamp' : kind === 'number' ? number : 'dyn']),
  );
  try {
    const parsed = rewriteNullableTernary(rewriteIndexedHas(source), source);
    const envOf = (types: Types, roots: Types | undefined, temporal: 'text' | 'timestamp') =>
      buildTypedEnv(types, scope, temporal, roots, true);
    const found = (types: Types, roots: Types | undefined, operands: string, node: { start?: unknown; end?: unknown }) => {
      const span = parsed === source && typeof node.start === 'number' && typeof node.end === 'number'
        ? { start: node.start, end: node.end }
        : undefined;
      const operator = operands.split(' ')[1];
      const joins = joinedToLabel(node as CelAstNode, operands, parsed, envOf(types, roots, 'text'));
      const what = { operator, operands, ...(joins !== undefined ? { joins } : {}) };
      const rootTypes = scope === 'record' ? types : roots;
      const root = rootTypes ? offendingRecordRead(source, rootTypes, 'timestamp', true, span) : null;
      return root
        ? { ...what, field: root.field, root: root.root }
        : { ...what, field: offendingField(source, types, 'timestamp', scope, span) };
    };
    for (const number of reads('number') ? (['dyn', 'double', 'int'] as const) : (['dyn'] as const)) {
      const types = typed(fields, number);
      const roots = recordRoots ? typed(recordRoots, number) : undefined;
      const env = (temporal: 'text' | 'timestamp') => envOf(types, roots, temporal);
      const program = env('text').parse(parsed);
      const result = program.check?.() as CheckResult | undefined;
      const m = result?.valid === false ? UNSOUND_OVERLOAD_RE.exec(result.error?.message ?? '') : null;
      const node = result?.error?.node;
      if (m && node && judged(m[1], m[3])) {
        if (!operandTypeGuessed(node as CelAstNode, program.ast) && faultsOnMoments(env('timestamp'), node, parsed)) return found(types, roots, `${m[1]} ${m[2]} ${m[3]}`, node);
      }
      if (number === 'dyn' && source.includes('+')) {
        const joined = joinedTextAgainstMoment(program.ast, env('text'));
        if (joined) return found(types, roots, joined.operands, joined.node as { start?: unknown; end?: unknown });
      }
    }
    return null;
  } catch {
    // A parse fault is the syntax check's to report (`celEngine.compile`).
    return null;
  }
}

/** What an operand type is, in the words of a person who writes the expression. */
const OPERAND_WORDS: Readonly<Record<string, string>> = {
  'google.protobuf.Timestamp': 'a moment in time',
  'google.protobuf.Duration': 'a length of time',
  string: 'text',
  bool: 'a boolean',
  int: 'a number',
  uint: 'a number',
  double: 'a number',
};

/**
 * What is wrong, as the refusal's first sentence: the operand types the
 * evaluator names, then the same in words. A date field that reaches the
 * operator as text says so, since the author wrote a date.
 */
export function temporalOperandHead(found: TemporalOperandMismatch): string {
  const [left, right] = found.operands.split(` ${found.operator} `);
  const words = (type: string): string => OPERAND_WORDS[type] ?? `\`${type}\``;
  const text = found.joins !== undefined ? ' `+` joins a text to a text only.' : left === 'string' || right === 'string'
    ? ' The runtime holds a date field as its text (`YYYY-MM-DD`; a datetime as its ISO-8601 instant), and `+` over ' +
      'such text joins it, so two dates are never added.'
    : '';
  return `date operands that do not fit \`${found.operands}\` — \`${found.operator}\` is handed ${words(left)} and ` +
    `${words(right)}, and CEL has no such operation.${text} `;
}

/**
 * The spellings that work, over the author's own field (or, in a label, the author's own number). Each checks clean and
 * evaluates as written, over a `date` and a `datetime` field alike.
 */
export function temporalOperandUse(reference: string, joins?: string): string {
  if (joins !== undefined) return `Write the number as text: \`string(${joins})\`.`;
  return `Compare a length of time with a length of time (\`now() - ${reference} > duration('24h')\`: more than 24 ` +
    `hours after \`${reference}\`), count whole days (\`daysBetween(${reference}, today()) > 1\`), or compare a date ` +
    `with a date (\`${reference} < addDays(now(), -1)\`: earlier than one day ago).`;
}
