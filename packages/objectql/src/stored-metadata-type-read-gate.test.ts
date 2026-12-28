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
import { PLATFORM_CAPABILITIES } from '@objectstack/spec/security';
import type { OperationContext } from './engine.js';
import {
  isStoredMetadataCopyObject,
  STORED_METADATA_LEDGER_CAPABILITY,
  STORED_METADATA_LEDGER_OBJECT,
  STORED_METADATA_TYPE_READ_GATE_OBJECTS,
  storedBodyWithoutHandlerSources,
  storedMetadataCopyRowWithoutBody,
  storedMetadataRowWithoutHandlerSources,
  storedMetadataTypeReadFilter,
  storedMetadataTypeReadGate,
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
// ── The activity stream's rows, in the shape its writer stores them ────────────
// (`@objectstack/plugin-audit` reads rows its writer made by the same rule, in
// its own integration test; this fixture is that shape, built by hand because
// this package cannot load the plugin.)

/** A stored row as the writer snapshots it. */
const snapshotOf = (id: string, type: string, name: string, document: unknown, state = 'active') => ({
  id, name, type, namespace: 'default', scope: 'platform', state, version: 1, metadata: JSON.stringify(document),
});
const PROVENANCE = { summary: ['name'], record_label: ['name'] };
/** A row written for an insert: the whole row on the new side, and the message of a creation. */
const createdCopy = (row: { name: string }, object = 'sys_metadata') =>
  JSON.stringify({ old: null, new: row, text_sources: PROVENANCE, summary_message: { key: 'activityCreated', object, label: row.name } });
/** How the writer bounds one value of a change, and the sentence it composes from the changes. */
const valueOf = (value: string) => ({ text: value.length > 120 ? `${value.slice(0, 120)}…` : value });
const LABELS: Record<string, string> = { metadata: 'Metadata', state: 'State' };
const sentenceOf = (changes: Record<string, [string, string]>) =>
  Object.entries(changes).map(([field, [from, to]]) => `${LABELS[field]}: ${from} → ${to}`).join('; ').slice(0, 500);
/** A row written for an update: the changed keys on each side, and the message of the changes. */
const updatedCopy = (changes: Record<string, [string, string]>, object = 'sys_metadata') =>
  JSON.stringify({
    old: Object.fromEntries(Object.entries(changes).map(([field, [from]]) => [field, from])),
    new: Object.fromEntries(Object.entries(changes).map(([field, [, to]]) => [field, to])),
    text_sources: { summary: Object.keys(changes), record_label: ['name'] },
    summary_message: { key: 'fieldChanges', object, changes: Object.entries(changes).map(([field, [from, to]]) => ({ field, from: valueOf(from), to: valueOf(to) })) },
  });
const activityRow = (id: string, type: string, record: string, summary: string, metadata: unknown, object = 'sys_metadata') =>
  ({ id, type, object_name: object, record_id: record, summary, metadata });

const HOOK_ROW = snapshotOf('r_hook', 'hook', 'guard_total', HOOK);
const VIEW_ROW = snapshotOf('r_view', 'view', 'v_pin', JSON.parse(viewBody));
const VIEW_CHANGE: Record<string, [string, string]> = { metadata: [viewBody, JSON.stringify({ ...JSON.parse(viewBody), label: 'Pinned' })] };
const BODY_CHANGE: Record<string, [string, string]> = { metadata: [JSON.stringify(ACTION), JSON.stringify(ACTION_DRAFT)] };
const TWO_CHANGES: Record<string, [string, string]> = { state: ['draft', 'active'], ...BODY_CHANGE };
const STATE_CHANGE: Record<string, [string, string]> = { state: ['draft', 'active'] };
const TASK_CHANGE: Record<string, [string, string]> = { metadata: ['{"body":{"source":"a task field of that name"}}', '{"body":{"source":"and its next value"}}'] };
const TASK_COPY = updatedCopy(TASK_CHANGE, 'task');
const TASK_SENTENCE = sentenceOf(TASK_CHANGE);
const STATE_COPY = updatedCopy(STATE_CHANGE);

const ACTIVITY_ROWS = [
  // Created: the whole row, its type beside its body.
  activityRow('a_created', 'created', 'r_hook', 'Created System Metadata "guard_total"', createdCopy(HOOK_ROW)),
  // Updated: only the keys that changed, so no type on either side; the change is told twice more.
  activityRow('a_updated', 'updated', 'r_action', sentenceOf(BODY_CHANGE), updatedCopy(BODY_CHANGE)),
  // A history row's copy, its body kept as a document and not as text.
  activityRow('a_history', 'created', 'h_1', 'Created System Metadata History "nightly_sweep"', JSON.stringify({ old: null, new: { type: 'job', name: 'nightly_sweep', metadata: JOB }, summary_message: { key: 'activityCreated', object: 'sys_metadata_history', label: 'nightly_sweep' } }), 'sys_metadata_history'),
  // Written for another object: not this rule's row, whatever its keys are called.
  activityRow('a_task', 'updated', 't_1', TASK_SENTENCE, TASK_COPY, 'task'),
  // The body changed with another field.
  activityRow('a_two', 'updated', 'r_action', sentenceOf(TWO_CHANGES), updatedCopy(TWO_CHANGES)),
  // The body did not change; a diff names no type, so the row does not say what its document can carry.
  activityRow('a_state', 'updated', 'r_action', sentenceOf(STATE_CHANGE), STATE_COPY),
  // A type that carries no handler, said by the copy: created whole, then changed (a diff, which says no type).
  activityRow('a_view', 'created', 'r_view', 'Created System Metadata "v_pin"', createdCopy(VIEW_ROW)),
  activityRow('a_view_diff', 'updated', 'r_view', sentenceOf(VIEW_CHANGE), updatedCopy(VIEW_CHANGE)),
  // The body under keys no writer uses today, and the type on one side alone.
  activityRow('a_elsewhere', 'updated', 'r_hook', 'Updated System Metadata "guard_total"', JSON.stringify({
    old: { ...HOOK_ROW, type: 'view' },
    new: HOOK_ROW,
    kept: { deep: [{ metadata: JSON.stringify(HOOK) }, { field: 'metadata', was: GUARD_SOURCE }, { field: 'state', was: 'draft' }], text: JSON.stringify({ metadata: HOOK, name: 'guard_total' }) },
    last: { field: 'metadata', now: GUARD_SOURCE },
  })),
  // Written before the row carried a message: the sentence alone says what changed.
  activityRow('a_no_message', 'updated', 'r_action', sentenceOf(BODY_CHANGE), JSON.stringify({ old: { metadata: BODY_CHANGE.metadata[0] }, new: { metadata: BODY_CHANGE.metadata[1] } })),
  // Deleted: the whole row on the old side.
  activityRow('a_deleted', 'deleted', 'r_hook', 'Deleted System Metadata "guard_total"', JSON.stringify({ old: HOOK_ROW, new: null, summary_message: { key: 'activityDeleted', object: 'sys_metadata', label: 'guard_total' } })),
  // A copy that cannot be read.
  activityRow('a_torn', 'created', 'r_torn', 'Created System Metadata "torn"', '{"new":{"metadata":"{\\"body\\":{\\"source\\":\\"xxxxxxxx'),
  // A side whose body cannot be judged: that body is withheld, the rest of the copy kept.
  activityRow('a_torn_side', 'created', 'r_torn', 'Created System Metadata "torn"', JSON.stringify({ old: null, new: { type: 'hook', name: 'torn', metadata: '{"body":{"source":"xxxxxxxx' } })),
  // Not in the stored shape, each one a way to hold a body where a record is expected:
  // the copy as a text inside the text,
  activityRow('a_text_copy', 'created', 'r_hook', 'Created System Metadata "guard_total"', JSON.stringify(createdCopy(HOOK_ROW))),
  // a side as a text,
  activityRow('a_text_side', 'created', 'r_hook', 'Created System Metadata "guard_total"', JSON.stringify({ old: null, new: JSON.stringify(HOOK_ROW) })),
  // a body as a text inside the text, and as a list,
  activityRow('a_text_body', 'created', 'r_hook', 'Created System Metadata "guard_total"', JSON.stringify({ old: null, new: { ...HOOK_ROW, metadata: JSON.stringify(JSON.stringify(HOOK)) } })),
  activityRow('a_list_body', 'created', 'r_hook', 'Created System Metadata "guard_total"', JSON.stringify({ old: null, new: { ...HOOK_ROW, metadata: [HOOK] } })),
  // and a message that is no record.
  activityRow('a_text_message', 'updated', 'r_action', sentenceOf(BODY_CHANGE), JSON.stringify({ ...JSON.parse(updatedCopy(BODY_CHANGE)), summary_message: JSON.stringify(JSON.parse(updatedCopy(BODY_CHANGE)).summary_message) })),
] as const;
/** The rows of the fixture this rule narrows nothing of: served as stored, to everyone. */
// (another object's row, and a row whose copy names a type that carries no handler)
const UNTOUCHED_ACTIVITY = ['a_task', 'a_view'];

/**
 * Where a value holds the text of a script, whatever key it sits in: every
 * text at every depth is looked at as it is and, when it holds a JSON value,
 * read and walked in turn; a text cut off inside one is looked at in its
 * escaped spellings. The paths found, none when the value holds no script text.
 */
function scriptTextIn(value: unknown, path = '$'): string[] {
  if (typeof value === 'string') {
    const spellings = SOURCES.flatMap((source) => {
      const once = JSON.stringify(source).slice(1, -1);
      return [source, once, JSON.stringify(once).slice(1, -1)];
    });
    if (spellings.some((spelling) => value.includes(spelling))) return [path];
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
  const expectNoSource = (value: unknown) => expect(scriptTextIn(value)).toEqual([]);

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
    const listed = await engine.find('sys_metadata', { fields: ['id', 'metadata'], context: ORG_ADMIN as any });
    expectNoSource(listed);
    const rows = byId(listed);
    expect(JSON.parse(rows.r_hook.metadata)).toEqual(SERVED_BODIES.r_hook);
    for (const row of listed) expect(row).not.toHaveProperty('type');
    // An author's projection is not touched.
    const author = byId(await engine.find('sys_metadata', { fields: ['id', 'metadata'], context: ADMIN as any }));
    expect(author.r_hook.metadata).toBe(STORED_ROWS[0].metadata);
  });

  it('count and aggregate serve no body and are answered as before', async () => {
    expect(await engine.count('sys_metadata', { context: ORG_ADMIN as any })).toBe(STORED_ROWS.length);
    const agg: any = await engine.aggregate('sys_metadata', { groupBy: ['type'], aggregations: [{ function: 'count', alias: 'n' }], context: ORG_ADMIN as any });
    expect(JSON.stringify(agg)).toContain(`"n":${STORED_ROWS.length}`);
  });

  describe('the activity stream\'s copies of those rows', () => {
    for (const [label, caller] of NON_AUTHORS) {
      it(`${label} is served a row about a stored item that can carry a handler without any entry of its body, and without its sentence`, async () => {
        const listed = await engine.find('sys_activity', { context: caller as any });
        expect(listed).toHaveLength(ACTIVITY_ROWS.length);
        const rows = byId(listed);
        const whole = await storedById('sys_activity');
        const copyOf = (id: string) => JSON.parse(rows[id].metadata);
        const { metadata: _body, ...hookRow } = HOOK_ROW;

        // Created and deleted: the copy says the type. The row keeps which item and which action.
        expect(copyOf('a_created')).toEqual({ old: null, new: hookRow, text_sources: PROVENANCE, summary_message: { key: 'activityCreated', object: 'sys_metadata', label: 'guard_total' } });
        expect(copyOf('a_deleted')).toEqual({ old: hookRow, new: null, summary_message: { key: 'activityDeleted', object: 'sys_metadata', label: 'guard_total' } });
        expect(copyOf('a_history').new).toEqual({ type: 'job', name: 'nightly_sweep' });
        // A diff names no type: its body entries are left out on both sides, and the message of
        // a change that was the body's alone is left out with them.
        expect(copyOf('a_updated')).toEqual({ old: {}, new: {}, text_sources: { summary: ['metadata'], record_label: ['name'] } });
        expect(copyOf('a_no_message')).toEqual({ old: {}, new: {} });
        expect(copyOf('a_view_diff')).toEqual({ old: {}, new: {}, text_sources: { summary: ['metadata'], record_label: ['name'] } });
        // With another field: that field's change stays, on each side and in the message.
        expect(copyOf('a_two')).toEqual({
          old: { state: 'draft' },
          new: { state: 'active' },
          text_sources: { summary: ['state', 'metadata'], record_label: ['name'] },
          summary_message: { key: 'fieldChanges', object: 'sys_metadata', changes: [{ field: 'state', from: { text: 'draft' }, to: { text: 'active' } }] },
        });
        // A change that was not the body's keeps its copy as stored.
        expect(rows.a_state.metadata).toBe(STATE_COPY);
        // No sentence on any of them.
        for (const row of ACTIVITY_ROWS) {
          if (!UNTOUCHED_ACTIVITY.includes(row.id)) expect(rows[row.id], row.id).not.toHaveProperty('summary');
        }
        // Every other column is as stored.
        for (const row of ACTIVITY_ROWS) {
          const { summary: _sentence, metadata: _copy, ...rest } = whole[row.id];
          expect(rows[row.id], row.id).toMatchObject(rest);
        }

        // Another object's row, and a row whose copy names a type that carries no handler, are
        // served as stored, byte for byte, sentence included.
        for (const id of UNTOUCHED_ACTIVITY) expect(rows[id], id).toEqual(whole[id]);
        expect(rows.a_task.metadata).toBe(TASK_COPY);
        expect(rows.a_task.summary).toBe(TASK_SENTENCE);
        expect(rows.a_view.summary).toBe('Created System Metadata "v_pin"');

        // A copy that cannot be read is withheld whole.
        for (const id of ['a_torn', 'a_text_copy']) expect(rows[id], id).not.toHaveProperty('metadata');
        // The body at any depth, in a side kept as a text, as a text inside the text, as a list, in a
        // message kept as a text, and under keys no writer uses today.
        expect(copyOf('a_torn_side')).toEqual({ old: null, new: { type: 'hook', name: 'torn' } });
        expect(JSON.parse(copyOf('a_text_side').new)).toEqual(hookRow);
        for (const id of ['a_text_body', 'a_list_body']) expect(copyOf(id).new, id).toEqual(hookRow);
        expect(JSON.parse(copyOf('a_text_message').summary_message)).toEqual({ key: 'fieldChanges', object: 'sys_metadata', changes: [] });
        expect(copyOf('a_elsewhere')).toEqual({
          old: { ...hookRow, type: 'view' },
          new: hookRow,
          kept: { deep: [{}, { field: 'state', was: 'draft' }], text: JSON.stringify({ name: 'guard_total' }) },
        });

        // The walk: no script text in any served row, whatever key it sat in.
        for (const row of ACTIVITY_ROWS) {
          if (UNTOUCHED_ACTIVITY.includes(row.id)) continue;
          expect(scriptTextIn(rows[row.id]), row.id).toEqual([]);
          expect(scriptTextIn(await engine.findOne('sys_activity', { where: { id: row.id }, context: caller as any })), row.id).toEqual([]);
        }
        // (The walk finds it where it is: every one of those rows holds some as stored, but the
        // change of another field and the diff of a view.)
        const clean = ['a_state', 'a_view_diff', 'a_torn', 'a_torn_side'];
        for (const row of ACTIVITY_ROWS) {
          if (!UNTOUCHED_ACTIVITY.includes(row.id) && !clean.includes(row.id)) expect(scriptTextIn(whole[row.id]), row.id).not.toEqual([]);
        }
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

    it('a reference field into the activity stream, expanded by a caller who is no author, serves each row the same way', async () => {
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
        expect(JSON.parse(entry.metadata).new).toMatchObject({ id: 'r_hook', type: 'hook', name: 'guard_total' });
        expect(JSON.parse(entry.metadata).new).not.toHaveProperty('metadata');
        const entries = byId(rows[0].entries as any[]);
        expect(JSON.parse(entries.a_updated.metadata)).toMatchObject({ old: {}, new: {} });
        expect(entries.a_updated).not.toHaveProperty('summary');
        expect(entries.a_task.metadata).toBe(TASK_COPY);
        expect(entries.a_task.summary).toBe(TASK_SENTENCE);
        // A projection of the expansion that names the copy alone is judged the same.
        const one = await engine.findOne('review_note', { where: { id: 'n_1' }, expand: { entry: { fields: ['id', 'metadata'] } } as any, context: caller as any });
        expectNoSource(one);
        // And one that names the sentence alone.
        const sentences = await engine.findOne('review_note', { where: { id: 'n_1' }, expand: { entries: { fields: ['id', 'summary'] } } as any, context: caller as any });
        expectNoSource(sentences);
        const told = byId(sentences!.entries as any[]);
        // (This file's driver serves every column of a row, so the added ones are what is looked for.)
        for (const column of ['summary', 'metadata', 'object_name']) expect(told.a_updated).not.toHaveProperty(column);
        expect(told.a_task.summary).toBe(TASK_SENTENCE);
        expect(told.a_task).not.toHaveProperty('metadata');
        expect(JSON.parse((one!.entry as any).metadata).new.name).toBe('guard_total');
      }

      // An author's expansion carries the copy whole.
      const author = await engine.find('review_note', { expand: { entry: {} } as any, context: ADMIN as any });
      expect((author[0].entry as any).metadata).toBe(ACTIVITY_ROWS[0].metadata);
    });

    it('a read that selects the copy without the object it was written for is judged by it all the same', async () => {
      const listed = await engine.find('sys_activity', { fields: ['id', 'metadata'], context: ORG_ADMIN as any });
      const rows = byId(listed);
      expectNoSource(rows.a_created);
      expect(rows.a_task.metadata).toBe(TASK_COPY);
      for (const row of listed) expect(row).not.toHaveProperty('object_name');
    });

    it('a read that selects the sentence alone is judged by the object and the copy, and is served the columns it asked for', async () => {
      const listed = await engine.find('sys_activity', { fields: ['id', 'summary'], context: ORG_ADMIN as any });
      expect(listed).toHaveLength(ACTIVITY_ROWS.length);
      const rows = byId(listed);
      // The columns the gate added to judge the rows by are not served.
      for (const row of listed) for (const column of ['metadata', 'object_name']) expect(row).not.toHaveProperty(column);
      for (const row of ACTIVITY_ROWS) if (!UNTOUCHED_ACTIVITY.includes(row.id)) expect(rows[row.id], row.id).not.toHaveProperty('summary');
      expect(rows.a_task.summary).toBe(TASK_SENTENCE);
      expect(rows.a_view.summary).toBe('Created System Metadata "v_pin"');
      for (const row of ACTIVITY_ROWS) if (!UNTOUCHED_ACTIVITY.includes(row.id)) expectNoSource(rows[row.id]);
      // An author's projection is served as asked.
      const author = byId(await engine.find('sys_activity', { fields: ['id', 'summary'], context: ADMIN as any }));
      for (const row of ACTIVITY_ROWS) expect(author[row.id].summary, row.id).toBe(row.summary);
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
    // A text that parses to anything but a record, a list and a number are no document either.
    for (const odd of [JSON.stringify(text), JSON.stringify([HOOK]), '7', 'null', [HOOK], 7, true]) {
      expect(storedBodyWithoutHandlerSources('hook', odd), JSON.stringify(odd)).toEqual({ ok: false });
      expect(storedBodyWithoutHandlerSources(undefined, odd), JSON.stringify(odd)).toEqual({ ok: false });
    }
    for (const empty of [null, undefined]) expect(storedBodyWithoutHandlerSources('hook', empty)).toEqual({ ok: true, body: empty });
    // Nothing to withhold: the same value, not a copy.
    const named = JSON.stringify({ name: 'named', handler: 'registered' });
    expect(storedBodyWithoutHandlerSources('hook', named).ok && (storedBodyWithoutHandlerSources('hook', named) as any).body).toBe(named);
  });

  it('a type stored under its plural name is judged as its singular is, in a row and in a copy', () => {
    const body = JSON.stringify(HOOK);
    for (const [plural, singular] of [['hooks', 'hook'], ['actions', 'action'], ['jobs', 'job'], ['objects', 'object']]) {
      const document = JSON.stringify(singular === 'hook' ? HOOK : singular === 'action' ? ACTION : singular === 'job' ? JOB : OBJECT);
      expect(storedBodyWithoutHandlerSources(plural, document), plural).toEqual(storedBodyWithoutHandlerSources(singular, document));
      expect(scriptTextIn(storedBodyWithoutHandlerSources(plural, document)), plural).toEqual([]);
    }
    const row = { id: 'p', type: 'hooks', name: 'guard_total', metadata: body };
    expect(storedMetadataRowWithoutHandlerSources(row).metadata).toBe(storedMetadataRowWithoutHandlerSources({ ...row, type: 'hook' }).metadata);
    // A copy that names the plural of a type with a handler does not say "no handler".
    const copy = { object_name: 'sys_metadata', summary: 'told', metadata: JSON.stringify({ old: null, new: { type: 'hooks', name: 'n', metadata: body } }) };
    const served = storedMetadataCopyRowWithoutBody(copy);
    expect(served).not.toHaveProperty('summary');
    expect(scriptTextIn(served)).toEqual([]);
    const ledger = { object_name: 'sys_metadata', old_value: null, new_value: JSON.stringify({ type: 'hooks', name: 'n', metadata: body }) };
    expect(scriptTextIn(storedMetadataCopyRowWithoutBody(ledger, ledger, STORED_METADATA_LEDGER_OBJECT))).toEqual([]);
    // The plural of a type without a handler is still such a type.
    const views = { object_name: 'sys_metadata', summary: 'told', metadata: JSON.stringify({ old: null, new: { type: 'views', name: 'v', metadata: viewBody } }) };
    expect(storedMetadataCopyRowWithoutBody(views)).toBe(views);
    expect(storedBodyWithoutHandlerSources('views', viewBody)).toEqual({ ok: true, body: viewBody });
  });

  it('a body whose type is not known is judged at every place of every type', () => {
    for (const type of [undefined, null, '', 7]) {
      expect(storedBodyWithoutHandlerSources(type, JSON.stringify(OBJECT))).toEqual({ ok: true, body: JSON.stringify(SERVED_BODIES.r_object) });
      expect(storedBodyWithoutHandlerSources(type, JSON.stringify(JOB))).toEqual({ ok: true, body: JSON.stringify(SERVED_BODIES.r_job) });
      expect(storedBodyWithoutHandlerSources(type, '{torn')).toEqual({ ok: false });
    }
  });

  it('a handler body that is no script body is withheld whole, in a document of every type that carries one', () => {
    for (const body of [GUARD_SOURCE, [GUARD_SOURCE], 7]) {
      for (const [type, document] of [['hook', HOOK], ['action', ACTION], ['job', JOB]] as const) {
        const { body: _body, ...rest } = document;
        expect(storedBodyWithoutHandlerSources(type, JSON.stringify({ ...document, body })), type).toEqual({ ok: true, body: JSON.stringify(rest) });
        expect(storedBodyWithoutHandlerSources(undefined, { ...document, body }), type).toEqual({ ok: true, body: rest });
      }
      const { body: _body, ...action } = ACTION;
      expect(storedBodyWithoutHandlerSources('object', { ...OBJECT, actions: [{ ...ACTION, body }, OBJECT.actions[1]] })).toEqual({ ok: true, body: { ...OBJECT, actions: [action, OBJECT.actions[1]] } });
    }
  });

  it('a part of a copy row is judged by the whole row', () => {
    const whole = { ...ACTIVITY_ROWS[1] };
    // The sentence alone, and the copy alone, of a row about a stored item.
    expect(storedMetadataCopyRowWithoutBody({ summary: whole.summary }, whole)).toEqual({});
    expect(storedMetadataCopyRowWithoutBody({ metadata: whole.metadata }, whole)).toEqual({ metadata: JSON.stringify({ old: {}, new: {}, text_sources: { summary: ['metadata'], record_label: ['name'] } }) });
    // With nothing to judge it by, the sentence is not served.
    expect(storedMetadataCopyRowWithoutBody({ summary: whole.summary })).toEqual({});
    expect(storedMetadataCopyRowWithoutBody({ summary: whole.summary }, { id: 'a_updated' })).toEqual({});
    // A part of another object's row, and of a row whose copy names a type that carries no handler, is returned as it came.
    const task = ACTIVITY_ROWS.find((row) => row.id === 'a_task')!;
    const view = ACTIVITY_ROWS.find((row) => row.id === 'a_view')!;
    for (const [part, row] of [[{ summary: TASK_SENTENCE }, task], [{ summary: view.summary }, view]] as const) {
      expect(storedMetadataCopyRowWithoutBody(part, { ...row })).toBe(part);
    }
    // A part that carries neither column is returned as it came.
    const other = { record_id: 'r_action' };
    expect(storedMetadataCopyRowWithoutBody(other, whole)).toBe(other);
  });

  it('a copy says its type for certain only when every side that holds a row names one that carries no handler', () => {
    const row = (copy: unknown) => ({ object_name: 'sys_metadata', summary: 'told', metadata: JSON.stringify(copy) });
    const served = (copy: unknown) => 'summary' in (storedMetadataCopyRowWithoutBody(row(copy)) as object);
    const view = { type: 'view', name: 'v' };
    expect(served({ old: null, new: view })).toBe(true);
    expect(served({ old: view, new: view })).toBe(true);
    expect(served({ old: view, new: JSON.stringify(view) })).toBe(true);
    for (const type of ['hook', 'action', 'job', 'object']) {
      expect(served({ old: null, new: { type, name: 'n' } }), type).toBe(false);
      expect(served({ old: view, new: { type, name: 'n' } }), type).toBe(false);
    }
    // No side, a side that names no type, a type that is no text, a copy that is no record.
    for (const copy of [{}, { old: null, new: null }, { old: view, new: { name: 'v' } }, { old: null, new: { type: 7 } }, { old: null, new: { type: '' } }, [view], 'view']) {
      expect(served(copy), JSON.stringify(copy)).toBe(false);
    }
    // A row that does not say which object it was written for is judged as one about a stored row.
    expect(storedMetadataCopyRowWithoutBody({ summary: 'told', metadata: JSON.stringify({ old: null, new: { type: 'hook' } }) })).not.toHaveProperty('summary');
  });

  it('a row and a copy with nothing to withhold are the same object', () => {
    const view = { id: 'v', type: 'view', metadata: viewBody };
    expect(storedMetadataRowWithoutHandlerSources(view)).toBe(view);
    const typed = { id: 'b', type: 'hook' };
    expect(storedMetadataRowWithoutHandlerSources(typed)).toBe(typed);
    const copy = { id: 'c', object_name: 'sys_metadata', summary: 'Created System Metadata "v_pin"', metadata: JSON.stringify({ old: null, new: { type: 'view', metadata: viewBody } }) };
    expect(storedMetadataCopyRowWithoutBody(copy)).toBe(copy);
    // Nothing to leave out of the copy and no sentence: the same object, for a row about a hook too.
    const bare = { id: 'h', object_name: 'sys_metadata', metadata: STATE_COPY };
    expect(storedMetadataCopyRowWithoutBody(bare)).toBe(bare);
    const other = { id: 'o', object_name: 'task', metadata: '{torn' };
    expect(storedMetadataCopyRowWithoutBody(other)).toBe(other);
    for (const value of [null, undefined, 'row', 3]) {
      expect(storedMetadataRowWithoutHandlerSources(value)).toBe(value);
      expect(storedMetadataCopyRowWithoutBody(value)).toBe(value);
    }
  });
});

describe('handler source is served to authors: the compliance ledger\'s copies of those rows', () => {
  const LEDGER = STORED_METADATA_LEDGER_OBJECT;
  const ledgerRow = (id: string, action: string, before: unknown, after: unknown, extra: Record<string, unknown> = {}) => ({
    id,
    action,
    user_id: 'u_admin',
    object_name: 'sys_metadata',
    record_id: 'r_hook',
    tenant_id: 'org_1',
    old_value: before === null ? null : JSON.stringify(before),
    new_value: after === null ? null : JSON.stringify(after),
    metadata: null,
    ...extra,
  });
  const diff = (key: string, value: unknown) => ({ [key]: value });
  const L = {
    created: ledgerRow('l_created', 'create', null, HOOK_ROW),
    changed: ledgerRow('l_changed', 'update', diff('metadata', JSON.stringify(ACTION)), diff('metadata', JSON.stringify(ACTION_DRAFT))),
    removed: ledgerRow('l_removed', 'delete', HOOK_ROW, null),
    state: ledgerRow('l_state', 'update', diff('state', 'draft'), diff('state', 'active')),
    view: ledgerRow('l_view', 'create', null, VIEW_ROW, { record_id: 'r_view' }),
    viewChanged: ledgerRow('l_view_changed', 'update', diff('metadata', viewBody), diff('metadata', viewBody), { record_id: 'r_view' }),
    task: ledgerRow('l_task', 'update', diff('metadata', JSON.stringify(HOOK)), diff('metadata', JSON.stringify(HOOK)), { object_name: 'task' }),
    noRecord: ledgerRow('l_export', 'export', null, null, { object_name: null, record_id: null, metadata: JSON.stringify({ event: 'export', metadata: { source: GUARD_SOURCE } }) }),
    // What no writer makes today: the document under the ledger's own notes column, and a side that cannot be read.
    noted: ledgerRow('l_noted', 'update', diff('state', 'draft'), diff('state', 'active'), { metadata: JSON.stringify({ event: 'e', changes: [{ field: 'metadata', to: JSON.stringify(HOOK) }], row: HOOK_ROW }) }),
    // An item whose type changed: one side names a type that carries a handler.
    retyped: ledgerRow('l_retyped', 'update', { type: 'hook' }, { type: 'view', metadata: JSON.stringify(HOOK) }),
    torn: ledgerRow('l_torn', 'update', null, null, { old_value: `{"metadata":"${GUARD_SOURCE.slice(0, 20)}`, new_value: JSON.stringify([HOOK_ROW]) }),
  };
  const served = <T>(row: T, whole: unknown = row) => storedMetadataCopyRowWithoutBody(row, whole, LEDGER);
  const side = (value: unknown) => JSON.parse(String(value));

  it('the ledger is a table that keeps copies, the gate is registered on it, and its capability is one the platform declares', () => {
    expect(isStoredMetadataCopyObject(LEDGER)).toBe(true);
    expect(isStoredMetadataCopyObject('sys_activity')).toBe(true);
    expect(isStoredMetadataCopyObject('sys_metadata')).toBe(false);
    expect(STORED_METADATA_TYPE_READ_GATE_OBJECTS).toEqual(['sys_metadata', 'sys_metadata_history', 'sys_activity', LEDGER]);
    expect(PLATFORM_CAPABILITIES.map((capability) => capability.name)).toContain(STORED_METADATA_LEDGER_CAPABILITY);
  });

  it('a row about a stored item keeps who, when, which item and which action, and holds no entry of the body on either side', () => {
    for (const row of [L.created, L.changed, L.removed, L.viewChanged, L.noted, L.retyped, L.torn]) {
      const out = served(row);
      expect(scriptTextIn(out), row.id).toEqual([]);
      const { old_value: _old, new_value: _new, metadata: _notes, ...rest } = row;
      expect(out, row.id).toMatchObject(rest);
    }
    // The snapshot keeps every other column of the row.
    const { metadata: _body, ...hookWithoutBody } = HOOK_ROW;
    expect(side(served(L.created).new_value)).toEqual(hookWithoutBody);
    expect(side(served(L.removed).old_value)).toEqual(hookWithoutBody);
    // A change of the body alone is left with no entry; it names no type, whatever the item is.
    expect([served(L.changed).old_value, served(L.changed).new_value].map(side)).toEqual([{}, {}]);
    expect([served(L.viewChanged).old_value, served(L.viewChanged).new_value].map(side)).toEqual([{}, {}]);
    // The ledger's own notes are walked too, and a side that cannot be read is withheld whole.
    expect(side(served(L.noted).metadata)).toEqual({ event: 'e', changes: [], row: hookWithoutBody });
    expect(served(L.torn)).not.toHaveProperty('old_value');
    expect(served(L.torn)).not.toHaveProperty('new_value');
  });

  it('a row with nothing of the body, a row that names a type without handler, another object\'s row and a row about no record are the same object', () => {
    for (const row of [L.state, L.view, L.task, L.noRecord]) expect(served(row), row.id).toBe(row);
    // On the activity stream a row that names no object is judged as one about a stored row; a ledger row about no record is not.
    expect(storedMetadataCopyRowWithoutBody(L.noRecord, L.noRecord, 'sys_activity')).not.toBe(L.noRecord);
    // A table that keeps no copies has no rule.
    expect(storedMetadataCopyRowWithoutBody(L.created, L.created, 'task')).toBe(L.created);
  });

  it('a part of a ledger row is judged by the whole row', () => {
    expect(side(served({ new_value: L.created.new_value }, L.created).new_value)).not.toHaveProperty('metadata');
    expect(side(served({ old_value: L.changed.old_value }, L.changed).old_value)).toEqual({});
    const part = { new_value: L.task.new_value };
    expect(served(part, L.task)).toBe(part);
    const viewPart = { new_value: L.view.new_value };
    expect(served(viewPart, L.view)).toBe(viewPart);
    // One side of a change of type: the other side names a type that carries a handler.
    expect(side(served({ new_value: L.retyped.new_value }, L.retyped).new_value)).toEqual({ type: 'view' });
  });

  const read = async (context: OperationContext['context'], fields?: string[], operation = 'find') => {
    const ctx = { object: LEDGER, operation, context, ast: { object: LEDGER, ...(fields ? { fields: [...fields] } : {}) } } as unknown as OperationContext;
    await storedMetadataTypeReadGate(ctx, async () => {
      const asked = (ctx.ast as { fields?: string[] }).fields;
      const rows = Object.values(L).map((row) => (asked ? Object.fromEntries(asked.map((column) => [column, (row as Record<string, unknown>)[column]])) : { ...row }));
      ctx.result = operation === 'findOne' ? rows[0] : rows;
    });
    return ctx.result as Array<Record<string, unknown>>;
  };
  const AUDITOR = { userId: 'u_auditor', systemPermissions: [STORED_METADATA_LEDGER_CAPABILITY] };

  it('a caller with neither an authoring capability nor the audit capability is served the rows that way, on find and findOne', async () => {
    for (const caller of [ORG_ADMIN, READER, { userId: 'u_setup', systemPermissions: ['setup.access'] }]) {
      const rows = await read(caller);
      expect(rows).toHaveLength(Object.keys(L).length);
      expect(scriptTextIn(rows.filter((row) => row.object_name === 'sys_metadata'))).toEqual([]);
      expect(rows.find((row) => row.id === 'l_task')).toEqual(L.task);
      expect(rows.find((row) => row.id === 'l_export')).toEqual(L.noRecord);
      expect(scriptTextIn(await read(caller, undefined, 'findOne'))).toEqual([]);
    }
  });

  it('a holder of the audit capability, an author and a system read are served the rows whole', async () => {
    for (const caller of [AUDITOR, ADMIN, STUDIO_AUTHOR, { userId: 'u_mm', systemPermissions: ['manage_metadata'] }, { isSystem: true }, undefined]) {
      expect(await read(caller)).toEqual(Object.values(L));
    }
    // The audit capability is the ledger's: on the activity stream its holder is no author.
    const stream = { object: 'sys_activity', operation: 'find', context: AUDITOR, ast: { object: 'sys_activity' } } as unknown as OperationContext;
    await storedMetadataTypeReadGate(stream, async () => { stream.result = [{ ...ACTIVITY_ROWS[1] }]; });
    expect(scriptTextIn(stream.result)).toEqual([]);
    expect((stream.result as unknown[])[0]).not.toHaveProperty('summary');
  });

  it('a record event of a ledger row is published as a caller who holds none of the three is served the row', async () => {
    const published: RealtimeEventPayload[] = [];
    const realtime: IRealtimeService = {
      publish: vi.fn(async (event: RealtimeEventPayload) => { published.push(event); }),
      subscribe: vi.fn(async () => 'sub-1'),
      unsubscribe: vi.fn(async () => undefined),
    };
    const engine = new ObjectQL();
    engine.registerDriver(makeDriver(), true);
    await engine.init();
    const text = (name: string) => ({ name, type: 'textarea' });
    const ledgerTable = {
      ...tableOf(LEDGER),
      fields: Object.fromEntries(['id', 'action', 'user_id', 'object_name', 'record_id', 'tenant_id', 'old_value', 'new_value', 'metadata'].map((name) => [name, text(name)])),
    };
    engine.registry.registerObject(ledgerTable as never);
    engine.setRealtimeService(realtime);
    vi.spyOn((engine as any).logger, 'debug').mockImplementation(() => undefined);

    const system = { context: { isSystem: true } };
    for (const row of [L.created, L.changed, L.task, L.noRecord]) await engine.insert(LEDGER, { ...row }, system);
    // A later write of one side alone: the event's changed keys are judged by the row.
    await engine.update(LEDGER, { id: 'l_changed', new_value: L.changed.new_value }, system);

    const payloads = published.filter((event) => event.object === LEDGER).map((event) => event.payload as Record<string, any>);
    const of = (id: string) => payloads.filter((payload) => payload.recordId === id);
    expect(of('l_created')).toHaveLength(1);
    expect(of('l_changed')).toHaveLength(2);
    expect(scriptTextIn([...of('l_created'), ...of('l_changed')])).toEqual([]);
    expect(of('l_created')[0].after).toMatchObject({ action: 'create', object_name: 'sys_metadata', record_id: 'r_hook', user_id: 'u_admin' });
    expect(JSON.parse(of('l_created')[0].after.new_value)).toMatchObject({ id: 'r_hook', type: 'hook', name: 'guard_total' });
    expect(JSON.parse(of('l_changed')[1].changes.new_value)).toEqual({});
    // Another object's row and a row about no record are published as stored.
    expect(of('l_task')[0].after.new_value).toBe(L.task.new_value);
    expect(of('l_export')[0].after.metadata).toBe(L.noRecord.metadata);
    // The store keeps the whole row.
    const stored = await engine.findOne(LEDGER, { where: { id: 'l_created' }, context: { isSystem: true } });
    expect(JSON.parse(stored!.new_value)).toHaveProperty('metadata');
  });

  it('a read that selects one side is judged by the object and both sides, and is served the columns it asked for', async () => {
    for (const fields of [['id', 'new_value'], ['id', 'old_value'], ['id', 'metadata']]) {
      const rows = await read(READER, fields);
      for (const row of rows) expect(Object.keys(row).filter((key) => !fields.includes(key)), `${row.id} ${fields.join()}`).toEqual([]);
      const about = (ids: string[]) => rows.filter((row) => ids.includes(String(row.id)));
      // (The retyped row's one side names a type without handler: it is judged by the other side too.)
      expect(scriptTextIn(about(['l_created', 'l_changed', 'l_removed', 'l_view_changed', 'l_noted', 'l_retyped', 'l_torn'])), fields.join()).toEqual([]);
      const column = fields[1];
      for (const row of [L.task, L.noRecord, L.view, L.state]) {
        expect(rows.find((served) => served.id === row.id)?.[column], `${row.id} ${column}`).toEqual((row as Record<string, unknown>)[column]);
      }
    }
    // A projection that names none of the columns is not widened.
    expect(Object.keys((await read(READER, ['id', 'action']))[0])).toEqual(['id', 'action']);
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
    // A later write of the sentence alone: the event's changed keys are judged by the row.
    await engine.update('sys_activity', { id: 'a_updated', summary: `${ACTIVITY_ROWS[1].summary} ` }, system);
    await engine.update('sys_activity', { id: 'a_task', summary: `${TASK_SENTENCE} ` }, system);

    expect(published).toHaveLength(9);
    // The walk: no script text in any of those events, whatever key it sat in.
    for (const event of [...published.slice(0, 5), published[7]]) expect(scriptTextIn(event.payload)).toEqual([]);
    const payloads = published.map((event) => event.payload as Record<string, any>);
    // Served, not dropped: the rest of each document is in the event.
    expect(JSON.parse(payloads[0].after.metadata)).toEqual(SERVED_BODIES.r_hook);
    expect(JSON.parse(payloads[1].after.metadata)).toEqual({ ...HOOK, body: withoutText(DRAFT_SOURCE) });
    expect(JSON.parse(payloads[2].after.metadata)).toEqual(SERVED_BODIES.r_object);
    // An activity row about a stored item: which item and which action, no body entry, no sentence.
    expect(JSON.parse(payloads[3].after.metadata).new).toMatchObject({ id: 'r_hook', type: 'hook', name: 'guard_total' });
    expect(JSON.parse(payloads[3].after.metadata).new).not.toHaveProperty('metadata');
    expect(JSON.parse(payloads[4].after.metadata)).toEqual({ old: {}, new: {}, text_sources: { summary: ['metadata'], record_label: ['name'] } });
    for (const part of [payloads[3].after, payloads[4].after, payloads[7].changes, payloads[7].after]) expect(part).not.toHaveProperty('summary');
    expect(payloads[6].after.summary).toBe(TASK_SENTENCE);
    expect(payloads[8].changes.summary).toBe(`${TASK_SENTENCE} `);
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
    const invoiceTable = {
      name: 'invoice',
      label: 'Invoice',
      fields: { id: { name: 'id', type: 'text' as const, primaryKey: true }, total: { name: 'total', type: 'number' as const } },
    };
    engine.registry.registerObject(invoiceTable);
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
