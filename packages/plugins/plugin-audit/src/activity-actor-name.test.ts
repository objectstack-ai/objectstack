// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#22510] `sys_activity.actor_name` is WRITTEN — the acting user's display
 * name, captured when the activity row is written.
 *
 * `sys_activity` declares the column (and lists it among its highlight
 * fields) because its entries are "denormalized snapshots" read
 * chronologically. No writer filled it: every row carried `actor_id` and a
 * null `actor_name`, and the record History tab — which reads `actor_name` —
 * showed "Unknown user" for every entry, for every user.
 *
 * Pinned through the REAL engine (`ObjectQL`), so the user travels the way it
 * does in production — `ExecutionContext.userId` → the hook session — rather
 * than as a hand-built hook context:
 *
 *  1. a user's write names that user, on create, update and delete alike;
 *  2. `actor_id` is unchanged, and is the id the name was read for (control);
 *  3. a user whose name cannot be read leaves `actor_name` empty — never the
 *     id, which would read as a plausible name;
 *  4. a write with no user leaves it empty too: ADR-0118 D1 keeps the system
 *     actor `null`, and its "System" label is a rendering rule, not data;
 *  5. the read is one per user, not one per row — `writeAudit` runs once per
 *     row of a predicate write, and this is its hot path.
 *
 * [#22527] `sys_activity.actor_avatar_url` rides the SAME read: the acting
 * user's `sys_user.image` (ADR-0092: "avatar URL"), copied as stored — the
 * value both objectui renderers of the column put in an image `src`.
 *
 *  6. a user with an image writes it, verbatim, on every row they make;
 *  7. a user with no image leaves the column empty (control);
 *  8. a write with no user leaves it empty (ADR-0118 D1, control);
 *  9. the name and the avatar come from ONE `sys_user` read — one row read,
 *     both columns projected — never a second read per row.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { assembleExecutionContext } from '@objectstack/core';
import { installAuditWriters } from './audit-writers.js';
import { singlePostureDefaultOrganization } from './__tests__/single-posture-tenancy.js';

const f = (name: string, type: string, extra: Record<string, unknown> = {}) =>
  ({ name, label: name, type, ...extra }) as any;

const sysAuditLog = {
  name: 'sys_audit_log', label: 'Audit Log',
  fields: {
    id: f('id', 'text', { primaryKey: true }), action: f('action', 'text'),
    user_id: f('user_id', 'text'), object_name: f('object_name', 'text'),
    record_id: f('record_id', 'text'), old_value: f('old_value', 'textarea'),
    new_value: f('new_value', 'textarea'), tenant_id: f('tenant_id', 'text'),
    actor: f('actor', 'text'), metadata: f('metadata', 'textarea'),
  },
};

/** The three actor columns the shipped `sys_activity` declares, all present. */
const sysActivity = {
  name: 'sys_activity', label: 'Activity',
  fields: {
    id: f('id', 'text', { primaryKey: true }), type: f('type', 'text'),
    timestamp: f('timestamp', 'datetime'), summary: f('summary', 'text'),
    actor_id: f('actor_id', 'text'), actor_name: f('actor_name', 'text'),
    actor_avatar_url: f('actor_avatar_url', 'url'),
    object_name: f('object_name', 'text'), record_id: f('record_id', 'text'),
    record_label: f('record_label', 'text'), metadata: f('metadata', 'textarea'),
  },
};

/**
 * `nameField: 'name'` and the `image` profile column (`Field.url`), as the
 * shipped `sys_user` declares them.
 */
const sysUser = {
  name: 'sys_user', label: 'User', nameField: 'name',
  fields: {
    id: f('id', 'text', { primaryKey: true }), name: f('name', 'text'),
    email: f('email', 'email'), image: f('image', 'url'),
  },
};

const bizTask = {
  name: 'biz_task', label: 'Task',
  fields: { id: f('id', 'text', { primaryKey: true }), title: f('title', 'text'), status: f('status', 'text') },
};

/** `enable.activities: false` — this object's writes produce no activity row. */
const bizQuiet = {
  name: 'biz_quiet', label: 'Quiet', enable: { activities: false },
  fields: { id: f('id', 'text', { primaryKey: true }), title: f('title', 'text') },
};

/**
 * A copy-returning store that holds the caller's bound. Reads are counted by a
 * spy on `find`, outside the double, so the double itself stays a plain query.
 */
function makeCountingDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  let nextId = 0;
  const copy = <T,>(r: T): T => (r == null ? r : JSON.parse(JSON.stringify(r)));
  const matches = (row: Record<string, unknown>, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries<any>(where)) {
      if (k === '$and' && Array.isArray(v)) {
        if (!v.every((sub) => matches(row, sub))) return false;
        continue;
      }
      if (k.startsWith('$')) continue;
      if (v && typeof v === 'object' && '$in' in v) {
        if (!(v.$in as unknown[]).includes(row[k])) return false;
        continue;
      }
      const expected = (v && typeof v === 'object' && '$eq' in v) ? v.$eq : v;
      if ((row[k] ?? null) !== (expected ?? null)) return false;
    }
    return true;
  };
  const select = (object: string, where: any, limit?: number) => {
    const rows = Array.from(storeFor(object).values()).filter((r) => matches(r, where));
    // The caller's bound, after the filter, by presence.
    const page = typeof limit === 'number' ? rows.slice(0, limit) : rows;
    return page.map(copy);
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; },
    async find(object: string, ast: any) { return select(object, ast?.where, ast?.limit); },
    async findOne(object: string, ast: any) { return select(object, ast?.where, 1)[0] ?? null; },
    async create(object: string, data: Record<string, unknown>) {
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row = { ...data, id };
      storeFor(object).set(id, row);
      return copy(row);
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(object);
      const cur = s.get(id);
      if (!cur) return null;
      const updated = { ...cur, ...data, id };
      s.set(id, updated);
      return copy(updated);
    },
    async upsert(object: string, data: Record<string, unknown>) {
      const id = data.id as string | undefined;
      return id && storeFor(object).has(id) ? this.update(object, id, data) : this.create(object, data);
    },
    async delete(object: string, id: string) { return storeFor(object).delete(id); },
    async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r)));
    },
    async bulkUpdate() { return []; },
    async bulkDelete() {},
    async updateMany(object: string, ast: any, data: Record<string, unknown>) {
      const rows = await this.find(object, ast);
      const s = storeFor(object);
      for (const r of rows) s.set(r.id as string, { ...s.get(r.id as string), ...data, id: r.id });
      return rows.length;
    },
    async deleteMany(object: string, ast: any) {
      const rows = await this.find(object, ast);
      for (const r of rows) storeFor(object).delete(r.id as string);
      return rows.length;
    },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  const findSpy = vi.spyOn(driver, 'find');
  /** How many `find` calls have read `object` so far. */
  const readsOf = (object: string) => findSpy.mock.calls.filter(([o]) => o === object).length;
  /** The query of every `find` that read `object`, in call order. */
  const queriesOf = (object: string): Array<{ fields?: string[] }> =>
    findSpy.mock.calls.filter(([o]) => o === object).map(([, ast]) => ast as { fields?: string[] });
  return { driver, readsOf, queriesOf, storeFor };
}

