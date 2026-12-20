// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40138] A tracked change to a `richtext`, `html` or `markdown` field is
 * stored in the activity summary as the words a reader sees, never as its
 * markup: tags and markdown syntax out, line breaks kept, and a value that
 * reads as nothing (a toolbar's empty paragraph) as the writer's empty marker
 * `∅`, the one every other type's empty side already stores. The reading is
 * `fieldValuePlainText` (`@objectstack/spec/data`), the one objectui's change
 * line draws, chosen by the field's DECLARED type: a `textarea` holding
 * markup-shaped text keeps it.
 *
 * The reading happens at COMPOSITION (`activity-summary-message.ts`), never
 * into the stored `summary_message` code: objectui's change line reads the
 * code's side through the same reading when it draws the change, and the
 * reading is not stable applied twice (contract review 7613838670, M1). So the
 * pins are: `sys_activity.summary` holds the words; the code's side keeps the
 * value's text as written; and that side read ONCE, as objectui draws it,
 * equals the words the summary holds, including values that write ABOUT markup
 * (escaped angle brackets, a tag spelled as text, escaped markdown), which a
 * second reading would eat. A milestone token is read at write time (objectui
 * never re-reads one) and one that reads as nothing interpolates nothing.
 * Rows are written by the real audit writer and stored by a real SQLite driver.
 *
 * Rows written before #40138 are not rewritten; nothing here touches them.
 *
 * ⚠️ No test title states a value.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';

import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { fieldValuePlainText } from '@objectstack/spec/data';

import { readActivitySummaryMessage } from './activity-summary-message.js';

const HARNESS_PACKAGE = 'com.objectstack.audit.test.rich-text-summary';
const TASK = 'rt_task';

const task = {
  name: TASK,
  label: 'Task',
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' as const },
    notes: { name: 'notes', label: 'Notes', type: 'richtext' as const },
    page: { name: 'page', label: 'Page', type: 'html' as const },
    body: { name: 'body', label: 'Body', type: 'markdown' as const },
    /** CONTROL: a plain long-text type keeps markup-shaped text as written. */
    memo: { name: 'memo', label: 'Memo', type: 'textarea' as const },
    stage: {
      name: 'stage', label: 'Stage', type: 'select' as const, fieldHistory: false,
      options: [{ value: 'open', label: 'Open' }, { value: 'noted', label: 'Noted' }, { value: 'blank', label: 'Blank' }],
    },
  },
  activityMilestones: [
    { field: 'stage', value: 'noted', summary: 'Noted: {notes}' },
    { field: 'stage', value: 'blank', summary: 'Blank:{notes}' },
  ],
};

const SYS = { context: { isSystem: true } };
const RICH = '<p>回电要点：<strong>报价</strong></p><ul><li><p>确认交期</p></li></ul>';

type Row = Record<string, any>;

