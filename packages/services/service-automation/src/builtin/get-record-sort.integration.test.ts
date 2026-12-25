// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `get_record` node with a `sort` reads its records in that order: a loop
 * over the list visits them so, `limit` keeps the first rows of that order, and
 * a single-record read takes the first row of it. Without a `sort` the engine
 * is handed the query it was handed before the key existed.
 *
 * The node hands the entries to `data.find` / `findOne` as `orderBy`, so the
 * order is the query's own: applied by the database, before `limit` cuts.
 *
 * A sort EVALUATES the columns it names, as a filter does: ordering the
 * stored-metadata family by its body or its content hash tells a flow how the
 * stored values compare. The node refuses it before the engine read, with the
 * data door's own refusal, as `get-record-stored-metadata-filter-refusal`
 * pins for a filter.
 *
 * A sort names one field of the object read. Any other name is refused by the
 * node's config contract, at registration and again by the node before it
 * reads. A run as the user is refused a sort by a field that user may not
 * read, as the user's own query is: the second composition below adds the real
 * SecurityPlugin and SharingServicePlugin for it.
 *
 * Composition: the real stack the other `*.integration.test.ts` files in this
 * package boot: `ObjectKernel`, `ObjectQLPlugin`, `driver-sql` on
 * better-sqlite3 `:memory:`, and the real `AutomationServicePlugin`.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { createIdentityObjectsPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { AutomationServicePlugin } from '../plugin.js';
import { AutomationEngine, type NodeExecutor } from '../engine.js';
import { installDefaultOrganization } from '../default-organization.testkit.js';
import { registerCrudNodes } from './crud-nodes.js';

const SYS = { isSystem: true } as const;

const LINE = {
  name: 'pin_sort_line',
  label: 'Pin sort line',
  fields: {
    title: { name: 'title', label: 'Title', type: 'text' },
    line_no: { name: 'line_no', label: 'Line number', type: 'number' },
    _rank: { name: '_rank', label: 'Rank', type: 'number' },
    section: { name: 'section', label: 'Section', type: 'text' },
    doubled: { name: 'doubled', label: 'Doubled', type: 'formula', formula: 'line_no * 2' },
  },
};

/**
 * Stored shuffled: neither the order of insertion nor its reverse is the order
 * of `line_no`, so a read that dropped its sort cannot answer either of the two
 * directions these cases ask for.
 */
const ROWS = [
  { title: 'third', line_no: 30, _rank: 1, section: 'b' },
  { title: 'first', line_no: 10, _rank: 2, section: 'b' },
  { title: 'fourth', line_no: 40, _rank: 3, section: 'a' },
  { title: 'second', line_no: 20, _rank: 4, section: 'a' },
];

type Sort = Array<{ field: string; order?: 'asc' | 'desc' }>;

/** What the config contract says of a sort entry whose `field` is not one field name: the spec's field-name rule. */
const ONE_FIELD = 'must match pattern /^[a-z_][a-z0-9_]*$/';

/**
 * The real `get_record` executor over `ql`, asked directly: the node's own
 * answer to a config that never went through registration, with every engine
 * read it made.
 */
async function askNode(ql: ObjectQL, config: Record<string, unknown>, run: Record<string, unknown>) {
  const logger: any = { debug() {}, info() {}, warn() {}, error() {}, child() { return logger; } };
  let node: NodeExecutor | undefined;
  const recorder = new Proxy(new AutomationEngine(logger), {
    get(target, key, receiver) {
      if (key === 'registerNodeExecutor') return (e: NodeExecutor) => { if (e.type === 'get_record') node = e; };
      return Reflect.get(target, key, receiver);
    },
  });
  registerCrudNodes(recorder, { logger, getService: (name: string) => (name === 'data' || name === 'objectql' ? ql : undefined) } as any);
  const find = vi.spyOn(ql, 'find');
  const findOne = vi.spyOn(ql, 'findOne');
  try {
    const result: any = await node!.execute({ id: 'read', type: 'get_record', label: 'Read', config } as any, new Map(), run as any);
    return { result, reads: find.mock.calls.length + findOne.mock.calls.length };
  } finally {
    find.mockRestore();
    findOne.mockRestore();
  }
}

describe('get_record reads its records in the order `sort` names', () => {
  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let automation: AutomationEngine;
  let door: ObjectStackProtocolImplementation;
  let seq = 0;
  /** The title of each record the loop body ran on, in the order it ran. */
  const visited: string[] = [];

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
    ql.registry.registerObject(LINE as any, 'pin-get-record-sort', 'pin-get-record-sort');
    await ql.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(ql);
    for (const row of ROWS) await ql.insert(LINE.name, row, { context: SYS });

    automation.registerNodeExecutor({
      type: 'pin_visit_line',
      async execute(_node, variables) {
        visited.push((variables.get('line') as { title: string }).title);
        return { success: true };
      },
    } as NodeExecutor);
    door = new ObjectStackProtocolImplementation(ql as any);
  }, 60_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* best-effort teardown */ }
  });

  /**
   * Run start → get_record(config) → end, watching the reads the engine is
   * handed for the node's object. `list` puts a loop after the read whose body
   * records the row it ran on.
   */
  async function run(config: Record<string, unknown>, list = false) {
    const name = `pin_sort_${seq++}`;
    const objectName = (config.objectName as string | undefined) ?? LINE.name;
    visited.length = 0;
    automation.registerFlow(name, {
      name, label: name, type: 'autolaunched', runAs: 'system',
      variables: [{ name: 'rec', type: 'object', isOutput: true }],
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'read', type: 'get_record', label: 'Read', config: { objectName, outputVariable: 'rec', ...config } },
        ...(list
          ? [{
              id: 'each', type: 'loop', label: 'Each line',
              config: {
                collection: { dialect: 'cel', source: 'rec' }, iteratorVariable: 'line',
                body: { nodes: [{ id: 'visit', type: 'pin_visit_line', label: 'Visit' }], edges: [] },
              },
            }]
          : []),
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: list
        ? [{ id: 'e1', source: 'start', target: 'read' }, { id: 'e2', source: 'read', target: 'each' }, { id: 'e3', source: 'each', target: 'end' }]
        : [{ id: 'e1', source: 'start', target: 'read' }, { id: 'e2', source: 'read', target: 'end' }],
    } as any);
    const find = vi.spyOn(ql, 'find');
    const findOne = vi.spyOn(ql, 'findOne');
    try {
      const res: any = await automation.execute(name, {});
      const handed = [
        ...find.mock.calls.map(([object, query]) => ({ method: 'find', object, query: query as Record<string, unknown> })),
        ...findOne.mock.calls.map(([object, query]) => ({ method: 'findOne', object, query: query as Record<string, unknown> })),
      ].filter(({ object }) => object === objectName);
      return { res, handed };
    } finally {
      find.mockRestore();
      findOne.mockRestore();
    }
  }

  /** The titles a loop visits over a list read with `sort` and `limit`. */
  async function visitedBy(sort: Sort, limit = 50): Promise<string[]> {
    const { res } = await run({ sort, limit }, true);
    expect(res.success, `run failed: ${JSON.stringify(res.error ?? res)}`).toBe(true);
    return [...visited];
  }

  /** The title of the record a single-record read answers. */
  async function oneBy(config: Record<string, unknown>): Promise<unknown> {
    const { res, handed } = await run(config);
    expect(res.success, `run failed: ${JSON.stringify(res.error ?? res)}`).toBe(true);
    expect(handed.map(({ method }) => method), 'a single record is read through findOne').toEqual(['findOne']);
    return res.output.rec?.title;
  }

  it('a loop visits the records ascending, and descending', async () => {
    expect(await visitedBy([{ field: 'line_no', order: 'asc' }])).toEqual(['first', 'second', 'third', 'fourth']);
    expect(await visitedBy([{ field: 'line_no', order: 'desc' }])).toEqual(['fourth', 'third', 'second', 'first']);
  });

  it('a field whose name starts with an underscore sorts, and so does a platform column', async () => {
    expect(await visitedBy([{ field: '_rank', order: 'desc' }])).toEqual(['second', 'fourth', 'first', 'third']);
    const ids = async (order: 'asc' | 'desc') => {
      const { res } = await run({ limit: 50, sort: [{ field: 'id', order }] });
      expect(res.success, JSON.stringify(res.error ?? res)).toBe(true);
      return res.output.rec.map((r: { id: string }) => r.id);
    };
    const ascending = await ids('asc');
    expect(ascending).toEqual([...ascending].sort());
    expect(await ids('desc')).toEqual([...ascending].reverse());
  });

  it('an entry with no `order` is ascending', async () => {
    expect(await visitedBy([{ field: 'line_no' }])).toEqual(['first', 'second', 'third', 'fourth']);
  });

  it('a later entry decides the ties of the one before it, each in its own direction', async () => {
    expect(await visitedBy([{ field: 'section', order: 'asc' }, { field: 'line_no', order: 'desc' }]))
      .toEqual(['fourth', 'second', 'third', 'first']);
    expect(await visitedBy([{ field: 'section', order: 'desc' }, { field: 'line_no', order: 'asc' }]))
      .toEqual(['first', 'third', 'second', 'fourth']);
  });

  it('`limit` keeps the first records of the order', async () => {
    expect(await visitedBy([{ field: 'line_no', order: 'asc' }], 2)).toEqual(['first', 'second']);
    expect(await visitedBy([{ field: 'line_no', order: 'desc' }], 2)).toEqual(['fourth', 'third']);
  });

  it('a single-record read takes the first record of the order, with a filter, without one, and with `limit: 1`', async () => {
    const filter = { section: 'b' };
    expect(await oneBy({ filter, sort: [{ field: 'line_no', order: 'asc' }] })).toBe('first');
    expect(await oneBy({ filter, sort: [{ field: 'line_no', order: 'desc' }] })).toBe('third');
    expect(await oneBy({ sort: [{ field: 'line_no', order: 'desc' }] })).toBe('fourth');
    expect(await oneBy({ filter, limit: 1, sort: [{ field: 'line_no', order: 'desc' }] })).toBe('third');
  });

  it('a sort by a field the projection leaves out still orders the read', async () => {
    const { res } = await run({ fields: ['title'], limit: 50, sort: [{ field: 'line_no', order: 'desc' }] });
    expect(res.output.rec.map((r: { title: string }) => r.title)).toEqual(['fourth', 'third', 'second', 'first']);
    expect(Object.keys(res.output.rec[0]), 'the sort field is not added to the answer').not.toContain('line_no');
  });

  it('without a `sort` the engine is handed no order, on either read', async () => {
    for (const [config, method] of [[{ filter: { section: 'a' }, limit: 50 }, 'find'], [{ filter: { section: 'a' } }, 'findOne']] as const) {
      const { res, handed } = await run(config);
      expect(res.success).toBe(true);
      expect(handed.map((h) => h.method)).toEqual([method]);
      expect(Object.keys(handed[0]!.query)).not.toContain('orderBy');
    }
  });

  it('a sort by a formula field is refused by the engine, and the run fails', async () => {
    const { res } = await run({ limit: 50, sort: [{ field: 'doubled', order: 'asc' }] });
    expect(res.success).toBe(false);
    expect(String(res.error?.message ?? res.error)).toContain('doubled');
  });

  it('an empty list is refused by the config contract before any read', async () => {
    let refused: unknown;
    try {
      const { res, handed } = await run({ sort: [] });
      expect(handed).toEqual([]);
      refused = res.success ? undefined : res.error;
    } catch (err) {
      refused = err;
    }
    expect(String((refused as Error | undefined)?.message ?? refused)).toContain('sort');
  });

  describe('a sort names one field of the object read', () => {
    /** Names a sort may not carry, per object: none is one field name. */
    const NOT_ONE_FIELD: Record<string, readonly string[]> = {
      [LINE.name]: [`${LINE.name}.line_no`, 'section.title', ' line_no', 'Line_No', ''],
      sys_metadata: ['sys_metadata.metadata', ' metadata', 'Checksum'],
      sys_metadata_history: ['sys_metadata_history.previous_checksum'],
    };

    it.each(Object.keys(NOT_ONE_FIELD))('%s: any other name is refused at registration, and by the node before it reads', async (objectName) => {
      for (const field of NOT_ONE_FIELD[objectName]!) {
        for (const limit of [undefined, 50]) {
          const config = { objectName, sort: [{ field, order: 'asc' }], ...(limit ? { limit } : {}) };
          await expect(run(config), field).rejects.toThrow(ONE_FIELD);
          const { result, reads } = await askNode(ql, config, { runAs: 'system' });
          expect(result, field).toMatchObject({ success: false, errorClass: 'guard' });
          expect(result.error, field).toContain(ONE_FIELD);
          expect(result.error, field).toContain('sort[0].field');
          expect(reads, `${field}: the engine was asked`).toBe(0);
        }
      }
    });

    it('control: the node asked directly reads by one field name', async () => {
      const { result, reads } = await askNode(ql, { objectName: LINE.name, limit: 50, sort: [{ field: 'line_no', order: 'desc' }] }, { runAs: 'system' });
      expect(result.success, result.error).toBe(true);
      expect(reads).toBe(1);
      expect(result.output.records.map((r: { title: string }) => r.title)).toEqual(['fourth', 'third', 'second', 'first']);
    });
  });

  describe('the stored-metadata family is not ordered by a column its door refuses to evaluate', () => {
    /** The data door's answer to the same sort: the control each refusal is judged against. */
    async function doorRefusal(objectName: string, field: string): Promise<{ code: string; message: string }> {
      try {
        await door.findData({ object: objectName, query: { orderBy: [{ field, order: 'asc' }] } } as any);
      } catch (err) {
        const { code, message } = err as Error & { code: string };
        return { code, message };
      }
      throw new Error(`control: the data door must refuse a sort of ${objectName} by ${field}`);
    }

    for (const [objectName, field] of [
      ['sys_metadata', 'metadata'],
      ['sys_metadata', 'checksum'],
      ['sys_metadata_history', 'metadata'],
      ['sys_metadata_history', 'previous_checksum'],
    ] as const) {
      it(`${objectName} by ${field}: refused in the door's words before the engine read, as one record and as a list`, async () => {
        const refusal = await doorRefusal(objectName, field);
        expect(refusal.code, "control: the door's own code").toBe('INVALID_FIELD');
        for (const limit of [undefined, 50]) {
          const { res, handed } = await run({ objectName, sort: [{ field, order: 'asc' }], ...(limit ? { limit } : {}) });
          expect(res.success, 'the run must fail').toBe(false);
          expect(handed, 'the engine read of the family table ran').toEqual([]);
          expect(res.output?.rec, 'the run declared an output').toBeUndefined();
          expect(res.error, "the failure carries the door's sentence").toContain(refusal.message);
        }
      });
    }

    it('control: a sort by a column the door evaluates runs', async () => {
      const { res, handed } = await run({ objectName: 'sys_metadata', limit: 50, sort: [{ field: 'name', order: 'asc' }] });
      expect(res.success, `run failed: ${JSON.stringify(res.error ?? res)}`).toBe(true);
      expect(handed).toHaveLength(1);
    });
  });
});