const OWNER_PACKAGE = 'com.objectstack.test.activity-actor-name';
const ADA = 'usr_ada';
/** Grace has a profile image — the value the console's avatar uploader stores. */
const GRACE = 'usr_grace';
const GRACE_IMAGE = '/api/v1/storage/files/file_grace_avatar';

async function boot() {
  const engine = new ObjectQL();
  const stub = makeCountingDriver();
  engine.registerDriver(stub.driver, true);
  await engine.init();
  for (const o of [sysAuditLog, sysActivity, sysUser, bizTask, bizQuiet]) {
    engine.registry.registerObject(o as any, OWNER_PACKAGE);
  }
  installAuditWriters(engine as any, 'test.audit', { getDefaultOrganizationId: singlePostureDefaultOrganization });
  // Seeded with no context: a system write, which names nobody. Ada has no image.
  await engine.insert('sys_user', { id: ADA, name: 'Ada Lovelace', email: 'ada@example.com' });
  await engine.insert('sys_user', { id: GRACE, name: 'Grace Hopper', email: 'grace@example.com', image: GRACE_IMAGE });
  return { engine, ...stub };
}

const as = (userId: string) => ({ context: { userId } });

/** Every activity row written about `recordId`, in write order. */
const activityFor = (storeFor: (o: string) => Map<string, Record<string, unknown>>, recordId: string) =>
  Array.from(storeFor('sys_activity').values()).filter((r) => r.record_id === recordId);

