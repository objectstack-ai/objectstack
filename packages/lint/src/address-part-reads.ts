// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two mistakes an expression makes when it reads ONE PART of an address
 * field (`record.billing_address.city`), both accepted in silence until #47728.
 *
 *  - **A name that is no part of an address** (`cty`, `country_code`, `zip`).
 *    The declared shape is closed (`AddressSchema`), but the write path refuses
 *    such a part only where the deployment has attested
 *    `adr-0104-value-shapes`; elsewhere a row may hold one. Measured on the
 *    engine, on a row without it: a computed field is empty, and a validation
 *    rule or `requiredWhen` that reads it directly refuses the save. Judged
 *    wherever an expression reads the record ({@link unknownAddressParts}).
 *  - **An optional read the value never leaves** (`record.addr.?city` with no
 *    `.orValue(...)`), where the optional is what the whole expression answers.
 *    CEL answers a wrapper object, not the text, whether or not the part is
 *    there: a stored field refuses the save, a `formula` reads `{}`. Judged at
 *    the two places an expression IS a field's value
 *    ({@link unwrappedAddressPart}). `has(...)`, a direct read and
 *    `.hasValue()` answer and are left alone. An optional handed to a function
 *    is the expression check's to judge (#48015).
 *
 * Names are resolved as CEL scopes them. A variable `cel.bind` or a
 * comprehension binds shadows `record`, and one `cel.bind` gives the address
 * (`cel.bind(a, record.addr, a.?city)`) is followed.
 *
 * Not judged: an address on a linked record (`record.account.addr.city`) and a
 * computed index (`record.addr[name]`).
 */
import { parseCelToAst } from '@objectstack/formula';
import { AddressSchema } from '@objectstack/spec/data';
import { nearestName } from './object-graph.js';

/** The parts of an address value, read off the schema that closes it. */
const addressParts = (): string[] => Object.keys(AddressSchema.shape);

/** Another word for a part, which spelling distance does not reach. Keys are {@link squash}ed. */
const PART_WORDS: Readonly<Record<string, string>> = {
  zip: 'postalCode',
  zipcode: 'postalCode',
  postcode: 'postalCode',
  province: 'state',
  region: 'state',
};

/** The roots that hold the object's own record. */
const RECORD_ROOTS: ReadonlySet<string> = new Set(['record', 'previous']);

/** The CEL comprehension macros: each binds its first argument as a loop variable. */
const COMPREHENSION_MACROS: ReadonlySet<string> = new Set(['all', 'exists', 'exists_one', 'map', 'filter']);

interface CelNode {
  op: string;
  args: unknown;
}

/** What a node reads: the record, an address field, one part of it, or none of these (`undefined`). */
interface Read {
  kind: 'record' | 'address' | 'part';
  /** The read as a dotted path, as the message names it. */
  path: string;
  /** Whether CEL answers it as an optional. */
  optional: boolean;
  /** The member of a `part`. */
  part?: string;
}

/** The variables in scope, each with what it reads. A name held as `undefined` shadows a root. */
type Scope = ReadonlyMap<string, Read | undefined>;

function isCelNode(node: unknown): node is CelNode {
  return !!node && typeof node === 'object' && !Array.isArray(node) && typeof (node as CelNode).op === 'string';
}

function idName(node: unknown): string | undefined {
  return isCelNode(node) && node.op === 'id' && typeof node.args === 'string' ? node.args : undefined;
}

/** `{ receiver, member, optional }` of a member read in any of its four spellings. */
function memberRead(node: CelNode): { receiver: unknown; member: string; optional: boolean } | undefined {
  if (!Array.isArray(node.args)) return undefined;
  const [receiver, key] = node.args as [unknown, unknown];
  if (node.op === '.' || node.op === '.?') {
    return typeof key === 'string' ? { receiver, member: key, optional: node.op === '.?' } : undefined;
  }
  if (node.op === '[]' || node.op === '[?]') {
    return isCelNode(key) && key.op === 'value' && typeof key.args === 'string'
      ? { receiver, member: key.args, optional: node.op === '[?]' }
      : undefined;
  }
  return undefined;
}

function readOf(node: unknown, addressFields: ReadonlySet<string>, scope: Scope): Read | undefined {
  if (!isCelNode(node)) return undefined;
  const name = idName(node);
  if (name !== undefined) {
    if (scope.has(name)) return scope.get(name);
    return RECORD_ROOTS.has(name) ? { kind: 'record', path: name, optional: false } : undefined;
  }
  const read = memberRead(node);
  if (!read) return undefined;
  const from = readOf(read.receiver, addressFields, scope);
  if (!from || from.kind === 'part') return undefined;
  if (from.kind === 'record' && !addressFields.has(read.member)) return undefined;
  // A member read off an optional is itself an optional, `.` or `.?`.
  const optional = from.optional || read.optional;
  const path = `${from.path}.${read.member}`;
  return from.kind === 'record'
    ? { kind: 'address', path, optional }
    : { kind: 'part', path, optional, part: read.member };
}

