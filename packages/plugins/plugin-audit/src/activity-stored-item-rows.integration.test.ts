// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Handler source is served to authors (`manage_metadata` or `studio.access`),
 * on the activity stream as at every other exit: a row written for a stored
 * metadata item whose document can carry a handler is served to every other
 * caller by what it is about (no entry of the item's body, no sentence), and a
 * query that evaluates the columns that hold them is refused that caller
 * whenever it can match such a row.
 *
 * The rows are written by the real audit writer for real writes of
 * `sys_metadata`, as the platform registers it, and every read goes through
 * the real engine middleware chain with the read gate and the query guard
 * mounted by the plugins themselves. The one stand-in is the security service,
 * which serves every field of every object to every reader: what is withheld
 * here is withheld by this rule alone.
 *
 * ⚠️ Disclosure discipline: no test title states a value or a column.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { IRealtimeService, RealtimeEventPayload } from '@objectstack/spec/contracts';
import type { EngineAggregateOptions, EngineQueryOptions } from '@objectstack/spec/data';

import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { PLATFORM_TARGET_STAND_INS } from './__tests__/system-stand-ins.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const ACTIVITY = 'sys_activity';
const STORED = 'sys_metadata';
/** An ordinary object whose changes are tracked. */
const TASK = 'sir_task';
/** An object with a reference field into the activity stream. */
const NOTE = 'sir_note';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.activity-stored-item-rows';
const ORG = DEFAULT_ORGANIZATION_ID;

type Row = Record<string, any>;
type Ctx = EngineQueryOptions['context'];
type Caller = NonNullable<Ctx>;

const SYS = { isSystem: true } as const;
/** The session the stored items are written by: the platform's own write, for one organization. */
const WRITER = { isSystem: true, userId: 'u_sir_author', tenantId: ORG };
const AUTHORS: Array<[string, Caller]> = [
  ['a holder of manage_metadata', { userId: 'u_sir_mm', tenantId: ORG, positions: ['org_admin'], systemPermissions: ['manage_metadata'] }],
  ['a holder of studio.access', { userId: 'u_sir_studio', tenantId: ORG, positions: ['org_member'], systemPermissions: ['studio.access'] }],
];
const AUTHOR = AUTHORS[0][1];
const NON_AUTHORS: Array<[string, Caller]> = [
  ['an organization administrator', { userId: 'u_sir_admin', tenantId: ORG, positions: ['org_admin'], systemPermissions: ['setup.access', 'setup.write'] }],
  ['an auditor', { userId: 'u_sir_audit', tenantId: ORG, positions: ['org_member'], systemPermissions: ['view_all_audit_log'] }],
  ['a member', { userId: 'u_sir_member', tenantId: ORG, positions: ['org_member'] }],
];

/** Synthetic script texts, and a text no row holds. */
const SCRIPT = { one: 'SIRSCRIPTONE91', two: 'SIRSCRIPTTWO92', gone: 'SIRSCRIPTGONE93', none: 'SIRNOMATCH94' };
const hook = (name: string, mark: string) =>
  JSON.stringify({ name, object: TASK, events: ['beforeInsert'], body: { language: 'js', source: `/* ${mark} */ return;` } });
const view = (label: string) => JSON.stringify({ name: 'sir_board', label, type: 'grid', columns: ['name'] });


/**
 * Where a value holds one of the script texts, whatever key it sits in: every
 * text at every depth is looked at as it is and, when it holds a JSON value,
 * read and walked in turn.
 */
function scriptTextIn(value: unknown, path = '$'): string[] {
  if (typeof value === 'string') {
    if ([SCRIPT.one, SCRIPT.two, SCRIPT.gone].some((mark) => value.includes(mark))) return [path];
    try {
      const read: unknown = JSON.parse(value);
      return (typeof read === 'object' && read !== null) || typeof read === 'string' ? scriptTextIn(read, `${path}<text>`) : [];
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) return value.flatMap((member, i) => scriptTextIn(member, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, member]) => scriptTextIn(member, `${path}.${key}`));
  return [];
}

/** The ADR-0112 envelope the engine's own refusal carries. */
async function expectRefused(probe: Promise<unknown>, columns: string[], label: string): Promise<void> {
  let thrown: any = null;
  try {
    await probe;
  } catch (err) {
    thrown = err;
  }
  expect(thrown, `${label}: the query was answered instead of refused`).not.toBeNull();
  expect(thrown.code, label).toBe('PERMISSION_DENIED');
  expect(thrown.status, label).toBe(403);
  expect(thrown.fields, label).toEqual(columns);
  expect(String(thrown.message), label).toContain('manage_metadata or studio.access');
  expect(scriptTextIn(String(thrown.message)), label).toEqual([]);
}

describe('handler source is served to authors: the activity rows of a stored metadata item', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  const published: RealtimeEventPayload[] = [];
  /** The stored items written in `beforeAll`, by what they are. */
  const item = { hook: '', removed: '', view: '', task: '' };

  const find = (context: Ctx, where: Record<string, unknown>, extra: EngineQueryOptions = {}) =>
    engine.find(ACTIVITY, { where, context, ...extra }) as Promise<Row[]>;
  const byId = (rows: Row[]) => Object.fromEntries(rows.map((row) => [row.id, row]));
  const about = (rows: Row[], record: string) => rows.filter((row) => row.record_id === record);
  /** The rows about the items whose document can carry a handler, and about the rest. */
  const aboutHandlers = (rows: Row[]) => rows.filter((row) => row.record_id === item.hook || row.record_id === item.removed);
  const aboutOthers = (rows: Row[]) => rows.filter((row) => row.record_id !== item.hook && row.record_id !== item.removed && !isViewDiff(row));
  /** A change of the view: its copy says no type, so it is judged as a row that can carry a handler. */
  const isViewDiff = (row: Row) => row.record_id === item.view && row.type !== 'created';

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use({
      name: 'test.security-double',
      version: '0.0.0',
      init: async (ctx: any) =>
        ctx.registerService('security', {
          getReadableFields: async (object: string) => Object.keys(((engine as any).getSchema(object)?.fields ?? {}) as object),
          getQueryableFields: async (object: string) => Object.keys(((engine as any).getSchema(object)?.fields ?? {}) as object),
          canReadObject: async () => true,
          getReadFilter: async () => undefined,
        }),
      start: async () => {},
    } as any);
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    const name = { name: 'name', label: 'Name', type: 'text' as const };
    const objects = [
      { name: TASK, label: 'Task', nameField: 'name', fields: { name, status: { name: 'status', label: 'Status', type: 'text' as const, trackHistory: true } } },
      { name: NOTE, label: 'Note', nameField: 'name', fields: { name, entry: { name: 'entry', label: 'Entry', type: 'lookup' as const, reference: ACTIVITY } } },
    ];
    for (const object of [...objects, ...PLATFORM_TARGET_STAND_INS]) engine.registry.registerObject(object as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    const realtime: IRealtimeService = {
      publish: async (event: RealtimeEventPayload) => { published.push(event); },
      subscribe: async () => 'sub-1',
      unsubscribe: async () => undefined,
    };
    engine.setRealtimeService(realtime);

    const insert = async (object: string, data: Row, context: Ctx = WRITER) => String((await engine.insert(object, data, { context })).id);
    // A hook: created, its body changed, then another column changed.
    item.hook = await insert(STORED, { type: 'hook', name: 'sir_guard', state: 'draft', metadata: hook('sir_guard', SCRIPT.one) });
    await engine.update(STORED, { metadata: hook('sir_guard', SCRIPT.two) }, { where: { id: item.hook }, context: WRITER });
    await engine.update(STORED, { state: 'active' }, { where: { id: item.hook }, context: WRITER });
    // A hook that is removed again.
    item.removed = await insert(STORED, { type: 'hook', name: 'sir_gone', state: 'active', metadata: hook('sir_gone', SCRIPT.gone) });
    await engine.delete(STORED, { where: { id: item.removed }, context: WRITER });
    // A view: a type whose document carries no handler.
    item.view = await insert(STORED, { type: 'view', name: 'sir_board', state: 'active', metadata: view('Board') });
    await engine.update(STORED, { metadata: view('Open tasks') }, { where: { id: item.view }, context: WRITER });
    // An ordinary record, and a note that points at the row of the hook's change.
    item.task = await insert(TASK, { name: 'Ship', status: 'open' });
    await engine.update(TASK, { status: 'done' }, { where: { id: item.task }, context: WRITER });
    const changed = (await find(SYS, { object_name: STORED, record_id: item.hook, type: 'updated' }))
      .find((row) => scriptTextIn(row).length > 0)!;
    await insert(NOTE, { name: 'about the change', entry: changed.id }, SYS);
    await insert(NOTE, { name: 'about the task', entry: (await find(SYS, { object_name: TASK, type: 'updated' }))[0].id }, SYS);
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  it('control: the writer made a row for every write, and the rows about the hooks hold script text at rest', async () => {
    const stored = await find(SYS, { object_name: STORED });
    expect(about(stored, item.hook).map((row) => row.type).sort()).toEqual(['created', 'updated', 'updated']);
    expect(about(stored, item.removed).map((row) => row.type).sort()).toEqual(['created', 'deleted']);
    expect(about(stored, item.view).map((row) => row.type).sort()).toEqual(['created', 'updated']);
    // Each script text is held, and in more than one place of a row.
    for (const mark of [SCRIPT.one, SCRIPT.two, SCRIPT.gone]) {
      expect(stored.filter((row) => JSON.stringify(row).includes(mark)).length, mark).toBeGreaterThan(0);
    }
    const change = about(stored, item.hook).find((row) => row.type === 'updated' && scriptTextIn(row).length > 0)!;
    expect(new Set(scriptTextIn(change).map((path) => path.split(/[.<[]/)[1]))).toEqual(new Set(['summary', 'metadata']));
    expect(await find(SYS, { object_name: TASK })).toHaveLength(2);
  });

  for (const [label, caller] of NON_AUTHORS) {
    describe(label, () => {
      it('is served every row about a stored item, and no script text in any of them, whatever key it sat in', async () => {
        const stored = byId(await find(SYS, { object_name: STORED }));
        const served = await find(caller, { object_name: STORED });
        // (The rows of the item that was removed are served to no caller: their record is gone.)
        expect(served).toHaveLength(Object.keys(stored).length - 2);
        expect(aboutHandlers(served)).toHaveLength(3);
        expect(scriptTextIn(served)).toEqual([]);
        const authors = byId(await find(AUTHOR, { object_name: STORED }));
        for (const row of aboutHandlers(served)) {
          // The row stays: which item, which action, who and when, every column an author is served but those two.
          const { summary: _sentence, metadata: _copy, ...rest } = authors[row.id];
          const { metadata: _served, ...mine } = row;
          expect(mine, row.id).toEqual(rest);
          expect(row, row.id).toMatchObject({ object_name: STORED, record_id: item.hook, record_label: 'sir_guard', created_by: WRITER.userId });
          expect(row, row.id).not.toHaveProperty('summary');
          expect(scriptTextIn(await engine.findOne(ACTIVITY, { where: { id: row.id }, context: caller })), row.id).toEqual([]);
        }
        // Asked for one column at a time, the answer is the same.
        for (const fields of [['id', 'summary'], ['id', 'metadata']]) {
          const projected = await find(caller, { object_name: STORED }, { fields });
          expect(projected).toHaveLength(served.length);
          expect(scriptTextIn(projected), fields.join()).toEqual([]);
          for (const row of aboutHandlers(projected.map((r) => ({ ...stored[r.id], ...r, summary: r.summary })))) {
            expect(row.summary, row.id).toBeUndefined();
          }
        }
      });

      it('is served the rows of an item that carries no handler, and of an ordinary record, as an author is', async () => {
        const [mine, authors] = [await find(caller, {}), byId(await find(AUTHOR, {}))];
        expect(mine).toHaveLength(Object.keys(authors).length);
        const others = aboutOthers(mine);
        // The view's creation and both rows of the task.
        expect(others.filter((row) => row.object_name === STORED)).toHaveLength(1);
        expect(others.filter((row) => row.object_name === TASK)).toHaveLength(2);
        for (const row of others) {
          expect(row, row.id).toEqual(authors[row.id]);
          expect(typeof row.summary, row.id).toBe('string');
        }
      });

      it('lists the activity of a record, and the whole stream, when the query names none of the guarded columns', async () => {
        expect(await find(caller, { object_name: TASK, record_id: item.task })).toHaveLength(2);
        expect(await find(caller, { object_name: TASK }, { orderBy: [{ field: 'created_at', order: 'desc' }], limit: 10 })).toHaveLength(2);
        expect((await find(caller, {}, { orderBy: [{ field: 'created_at', order: 'desc' }] })).length).toBe((await find(AUTHOR, {})).length);
        expect(await engine.count(ACTIVITY, { where: { object_name: STORED }, context: caller })).toBe(
          await engine.count(ACTIVITY, { where: { object_name: STORED }, context: AUTHOR }),
        );
      });

      it('is refused every query over a guarded column that can match a row about a stored item, held value or not', async () => {
        const reaching: Record<string, unknown>[] = [
          { object_name: STORED },
          { object_name: 'sys_metadata_history' },
          {},
          { object_name: { $ne: TASK } },
          { object_name: { $in: [TASK, STORED] } },
          { $or: [{ object_name: TASK }, { object_name: NOTE }] },
          { $not: { object_name: STORED } },
          { object_name: 'SYS_METADATA' },
        ];
        for (const column of ['summary', 'metadata']) {
          for (const pin of reaching) {
            const label = `${column} ${JSON.stringify(pin)}`;
            for (const value of [SCRIPT.two, SCRIPT.none]) {
              const where = { ...pin, [column]: { $contains: value } };
              await expectRefused(find(caller, where), [column], label);
              await expectRefused(engine.count(ACTIVITY, { where, context: caller }), [column], label);
              await expectRefused(find(caller, pin, { search: value, searchFields: [column] }), [column], label);
            }
            await expectRefused(find(caller, pin, { orderBy: [{ field: column, order: 'asc' }] }), [column], label);
            const group: EngineAggregateOptions = { where: pin, groupBy: [column], aggregations: [{ function: 'count', alias: 'n' }], context: caller };
            await expectRefused(engine.aggregate(ACTIVITY, group), [column], label);
            const counted: EngineAggregateOptions = { where: pin, aggregations: [{ function: 'count', field: column, alias: 'n' }], context: caller };
            await expectRefused(engine.aggregate(ACTIVITY, counted), [column], label);
            // The least and the greatest value of a text are not taken for any caller: not run, either way.
            for (const fn of ['min', 'max'] as const) {
              const edge: EngineAggregateOptions = { where: pin, aggregations: [{ function: fn, field: column, alias: 'edge' }], context: caller };
              await expect(engine.aggregate(ACTIVITY, edge), label).rejects.toThrow();
            }
          }
        }
      });

      it('a search the server chooses the columns of answers alike for a held text and an absent one', async () => {
        for (const pin of [{ object_name: STORED }, {}]) {
          const held = await find(caller, pin, { search: SCRIPT.two });
          const absent = await find(caller, pin, { search: SCRIPT.none });
          expect(held).toHaveLength(absent.length);
        }
      });

      it('is refused the same condition asked through a reference field into the stream', async () => {
        for (const column of ['summary', 'metadata']) {
          for (const value of [SCRIPT.two, SCRIPT.none]) {
            await expectRefused(engine.find(NOTE, { where: { entry: { [column]: { $contains: value } } }, context: caller }), [column], column);
            await expectRefused(
              engine.find(NOTE, { where: { entry: { object_name: STORED, [column]: { $contains: value } } }, context: caller }),
              [column],
              column,
            );
          }
        }
        // Pinned to another object, the condition is evaluated, as it is for an author.
        const pinned = { entry: { object_name: TASK, summary: { $contains: 'done' } } };
        expect(await engine.find(NOTE, { where: pinned, context: caller })).toHaveLength(1);
      });

      it('queries a guarded column of the rows of other objects as an author does', async () => {
        for (const where of [
          { object_name: TASK, summary: { $contains: 'done' } },
          { object_name: { $in: [TASK, NOTE] }, summary: { $contains: 'done' } },
          { $and: [{ object_name: TASK }, { summary: { $contains: 'done' } }] },
        ]) {
          const mine = await find(caller, where);
          expect(mine).toHaveLength(1);
          expect(mine).toEqual(await find(AUTHOR, where));
        }
        const sorted = await find(caller, { object_name: TASK }, { orderBy: [{ field: 'summary', order: 'asc' }] });
        expect(sorted.map((row) => row.id)).toEqual((await find(AUTHOR, { object_name: TASK }, { orderBy: [{ field: 'summary', order: 'asc' }] })).map((row) => row.id));
        expect(await find(caller, { object_name: TASK }, { search: 'done' })).toHaveLength(1);
      });
    });
  }

  for (const [label, caller] of AUTHORS) {
    it(`${label} is served the rows whole and may query every column of them`, async () => {
      const served = await find(caller, { object_name: STORED });
      expect(served).toHaveLength(5);
      for (const row of aboutHandlers(served)) expect(typeof row.summary, row.id).toBe('string');
      for (const mark of [SCRIPT.one, SCRIPT.two]) {
        expect(served.filter((row) => JSON.stringify(row).includes(mark)).length, mark).toBeGreaterThan(0);
      }
      for (const column of ['summary', 'metadata']) {
        expect((await find(caller, { object_name: STORED, [column]: { $contains: SCRIPT.two } })).length, column).toBeGreaterThan(0);
        expect(await find(caller, { object_name: STORED, [column]: { $contains: SCRIPT.none } })).toHaveLength(0);
      }
      expect((await find(caller, { object_name: STORED }, { search: SCRIPT.two })).length).toBeGreaterThan(0);
      expect(await engine.find(NOTE, { where: { entry: { summary: { $contains: SCRIPT.two } } }, context: caller })).toHaveLength(1);
    });
  }

  it('a record event of such a row carries no script text and no sentence to any subscriber', async () => {
    const stored = byId(await find(SYS, {}));
    const events = published.filter((event) => event.object === ACTIVITY).map((event) => event.payload as Row);
    const of = (record: string) => events.filter((event) => stored[event.recordId]?.record_id === record);
    expect(of(item.hook)).toHaveLength(3);
    expect(of(item.removed)).toHaveLength(2);
    for (const event of [...of(item.hook), ...of(item.removed)]) {
      expect(scriptTextIn(event), event.recordId).toEqual([]);
      expect(event.after, event.recordId).not.toHaveProperty('summary');
      expect(event.after.record_id, event.recordId).toBe(stored[event.recordId].record_id);
    }
    // An ordinary record's row is published with its sentence.
    for (const event of of(item.task)) expect(typeof event.after.summary).toBe('string');
    expect(of(item.task)).toHaveLength(2);
  });
});
