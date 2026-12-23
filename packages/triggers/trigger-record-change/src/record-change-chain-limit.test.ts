// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The limit on a chain of record-change flows, over the real write path: at
 * the limit, a write that would start one more run is refused before anything
 * is stored. Each link is one hook dispatch of the real engine, so this also
 * holds that a dispatch keeps the async scope the chain is counted in.
 *
 * A write whose roll-up would start the run is such a write too. Two kinds
 * stand, and only the run they would start is refused: one on a table the
 * platform writes itself, and the roll-up a stored child causes.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin, type AutomationEngine } from '@objectstack/service-automation';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';
import { RecordChangeTriggerPlugin } from './plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const LIMIT_TEXT = 'Record-change chain limit reached';
const SYS = { context: { isSystem: true } } as const;
/** Refuses a write far past the limit, so a chain that does not stop is a wrong count and not a hang. */
const RUNAWAY = 60;

type Step = { type: string; config: Record<string, unknown> };
type Row = Record<string, unknown> & { id: string };

const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!().catch(() => undefined);
});

const text = (label: string) => ({ type: 'text' as const, label });
const table = (name: string, over: Record<string, unknown> = {}) =>
  ({ name, label: name, fields: { status: text('Status'), ...(over.fields as object ?? {}) }, ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'fields')) });

/** A table whose `total` sums the `amount` of `child`. */
const head = (name: string, child: string) => table(name, {
  fields: { total: { type: 'summary', label: 'Total', summaryOperations: { object: child, field: 'amount', function: 'sum' } } },
}) as Record<string, unknown> & { fields: Record<string, unknown> };
/** What makes a table such a child of `parent`. */
const line = (parent: string) => ({
  fields: { amount: { type: 'number', label: 'Amount' }, head: { type: 'master_detail', label: 'Head', reference: parent } },
});

async function boot(objects: Array<Record<string, unknown>>, limit?: number) {
  const kernel = new ObjectKernel({ logger: { level: 'silent' } });
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin({ maxRecordChangeChainDepth: limit }));
  await kernel.use(new RecordChangeTriggerPlugin());
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const data = kernel.getService<IDataEngine>('data');
  const automation = kernel.getService<AutomationEngine>('automation');

  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  closers.push(() => driver.disconnect());
  ql.registerDriver(driver, true);
  for (const object of objects) ql.registry.registerObject(object as never, 'test', 'test');
  await ql.syncSchemas();
  await installDefaultOrganization(ql as never);

  let inserts = 0;
  ql.registerHook('beforeInsert', async (ctx) => {
    if (!ctx.object.startsWith('lim_')) return;
    inserts += 1;
    if (inserts > RUNAWAY) throw new Error('the chain did not stop');
  });

  /** Arm a flow of `steps` on `object`. */
  const flow = (name: string, object: string, triggerType: string, ...steps: Step[]) => arm(name, { objectName: object, triggerType }, steps);
  const arm = (name: string, start: Record<string, unknown>, steps: Step[]) => {
    const nodes = [
      { id: 'start', type: 'start', label: 'Start', config: start },
      ...steps.map((step, i) => ({ id: `n${i}`, label: `n${i}`, ...step })),
      { id: 'end', type: 'end', label: 'End' },
    ];
    automation.registerFlow(name, {
      name, label: name, type: 'record_change', runAs: 'system', nodes,
      edges: nodes.slice(1).map((node, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: node.id })),
    } as never);
  };
  const rows = async (object: string) => (await data.find(object, { limit: 200 }, SYS as never)) as Row[];
  const runs = async (name: string) => {
    const all = await automation.listRuns(name, { limit: 200 });
    return {
      completed: all.filter((r) => r.status === 'completed').length,
      failed: all.filter((r) => r.status === 'failed').map((r) => String(r.error)),
    };
  };
  const insert = async (object: string, row: Record<string, unknown>) =>
    (await data.insert(object, row, SYS as never)) as Row;
  return { ql, data, driver, arm, flow, rows, runs, insert };
}

const create = (objectName: string, fields: Record<string, unknown> = { status: 'next' }): Step =>
  ({ type: 'create_record', config: { objectName, fields } });

