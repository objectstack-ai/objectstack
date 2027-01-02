// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { DatasetSelection } from '@objectstack/spec/contracts';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import {
  resolveDimensionLabels,
  createOrderLabelResolver,
  withServedLabelTargets,
  withLabelFetchCache,
  pickDisplayField,
  formatDateBucket,
  organizationUnitLabelsOf,
  type DimensionLabelDeps,
  type FieldMetaLite,
} from '../dimension-labels.js';

// ── Field maps the fake engine exposes ──────────────────────────────────
const TASK_FIELDS: Record<string, FieldMetaLite> = {
  status: {
    type: 'select',
    options: [
      { value: 'backlog', label: 'Backlog' },
      { value: 'in_review', label: 'In Review' },
      { value: 'done', label: 'Done' },
    ],
  },
  account: { type: 'lookup', reference: 'crm_account' },
  // #16390 — the other two members of the same declared reference class. The
  // `user` one deliberately omits `reference`: its target is a constant of the
  // type, and metadata authored without it is fully specified.
  assignee: { type: 'user' },
  parent: { type: 'tree', reference: 'task' },
  created_at: { type: 'date' },
};
const ACCOUNT_FIELDS: Record<string, FieldMetaLite> = {
  name: { type: 'text' },
  region: { type: 'text' },
};

function deps(overrides: Partial<DimensionLabelDeps> = {}): DimensionLabelDeps {
  return {
    getObjectFields: (obj) =>
      obj === 'task' ? TASK_FIELDS : obj === 'crm_account' ? ACCOUNT_FIELDS : undefined,
    fetchRecordLabels: async (target, ids) => {
      const byTarget: Record<string, Record<string, string>> = {
        crm_account: { acc1: 'Acme Corp', acc2: 'Globex' },
        sys_user: { usr_ada: 'Ada Lovelace' },
        task: { tsk_root: 'Root Task' },
      };
      const names = byTarget[target] ?? {};
      const m = new Map<unknown, string>();
      for (const id of ids) if (names[String(id)]) m.set(id, names[String(id)]);
      return m;
    },
    ...overrides,
  };
}