describe('[#22510] sys_activity.actor_name — the acting user\'s name, written with the row', () => {
  it('a user\'s create, update and delete each carry that user\'s name', async () => {
    const { engine, storeFor } = await boot();

    await engine.insert('biz_task', { id: 't1', title: 'Call Acme', status: 'open' }, as(ADA) as any);
    await engine.update('biz_task', { status: 'done' }, { where: { id: 't1' }, ...as(ADA) } as any);
    await engine.delete('biz_task', { where: { id: 't1' }, ...as(ADA) } as any);

    const rows = activityFor(storeFor, 't1');
    expect(rows.map((r) => r.type)).toEqual(['created', 'updated', 'deleted']);
    for (const row of rows) {
      expect(row.actor_name).toBe('Ada Lovelace');
      // Control: `actor_id` is exactly what it was — the same id the name was read for.
      expect(row.actor_id).toBe(ADA);
    }
  });

  it('names the human a system-authorized write is ATTRIBUTED to — the same id `actor_id` records', async () => {
    const { engine, storeFor } = await boot();

    // The better-auth envelope: authorized as the system, crediting a human
    // through provenance (`attributedUserId`) rather than the session.
    await engine.insert(
      'biz_task',
      { id: 't2', title: 'Grade change', status: 'open' },
      { context: { isSystem: true, attributedUserId: ADA } } as any,
    );

    const [row] = activityFor(storeFor, 't2');
    expect(row.actor_id).toBe(ADA);
    expect(row.actor_name).toBe('Ada Lovelace');
  });

  it('a user whose name cannot be read leaves actor_name empty — never the id', async () => {
    const { engine, storeFor } = await boot();
    await engine.insert('sys_user', { id: 'usr_blank', name: '   ', email: 'blank@example.com' });

    // No `sys_user` row at all, and a row whose name is blank.
    await engine.insert('biz_task', { id: 't3', title: 'Ghost', status: 'open' }, as('usr_ghost') as any);
    await engine.insert('biz_task', { id: 't4', title: 'Blank', status: 'open' }, as('usr_blank') as any);

    const [ghost] = activityFor(storeFor, 't3');
    const [blank] = activityFor(storeFor, 't4');
    expect(ghost.actor_id).toBe('usr_ghost');
    expect(ghost.actor_name ?? null).toBeNull();
    expect(blank.actor_id).toBe('usr_blank');
    expect(blank.actor_name ?? null).toBeNull();
  });

  it('a write with no user leaves actor_name empty (ADR-0118 D1: the system actor is null) and reads no user', async () => {
    const { engine, storeFor, readsOf } = await boot();
    const before = readsOf('sys_user');

    await engine.insert('biz_task', { id: 't5', title: 'Nightly', status: 'open' }, { context: { isSystem: true } } as any);
    // A service principal on `actor` is not a user either (ADR-0118 D5: user or system).
    await engine.insert(
      'biz_task',
      { id: 't6', title: 'Flow', status: 'open' },
      { context: { isSystem: true, actor: 'svc:flow:nightly' } } as any,
    );

    for (const id of ['t5', 't6']) {
      const [row] = activityFor(storeFor, id);
      expect(row.actor_id).toBeNull();
      expect(row.actor_name ?? null).toBeNull();
    }
    expect(readsOf('sys_user') - before).toBe(0);
  });
});

