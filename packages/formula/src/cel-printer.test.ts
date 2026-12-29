// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Environment } from '@marcbachmann/cel-js';
import { describe, expect, it } from 'vitest';

import { CEL_ENV_OPTIONS } from './cel-engine';
import { printCel } from './cel-printer';

/**
 * #46951: what `printCel` writes has to parse back to the tree it was given.
 *
 * The tree is read with cel-js itself, on the engine's own options, and never
 * through `parseCelToAst`: that one rewrites, and so prints, before it answers.
 */
const env = new Environment(CEL_ENV_OPTIONS);
const treeOf = (source: string): unknown => env.parse(source).ast;

/** The tree as plain data that keeps every kind of literal apart: `1`, `1.0`, `1u`, `"1"`, `b"1"`, `-0.0`. */
function shape(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(shape);
  if (node === null || typeof node !== 'object') {
    return Object.is(node, -0) ? 'number -0' : `${typeof node} ${String(node)}`;
  }
  if (node instanceof Uint8Array) return `bytes ${[...node].join(',')}`;
  const { op, args } = node as { op?: unknown; args?: unknown };
  return typeof op === 'string' ? [op, shape(args)] : `uint ${String(node)}`;
}

/** Every text in `sources` whose printed form reads as another tree, or as none. */
function changedTrees(sources: readonly string[]): string[] {
  return sources.flatMap((source) => {
    const tree = treeOf(source);
    const printed = printCel(tree);
    try {
      const same = JSON.stringify(shape(treeOf(printed))) === JSON.stringify(shape(tree));
      return same ? [] : [`${source}  =>  ${printed}`];
    } catch (error) {
      return [`${source}  =>  ${printed}  does not parse: ${String(error).split('\n')[0]}`];
    }
  });
}

const OPERATORS = ['||', '&&', '==', '!=', '<', '<=', '>', '>=', 'in', '+', '-', '*', '/', '%'];

/** An operand of every kind of node, bracketed, over the names `x`, `y` and `z`. */
const OPERANDS = [
  ...OPERATORS.map((op) => `(x ${op} y)`),
  '(!x)', '(-x)', '(x ? y : z)', '(x)', '(1)', '(1.0)', '(1u)', '("s")', '(b"s")', '(null)', '(true)',
  '(x.y)', '(x.?y)', '(x[y])', '(x[?y])', '(f(x))', '(x.f(y))', '([x, y])', '({"k": x})', '(x.map(y, y - (y - z)))',
];

/** Every position that takes an operand. */
const POSITIONS: ReadonlyArray<(operand: string) => string> = [
  ...OPERATORS.flatMap((op) => [(o: string) => `${o} ${op} c`, (o: string) => `a ${op} ${o}`]),
  (o) => `!${o}`,
  (o) => `-${o}`,
  (o) => `${o} ? b : c`,
  (o) => `a ? ${o} : c`,
  (o) => `a ? b : ${o}`,
  (o) => `${o}.b`,
  (o) => `${o}.?b`,
  (o) => `${o}[b]`,
  (o) => `${o}[?b]`,
  (o) => `a[${o}]`,
  (o) => `a[?${o}]`,
  (o) => `${o}.f(b)`,
  (o) => `a.f(b, ${o})`,
  (o) => `f(b, ${o})`,
  (o) => `[b, ${o}]`,
  (o) => `{"k": ${o}}`,
  (o) => `{${o}: b}`,
  (o) => `${o}.filter(b, b)`,
  (o) => `a.filter(b, ${o})`,
  (o) => `a.map(b, ${o})`,
  (o) => `a.map(b, b, ${o})`,
  (o) => `a.all(b, ${o})`,
  (o) => `a.exists(b, ${o})`,
  (o) => `a.exists_one(b, ${o})`,
];

const EVERY_PAIR = POSITIONS.flatMap((position) => OPERANDS.map(position));

/** `source` without one of its pairs of grouping brackets, once for each pair (a call's own brackets are no such pair). */
function withoutOneBracketPair(source: string): string[] {
  const out: string[] = [];
  for (let start = 0; start < source.length; start++) {
    if (source[start] !== '(' || (start > 0 && /\w/.test(source[start - 1]))) continue;
    let end = start;
    for (let depth = 0; end < source.length; end++) {
      if (source[end] === '(') depth++;
      if (source[end] === ')' && --depth === 0) break;
    }
    out.push(source.slice(0, start) + source.slice(start + 1, end) + source.slice(end + 1));
  }
  return out;
}

