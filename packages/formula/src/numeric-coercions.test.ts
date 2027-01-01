// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * #46986: a whole number written in a formula beside a number field gives a
 * decimal, and the next step reads it as one. `registerNumericCoercions` declares
 * the result `dyn` (the first reading). A few shapes answer only while the result
 * counts as a whole number; `leftOperandReading` in `cel-engine.ts` keeps them.
 *
 * Environments are counted on cel-js's own constructor, as `cel-env-reuse.test.ts` does.
 */
let environmentsBuilt = 0;
vi.mock('@marcbachmann/cel-js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@marcbachmann/cel-js')>();
  class CountingEnvironment extends actual.Environment {
    constructor(...args: ConstructorParameters<typeof actual.Environment>) {
      super(...args);
      environmentsBuilt += 1;
    }
  }
  return { ...actual, Environment: CountingEnvironment };
});

const { buildEnv, celEngine } = await import('./cel-engine');

type Row = Record<string, unknown>;
const NOW = new Date('2026-06-15T10:00:00Z');
const ROW: Row = { n: 7, x: 4, a: 3, h: 2.5, z: 0, s: '7', none: null };

const run = (source: string, record: Row = ROW) =>
  celEngine.evaluate({ dialect: 'cel', source }, { record, now: NOW });

/** The answer, or a fault as an Error, so that a wrong fault shows its words. */
function answer(source: string, record: Row = ROW): unknown {
  const r = run(source, record);
  return r.ok ? r.value : new Error(r.error.message.split('\n')[0]);
}