/** The three pieces of `cel.bind(NAME, VALUE, BODY)`. */
function bindOf(node: CelNode): { name: string; value: unknown; body: unknown } | undefined {
  if (node.op !== 'rcall' || !Array.isArray(node.args)) return undefined;
  const [method, receiver, list] = node.args as [unknown, unknown, unknown];
  if (method !== 'bind' || idName(receiver) !== 'cel' || !Array.isArray(list) || list.length !== 3) return undefined;
  const name = idName(list[0]);
  return name === undefined ? undefined : { name, value: list[1], body: list[2] };
}

const squash = (name: string): string => name.replace(/[^A-Za-z0-9]/g, '').toLowerCase();

/** The part the author most likely meant, or `undefined`. */
function intendedPart(name: string, parts: readonly string[]): string | undefined {
  const bare = squash(name);
  return parts.find((part) => squash(part) === bare) ?? PART_WORDS[bare] ?? nearestName(name, parts);
}

function unknownPartMessage(read: Read, parts: readonly string[]): string {
  const part = read.part!;
  const meant = intendedPart(part, parts);
  const address = read.path.slice(0, -(part.length + 1));
  return (
    `\`${read.path}\`: an address has no part \`${part}\`. ` +
    `The parts of an address are ${parts.map((p) => `\`${p}\``).join(', ')}.` +
    (meant
      ? ` Did you mean \`${address}.${meant}\`?`
      : ' Keep the value in one of these, or in a field of its own, and read that.')
  );
}

/**
 * One message for each part `source` reads that an address does not have, in
 * source order. Empty when the source does not parse: the syntax check owns
 * that verdict.
 */
export function unknownAddressParts(source: string, addressFields: ReadonlySet<string>): string[] {
  const ast = addressFields.size > 0 ? parseCelToAst(source) : undefined;
  if (!ast) return [];
  const parts = addressParts();
  const messages = new Set<string>();
  const walk = (node: unknown, scope: Scope): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child, scope);
      return;
    }
    if (!isCelNode(node) || node.op === 'value') return;
    const read = readOf(node, addressFields, scope);
    if (read?.kind === 'part' && !parts.includes(read.part!)) messages.add(unknownPartMessage(read, parts));
    const bind = bindOf(node);
    if (bind) {
      walk(bind.value, scope);
      walk(bind.body, new Map([...scope, [bind.name, readOf(bind.value, addressFields, scope)]]));
      return;
    }
    if (node.op === 'rcall' && Array.isArray(node.args)) {
      const [method, receiver, list] = node.args as [unknown, unknown, unknown];
      const variable = Array.isArray(list) ? idName(list[0]) : undefined;
      if (typeof method === 'string' && COMPREHENSION_MACROS.has(method) && Array.isArray(list) && list.length >= 2 && variable) {
        walk(receiver, scope);
        walk(list.slice(1), new Map([...scope, [variable, undefined]]));
        return;
      }
    }
    walk(node.args, scope);
  };
  walk(ast, new Map());
  return [...messages];
}

/**
 * The address part `source` answers as an optional, or `undefined`: the value
 * of the whole expression, through a `? :`, `.or(...)`, `dyn(...)`
 * and `cel.bind`, on at least one of its branches.
 */
function answeredOptional(node: unknown, addressFields: ReadonlySet<string>, scope: Scope): Read | undefined {
  if (!isCelNode(node)) return undefined;
  const read = readOf(node, addressFields, scope);
  if (read) return read.kind === 'part' && read.optional ? read : undefined;
  const first = (nodes: readonly unknown[]): Read | undefined => {
    for (const candidate of nodes) {
      const found = answeredOptional(candidate, addressFields, scope);
      if (found) return found;
    }
    return undefined;
  };
  const bind = bindOf(node);
  if (bind) {
    return answeredOptional(bind.body, addressFields, new Map([...scope, [bind.name, readOf(bind.value, addressFields, scope)]]));
  }
  if (!Array.isArray(node.args)) return undefined;
  if (node.op === '?:') return first(node.args.slice(1));
  if (node.op === 'call' && node.args[0] === 'dyn' && Array.isArray(node.args[1])) {
    return first(node.args[1]);
  }
  if (node.op === 'rcall' && node.args[0] === 'or' && Array.isArray(node.args[2])) {
    return first([node.args[1], ...node.args[2]]);
  }
  return undefined;
}

/**
 * The message for a field whose `expression` answers an address part as an
 * optional, or `undefined`. `stored` is false for a `formula` field.
 */
export function unwrappedAddressPart(
  source: string,
  addressFields: ReadonlySet<string>,
  stored: boolean,
): string | undefined {
  const ast = addressFields.size > 0 ? parseCelToAst(source) : undefined;
  const read = ast ? answeredOptional(ast, addressFields, new Map()) : undefined;
  if (!read) return undefined;
  const address = read.path.slice(0, -(read.part!.length + 1));
  return (
    `\`.?\` answers a wrapper around \`${read.path}\`, not its value, and nothing here opens it, ` +
    (stored ? 'so a save that computes it is refused, also when the part is filled in. ' : 'so the field reads `{}`, also when the part is filled in. ') +
    `End the expression with \`.orValue(null)\`: \`${address}.?${read.part}.orValue(null)\`.`
  );
}
