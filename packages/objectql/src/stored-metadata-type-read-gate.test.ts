// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27884] The engine's stored-row read gate (`stored-metadata-type-read-gate.ts`):
 * a caller-context read of `sys_metadata` / `sys_metadata_history` serves a
 * capability-gated type's documents (a datasource's connection configuration
 * and secret handle) only to holders of the capability the `/meta` type gate
 * names for that type. Every pin here is a negative or a preservation pin
 * against a driver that really evaluates the composed predicate.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { IRealtimeService, RealtimeEventPayload } from '@objectstack/spec/contracts';
import { STORED_METADATA_TYPE_READ_CAPABILITIES, storedMetadataTypesWithheldFrom } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';
import {
  storedBodyWithoutHandlerSources,
  storedMetadataCopyRowWithoutHandlerSources,
  storedMetadataRowWithoutHandlerSources,
  storedMetadataTypeReadFilter,
} from './stored-metadata-type-read-gate.js';

const CAPABILITY = 'manage_platform_settings';
const REF = 'sys_secret:sec_gate_pin_0001';
const HOST = 'db.gate-pin.internal';
const datasourceBody = JSON.stringify({
  name: 'ds_pin',
  driver: 'postgres',
  config: { host: HOST, port: 5432, database: 'pin_db', username: 'pin_user' },
  external: { credentialsRef: REF },
});
const viewBody = JSON.stringify({ name: 'v_pin', label: 'V', type: 'grid' });

const tableOf = (name: string) => ({
  name,
  label: name,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    type: { name: 'type', type: 'text' as const },
    name: { name: 'name', type: 'text' as const },
    metadata: { name: 'metadata', type: 'textarea' as const },
  },
});

/** A predicate evaluator for the shapes these reads compose: equality, `$in`, `$nin`, `$and`. */
function matches(row: Record<string, unknown>, where: unknown): boolean {
  if (!where || typeof where !== 'object') return true;
  return Object.entries(where as Record<string, unknown>).every(([key, cond]) => {
    if (key === '$and') return (cond as unknown[]).every((c) => matches(row, c));
    if (key.startsWith('$')) throw new Error(`pin driver: unsupported combinator ${key}`);
    const value = row[key] ?? null;
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      const c = cond as Record<string, unknown>;
      if ('$nin' in c) return !(c.$nin as unknown[]).includes(value);
      if ('$in' in c) return (c.$in as unknown[]).includes(value);
      if ('$eq' in c) return value === c.$eq;
      throw new Error(`pin driver: unsupported condition on ${key}: ${JSON.stringify(c)}`);
    }
    return value === (cond ?? null);
  });
}

function makeDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const rows = (o: string, ast: any) => Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) {
      const matched = rows(o, ast);
      return typeof ast?.limit === 'number' ? matched.slice(0, ast.limit) : matched;
    },
    findStream() { throw new Error('ns'); },
    async findOne(o: string, ast: any) { return rows(o, ast)[0] ?? null; },
    async count(o: string, ast: any) { return rows(o, ast).length; },
    async aggregate(o: string, ast: any) { return [{ n: rows(o, ast).length }]; },
    async create(o: string, data: Record<string, unknown>) {
      const row = { ...data };
      storeFor(o).set(String(data.id), row);
      return row;
    },
    async update(o: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(o); const up = { ...s.get(id), ...data, id }; s.set(id, up); return up;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async bulkCreate(o: string, rs: Record<string, unknown>[]) { return Promise.all(rs.map((r) => this.create(o, r))); },
    async updateMany() { return 0; }, async deleteMany() { return 0; },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async upsert(o: string, data: Record<string, unknown>) { return this.create(o, data); },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return driver;
}

/** A datasource administrator: holds the row's capability (platform administrators do). */
const ADMIN = { userId: 'u_admin', systemPermissions: [CAPABILITY, 'manage_metadata', 'studio.access'] };
/** A caller below datasource administration. */
const ORG_ADMIN = { userId: 'u_org_admin', systemPermissions: ['manage_org_users', 'setup.access', 'setup.write', 'manage_mailboxes'] };
/** A caller that may enter Studio (and so read the history table) without datasource administration. */
const STUDIO_AUTHOR = { userId: 'u_author', systemPermissions: ['studio.access', 'manage_metadata'] };
/** A plain reader: no capability set at all. */
const READER = { userId: 'u_reader' };