describe('a chain of record-change flows stops at its limit', () => {
  it('a flow that creates a record of its own object: the 16th run may not create one more', async () => {
    const h = await boot([table('lim_item')]);
    h.flow('lim_again', 'lim_item', 'record-after-create', create('lim_item'));

    await h.insert('lim_item', { status: 'first' });

    // The first record, and one for each of the 15 runs before the last.
    expect(await h.rows('lim_item')).toHaveLength(16);
    const runs = await h.runs('lim_again');
    expect(runs.completed).toBe(15);
    expect(runs.failed).toEqual([expect.stringContaining(LIMIT_TEXT)]);
  }, 20_000);

  it.each(['record-before-create', 'record-after-create', 'record-after-write'])(
    'every stored record has had the %s flow of its object',
    async (event) => {
      const h = await boot([table('lim_item'), table('lim_kept'), table('lim_seen')]);
      h.flow('lim_loop', 'lim_item', 'record-after-create', create('lim_kept'), create('lim_item'));
      h.flow('lim_guard', 'lim_kept', event, create('lim_seen'));

      await h.insert('lim_item', { status: 'first' });

      expect(await h.rows('lim_kept')).toHaveLength(15);
      expect((await h.runs('lim_guard')).completed).toBe(15);
      expect((await h.runs('lim_guard')).failed).toEqual([]);
      expect((await h.runs('lim_loop')).failed).toEqual([expect.stringContaining(LIMIT_TEXT)]);
    }, 20_000,
  );

  describe('at a limit of 1, a run', () => {
    const at = (event: string, ...steps: Step[]) => async (armed = true) => {
      const h = await boot([table('lim_item'), table('lim_kept'), table('lim_seen')], 1);
      for (const status of ['a', 'b']) await h.insert('lim_kept', { status });
      if (armed) h.flow('lim_guard', 'lim_kept', event, create('lim_seen'));
      h.flow('lim_writer', 'lim_item', 'record-after-create', ...steps);
      await h.insert('lim_item', { status: 'first' });
      return { kept: (await h.rows('lim_kept')).map((r) => r.status).sort(), writer: await h.runs('lim_writer') };
    };
    const refused = { kept: ['a', 'b'], writer: { completed: 0, failed: [expect.stringContaining(LIMIT_TEXT)] } };

    const updateAll: Step = {
      type: 'update_record',
      config: { objectName: 'lim_kept', filter: { status: { $ne: 'none' } }, fields: { status: 'changed' }, multi: true },
    };
    const deleteAll: Step = {
      type: 'delete_record',
      config: { objectName: 'lim_kept', filter: { status: { $ne: 'none' } }, multi: true },
    };

    it('may not update records that start a flow, and none of them is changed', async () => {
      expect(await at('record-after-update', updateAll)()).toEqual(refused);
      expect(await at('record-before-update', updateAll)()).toEqual(refused);
    }, 20_000);

    it('may not delete records that start a flow, and none of them is deleted', async () => {
      expect(await at('record-after-delete', deleteAll)()).toEqual(refused);
      expect(await at('record-before-delete', deleteAll)()).toEqual(refused);
    }, 20_000);

    it('may write records that start none: no flow, or a flow on another event', async () => {
      const done = { kept: ['changed', 'changed'], writer: { completed: 1, failed: [] } };
      expect(await at('record-after-update', updateAll)(false)).toEqual(done);
      expect(await at('record-after-create', updateAll)()).toEqual(done);
    }, 20_000);
  });

  it('counts a write a script makes inside a run the same', async () => {
    const h = await boot([table('lim_item'), table('lim_kept'), table('lim_seen')], 1);
    h.ql.registerFunction('lim_write', async () => { await h.insert('lim_kept', { status: 'by script' }); });
    h.flow('lim_writer', 'lim_item', 'record-after-create', { type: 'script', config: { function: 'lim_write', inputs: {} } });
    h.flow('lim_guard', 'lim_kept', 'record-after-create', create('lim_seen'));

    await h.insert('lim_item', { status: 'first' });

    expect(await h.rows('lim_kept')).toHaveLength(0);
    expect((await h.runs('lim_writer')).failed).toEqual([expect.stringContaining(LIMIT_TEXT)]);
  }, 20_000);

  it('counts a write an app hook makes inside a run the same', async () => {
    const h = await boot([table('lim_item'), table('lim_mid'), table('lim_kept'), table('lim_seen')], 1);
    h.flow('lim_writer', 'lim_item', 'record-after-create', create('lim_mid'));
    h.flow('lim_guard', 'lim_kept', 'record-after-create', create('lim_seen'));
    const said: string[] = [];
    h.ql.registerHook('afterInsert', async () => {
      await h.insert('lim_kept', { status: 'by hook' }).catch((err: Error) => said.push(err.message));
    }, { object: 'lim_mid' });

    await h.insert('lim_mid', { status: 'outside every chain' });
    expect(await h.rows('lim_kept')).toHaveLength(1);
    await h.insert('lim_item', { status: 'first' });

    expect(await h.rows('lim_kept')).toHaveLength(1);
    expect(said).toEqual([expect.stringContaining(LIMIT_TEXT)]);
  }, 20_000);

  it('names the flow the write would have started', async () => {
    const h = await boot([table('lim_item'), table('lim_kept'), table('lim_seen')], 1);
    h.flow('lim_writer', 'lim_item', 'record-after-create', create('lim_kept'));
    h.flow('lim_guard', 'lim_kept', 'record-after-create', create('lim_seen'));
    await h.insert('lim_item', { status: 'first' });
    const [error] = (await h.runs('lim_writer')).failed;
    expect(error).toContain("the run of flow 'lim_guard' on object 'lim_kept' that this write starts");
    expect(error).toContain('lim_writer → lim_guard');
    expect(error).toContain('the limit is 1');
  }, 20_000);
});

