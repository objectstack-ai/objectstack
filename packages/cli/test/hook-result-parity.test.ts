// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hook that changes `ctx.result` answers the same from source and built.
 *
 * From source its handler runs in process; the build lowers the handler into a
 * `body` that runs in the sandbox. Every form below is run both ways, by the
 * lowering `os build` uses, on a real `ObjectQL` over SQLite, for a list, a
 * single record, a record reached through a lookup, and the answers of an
 * insert, an update and a delete. What the sandbox half does with each kind of
 * value is `packages/runtime/src/sandbox/hook-result-carry.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { QuickJSScriptRunner, hookBodyRunnerFactory } from '@objectstack/runtime';
import { lowerCallables } from '../src/utils/lower-callables.js';

type Ctx = any;
type Hook = Record<string, unknown> & { name: string; events: string[] };
type Surface = 'source' | 'built';

const SYS = { context: { isSystem: true, tenantId: 'org_parity' } } as const;
const LABELLED = 'relabelled';

const nullTheNote = (row: any) => { if (row) row.note = null; };
const OUTSIDE = 'from outside';
const list = `const rows = Array.isArray(ctx.result) ? ctx.result : [ctx.result];`;

/** Each way an author writes the change. `built` is what the lowering makes of it. */
const FORMS: Array<{ name: string; built: 'lowered' | 'kept' | 'authored'; hook: Record<string, unknown> }> = [
  { name: 'a for loop, in place', built: 'lowered', hook: { handler: async (ctx: Ctx) => { const rows = Array.isArray(ctx.result) ? ctx.result : [ctx.result]; for (const r of rows) { r.note = null; r.label = 'relabelled'; } } } },
  { name: 'forEach, in place', built: 'lowered', hook: { handler: async (ctx: Ctx) => { [ctx.result].flat().forEach((r: any) => { r.label = 'relabelled'; }); } } },
  { name: 'map to new rows', built: 'lowered', hook: { handler: async (ctx: Ctx) => { const f = (r: any) => ({ ...r, label: 'relabelled' }); ctx.result = Array.isArray(ctx.result) ? ctx.result.map(f) : f(ctx.result); } } },
  { name: 'splice rows out', built: 'lowered', hook: { handler: async (ctx: Ctx) => { if (Array.isArray(ctx.result)) ctx.result.splice(0, 1); else ctx.result = null; } } },
  { name: 'remove a key', built: 'lowered', hook: { handler: async (ctx: Ctx) => { for (const r of [ctx.result].flat()) delete r.note; } } },
  { name: 'a helper inside the handler', built: 'lowered', hook: { handler: async (ctx: Ctx) => { const drop = (r: any) => { r.note = null; }; [ctx.result].flat().forEach(drop); } } },
  { name: 'const { result } = ctx', built: 'lowered', hook: { handler: async (ctx: Ctx) => { const { result } = ctx; for (const r of [result].flat()) r.label = 'relabelled'; } } },
  { name: 'const c = ctx', built: 'lowered', hook: { handler: async (ctx: Ctx) => { const c = ctx; for (const r of [c.result].flat()) r.label = 'relabelled'; } } },
  { name: 'a destructured parameter', built: 'lowered', hook: { handler: async ({ result }: Ctx) => { for (const r of [result].flat()) r.label = 'relabelled'; } } },
  { name: 'a renamed parameter', built: 'lowered', hook: { handler: async (hookCtx: Ctx) => { for (const r of [hookCtx.result].flat()) r.label = 'relabelled'; } } },
  { name: 'a named function', built: 'lowered', hook: { handler: async function relabel(ctx: Ctx) { for (const r of [ctx.result].flat()) r.label = 'relabelled'; } } },
  { name: 'the record alone, a list left as it is', built: 'lowered', hook: { handler: async (ctx: Ctx) => { if (!Array.isArray(ctx.result)) ctx.result.label = 'relabelled'; } } },
  { name: 'nothing changed', built: 'lowered', hook: { handler: async (ctx: Ctx) => { const copy = [ctx.result].flat().map((r: any) => ({ ...r })); copy[0].label = 'relabelled'; } } },
  { name: 'a helper outside the handler', built: 'kept', hook: { handler: async (ctx: Ctx) => { [ctx.result].flat().forEach(nullTheNote); } } },
  { name: 'a constant outside the handler', built: 'kept', hook: { handler: async (ctx: Ctx) => { for (const r of [ctx.result].flat()) r.label = OUTSIDE; } } },
  { name: 'an authored body', built: 'authored', hook: { body: { language: 'js', source: `${list} for (const r of rows) r.label = '${LABELLED}';` } } },
  { name: 'an authored body beside a handler', built: 'authored', hook: { body: { language: 'js', source: `${list} for (const r of rows) r.note = null;` }, handler: async (ctx: Ctx) => { for (const r of [ctx.result].flat()) r.label = 'the body wins'; } } },
];

const OBJECTS = [
  { name: 'par_item', fields: { label: { type: 'text' }, note: { type: 'text' }, due: { type: 'datetime' }, done: { type: 'boolean' }, meta: { type: 'json' } } },
  { name: 'par_line', fields: { title: { type: 'text' }, item: { type: 'lookup', reference: 'par_item' } } },
  { name: 'par_order', fields: { name: { type: 'text' }, total: { type: 'summary', summaryOperations: { object: 'par_entry', field: 'amount', function: 'sum' } } } },
  { name: 'par_entry', fields: { title: { type: 'text' }, amount: { type: 'number' }, order: { type: 'lookup', reference: 'par_order' } } },
];
const DUE = '2026-03-01T10:00:00.000Z';

let engine: ObjectQL | undefined;
afterEach(async () => {
  await engine?.destroy();
  engine = undefined;
});

async function boot(surface: Surface, hooks: Hook[], logger?: Record<string, unknown>): Promise<ObjectQL> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  const ql = (engine = new ObjectQL());
  ql.registerDriver(driver as any, true);
  await ql.init();
  for (const object of OBJECTS) ql.registry.registerObject(object as any);
  await driver.initObjects(OBJECTS.map((o) => ql.registry.getObject(o.name)) as any);
  ql.setDefaultBodyRunner(hookBodyRunnerFactory(new QuickJSScriptRunner({ hookTimeoutMs: 2_000 }), { ql, appId: 'parity', logger } as any));
  await ql.insert('par_item', [
    { id: 'i1', label: 'one', note: 'n1', due: DUE, done: true, meta: { a: [1, 2] } },
    { id: 'i2', label: 'two', note: 'n2', due: null, done: false, meta: null },
  ], SYS);
  await ql.insert('par_line', [{ id: 'l1', title: 'first', item: 'i1' }, { id: 'l2', title: 'second', item: 'i1' }], SYS);
  const declared = hooks.map((h) => ({ object: 'par_item', ...h }));
  const { lowered, functions } = lowerCallables({ hooks: declared });
  const bound = surface === 'built' ? (lowered.hooks as Hook[]) : declared;
  bindHooksToEngine(ql, bound as any, { packageId: 'parity', functions, logger } as any);
  return ql;
}

/** Every answer the hook's events reach, as the caller gets it. An operation that is refused answers its code. */
async function answers(ql: ObjectQL): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const ask = async (name: string, run: () => Promise<unknown>) => {
    out[name] = await run().catch((e: { code?: string; message: string }) => ({ refused: e.code ?? e.message }));
  };
  const order = { orderBy: [{ field: 'id', order: 'asc' as const }] };
  await ask('list', () => ql.find('par_item', { ...order, ...SYS }));
  await ask('single', () => ql.findOne('par_item', { where: { id: 'i1' }, ...SYS }));
  await ask('lookup, list', () => ql.find('par_line', { expand: { item: { object: 'par_item' } }, ...order, ...SYS }));
  await ask('lookup, single', () => ql.findOne('par_line', { where: { id: 'l1' }, expand: { item: { object: 'par_item' } }, ...SYS }));
  await ask('insert', () => ql.insert('par_item', { id: 'i3', label: 'three', note: 'n3', due: DUE }, SYS));
  await ask('update', () => ql.update('par_item', { id: 'i3', label: 'four', note: 'n4' }, SYS));
  await ask('delete', () => ql.delete('par_item', { where: { id: 'i3' }, ...SYS }));
  await ask('update, many', () => ql.update('par_item', { note: 'all' }, { where: { done: true }, multi: true, ...SYS }));
  return out;
}

/** The two columns the engine stamps with the time of the write. */
const withoutStamps = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, v) => (key === 'created_at' || key === 'updated_at' ? undefined : v)));

describe('a hook that changes ctx.result answers the same from source and built', () => {
  it.each(FORMS)('$name', async ({ built, hook }) => {
    const hooks = [{ name: 'shape', events: ['afterFind', 'afterInsert', 'afterUpdate'], ...hook }];
    const lowered = (lowerCallables({ hooks }).lowered.hooks as Hook[])[0];
    expect(lowered.body !== undefined, 'the form is lowered as the table says').toBe(built !== 'kept');

    const source = withoutStamps(await answers(await boot('source', hooks)));
    await engine!.destroy();
    const fromBuild = withoutStamps(await answers(await boot('built', hooks)));
    expect(fromBuild).toEqual(source);
    // Precondition: the form does something, so the two did not agree on a hook that never ran.
    const seen = JSON.stringify(fromBuild);
    const changed = seen.includes(LABELLED) || seen.includes(OUTSIDE) || !seen.includes('"n1"');
    expect(changed, seen).toBe(!hook.handler || hook !== FORMS.find((f) => f.name === 'nothing changed')!.hook);
  }, 60_000);

  it.each([
    ['false on a delete', { events: ['afterDelete'], handler: async (ctx: Ctx) => { ctx.result = false; } }, 'delete', false],
    ['null on a read of one record', { events: ['afterFind'], handler: async (ctx: Ctx) => { if (!Array.isArray(ctx.result)) ctx.result = null; } }, 'single', null],
    ['an answer that is no list', { events: ['afterFind'], handler: async (ctx: Ctx) => { if (Array.isArray(ctx.result)) ctx.result = { rows: [] }; } }, 'list', { refused: 'FIND_HOOK_RESULT_NOT_ARRAY' }],
    ['an answer that is no write answer', { events: ['afterDelete'], handler: async (ctx: Ctx) => { ctx.result = { gone: 1 }; } }, 'delete', { refused: 'DELETE_HOOK_RESULT_NOT_WRITE_SHAPE' }],
  ] as const)('%s', async (_name, hook, operation, expected) => {
    for (const surface of ['source', 'built'] as const) {
      const ql = await boot(surface, [{ name: 'shape', ...hook } as unknown as Hook]);
      expect((await answers(ql))[operation], surface).toEqual(expected);
      await ql.destroy();
    }
  }, 60_000);

  it('each hook on a read sees the result the hook before it left', async () => {
    const hooks: Hook[] = [
      { name: 'first', events: ['afterFind'], priority: 1, handler: async (ctx: Ctx) => { ctx.result = [ctx.result].flat().filter((r: any) => r.id !== 'i2').map((r: any) => ({ ...r, label: r.label + ' a' })); } },
      { name: 'second', events: ['afterFind'], priority: 2, handler: async (ctx: Ctx) => { for (const r of ctx.result) r.label += ' b'; ctx.result.push({ id: 'n', label: 'count ' + ctx.result.length }); } },
    ];
    for (const surface of ['source', 'built'] as const) {
      const ql = await boot(surface, hooks);
      const rows = (await ql.find('par_item', SYS)) as any[];
      expect(rows.map((r) => [r.id, r.label]), surface).toEqual([['i1', 'one a b'], ['n', 'count 1']]);
      await ql.destroy();
    }
  }, 60_000);
});

describe('what else reads the record an insert or update hook was given', () => {
  // A hook that leaves the answer alone in every other way: the parent and the title are the two it changes.
  const IN_PLACE: Hook['handler'] = async (ctx: Ctx) => { ctx.result.title = 'answered'; ctx.result.order = null; };
  const REBUILT: Hook['handler'] = async (ctx: Ctx) => { ctx.result = { ...ctx.result, title: 'answered', order: null }; };

  it.each([
    ['at the default priority', {}, 'answered'],
    ['at a priority above theirs', { priority: 1000 }, 'new'],
  ] as const)('a later hook on the event reads what the hook left, in place or a new record: %s', async (_name, order, read) => {
    for (const surface of ['source', 'built'] as const) for (const handler of [IN_PLACE, REBUILT]) {
      const ql = await boot(surface, [{ name: 'shape', object: 'par_entry', events: ['afterInsert'], handler, ...order }]);
      const seen: string[] = [];
      ql.registerHook('afterInsert', async (ctx: any) => { seen.push(ctx.result.title); }, { object: 'par_entry' });
      expect(await ql.insert('par_entry', { id: 'e1', title: 'new', amount: 5 }, SYS), surface).toMatchObject({ title: 'answered' });
      expect(seen, surface).toEqual([read]);
      await ql.destroy();
    }
  }, 60_000);

  it.each([
    ['a change in place reaches the roll-up and the realtime event', IN_PLACE, { totals: [0, 7], told: [['answered', null], ['answered', null]] }],
    ['a new record reaches neither', REBUILT, { totals: [5, 7], told: [['new', 'o1'], ['stored', 'o1']] }],
  ] as const)('%s', async (_name, handler, seen) => {
    for (const surface of ['source', 'built'] as const) {
      const ql = await boot(surface, [{ name: 'shape', object: 'par_entry', events: ['afterInsert', 'afterUpdate'], handler }]);
      const publish = vi.fn(async (_event: { object?: string; payload: { after: any } }) => {});
      ql.setRealtimeService({ publish } as any);
      await ql.insert('par_order', { id: 'o1', name: 'order' }, SYS);
      const total = async () => ((await ql.findOne('par_order', { where: { id: 'o1' }, ...SYS })) as any).total;
      const answered: any[] = [];
      const totals: number[] = [];
      for (const write of [
        () => ql.insert('par_entry', { id: 'e1', title: 'new', amount: 5, order: 'o1' }, SYS),
        // The row before the update names the parent too, so its total is worked out again.
        () => ql.update('par_entry', { id: 'e1', title: 'stored', amount: 7 }, SYS),
      ]) {
        answered.push(await write());
        totals.push(await total());
      }
      expect(answered.map((r) => [r.title, r.order]), surface).toEqual([['answered', null], ['answered', null]]);
      expect(await ql.findOne('par_entry', { where: { id: 'e1' }, ...SYS }), surface).toMatchObject({ title: 'stored', order: 'o1' });
      const told = publish.mock.calls.filter(([e]) => e.object === 'par_entry').map(([e]) => [e.payload.after.title, e.payload.after.order]);
      expect({ totals, told }, surface).toEqual(seen);
      await ql.destroy();
    }
  }, 60_000);
});

describe('a hook that fails', () => {
  const THROWS = `ctx.result = null; throw new Error('stop');`;
  const RUNS_OUT = `ctx.result = null; for (;;) {}`;
  const UNCARRIED = `[ctx.result].flat()[0].label = () => 'x';`;
  const operations: Array<[string, string, (ql: ObjectQL) => Promise<unknown>]> = [
    ['afterFind', 'a list', (ql) => ql.find('par_item', { where: { id: 'i1' }, ...SYS })],
    ['afterFind', 'one record', (ql) => ql.findOne('par_item', { where: { id: 'i1' }, ...SYS })],
    ['afterUpdate', 'an update', (ql) => ql.update('par_item', { id: 'i1', label: 'new' }, SYS)],
  ];
  const run = async (event: string, op: (ql: ObjectQL) => Promise<unknown>, source: string, onError: string, extra: object = {}) => {
    const ql = await boot('built', [{ name: 'fails', events: [event], onError, body: { language: 'js', source, timeoutMs: 200 }, ...extra } as unknown as Hook]);
    return op(ql).then((v) => [v].flat().map((r: any) => r?.id), (e: Error) => e.message);
  };

  it.each(operations)('%s, %s: `abort` fails the operation, `log` goes on with the engine\'s result', async (event, _what, op) => {
    expect(await run(event, op, THROWS, 'abort')).toContain('stop');
    expect(await run(event, op, RUNS_OUT, 'abort')).toContain('exceeded CPU budget');
    expect(await run(event, op, THROWS, 'log')).toEqual(['i1']);
    expect(await run(event, op, RUNS_OUT, 'log')).toEqual(['i1']);
  }, 60_000);

  it.each(operations)('%s, %s: a change that cannot be carried back fails it under either, and is not retried', async (event, _what, op) => {
    for (const onError of ['abort', 'log']) {
      const said = vi.fn();
      const ql = await boot('built', [{
        name: 'fails', events: [event], onError, retryPolicy: { maxRetries: 3, backoffMs: 1 },
        body: { language: 'js', capabilities: ['log'], source: `ctx.log.info('ran'); ${UNCARRIED}` },
      } as unknown as Hook], { info: said, debug: vi.fn(), warn: vi.fn(), error: vi.fn() });
      await expect(op(ql)).rejects.toThrow(/hook 'fails' changed ctx\.result, but the change cannot be carried back/);
      expect(said.mock.calls.filter(([line]) => String(line).includes('ran'))).toHaveLength(1);
      await ql.destroy();
    }
  }, 60_000);

  it.each(['abort', 'log'])('a refusal while a lookup expands leaves the ids, and the read answers (`%s`)', async (onError) => {
    const ql = await boot('built', [{ name: 'fails', events: ['afterFind'], onError, body: { language: 'js', source: UNCARRIED } } as unknown as Hook]);
    const read = { expand: { item: { object: 'par_item' } }, orderBy: [{ field: 'id', order: 'asc' as const }], ...SYS };
    expect(((await ql.find('par_line', read)) as any[]).map((r) => [r.id, r.item])).toEqual([['l1', 'i1'], ['l2', 'i1']]);
    expect(((await ql.findOne('par_line', { ...read, where: { id: 'l1' } })) as any).item).toBe('i1');
    await expect(ql.findOne('par_item', { where: { id: 'i1' }, ...SYS })).rejects.toThrow(/cannot be carried back/);
  });
});