describe('resolveDimensionLabels', () => {
  it('maps a select dimension value → option label', async () => {
    const rows = [
      { status: 'backlog', task_count: 5 },
      { status: 'done', task_count: 3 },
    ];
    await resolveDimensionLabels('task', [{ name: 'status', field: 'status' }], rows, deps());
    expect(rows).toEqual([
      { status: 'Backlog', task_count: 5 },
      { status: 'Done', task_count: 3 },
    ]);
  });

  it('maps a lookup dimension id → related record display name', async () => {
    const rows = [
      { account: 'acc1', budget_sum: 800000 },
      { account: 'acc2', budget_sum: 200000 },
    ];
    await resolveDimensionLabels('task', [{ name: 'account', field: 'account' }], rows, deps());
    expect(rows).toEqual([
      { account: 'Acme Corp', budget_sum: 800000 },
      { account: 'Globex', budget_sum: 200000 },
    ]);
  });

  // ── #16390 — the same class, the same reading ─────────────────────────
  it('maps a user dimension id → the referenced user\'s display name', async () => {
    const rows = [{ assignee: 'usr_ada', budget_sum: 3 }];
    await resolveDimensionLabels('task', [{ name: 'assignee', field: 'assignee' }], rows, deps());
    // The field declares no `reference`; `sys_user` is the constant of the type.
    expect(rows).toEqual([{ assignee: 'Ada Lovelace', budget_sum: 3 }]);
  });

  it('maps a tree dimension id → the referenced record\'s display name', async () => {
    const rows = [{ parent: 'tsk_root', budget_sum: 4 }];
    await resolveDimensionLabels('task', [{ name: 'parent', field: 'parent' }], rows, deps());
    expect(rows).toEqual([{ parent: 'Root Task', budget_sum: 4 }]);
  });

  it('leaves an unresolved user id untouched, exactly as an unresolved lookup id is', async () => {
    const rows = [{ assignee: 'usr_gone', budget_sum: 1 }];
    await resolveDimensionLabels('task', [{ name: 'assignee', field: 'assignee' }], rows, deps());
    expect(rows).toEqual([{ assignee: 'usr_gone', budget_sum: 1 }]);
  });

  it('leaves an unresolved lookup id untouched (no blanks)', async () => {
    const rows = [{ account: 'orphan', budget_sum: 1 }];
    await resolveDimensionLabels('task', [{ name: 'account', field: 'account' }], rows, deps());
    expect(rows).toEqual([{ account: 'orphan', budget_sum: 1 }]);
  });

  it('formats a date dimension value to a human bucket label', async () => {
    // epoch-ms for 2026-04-15T00:00:00Z
    const ts = Date.UTC(2026, 3, 15);
    const rows = [{ created_at: ts, task_count: 2 }];
    await resolveDimensionLabels(
      'task',
      [{ name: 'created_at', field: 'created_at', type: 'date', dateGranularity: 'month' }],
      rows,
      deps(),
    );
    expect(rows).toEqual([{ created_at: '2026-04', task_count: 2 }]);
  });

  it('is a no-op for a plain string dimension', async () => {
    const rows = [{ progress: '50', task_count: 2 }];
    await resolveDimensionLabels('task', [{ name: 'progress', field: 'progress' }], rows, deps());
    expect(rows).toEqual([{ progress: '50', task_count: 2 }]);
  });

  it('does nothing when the object is unknown to the engine', async () => {
    const rows = [{ status: 'backlog', n: 1 }];
    await resolveDimensionLabels('mystery', [{ name: 'status', field: 'status' }], rows, deps());
    expect(rows).toEqual([{ status: 'backlog', n: 1 }]);
  });

  it('only fetches lookup labels once per distinct id set', async () => {
    let calls = 0;
    const rows = [
      { account: 'acc1', n: 1 },
      { account: 'acc1', n: 2 },
      { account: 'acc2', n: 3 },
    ];
    const d = deps({
      fetchRecordLabels: async (_t, ids) => {
        calls++;
        expect(ids.sort()).toEqual(['acc1', 'acc2']); // de-duped
        return new Map<unknown, string>([['acc1', 'Acme Corp'], ['acc2', 'Globex']]);
      },
    });
    await resolveDimensionLabels('task', [{ name: 'account', field: 'account' }], rows, d);
    expect(calls).toBe(1);
    expect(rows.map((r) => r.account)).toEqual(['Acme Corp', 'Acme Corp', 'Globex']);
  });

  // ── #3602 — the label lookup must carry the REFERENCED object's read scope ──
  describe('lookup label read scope (#3602)', () => {
    it('passes the referenced object scope through to fetchRecordLabels', async () => {
      let seenScope: unknown = 'UNSET';
      let seenTarget: string | undefined;
      const d = deps({
        fetchRecordLabels: async (target, ids, scope) => {
          seenTarget = target;
          seenScope = scope;
          return new Map<unknown, string>(ids.map((id) => [id, `name-${String(id)}`]));
        },
      });
      const rows = [{ account: 'acc1', n: 1 }];
      // resolveScope returns the referenced object's own RLS predicate.
      await resolveDimensionLabels('task', [{ name: 'account', field: 'account' }], rows, d, (target) => {
        expect(target).toBe('crm_account'); // the REFERENCED object, not the base
        return { organization_id: 'org_A' };
      });
      expect(seenTarget).toBe('crm_account');
      expect(seenScope).toEqual({ organization_id: 'org_A' });
    });

    it('fails CLOSED: when the scope cannot be resolved, the id is left raw (no unscoped fetch)', async () => {
      let fetched = false;
      const d = deps({
        fetchRecordLabels: async (_t, ids) => {
          fetched = true;
          return new Map<unknown, string>(ids.map((id) => [id, 'LEAKED NAME']));
        },
      });
      const rows = [{ account: 'acc1', n: 1 }];
      await resolveDimensionLabels('task', [{ name: 'account', field: 'account' }], rows, d, () => {
        throw new Error('security service unavailable');
      });
      // The label fetch must NOT have run, and the raw id must survive.
      expect(fetched).toBe(false);
      expect(rows).toEqual([{ account: 'acc1', n: 1 }]);
    });

    it('a select dimension is unaffected by scope resolution (no referenced object)', async () => {
      let scopeCalls = 0;
      const rows = [{ status: 'backlog', n: 1 }];
      await resolveDimensionLabels('task', [{ name: 'status', field: 'status' }], rows, deps(), () => {
        scopeCalls++;
        return undefined;
      });
      // A select dimension resolves from field metadata alone — it reads no
      // other object, so there is no target scope to resolve. This stays true
      // after #16390 widened the reference class; the positive counterpart for
      // the four members that DO read another object is the next case.
      expect(scopeCalls).toBe(0);
      expect(rows).toEqual([{ status: 'Backlog', n: 1 }]);
    });

    it('#16390 — a user and a tree dimension resolve the REFERENCED object scope, same as lookup', async () => {
      const asked: string[] = [];
      const seen: Array<{ target: string; scope: unknown }> = [];
      const d = deps({
        fetchRecordLabels: async (target, ids, scope) => {
          seen.push({ target, scope });
          return new Map<unknown, string>(ids.map((id) => [id, `name-${String(id)}`]));
        },
      });
      const rows = [{ account: 'acc1', assignee: 'usr_ada', parent: 'tsk_root', n: 1 }];
      await resolveDimensionLabels(
        'task',
        [
          { name: 'account', field: 'account' },
          { name: 'assignee', field: 'assignee' },
          { name: 'parent', field: 'parent' },
        ],
        rows,
        d,
        (target) => {
          asked.push(target);
          return { organization_id: 'org_A' };
        },
      );
      // Turning a user id into a name is a read of `sys_user`; it must carry
      // that object's own RLS, not the base object's.
      expect(asked).toEqual(['crm_account', 'sys_user', 'task']);
      expect(seen).toEqual([
        { target: 'crm_account', scope: { organization_id: 'org_A' } },
        { target: 'sys_user', scope: { organization_id: 'org_A' } },
        { target: 'task', scope: { organization_id: 'org_A' } },
      ]);
    });

    it('no resolver (no security configured) → unscoped fetch, unchanged behaviour', async () => {
      let seenScope: unknown = 'UNSET';
      const d = deps({
        fetchRecordLabels: async (_t, ids, scope) => {
          seenScope = scope;
          return new Map<unknown, string>(ids.map((id) => [id, 'Acme Corp']));
        },
      });
      const rows = [{ account: 'acc1', n: 1 }];
      await resolveDimensionLabels('task', [{ name: 'account', field: 'account' }], rows, d /* no resolveScope */);
      expect(seenScope).toBeUndefined();
      expect(rows).toEqual([{ account: 'Acme Corp', n: 1 }]);
    });
  });

  // ── #16773 — select option label i18n ───────────────────────────────────
  describe('select option i18n (#16773)', () => {
    it('routes a select dimension through translateSelectOptions when the plugin wires one, using the request locale', async () => {
      const seen: Array<{ objectName: string; fieldName: string; locale: string | undefined }> = [];
      const d = deps({
        translateSelectOptions: (objectName, fieldName, options, locale) => {
          seen.push({ objectName, fieldName, locale });
          return options.map((o) => (o.value === 'backlog' ? { ...o, label: '待办' } : o));
        },
      });
      const rows = [{ status: 'backlog', n: 1 }, { status: 'done', n: 2 }];
      await resolveDimensionLabels(
        'task',
        [{ name: 'status', field: 'status' }],
        rows,
        d,
        undefined,
        { locale: 'zh-CN' } as any,
      );
      expect(seen).toEqual([{ objectName: 'task', fieldName: 'status', locale: 'zh-CN' }]);
      // Only the translated option changed; an option the translator didn't
      // touch (`done`) still renders its AUTHORED label ('Done') — from the
      // returned array, not silently dropped.
      expect(rows).toEqual([{ status: '待办', n: 1 }, { status: 'Done', n: 2 }]);
    });

    it('falls back to the field\'s own authored label when translateSelectOptions declines (no i18n / nothing for this locale)', async () => {
      const d = deps({ translateSelectOptions: () => undefined });
      const rows = [{ status: 'backlog', n: 1 }];
      await resolveDimensionLabels(
        'task',
        [{ name: 'status', field: 'status' }],
        rows,
        d,
        undefined,
        { locale: 'fr-FR' } as any,
      );
      expect(rows).toEqual([{ status: 'Backlog', n: 1 }]);
    });

    it('behaves exactly as before when the plugin declares no translateSelectOptions capability at all', async () => {
      const rows = [{ status: 'backlog', n: 1 }];
      await resolveDimensionLabels('task', [{ name: 'status', field: 'status' }], rows, deps() /* no translator */);
      expect(rows).toEqual([{ status: 'Backlog', n: 1 }]);
    });

    // The dotted/cross-object CONTROL (#16773): a relationship-path field name
    // (`account.region`) never matches a key in the BASE object's own field
    // map, so `resolveDimensionLabels` skips it entirely via `if (!meta)
    // continue` — select-branch translation included. This is the measured
    // reason the dotted arm needs no change: it never reaches this file's
    // select branch in the first place, on EITHER strategy, regardless of
    // `translateSelectOptions`.
    it('a dotted cross-object field name never matches the base object field map — left untouched, translateSelectOptions never consulted', async () => {
      let called = false;
      const d = deps({ translateSelectOptions: () => { called = true; return undefined; } });
      const rows = [{ region: 'backlog', n: 1 }]; // arbitrary raw value; must survive verbatim
      await resolveDimensionLabels(
        'task',
        [{ name: 'region', field: 'account.region' }],
        rows,
        d,
        undefined,
        { locale: 'zh-CN' } as any,
      );
      expect(called).toBe(false);
      expect(rows).toEqual([{ region: 'backlog', n: 1 }]);
    });
  });
});