describe('a write that stands at the limit, while the run it would start is refused', () => {
  it.each(['engine-owned', 'append-only'])('one on a table the platform writes itself (%s)', async (managedBy) => {
    const h = await boot([table('lim_item'), table('lim_ledger', { managedBy }), table('lim_seen')], 1);
    h.flow('lim_writer', 'lim_item', 'record-after-create', create('lim_ledger'));
    h.flow('lim_watch', 'lim_ledger', 'record-after-create', create('lim_seen'));

    await h.insert('lim_item', { status: 'first' });

    expect(await h.rows('lim_ledger')).toHaveLength(1);
    expect(await h.rows('lim_seen')).toHaveLength(0);
    expect((await h.runs('lim_writer')).failed).toEqual([]);
    expect((await h.runs('lim_watch')).failed).toEqual([expect.stringContaining(LIMIT_TEXT)]);
  }, 20_000);

  it('the roll-up a platform-written child causes: the row and the total stay right', async () => {
    const h = await boot([
      table('lim_item'), table('lim_seen'), head('lim_head', 'lim_line'),
      table('lim_line', { managedBy: 'append-only', ...line('lim_head') }),
    ], 1);
    const parent = await h.insert('lim_head', { status: 'open' });
    h.flow('lim_writer', 'lim_item', 'record-after-create', create('lim_line', { status: 'x', amount: 5, head: parent.id }));
    h.flow('lim_watch', 'lim_head', 'record-after-update', create('lim_seen'));

    await h.insert('lim_item', { status: 'first' });

    expect(await h.rows('lim_line')).toHaveLength(1);
    expect((await h.rows('lim_head'))[0]!.total).toBe(5);
    expect(await h.rows('lim_seen')).toHaveLength(0);
    expect((await h.runs('lim_watch')).failed).toEqual([expect.stringContaining(LIMIT_TEXT)]);
  }, 20_000);
});

