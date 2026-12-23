// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const A = 'com.acme.alpha';
type Row = Record<string, unknown>;
type Query = { where?: Record<string, unknown>; limit?: number } | undefined;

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

async function boot(store: ReturnType<typeof committedStore>, environmentId: string | undefined, withA: boolean) {
  const ql = new ObjectQL();
  ql.registerDriver(store.driver as never, true);
  await ql.init();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) ql.registry.registerObject(o as never, 'com.objectstack.metadata');
  const protocol = new ObjectStackProtocolImplementation(ql as never, undefined, environmentId);
  const installA = () => ql.registerApp({ id: A, name: A, version: '1.0.0', type: 'app', namespace: 'alpha', views: [container('alpha own')] } as never);
  if (withA) installA();
  if (environmentId === undefined) await protocol.getMetaItems({ type: 'view' } as never);
  else await protocol.loadMetaFromDb();
  const entry = (n: string) => ql.registry.getItem('view', n) as Row | undefined;
  return { ql, protocol, installA, entry, registry: ql.registry };
}
const settle = () => new Promise((r) => setTimeout(r, 30));
const KERNELS = [['list', undefined], ['env', 'env_1']] as const;
const isRelayRead = (env: string | undefined, object: string, q: Query) => object === 'sys_metadata' && q?.where?.name === undefined && q?.where?.state === 'active' && (env === undefined ? q.where.type === 'view' : q.where.type === undefined);

describe('probe', () => {
  for (const [k, env] of KERNELS) {
    for (const door of ['none', 'item']) it(`${k}: walk ${door}`, async () => {
      const X = 'account.admin_added';
      const store = committedStore();
      for (const r of [item(X, 'X item'), stored('account', container('env', { admin_added: grid('env admin') }))]) store.rows.set(String(r.id), r);
      const p = await boot(store, env, true);
      console.log(k, 'before', p.entry(X)?.label);
      const log: string[] = [];
      const atWalk = latch(); const walk = latch(); let armed = true;
      store.hooks.afterFind = async (o, q) => {
        if (o !== 'sys_metadata') return;
        log.push(JSON.stringify(q?.where));
        if (armed && q?.where?.name === X) { armed = false; atWalk.open(); await walk.opened; }
      };
      const atCommit = latch(); const commit = latch();
      store.hooks.beforeCommit = async () => { atCommit.open(); await commit.opened; };
      const after = store.hooks.afterFind; store.hooks.afterFind = undefined;
      const del = door === 'item' ? p.protocol.deleteMetaItem({ type: 'view', name: X } as never) : undefined;
      if (del) await atCommit.opened;
      store.hooks.afterFind = after;
      p.ql.registerApp({ id: 'com.acme.beta', name: 'b', version: '1.0.0', type: 'app', namespace: 'beta', views: [{ name: 'account', listViews: { admin_added: grid('beta own') } }] } as never);
      await Promise.race([atWalk.opened, settle()]);
      console.log(k, 'at walk', armed, log);
      commit.open(); await del;
      console.log(k, 'after delete', p.entry(X)?.label);
      walk.open();
      await settle();
      console.log(k, 'settled', p.entry(X), log.length);
      const f = await boot(store, env, true);
      f.ql.registerApp({ id: 'com.acme.beta', name: 'b', version: '1.0.0', type: 'app', namespace: 'beta', views: [{ name: 'account', listViews: { admin_added: grid('beta own') } }] } as never);
      await settle();
      console.log(k, 'restart-ish', f.entry(X)?.label);
    });
  }
});