/** What the first reading alone makes of `source`: `buildEnv` builds it, with no second one behind. */
function firstReadingFault(source: string, record: Row = ROW): string | null {
  try {
    buildEnv(() => NOW).evaluate(source, { record });
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

type Op = '+' | '-' | '*' | '/' | '%';
const OPS: Record<Op, (a: number, b: number) => number> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '%': (a, b) => a % b,
};
const OP_NAMES = Object.keys(OPS) as Op[];

describe('a whole number and a number field, then another whole number', () => {
  it.each<[string, number]>([
    ['(100 - record.n) * 2', 186],
    ['2 * record.n * 3', 42],
    ['1 + record.n + 2', 10],
    ['record.n * 2 + 1', 15],
    ['1 + (1 + record.x)', 6],
    ['100 / record.n / 2', 100 / 7 / 2],
  ])('%s is %d', (source, value) => {
    expect(celEngine.compile(source).ok).toBe(true);
    expect(answer(source)).toBe(value);
  });

  // The first two faulted here while the brackets were kept (#46951) and the sum still counted as whole.
  it.each<[string, number]>([
    ['1 + (1 + record.x)', 6],
    ['1 + (1 - record.x)', -2],
    ['2 + record.x', 6],
    ['1.0 + (1.0 + record.x)', 6],
  ])('under a condition, %s is %d', (source, value) => {
    expect(answer(`record.n > 1 ? ${source} : null`)).toBe(value);
    expect(answer(`record.n > 1 ? ${source} : null`, { ...ROW, n: 0 })).toBeNull();
  });

  it.each(OP_NAMES)('%s first, every operator after it, on both sides', (inner) => {
    for (const [left, l, right, r] of [['100', 100, 'record.n', 7], ['record.n', 7, '3', 3]] as const) {
      const mixed = OPS[inner](l, r);
      for (const outer of OP_NAMES) {
        expect(answer(`(${left} ${inner} ${right}) ${outer} 2`), `(${left} ${inner} ${right}) ${outer} 2`).toBe(OPS[outer](mixed, 2));
        expect(answer(`2 ${outer} (${left} ${inner} ${right})`), `2 ${outer} (${left} ${inner} ${right})`).toBe(OPS[outer](2, mixed));
      }
    }
  });

  it('three deep, every operator at each step', () => {
    for (const a of OP_NAMES) for (const b of OP_NAMES) for (const c of OP_NAMES) {
      const source = `3 ${c} ((50 ${a} record.n) ${b} 4)`;
      expect(answer(source), source).toBe(OPS[c](3, OPS[b](OPS[a](50, 7), 4)));
    }
  });
});

describe('a mixed result compares by its value', () => {
  it.each<[string, boolean]>([
    ['100 - record.n == 93', true],
    ['93 == 100 - record.n', true],
    ['100 - record.n != 93', false],
    ['100 - record.n == 92', false],
    ['1 + abs(record.x) == 5', true],
    ['1 + record.h == 3.5', true],
    ['1 + record.h == 3', false],
    ['100 - record.n in [93, 1]', true],
    ['93 in [100 - record.n]', true],
    ['[100 - record.n] == [93]', true],
    ['100 - record.n > 92', true],
  ])('%s is %s', (source, value) => {
    expect(answer(source)).toBe(value);
  });
});

describe('type() and string() of a mixed result go by its value', () => {
  /** Behind this only the second reading has an answer, so it is the one that is asked. */
  const inSecond = (source: string) => `size([daysFromNow(1 + record.x)]) == 1 ? ${source} : null`;

  it.each<[string, unknown]>([
    ['type(1 + record.h) == double', true],
    ['type(1 + record.x) == double', true],
    ['type(record.h + 1) == double', true],
    ['type(1 + record.x) == int', false],
    ['type(1 + 2) == int', true],
    ['string(1 + record.h)', '3.5'],
    ['string(1 + record.x)', '5'],
    ['string(record.h * 2)', '5'],
    ['string(1 / record.z)', '+Inf'],
  ])('%s is %s', (source, value) => {
    expect(answer(source)).toBe(value);
    expect(firstReadingFault(inSecond(source))).not.toBeNull();
    expect(answer(inSecond(source))).toBe(value);
  });
});

describe('division and remainder of whole numbers keep their answers', () => {
  it.each<[string, number]>([
    ['7 / 2', 3], ['-7 / 2', -3], ['7 % 2', 1], ['100 / 8 / record.x', 3],
    ['record.n / 2', 3.5], ['(record.n + 1) / 2', 4], ['record.n % 2', 1],
    ['(1 + record.n) / 3', 8 / 3], ['(1 + record.n) % 3', 2],
  ])('%s is %d', (source, value) => {
    expect(answer(source)).toBe(value);
  });

  it('a field that holds a BigInt divides as a whole number, as before', () => {
    expect(answer('record.n / 2', { n: 7n })).toBe(3);
  });
});

/** Each answers only through the second reading: remove it and each of them is lost. */
const SECOND_READING_ONLY: Array<[string, unknown]> = [
  ['daysFromNow(1 + record.x)', new Date('2026-06-20T00:00:00Z')],
  ['daysAgo(7 * record.x)', new Date('2026-05-18T00:00:00Z')],
  ['timestamp(1 + record.x)', new Date(5000)],
  ["'abcdefgh'.substring(1 + record.x)", 'fgh'],
  ["'abcdefgh'.substring(0, 1 + record.x)", 'abcde'],
  ['[1 + record.x, 2]', [5, 2]],
  ['[2.0 * 3, abs(record.a)]', [6, 3]],
  ["{'a': 1 + record.x, 'b': 2}", { a: 5, b: 2 }],
  ['int(1 / record.z)', Infinity],
];

/** These hold in either reading, with a whole number beside the mixed result or not. */
const EITHER_READING: Array<[string, unknown]> = [
  ['record.n > 1 ? 1 + abs(record.x) : 0', 5],
  ['record.n > 1 ? 1 + record.x : null', 5],
  ['(10 - record.x) % record.a', 0],
  ['abs(record.n) % (1 + record.x)', 2],
  ['[1, 2, 3][1 + 1.0]', 3],
  ['[1, 2, 3, 4, 5, 6][1 + abs(record.x)]', 6],
  ['addDays(today(), 1 + record.x)', new Date('2026-06-20T00:00:00Z')],
  ["'n: ' + string(100 - record.h)", 'n: 97.5'],
];

describe('the shapes that answer only while the result counts as a whole number', () => {
  it.each(SECOND_READING_ONLY)('%s', (source, value) => {
    expect(firstReadingFault(source), 'the first reading has no answer here').not.toBeNull();
    expect(celEngine.compile(source).ok).toBe(true);
    expect(answer(source)).toEqual(value);
  });

  it.each(EITHER_READING)('%s answers as before', (source, value) => {
    expect(celEngine.compile(source).ok).toBe(true);
    expect(answer(source)).toEqual(value);
  });

  it('a day offset still takes a whole number: a field alone faults', () => {
    expect(answer('daysFromNow(record.x)')).toEqual(new Error("found no matching overload for 'daysFromNow(double)'"));
  });

  it('a number field stored as text is read in the second reading too', () => {
    expect(answer('[1 + record.s, 2]')).toEqual([8, 2]);
  });

  it('a comparison beside such a shape is right, and the same on every row', () => {
    const source = '100 - record.n == 93 ? (record.a > 2 ? 1 : size([daysFromNow(1 + record.x)])) : 0';
    // The first row is answered by the first reading, the second by the second.
    expect([{ ...ROW, a: 3 }, { ...ROW, a: 1 }, { ...ROW, n: 8, a: 1 }].map((r) => answer(source, r))).toEqual([1, 1, 0]);
    expect(answer('100 - record.n != 93 || daysFromNow(1 + record.x) < today()')).toBe(false);
    expect(answer('int(1 + record.h) + size([daysFromNow(1 + record.x)])')).toBe(4);
  });

  it('a formula only the first reading accepts keeps its brackets under a condition (#46989)', () => {
    // The second reading has no answer for a remainder of two decimals.
    expect(answer('100 - (2.5 - 1) % (1e-10 + 5)')).toBe(98.5);
    expect(answer('record.a > 1 ? 100 - (2.5 - 1) % (1e-10 + 5) : null')).toBe(98.5);
  });

  it('a row that faults behind the right comparison keeps the answer it had', () => {
    const source = '100 - record.n == 93 ? record.bonus + 1 : 0';
    expect([2, null].map((bonus) => answer(source, { n: 7, bonus }))).toEqual([3, 0]);
  });
});

describe('the fault an author sees is the first reading\'s', () => {
  it.each([
    // The second reading would say that BigInt and other types cannot be mixed.
    '(100 - record.n) * record.none % 2',
    '(100 - record.n) * record.none',
    '100 - record.n == 93 && daysFromNow(record.x) > now() || record.none > 1',
  ])('%s', (source) => {
    const r = run(source);
    expect(r).toMatchObject({ ok: false, error: { kind: 'runtime' } });
    expect(!r.ok && r.error.message).toBe(firstReadingFault(source));
  });

  it('compile accepts what either reading accepts, and refuses in the words of the first', () => {
    for (const source of ['record.n > 1 ? 1 + record.h : 0.5', '1 + 1.5 == 2.5']) {
      expect(celEngine.compile(source).ok, source).toBe(true);
    }
    const refused = "[1 + record.x, 'a']";
    const checked = buildEnv(() => NOW).parse(refused).check();
    const r = celEngine.compile(refused);
    expect(r).toMatchObject({ ok: false, error: { kind: 'type' } });
    expect(!r.ok && r.error.message).toBe(checked.error?.message);
  });
});

describe('a decimal written first is a decimal to compile, and to compile alone', () => {
  it.each([
    'daysFromNow(1.5)', 'daysFromNow(1.5 - 1)', 'daysAgo(abs(record.x) * 7)', 'timestamp(2.5 * 2)',
  ])('%s is refused at compile, and no row answers it', (source) => {
    expect(celEngine.compile(source)).toMatchObject({ ok: false, error: { kind: 'type' } });
    expect(answer(source)).toBeInstanceOf(Error);
  });

  // With that type in the evaluation, `double(record.x) * 2`, the retry for a number stored as text, has no answer.
  it.each<[string, unknown]>([
    ['record.x * 2 == 8', true],
    ['(record.x + 1) * 2 == 10', true],
    ['record.n > 1 ? record.x * 2 : 0', 8],
    ['record.x * 2 in [8, 9]', true],
  ])('%s is %s where the numbers arrive as text', (source, value) => {
    expect(celEngine.compile(source).ok).toBe(true);
    expect(answer(source, { n: '7', x: '4.00' })).toBe(value);
  });

  it('a stored formula that compile refuses keeps the answer it has', () => {
    const source = 'record.n > 1 ? 1.5 - 1 : 0';
    expect(celEngine.compile(source).ok).toBe(false);
    expect(answer(source)).toBe(0.5);
  });
});

describe('a whole number written first with a decimal, where no number fits (#47061)', () => {
  const compiles = (source: string) => celEngine.compile(source).ok;
  const ROWS: Row[] = [ROW, { ...ROW, n: '7', h: '2.5' }, { ...ROW, ok: true }, { ...ROW, ok: false, n: null }];
  const answers = (source: string) => ROWS.filter((row) => run(source, row).ok).length;

  it('is refused beside a text, a date or a length of time, and as a condition, where no row has an answer', () => {
    for (const source of [
      "'N-' + 3 * 1.5", "3 * 1.5 + '-N'", "('N-' + 3 * 1.5) == 'N-4.5'", "'N-' + 3 * double(record.n)",
      "'N-' + (1 + 1.5) * 2", "3 * 1.5 > 'x'", 'today() + 3 * 1.5', "upper('N-' + 3 * 1.5)",
      '1 + 2.5 ? 2 : 1', "(1 + 2.5 ? 2 : 1) + 1", '!(1 + 2.5)',
    ]) {
      expect(answers(source), source).toBe(0);
      const r = celEngine.compile(source);
      expect(r, source).toMatchObject({ ok: false, error: { kind: 'type' } });
    }
    // In the words the decimal written first gets.
    const words = (source: string) => {
      const r = celEngine.compile(source);
      return r.ok ? null : r.error.message.split('\n')[0];
    };
    expect(words("'N-' + 3 * 1.5")).toBe(words("'N-' + 1.5 * 3"));
    expect(words('1 + 2.5 ? 2 : 1')).toBe(words('2.5 + 1 ? 2 : 1'));
  });

  it('is accepted wherever some row has an answer', () => {
    for (const source of [
      '(1 + 1.5) * 2 == 5', '1 + 1.5 == 2.5', '3 * 1.5 > 4', "'N-' + string(3 * 1.5)", "3 * 1.5 == 'x'",
      '[3 * 1.5, 2]', '[1, 2][1 * 1.0]', 'daysFromNow(3 * 1.5)', '2 * 0.5 in [1, 2]', 'upper(3 * 1.5)',
      '(record.ok ? 3 * 1.5 : 2) + (record.ok ? 3 * 1.5 : 1.5)',
      // A branch, a side of a condition and a macro over an empty list are not read on every row.
      "record.ok ? 'N-' + 3 * 1.5 : 'x'", "record.ok || 'N-' + 3 * 1.5 == 'x'", 'record.ok && (1 + 2.5 ? true : false)',
      "[].exists(x, 'N-' + 3 * 1.5 == x)", '(1 + 1.5) * 2 == 5 || (1 + 2.5 ? true : false)',
    ]) {
      expect(answers(source), source).toBeGreaterThan(0);
      expect(compiles(source), source).toBe(true);
    }
  });

  it('accepts a list of such numbers joined to another list, which answers', () => {
    for (const [source, value] of [
      ['[1 * 1.5] + [2]', [1.5, 2n]],
      ["[3 * 1.5] + ['a']", [4.5, 'a']],
      ['size([1 * 1.5] + [2]) == 2', true],
      ['([3 * 1.5] + [1, 2]).exists(x, x > 4)', true],
    ] as const) {
      expect(compiles(source), source).toBe(true);
      expect(celEngine.evaluate({ dialect: 'cel', source }, { record: {} }), source).toMatchObject({ ok: true });
      expect(JSON.stringify(answer(source), (_, v) => (typeof v === 'bigint' ? Number(v) : v)), source)
        .toBe(JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? Number(v) : v)));
    }
    // A decimal beside a whole list is no join.
    expect(compiles('3 * 1.5 + [2]')).toBe(false);
  });

  it('PIN: a list with such a number looked up in it is accepted and has no answer', () => {
    // A refusal here would have to prove that a number stored as text does not save the row.
    for (const source of ['(2 % (0.5)) in [abs(6), (0.5) % (record.n)]', '(2 * 0.5) in [abs(6), 0.5 * record.n]']) {
      expect(compiles(source), source).toBe(true);
      expect(String(answer(source)), source).toMatch(/List elements must have the same type/);
    }
  });
});