describe('a write whose roll-up would start one more run', () => {
  const objects = () => [
    table('lim_item'), table('lim_seen'), head('lim_top', 'lim_head'),
    table('lim_head', { fields: { ...head('', 'lim_line').fields, amount: { type: 'number', label: 'Amount' }, head: { type: 'master_detail', label: 'Head', reference: 'lim_top' } } }),
    table('lim_line', line('lim_head')),
  ];
  const newLine = create('lim_line', { status: 'x', amount: 5, head: { dialect: 'cel', source: 'record.status' } });
  const update: Step = { type: 'update_record', config: { objectName: 'lim_line', filter: { status: 'old' }, fields: { amount: 7 } } };
  const remove: Step = { type: 'delete_record', config: { objectName: 'lim_line', filter: { status: 'old' } } };

  /** One top, one head under it and one line of 1 under that; `step` then runs in a chain that is at its limit. */
  const run = async (watched: string | null, event: string, step: Step) => {
    const h = await boot(objects(), 1);
    const top = await h.insert('lim_top', { status: 'open' });
    const parent = await h.insert('lim_head', { status: 'open', head: top.id });
    await h.insert('lim_line', { status: 'old', amount: 1, head: parent.id });
    if (watched) h.flow('lim_watch', watched, event, create('lim_seen'));
    h.flow('lim_writer', 'lim_item', 'record-after-create', step);
    await h.insert('lim_item', { status: parent.id });
    return {
      lines: (await h.rows('lim_line')).map((r) => r.amount).sort(),
      total: (await h.rows('lim_head'))[0]!.total,
      writer: await h.runs('lim_writer'),
      watch: watched ? await h.runs('lim_watch') : undefined,
    };
  };

  it.each([['insert', newLine], ['update', update], ['delete', remove]] as const)(
    'is refused before the child is stored (%s), directly and through the object between them',
    async (_verb, step) => {
      for (const watched of ['lim_head', 'lim_top']) {
        for (const event of ['record-after-update', 'record-before-update']) {
          expect(await run(watched, event, step)).toEqual({
            lines: [1], total: 1,
            writer: { completed: 0, failed: [expect.stringContaining(`flow 'lim_watch' on object '${watched}'`)] },
            watch: { completed: 0, failed: [] },
          });
        }
      }
    }, 60_000,
  );

  it('is refused as well for a flow that names no object, which the update of any parent starts', async () => {
    const h = await boot(objects(), 1);
    const top = await h.insert('lim_top', { status: 'open' });
    const parent = await h.insert('lim_head', { status: 'open', head: top.id });
    h.arm('lim_watch', { triggerType: 'record-after-update' }, [create('lim_seen')]);
    h.flow('lim_writer', 'lim_item', 'record-after-create', newLine);

    await h.insert('lim_item', { status: parent.id });

    expect(await h.rows('lim_line')).toHaveLength(0);
    expect((await h.runs('lim_writer')).failed).toEqual([expect.stringContaining(LIMIT_TEXT)]);
    expect(await h.runs('lim_watch')).toEqual({ completed: 0, failed: [] });
  }, 20_000);

  describe('of the recycle bin', () => {
    const script: Step = { type: 'script', config: { function: 'lim_act', inputs: {} } };
    const bin = table('sys_recycle_bin', { managedBy: 'engine-owned', fields: RECYCLE_BIN_ENTRY_FIELDS });

    /**
     * One head with two lines of 1, the second in the bin. `act` then runs as
     * a script in a chain that is at its limit.
     */
    const inBin = async (act: (h: Awaited<ReturnType<typeof boot>>, ids: { line: string; entry: string }) => Promise<unknown>) => {
      const h = await boot([...objects(), bin], 1);
      const top = await h.insert('lim_top', { status: 'open' });
      const parent = await h.insert('lim_head', { status: 'open', head: top.id });
      const kept = await h.insert('lim_line', { status: 'kept', amount: 1, head: parent.id });
      const binned = await h.insert('lim_line', { status: 'binned', amount: 1, head: parent.id });
      await h.data.delete('lim_line', { where: { id: binned.id }, ...SYS } as never);
      const [entry] = await h.rows('sys_recycle_bin');
      h.flow('lim_watch', 'lim_head', 'record-after-update', create('lim_seen'));
      h.ql.registerFunction('lim_act', async () => { await act(h, { line: kept.id, entry: entry!.id }); });
      h.flow('lim_writer', 'lim_item', 'record-after-create', script);
      await h.insert('lim_item', { status: 'first' });
      return {
        lines: (await h.rows('lim_line')).length, total: (await h.rows('lim_head'))[0]?.total,
        writer: await h.runs('lim_writer'), watch: await h.runs('lim_watch'),
      };
    };
    const refused = {
      lines: 1, total: 1,
      writer: { completed: 0, failed: [expect.stringContaining(LIMIT_TEXT)] }, watch: { completed: 0, failed: [] },
    };

    it('is refused before a line is deleted for good', async () => {
      expect(await inBin((h, { line }) => h.data.delete('lim_line', { where: { id: line }, permanent: true, ...SYS } as never))).toEqual(refused);
    }, 20_000);

    it('is refused before a line is restored', async () => {
      expect(await inBin((h, { entry }) => h.ql.restore(entry, SYS as never))).toEqual(refused);
    }, 20_000);

    it('is refused before a record is restored whose lines another object sums up', async () => {
      const h = await boot([
        table('lim_item'), table('lim_seen'), table('lim_folder'), head('lim_ledger', 'lim_line'), bin,
        table('lim_line', { fields: { ...line('lim_folder').fields, ledger: { type: 'lookup', label: 'Ledger', reference: 'lim_ledger' } } }),
      ], 1);
      const folder = await h.insert('lim_folder', { status: 'open' });
      const ledger = await h.insert('lim_ledger', { status: 'open' });
      await h.insert('lim_line', { status: 'x', amount: 1, head: folder.id, ledger: ledger.id });
      const total = async () => (await h.rows('lim_ledger'))[0]!.total;
      expect(await total()).toBe(1);
      await h.data.delete('lim_folder', { where: { id: folder.id }, ...SYS } as never);
      expect(await total()).toBe(0);
      const [entry] = await h.rows('sys_recycle_bin');
      h.flow('lim_watch', 'lim_ledger', 'record-after-update', create('lim_seen'));
      h.ql.registerFunction('lim_act', async () => { await h.ql.restore(entry!.id, SYS as never); });
      h.flow('lim_writer', 'lim_item', 'record-after-create', script);

      await h.insert('lim_item', { status: 'first' });

      expect(await h.rows('lim_folder')).toHaveLength(0);
      expect(await total()).toBe(0);
      expect((await h.runs('lim_writer')).failed).toEqual([expect.stringContaining(LIMIT_TEXT)]);
    }, 20_000);

    it('goes through when an entry is removed from the bin, which changes no total', async () => {
      const got = await inBin((h, { entry }) => h.ql.purge(entry, SYS as never));
      expect(got).toEqual({ lines: 1, total: 1, writer: { completed: 1, failed: [] }, watch: { completed: 0, failed: [] } });
    }, 20_000);
  });

  it('goes through when no flow starts on the update of a parent', async () => {
    const done = { lines: [1, 5], total: 6, writer: { completed: 1, failed: [] } };
    expect(await run(null, '', newLine)).toMatchObject(done);
    expect(await run('lim_head', 'record-after-create', newLine)).toMatchObject(done);
  }, 20_000);
});