describe('[#27884] stored-row read gate on the stored-metadata tables', () => {
  let engine: ObjectQL;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(makeDriver(), true);
    await engine.init();
    for (const table of ['sys_metadata', 'sys_metadata_history']) {
      engine.registry.registerObject(tableOf(table));
      await engine.insert(table, { id: `${table}_ds`, type: 'datasource', name: 'ds_pin', metadata: datasourceBody }, { context: { isSystem: true } });
      await engine.insert(table, { id: `${table}_cat`, type: 'external_catalog', name: 'ds_pin', metadata: '{}' }, { context: { isSystem: true } });
      await engine.insert(table, { id: `${table}_view`, type: 'view', name: 'v_pin', metadata: viewBody }, { context: { isSystem: true } });
    }
    vi.spyOn((engine as any).logger, 'debug').mockImplementation(() => undefined);
  });

  it('a datasource administrator reads the row whole', async () => {
    const rows = await engine.find('sys_metadata', { where: { type: 'datasource' }, context: ADMIN });
    expect(rows).toHaveLength(1);
    const body = JSON.parse(rows[0].metadata);
    expect(body.external.credentialsRef).toBe(REF);
    expect(body.config).toMatchObject({ host: HOST, port: 5432, database: 'pin_db', username: 'pin_user' });
    const one = await engine.findOne('sys_metadata', { where: { id: 'sys_metadata_ds' }, context: ADMIN });
    expect(one?.type).toBe('datasource');
    expect(await engine.count('sys_metadata', { context: ADMIN })).toBe(3);
  });

  for (const [label, caller] of [['a caller below datasource administration', ORG_ADMIN], ['a plain reader', READER]] as const) {
    it(`${label} is served no datasource-family row on sys_metadata (find, findOne, count, aggregate)`, async () => {
      const listed = await engine.find('sys_metadata', { context: caller });
      expect(listed.map((r: any) => r.type).sort()).toEqual(['view']);
      expect(JSON.stringify(listed)).not.toContain(REF);
      expect(JSON.stringify(listed)).not.toContain(HOST);

      // Asked for by type: nothing, not a refusal that names the row.
      expect(await engine.find('sys_metadata', { where: { type: 'datasource' }, context: caller })).toEqual([]);
      // A get of the row's id answers as a get of a row that does not exist.
      expect(await engine.findOne('sys_metadata', { where: { id: 'sys_metadata_ds' }, context: caller })).toBeNull();
      expect(await engine.count('sys_metadata', { where: { type: 'datasource' }, context: caller })).toBe(0);
      expect(await engine.count('sys_metadata', { context: caller })).toBe(1);
      const agg: any = await engine.aggregate('sys_metadata', { where: { type: 'external_catalog' }, groupBy: ['type'], aggregations: [{ function: 'count', alias: 'n' }], context: caller });
      expect(JSON.stringify(agg)).toContain('"n":0');
    });
  }

  it('the history table (the same document, versioned) is gated by the same row', async () => {
    const author = await engine.find('sys_metadata_history', { context: STUDIO_AUTHOR });
    expect(author.map((r: any) => r.type)).toEqual(['view']);
    expect(await engine.findOne('sys_metadata_history', { where: { id: 'sys_metadata_history_ds' }, context: STUDIO_AUTHOR })).toBeNull();
    const admin = await engine.find('sys_metadata_history', { context: ADMIN });
    expect(admin.map((r: any) => r.type).sort()).toEqual(['datasource', 'external_catalog', 'view']);
  });

  it('a system read is the platform\'s own and is not narrowed', async () => {
    const rows = await engine.find('sys_metadata', { context: { isSystem: true } });
    expect(rows).toHaveLength(3);
  });

  it('the composed predicate names exactly the types whose capability the caller lacks', () => {
    expect(storedMetadataTypeReadFilter({ object: 'sys_metadata', operation: 'find', context: ORG_ADMIN as any }))
      .toEqual({ type: { $nin: ['datasource', 'external_catalog'] } });
    expect(storedMetadataTypeReadFilter({ object: 'sys_metadata', operation: 'find', context: ADMIN as any })).toBeUndefined();
    // Outside the family, and on a write, nothing is composed.
    expect(storedMetadataTypeReadFilter({ object: 'task', operation: 'find', context: READER as any })).toBeUndefined();
    expect(storedMetadataTypeReadFilter({ object: 'sys_metadata', operation: 'update', context: READER as any })).toBeUndefined();
    // Every type in the row is withheld from a caller with no capability set.
    expect(storedMetadataTypesWithheldFrom(READER)).toEqual(Object.keys(STORED_METADATA_TYPE_READ_CAPABILITIES));
  });
});

