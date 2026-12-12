// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R5, #40399] The record's activity entry of a restore
 * names the fields it put back, by their labels in the reader's language, and
 * a reader is named only the fields they may read.
 *
 *  - the producer (`approvalActivityRow`) keeps the NAMES of the fields put
 *    back in the entry's metadata, never a value, and only for a restore that
 *    put one back: a refused entry and an `unchanged` one keep none;
 *  - the read (`bindApprovalActivityLocale`) narrows that list per reader by
 *    the approvals door's field-visibility answer, in the served metadata and
 *    in the line, and draws each kept field by its label as `GET /meta/object`
 *    serves it in the reader's locale.
 *
 * The rig: the middleware bound on a stub engine (`registerMiddleware`
 * captured, `getSchema` serving the governed object), the real memory i18n
 * service with this plugin's bundles and an app pack translating two field
 * labels, and a field-visibility source answering per user.
 */

import { describe, it, expect } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import {
  approvalActivityRow,
  bindApprovalActivityLocale,
  RESTORED_FIELDS_MEMBER,
} from './approval-activity-feed.js';
import type { FieldVisibilitySource } from './payload-redaction.js';
import { ApprovalsTranslations } from './translations/index.js';

const OBJECT = 'fin_expense';
const SCHEMA = {
  name: OBJECT,
  label: 'Expense',
  fields: {
    id: { label: 'ID', type: 'text' },
    amount: { label: 'Amount', type: 'currency' },
    note: { label: 'Note', type: 'textarea' },
    category: { label: 'Category', type: 'select' },
  },
};

/** Reads every field but `amount`. */
const WITHHELD = 'u_withheld';
/** Reads every field. */
const FULL = 'u_full';
/** Reads only `id`. */
const NONE = 'u_none';

const READABLE: Record<string, string[]> = {
  [WITHHELD]: ['id', 'note', 'category'],
  [FULL]: ['id', 'amount', 'note', 'category'],
  [NONE]: ['id'],
};

const security: FieldVisibilitySource = {
  getReadableFields: async (_object, context: any) => READABLE[context?.userId],
  getQueryableFields: async (_object, context: any) => READABLE[context?.userId],
};

function i18nService() {
  const i18n = createMemoryI18n();
  for (const [locale, data] of Object.entries(ApprovalsTranslations)) i18n.loadTranslations(locale, data as any);
  i18n.loadTranslations('zh-CN', { objects: { [OBJECT]: { fields: { amount: { label: '金额' }, note: { label: '备注' } } } } } as any);
  return i18n;
}

type Middleware = (opCtx: any, next: () => Promise<void>) => Promise<void>;

function bind(source: (() => FieldVisibilitySource | undefined) | undefined = () => security) {
  let middleware: Middleware | undefined;
  const engine = {
    registerMiddleware: (fn: Middleware) => { middleware = fn; },
    getSchema: (name: string) => (name === OBJECT ? SCHEMA : undefined),
  };
  const i18n = i18nService();
  bindApprovalActivityLocale(engine, () => i18n, undefined, source);
  /** Serve `stored` to `context` through the middleware, projecting `fields` when given. */
  return async (stored: Record<string, unknown>, context: Record<string, unknown>, fields?: string[]) => {
    const opCtx: any = { operation: 'find', context, ast: fields ? { fields: [...fields] } : {} };
    await middleware!(opCtx, async () => {
      const projection: string[] | undefined = opCtx.ast.fields;
      const row = projection ? Object.fromEntries(projection.map((f) => [f, stored[f]])) : { ...stored };
      opCtx.result = [row];
    });
    const row = opCtx.result[0] as Record<string, unknown>;
    const metadata = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    return { row, summary: row.summary, metadata };
  };
}

const none = { name: null, avatarUrl: null };
const restoreRow = (over: Record<string, unknown>) => ({
  action: 'restore', object_name: OBJECT, record_id: 'x1', request_id: 'r1', actor_id: null,
  created_at: '2026-12-12T00:00:00.000Z', ...over,
});
const putBack = () => approvalActivityRow(restoreRow({
  restore_outcome: JSON.stringify({ amount: 'restored', category: 'moved', note: 'restored' }),
}), none)!;
const as = (userId: string, locale?: string) => ({ userId, positions: [], permissions: [], ...(locale ? { locale } : {}) });

describe('#40399 R5: the producer keeps the names of the fields put back, never a value', () => {
  it('names each restored field in the metadata, and no skipped one; the stored line names none', () => {
    const row = putBack();
    const metadata = JSON.parse(String(row.metadata));
    expect(metadata[RESTORED_FIELDS_MEMBER]).toEqual(['amount', 'note']);
    expect(row.summary).toBe('Restored to the values before submission');
    expect(String(row.metadata)).not.toMatch(/category/);
  });

  it('a refused entry and an unchanged one keep no field list', () => {
    const refused = approvalActivityRow(restoreRow({
      comment: 'The values before submission were not put back: the write was refused.',
      restore_outcome: JSON.stringify({ category: 'moved' }),
    }), none)!;
    const unchanged = approvalActivityRow(restoreRow({ restore_outcome: JSON.stringify({ amount: 'moved' }) }), none)!;
    expect(JSON.parse(String(refused.metadata))).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
    expect(JSON.parse(String(unchanged.metadata))).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
  });
});