describe('a bulk write outside a chain, on a table with an after-update and an after-delete flow', () => {
  const CEILING = ObjectQL.MAX_BULK_PER_ROW_HOOK_ROWS;
  const every = { where: { status: 'old' }, multi: true, ...SYS } as never;

  // The per-row ceiling is the engine's and one for both phases, so the check
  // ahead of the write moves it for no table that has an after-save flow.
  it('goes through up to the per-row ceiling and is refused above it, as with the after-save hook alone', async () => {
    const h = await boot([table('lim_many')]);
    for (const verb of ['update', 'delete']) {
      h.arm(`lim_on_${verb}`, { objectName: 'lim_many', triggerType: `record-after-${verb}`, condition: "record.status == 'none'" }, []);
    }
    const { organization_id } = await h.insert('lim_many', { status: 'old' });
    for (let at = 0; at < CEILING; at += 200) {
      await h.driver.bulkCreate('lim_many', Array.from({ length: 200 }, (_, i) => ({ id: `r${at + i}`, status: 'old', organization_id })));
    }
    const left = (status: string) => h.data.count('lim_many', { where: { status }, ...SYS } as never);
    const refused = { code: 'ERR_BULK_PER_ROW_HOOK_LIMIT', limit: CEILING };

    await expect(h.data.update('lim_many', { status: 'new' }, every)).rejects.toMatchObject(refused);
    await expect(h.data.delete('lim_many', every)).rejects.toMatchObject(refused);
    expect(await left('old')).toBe(CEILING + 1);

    await h.driver.delete('lim_many', 'r0');
    await h.data.update('lim_many', { status: 'new' }, every);
    expect([await left('old'), await left('new')]).toEqual([0, CEILING]);
    await h.data.delete('lim_many', { where: { status: 'new' }, multi: true, ...SYS } as never);
    expect(await left('new')).toBe(0);
  }, 180_000);
});