describe('[#27884] realtime events of a datasource-family row carry no body to any subscriber', () => {
  it('insert and update events of a datasource row withhold the body; an ungated row keeps it', async () => {
    const published: RealtimeEventPayload[] = [];
    const realtime: IRealtimeService = {
      publish: vi.fn(async (event: RealtimeEventPayload) => { published.push(event); }),
      subscribe: vi.fn(async () => 'sub-1'),
      unsubscribe: vi.fn(async () => undefined),
    };
    const engine = new ObjectQL();
    engine.registerDriver(makeDriver(), true);
    await engine.init();
    engine.registry.registerObject(tableOf('sys_metadata'));
    engine.setRealtimeService(realtime);
    vi.spyOn((engine as any).logger, 'debug').mockImplementation(() => undefined);

    await engine.insert('sys_metadata', { id: 'e_ds', type: 'datasource', name: 'ds_pin', metadata: datasourceBody }, { context: { isSystem: true } });
    await engine.update('sys_metadata', { id: 'e_ds', metadata: datasourceBody }, { context: { isSystem: true } });
    await engine.insert('sys_metadata', { id: 'e_cat', type: 'external_catalog', name: 'ds_pin', metadata: '{"tables":[]}' }, { context: { isSystem: true } });
    await engine.insert('sys_metadata', { id: 'e_view', type: 'view', name: 'v_pin', metadata: viewBody }, { context: { isSystem: true } });

    expect(published).toHaveLength(4);
    for (const event of published.slice(0, 3)) {
      const payload = event.payload as Record<string, any>;
      expect(JSON.stringify(payload)).not.toContain(REF);
      expect(JSON.stringify(payload)).not.toContain(HOST);
      expect(payload.after).not.toHaveProperty('metadata');
      if (payload.changes) expect(payload.changes).not.toHaveProperty('metadata');
    }
    expect((published[3].payload as Record<string, any>).after.metadata).toBe(viewBody);
  });
});

// ── Handler source is served to authors, on the stored rows ───────────────────
//
// The `/meta` read doors serve the code of an action, a hook and a job to a
// caller who may author metadata, and everyone else the document without it.
// The stored rows carry the same documents, and the activity stream keeps a
// copy of each row it was written for, so both are served by the same rule to
// every caller-context read. Driven through the engine, against a driver that
// returns the stored rows themselves, so a row mutated in place would show.

const GUARD_SOURCE = 'if (ctx.input.total < 0) throw new Error("A total is never negative");';
const SETTLE_SOURCE = 'return { overdue: ctx.record.due < Date.now() };';
const SWEEP_SOURCE = 'return { swept: 0 };';
const DRAFT_SOURCE = 'return { overdue: false };';
const scriptBody = (source: string) => ({ language: 'js', source, capabilities: ['log'], timeoutMs: 2000 });
const withoutText = (source: string) => { const { source: _withheld, ...rest } = scriptBody(source); return rest; };

const HOOK = { name: 'guard_total', object: 'invoice', events: ['beforeUpdate'], body: scriptBody(GUARD_SOURCE) };
const ACTION = { name: 'settle', label: 'Settle', type: 'script', objectName: 'invoice', body: scriptBody(SETTLE_SOURCE) };
const ACTION_DRAFT = { ...ACTION, body: scriptBody(DRAFT_SOURCE) };
const JOB = { name: 'nightly_sweep', schedule: { type: 'cron', expression: '0 1 * * *' }, body: scriptBody(SWEEP_SOURCE) };
const OBJECT = { name: 'invoice', label: 'Invoice', fields: { total: { type: 'number' } }, actions: [ACTION, { name: 'help', type: 'url', target: '/help' }] };
const EXPRESSION_HOOK = { name: 'stamp_total', object: 'invoice', events: ['beforeInsert'], body: { language: 'expression', source: 'record.total * 2' } };
const SOURCES = [GUARD_SOURCE, SETTLE_SOURCE, SWEEP_SOURCE, DRAFT_SOURCE, 'record.total * 2'];

const STORED_ROWS = [
  { id: 'r_hook', type: 'hook', name: 'guard_total', state: 'active', metadata: JSON.stringify(HOOK) },
  { id: 'r_action', type: 'action', name: 'settle', state: 'active', metadata: JSON.stringify(ACTION) },
  // A draft is its own row, with its own body.
  { id: 'r_action_draft', type: 'action', name: 'settle', state: 'draft', metadata: JSON.stringify(ACTION_DRAFT) },
  { id: 'r_job', type: 'job', name: 'nightly_sweep', state: 'active', metadata: JSON.stringify(JOB) },
  { id: 'r_object', type: 'object', name: 'invoice', state: 'active', metadata: JSON.stringify(OBJECT) },
  { id: 'r_expression', type: 'hook', name: 'stamp_total', state: 'active', metadata: JSON.stringify(EXPRESSION_HOOK) },
  // A type that carries no handler: served as stored, to everyone.
  { id: 'r_view', type: 'view', name: 'v_pin', state: 'active', metadata: viewBody },
  // A hook that names its code and carries none.
  { id: 'r_named', type: 'hook', name: 'named', state: 'active', metadata: JSON.stringify({ name: 'named', object: 'invoice', handler: 'registered' }) },
  // A body that is no document: it cannot be judged.
  { id: 'r_torn', type: 'hook', name: 'torn', state: 'active', metadata: `{"name":"torn","body":{"source":"${'x'.repeat(8)}` },
] as const;