describe("a runAs:'user' get_record sorts by the fields its user may read", () => {
  const READER = 'usr_sort_reader';
  const QUOTE = {
    name: 'pin_sort_quote',
    label: 'Pin sort quote',
    sharingModel: 'public_read_write',
    fields: {
      title: { name: 'title', label: 'Title', type: 'text' },
      line_no: { name: 'line_no', label: 'Line number', type: 'number' },
      cost: { name: 'cost', label: 'Cost', type: 'number' },
    },
  };
  const readerSet = PermissionSetSchema.parse({
    name: 'pin_sort_reader_set',
    label: 'Sort reader',
    objects: { [QUOTE.name]: { allowRead: true } },
    fields: { [`${QUOTE.name}.cost`]: { readable: false, editable: false } },
  });

  let kernel: ObjectKernel;
  let ql: ObjectQL;
  let runContext: Record<string, unknown>;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'fatal' } });
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await kernel.use({
      name: 'test.driver.sqlite', type: 'standard', version: '1.0.0',
      async init(ctx: PluginContext) { ctx.registerService('driver.default', driver); },
    });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.use(createIdentityObjectsPlugin());
    await kernel.use(new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, readerSet] }));
    await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
    await kernel.bootstrap();
    ql = kernel.getService<ObjectQL>('objectql');
    ql.registry.registerObject(QUOTE as any, 'pin-get-record-sort-reader', 'pin-get-record-sort-reader');
    await ql.syncSchemas();
    const [org] = await ql.find('sys_organization', { context: SYS });
    const organization_id = String((org as any).id);
    await ql.insert('sys_user', { id: READER, name: READER, email: 'sort-reader@example.test' }, { context: SYS });
    await ql.insert('sys_member', { id: 'mem_sort_reader', user_id: READER, organization_id, role: 'member' }, { context: SYS });
    await ql.insert('sys_user_permission_set', { id: 'ups_sort_reader', user_id: READER, permission_set: readerSet.name, organization_id }, { context: SYS });
    for (const [title, line_no, cost] of [['b', 2, 5], ['a', 1, 9], ['c', 3, 7]] as const) {
      await ql.insert(QUOTE.name, { title, line_no, cost }, { context: SYS });
    }
    runContext = { userId: READER, tenantId: organization_id };
  }, 60_000);

  afterAll(async () => {
    try { await kernel?.shutdown(); } catch { /* best-effort teardown */ }
  });

  /** Run start -> get_record(sort) -> end as `runAs`, through the real AutomationEngine. */
  async function runBy(field: string, runAs: 'user' | 'system' = 'user') {
    const automation = kernel.getService<AutomationEngine>('automation');
    const name = `pin_sort_reader_${runAs}_${field}`;
    automation.registerFlow(name, {
      name, label: name, type: 'autolaunched', runAs,
      variables: [{ name: 'rec', type: 'list', isOutput: true }],
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'read', type: 'get_record', label: 'Read', config: { objectName: QUOTE.name, limit: 50, outputVariable: 'rec', sort: [{ field, order: 'asc' }] } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'read' }, { id: 'e2', source: 'read', target: 'end' }],
    } as any);
    return await automation.execute(name, runContext as any) as any;
  }

  it('by a field the user may read: the run answers in that order', async () => {
    const res = await runBy('line_no');
    expect(res.success, JSON.stringify(res.error ?? res)).toBe(true);
    expect(res.output.rec.map((r: { title: string }) => r.title)).toEqual(['a', 'b', 'c']);
    expect(Object.keys(res.output.rec[0]), 'the fixture withholds `cost` from this user').not.toContain('cost');
  });

  it('by a field the user may not read: the step fails the run, and a run as the system is not held to it', async () => {
    const res = await runBy('cost');
    expect(res.success).toBe(false);
    expect(String(res.error)).toContain('cost');
    expect(res.output?.rec).toBeUndefined();
    const asSystem = await runBy('cost', 'system');
    expect(asSystem.output.rec.map((r: { title: string }) => r.title)).toEqual(['b', 'c', 'a']);
  });

  it('by a name that is not one field name: refused before the read', async () => {
    for (const field of [`${QUOTE.name}.cost`, ' cost', 'Cost']) {
      await expect(runBy(field), field).rejects.toThrow(ONE_FIELD);
      const { result, reads } = await askNode(ql, { objectName: QUOTE.name, limit: 50, sort: [{ field, order: 'asc' }] }, { runAs: 'user', ...runContext });
      expect(result, field).toMatchObject({ success: false, errorClass: 'guard' });
      expect(result.error, field).toContain(ONE_FIELD);
      expect(reads, `${field}: the engine was asked`).toBe(0);
    }
  });
});