describe('[#22510] the name costs one read per user, not one per row', () => {
  it('a predicate update over three rows reads sys_user ONCE, and a later write by the same user not at all', async () => {
    const { engine, storeFor, readsOf } = await boot();
    for (const id of ['p1', 'p2', 'p3']) {
      await engine.insert('biz_task', { id, title: id, status: 'open' });
    }
    const before = readsOf('sys_user');

    await engine.update('biz_task', { status: 'done' }, { where: { status: 'open' }, multi: true, ...as(ADA) } as any);

    const updated = Array.from(storeFor('sys_activity').values()).filter((r) => r.type === 'updated');
    expect(updated).toHaveLength(3);
    for (const row of updated) expect(row.actor_name).toBe('Ada Lovelace');
    expect(readsOf('sys_user') - before).toBe(1);

    await engine.update('biz_task', { title: 'renamed' }, { where: { id: 'p1' }, ...as(ADA) } as any);
    expect(readsOf('sys_user') - before).toBe(1);
  });

  it('[#45454] a write inside a transaction waits for no name read of another caller, and takes one that has answered', async () => {
    const { engine, driver, storeFor, readsOf } = await boot();
    const find = driver.find;
    // The first name read, made outside any transaction, waits for a connection.
    let connect!: () => void;
    const connected = new Promise<void>((resolve) => { connect = resolve; });
    let asked!: () => void;
    const asking = new Promise<void>((resolve) => { asked = resolve; });
    driver.find = async (object: string, ast: any, options: any) => {
      if (object === 'sys_user' && !options?.transaction) { asked(); await connected; }
      return find.call(driver, object, ast);
    };
    const outside = engine.insert('biz_task', { id: 'outside', title: 'a' }, as(ADA) as any);
    await asking;

    await engine.transaction(async () => {
      await engine.insert('biz_task', { id: 'inside', title: 'b' }, as(ADA) as any);
      await engine.insert('biz_task', { id: 'inside too', title: 'c' }, as(ADA) as any);
    });
    expect(['inside', 'inside too'].map((id) => activityFor(storeFor, id)[0].actor_name)).toEqual(['Ada Lovelace', 'Ada Lovelace']);
    // One read for the transaction's two rows.
    expect(readsOf('sys_user')).toBe(1);

    connect();
    await outside;
    expect(activityFor(storeFor, 'outside')[0].actor_name).toBe('Ada Lovelace');
  });

  it('an object with `enable.activities: false` writes no activity row and reads no user', async () => {
    const { engine, storeFor, readsOf } = await boot();
    const before = readsOf('sys_user');

    await engine.insert('biz_quiet', { id: 'q1', title: 'Quiet' }, as(ADA) as any);

    expect(activityFor(storeFor, 'q1')).toHaveLength(0);
    expect(readsOf('sys_user') - before).toBe(0);
  });
});