/** What a caller who may not author metadata is served of each stored row's body. */
const SERVED_BODIES: Record<string, unknown> = {
  r_hook: { ...HOOK, body: withoutText(GUARD_SOURCE) },
  r_action: { ...ACTION, body: withoutText(SETTLE_SOURCE) },
  r_action_draft: { ...ACTION, body: withoutText(DRAFT_SOURCE) },
  r_job: { ...JOB, body: withoutText(SWEEP_SOURCE) },
  r_object: { ...OBJECT, actions: [{ ...ACTION, body: withoutText(SETTLE_SOURCE) }, OBJECT.actions[1]] },
  r_expression: { ...EXPRESSION_HOOK, body: { language: 'expression' } },
};

const activityTable = {
  name: 'sys_activity',
  label: 'Activity',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    type: { name: 'type', type: 'text' as const },
    object_name: { name: 'object_name', type: 'text' as const },
    record_id: { name: 'record_id', type: 'text' as const },
    summary: { name: 'summary', type: 'text' as const },
    metadata: { name: 'metadata', type: 'textarea' as const },
  },
};
const TASK_COPY = JSON.stringify({ old: null, new: { title: 'Ship', metadata: { body: { language: 'js', source: 'a task field of that name' } } } });
const ACTIVITY_ROWS = [
  // Created: the whole row, its type beside its body.
  { id: 'a_created', type: 'created', object_name: 'sys_metadata', record_id: 'r_hook', summary: 'Created guard_total', metadata: JSON.stringify({ old: null, new: { id: 'r_hook', type: 'hook', name: 'guard_total', metadata: JSON.stringify(HOOK) }, text_sources: {} }) },
  // Updated: only the keys that changed, so no type on either side.
  { id: 'a_updated', type: 'updated', object_name: 'sys_metadata', record_id: 'r_action', summary: 'Updated settle', metadata: JSON.stringify({ old: { metadata: JSON.stringify(ACTION) }, new: { metadata: JSON.stringify(ACTION_DRAFT) } }) },
  // A history row's copy, its body kept as a document and not as text.
  { id: 'a_history', type: 'created', object_name: 'sys_metadata_history', record_id: 'h_1', summary: 'Created version', metadata: JSON.stringify({ old: null, new: { type: 'job', metadata: JOB } }) },
  // Written for another object: not this rule's row, whatever its keys are called.
  { id: 'a_task', type: 'created', object_name: 'task', record_id: 't_1', summary: 'Created Ship', metadata: TASK_COPY },
  // A copy that cannot be read.
  { id: 'a_torn', type: 'created', object_name: 'sys_metadata', record_id: 'r_torn', summary: 'Created torn', metadata: '{"new":{"metadata":"{\\"body\\":{\\"source\\":\\"xxxxxxxx' },
  // A side whose body cannot be judged: that body is withheld, the rest of the copy kept.
  { id: 'a_torn_side', type: 'created', object_name: 'sys_metadata', record_id: 'r_torn', summary: 'Created torn', metadata: JSON.stringify({ old: null, new: { type: 'hook', name: 'torn', metadata: '{"body":{"source":"xxxxxxxx' } }) },
] as const;

/** Callers served handler source: each authoring capability alone, and both. */
const AUTHORS = [
  ['a holder of manage_metadata', { userId: 'u_mm', systemPermissions: ['manage_metadata'] }],
  ['a holder of studio.access', { userId: 'u_studio', systemPermissions: ['studio.access'] }],
  ['a platform administrator', ADMIN],
] as const;
/** Callers served the rows without it. */
const NON_AUTHORS = [
  ['an organization administrator (setup.access)', ORG_ADMIN],
  ['an auditor (view_all_audit_log)', { userId: 'u_audit', systemPermissions: ['view_all_audit_log', 'manage_platform_settings'] }],
  ['a caller with no capability set', READER],
] as const;