describe('what the second reading costs', () => {
  afterEach(() => { vi.useRealTimers(); });

  /** A row that counts how often its `x` is read. */
  const counting = () => {
    const row = { n: 7, reads: 0, get x() { row.reads += 1; return 4; } };
    return row;
  };

  it('a formula that answers in the first reading runs once', () => {
    const row = counting();
    expect(answer('(100 - record.x) * 2', row)).toBe(192);
    expect(row.reads).toBe(1);
  });

  it('no row builds an environment, whichever reading answers', () => {
    const sources = ['(100 - record.n) * 2', 'daysFromNow(1 + record.x)', '[1 + record.x, 2]', 'record.missing + 1'];
    for (const s of sources) { run(s); celEngine.compile(s); }
    const before = environmentsBuilt;
    for (let i = 0; i < 20; i++) for (const s of sources) { run(s, { ...ROW, n: i, x: i }); celEngine.compile(s); }
    expect(environmentsBuilt - before).toBe(0);
  });

  it('the second reading sees the clock of the first', () => {
    vi.useFakeTimers({ now: new Date('2026-01-02T00:00:00Z') });
    // Reading `tick` moves the clock by a day: a second `new Date()` would answer the 8th or later.
    const record = { x: 4, get tick() { vi.advanceTimersByTime(86_400_000); return true; } };
    const r = celEngine.evaluate(
      { dialect: 'cel', source: 'now() > date("2026-01-01") && record.tick && daysFromNow(1 + record.x) == date("2026-01-07")' },
      { record },
    );
    expect(r).toEqual({ ok: true, value: true });
  });
});