describe('printCel: the printed text parses back to the same tree', () => {
  it('for every operand in every position', () => {
    expect(EVERY_PAIR.length).toBeGreaterThan(1500);
    expect(changedTrees(EVERY_PAIR)).toEqual([]);
  });

  it('for every operator on either side of every operator, three deep', () => {
    const sources = OPERATORS.flatMap((outer) => OPERATORS.flatMap((middle) => OPERATORS.flatMap((inner) => [
      `a ${outer} (b ${middle} (c ${inner} d))`,
      `a ${outer} ((b ${inner} c) ${middle} d)`,
      `(a ${middle} (b ${inner} c)) ${outer} d`,
      `((a ${inner} b) ${middle} c) ${outer} d`,
      `-(a ${outer} !(b ${middle} -(c ${inner} d)))`,
      `a ? b ${outer} (c ${middle} d) : (b ${inner} (c ? d : e))`,
    ])));
    expect(changedTrees(sources)).toEqual([]);
  });

  it.each([
    'a.b.c', 'a.?b.c', 'a[0][1].b', 'a[?0].orValue(1)', '-a.b', '-a[0]', '(-a).b', '(-1).b', '(1).b', '(1.5).b',
    '!!a', '--a', '-(-(1))', '!-a', '-!a', '-1', 'a - -1', 'a - (-b - c)',
    'f()', 'f(a, b - (c - d))', 'a.f()', 'a.b.f(a ? b : c)[0].d', 'size(a - (b - c)) > 0',
    '[]', '{}', '[[a - (b - c)], []]', '{"a": 1, b: c ? d : e, (c ? d : e): f}', '[a, b,]',
    'a.filter(x, x > 0 || (x in b && !c)).map(x, x.n - (x.m - 1))',
    'a.all(x, b.exists(y, x == (y == c)))', 'cel.bind(x, a - (b - c), x + x)',
    'has(a.b) ? a.b : null', 'a ? b ? c : d : e', '(a ? b : c) ? d : e', 'a ? b : c ? d : e',
  ])('for %s', (source) => {
    expect(changedTrees([source])).toEqual([]);
  });

  it.each([
    // Texts
    '"a\\"b\'c\\\\d\\n\\r\\t\\f\\b\\v\\a\\?\\`"', "'it\\'s \"so\"'", 'r"\\d+\\n"', "R'\\\\'", '"""two\nlines "quoted" """',
    'r"""raw\n\\n"""', '"\\u00e9 \\x41 \\101 \\U0001f600"', '"\u91d1\u989d \u{1f600} \ud83d"', '"\u007f\u0000\u2028"', '""',
    // Bytes
    'b"ab"', 'b"\\x00\\xff\\"\\\\\\n\\r\\t"', "B'a'", 'b""',
    // Whole numbers
    '0', '5', '0xff', '5u', '0u', '0xffu', '18446744073709551615u', '9223372036854775807', '-9223372036854775808',
    // Doubles
    '1.0', '0.0', '-0.0', '0.1', '1234.5', '1e30', '1E+30', '1.5e-7', '0.0000000001', '0.12345678901234567',
    '123456789012345680000.0', '1e21', '1e22', '1.7976931348623157e308', '5e-324', '2.2250738585072014e-308',
    '9007199254740993.0', '3.0e2',
  ])('for the literal %s', (source) => {
    expect(changedTrees([source])).toEqual([]);
  });
});

describe('printCel: brackets', () => {
  it('writes none that can be left out', () => {
    const texts = EVERY_PAIR.map((source) => printCel(treeOf(source)));
    const needless = texts.filter((text) => withoutOneBracketPair(text).some((shorter) => {
      try {
        return JSON.stringify(shape(treeOf(shorter))) === JSON.stringify(shape(treeOf(text)));
      } catch {
        return false;
      }
    }));
    expect(needless).toEqual([]);
  });

  it.each([
    ['((a)) - ((b) * c)', 'a - b * c'],
    ['a - (b - c)', 'a - (b - c)'],
    ['(a - b) - c', 'a - b - c'],
    ['a / b * c', 'a / b * c'],
    ['a + (b / c)', 'a + b / c'],
    ['-(a < b)', '-(a < b)'],
    ['(a && b) || c', 'a && b || c'],
    ["a == 'x'", 'a == "x"'],
  ])('prints %s as %s', (source, printed) => {
    expect(printCel(treeOf(source))).toBe(printed);
  });
});

describe('printCel: trees no parser made', () => {
  const id = (name: string) => ({ op: 'id', args: name });
  const value = (args: unknown) => ({ op: 'value', args });

  it.each([
    ['a negative whole number as a receiver', { op: '.', args: [value(-5n), 'f'] }, '(-5).f'],
    ['a negative double', { op: '-', args: [id('a'), value(-1.5)] }, 'a - -1.5'],
    ['minus zero', value(-0), '-0.0'],
    ['the smallest whole number', value(-(2n ** 63n)), '-9223372036854775808'],
    ['a call around an operation', { op: 'call', args: ['dyn', [{ op: '-', args: [id('a'), id('b')] }]] }, 'dyn(a - b)'],
    ['a call as a receiver', { op: 'rcall', args: ['hasValue', { op: '.?', args: [id('a'), 'b'] }, []] }, 'a.?b.hasValue()'],
    ['bytes stored as JSON', value({ 0: 97, 1: 98 }), 'b"ab"'],
  ])('prints %s', (_label, node, printed) => {
    expect(printCel(node)).toBe(printed);
    expect(() => treeOf(printed)).not.toThrow();
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a text', 'record.a'],
    ['an empty object', {}],
    ['an unknown operation', { op: 'nope', args: [] }],
    ['an operation without operands', { op: '+', args: [] }],
    ['a name that is no text', { op: 'id', args: 5 }],
    ['a member that is no text', { op: '.', args: [id('a')] }],
    ['a literal without a value', { op: 'value' }],
    ['a stored literal that lost its value', value({})],
    ['infinity', value(Infinity)],
    ['not a number', value(NaN)],
  ])('refuses %s', (_label, node) => {
    expect(() => printCel(node)).toThrow();
  });
});

describe('one printer in this package', () => {
  it('no source file imports the printer cel-js ships, but for the one call `printRewrite` keeps', () => {
    // It loses brackets, digits and characters: see the head of `cel-printer.ts`.
    const files = readdirSync(__dirname).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
    expect(files).toContain('cel-engine.ts');
    const importsIt = (file: string) =>
      /^import \{[^}]*\bserialize\b[^}]*\} from '@marcbachmann\/cel-js'/m.test(readFileSync(join(__dirname, file), 'utf8'));

    expect(files.filter(importsIt)).toEqual(['cel-engine.ts']);
    expect(readFileSync(join(__dirname, 'cel-engine.ts'), 'utf8').match(/\bserialize\(/g)).toHaveLength(1);
  });
});