describe('handler source is served to authors: the stored rows', () => {
  let engine: ObjectQL;

  beforeEach(async () => {
    engine = new ObjectQL();
    engine.registerDriver(makeDriver(), true);
    await engine.init();
    const table = (name: string) => ({ ...tableOf(name), fields: { ...tableOf(name).fields, state: { name: 'state', type: 'text' as const } } });
    for (const name of ['sys_metadata', 'sys_metadata_history']) {
      engine.registry.registerObject(table(name));
      for (const row of STORED_ROWS) await engine.insert(name, { ...row }, { context: { isSystem: true } });
    }
    engine.registry.registerObject(activityTable);
    for (const row of ACTIVITY_ROWS) await engine.insert('sys_activity', { ...row }, { context: { isSystem: true } });
    vi.spyOn((engine as any).logger, 'debug').mockImplementation(() => undefined);
  });

  const byId = (rows: any[]) => Object.fromEntries(rows.map((r) => [r.id, r]));
  /** The rows as stored (the engine stamps its own columns on insert): the platform's own read. */
  const storedById = async (table: string) => byId(await engine.find(table, { context: { isSystem: true } }));
  const expectNoSource = (value: unknown) => {
    const text = JSON.stringify(value);
    for (const source of SOURCES) {
      expect(text).not.toContain(source);
      expect(text).not.toContain(JSON.stringify(source).slice(1, -1));
    }
  };

  for (const table of ['sys_metadata', 'sys_metadata_history'] as const) {
    for (const [label, caller] of NON_AUTHORS) {
      it(`${table}: ${label} is served every row, each body without the source of its handlers (find, findOne)`, async () => {
        const whole = await storedById(table);
        const listed = await engine.find(table, { context: caller as any });
        expect(listed.map((r: any) => r.id).sort()).toEqual(STORED_ROWS.map((r) => r.id).sort());
        expectNoSource(listed);
        const rows = byId(listed);
        for (const [id, body] of Object.entries(SERVED_BODIES)) {
          // The body is still the text column it was, and every other key of the document is as stored.
          expect(typeof rows[id].metadata, id).toBe('string');
          expect(JSON.parse(rows[id].metadata), id).toEqual(body);
          expect({ ...rows[id], metadata: undefined }, id).toEqual({ ...whole[id], metadata: undefined });
        }
        // A row that carries no handler is the stored text, byte for byte.
        expect(rows.r_view.metadata).toBe(viewBody);
        expect(rows.r_named.metadata).toBe(STORED_ROWS.find((r) => r.id === 'r_named')!.metadata);
        // A body that cannot be judged is withheld; the row and its other columns are served.
        const { metadata: _torn, ...tornRest } = whole.r_torn;
        expect(rows.r_torn).toEqual(tornRest);
        expect(rows.r_torn).toMatchObject({ id: 'r_torn', type: 'hook', name: 'torn', state: 'active' });

        for (const id of Object.keys(SERVED_BODIES)) {
          const one = await engine.findOne(table, { where: { id }, context: caller as any });
          expect(JSON.parse(one!.metadata), id).toEqual(SERVED_BODIES[id]);
          expectNoSource(one);
        }
        expect(await engine.findOne(table, { where: { id: 'r_torn' }, context: caller as any })).not.toHaveProperty('metadata');
      });
    }

    for (const [label, caller] of AUTHORS) {
      it(`${table}: ${label} is served every body whole, as stored`, async () => {
        const whole = await storedById(table);
        const rows = byId(await engine.find(table, { context: caller as any }));
        for (const stored of STORED_ROWS) {
          expect(rows[stored.id], stored.id).toEqual(whole[stored.id]);
          expect(rows[stored.id].metadata, stored.id).toBe(stored.metadata);
        }
        const one = await engine.findOne(table, { where: { id: 'r_hook' }, context: caller as any });
        expect(JSON.parse(one!.metadata).body.source).toBe(GUARD_SOURCE);
      });
    }
  }

  it('a system read and a read with no caller are the platform\'s own: the whole row', async () => {
    for (const options of [{ context: { isSystem: true } }, {}] as any[]) {
      const rows = byId(await engine.find('sys_metadata', options));
      for (const stored of STORED_ROWS) expect(rows[stored.id]).toMatchObject(stored);
    }
  });

  it('the stored row is never changed by a read that serves it without the source', async () => {
    await engine.find('sys_metadata', { context: ORG_ADMIN as any });
    await engine.findOne('sys_metadata', { where: { id: 'r_object' }, context: READER as any });
    await engine.find('sys_activity', { context: ORG_ADMIN as any });
    const rows = await storedById('sys_metadata');
    for (const stored of STORED_ROWS) expect(rows[stored.id]).toMatchObject(stored);
    const copies = await storedById('sys_activity');
    for (const stored of ACTIVITY_ROWS) expect(copies[stored.id]).toMatchObject(stored);
  });

  it('a read that selects the body without the type is judged by the type all the same, and is served the columns it asked for', async () => {
    const listed = await engine.find('sys_metadata', { fields: ['id', 'metadata'], context: ORG_ADMIN as any } as any);
    expectNoSource(listed);
    const rows = byId(listed);
    expect(JSON.parse(rows.r_hook.metadata)).toEqual(SERVED_BODIES.r_hook);
    for (const row of listed) expect(row).not.toHaveProperty('type');
    // An author's projection is not touched.
    const author = byId(await engine.find('sys_metadata', { fields: ['id', 'metadata'], context: ADMIN as any } as any));
    expect(author.r_hook.metadata).toBe(STORED_ROWS[0].metadata);
  });

  it('count and aggregate serve no body and are answered as before', async () => {
    expect(await engine.count('sys_metadata', { context: ORG_ADMIN as any })).toBe(STORED_ROWS.length);
    const agg: any = await engine.aggregate('sys_metadata', { groupBy: ['type'], aggregations: [{ function: 'count', alias: 'n' }], context: ORG_ADMIN as any });
    expect(JSON.stringify(agg)).toContain(`"n":${STORED_ROWS.length}`);
  });

  describe('the activity stream\'s copies of those rows', () => {
    for (const [label, caller] of NON_AUTHORS) {
      it(`${label} is served each copy without the source of its handlers`, async () => {
        const listed = await engine.find('sys_activity', { context: caller as any });
        expect(listed).toHaveLength(ACTIVITY_ROWS.length);
        const rows = byId(listed);

        const created = JSON.parse(rows.a_created.metadata);
        expect(JSON.parse(created.new.metadata)).toEqual(SERVED_BODIES.r_hook);
        expect(created.new).toMatchObject({ id: 'r_hook', type: 'hook', name: 'guard_total' });
        expect(created.text_sources).toEqual({});
        expect(rows.a_created.summary).toBe('Created guard_total');

        // A diff names no type: every place of every type is judged, on both sides.
        const updated = JSON.parse(rows.a_updated.metadata);
        expect(JSON.parse(updated.old.metadata)).toEqual(SERVED_BODIES.r_action);
        expect(JSON.parse(updated.new.metadata)).toEqual(SERVED_BODIES.r_action_draft);

        // A body kept as a document is served as a document.
        expect(JSON.parse(rows.a_history.metadata).new.metadata).toEqual(SERVED_BODIES.r_job);

        // Another object's row is served as stored, byte for byte.
        expect(rows.a_task.metadata).toBe(TASK_COPY);

        // A copy that cannot be read is withheld; a side that cannot be judged loses its body alone.
        expect(rows.a_torn).not.toHaveProperty('metadata');
        expect(rows.a_torn.summary).toBe('Created torn');
        expect(JSON.parse(rows.a_torn_side.metadata)).toEqual({ old: null, new: { type: 'hook', name: 'torn' } });

        for (const id of ['a_created', 'a_updated', 'a_history', 'a_torn', 'a_torn_side']) expectNoSource(rows[id]);
        expectNoSource(await engine.findOne('sys_activity', { where: { id: 'a_created' }, context: caller as any }));
      });
    }

    for (const [label, caller] of AUTHORS) {
      it(`${label} is served each copy whole`, async () => {
        const whole = await storedById('sys_activity');
        const rows = byId(await engine.find('sys_activity', { context: caller as any }));
        for (const stored of ACTIVITY_ROWS) {
          expect(rows[stored.id], stored.id).toEqual(whole[stored.id]);
          expect(rows[stored.id].metadata, stored.id).toBe(stored.metadata);
        }
      });
    }

    it('a reference field into the activity stream, expanded by a caller who is no author, serves each copy without the source', async () => {
      engine.registry.registerObject({
        name: 'review_note',
        label: 'Review note',
        fields: {
          id: { name: 'id', type: 'text' as const, primaryKey: true },
          entry: { name: 'entry', type: 'lookup' as const, reference: 'sys_activity' },
          entries: { name: 'entries', type: 'lookup' as const, reference: 'sys_activity', multiple: true },
        },
      } as any);
      await engine.insert('review_note', { id: 'n_1', entry: 'a_created', entries: ['a_updated', 'a_history', 'a_task'] }, { context: { isSystem: true } });

      for (const [, caller] of NON_AUTHORS) {
        const rows = await engine.find('review_note', { expand: { entry: {}, entries: {} } as any, context: caller as any });
        expect(rows).toHaveLength(1);
        expectNoSource(rows);
        // Expanded, not left as the stored id: the copy is there, without the source.
        const entry = rows[0].entry as Record<string, any>;
        expect(JSON.parse(JSON.parse(entry.metadata).new.metadata)).toEqual(SERVED_BODIES.r_hook);
        const entries = byId(rows[0].entries as any[]);
        expect(JSON.parse(JSON.parse(entries.a_updated.metadata).new.metadata)).toEqual(SERVED_BODIES.r_action_draft);
        expect(entries.a_task.metadata).toBe(TASK_COPY);
        // A projection of the expansion that names the copy alone is judged the same.
        const one = await engine.findOne('review_note', { where: { id: 'n_1' }, expand: { entry: { fields: ['id', 'metadata'] } } as any, context: caller as any });
        expectNoSource(one);
        expect(JSON.parse(JSON.parse((one!.entry as any).metadata).new.metadata)).toEqual(SERVED_BODIES.r_hook);
      }

      // An author's expansion carries the copy whole.
      const author = await engine.find('review_note', { expand: { entry: {} } as any, context: ADMIN as any });
      expect((author[0].entry as any).metadata).toBe(ACTIVITY_ROWS[0].metadata);
    });

    it('a read that selects the copy without the object it was written for is judged by it all the same', async () => {
      const listed = await engine.find('sys_activity', { fields: ['id', 'metadata'], context: ORG_ADMIN as any } as any);
      const rows = byId(listed);
      expectNoSource(rows.a_created);
      expect(rows.a_task.metadata).toBe(TASK_COPY);
      for (const row of listed) expect(row).not.toHaveProperty('object_name');
    });
  });
});

