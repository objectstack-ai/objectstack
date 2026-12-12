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

import { describe, it, expect, afterEach } from 'vitest';
import { createMemoryI18n } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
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
      // A refusal keeps no `restored` member; one here shows the refusal, not the outcome, keeps the list out.
      restore_outcome: JSON.stringify({ amount: 'restored', category: 'moved' }),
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
      restore_outcome: JSON.stringify({ amount: 'restored', category: 'moved' }),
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

// ── On the real stack: the plugin binds the read with its field-visibility source ──

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const SUBMITTER = 'u_submitter';
const APPROVER = 'u_approver';
const STACK_READABLE: Record<string, string[]> = {
  [SUBMITTER]: ['id', 'note'],
  [APPROVER]: ['id', 'amount', 'note'],
};
const text = (name: string, label = name) => ({ name, label, type: 'text' as const });
const sheet = {
  name: OBJECT,
  label: 'Expense',
  fields: { id: { ...text('id'), primaryKey: true }, amount: text('amount', 'Amount'), note: text('note', 'Note') },
};
const sysUser = {
  name: 'sys_user', label: 'User', nameField: 'name',
  fields: { id: { ...text('id'), primaryKey: true }, name: text('name'), image: text('image'), email: text('email') },
};
/** `sys_activity` is plugin-audit's; the stand-in declares the columns the stream reads. */
const sysActivity = {
  name: 'sys_activity', label: 'Activity Feed',
  fields: {
    id: { ...text('id'), primaryKey: true },
    timestamp: { name: 'timestamp', label: 'Timestamp', type: 'datetime' as const },
    type: text('type'), summary: text('summary'), actor_id: text('actor_id'), actor_name: text('actor_name'),
    actor_avatar_url: text('actor_avatar_url'), object_name: text('object_name'), record_id: text('record_id'),
    source_object: text('source_object'), source_id: text('source_id'),
    metadata: { name: 'metadata', label: 'Metadata', type: 'textarea' as const },
  },
};

let current: ObjectQL | undefined;
afterEach(async () => {
  try { await current?.destroy(); } catch { /* noop */ }
  current = undefined;
});

async function bootStack() {
  const engine = new ObjectQL();
  current = engine;
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  }), true);
  await engine.init();
  for (const def of [sheet, sysUser, sysActivity, SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalDelegation]) {
    engine.registry.registerObject(def as any, 'approvals-restore-fields-40399', 'approvals-restore-fields-40399');
  }
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  for (const id of [SUBMITTER, APPROVER]) await engine.insert('sys_user', { id, name: id }, { context: SYSTEM } as any);
  const stackSecurity: FieldVisibilitySource = {
    getReadableFields: async (_object, context: any) => STACK_READABLE[context?.userId],
    getQueryableFields: async (_object, context: any) => STACK_READABLE[context?.userId],
  };
  const services: Record<string, unknown> = { objectql: engine, i18n: i18nService(), security: stackSecurity };
  const ctx: any = {
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
      return services[name];
    },
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    hook: () => {},
    logger: { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} },
  };
  await new ApprovalsServicePlugin({ disableAutoHooks: true } as any).start(ctx);
  return { engine, svc: services.approvals as ApprovalService, protocol: new ObjectStackProtocolImplementation(engine as any) };
}

describe('#40399 R5: on the real stack, the plugin narrows a restore entry per reader', () => {
  it('two participants read the same entry: the one withheld a field is named only the other', async () => {
    const { engine, svc, protocol } = await bootStack();
    await engine.insert(OBJECT, { id: 'x1', amount: '10', note: 'n' }, { context: SYSTEM } as any);
    const request: any = await svc.openNodeRequest({
      object: OBJECT, recordId: 'x1', runId: 'run_x1', nodeId: 'review', nodeLabel: 'Review', flowName: 'expense_review',
      config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response' } as any,
      submitterId: SUBMITTER, record: { id: 'x1' },
    }, { userId: SUBMITTER, positions: [], permissions: [] } as any);
    // The restore's row on the trail, as the restore writes it: the producer reads its outcome off the stored row.
    await engine.insert('sys_approval_action', {
      id: 'aact_restore_x1', request_id: String(request.id), object_name: OBJECT, record_id: 'x1',
      step_name: 'review', step_index: 0, action: 'restore', actor_id: null, comment: null,
      restore_outcome: JSON.stringify({ amount: 'restored', note: 'restored' }),
      created_at: '2026-12-12T00:00:01.000Z',
    }, { context: SYSTEM } as any);

    const read = async (userId: string) => {
      const res = await protocol.findData({
        object: 'sys_activity',
        query: { object_name: OBJECT, record_id: 'x1' },
        context: { userId, positions: [], permissions: [], locale: 'zh-CN' },
      });
      const entry = (res.records as any[]).find((r) => JSON.parse(r.metadata).action === 'restore');
      return { summary: entry.summary, metadata: JSON.parse(entry.metadata) };
    };
    const submitter = await read(SUBMITTER);
    expect(submitter.summary).toBe('已恢复为提交前的值：备注');
    expect(submitter.metadata[RESTORED_FIELDS_MEMBER]).toEqual(['note']);
    const approver = await read(APPROVER);
    expect(approver.summary).toBe('已恢复为提交前的值：金额、备注');
    expect(approver.metadata[RESTORED_FIELDS_MEMBER]).toEqual(['amount', 'note']);
  });
});
