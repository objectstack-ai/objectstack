// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43329] An install or uninstall lays the stored views again
 * (`relayStoredViews`, #42183). Whenever a delete or a save lands while it
 * does, the registry answers what the store holds once the event has settled:
 * a deleted view is not served, a saved one keeps its new body.
 *
 * The write that got past the relay is one inside an open transaction. The
 * statement moves the overlay cache's generation before the commit, so a read
 * in between returns the old row under the generation it is judged by. The
 * store here answers a read outside a transaction with the committed rows
 * only, as PostgreSQL does. Each case stops at a named read or commit
 * (`hooks`); none sleeps until something has probably happened.
 *
 * Why in `objectql`: the engine, its registry, the transactions and the delete
 * and save doors are the real ones, and `metadata-protocol` tests cannot import
 * `@objectstack/objectql`. The protocol is `@objectstack/metadata-protocol`'s
 * `dist/`, so a change there is read here after that package is rebuilt.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const A = 'com.acme.alpha';
const B = 'com.acme.beta';
/** The writable package the saves below write into. */
const MINE = 'com.acme.mine';
type Row = Record<string, unknown>;
type Query = { where?: Record<string, unknown>; limit?: number } | undefined;

/** A point a case holds a read or a commit at. */
const latch = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { open, opened };
};

const matches = (row: Row, where: Record<string, unknown> | undefined): boolean => Object.entries(where ?? {}).every(([k, v]) => {
  if (k === '$and') return (v as Record<string, unknown>[]).every((w) => matches(row, w));
  if (k === '$or') return (v as Record<string, unknown>[]).some((w) => matches(row, w));
  if (k.startsWith('$')) throw new Error(`driver double: operator ${k} is not implemented`);
  if (v !== null && typeof v === 'object') {
    const ops = Object.entries(v);
    return ops.every(([op, x]) => {
      if (op === '$in') return (x as unknown[]).includes(row[k] ?? null);
      if (op === '$eq') return (row[k] ?? null) === x;
      if (op === '$ne') return (row[k] ?? null) !== x;
      if (op === '$null') return ((row[k] ?? null) === null) === x;
      throw new Error(`driver double: operator ${op} is not implemented`);
    });
  }
  return (row[k] ?? null) === (v ?? null);
});

type Tables = Map<string, Map<string, Row>>;
const table = (tables: Tables, object: string) => {
  let t = tables.get(object);
  if (!t) tables.set(object, (t = new Map()));
  return t;
};

/**
 * A store with read-committed isolation: a transaction's writes are seen by its
 * own reads, and by every other read after the commit. `afterFind` runs once a
 * read has its rows and before it returns them.
 */
function committedStore() {
  const committed: Tables = new Map();
  let id = 0;
  const hooks: { beforeCommit?: () => Promise<void>; afterFind?: (object: string, query: Query) => Promise<void> } = {};
  interface Tx { writes: Array<(tables: Tables) => void> }
  const seen = (options: unknown): Tables => {
    const tx = (options as { transaction?: Tx } | undefined)?.transaction;
    if (!tx?.writes) return committed;
    const view: Tables = new Map([...committed].map(([o, t]) => [o, new Map(t)]));
    for (const write of tx.writes) write(view);
    return view;
  };
  const write = (options: unknown, apply: (tables: Tables) => void) => {
    const tx = (options as { transaction?: Tx } | undefined)?.transaction;
    if (tx?.writes) tx.writes.push(apply);
    else apply(committed);
  };
  const find = async (object: string, query: Query, options?: unknown): Promise<Row[]> => {
    const hits = [...table(seen(options), object).values()].filter((r) => matches(r, query?.where)).map((r) => ({ ...r }));
    await hooks.afterFind?.(object, query);
    return typeof query?.limit === 'number' ? hits.slice(0, query.limit) : hits;
  };
  const driver = {
    name: 'committed', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    find,
    async findOne(object: string, query: Query, options?: unknown) { return (await find(object, { ...query, limit: 1 }, options))[0] ?? null; },
    async count(object: string, query: Query, options?: unknown) { return (await find(object, query, options)).length; },
    async create(object: string, data: Row, options?: unknown) {
      const row = { ...data, id: data.id ?? `r_${++id}` };
      write(options, (tables) => { table(tables, object).set(String(row.id), row); });
      return row;
    },
    async update(object: string, rowId: string, data: Row, options?: unknown) {
      const row = { ...table(seen(options), object).get(rowId), ...data, id: rowId };
      write(options, (tables) => { table(tables, object).set(rowId, row); });
      return row;
    },
    async delete(object: string, rowId: string, options?: unknown) {
      const had = table(seen(options), object).has(rowId);
      write(options, (tables) => { table(tables, object).delete(rowId); });
      return had;
    },
    async beginTransaction(): Promise<Tx> { return { writes: [] }; },
    async commit(tx: Tx) {
      await hooks.beforeCommit?.();
      for (const apply of tx.writes) apply(committed);
    },
    async rollback() {},
  };
  return { driver, hooks, rows: table(committed, 'sys_metadata') };
}