describe('formatDateBucket', () => {
  const ts = Date.UTC(2026, 3, 15); // 2026-04-15
  it('formats per granularity', () => {
    expect(formatDateBucket(ts, 'year')).toBe('2026');
    expect(formatDateBucket(ts, 'quarter')).toBe('2026-Q2');
    expect(formatDateBucket(ts, 'month')).toBe('2026-04');
    expect(formatDateBucket(ts, 'day')).toBe('2026-04-15');
    expect(formatDateBucket(ts, undefined)).toBe('2026-04-15');
  });
  it('parses epoch-ms numeric strings and ISO strings', () => {
    expect(formatDateBucket(String(ts), 'month')).toBe('2026-04');
    expect(formatDateBucket('2026-04-15T10:00:00Z', 'month')).toBe('2026-04');
  });
  it('parses epoch-seconds', () => {
    expect(formatDateBucket(String(Math.floor(ts / 1000)), 'month')).toBe('2026-04');
  });
  it('returns the input unchanged when not a parseable date', () => {
    expect(formatDateBucket('not-a-date', 'month')).toBe('not-a-date');
    expect(formatDateBucket(null)).toBe(null);
  });
});

describe('pickDisplayField', () => {
  // The console searches a list of these labels by the same field; its test
  // holds this same table (`DashboardFilterBar.optionsSearch-42822.test.tsx`,
  // `ui/packages/plugin-dashboard/src/__tests__/`).
  it.each<[string, { nameField?: string; fields: Record<string, FieldMetaLite & { system?: boolean }> }, string]>([
    ['the declared title', { nameField: 'code', fields: { name: { type: 'text' }, code: { type: 'text' } } }, 'code'],
    ['a declared title the field map lacks', { nameField: 'ghost', fields: { amount: { type: 'number' }, code: { type: 'text' } } }, 'code'],
    ['a name-ish field before the first text field', { fields: { code: { type: 'text' }, last_name: { type: 'text' } } }, 'last_name'],
    ['never the injected queue column', { fields: { queue: { type: 'text', system: true }, code: { type: 'text' } } }, 'code'],
    ['an author\'s own queue field', { fields: { queue: { type: 'text' }, amount: { type: 'number' } } }, 'queue'],
    ['a conventional name no title is derived from', { fields: { amount: { type: 'number' }, name: { type: 'autonumber' } } }, 'name'],
  ])('labels a record by %s', (_case, target, title) => {
    expect(pickDisplayField(target.fields, target.nameField)).toBe(title);
  });

  it('prefers name > title > label', () => {
    expect(pickDisplayField({ title: { type: 'text' }, name: { type: 'text' } })).toBe('name');
    expect(pickDisplayField({ label: { type: 'text' }, title: { type: 'text' } })).toBe('title');
  });
  it('falls back to the first text-like field', () => {
    expect(pickDisplayField({ amount: { type: 'number' }, code: { type: 'text' } })).toBe('code');
  });
  it('returns undefined when nothing suitable exists', () => {
    expect(pickDisplayField({ amount: { type: 'number' } })).toBeUndefined();
    expect(pickDisplayField(undefined)).toBeUndefined();
  });

  // The target's declared title (ADR-0079 `nameField`) comes first.
  const ORDER_FIELDS: Record<string, FieldMetaLite> = {
    // The platform-injected ownership column: text, ahead of the title, null
    // on every row.
    queue: { type: 'text', system: true } as FieldMetaLite,
    order_number: { type: 'autonumber' },
    amount: { type: 'number' },
  };
  it('reads the declared nameField before the convention (an autonumber title)', () => {
    expect(pickDisplayField(ORDER_FIELDS, 'order_number')).toBe('order_number');
    // …over a `name` field too: the declaration names the record's title.
    expect(pickDisplayField({ name: { type: 'text' }, code: { type: 'text' } }, 'code')).toBe('code');
  });
  it('CONTROL — a nameField naming the `name` field, or none at all, picks as before', () => {
    const fields = { title: { type: 'text' }, name: { type: 'text' } };
    expect(pickDisplayField(fields, 'name')).toBe('name');
    expect(pickDisplayField(fields, undefined)).toBe('name');
    expect(pickDisplayField(fields, '')).toBe('name');
  });
  it('answers nothing when only the injected `queue` column is text', () => {
    expect(pickDisplayField(ORDER_FIELDS)).toBeUndefined();
    expect(pickDisplayField(ORDER_FIELDS, 'ghost')).toBeUndefined();
  });
  it('answers a formula title: it is what the record is called', () => {
    const fields = { first_name: { type: 'text' }, full_name: { type: 'formula' } };
    expect(pickDisplayField(fields, 'full_name')).toBe('full_name');
  });
});

