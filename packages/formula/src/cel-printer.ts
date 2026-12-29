// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Prints a CEL syntax tree as source text that parses back to the SAME tree.
 *
 * The engine's rewrites (`cel-engine.ts`) change a parsed tree, print it and
 * let cel-js parse the text again, so what is printed is what is evaluated.
 * cel-js ships a printer of its own, `serialize`, and it does not keep the
 * tree: it leaves out brackets the grammar needs (`a - (b - c)` came back as
 * `a - b - c`, `-(a < b)` as `-a < b`), rounds a decimal to nine digits
 * (`0.0000000001` came back as `0`) and writes numbers and strings the lexer
 * refuses (`1e30`, an emoji). ⛔ Do not call `serialize` in this package: a
 * formula printed by it can answer another amount with no error. One call is
 * left, for a time: `printRewrite` in `cel-engine.ts` says which and why.
 *
 * Brackets are decided by one rule, read off cel-js's grammar. Every operator
 * has a binding strength ({@link Binding}), every operand position names the
 * weakest strength it takes without brackets, and a weaker operand is
 * bracketed. All binary operators, comparisons included, group to the left, so
 * the right operand has to bind tighter than its operator. No other bracket is
 * written: each one costs a level of the parser's `maxDepth`.
 */

/** How tightly a printed node binds: cel-js's grammar levels, loosest first. */
const Binding = {
  ternary: 0,
  or: 1,
  and: 2,
  equality: 3,
  relation: 4,
  additive: 5,
  multiplicative: 6,
  unary: 7,
  /** Names, literals, calls, member and index access. */
  primary: 8,
} as const;

const BINARY_BINDING: ReadonlyMap<string, number> = new Map<string, number>([
  ['||', Binding.or],
  ['&&', Binding.and],
  ['==', Binding.equality],
  ['!=', Binding.equality],
  ['<', Binding.relation],
  ['<=', Binding.relation],
  ['>', Binding.relation],
  ['>=', Binding.relation],
  ['in', Binding.relation],
  ['+', Binding.additive],
  ['-', Binding.additive],
  ['*', Binding.multiplicative],
  ['/', Binding.multiplicative],
  ['%', Binding.multiplicative],
]);

interface Printed {
  readonly text: string;
  readonly binding: number;
}

/**
 * The source text of `node`, a tree of cel-js nodes or of the plain
 * `{ op, args }` nodes a rewrite builds.
 *
 * THROWS on anything that is no such tree (an unknown `op`, a name that is not
 * a string, a value CEL has no literal for), as `serialize` did on an unknown
 * `op`: `printCelAst` answers `null` for it.
 */
export function printCel(node: unknown): string {
  return print(node).text;
}

function print(node: unknown): Printed {
  const { op, args } = (node ?? {}) as { op?: unknown; args?: unknown };
  const parts = args as readonly unknown[];

  const binary = typeof op === 'string' ? BINARY_BINDING.get(op) : undefined;
  if (binary !== undefined) {
    return { text: `${operand(parts[0], binary)} ${op} ${operand(parts[1], binary + 1)}`, binding: binary };
  }

  switch (op) {
    case 'value':
      return printLiteral(args);
    case 'id':
      return primary(name(args));
    case '!_':
      return { text: `!${operand(args, Binding.unary)}`, binding: Binding.unary };
    case '-_':
      return { text: `-${operand(args, Binding.unary)}`, binding: Binding.unary };
    case '.':
      return primary(`${operand(parts[0], Binding.primary)}.${name(parts[1])}`);
    case '.?':
      return primary(`${operand(parts[0], Binding.primary)}.?${name(parts[1])}`);
    case '[]':
      return primary(`${operand(parts[0], Binding.primary)}[${printCel(parts[1])}]`);
    case '[?]':
      return primary(`${operand(parts[0], Binding.primary)}[?${printCel(parts[1])}]`);
    case 'call':
      return primary(`${name(parts[0])}(${printList(parts[1])})`);
    case 'rcall':
      return primary(`${operand(parts[1], Binding.primary)}.${name(parts[0])}(${printList(parts[2])})`);
    case 'list':
      return primary(`[${printList(args)}]`);
    case 'map': {
      const entries = args as ReadonlyArray<readonly [unknown, unknown]>;
      return primary(`{${entries.map(([key, value]) => `${printCel(key)}: ${printCel(value)}`).join(', ')}}`);
    }
    case '?:':
      return {
        text: `${operand(parts[0], Binding.or)} ? ${printCel(parts[1])} : ${printCel(parts[2])}`,
        binding: Binding.ternary,
      };
    default:
      throw new Error(`Unknown AST operation: ${String(op)}`);
  }
}

