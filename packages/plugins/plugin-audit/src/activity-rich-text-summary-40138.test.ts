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
 * Both stored faces are pinned: `sys_activity.summary` (what an API reader, a
 * notice or an AI answer reads) and the stored `summary_message` code (what a
 * reader's language re-composes from). Rows are written by the real audit
 * writer and stored by a real SQLite driver.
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
  },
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

    const created = (await engine.insert(TASK, { name: 'Call back' }, SYS)) as Row;
    recordId = String(created.id);
  }, 120_000);

  afterAll(async () => {
    if (kernel) {
      await Promise.race([kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
    }
  }, 30_000);

  it('a richtext side as the toolbar editor stores it reads as its words, in the summary and the code', async () => {
    const row = await updateOne({ notes: RICH });
    expect(row.summary).toBe('Notes: ∅ → 回电要点：报价\n• 确认交期');
    const change = row.changes.find((c) => c.field === 'notes');
    expect(change.from.text).toBe('∅');
    expect(change.to.text).toBe('回电要点：报价\n• 确认交期');
    expect(row.summary).not.toMatch(/<\/?[a-z]/i);
  });

  it('a richtext value that reads as nothing is the empty marker, not its markup', async () => {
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

  it('CONTROL: a textarea holding markup-shaped text keeps it as written', async () => {
    const row = await updateOne({ memo: '<b>x</b> **y**' });
    expect(row.summary).toBe('Memo: ∅ → <b>x</b> **y**');
  });
});
