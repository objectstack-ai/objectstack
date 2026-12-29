// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6.3] The changes a caller STATES to the source writer, as
 * `os pull` does, beside the ones it reads off two stacks: each written or
 * refused by itself, members put in a new order with their comments, a field
 * built by `Field.select` edited in its config, and a value never replaced
 * over a comment.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Field } from '@objectstack/spec/data';
import { planAuthoredSourceWrite, type StatedChange } from './authored-source-codemod.js';

const root = mkdtempSync(join(tmpdir(), 'os-stated-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let made = 0;

async function write(text: string, config: Record<string, unknown>, stated: StatedChange[] | undefined, migrated = config) {
  const dir = join(root, String(made++));
  mkdirSync(dir, { recursive: true });
  const configPath = join(dir, 'objectstack.config.ts');
  writeFileSync(configPath, text);
  const plan = await planAuthoredSourceWrite({
    configPath, config, namedExports: [], normalized: config, migrated, ...(stated ? { stated } : {}),
    applied: (stated ?? [null]).map((_, i) => ({ toMajor: 0, conversionId: `stated-${i}`, surface: '', from: '', to: '', path: stated ? 'fields' : 'fields.status.label' })),
  });
  return { after: plan.rewrites[0]?.after ?? text, refused: plan.manual.map((m) => `${m.application.conversionId} ${m.refusal.kind}`), plan };
}

const source = (body: string) => `import { Field } from '@objectstack/spec/data';\n\nexport default {\n${body}};\n`;

describe('members in a new order', () => {
  const fields = {
    a: '    // First.\n    a: { label: \'A\' }, // kept\n',
    b: '    b: {\n      label: \'B\',\n    },\n',
    c: '\n    /* Third. */\n    c: { label: \'C\' },\n',
  };
  const config = { fields: { a: { label: 'A' }, b: { label: 'B' }, c: { label: 'C' } } };
  const order = (...keys: Array<string | { key: string; value: unknown }>): StatedChange[] =>
    [{ op: 'arrange', path: ['fields'], order: keys.map((k) => (typeof k === 'string' ? { from: k } : k)) }];

  it('move with the comments above them and beside them, and a new one goes where it is stated', async () => {
    const text = (...parts: string[]) => source(`  fields: {\n${parts.join('')}  },\n`);
    const moved = await write(text(fields.a, fields.b, fields.c), config, order('c', 'a', { key: 'd', value: { label: 'D' } }, 'b'));
    expect(moved.refused).toEqual([]);
    expect(moved.after).toBe(text(fields.c, fields.a, "    d: { label: 'D' },\n", fields.b));
  });

  it('keep a last member written without a separator last without one', async () => {
    const text = (...lines: string[]) => source(`  fields: {\n${lines.map((l) => `    ${l}\n`).join('')}  },\n`);
    const moved = await write(text("a: { label: 'A' }, // one", "b: { label: 'B' } /* two */, ", "c: { label: 'C' } // three"), config, order('c', 'a', 'b'));
    expect(moved.after).toBe(text("c: { label: 'C' }, // three", "a: { label: 'A' }, // one", "b: { label: 'B' } /* two */ "));
  });

  it('are ordered on one line, and in an array', async () => {
    const inline = await write(source("  fields: { a: { label: 'A' }, b: { label: 'B' }, c: { label: 'C' } },\n"), config, order('b', 'c', 'a'));
    expect(inline.after).toBe(source("  fields: { b: { label: 'B' }, c: { label: 'C' }, a: { label: 'A' } },\n"));
    const list = await write(source("  columns: [\n    'a',\n    // Last on purpose.\n    'b',\n  ],\n"), { columns: ['a', 'b'] },
      [{ op: 'arrange', path: ['columns'], order: [{ from: 1 }, { value: 'x' }, { from: 0 }] }]);
    expect(list.after).toBe(source("  columns: [\n    // Last on purpose.\n    'b',\n    'x',\n    'a',\n  ],\n"));
  });

  it.each([
    ['a member shares its line', "    a: { label: 'A' }, b: { label: 'B' },\n    c: { label: 'C' },\n", 'layout'],
    ['a member is not in the order', "    a: { label: 'A' },\n    b: { label: 'B' },\n    c: { label: 'C' },\n    e: 1,\n", 'mismatch'],
  ])('are left where %s', async (_what, body, kind) => {
    const loaded = kind === 'mismatch' ? { fields: { ...config.fields, e: 1 } } : config;
    const text = source(`  fields: {\n${body}  },\n`);
    const { after, refused } = await write(text, loaded, order('c', 'a', 'b'));
    expect(refused).toEqual([`stated-0 ${kind}`]);
    expect(after).toBe(text);
  });
});

describe('a field built by a helper', () => {
  const options = "[\n        { label: 'Draft', value: 'draft' },\n        { label: 'Done', value: 'done' }, // by the manager\n      ]";
  const inConfig = (label: string, opts: string) => source(`  fields: {\n    status: Field.select({\n      label: '${label}',\n      options: ${opts},\n    }),\n  },\n`);
  const status = Field.select({ label: 'Status', options: [{ label: 'Draft', value: 'draft' }, { label: 'Done', value: 'done' }] });
  const config = { fields: { status } };

  it('`Field.select` is edited in its config: its label, an option, a new option', async () => {
    const { after, refused } = await write(inConfig('Status', options), config, [
      { op: 'set', path: ['fields', 'status', 'label'], before: 'Status', after: 'State' },
      { op: 'set', path: ['fields', 'status', 'options', 1, 'label'], before: 'Done', after: 'Closed' },
      { op: 'append', path: ['fields', 'status', 'options'], elements: [{ label: 'Lost', value: 'lost' }] },
    ]);
    expect(refused).toEqual([]);
    expect(after).toBe(inConfig('State', options.replace("'Done'", "'Closed'").replace('\n      ]', "\n        { label: 'Lost', value: 'lost' },\n      ]")));
  });

  it('`Field.select` is left to the author when no change is stated, as `os migrate meta --write` does', async () => {
    const plan = await write(inConfig('Status', options), config, undefined, { fields: { status: { ...status, label: 'State' } } });
    expect([plan.refused, plan.plan.rewrites]).toEqual([['stated-0 helper'], []]);
  });

  it('`Field.select` with its options first: the config is edited, an option the helper rebuilt is refused', async () => {
    const text = source("  fields: { status: Field.select(['Draft', 'Done'], { label: 'Status' }) },\n");
    const { after, refused } = await write(text, { fields: { status: Field.select(['Draft', 'Done'], { label: 'Status' }) } }, [
      { op: 'set', path: ['fields', 'status', 'label'], before: 'Status', after: 'State' },
      { op: 'set', path: ['fields', 'status', 'options', 0, 'label'], before: 'Draft', after: 'New' },
    ]);
    expect(refused).toEqual(['stated-1 injected']);
    expect(after).toBe(text.replace("label: 'Status'", "label: 'State'"));
  });

  it('is replaced whole by a literal, unless the call holds a comment or something that is no literal', async () => {
    const next = { type: 'number', label: 'Days' };
    const replace: StatedChange[] = [{ op: 'set', path: ['fields', 'days'], before: undefined, after: next }];
    const loaded = { fields: { days: Field.text({ label: 'Days' }) } };
    const text = (value: string) => source(`  fields: {\n    days: ${value}, // half days count\n  },\n`);
    expect((await write(text("Field.text({ label: 'Days' })"), loaded, replace)).after).toBe(text("{ type: 'number', label: 'Days' }"));
    expect((await write(text("Field.text({ label: 'Days' /* why */ })"), loaded, replace)).refused).toEqual(['stated-0 layout']);
    expect((await write(text("Field.text({ label: String('Days') })"), loaded, replace)).refused).toEqual(['stated-0 computed']);
  });
});

it('a stated change is written or refused by itself, and never replaces a comment', async () => {
  const text = source("  label: 'A',\n  tags: ['x', /* keep */ 'y'],\n  count: Number('1'),\n");
  const { after, refused } = await write(text, { label: 'A', tags: ['x', 'y'], count: 1 }, [
    { op: 'set', path: ['label'], before: 'A', after: 'B' },
    { op: 'set', path: ['tags'], before: ['x', 'y'], after: ['z'] },
    { op: 'set', path: ['count'], before: 1, after: 2 },
  ]);
  expect(refused).toEqual(['stated-1 layout', 'stated-2 computed']);
  expect(after).toBe(text.replace("'A'", "'B'"));
});

describe('a text of several lines', () => {
  const script = "const label = `\\n${ctx.input.name}`;\n\tctx.log.info('$5', label);\r\nreturn 1;";
  const spelled = "`const label = \\`\\\\n\\${ctx.input.name}\\`;\n\tctx.log.info('$5', label);\\r\nreturn 1;`";

  it('is written with its lines as lines, and reads back as the same text', async () => {
    const { after, refused } = await write(source("  body: { source: 'return 1;' },\n"), { body: { source: 'return 1;' } },
      [{ op: 'set', path: ['body', 'source'], before: 'return 1;', after: script }]);
    expect(refused).toEqual([]);
    expect(after).toBe(source(`  body: { source: ${spelled} },\n`));
    expect((0, eval)(spelled)).toBe(script);
  });

  it('stays a template literal when it was one, a value of another kind does not', async () => {
    const text = source('  source: `return 1;`,\n  key: `a`,\n');
    const { after, refused } = await write(text, { source: 'return 1;', key: 'a' }, [
      { op: 'set', path: ['source'], before: 'return 1;', after: 'return `$`;' },
      { op: 'set', path: ['key'], before: 'a', after: { 'a-b': 'c' } },
    ]);
    expect(refused).toEqual([]);
    expect(after).toBe(source("  source: `return \\`$\\`;`,\n  key: { 'a-b': 'c' },\n"));
  });
});