describe('[#22527] sys_activity.actor_avatar_url — the acting user\'s image, written with the row', () => {
  it('a user with an image writes it, verbatim, on create, update and delete alike', async () => {
    const { engine, storeFor } = await boot();

    await engine.insert('biz_task', { id: 'g1', title: 'Compile', status: 'open' }, as(GRACE) as any);
    await engine.update('biz_task', { status: 'done' }, { where: { id: 'g1' }, ...as(GRACE) } as any);
    await engine.delete('biz_task', { where: { id: 'g1' }, ...as(GRACE) } as any);

    const rows = activityFor(storeFor, 'g1');
    expect(rows.map((r) => r.type)).toEqual(['created', 'updated', 'deleted']);
    for (const row of rows) {
      expect(row.actor_avatar_url).toBe(GRACE_IMAGE);
      // The same user, by every actor column.
      expect(row.actor_id).toBe(GRACE);
      expect(row.actor_name).toBe('Grace Hopper');
    }
  });

  it('a user with no image leaves actor_avatar_url empty — while the name still lands from the same read', async () => {
    const { engine, storeFor } = await boot();

    await engine.insert('biz_task', { id: 'a1', title: 'Analyse', status: 'open' }, as(ADA) as any);

    const [row] = activityFor(storeFor, 'a1');
    expect(row.actor_id).toBe(ADA);
    expect(row.actor_name).toBe('Ada Lovelace');
    expect(row.actor_avatar_url ?? null).toBeNull();
  });

  it('a write with no user leaves actor_avatar_url empty (ADR-0118 D1) and reads no user', async () => {
    const { engine, storeFor, readsOf } = await boot();
    const before = readsOf('sys_user');

    await engine.insert('biz_task', { id: 's1', title: 'Nightly', status: 'open' }, { context: { isSystem: true } } as any);

    const [row] = activityFor(storeFor, 's1');
    expect(row.actor_id).toBeNull();
    expect(row.actor_avatar_url ?? null).toBeNull();
    expect(readsOf('sys_user') - before).toBe(0);
  });

  it('ONE memoized sys_user read serves both the name and the avatar — no second read per row', async () => {
    const { engine, storeFor, readsOf, queriesOf } = await boot();
    for (const id of ['m1', 'm2', 'm3']) {
      await engine.insert('biz_task', { id, title: id, status: 'open' });
    }
    const before = readsOf('sys_user');

    await engine.update('biz_task', { status: 'done' }, { where: { status: 'open' }, multi: true, ...as(GRACE) } as any);

    const updated = Array.from(storeFor('sys_activity').values()).filter((r) => r.type === 'updated');
    expect(updated).toHaveLength(3);
    for (const row of updated) {
      expect(row.actor_name).toBe('Grace Hopper');
      expect(row.actor_avatar_url).toBe(GRACE_IMAGE);
    }
    // One read for three rows and two columns: the avatar widened the
    // projection of the read the name pays for, and added no read of its own.
    expect(readsOf('sys_user') - before).toBe(1);
    const [query] = queriesOf('sys_user').slice(before);
    expect(query.fields).toEqual(expect.arrayContaining(['name', 'image']));

    // A later write by the same user, inside the window, reads nothing.
    await engine.update('biz_task', { title: 'renamed' }, { where: { id: 'm1' }, ...as(GRACE) } as any);
    expect(readsOf('sys_user') - before).toBe(1);
    const [renamed] = activityFor(storeFor, 'm1').filter((r) => r.type === 'updated').slice(-1);
    expect(renamed.actor_avatar_url).toBe(GRACE_IMAGE);
  });
});

/**
 * An administrator impersonating a user writes AS that user — `user_id`,
 * `actor` and `actor_id` stay the user's, because the session is theirs — and
 * both rows now also name the administrator, from the attribution-only
 * `impersonatedBy` the request door carries. The envelope is built at the
 * real door (`assembleExecutionContext`) from an authz context whose session
 * arm read `impersonatedBy`, so a door that stops carrying it turns the first
 * pin red, and the engine's provenance copy list is crossed on the way to the
 * writer (this package resolves `@objectstack/objectql` through its `dist/`,
 * so a change there reaches this suite after that package's build).
 */