describe('#40399 R5: a reader is named only the fields they may read, by label in their language', () => {
  it('two readers: one withheld a field is named only the other; the other reader is named both', async () => {
    const serve = bind();
    const stored = putBack();
    const withheld = await serve(stored, as(WITHHELD, 'zh-CN'));
    expect(withheld.summary).toBe('已恢复为提交前的值：备注');
    expect(withheld.metadata[RESTORED_FIELDS_MEMBER]).toEqual(['note']);
    const full = await serve(stored, as(FULL, 'zh-CN'));
    expect(full.summary).toBe('已恢复为提交前的值：金额、备注');
    expect(full.metadata[RESTORED_FIELDS_MEMBER]).toEqual(['amount', 'note']);
  });

  it('draws the labels in zh and in en, each joined by its own pack\'s separator', async () => {
    const serve = bind();
    const stored = putBack();
    expect((await serve(stored, as(FULL, 'zh-CN'))).summary).toBe('已恢复为提交前的值：金额、备注');
    expect((await serve(stored, as(FULL, 'en'))).summary).toBe('Restored to the values before submission: Amount, Note');
  });

  it('a reader who may read none of the fields reads the plain line, with no field list and no mark', async () => {
    const serve = bind();
    const served = await serve(putBack(), as(NONE, 'zh-CN'));
    expect(served.summary).toBe('已恢复为提交前的值');
    expect(served.metadata).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
  });

  it('a reader without a locale reads the stored line, its metadata still narrowed', async () => {
    const serve = bind();
    const served = await serve(putBack(), as(WITHHELD));
    expect(served.summary).toBe('Restored to the values before submission');
    expect(served.metadata[RESTORED_FIELDS_MEMBER]).toEqual(['note']);
    const projected = await serve(putBack(), as(WITHHELD), ['id', 'metadata']);
    expect(projected.metadata[RESTORED_FIELDS_MEMBER]).toEqual(['note']);
    expect(Object.keys(projected.row).sort()).toEqual(['id', 'metadata']);
  });

  it('a read that projects only the line is named the fields and served only what it asked for', async () => {
    const serve = bind();
    const served = await serve(putBack(), as(WITHHELD, 'zh-CN'), ['id', 'summary']);
    expect(served.summary).toBe('已恢复为提交前的值：备注');
    expect(Object.keys(served.row).sort()).toEqual(['id', 'summary']);
  });

  it('names no field where the field-visibility source is absent, or throws', async () => {
    const absent = await bind(() => undefined)(putBack(), as(FULL, 'zh-CN'));
    expect(absent.summary).toBe('已恢复为提交前的值');
    expect(absent.metadata).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
    const throwing: FieldVisibilitySource = {
      getReadableFields: async () => { throw new Error('metadata hiccup'); },
      getQueryableFields: async () => ['amount', 'note'],
    };
    const thrown = await bind(() => throwing)(putBack(), as(FULL, 'zh-CN'));
    expect(thrown.summary).toBe('已恢复为提交前的值');
    expect(thrown.metadata).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
  });

  it('a system read is served the stored row whole', async () => {
    const serve = bind();
    const served = await serve(putBack(), { isSystem: true, locale: 'zh-CN' });
    expect(served.summary).toBe('Restored to the values before submission');
    expect(served.metadata[RESTORED_FIELDS_MEMBER]).toEqual(['amount', 'note']);
  });
});

describe('#40399 R5: a refused entry names no field; an unchanged one is not drawn as restored', () => {
  it('a refused entry says the values were not put back and names no field, even to a reader of every field', async () => {
    const serve = bind();
    const stored = approvalActivityRow(restoreRow({
      comment: 'The values before submission were not put back: the write was refused.',
      restore_outcome: JSON.stringify({ category: 'moved' }),
    }), none)!;
    const served = await serve(stored, as(FULL, 'zh-CN'));
    expect(served.summary).toBe('未能恢复为提交前的值');
    expect(served.metadata).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
  });

  it('an unchanged entry is not drawn as restored', async () => {
    const serve = bind();
    const stored = approvalActivityRow(restoreRow({ restore_outcome: JSON.stringify({ amount: 'moved', note: 'not_landed' }) }), none)!;
    const served = await serve(stored, as(FULL, 'zh-CN'));
    expect(served.summary).toBe('没有字段恢复为提交前的值');
    expect(served.summary).not.toMatch(/^已恢复/);
    expect(served.metadata).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
  });
});