describe('handler source is served to authors: the document functions of the stored-row gate', () => {
  it('a body of a type that carries no handler is returned unread, whatever it holds', () => {
    const odd = '{not json';
    expect(storedBodyWithoutHandlerSources('view', odd)).toEqual({ ok: true, body: odd });
    expect(storedBodyWithoutHandlerSources('view', { body: { source: 'kept' } })).toEqual({ ok: true, body: { body: { source: 'kept' } } });
  });

  it('a body of a type that carries one is judged: text in, text out; document in, document out; no text is no document', () => {
    const text = JSON.stringify(HOOK);
    expect(storedBodyWithoutHandlerSources('hook', text)).toEqual({ ok: true, body: JSON.stringify(SERVED_BODIES.r_hook) });
    expect(storedBodyWithoutHandlerSources('hook', HOOK)).toEqual({ ok: true, body: SERVED_BODIES.r_hook });
    expect(storedBodyWithoutHandlerSources('hook', '{torn')).toEqual({ ok: false });
    for (const empty of [null, undefined]) expect(storedBodyWithoutHandlerSources('hook', empty)).toEqual({ ok: true, body: empty });
    // Nothing to withhold: the same value, not a copy.
    const named = JSON.stringify({ name: 'named', handler: 'registered' });
    expect(storedBodyWithoutHandlerSources('hook', named).ok && (storedBodyWithoutHandlerSources('hook', named) as any).body).toBe(named);
  });

  it('a body whose type is not known is judged at every place of every type', () => {
    for (const type of [undefined, null, '', 7]) {
      expect(storedBodyWithoutHandlerSources(type, JSON.stringify(OBJECT))).toEqual({ ok: true, body: JSON.stringify(SERVED_BODIES.r_object) });
      expect(storedBodyWithoutHandlerSources(type, JSON.stringify(JOB))).toEqual({ ok: true, body: JSON.stringify(SERVED_BODIES.r_job) });
      expect(storedBodyWithoutHandlerSources(type, '{torn')).toEqual({ ok: false });
    }
  });

  it('a row and a copy with nothing to withhold are the same object', () => {
    const view = { id: 'v', type: 'view', metadata: viewBody };
    expect(storedMetadataRowWithoutHandlerSources(view)).toBe(view);
    const bare = { id: 'b', type: 'hook' };
    expect(storedMetadataRowWithoutHandlerSources(bare)).toBe(bare);
    const copy = { id: 'c', object_name: 'sys_metadata', metadata: JSON.stringify({ old: null, new: { type: 'view', metadata: viewBody } }) };
    expect(storedMetadataCopyRowWithoutHandlerSources(copy)).toBe(copy);
    const other = { id: 'o', object_name: 'task', metadata: '{torn' };
    expect(storedMetadataCopyRowWithoutHandlerSources(other)).toBe(other);
    for (const value of [null, undefined, 'row', 3]) {
      expect(storedMetadataRowWithoutHandlerSources(value)).toBe(value);
      expect(storedMetadataCopyRowWithoutHandlerSources(value)).toBe(value);
    }
  });
});