describe('a write made from an impersonation session names the administrator beside the user', () => {
  const AUTHZ = {
    userId: ADA,
    tenantId: 'org_1',
    positions: ['member'],
    permissions: [],
    directPermissions: [],
    systemPermissions: [],
    org_user_ids: [ADA],
    accessible_org_ids: ['org_1'],
  };
  const envelope = (authz: Record<string, unknown>) =>
    assembleExecutionContext({
      authz: authz as any,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    }) as any;

  /** Grace (the administrator) impersonates Ada. */
  const impersonated = () => envelope({ ...AUTHZ, impersonatedBy: GRACE });
  /** Ada, in her own session. */
  const own = () => envelope({ ...AUTHZ });

  const ledgerFor = (storeFor: (o: string) => Map<string, Record<string, unknown>>, recordId: string) =>
    Array.from(storeFor('sys_audit_log').values()).filter((r) => r.record_id === recordId);
  const meta = (row: Record<string, unknown> | undefined) =>
    row?.metadata == null ? null : (JSON.parse(String(row.metadata)) as Record<string, unknown>);

  it('control — the door carries the administrator only for an impersonation session, and the subject stays the user', () => {
    expect(impersonated().impersonatedBy).toBe(GRACE);
    expect(impersonated().userId).toBe(ADA);
    expect('impersonatedBy' in own()).toBe(false);
  });

  it('the ledger row records `impersonated_by`; `user_id` and `actor` stay the user', async () => {
    const { engine, storeFor } = await boot();
    await engine.insert('biz_task', { id: 'i1', title: 'Fix ticket', status: 'open' }, { context: impersonated() });
    await engine.update('biz_task', { status: 'done' }, { where: { id: 'i1' }, context: impersonated() } as any);

    const rows = ledgerFor(storeFor, 'i1');
    expect(rows.map((r) => r.action)).toEqual(['create', 'update']);
    for (const row of rows) {
      expect(meta(row)).toEqual({ impersonated_by: GRACE });
      expect(row.user_id).toBe(ADA);
      expect(row.actor).toBe(ADA);
    }
  });

  it('the activity row carries the same fact, with the administrator\'s name beside it', async () => {
    const { engine, storeFor } = await boot();
    await engine.insert('biz_task', { id: 'i2', title: 'Fix ticket', status: 'open' }, { context: impersonated() });

    const [row] = activityFor(storeFor, 'i2');
    expect(row.actor_id).toBe(ADA);
    expect(row.actor_name).toBe('Ada Lovelace');
    expect(meta(row)).toMatchObject({ impersonated_by: GRACE, impersonated_by_name: 'Grace Hopper' });
  });

  it('the user\'s own write claims no impersonation, on either row — absence is the record', async () => {
    const { engine, storeFor } = await boot();
    await engine.insert('biz_task', { id: 'i3', title: 'Own work', status: 'open' }, { context: own() });

    const [ledger] = ledgerFor(storeFor, 'i3');
    expect(ledger.user_id).toBe(ADA);
    expect(meta(ledger)).toBeNull();
    const [activity] = activityFor(storeFor, 'i3');
    expect(activity.actor_id).toBe(ADA);
    expect(meta(activity)).not.toHaveProperty('impersonated_by');
    expect(meta(activity)).not.toHaveProperty('impersonated_by_name');
  });

  it('the administrator never reaches a hook as the caller: the hook session is the user\'s, the mark rides provenance', async () => {
    const { engine } = await boot();
    const seen: Array<{ session: unknown; provenance: unknown }> = [];
    engine.registerHook('beforeInsert', async (ctx: any) => {
      seen.push({ session: ctx.session, provenance: ctx.provenance });
    }, { object: 'biz_task' } as any);
    await engine.insert('biz_task', { id: 'i4', title: 'Probe', status: 'open' }, { context: impersonated() });

    expect(seen).toHaveLength(1);
    expect((seen[0].session as any)?.userId).toBe(ADA);
    expect(JSON.stringify(seen[0].session)).not.toContain(GRACE);
    expect(seen[0].provenance).toEqual({ impersonatedBy: GRACE });
  });
});

/**
 * A comment is mirrored like every other write (maintainer ruling on #30213's
 * comments fork, 「A 评论也记审计和动态」): `sys_comment` is no longer on the
 * writer's skip list, so a comment written from an impersonation session
 * leaves the same two rows, with the same administrator stamp, as the task
 * above. Without it, a comment the administrator wrote as the user could not
 * be told from one the user wrote.
 */