/** `node` in a position that takes nothing looser than `weakest` without brackets. */
function operand(node: unknown, weakest: number): string {
  const { text, binding } = print(node);
  return binding < weakest ? `(${text})` : text;
}

function primary(text: string): Printed {
  return { text, binding: Binding.primary };
}

function printList(nodes: unknown): string {
  return (nodes as readonly unknown[]).map(printCel).join(', ');
}

function name(value: unknown): string {
  if (typeof value !== 'string') throw new Error(`Not a CEL name: ${String(value)}`);
  return value;
}

/**
 * CEL has no negative number literal: `-5` is a minus sign on `5`, so a
 * negative value in a tree a rewrite built binds as one (`(-5).f`).
 */
function printLiteral(value: unknown): Printed {
  switch (typeof value) {
    case 'boolean':
      return primary(String(value));
    case 'string':
      return primary(printString(value));
    case 'bigint':
      return { text: String(value), binding: value < 0n ? Binding.unary : Binding.primary };
    case 'number': {
      const text = printDouble(value);
      return { text, binding: text.startsWith('-') ? Binding.unary : Binding.primary };
    }
  }
  if (value === null) return primary('null');
  if (value instanceof Uint8Array) return primary(printBytes(value));
  if (typeof value === 'object') {
    // cel-js's `UnsignedInt`, a class it does not export: its `value` is the bigint.
    const unsigned = (value as { value?: unknown }).value;
    if (typeof unsigned === 'bigint') return primary(`${unsigned}u`);
    // A bytes literal of a tree that was stored as JSON: `{ "0": 97, "1": 98 }`.
    // An empty object is refused: a stored `5u` reads as `{}` too.
    const bytes = Object.entries(value);
    if (bytes.length > 0 && bytes.every(([key]) => /^\d+$/.test(key))) {
      return primary(printBytes(bytes.map(([, byte]) => byte as number)));
    }
  }
  throw new Error(`No CEL literal for ${String(value)}`);
}

/** The shortest text that reads back as the same double, spelled so that it is a double and no int. */
function printDouble(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`No CEL literal for ${value}`);
  const text = Object.is(value, -0) ? '-0' : String(value);
  return /[.e]/.test(text) ? text : `${text}.0`;
}

const CHARACTER_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\\\',
  '"': '\\"',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\f': '\\f',
  '\b': '\\b',
  '\v': '\\v',
};

function printString(value: string): string {
  let text = '';
  // By code point: the lexer refuses the two halves of a surrogate pair written as two escapes.
  for (const character of value) {
    const code = character.codePointAt(0) as number;
    if (CHARACTER_ESCAPES[character] !== undefined) text += CHARACTER_ESCAPES[character];
    else if (code >= 32 && code <= 126) text += character;
    // An unpaired half has no escape at all; the lexer takes the character itself.
    else if (code >= 0xd800 && code <= 0xdfff) text += character;
    else if (code <= 0xffff) text += `\\u${code.toString(16).padStart(4, '0')}`;
    else text += `\\U${code.toString(16).padStart(8, '0')}`;
  }
  return `"${text}"`;
}

function printBytes(bytes: Iterable<number>): string {
  let text = '';
  for (const byte of bytes) {
    // A stored tree can hold any number, or no number: two hex digits spell 0 to 255.
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) throw new Error(`Not a byte: ${String(byte)}`);
    if (byte === 0x5c) text += '\\\\';
    else if (byte === 0x22) text += '\\"';
    else if (byte === 0x0a) text += '\\n';
    else if (byte === 0x0d) text += '\\r';
    else if (byte === 0x09) text += '\\t';
    else if (byte >= 32 && byte <= 126) text += String.fromCharCode(byte);
    else text += `\\x${byte.toString(16).padStart(2, '0')}`;
  }
  return `b"${text}"`;
}
