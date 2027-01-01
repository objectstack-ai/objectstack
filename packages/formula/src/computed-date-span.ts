// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47562] A formula whose whole value is one date minus another, where the formula computes one of
 * them: `today() - coalesce(record.due, record.start)`.
 *
 * `firstDateTextVerdict` (`cel-engine.ts`) judges `today() - record.start` by the type cel-js gives
 * it, a length of time, which no field holds. cel-js gives no type to what `coalesce` answers, nor to
 * a `? :` with a `null` in it, so the same subtraction over one of these had none either and was
 * accepted. Here the kind of such an operand is read off what it is computed from.
 *
 * No row gets a value from what this finds: a date and a date make a length of time, two date texts
 * fault, and so does an empty date. An operand that could be anything else has no kind and is
 * accepted: `today() - record.code` can be a moment, where `code` holds a length of time. And only
 * the whole value is judged. Inside a comparison or under `.getHours()` the same length of time
 * answers.
 */

import type { CelAstNode } from './cel-engine';

/** `text`: a date field's text. `date`: that or a moment. `span`: a length of time. Each can be empty. */
type Kind = 'text' | 'date' | 'span' | 'null' | { readonly listOf: Kind | undefined };
type Names = ReadonlyMap<string, Kind | undefined>;

/** How cel-js 8.0 keeps what its check found on a node. */
interface CheckedType {
  readonly name: string;
  readonly kind?: string;
  readonly hasDynType?: boolean;
  readonly valueType?: CheckedType;
}
type CheckedNode = CelAstNode & { readonly checkedType?: CheckedType };

const isNode = (v: unknown): v is CheckedNode => v !== null && typeof v === 'object' && 'op' in v;
const isDate = (kind: Kind | undefined): boolean => kind === 'text' || kind === 'date';

/** The one kind that covers both, or none. */
function join(a: Kind | undefined, b: Kind | undefined): Kind | undefined {
  if (a === b || b === 'null') return a;
  if (a === 'null') return b;
  if (isDate(a) && isDate(b)) return 'date';
  return typeof a === 'object' && typeof b === 'object' ? { listOf: join(a.listOf, b.listOf) } : undefined;
}
const joined = (kinds: readonly (Kind | undefined)[]): Kind | undefined =>
  kinds.length === 0 ? undefined : kinds.reduce(join);

/** What `node` holds on every row that computes it; `dateText` is the type the check gives a date field. */
function kindOf(node: unknown, names: Names, dateText: string): Kind | undefined {
  if (!isNode(node)) return undefined;
  const of = (child: unknown, scope = names): Kind | undefined => kindOf(child, scope, dateText);
  const args = node.args as readonly unknown[];
  switch (node.op as string) {
    case 'id':
      if (names.has(node.args as string)) return names.get(node.args as string);
      break;
    case '?:':
      return join(of(args[1]), of(args[2]));
    case 'list':
      return { listOf: joined(args.map((member) => of(member))) };
    case '[]': {
      const list = of(args[0]);
      if (typeof list === 'object') return list.listOf;
      break;
    }
    case 'call':
      // `dyn(x)` is `x`, and what `rewriteNullableTernary` puts around a value beside `null`.
      if (args[0] === 'coalesce' || args[0] === 'dyn') return joined((args[1] as unknown[]).map((arg) => of(arg)));
      break;
    case 'rcall': {
      const [method, receiver, [variable, ...rest]] = args as [string, unknown, unknown[]];
      if (!isNode(variable) || (variable.op as string) !== 'id') break;
      const name = variable.args as unknown as string;
      const bound = (kind: Kind | undefined): Names => new Map([...names, [name, kind]]);
      if (method === 'bind' && isNode(receiver) && (receiver.args as unknown) === 'cel') return of(rest[1], bound(of(rest[0])));
      const list = method === 'map' || method === 'filter' ? of(receiver) : undefined;
      if (typeof list !== 'object') break;
      if (method === 'filter') return list;
      return { listOf: rest.length === 1 ? of(rest[0], bound(list.listOf)) : undefined };
    }
    case '+':
    case '-': {
      const [left, right] = [of(args[0]), of(args[1])];
      if ((node.op as string) === '-' && isDate(left) && isDate(right)) return 'span';
      if (left === 'span' && right === 'span') return 'span';
      // Beside an operand it has no type for, the check only guesses what the operator makes.
      if (args.some((side) => (side as CheckedNode).checkedType?.hasDynType !== false)) return undefined;
      break;
    }
  }
  return kindOfType(node.checkedType, dateText);
}

/** The kind of a type the check is sure of. */
function kindOfType(type: CheckedType | undefined, dateText: string): Kind | undefined {
  if (!type) return undefined;
  if (type.kind === 'list') return { listOf: kindOfType(type.valueType, dateText) };
  if (type.hasDynType !== false) return undefined;
  switch (type.name) {
    case dateText: return 'text';
    case 'google.protobuf.Timestamp': return 'date';
    case 'google.protobuf.Duration': return 'span';
    case 'null': return 'null';
    default: return undefined;
  }
}

/** The branches of a whole value, and the body under a `cel.bind`: each is the whole value of some row. */
function subtractsTexts(node: unknown, names: Names, dateText: string): boolean {
  if (!isNode(node)) return false;
  const args = node.args as readonly unknown[];
  if ((node.op as string) === '?:') return subtractsTexts(args[1], names, dateText) || subtractsTexts(args[2], names, dateText);
  if ((node.op as string) === 'rcall' && args[0] === 'bind') {
    const [variable, value, body] = args[2] as [CheckedNode, unknown, unknown];
    return subtractsTexts(body, new Map([...names, [variable.args as unknown as string, kindOf(value, names, dateText)]]), dateText);
  }
  return (node.op as string) === '-' && args.every((arg) => kindOf(arg, names, dateText) === 'text');
}

/**
 * What the whole value of a checked formula is, where it is a length of time on every row: `texts`
 * where a row subtracts one date text from another, which faults, else `span`. `null` where a row
 * can hold anything else. Package-internal.
 */
export function wholeValueSpan(ast: unknown, dateText: string): 'texts' | 'span' | null {
  const none: Names = new Map();
  if (kindOf(ast, none, dateText) !== 'span') return null;
  return subtractsTexts(ast, none, dateText) ? 'texts' : 'span';
}