describe('a comment written from an impersonation session is recorded like any other write', () => {
  const AUTHZ = {
    userId: ADA,
    tenantId: 'org_1',
    positions: ['member'],
    permissions: [],
    directPermissions: [],
    systemPermissions: [],
    org_user_ids: [ADA],
    accessible_org_ids: ['org_1'],
  };
  const envelope = (authz: Record<string, unknown>) =>
    assembleExecutionContext({
      authz: authz as any,
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    }) as any;
  const impersonated = () => envelope({ ...AUTHZ, impersonatedBy: GRACE });
  const own = () => envelope({ ...AUTHZ });

  /** The comment columns the writer reads; access and stamping hooks are not this file's subject. */
  const sysComment = {
    name: 'sys_comment', label: 'Comment', nameField: 'body',
    fields: {
      id: f('id', 'text', { primaryKey: true }), thread_id: f('thread_id', 'text'),
      body: f('body', 'textarea'), author_id: f('author_id', 'text'),
    },
  };
  const bootWithComments = async () => {
    const booted = await boot();
    booted.engine.registry.registerObject(sysComment as any, OWNER_PACKAGE);
    return booted;
  };
  const rowsAbout = (storeFor: (o: string) => Map<string, Record<string, unknown>>, table: string, id: string) =>
    Array.from(storeFor(table).values()).filter((r) => r.object_name === 'sys_comment' && r.record_id === id);
  const meta = (row: Record<string, unknown> | undefined) =>
    row?.metadata == null ? null : (JSON.parse(String(row.metadata)) as Record<string, unknown>);

  it('an impersonated comment insert writes a ledger row and an activity row, both naming the administrator', async () => {
    const { engine, storeFor } = await bootWithComments();
    await engine.insert('sys_comment', { id: 'c1', thread_id: 'biz_task:t1', body: 'Looks good', author_id: ADA }, { context: impersonated() });

    const [ledger, ...moreLedger] = rowsAbout(storeFor, 'sys_audit_log', 'c1');
    expect(moreLedger).toEqual([]);
    expect(ledger.action).toBe('create');
    expect(ledger.user_id).toBe(ADA);
    expect(meta(ledger)).toEqual({ impersonated_by: GRACE });

    const [activity, ...moreActivity] = rowsAbout(storeFor, 'sys_activity', 'c1');
    expect(moreActivity).toEqual([]);
    expect(activity.type).toBe('created');
    expect(activity.actor_id).toBe(ADA);
    expect(meta(activity)).toMatchObject({ impersonated_by: GRACE, impersonated_by_name: 'Grace Hopper' });
  });

  it('an impersonated edit and delete of a comment are recorded and stamped too', async () => {
    const { engine, storeFor } = await bootWithComments();
    await engine.insert('sys_comment', { id: 'c2', thread_id: 'biz_task:t1', body: 'Draft', author_id: ADA }, { context: own() });
    await engine.update('sys_comment', { body: 'Final' }, { where: { id: 'c2' }, context: impersonated() } as any);
    await engine.delete('sys_comment', { where: { id: 'c2' }, context: impersonated() } as any);

    const ledger = rowsAbout(storeFor, 'sys_audit_log', 'c2');
    expect(ledger.map((r) => r.action)).toEqual(['create', 'update', 'delete']);
    expect(ledger.map((r) => meta(r)?.impersonated_by ?? null)).toEqual([null, GRACE, GRACE]);
    const activity = rowsAbout(storeFor, 'sys_activity', 'c2');
    expect(activity.map((r) => r.type)).toEqual(['created', 'updated', 'deleted']);
    expect(activity.map((r) => meta(r)?.impersonated_by ?? null)).toEqual([null, GRACE, GRACE]);
  });

  it('control — the user\'s own comment writes both rows, unstamped', async () => {
    const { engine, storeFor } = await bootWithComments();
    await engine.insert('sys_comment', { id: 'c3', thread_id: 'biz_task:t1', body: 'Mine', author_id: ADA }, { context: own() });

    const [ledger] = rowsAbout(storeFor, 'sys_audit_log', 'c3');
    expect(ledger.action).toBe('create');
    expect(ledger.user_id).toBe(ADA);
    expect(meta(ledger)).toBeNull();
    const [activity] = rowsAbout(storeFor, 'sys_activity', 'c3');
    expect(activity.type).toBe('created');
    expect(activity.actor_id).toBe(ADA);
    expect(meta(activity)).not.toHaveProperty('impersonated_by');
    expect(meta(activity)).not.toHaveProperty('impersonated_by_name');
  });
});