describe('AnalyticsService.queryDataset — label resolution (integration)', () => {
  const dataset = DatasetSchema.parse({
    name: 'task_metrics',
    label: 'Task Metrics',
    object: 'task',
    dimensions: [
      { name: 'status', field: 'status', type: 'string' },
      { name: 'account', field: 'account', type: 'lookup' },
    ],
    measures: [{ name: 'task_count', aggregate: 'count' }],
  });

  function service() {
    return new AnalyticsService({
      queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
      executeAggregate: async (object, { groupBy }) => {
        // Lookup name fetch: group by id + display field → return (id, name) rows.
        if (object === 'crm_account' && groupBy?.includes('name')) {
          return [
            { id: 'acc1', name: 'Acme Corp', _c: 1 },
            { id: 'acc2', name: 'Globex', _c: 1 },
          ];
        }
        // Primary aggregate: grouped by the selected dimension (raw values).
        if (groupBy?.includes('status')) {
          return [
            { status: 'backlog', task_count: 5 },
            { status: 'done', task_count: 3 },
          ];
        }
        return [
          { account: 'acc1', task_count: 4 },
          { account: 'acc2', task_count: 2 },
        ];
      },
      labelResolver: {
        getObjectFields: (obj) =>
          obj === 'task' ? TASK_FIELDS : obj === 'crm_account' ? ACCOUNT_FIELDS : undefined,
        // Reuse the real plugin shape: fetch via the same executeAggregate path is
        // exercised by the e2e build; here we resolve directly for a focused unit.
        fetchRecordLabels: async (_t, ids) => {
          const names: Record<string, string> = { acc1: 'Acme Corp', acc2: 'Globex' };
          const m = new Map<unknown, string>();
          for (const id of ids) if (names[String(id)]) m.set(id, names[String(id)]);
          return m;
        },
      },
    });
  }

  it('returns select option labels for a select dimension', async () => {
    const res = await service().queryDataset(dataset, { dimensions: ['status'], measures: ['task_count'] });
    expect(res.rows).toEqual([
      { status: 'Backlog', task_count: 5 },
      { status: 'Done', task_count: 3 },
    ]);
  });

  it('returns related-record names for a lookup dimension', async () => {
    const res = await service().queryDataset(dataset, { dimensions: ['account'], measures: ['task_count'] });
    expect(res.rows).toEqual([
      { account: 'Acme Corp', task_count: 4 },
      { account: 'Globex', task_count: 2 },
    ]);
  });

  it('resolves labels on server-side totals rows (#1753)', async () => {
    const res = await service().queryDataset(dataset, {
      dimensions: ['status', 'account'],
      measures: ['task_count'],
      totals: { groupings: [['account']] },
    });
    expect(res.totals).toEqual([{
      dimensions: ['account'],
      rows: [
        { account: 'Acme Corp', task_count: 4 },
        { account: 'Globex', task_count: 2 },
      ],
    }]);
  });

  it('#16773 — a same-object select dimension renders the LOCALIZED option label end to end when the plugin bridge wires translateSelectOptions', async () => {
    const svc = new AnalyticsService({
      queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
      executeAggregate: async () => [
        { status: 'backlog', task_count: 5 },
        { status: 'done', task_count: 3 },
      ],
      labelResolver: {
        getObjectFields: (obj) => (obj === 'task' ? TASK_FIELDS : undefined),
        fetchRecordLabels: async () => new Map(),
        translateSelectOptions: (objectName, fieldName, options, locale) => {
          if (objectName !== 'task' || fieldName !== 'status' || locale !== 'zh-CN') return undefined;
          const zh: Record<string, string> = { backlog: '待办', in_review: '审核中', done: '完成' };
          return options.map((o) => (typeof o.value === 'string' && zh[o.value] ? { ...o, label: zh[o.value] } : o));
        },
      },
    });
    const statusOnly = DatasetSchema.parse({
      name: 'task_status',
      label: 'Task Status',
      object: 'task',
      dimensions: [{ name: 'status', field: 'status', type: 'string' }],
      measures: [{ name: 'task_count', aggregate: 'count' }],
    });
    const res = await svc.queryDataset(
      statusOnly,
      { dimensions: ['status'], measures: ['task_count'] },
      { tenantId: 'org_A', locale: 'zh-CN' } as any,
    );
    expect(res.rows).toEqual([
      { status: '待办', task_count: 5 },
      { status: '完成', task_count: 3 },
    ]);
  });

  it('enriches measure fields with their display label + format', async () => {
    const labelledDataset = DatasetSchema.parse({
      name: 'sales_metrics',
      label: 'Sales',
      object: 'task',
      dimensions: [{ name: 'status', field: 'status', type: 'string' }],
      measures: [{ name: 'spent_sum', aggregate: 'sum', field: 'spent', label: 'Total Spent', format: '$0,0' }],
    });
    const svc = new AnalyticsService({
      queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
      executeAggregate: async () => [{ status: 'backlog', spent_sum: 616000 }],
    });
    const res = await svc.queryDataset(labelledDataset, { dimensions: ['status'], measures: ['spent_sum'] });
    const field = res.fields.find((f) => f.name === 'spent_sum');
    expect(field).toMatchObject({ name: 'spent_sum', label: 'Total Spent', format: '$0,0' });
  });
});