describe('generated formulas answer what arithmetic says', () => {
  /** Mulberry32: the same formulas on every run. */
  let state = 46986;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

  /** A formula with its value; `whole` where only whole numbers were written, `null` where it has no answer. */
  interface Term { text: string; whole: boolean; value: number | null }
  function term(depth: number): Term {
    if (depth === 0 || random() < 0.2) {
      if (random() < 0.5) {
        const value = 1 + Math.floor(random() * 11);
        return { text: String(value), whole: true, value };
      }
      const field = pick(['n', 'x', 'a', 'h']);
      return { text: `record.${field}`, whole: false, value: ROW[field] as number };
    }
    const [l, r, op] = [term(depth - 1), term(depth - 1), pick(OP_NAMES)];
    const whole = l.whole && r.whole;
    let value: number | null = null;
    if (l.value !== null && r.value !== null
      // cel-js divides by no whole zero.
      && !(whole && r.value === 0 && (op === '/' || op === '%'))) {
      value = OPS[op](l.value, r.value);
      if (whole) value = Math.trunc(value);
    }
    return { text: `(${l.text} ${op} ${r.text})`, whole, value };
  }

  it('600 formulas, and each value compared with itself', () => {
    let answered = 0;
    for (let i = 0; i < 600; i++) {
      const { text, value } = term(3);
      if (value === null || !Number.isFinite(value)) continue;
      answered += 1;
      expect(Number(answer(text)), text).toBeCloseTo(value, 6);
      const k = Math.trunc(value);
      if (k >= 0) expect(answer(`${text} == ${k}`), `${text} == ${k}`).toBe(value === k);
    }
    expect(answered).toBeGreaterThan(300);
  });
});
