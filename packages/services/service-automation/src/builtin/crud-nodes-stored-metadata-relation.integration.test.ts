// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow's record nodes do not EVALUATE the stored-metadata-body family
 * through a reference field either: a `get_record`, `update_record` or
 * `delete_record` filter of an ORDINARY object that asks by a family table's
 * body or content hash beneath a lookup is refused before the engine is asked,
 * with the generic data door's own refusal and code. Which rows a node reads,
 * changes or removes answers its filter, so each refused case is run with a
 * text the stored row holds and with one it does not, and both runs must end
 * the same way: nothing read, nothing written.
 *
 * Under both run identities (`runAs: 'system'` reads elevated). Controls: the
 * data door refuses the same filter, and a filter by a scalar column of the
 * family table beneath the same lookup runs on all three nodes.
 *
 * Composition: the real stack of `get-record-stored-metadata-filter-refusal`
 * (`ObjectKernel`, `ObjectQLPlugin`, `driver-sql` on better-sqlite3, the real
 * `AutomationServicePlugin`). The object that holds the lookup is registered
 * with the engine directly: the authoring rules refuse such a lookup (#24677),
 * and the nodes do not rely on that.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { AutomationServicePlugin } from '../plugin.js';
import type { AutomationEngine } from '../engine.js';
import { installDefaultOrganization } from '../default-organization.testkit.js';

const SYS = { isSystem: true } as const;
const NOTE = 'pin_rel_note';
const HELD = 'PIN-REL-HELD-LABEL';
const ABSENT = 'PIN-REL-ABSENT';
const HASH = 'sha256:pin-rel-now';

const NOTE_OBJECT = {
  name: NOTE,
  label: 'Pin relation note',
  fields: {
    title: { name: 'title', label: 'Title', type: 'text' },
    item: { name: 'item', label: 'Item', type: 'lookup', reference: 'sys_metadata' },
  },
};

type RunAs = 'system' | 'user';
type Filter = Record<string, unknown>;
const TRIGGER = { userId: 'usr_flow_rel', tenantId: 'org_1', positions: [] as string[], permissions: [] as string[] };

/** The filters that evaluate a family column beneath the lookup, each for a given text. */
const REACHING: ReadonlyArray<{ label: string; column: string; filter: (text: string) => Filter }> = [
  { label: 'the body column', column: 'metadata', filter: (text) => ({ item: { metadata: { $contains: text } } }) },
  { label: 'the content hash', column: 'checksum', filter: (text) => ({ item: { checksum: text === HELD ? HASH : 'sha256:other' } }) },
];

/** start → <node on the note, filtered> → create_record(marker) → end. */
function flow(name: string, runAs: RunAs, type: 'get_record' | 'update_record' | 'delete_record', filter: Filter) {
  const config: Record<string, unknown> = { objectName: NOTE, filter };
  if (type === 'get_record') config.outputVariable = 'rec';
  if (type === 'update_record') config.fields = { title: 'changed by the flow' };
  // A write by a filter is a declared bulk write (#5393): the path whose matched rows answer the filter.
  if (type !== 'get_record') config.multi = true;
  return {
    name, label: name, type: 'autolaunched', runAs,
    variables: [{ name: 'rec', type: 'object', isOutput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'act', type, label: 'Act', config },
      { id: 'mark', type: 'create_record', label: 'Mark', config: { objectName: NOTE, fields: { title: name } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'act' },
      { id: 'e2', source: 'act', target: 'mark' },
      { id: 'e3', source: 'mark', target: 'end' },
    ],
  };
}

describe('a flow node whose filter reaches a stored metadata table through a lookup is asked the data door\'s rule', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let door: ObjectStackProtocolImplementation;
  let seq = 0;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    automation = kernel.getService<AutomationEngine>('automation');

    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    ql.registry.registerObject(NOTE_OBJECT as any, 'pin-rel', 'pin-rel');
    await ql.syncSchemas();
    await installDefaultOrganization(ql);

    await ql.insert('sys_metadata', {
      id: 'meta_pin_rel_view', name: 'pin_rel_view', type: 'view', scope: 'platform', state: 'active',
      metadata: JSON.stringify({ name: 'pin_rel_view', label: HELD }), checksum: HASH,
    }, { context: SYS });
    await ql.insert(NOTE, { id: 'note_1', title: 'about the view', item: 'meta_pin_rel_view' }, { context: SYS });
    door = new ObjectStackProtocolImplementation(ql as any);
  }, 60_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* best-effort teardown */ }
  });

  const note = () => ql.findOne(NOTE, { where: { id: 'note_1' }, context: SYS });

  /** Run `def` with the engine watched: the result, the engine calls that named the note or the family, and what landed. */
  async function runWatched(def: { name: string }) {
    automation.registerFlow(def.name, def as any);
    const spies = (['find', 'findOne', 'update', 'delete'] as const).map(
      (verb) => vi.spyOn(ql as unknown as Record<string, (...args: unknown[]) => unknown>, verb),
    );
    let res: any;
    let asked = 0;
    try {
      res = await automation.execute(def.name, { ...TRIGGER });
      asked = spies.flatMap((spy) => spy.mock.calls).filter(([object]) => object === NOTE || object === 'sys_metadata').length;
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const marker = await ql.findOne(NOTE, { where: { title: def.name }, context: SYS });
    return { res, asked, marker };
  }

  it('control: the data door refuses each filter with INVALID_FIELD / 400, naming the stored table', async () => {
    for (const shape of REACHING) {
      for (const text of [HELD, ABSENT]) {
        const err: any = await door.findData({ object: NOTE, query: { where: shape.filter(text) } }).then(() => undefined, (e: unknown) => e);
        expect(err, shape.label).toMatchObject({ code: 'INVALID_FIELD', status: 400, object: 'sys_metadata', field: shape.column, param: 'filter.item' });
      }
    }
  });

  for (const runAs of ['system', 'user'] as const) {
    for (const type of ['get_record', 'update_record', 'delete_record'] as const) {
      for (const shape of REACHING) {
        it(`runAs:'${runAs}', ${type}: a filter by ${shape.label} beneath the lookup is refused before the engine is asked, for a held text and an absent one`, async () => {
          const before = await note();
          for (const text of [HELD, ABSENT]) {
            const run = await runWatched(flow(`rel_${seq++}`, runAs, type, shape.filter(text)));
            expect(run.res.success, text).toBe(false);
            expect(run.res.status, text).toBe('failed');
            expect(String(run.res.error), text).toContain(`'sys_metadata' by '${shape.column}' (filter.item)`);
            expect(run.res.output?.rec, text).toBeUndefined();
            expect(run.asked, `${text}: the engine was asked`).toBe(0);
            expect(run.marker, `${text}: the node after the refusal ran`).toBeFalsy();
          }
          expect(await note()).toEqual(before);
        });
      }
    }
  }

  it('a data engine that answers no object itself is read by its registry: the same refusal', async () => {
    // The field maps come from the engine's `getObject`, or from its registry where it answers none.
    const own = vi.spyOn(ql, 'getObject').mockReturnValue(undefined);
    try {
      const before = await note();
      for (const type of ['get_record', 'update_record', 'delete_record'] as const) {
        const shape = REACHING[0]!;
        const run = await runWatched(flow(`rel_reg_${seq++}`, 'system', type, shape.filter(HELD)));
        expect(run.res.success, type).toBe(false);
        expect(String(run.res.error), type).toContain(`'sys_metadata' by '${shape.column}' (filter.item)`);
        expect(run.asked, `${type}: the engine was asked`).toBe(0);
      }
      expect(await note()).toEqual(before);
    } finally {
      own.mockRestore();
    }
  });

  it('control: a filter by a scalar column of the stored table beneath the lookup runs on all three nodes', async () => {
    const byType: Filter = { item: { type: 'view' } };
    const read = await runWatched(flow(`rel_ok_${seq++}`, 'system', 'get_record', byType));
    expect(read.res.success, JSON.stringify(read.res.error)).toBe(true);
    expect(read.res.output?.rec).toMatchObject({ id: 'note_1' });
    expect(read.marker).toBeTruthy();

    const changed = await runWatched(flow(`rel_ok_${seq++}`, 'system', 'update_record', { title: { $contains: 'the' }, ...byType }));
    expect(changed.res.success, JSON.stringify(changed.res.error)).toBe(true);
    expect((await note())?.title).toBe('changed by the flow');

    const removed = await runWatched(flow(`rel_ok_${seq++}`, 'system', 'delete_record', { title: { $contains: 'the' }, ...byType }));
    expect(removed.res.success, JSON.stringify(removed.res.error)).toBe(true);
    expect(await note()).toBeFalsy();
  });
});