describe('handler source is served to authors: a record event carries none to any subscriber', () => {
  it('the events of a stored row and of its activity copy are published without the source; a row with no handler is published as stored', async () => {
    const published: RealtimeEventPayload[] = [];
    const realtime: IRealtimeService = {
      publish: vi.fn(async (event: RealtimeEventPayload) => { published.push(event); }),
      subscribe: vi.fn(async () => 'sub-1'),
      unsubscribe: vi.fn(async () => undefined),
    };
    const engine = new ObjectQL();
    engine.registerDriver(makeDriver(), true);
    await engine.init();
    engine.registry.registerObject(tableOf('sys_metadata'));
    engine.registry.registerObject(activityTable);
    engine.setRealtimeService(realtime);
    vi.spyOn((engine as any).logger, 'debug').mockImplementation(() => undefined);

    const system = { context: { isSystem: true } };
    await engine.insert('sys_metadata', { id: 'e_hook', type: 'hook', name: 'guard_total', metadata: JSON.stringify(HOOK) }, system);
    // An update's patch names no type: the event reads it from the written row.
    await engine.update('sys_metadata', { id: 'e_hook', metadata: JSON.stringify({ ...HOOK, body: scriptBody(DRAFT_SOURCE) }) }, system);
    await engine.insert('sys_metadata', { id: 'e_object', type: 'object', name: 'invoice', metadata: JSON.stringify(OBJECT) }, system);
    await engine.insert('sys_activity', { ...ACTIVITY_ROWS[0] }, system);
    await engine.insert('sys_activity', { ...ACTIVITY_ROWS[1] }, system);
    await engine.insert('sys_metadata', { id: 'e_view', type: 'view', name: 'v_pin', metadata: viewBody }, system);
    await engine.insert('sys_activity', { ...ACTIVITY_ROWS[3] }, system);

    expect(published).toHaveLength(7);
    for (const event of published.slice(0, 5)) {
      const text = JSON.stringify(event.payload);
      for (const source of SOURCES) {
        expect(text).not.toContain(source);
        expect(text).not.toContain(JSON.stringify(source).slice(1, -1));
      }
    }
    const payloads = published.map((event) => event.payload as Record<string, any>);
    // Served, not dropped: the rest of each document is in the event.
    expect(JSON.parse(payloads[0].after.metadata)).toEqual(SERVED_BODIES.r_hook);
    expect(JSON.parse(payloads[1].after.metadata)).toEqual({ ...HOOK, body: withoutText(DRAFT_SOURCE) });
    expect(JSON.parse(payloads[2].after.metadata)).toEqual(SERVED_BODIES.r_object);
    expect(JSON.parse(JSON.parse(payloads[3].after.metadata).new.metadata)).toEqual(SERVED_BODIES.r_hook);
    expect(payloads[5].after.metadata).toBe(viewBody);
    expect(payloads[6].after.metadata).toBe(TASK_COPY);
    // The store keeps the whole row.
    const stored = await engine.findOne('sys_metadata', { where: { id: 'e_hook' }, context: { isSystem: true } });
    expect(JSON.parse(stored!.metadata).body.source).toBe(DRAFT_SOURCE);
  });
});