// ── a relationship-path dimension reads its column on the hop object ────
//
// `columnObject` is what the service hands in: the object the path's last hop
// reaches, named by the hop resolver the query joins with (`columnObjectOf`).
// The label passes read the column's meta there; they walk no path themselves.
describe('relationship-path dimensions — labelled from the column on the hop object', () => {
  const HOP_FIELDS: Record<string, Record<string, FieldMetaLite>> = {
    task: { account: { type: 'lookup', reference: 'crm_account' } },
    crm_account: {
      name: { type: 'text' },
      owner: { type: 'user' },
      tier: { type: 'select', options: [{ value: 'gold', label: 'Gold' }] },
    },
  };
  const hopDeps = (overrides: Partial<DimensionLabelDeps> = {}) =>
    deps({ getObjectFields: (obj) => HOP_FIELDS[obj], ...overrides });

  it('maps `account.owner` (a user column on the hop object) id → the user\'s name', async () => {
    const rows = [{ owner: 'usr_ada', n: 1 }];
    await resolveDimensionLabels(
      'task', [{ name: 'owner', field: 'account.owner', columnObject: 'crm_account' }], rows, hopDeps(),
    );
    expect(rows).toEqual([{ owner: 'Ada Lovelace', n: 1 }]);
  });

  it('maps a select column on the hop object, translated under THAT object and column', async () => {
    const asked: string[] = [];
    const rows = [{ tier: 'gold' }];
    await resolveDimensionLabels(
      'task', [{ name: 'tier', field: 'account.tier', columnObject: 'crm_account' }], rows,
      hopDeps({
        translateSelectOptions: (object, field, options) => {
          asked.push(`${object}.${field}`);
          return options.map((o) => ({ ...o, label: `${o.label} (zh)` }));
        },
      }),
      undefined,
      { locale: 'zh-CN' } as never,
    );
    expect(asked).toEqual(['crm_account.tier']);
    expect(rows).toEqual([{ tier: 'Gold (zh)' }]);
  });

  it('leaves a path no one resolved (no `columnObject`) as its stored id', async () => {
    const rows = [{ owner: 'usr_ada' }];
    await resolveDimensionLabels('task', [{ name: 'owner', field: 'account.owner' }], rows, hopDeps());
    expect(rows).toEqual([{ owner: 'usr_ada' }]);
  });

  it('the sort-key pass reads the same column: label-bearing, and keyed by the user\'s name', async () => {
    const order = createOrderLabelResolver(
      'task', [{ name: 'owner', field: 'account.owner', columnObject: 'crm_account' }], hopDeps(),
    );
    expect(order.isLabelBearing('owner')).toBe(true);
    expect(await order.resolveLabels('owner', ['usr_ada'])).toEqual(new Map([['usr_ada', 'Ada Lovelace']]));
    // Without the hop object, the path is not label-bearing (the stored value sorts).
    const unresolved = createOrderLabelResolver('task', [{ name: 'owner', field: 'account.owner' }], hopDeps());
    expect(unresolved.isLabelBearing('owner')).toBe(false);
  });
});

