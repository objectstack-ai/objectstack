/**
 * Holds the two baselines to "only shrinks": the rule's half (a new, edited or
 * repeated line is refused, a fixed one is reported) and the tree's half (no
 * entry beyond the merge base's, none for a file that is gone).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { Linter } from 'eslint';
import sleepRule from './no-fixed-sleep-in-test.js';
import sleepBaseline from './no-fixed-sleep-in-test.baseline.js';
import readBaseline from './no-read-once-after-find.baseline.js';
import { baselineGrowth, lineKey } from './line-baseline.js';

const UI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = 'packages/x/src/a.test.js';
const OLD = `await new Promise((r) => setTimeout(r, 50));`;

const lint = (code, entry) =>
  new Linter({ cwd: UI_ROOT })
    .verify(
      code,
      {
        plugins: { 'object-ui': { rules: { sleep: sleepRule } } },
        rules: { 'object-ui/sleep': ['error', { baseline: { [FILE]: entry } }] },
      },
      { filename: path.join(UI_ROOT, FILE) },
    )
    .map(({ messageId, line, message }) => ({ messageId, line, message }));

describe('the rule against its baseline', () => {
  const entry = { [lineKey(OLD)]: 2 };

  it('lets a recorded line through wherever it moved to', () => {
    expect(lint(`${OLD}\nboot();\n    ${OLD}`, entry)).toEqual([]);
  });

  it('refuses a new line, an edited one and one more of a recorded one', () => {
    const added = `await new Promise((r) => setTimeout(r, 0));`;
    expect(lint(`${OLD}\n${OLD}\n${added}`, entry)).toMatchObject([{ messageId: 'sleep', line: 3 }]);
    expect(lint(`${OLD}\n${OLD.replace('50', '60')}`, entry)).toMatchObject([
      { messageId: 'stale' },
      { messageId: 'sleep', line: 2 },
    ]);
    expect(lint(`${OLD}\n${OLD}\n${OLD}`, entry)).toMatchObject([
      { messageId: 'sleep', line: 3, message: expect.stringContaining('allows 2 of this exact line') },
    ]);
  });

  it('reports a fixed line, with the entry to write', () => {
    expect(lint(OLD, entry)).toMatchObject([
      { messageId: 'stale', message: expect.stringContaining(`"${FILE}": {"${lineKey(OLD)}":1},`) },
    ]);
    expect(lint(`boot();`, entry)).toMatchObject([
      { messageId: 'stale', message: expect.stringContaining(`delete the line of "${FILE}"`) },
    ]);
  });

  it('takes a line with a reason out of the baseline', () => {
    const reasoned = `// eslint-disable-next-line object-ui/sleep -- nothing may arrive\n${OLD}`;
    expect(lint(reasoned, {})).toEqual([]);
    expect(lint(reasoned, { [lineKey(OLD)]: 1 })).toMatchObject([{ messageId: 'stale' }]);
  });
});

describe('baselineGrowth', () => {
  const before = { 'a.test.ts': { k1: 2, k2: 1 }, 'b.test.ts': { k1: 1 } };
  const growth = (now, gone = []) => baselineGrowth(before, now, (file) => gone.includes(file));

  it('is empty for the same and for a smaller baseline', () => {
    expect(growth(before)).toEqual([]);
    expect(growth({ 'a.test.ts': { k1: 1 } })).toEqual([]);
  });

  it('names a raised count, an added line and an added file', () => {
    expect(growth({ 'a.test.ts': { k1: 3, k2: 1 } })).toEqual([['a.test.ts', 'k1', 1]]);
    expect(growth({ 'a.test.ts': { k3: 1 } })).toEqual([['a.test.ts', 'k3', 1]]);
    expect(growth({ ...before, 'c.test.ts': { k1: 1 } })).toEqual([['c.test.ts', 'k1', 1]]);
  });

  it('lets a renamed file keep its lines, and no more than those', () => {
    const { 'a.test.ts': moved, ...rest } = before;
    expect(growth({ ...rest, 'c.test.ts': moved }, ['a.test.ts'])).toEqual([]);
    expect(growth({ ...rest, 'c.test.ts': moved })).not.toEqual([]);
    expect(growth({ ...rest, 'c.test.ts': { k1: 3 } }, ['a.test.ts'])).toEqual([['c.test.ts', 'k1', 1]]);
  });
});

const git = (...args) => execFileSync('git', args, { cwd: UI_ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });

describe.each([
  ['no-fixed-sleep-in-test.baseline.js', sleepBaseline],
  ['no-read-once-after-find.baseline.js', readBaseline],
])('%s', (name, now) => {
  it('holds nothing the merge base with main does not', async () => {
    const file = `eslint-rules/${name}`;
    const base = git('merge-base', 'origin/main', 'HEAD').trim();
    // Absent on the base only in the change that adds the baseline.
    if (!git('ls-tree', '--name-only', base, file).trim()) return;
    const source = git('show', `${base}:./${file}`);
    const { default: before } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    expect(
      baselineGrowth(before, now, (test) => !existsSync(path.join(UI_ROOT, test))),
      'The baseline only shrinks. Fix the line, or give it its reason; the rule\'s message says how.',
    ).toEqual([]);
  });

  it('names no file that is gone', () => {
    expect(
      Object.keys(now).filter((test) => !existsSync(path.join(UI_ROOT, test))),
      `Delete these files' lines from ui/eslint-rules/${name}, or rename the key where the file was renamed.`,
    ).toEqual([]);
  });
});