const grid = (label: string) => ({ label, type: 'grid', data: { provider: 'object', object: 'account' }, columns: [{ field: 'name' }] });
const container = (tag: string, extra: Record<string, unknown> = {}) => ({ list: grid(`${tag} list`), listViews: { all_accounts: grid(`${tag} all`), ...extra } });
const stored = (name: string, body: Row, packageId: string | null = null): Row => ({
  id: `row_${name}`, type: 'view', name, state: 'active', package_id: packageId, bundle_member: null, version: 1,
  checksum: `sha256:${'0'.repeat(64)}`, metadata: JSON.stringify({ name, ...body }),
});
const item = (name: string, label: string) => stored(name, { object: 'account', viewKind: 'list', ...grid(label) });
/** A view of {@link MINE}'s own object, as the save door takes it. */
const mine = (name: string, label: string) => ({ name, object: 'note', viewKind: 'list', ...grid(label), data: { provider: 'object', object: 'note' } });
const ADDED = 'account.admin_added';
/** The administrator's own container: A's lists changed, and one list A does not ship. */
const customized = () => stored('account', container('env', { admin_added: grid('env admin') }));

/** One process over `store`, with `apps` installed before its stored rows are read. */
async function boot(store: ReturnType<typeof committedStore>, environmentId: string | undefined, apps: ReadonlyArray<typeof A | typeof B>) {
  const ql = new ObjectQL();
  ql.registerDriver(store.driver as never, true);
  await ql.init();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) ql.registry.registerObject(o as never, 'com.objectstack.metadata');
  const protocol = new ObjectStackProtocolImplementation(ql as never, undefined, environmentId);
  ql.registry.installPackage({ id: MINE, name: MINE, version: '1.0.0' } as never, 'authored');
  ql.registry.registerObject({ name: 'note', label: 'Note', fields: { name: { name: 'name', label: 'Name', type: 'text' } } } as never, MINE);
  const install = (id: typeof A | typeof B) => ql.registerApp({
    id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()!,
    views: [id === A ? container('alpha own') : { name: 'account', listViews: { admin_added: grid('beta own') } }],
  } as never);
  for (const id of apps) install(id);
  if (environmentId === undefined) await protocol.getMetaItems({ type: 'view' } as never);
  else await protocol.loadMetaFromDb();
  const entry = (n: string) => ql.registry.getItem('view', n) as Row | undefined;
  /** What the two public reads answer of `n`: its label by name, and whether the list holds it. */
  const served = async (n: string) => ({
    byName: await protocol.getMetaItem({ type: 'view', name: n } as never)
      .then((answer) => (answer as { item?: Row } | undefined)?.item?.label, () => undefined),
    listed: ((await protocol.getMetaItems({ type: 'view' } as never)) as { items: Row[] }).items.some((i) => i.name === n),
  });
  return { protocol, install, entry, served, registry: ql.registry };
}
/** Every walk and relay of the event has ended: each awaits only the store above, which uses no timer, so it ends within the turns drained here. */
const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await new Promise((r) => setImmediate(r)); };
const KERNELS = [['a kernel whose list read hydrates', undefined], ['a kernel with an environment', 'env_1']] as const;
/** The relay's own read: the active views, or, on a kernel with an environment, the boot's read of every active row. */
const isRelayRead = (environmentId: string | undefined, object: string, query: Query) => object === 'sys_metadata'
  && query?.where?.state === 'active' && query.where.name === undefined && (environmentId === undefined ? query.where.type === 'view' : query.where.type === undefined);