/**
 * [ADR-0158] A dimension that holds unit codes renders each unit's label, by
 * the rule the grid, the form and the record page show it by, over the
 * plugin's real composition: a real engine as `data`, an i18n service as
 * `i18n`. `sys_unit` is a stand-in here (the object is platform-objects').
 */
describe('unit code dimensions render the unit label', () => {
  const NAMES: Record<string, Record<string, string>> = {
    'zh-CN': { H87: '件', KGM: '千克', XBX: '盒' },
    ja: { H87: '個', KGM: 'キログラム', XBX: '箱' },
  };
  const i18n = {
    getLocales: () => Object.keys(NAMES),
    getTranslations: () => ({}),
    loadTranslations: () => {},
    t: (key: string, locale: string) => NAMES[locale]?.[key.replace('messages.standardUnit', '')] ?? key,
  };
  const STOCK = {
    name: 'uc_stock',
    label: 'Stock',
    fields: {
      site: { name: 'site', label: 'Site', type: 'text' as const },
      unit: { name: 'unit', label: 'Unit', type: 'text' as const, unitConfig: { unitMode: 'code' as const } },
      quantity: { name: 'quantity', label: 'Quantity', type: 'number' as const, unitConfig: { unitMode: 'record' as const, unitField: 'uom' } },
      // Declares nothing: a unit code field only because `quantity` names it.
      uom: { name: 'uom', label: 'UoM', type: 'text' as const },
      note: { name: 'note', label: 'Note', type: 'text' as const },
    },
  };
  const UNIT = {
    name: 'sys_unit',
    label: 'Unit of Measure',
    fields: {
      code: { name: 'code', label: 'Code', type: 'text' as const },
      label: { name: 'label', label: 'Label', type: 'text' as const },
      retired: { name: 'retired', label: 'Retired', type: 'boolean' as const },
    },
  };
  const UNITS = [
    { code: 'JIN1', label: 'Jin', retired: false },
    { code: 'BOX_12', label: 'Case', retired: false },
    { code: 'BOX_24', label: 'case ', retired: false },
    { code: 'CTN_50', label: '件', retired: false },
    { code: 'OLD_1', label: 'Old sack', retired: true },
  ];
  const CODES = ['H87', 'KGM', 'JIN1', 'BOX_12', 'BOX_24', 'OLD_1', 'NOPE_9'];
  const DATASET = DatasetSchema.parse({
    name: 'uc_stock_metrics',
    label: 'Stock metrics',
    object: 'uc_stock',
    dimensions: ['site', 'unit', 'uom', 'note'].map((name) => ({ name, field: name, type: 'string' })),
    measures: [{ name: 'lines', aggregate: 'count' }],
  });
  const quiet = { debug() {}, info() {}, warn: vi.fn(), error() {}, child() { return quiet; } };

  let engine: ObjectQL;
  let analytics: AnalyticsService;
  let unitReads = 0;
  let refuseUnits: Error | undefined;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registerApp({ id: 'com.test.uc', name: 'uc', objects: [STOCK, UNIT] } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    for (const unit of UNITS) await engine.insert('sys_unit', { ...unit } as never);
    // Written past the engine: a code resting from before its unit went away.
    for (const [i, code] of CODES.entries()) {
      await driver.create('uc_stock', {
        id: `s${i}`, organization_id: DEFAULT_ORGANIZATION_ID, site: i % 2 ? 'B' : 'A', unit: code, uom: code, note: code, quantity: i + 1,
      });
    }
    engine.registerMiddleware(async (op: { object?: string }, next: () => Promise<void>) => {
      if (op.object === 'sys_unit') {
        unitReads++;
        if (refuseUnits) throw refuseUnits;
      }
      await next();
    });
    const registered: Record<string, unknown> = {};
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => (name === 'data' ? engine : name === 'i18n' ? i18n : registered[name]),
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    analytics = registered.analytics as AnalyticsService;
  });
  beforeEach(() => {
    unitReads = 0;
    refuseUnits = undefined;
    quiet.warn.mockClear();
  });
  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const query = (selection: Partial<DatasetSelection>, locale?: string) =>
    analytics.queryDataset(DATASET, { measures: ['lines'], ...selection } as DatasetSelection, (locale ? { locale } : {}) as never);
  /** `code → label` as one answer shows it, the code read off the drill sidecar. */
  const shownBy = async (dimension: string, locale?: string) => {
    const res = await query({ dimensions: [dimension] }, locale);
    return Object.fromEntries(res.rows.map((row, i) => [res.drillRawRows![i]![dimension], row[dimension]]));
  };

  const ENGLISH = {
    H87: 'piece', KGM: 'kilogram', JIN1: 'Jin',
    // Two units a reader cannot tell apart by label, and standard XCS is "case" too.
    BOX_12: 'Case (BOX_12)', BOX_24: 'case (BOX_24)',
    // A retired unit, and a code no unit has.
    OLD_1: 'OLD_1', NOPE_9: 'NOPE_9',
  };

  it('names a standard unit in the reader\'s language and an organization unit by its label', async () => {
    expect(await shownBy('unit')).toEqual(ENGLISH);
    // H87 shares its Chinese name with the organization's CTN_50, which no row
    // of this answer holds: the units decide, not the answer.
    expect(await shownBy('unit', 'zh-CN')).toEqual({ ...ENGLISH, H87: '件 (H87)', KGM: '千克' });
    expect(await shownBy('unit', 'ja')).toEqual({ ...ENGLISH, H87: '個', KGM: 'キログラム' });
  });

  it('labels a text field a quantity names as its unitField, and leaves any other text alone', async () => {
    expect(await shownBy('uom')).toEqual(ENGLISH);
    expect(await shownBy('note')).toEqual(Object.fromEntries(CODES.map((c) => [c, c])));
  });

  it('keeps one row per code, drills and filters by the code, and labels totals alike', async () => {
    const res = await query({ dimensions: ['unit', 'site'], totals: { groupings: [['unit'], []] } });
    expect(res.drillRawRows!.map((r) => r.unit).sort()).toEqual([...CODES].sort());
    expect(new Set(res.rows.map((r) => r.unit)).size).toBe(CODES.length);
    const totals = res.totals!.find((t) => t.dimensions.length === 1)!.rows.map((r) => r.unit);
    expect([...totals].sort()).toEqual(res.rows.map((r) => r.unit).sort());

    const one = await query({ dimensions: ['unit'], runtimeFilter: { unit: 'BOX_12' } });
    expect(one.rows).toEqual([{ unit: 'Case (BOX_12)', lines: 1 }]);
  });

  it('orders and windows by the label, on one read of the units per query', async () => {
    const res = await query({ dimensions: ['unit'], order: { unit: 'asc' }, limit: 4 });
    const byLabel = Object.values(ENGLISH).sort((a, b) => a.localeCompare(b));
    expect(res.rows.map((r) => r.unit)).toEqual(byLabel.slice(0, 4));
    expect(byLabel).not.toEqual([...CODES].sort((a, b) => a.localeCompare(b)).map((c) => ENGLISH[c as keyof typeof ENGLISH]));
    expect(unitReads).toBe(1);

    unitReads = 0;
    await query({ dimensions: ['note'] });
    expect(unitReads).toBe(0);
  });

  it.each([
    ['refused', Object.assign(new Error('no read on sys_unit'), { status: 403, code: 'PERMISSION_DENIED' }), 0],
    ['failed', new Error('connection lost'), 1],
  ])('a %s read of the units leaves the organization codes bare and still answers, sorted or not', async (_kind, error, warnings) => {
    refuseUnits = error;
    const bare = { ...Object.fromEntries(CODES.map((c) => [c, c])), H87: 'piece', KGM: 'kilogram' };
    expect(await shownBy('unit')).toEqual(bare);
    expect(quiet.warn).toHaveBeenCalledTimes(warnings);
    const sorted = await query({ dimensions: ['unit'], order: { unit: 'asc' } });
    expect(sorted.rows.map((r) => r.unit)).toEqual(Object.values(bare).sort((a, b) => a.localeCompare(b)));
  });

  it('a unit scope that cannot be resolved leaves the organization codes bare', async () => {
    const rows = [{ unit: 'JIN1' }, { unit: 'H87' }];
    const fetchOrganizationUnitLabels = vi.fn(async () => new Map<unknown, string>([['JIN1', 'Jin']]));
    await resolveDimensionLabels(
      'uc_stock',
      [{ name: 'unit', field: 'unit' }],
      rows,
      { getObjectFields: () => STOCK.fields, fetchRecordLabels: async () => new Map(), fetchOrganizationUnitLabels },
      () => { throw new Error('unresolvable'); },
    );
    expect(rows).toEqual([{ unit: 'JIN1' }, { unit: 'piece' }]);
    expect(fetchOrganizationUnitLabels).not.toHaveBeenCalled();
  });

  it('a code two organizations hold is labelled when they agree and bare when they do not', () => {
    // One group per distinct (code, label, retired), so agreement is one row.
    expect(organizationUnitLabelsOf([
      { code: 'BAG_1', label: 'Bag', retired: false },
      { code: 'TIN_1', label: 'Tin', retired: false },
      { code: 'TIN_1', label: 'Can', retired: false },
      { code: 'TIN_1', label: 'Jar', retired: false },
      { code: 'JAR_1', label: 'Jar', retired: 0 },
      { code: 'JAR_1', label: 'Jar', retired: 1 },
    ])).toEqual(new Map([['BAG_1', 'Bag']]));
  });
});