describe('handler source is served to authors: the handler runs for everyone', () => {
  it('a hook whose row a caller is served without its source still runs on that caller\'s write, with its whole body', async () => {
    const engine = new ObjectQL();
    engine.registerDriver(makeDriver(), true);
    await engine.init();
    engine.registry.registerObject(tableOf('sys_metadata'));
    engine.registry.registerObject({
      name: 'invoice',
      label: 'Invoice',
      fields: { id: { name: 'id', type: 'text' as const, primaryKey: true }, total: { name: 'total', type: 'number' as const } },
    });
    vi.spyOn((engine as any).logger, 'debug').mockImplementation(() => undefined);
    await engine.insert('sys_metadata', { id: 'r_hook', type: 'hook', name: 'guard_total', metadata: JSON.stringify({ ...HOOK, events: ['beforeInsert'] }) }, { context: { isSystem: true } });

    // The platform binds the hook from the stored row, by its own read.
    const stored = await engine.findOne('sys_metadata', { where: { id: 'r_hook' }, context: { isSystem: true } });
    const ran: string[] = [];
    const bound = bindHooksToEngine(engine, [JSON.parse(stored!.metadata)], {
      packageId: 'app:test',
      bodyRunner: (hook) => async () => { ran.push(String((hook.body as { source?: unknown }).source)); },
    });
    expect(bound.errors).toEqual([]);
    expect(bound.registered).toBe(1);

    // The caller is served the row without the source...
    const served = await engine.findOne('sys_metadata', { where: { id: 'r_hook' }, context: READER as any });
    expect(JSON.parse(served!.metadata).body).toEqual(withoutText(GUARD_SOURCE));

    // ...and the handler runs on that caller's write, from the body the platform holds.
    await engine.insert('invoice', { id: 'inv_1', total: 5 }, { context: READER as any });
    expect(ran).toEqual([GUARD_SOURCE]);
  });
});