describe('[#43329] the stored views laid again after an install or uninstall keep what a write left', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  const seeded = (...rows: Row[]) => {
    const store = committedStore();
    for (const row of rows) store.rows.set(String(row.id), row);
    return store;
  };
  /** Runs `write`, holds it at its commit, and answers how to let it commit and wait for it. */
  const heldAtCommit = async (store: ReturnType<typeof committedStore>, write: () => Promise<unknown>) => {
    const reached = latch();
    const go = latch();
    store.hooks.beforeCommit = async () => { reached.open(); await go.opened; };
    const done = write();
    await Promise.race([reached.opened, done]);
    store.hooks.beforeCommit = undefined;
    return async () => { go.open(); return done; };
  };
  /** Holds the relay's first read once it has its rows. */
  const heldRelayRead = (store: ReturnType<typeof committedStore>, environmentId: string | undefined) => {
    const reached = latch();
    const go = latch();
    let reads = 0;
    store.hooks.afterFind = async (object, query) => {
      if (!isRelayRead(environmentId, object, query) || ++reads > 1) return;
      reached.open();
      await go.opened;
    };
    return { reached: reached.opened, release: go.open, reads: () => reads };
  };

  for (const [kernel, environmentId] of KERNELS) {
    for (const ttl of [undefined, '0']) {
      const cache = ttl === undefined ? '' : ', the overlay cache off';
      it(`${kernel}${cache}: a view whose delete commits after the relay read it is not served`, async () => {
        if (ttl !== undefined) vi.stubEnv('OS_METADATA_OVERLAY_CACHE_TTL_MS', ttl);
        const store = seeded(customized(), item('account.gone', 'gone'), item('account.kept', 'kept'));
        const p = await boot(store, environmentId, [A]);
        expect(p.entry('account.gone'), 'PREMISE').toMatchObject({ label: 'gone' });
        const commit = await heldAtCommit(store, () => p.protocol.deleteMetaItem({ type: 'view', name: 'account.gone' } as never));
        const relay = heldRelayRead(store, environmentId);
        p.registry.uninstallPackage(A);
        await relay.reached;
        expect(await commit(), 'PREMISE: the row is deleted').toMatchObject({ success: true, reset: true });
        expect(p.entry('account.gone'), 'PREMISE: the delete took the entry out').toBeUndefined();
        relay.release();
        await settle();
        expect(relay.reads(), 'read again once').toBe(2);
        expect(p.entry('account.gone')).toBeUndefined();
        expect(await p.served('account.gone')).toEqual({ byName: undefined, listed: false });
        const restarted = await boot(store, environmentId, []);
        for (const n of ['account', 'account.default', 'account.all_accounts', ADDED, 'account.kept']) expect(p.entry(n), n).toEqual(restarted.entry(n));
      });

      it(`${kernel}${cache}: a view whose save commits after the relay read its old row keeps the saved body`, async () => {
        if (ttl !== undefined) vi.stubEnv('OS_METADATA_OVERLAY_CACHE_TTL_MS', ttl);
        const store = seeded(customized(), stored('note.mine', mine('note.mine', 'old'), MINE));
        const p = await boot(store, environmentId, [A]);
        expect(p.entry('note.mine'), 'PREMISE').toMatchObject({ label: 'old' });
        const save = (name: string, label: string) => () => p.protocol.saveMetaItem({ type: 'view', name, packageId: MINE, item: mine(name, label) } as never);
        const commit = await heldAtCommit(store, save('note.mine', 'new'));
        const relay = heldRelayRead(store, environmentId);
        p.registry.uninstallPackage(A);
        await relay.reached;
        await commit();
        await save('note.first', 'first saved')();
        relay.release();
        await settle();
        expect(p.entry('note.mine')).toMatchObject({ label: 'new' });
        expect(p.entry('note.first')).toMatchObject({ label: 'first saved' });
      });
    }

    // The container is the last row the relay lays. B ships a list the
    // container laid until now, so the container gives the name up, and the
    // reconcile heals it from the store: that read still holds the row.
    it(`${kernel}: a view deleted while the last row is laid is not served, and the arriving app's view is`, async () => {
      const store = seeded(item(ADDED, 'env item'), customized());
      const p = await boot(store, environmentId, [A]);
      const commit = await heldAtCommit(store, () => p.protocol.deleteMetaItem({ type: 'view', name: ADDED } as never));
      const reached = latch();
      const go = latch();
      let relayed = false;
      store.hooks.afterFind = async (object, query) => {
        relayed ||= isRelayRead(environmentId, object, query);
        if (!relayed || query?.where?.name !== ADDED) return;
        store.hooks.afterFind = undefined;
        reached.open();
        await go.opened;
      };
      p.install(B);
      await reached.opened;
      await commit();
      expect(p.entry(ADDED), 'PREMISE: the delete took the entry out').toMatchObject({ label: 'beta own' });
      go.open();
      await settle();
      expect(p.entry(ADDED)).toMatchObject({ label: 'beta own', _packageId: B });
      expect(p.entry(ADDED)).toEqual((await boot(store, environmentId, [A, B])).entry(ADDED));
      // Nor does a later event bring it back.
      p.registry.uninstallPackage(B);
      await settle();
      expect(p.entry(ADDED)).toMatchObject({ label: 'env admin' });
    });

    it(`${kernel}: a view is deleted during every read: five reads, one line, and no deleted view is served`, async () => {
      // This kernel's relay reads through the overlay cache, which would answer it with no read of the store.
      if (environmentId === undefined) vi.stubEnv('OS_METADATA_OVERLAY_CACHE_TTL_MS', '0');
      const gone = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `account.gone_${n}`);
      const store = seeded(...gone.map((n) => item(n, n)), stored('note.mine', mine('note.mine', 'old'), MINE), customized());
      const p = await boot(store, environmentId, [A]);
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const said = () => error.mock.calls.filter((call) => String(call[0]).includes('the stored views were read')).length;
      let reads = 0;
      let writing = false;
      const busy = async (object: string, query: Query) => {
        if (writing || !isRelayRead(environmentId, object, query)) return;
        writing = true;
        const next = gone[reads++];
        if (next !== undefined) await p.protocol.deleteMetaItem({ type: 'view', name: next } as never);
        if (reads === 5) await p.protocol.saveMetaItem({ type: 'view', name: 'note.mine', packageId: MINE, item: mine('note.mine', 'new') } as never);
        writing = false;
      };
      store.hooks.afterFind = busy;
      p.registry.uninstallPackage(A);
      await vi.waitFor(() => expect(said()).toBe(1));
      await settle();
      expect(reads).toBe(5);
      for (const n of gone.slice(0, 5)) expect(p.entry(n), n).toBeUndefined();
      expect(p.entry('note.mine')).toMatchObject({ label: 'new' });
      expect(said()).toBe(1);

      p.install(A);
      await vi.waitFor(() => expect(reads).toBe(10));
      await settle();
      expect(reads, 'a second event has five reads of its own').toBe(10);
      expect(said(), 'and is not said again').toBe(1);
      for (const n of gone.slice(0, 10)) expect(p.entry(n), n).toBeUndefined();
      expect(p.entry(gone[10]!)).toMatchObject({ label: gone[10] });
    });

    it(`${kernel}: the store down and a view that cannot be read, in turns: one line for each, until a relay succeeds`, async () => {
      // The rows are changed under the engine here, so no read may be a cached one.
      vi.stubEnv('OS_METADATA_OVERLAY_CACHE_TTL_MS', '0');
      const store = seeded(customized());
      const p = await boot(store, environmentId, [A]);
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const said = () => error.mock.calls.filter((call) => String(call[0]).startsWith('[Metadata] after a package was installed')).length;
      let down = false;
      store.hooks.afterFind = async (object, query) => { if (down && isRelayRead(environmentId, object, query)) throw new Error('store down'); };
      const broken = { ...item('account.broken', 'broken'), metadata: '{' };
      const event = async (state: 'down' | 'broken' | 'well') => {
        down = state === 'down';
        if (state === 'broken') store.rows.set('broken', broken);
        else store.rows.delete('broken');
        if (p.registry.getPackage(A)) p.registry.uninstallPackage(A);
        else p.install(A);
        await settle();
        return said();
      };
      const lines: number[] = [];
      for (const state of ['down', 'broken', 'down', 'broken', 'well', 'down', 'broken', 'down'] as const) lines.push(await event(state));
      expect(lines).toEqual([1, 2, 2, 2, 2, 3, 4, 4]);
    });
  }

  it('a list read that lays the same rows while the relay reads is no write: the relay does not read again', async () => {
    const store = seeded(customized(), item('account.kept', 'kept'));
    // The overlay cache off: a list read here is a read of the store.
    vi.stubEnv('OS_METADATA_OVERLAY_CACHE_TTL_MS', '0');
    const p = await boot(store, undefined, [A]);
    const relay = heldRelayRead(store, undefined);
    p.registry.uninstallPackage(A);
    await relay.reached;
    await p.protocol.getMetaItems({ type: 'view' } as never);
    expect(relay.reads(), 'PREMISE: the relay\'s read and the list read').toBe(2);
    relay.release();
    await settle();
    expect(relay.reads()).toBe(2);
    expect(p.entry('account.kept')).toMatchObject({ label: 'kept' });
  });
});