describe('a rich text, html or markdown change is stored as plain text (#40138)', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let recordId: string;

  /** The update rows of the record, oldest first, each with its stored summary and code. */
  async function updates(): Promise<Array<{ summary: string; changes: any[] }>> {
    const rows = (await engine.find('sys_activity', {
      where: { object_name: TASK, record_id: recordId, type: 'updated' },
      ...SYS,
    })) as Row[];
    return rows
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id)))
      .map((row) => {
        const code = readActivitySummaryMessage(JSON.parse(row.metadata).summary_message) as any;
        return { summary: row.summary, changes: code?.changes ?? [] };
      });
  }

  async function updateOne(patch: Record<string, unknown>): Promise<{ summary: string; changes: any[] }> {
    const before = (await updates()).length;
    await engine.update(TASK, patch, { where: { id: recordId }, ...SYS });
    const after = await updates();
    expect(after).toHaveLength(before + 1);
    return after[after.length - 1];
  }

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    engine.registry.registerObject(task as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    const created = (await engine.insert(TASK, { name: 'Call back', stage: 'open' }, SYS)) as Row;
    recordId = String(created.id);
  }, 120_000);

  afterAll(async () => {
    if (kernel) {
      await Promise.race([kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
    }
  }, 30_000);

  /** A change side as objectui draws it: the code's text through the reading ONCE (`fieldChangeText.ts`). */
  const drawn = (side: { text: string }, type: string) => fieldValuePlainText(side.text, type);

  it('a richtext side reads as its words in the summary; the code keeps the value as written', async () => {
    const row = await updateOne({ notes: RICH });
    expect(row.summary).toBe('Notes: ∅ → 回电要点：报价\n• 确认交期');
    const change = row.changes.find((c) => c.field === 'notes');
    expect(change.from.text).toBe('∅');
    expect(change.to.text).toBe(RICH);
    expect(drawn(change.to, 'richtext')).toBe('回电要点：报价\n• 确认交期');
  });

  it('a richtext value that reads as nothing is the empty marker in the summary', async () => {
    const row = await updateOne({ notes: '<p></p>' });
    expect(row.summary).toBe('Notes: 回电要点：报价\n• 确认交期 → ∅');
  });

  it('an html side drops its tags, its script and decodes its entities', async () => {
    const row = await updateOne({ page: '<p>a &amp; b</p><script>window.__x = 1</script>' });
    expect(row.summary).toBe('Page: ∅ → a & b');
  });

  it('a markdown side drops its syntax, one line per block', async () => {
    const row = await updateOne({ body: '# 欢迎\n\n这是**加粗**文字。\n\n- 第一项\n- 第二项' });
    expect(row.summary).toBe('Body: ∅ → 欢迎\n这是加粗文字。\n• 第一项\n• 第二项');
  });

  // [M1] Values that write ABOUT markup: read once they keep their characters;
  // read twice they lose them. The summary and the drawn change both read once.
  it.each([
    ['notes', 'richtext', '<p>if a &lt; b then List&lt;T&gt; holds</p>', 'if a < b then List<T> holds'],
    ['page', 'html', '<p>x &lt;script&gt;alert(1)&lt;/script&gt; y</p>', 'x <script>alert(1)</script> y'],
    ['page', 'html', '<p>write &lt;br&gt; for a break &amp;amp; more</p>', 'write <br> for a break &amp; more'],
    ['body', 'markdown', 'use \\*stars\\* and \\_under\\_ literally', 'use *stars* and _under_ literally'],
    ['body', 'markdown', 'a `**code**` span', 'a **code** span'],
    ['body', 'markdown', 'see \\[x\\](y)', 'see [x](y)'],
  ])('a %s (%s) side that writes about markup keeps its characters, stored and drawn', async (field, type, value, words) => {
    const row = await updateOne({ [field]: value });
    const change = row.changes.find((c) => c.field === field);
    expect(change.to.text).toBe(value);
    expect(drawn(change.to, type)).toBe(words);
    expect(row.summary.endsWith(`→ ${words}`)).toBe(true);
  });

  it('a milestone token of a rich field interpolates its words; one that reads as nothing interpolates nothing', async () => {
    await updateOne({ notes: RICH });
    const noted = await updateOne({ stage: 'noted' });
    expect(noted.summary).toBe('Noted: 回电要点：报价\n• 确认交期');
    await updateOne({ notes: '<p></p>', stage: 'open' });
    const blank = await updateOne({ stage: 'blank' });
    expect(blank.summary).toBe('Blank:');
  });

  // [#39768] A side longer than its bound is read as words FIRST and the words
  // are bounded, both in the code (1000 characters) and in the fitted stored
  // sentence (60 characters per side): bounding the markup first left a
  // markup-heavy value fewer words than the bound allows, and a cut inside its
  // first tag read as a bare ellipsis.
  describe('a side over its bound keeps its words (#39768)', () => {
    const MENTIONS = Array.from({ length: 200 }, (_, i) => `<span class="mention-chip" data-id="${i}">w${i}</span>`).join(' ');
    const MENTION_WORDS = fieldValuePlainText(MENTIONS, 'richtext');

    it('a markup-heavy richtext side keeps every word the bound allows', async () => {
      expect(MENTIONS.length).toBeGreaterThan(1000);
      expect(MENTION_WORDS.length).toBeLessThan(1000);
      const row = await updateOne({ notes: MENTIONS });
      const change = row.changes.find((c) => c.field === 'notes');
      expect(drawn(change.to, 'richtext')).toBe(MENTION_WORDS);
      expect(change.to.text.length).toBeLessThanOrEqual(1000);
      expect(row.summary.endsWith(`→ ${MENTION_WORDS.slice(0, 59)}…`)).toBe(true);
    });

    it('a side whose first tag runs past the bound reads as its words, not as an ellipsis', async () => {
      const value = `<p style="${'color:red;'.repeat(150)}">回电要点 &lt;报价&gt;</p>`;
      expect(value.length).toBeGreaterThan(1000);
      const row = await updateOne({ page: value });
      const change = row.changes.find((c) => c.field === 'page');
      expect(drawn(change.to, 'html')).toBe('回电要点 <报价>');
      expect(row.summary.endsWith('→ 回电要点 <报价>')).toBe(true);
    });

    it('a markdown side whose links outweigh its words keeps its words, punctuation included', async () => {
      const value = Array.from({ length: 12 }, (_, i) => `- [List<T> & *${i}*. #x](https://example.com/${'p'.repeat(80)})`).join('\n');
      const words = fieldValuePlainText(value, 'markdown');
      expect(value.length).toBeGreaterThan(1000);
      const row = await updateOne({ body: value });
      const change = row.changes.find((c) => c.field === 'body');
      expect(drawn(change.to, 'markdown')).toBe(words);
    });

    it('words past the bound are cut as words, with the ellipsis', async () => {
      const words = 'word '.repeat(300).trim();
      const row = await updateOne({ notes: `<p><b>${words}</b></p>` });
      const change = row.changes.find((c) => c.field === 'notes');
      expect(drawn(change.to, 'richtext')).toBe(`${words.slice(0, 999)}…`);
      expect(change.to.text.length).toBeLessThanOrEqual(1000);
    });
  });

  it('CONTROL: a textarea holding markup-shaped text keeps it as written', async () => {
    const row = await updateOne({ memo: '<b>x</b> **y**' });
    expect(row.summary).toBe('Memo: ∅ → <b>x</b> **y**');
  });
});