// ── #48227 — what a caller who may not read the record is shown ──────────────
describe('[#48227] a reference to a record the caller cannot read', () => {
  const SCOPE = { organization_id: 'org_A' };
  const scoped = () => SCOPE;
  const NAMES: Record<string, string> = { a1: 'Zebra' };
  const hidden = (declared: boolean, overrides: Partial<DimensionLabelDeps> = {}) => deps({
    getObjectFields: () => ({ account: { type: 'lookup', reference: 'crm_account', ...(declared ? { referenceNameVisible: true } : {}) } }),
    fetchRecordLabels: async (_t, ids) => new Map(ids.flatMap((id) => (NAMES[String(id)] ? [[id, NAMES[String(id)]] as const] : []))),
    fetchDeclaredReferenceNames: async (_s, _f, _t, ids) => new Map(ids.filter((id) => id !== 'gone').map((id) => [id, `Name of ${id}`])),
    ...overrides,
  });
  const shown = async (d: DimensionLabelDeps, scope?: () => unknown, ids: unknown[] = ['a1', 'b2', 'gone', null]) => {
    const rows = ids.map((account) => ({ account }));
    await resolveDimensionLabels('task', [{ name: 'account', field: 'account' }], rows, d, scope as never);
    const order = createOrderLabelResolver('task', [{ name: 'account', field: 'account' }], d, scope as never);
    const keys = await order.resolveLabels('account', ids.filter((id) => id != null));
    // The sort keys are what the rows show.
    expect(ids.map((id) => keys?.get(id) ?? id)).toEqual(rows.map((r) => r.account));
    return rows.map((r) => r.account);
  };

  it('undeclared: an unreadable record and one that does not exist are told apart to nobody', async () => {
    expect(await shown(hidden(false), scoped)).toEqual(['Zebra', '(restricted)', '(restricted)', null]);
  });

  it('declared: the name the engine serves, and `(restricted)` where it serves none', async () => {
    expect(await shown(hidden(true), scoped)).toEqual(['Zebra', 'Name of b2', '(restricted)', null]);
  });

  it('a caller no read rule restricts keeps the id, and no declaration is asked', async () => {
    const fetchDeclaredReferenceNames = vi.fn(async () => new Map<unknown, string>());
    expect(await shown(hidden(true, { fetchDeclaredReferenceNames }), () => undefined)).toEqual(['Zebra', 'b2', 'gone', null]);
    expect(await shown(hidden(true, { fetchDeclaredReferenceNames }))).toEqual(['Zebra', 'b2', 'gone', null]);
    expect(fetchDeclaredReferenceNames).not.toHaveBeenCalled();
  });

  it('a caller refused the whole object is answered the same two ways, and a failure is no refusal', async () => {
    const refuse = { fetchRecordLabels: async () => { throw Object.assign(new Error('no'), { code: 'PERMISSION_DENIED', status: 403 }); } };
    expect(await shown(hidden(false, refuse))).toEqual(['(restricted)', '(restricted)', '(restricted)', null]);
    expect(await shown(hidden(true, refuse), scoped)).toEqual(['Name of a1', 'Name of b2', '(restricted)', null]);
    const fail = { fetchRecordLabels: async () => { throw new Error('the database is away'); } };
    await expect(shown(hidden(true, fail), scoped)).rejects.toThrow('the database is away');
  });

  it('no name is read where the source object\'s scope cannot be resolved', async () => {
    const scopeOf = (object: string) => { if (object === 'task') throw new Error('no scope'); return SCOPE; };
    expect(await shown(hidden(true), scopeOf as never)).toEqual(['Zebra', '(restricted)', '(restricted)', null]);
  });

  it('a target the API does not serve keeps the id, as `$expand` leaves it, whatever the field declares', async () => {
    const d = withServedLabelTargets(hidden(true), () => false);
    expect(await shown(d, scoped)).toEqual(['a1', 'b2', 'gone', null]);
  });

  it('the names are read inside the source object\'s scope, once for both passes', async () => {
    const fetchDeclaredReferenceNames = vi.fn(async (_s: string, _f: string, _t: string, ids: readonly unknown[]) => new Map(ids.map((id) => [id, 'N'] as const)));
    const d = withLabelFetchCache(hidden(true, { fetchDeclaredReferenceNames }));
    const scopeOf = (object: string) => ({ of: object });
    expect(await shown(d, scopeOf as never, ['b2', 'c3'])).toEqual(['N', 'N']);
    expect(fetchDeclaredReferenceNames.mock.calls).toEqual([['task', 'account', 'crm_account', ['b2', 'c3'], { of: 'task' }, undefined]]);
  });
});
