// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R5, #40399] The record's activity entry of a restore,
 * as served, names the fields it put back, by their labels in the reader's
 * language, and a reader is named only the fields they may read.
 *
 *  - the producer (`approvalActivityRow`) stores no field name: the restored
 *    field names are never stored where a predicate can reach them;
 *  - the read (`bindApprovalActivityLocale`) resolves the fields put back from
 *    the restore's own outcome, narrows them per reader by the approvals
 *    door's field-visibility answer, in the served metadata and in the line,
 *    and draws each kept field by its label as `GET /meta/object` serves it in
 *    the reader's locale.
 *
 * The rig: the middleware bound on a stub engine (`registerMiddleware`
 * captured, `getSchema` serving the governed object, `find` and
 * `resolveInternalField` serving the trail's restore rows), the real memory
 * i18n service with this plugin's bundles and an app pack translating two
 * field labels, and a field-visibility source answering per user.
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
import type { EngineAggregateOptions, EngineCountOptions } from '@objectstack/spec/data';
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

/** A restore row on the trail, as the stub serves it: `restore_outcome` only by id. */
interface TrailRow { id: string; request_id: string; action: string; restore_outcome?: string }

/** The trail of request `r1`: one restore that put back `amount` and `note`, and moved `category`. */
const PUT_BACK_TRAIL: TrailRow[] = [{
  id: 'aact_r1', request_id: 'r1', action: 'restore',
  restore_outcome: JSON.stringify({ amount: 'restored', category: 'moved', note: 'restored' }),
}];

function bind(
  source: (() => FieldVisibilitySource | undefined) | undefined = () => security,
  trail: TrailRow[] = PUT_BACK_TRAIL,
  internal?: () => never,
) {
  let middleware: Middleware | undefined;
  const engine = {
    registerMiddleware: (fn: Middleware) => { middleware = fn; },
    getSchema: (name: string) => (name === OBJECT ? SCHEMA : undefined),
    find: async (object: string, query: any) => {
      if (object !== 'sys_approval_action') return [];
      const where: Record<string, any> = query?.where ?? {};
      const rows = trail.filter((row: any) => Object.entries(where).every(([key, want]) => {
        if (key.startsWith('$')) throw new Error(`trail double: combinator ${key} is not implemented`);
        if (want && typeof want === 'object') {
          if (!Array.isArray(want.$in)) throw new Error(`trail double: only $in is implemented on ${key}`);
          return want.$in.includes(row[key]);
        }
        return row[key] === want;
      }));
      const page = typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
      // `restore_outcome` is internal: no `find` serves it.
      return page.map(({ restore_outcome: _internal, ...served }) => served);
    },
    resolveInternalField: async (_object: string, ids: readonly string[], field: string) => {
      if (internal) internal();
      return new Map(trail.filter((row) => ids.includes(row.id)).map((row) => [row.id, (row as any)[field] ?? null]));
    },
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

describe('#40399 R5: the stored entry carries no field names', () => {
  it('neither the stored metadata nor the stored line names a field the restore put back or skipped', () => {
    const row = putBack();
    const metadata = JSON.parse(String(row.metadata));
    expect(metadata).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
    expect(row.summary).toBe('Restored to the values before submission');
    expect(String(row.metadata)).not.toMatch(/amount|note|category/);
  });

  it('a refused entry and an unchanged one store no field list', () => {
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
    const stored = putBack();
    const served = await serve(stored, { isSystem: true, locale: 'zh-CN' });
    expect(served.summary).toBe('Restored to the values before submission');
    expect(served.row.metadata).toBe(stored.metadata);
  });

  it('names no field where the request has no restore row, more than one, or its outcome cannot be read', async () => {
    const noRow = await bind(undefined, [])(putBack(), as(FULL, 'zh-CN'));
    const twice = await bind(undefined, [...PUT_BACK_TRAIL, { ...PUT_BACK_TRAIL[0], id: 'aact_r1_again' }])(putBack(), as(FULL, 'zh-CN'));
    const unreadable = await bind(undefined, PUT_BACK_TRAIL, () => { throw new Error('driver hiccup'); })(putBack(), as(FULL, 'zh-CN'));
    for (const served of [noRow, twice, unreadable]) {
      expect(served.summary).toBe('已恢复为提交前的值');
      expect(served.metadata).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
    }
  });

  it('a field list a row arrives with is never served as it came: the restore\'s outcome, narrowed, replaces it', async () => {
    const serve = bind();
    const stored = putBack();
    const arrived = { ...stored, metadata: JSON.stringify({ ...JSON.parse(String(stored.metadata)), [RESTORED_FIELDS_MEMBER]: ['amount', 'category'] }) };
    const served = await serve(arrived, as(WITHHELD, 'zh-CN'));
    expect(served.metadata[RESTORED_FIELDS_MEMBER]).toEqual(['note']);
    const none = await serve(arrived, as(NONE, 'zh-CN'));
    expect(none.metadata).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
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

describe('#40399 R5: the stored entry carries no field names', () => {
  /** Open a request on `recordId` and write its restore row with `outcome`, as the restore writes it. */
  async function restoreOn(rig: Awaited<ReturnType<typeof bootStack>>, recordId: string, outcome: Record<string, string>) {
    await rig.engine.insert(OBJECT, { id: recordId, amount: '10', note: 'n' }, { context: SYSTEM });
    const request: any = await rig.svc.openNodeRequest({
      object: OBJECT, recordId, runId: `run_${recordId}`, nodeId: 'review', nodeLabel: 'Review', flowName: 'expense_review',
      config: { approvers: [{ type: 'user', value: APPROVER }], behavior: 'first_response' } as any,
      submitterId: SUBMITTER, record: { id: recordId },
    }, { userId: SUBMITTER, positions: [], permissions: [] } as any);
    await rig.engine.insert('sys_approval_action', {
      id: `aact_restore_${recordId}`, request_id: String(request.id), object_name: OBJECT, record_id: recordId,
      step_name: 'review', step_index: 0, action: 'restore', actor_id: null, comment: null,
      restore_outcome: JSON.stringify(outcome), created_at: '2026-12-12T00:00:01.000Z',
    }, { context: SYSTEM });
  }

  it('the stored row names no field, and a reader\'s queries over the metadata answer the same whether or not a field was put back', async () => {
    const rig = await bootStack();
    // `amount` is put back on x1 and not on x2; the submitter may not read it.
    await restoreOn(rig, 'x1', { amount: 'restored', note: 'restored' });
    await restoreOn(rig, 'x2', { amount: 'moved', note: 'restored' });

    const stored = async (recordId: string) => {
      const rows: any[] = await rig.engine.find('sys_activity', {
        where: { object_name: OBJECT, record_id: recordId }, context: SYSTEM,
      });
      return rows.map((r) => String(r.metadata));
    };
    const x1 = await stored('x1');
    const x2 = await stored('x2');
    const restoreEntry = (rows: string[]) => rows.find((m) => JSON.parse(m).action === 'restore');
    expect(restoreEntry(x1)).toBeDefined();
    for (const metadata of [...x1, ...x2]) {
      expect(JSON.parse(metadata)).not.toHaveProperty(RESTORED_FIELDS_MEMBER);
      expect(metadata).not.toMatch(/amount|note/);
    }
    expect(restoreEntry(x1)).toBe(restoreEntry(x2));

    const reader = { userId: SUBMITTER, positions: [], permissions: [] } as any;
    const ask = async (recordId: string) => {
      const where = { object_name: OBJECT, record_id: recordId, metadata: { $contains: 'amount' } };
      const settle = async <T>(run: () => Promise<T>) => {
        try { return { value: await run() }; } catch (err: any) { return { code: err?.code, status: err?.status }; }
      };
      const found = await settle(async () => ((await rig.engine.find('sys_activity', { where, context: reader })) as any[]).length);
      const counted = await settle(() => rig.engine.count('sys_activity', { where, context: reader } satisfies EngineCountOptions));
      const grouped = await settle(async () => {
        const groups: any[] = await rig.engine.aggregate('sys_activity', {
          where: { object_name: OBJECT, record_id: recordId },
          groupBy: ['metadata'], aggregations: [{ function: 'count', alias: 'n' }], context: reader,
        } satisfies EngineAggregateOptions);
        return groups.map((g) => `${g.metadata}#${g.n}`).sort();
      });
      return { found, counted, grouped };
    };
    const restored = await ask('x1');
    const notRestored = await ask('x2');
    expect(restored).toEqual(notRestored);
    expect(restored.found).toEqual({ value: 0 });
    expect(restored.counted).toEqual({ value: 0 });
    expect((restored.grouped as { value?: string[] }).value).toHaveLength(2);
  });
});
