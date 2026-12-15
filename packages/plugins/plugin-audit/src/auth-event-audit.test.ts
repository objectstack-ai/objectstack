// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#8144] The auth-event sink writes a REAL, READ-BACK ledger row.
 *
 * ## Why every assertion here reads the row back
 *
 * `sys_audit_log` declares every field `readonly`, and `validateRecord` skips
 * readonly/system fields on both branches (#8203) — so the `action` enum is a
 * vocabulary nothing validates in either direction. A write carrying an action
 * the enum has never heard of is accepted silently. That makes "the call did
 * not throw" worth exactly nothing on this object: it is equally true when the
 * row landed correctly, when it landed wrong, and (before this change) when it
 * was never attempted at all. So each case below inserts through a REAL
 * ObjectQL engine and reads the stored row, asserting `action`, the actor
 * (`user_id` / `actor`) and the tenant.
 *
 * The end-to-end claim — that a real sign-in through better-auth produces this
 * row, visible through the real data API — is `packages/qa/dogfood/test/
 * auth-session-audit-trail.dogfood.test.ts`. This file covers what that one
 * cannot reach cheaply: the single-tenant table shape (no `organization_id`
 * column), the impersonation actor split, and the durability report on a
 * failing write.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { createAuthEventAuditSink } from './auth-event-audit.js';

const OWNER_PACKAGE = 'com.objectstack.test.auth-event-audit';

/**
 * The ledger, in the shape a MULTI-tenant stack registers it — which since
 * ADR-0131 D7 is the shape every stack registers: no organization column
 * (`systemFields: { tenant: false }`); `tenant_id` is the attribution field.
 */
const sysAuditLogMultiTenant = {
  name: 'sys_audit_log',
  label: 'Audit Log',
  systemFields: { tenant: false },
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    action: { name: 'action', label: 'Action', type: 'text' as const },
    user_id: { name: 'user_id', label: 'User', type: 'text' as const },
    actor: { name: 'actor', label: 'Actor', type: 'text' as const },
    object_name: { name: 'object_name', label: 'Object', type: 'text' as const },
    record_id: { name: 'record_id', label: 'Record', type: 'text' as const },
    old_value: { name: 'old_value', label: 'Old', type: 'textarea' as const },
    new_value: { name: 'new_value', label: 'New', type: 'textarea' as const },
    ip_address: { name: 'ip_address', label: 'IP', type: 'text' as const },
    user_agent: { name: 'user_agent', label: 'UA', type: 'textarea' as const },
    tenant_id: { name: 'tenant_id', label: 'Tenant', type: 'text' as const },
    metadata: { name: 'metadata', label: 'Metadata', type: 'textarea' as const },
  },
};

/**
 * An OLDER ledger table: no `actor` column.
 *
 * `actor` is a plain declared field that older audit tables predate, so it is
 * the conditionally stamped column: writing it into a table that lacks it
 * fails the INSERT, and the writer swallows — audit logging would just stop,
 * with nothing in the response to show it. (`organization_id` is no longer
 * stamped at all: the ledger has no organization column, ADR-0131 D7.)
 */
const sysAuditLogNoActor = {
  ...sysAuditLogMultiTenant,
  fields: Object.fromEntries(
    Object.entries(sysAuditLogMultiTenant.fields).filter(([k]) => k !== 'actor'),
  ),
};

/** Minimal in-memory driver — the `audit-hook-object-scope.test.ts` shape. */
function makeMemoryDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (obj: string) => {
    let s = stores.get(obj);
    if (!s) {
      s = new Map();
      stores.set(obj, s);
    }
    return s;
  };
  let nextId = 0;
  const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k === '$and' && Array.isArray(v)) {
        if (!v.every((sub) => matchesWhere(row, sub))) return false;
        continue;
      }
      if (k.startsWith('$')) continue;
      const expected = v && typeof v === 'object' && '$eq' in (v as any) ? (v as any).$eq : v;
      if ((row[k] ?? null) !== (expected ?? null)) return false;
    }
    return true;
  };
  const driver: any = {
    name: 'memory',
    version: '0.0.0',
    supports: {} as any,
    async connect() {},
    async disconnect() {},
    async checkHealth() {
      return true;
    },
    async execute() {
      return null;
    },
    async find(object: string, ast: any) {
      return Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
    },
    async findOne(object: string, ast: any) {
      for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
      return null;
    },
    async create(object: string, data: Record<string, unknown>) {
      nextId += 1;
      const id = (data.id as string) ?? `r_${nextId}`;
      const row: Record<string, unknown> = { ...data, id };
      storeFor(object).set(id, row);
      return row;
    },
    async update(object: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(object);
      const cur = s.get(id);
      if (!cur) return null;
      const updated = { ...cur, ...data, id };
      s.set(id, updated);
      return updated;
    },
    async upsert(object: string, data: Record<string, unknown>) {
      const id = data.id as string | undefined;
      if (id && storeFor(object).has(id)) return this.update(object, id, data);
      return this.create(object, data);
    },
    async delete(object: string, id: string) {
      return storeFor(object).delete(id);
    },
    async count(object: string, ast: any) {
      return (await this.find(object, ast)).length;
    },
    async bulkCreate(object: string, rows: Record<string, unknown>[]) {
      return Promise.all(rows.map((r) => this.create(object, r)));
    },
    async bulkUpdate() {
      return [];
    },
    async bulkDelete() {},
    async updateMany() {
      return 0;
    },
    async beginTransaction() {
      return { commit: async () => {}, rollback: async () => {} };
    },
    async commit() {},
    async rollback() {},
  };
  return { driver, storeFor };
}

async function boot(ledger: unknown = sysAuditLogMultiTenant) {
  const engine = new ObjectQL();
  const mem = makeMemoryDriver();
  engine.registerDriver(mem.driver, true);
  await engine.init();
  engine.registry.registerObject(ledger as any, OWNER_PACKAGE);
  return { engine, storeFor: mem.storeFor };
}

/** Read the ledger back THROUGH THE ENGINE, not out of the driver's map. */
async function ledgerRows(engine: any, where: Record<string, unknown> = {}) {
  return (await engine.find('sys_audit_log', { where }, { context: { isSystem: true } })) as any[];
}

describe('[#8144] createAuthEventAuditSink writes a login row that names its actor', () => {
  it('records action/user/tenant/session, read back from the ledger', async () => {
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({
      action: 'login',
      userId: 'usr_1',
      sessionId: 'ses_1',
      organizationId: 'org_1',
      ipAddress: '203.0.113.7',
      userAgent: 'Mozilla/5.0 (probe)',
      context: { endpoint: '/sign-in/email' },
    });

    // Filter on the action the acceptance criterion filters on, so the query is
    // the one the `auth_events` list view issues rather than a friendlier one.
    const rows = await ledgerRows(engine, { action: 'login' });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    // The three things #7675 said were missing: the event, the actor, the tenant.
    expect(row.action).toBe('login');
    expect(row.user_id).toBe('usr_1');
    expect(row.tenant_id).toBe('org_1');
    // [ADR-0131 D7] The attribution field is the row's only organization column.
    expect(row.organization_id).toBeUndefined();
    // ADR-0014 D2's principal label — the subject acted for themselves here.
    expect(row.actor).toBe('usr_1');
    // Navigable back to the session it is about.
    expect(row.object_name).toBe('sys_session');
    expect(row.record_id).toBe('ses_1');
    expect(row.ip_address).toBe('203.0.113.7');
    expect(row.user_agent).toBe('Mozilla/5.0 (probe)');
    expect(JSON.parse(String(row.metadata))).toEqual({ endpoint: '/sign-in/email' });
    // An auth event is not a field diff — recording `{}` would be a claim about
    // a record that never changed.
    expect(row.old_value ?? null).toBeNull();
    expect(row.new_value ?? null).toBeNull();
  });

  it('logout is a distinct row with its own action', async () => {
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({ action: 'login', userId: 'usr_1', sessionId: 'ses_1' });
    await sink.recordAuthEvent({
      action: 'logout',
      userId: 'usr_1',
      sessionId: 'ses_1',
      context: { endpoint: '/sign-out' },
    });

    expect(await ledgerRows(engine, { action: 'login' })).toHaveLength(1);
    const outs = await ledgerRows(engine, { action: 'logout' });
    expect(outs).toHaveLength(1);
    expect(outs[0].user_id).toBe('usr_1');
    // …and the two are different rows, not one row overwritten.
    expect(await ledgerRows(engine)).toHaveLength(2);
  });

  it('an impersonation session credits the ADMIN as actor and keeps the subject on user_id', async () => {
    // `user_id` is a strict `sys_user` lookup and the session really is the
    // subject's; `actor` is "the principal that performed the action". Writing
    // the impersonated user as the sole principal would be a WRONG record — the
    // reader could not tell it from a self-service sign-in.
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({
      action: 'login',
      userId: 'usr_subject',
      actor: 'usr_admin',
      context: { endpoint: '/admin/impersonate-user', impersonated_by: 'usr_admin' },
    });

    const [row] = await ledgerRows(engine, { action: 'login' });
    expect(row.user_id).toBe('usr_subject');
    expect(row.actor).toBe('usr_admin');
    expect(JSON.parse(String(row.metadata)).impersonated_by).toBe('usr_admin');
  });

  it('a ledger table without an `actor` column still gets its row, unstamped', async () => {
    // The failure this guards is silent by construction: stamping a column the
    // table does not have makes the INSERT fail, and the writer swallows — so
    // audit logging would simply stop, with nothing in the response to show it.
    const { engine } = await boot(sysAuditLogNoActor);
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({ action: 'login', userId: 'usr_1', organizationId: 'org_1' });

    const rows = await ledgerRows(engine, { action: 'login' });
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe('usr_1');
    // The declared lookup carries the organization the event is about.
    expect(rows[0].tenant_id).toBe('org_1');
    // The one column that really is absent is left alone.
    expect(rows[0].actor).toBeUndefined();
  });

  it('no engine yet, or no subject: nothing is written and nothing throws', async () => {
    const { engine } = await boot();
    const noEngine = createAuthEventAuditSink({ getEngine: () => undefined });
    await expect(noEngine.recordAuthEvent({ action: 'login', userId: 'usr_1' })).resolves.toBeUndefined();

    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });
    await sink.recordAuthEvent({ action: 'login', userId: '' as string });
    // An unattributed auth row is the defect this card removes; not writing one
    // is the correct answer, not a silent loss.
    expect(await ledgerRows(engine)).toHaveLength(0);
  });

  it('a failed ledger write is reported at ERROR, once, and never breaks the caller', async () => {
    // #5226's discipline on the auth seam: the sign-in returned 200 and the
    // session is on disk, so the only sign the ledger lost a row is this line.
    const broken: any = {
      getSchema: () => null,
      insert: async () => {
        throw new Error('no such table: sys_audit_log');
      },
    };
    // `warn` is required by `AuthEventAuditLogger` (#9754/#10556): a sink that
    // declares an optional `error` must be able to degrade. Present here AND
    // asserted unused below, which pins the ORDER — `error` first, `warn` only
    // as the fallback. Before the contract change this double was `{ error,
    // debug }`, a shape the type accepted and the degrade path could not use.
    const logger = { error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
    const sink = createAuthEventAuditSink({ getEngine: () => broken, logger });

    await expect(sink.recordAuthEvent({ action: 'login', userId: 'usr_1' })).resolves.toBeUndefined();
    await sink.recordAuthEvent({ action: 'logout', userId: 'usr_1' });

    expect(logger.error).toHaveBeenCalledTimes(1);
    // The fallback stays untouched while `error` exists.
    expect(logger.warn).not.toHaveBeenCalled();
    const [msg] = logger.error.mock.calls[0];
    // The two things a durability `error` owes, in its first line.
    expect(String(msg)).toContain('INCOMPLETE');
    expect(String(msg)).toContain('Fix:');
    // Said once — an auth event fires on every sign-in, so a per-write `error`
    // on a systemic cause trains everyone to skim the channel.
    expect(logger.debug).toHaveBeenCalledTimes(1);
  });

  it('[#9657] a sink with NO `error` still hears it — at warn, not in silence', async () => {
    // `AuthEventAuditLogger.error` is OPTIONAL and the report used to be
    // `logger?.error?.(…)`, an optional call that emits NOTHING when the method
    // is absent. The sign-in still succeeds either way, which is exactly why
    // the missing ledger row has to be somebody's problem out loud.
    const broken: any = {
      getSchema: () => null,
      insert: async () => {
        throw new Error('no such table: sys_audit_log');
      },
    };
    const logger = { warn: vi.fn(), debug: vi.fn() };
    const sink = createAuthEventAuditSink({ getEngine: () => broken, logger });

    await expect(sink.recordAuthEvent({ action: 'login', userId: 'usr_1' })).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [msg, meta] = logger.warn.mock.calls[0];
    expect(String(msg)).toContain('INCOMPLETE');
    expect(String(msg)).toContain('Fix:');
    expect(meta).toMatchObject({ action: 'login' });
  });
});

/**
 * [#17452] The dedupe key is the failure's CAUSE, not the process.
 *
 * The block above pins that a lost auth-event row is reported at `error`, and
 * that it is reported ONCE rather than once per failed sign-in. Both still
 * hold. What this block pins is the COUNTING UNIT of that "once", and the two
 * defects the process-wide version had — the SECOND, independent copy of the
 * pair `audit-writers.ts` carried before #15166:
 *
 *  1. after the first failure of ANY cause, every later failure of every OTHER
 *     cause degraded to `debug` for the life of the process — a server could
 *     keep losing sign-in rows for hours to a second fault with one `error`
 *     line at the top of the log describing the first;
 *  2. that one line named the ADR-0057 §3.6 telemetry-datasource remedy
 *     unconditionally, so a refusal that had nothing to do with datasource
 *     routing sent its operator to check something that was not broken.
 *
 * ⚠️ The anti-noise choice these must not undo is AGENTS.md's, and #4420 is
 * what it was invented against: an unbounded per-event line nobody could read.
 * `keys on the error CODE, never its message` below is the pin that keeps
 * "once per cause" from decaying into it — ⛔ do not relax it to a message.
 *
 * The helpers are `audit-writers.ts`'s, imported rather than re-spelled: a
 * second copy of this key is how the defect got here in the first place.
 */
describe('a refused sign-in and a lockout each land as a ledger row about the account', () => {
  it('login_failed names the account as user and target, credits no principal, and keeps outcome and client', async () => {
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({
      action: 'login_failed',
      userId: 'usr_1',
      ipAddress: '203.0.113.7',
      userAgent: 'Mozilla/5.0 (probe)',
      context: { endpoint: '/sign-in/email', reason: 'INVALID_EMAIL_OR_PASSWORD' },
    });

    const rows = await ledgerRows(engine, { action: 'login_failed' });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    // The account attempted: the subject lookup, and the record the row is about.
    expect(row.user_id).toBe('usr_1');
    expect(row.object_name).toBe('sys_user');
    expect(row.record_id).toBe('usr_1');
    // A refused attempt authenticated nobody, so no principal is credited with
    // it — and in particular not the account holder.
    expect(row.actor ?? null).toBeNull();
    // The outcome and the client.
    expect(JSON.parse(String(row.metadata))).toEqual({
      endpoint: '/sign-in/email',
      reason: 'INVALID_EMAIL_OR_PASSWORD',
    });
    expect(row.ip_address).toBe('203.0.113.7');
    expect(row.user_agent).toBe('Mozilla/5.0 (probe)');
    // No session, no organization context, no field diff.
    expect(row.tenant_id ?? null).toBeNull();
    expect(row.old_value ?? null).toBeNull();
    expect(row.new_value ?? null).toBeNull();
  });

  it('account_locked is its own row about the account, carrying the lock', async () => {
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({
      action: 'login_failed',
      userId: 'usr_1',
      context: { endpoint: '/sign-in/email', reason: 'INVALID_EMAIL_OR_PASSWORD' },
    });
    await sink.recordAuthEvent({
      action: 'account_locked',
      userId: 'usr_1',
      ipAddress: '203.0.113.7',
      context: { endpoint: '/sign-in/email', locked_until: '2026-10-20T12:15:00.000Z', threshold: 3 },
    });

    expect(await ledgerRows(engine, { action: 'login_failed' })).toHaveLength(1);
    const locks = await ledgerRows(engine, { action: 'account_locked' });
    expect(locks).toHaveLength(1);
    expect(locks[0].user_id).toBe('usr_1');
    expect(locks[0].object_name).toBe('sys_user');
    expect(locks[0].record_id).toBe('usr_1');
    expect(locks[0].actor ?? null).toBeNull();
    expect(locks[0].ip_address).toBe('203.0.113.7');
    expect(JSON.parse(String(locks[0].metadata))).toEqual({
      endpoint: '/sign-in/email',
      locked_until: '2026-10-20T12:15:00.000Z',
      threshold: 3,
    });
  });

  it('binding events (ADR-0166 D5) are rows about the person, crediting the person unless another actor is named', async () => {
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({
      action: 'identity_linked',
      userId: 'usr_1',
      sessionId: 'ses_ignored',
      context: { provider_id: 'corp-im', endpoint: '/callback/:id' },
    });
    await sink.recordAuthEvent({
      action: 'identity_unlinked',
      userId: 'usr_1',
      context: { provider_id: 'corp-im', endpoint: '/unlink-account' },
    });
    // An administrator's unlink names a different actor than its subject (the O5 route).
    await sink.recordAuthEvent({
      action: 'identity_unlinked',
      userId: 'usr_1',
      actor: 'usr_admin',
      context: { provider_id: 'corp-im', endpoint: '/admin/unlink-account' },
    });

    const [linked] = await ledgerRows(engine, { action: 'identity_linked' });
    expect(linked.user_id).toBe('usr_1');
    expect(linked.object_name).toBe('sys_user');
    expect(linked.record_id).toBe('usr_1');
    expect(linked.actor).toBe('usr_1');
    expect(JSON.parse(String(linked.metadata))).toEqual({ provider_id: 'corp-im', endpoint: '/callback/:id' });
    const unlinked = await ledgerRows(engine, { action: 'identity_unlinked' });
    expect(unlinked.map((r: any) => [r.object_name, r.record_id, r.actor]).sort()).toEqual([
      ['sys_user', 'usr_1', 'usr_1'],
      ['sys_user', 'usr_1', 'usr_admin'],
    ]);
  });

  it('a binding event without a subject writes no row', async () => {
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });
    await sink.recordAuthEvent({ action: 'identity_linked', context: { provider_id: 'corp-im' } });
    expect(await ledgerRows(engine, { action: 'identity_linked' })).toHaveLength(0);
  });

  it('a session event still names its session and credits its subject', async () => {
    // The account target must not leak onto the session class.
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({ action: 'login', userId: 'usr_1', sessionId: 'ses_1' });

    const [row] = await ledgerRows(engine, { action: 'login' });
    expect(row.object_name).toBe('sys_session');
    expect(row.record_id).toBe('ses_1');
    expect(row.actor).toBe('usr_1');
  });
});

describe('auth-event audit — reported once per CAUSE, not once per process (#17452)', () => {
  interface LogLine {
    level: string;
    message: string;
    meta?: Record<string, any>;
  }

  /** A sink whose ledger insert fails with a caller-chosen error each time. */
  function makeCauseSink(nextError: (n: number) => unknown) {
    const logs: LogLine[] = [];
    let n = 0;
    const broken: any = {
      getSchema: () => null,
      insert: async () => {
        throw nextError(n++);
      },
    };
    const logger = {
      error(message: string, _err?: Error, meta?: Record<string, any>) {
        logs.push({ level: 'error', message, meta });
      },
      warn(message: string, meta?: Record<string, any>) {
        logs.push({ level: 'warn', message, meta });
      },
      debug(message: string, meta?: Record<string, any>) {
        logs.push({ level: 'debug', message, meta });
      },
    };
    const sink = createAuthEventAuditSink({ getEngine: () => broken, logger });
    const signIn = (id: string) => sink.recordAuthEvent({ action: 'login', userId: id, sessionId: id });
    const at = (level: string) => logs.filter((l) => l.level === level);
    return { sink, signIn, at, logs };
  }

  const driverError = (message: string, code?: string): Error => {
    const e = new Error(message) as Error & { code?: string };
    if (code !== undefined) e.code = code;
    return e;
  };

  const NO_SUCH_TABLE = () => driverError('no such table: sys_audit_log', 'SQLITE_ERROR');
  const ORG_REQUIRED = () =>
    driverError('system write requires an organization', 'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED');

  it('reports a SECOND, DIFFERENT cause at error — a new cause is a new degradation', async () => {
    // THE DEFECT. On the process-wide boolean this was one `error` (the first
    // cause) and one `debug`; the organization refusal — a completely
    // different fault, with a different remedy — was never reported at all.
    let phase = 0;
    const { signIn, at } = makeCauseSink(() => (phase === 0 ? NO_SUCH_TABLE() : ORG_REQUIRED()));

    await signIn('usr_1');
    phase = 1;
    await signIn('usr_2');

    const errors = at('error');
    expect(errors).toHaveLength(2);
    expect(errors[0].message).toMatch(/no such table: sys_audit_log/);
    expect(errors[1].message).toMatch(/ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED/);
    expect(at('debug')).toHaveLength(0);
    expect(at('warn')).toEqual([]);
  });

  it('still degrades a REPEAT of an already-reported cause to debug', async () => {
    // ⚠️ THE DISCRIMINATING CONTROL. Deleting the boolean outright would also
    // make the test above pass, and would be the falsifier AGENTS.md names
    // ("log every failure at `error`"). This is the half that must NOT change:
    // the same cause on the same object still says it once.
    const { signIn, at } = makeCauseSink(() => NO_SUCH_TABLE());

    for (const id of ['usr_1', 'usr_2', 'usr_3', 'usr_4', 'usr_5']) await signIn(id);

    expect(at('error')).toHaveLength(1);
    expect(at('debug')).toHaveLength(4);
    // The repeats name the cause they were folded into, so a `debug` sweep can
    // tell "the same fault, 4 more times" from "four different faults".
    expect(at('debug')[0].meta?.cause).toBe(at('debug')[3].meta?.cause);
  });

  it('keys on the error CODE, never its message, so a per-row fault cannot flood `error`', async () => {
    // ⚠️ THE ANTI-NOISE PIN (AGENTS.md; #4420). A driver names the offending
    // ROW in its message, so a message-keyed dedupe would grow one `error`
    // line per lost sign-in row — #4420 again, wearing the word "cause". 200
    // sign-ins, 200 distinct messages, ONE code ⇒ one line.
    const EVENTS = 200;
    const { signIn, at } = makeCauseSink((i) =>
      driverError(`UNIQUE constraint failed: sys_audit_log.id (row aud_${i})`, 'SQLITE_CONSTRAINT_UNIQUE'),
    );

    for (let i = 0; i < EVENTS; i += 1) await signIn(`usr_${i}`);

    expect(at('error')).toHaveLength(1);
    expect(at('debug')).toHaveLength(EVENTS - 1);
  });

  it('folds a fault carrying NO code into ONE bucket rather than growing one', async () => {
    // The other half of the bound: "the code, or its ABSENCE" is a single key
    // value, so an uncoded driver — the shape with nothing bounded to key on —
    // still says it once instead of once per sign-in.
    const EVENTS = 200;
    const { signIn, at } = makeCauseSink((i) => driverError(`insert failed for record aud_${i}`));

    for (let i = 0; i < EVENTS; i += 1) await signIn(`usr_${i}`);

    expect(at('error')).toHaveLength(1);
    expect(at('debug')).toHaveLength(EVENTS - 1);
  });

  it('carries the underlying code and message in the first line it prints', async () => {
    // The information was computed one line above the branch and dropped on the
    // floor: the `error` path built a fixed string and never read `err`.
    const { signIn, at } = makeCauseSink(() => ORG_REQUIRED());

    await signIn('usr_1');

    const msg = at('error')[0].message;
    expect(msg).toMatch(/ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED/);
    expect(msg).toMatch(/system write requires an organization/);
    // The consequence half is unchanged — it is still owed, and still first.
    expect(msg).toMatch(/compliance trail is now INCOMPLETE/);
  });

  it('prints the datasource remedy for the cause it is the remedy FOR, and not for others', async () => {
    // ⛔ Not a deletion: the ADR-0057 §3.6 routing text is genuinely correct for
    // the "no such table" cause it was written for, so it must still print
    // there. What is fixed is that it used to print for EVERY cause.
    const missing = makeCauseSink(() => NO_SUCH_TABLE());
    await missing.signIn('usr_1');
    const forMissingTable = missing.at('error')[0].message;
    expect(forMissingTable).toMatch(/telemetry/);
    expect(forMissingTable).toMatch(/OS_TELEMETRY_DB=0/);

    // The misdirection: the cause is an organization refusal and the text said
    // "datasource".
    const refused = makeCauseSink(() => ORG_REQUIRED());
    await refused.signIn('usr_1');
    const forRefusal = refused.at('error')[0].message;
    expect(forRefusal).not.toMatch(/OS_TELEMETRY_DB/);
    expect(forRefusal).not.toMatch(/telemetry/i);
    // It still owes a fix — it just owes the RIGHT one.
    expect(forRefusal).toMatch(/Fix:/);
  });

  it('[#9657] the `warn` fallback is per-cause too — a sink with no `error` hears the second fault', async () => {
    // `AuthEventAuditLogger.error` is OPTIONAL, so the degrade path is the only
    // channel a host without one ever gets. Fixing the dedupe on the `error`
    // branch alone would leave that host exactly where it started.
    const logs: Array<{ level: string; message: string }> = [];
    let phase = 0;
    const broken: any = {
      getSchema: () => null,
      insert: async () => {
        throw phase === 0 ? NO_SUCH_TABLE() : ORG_REQUIRED();
      },
    };
    const logger = {
      warn(message: string) {
        logs.push({ level: 'warn', message });
      },
      debug(message: string) {
        logs.push({ level: 'debug', message });
      },
    };
    const sink = createAuthEventAuditSink({ getEngine: () => broken, logger });

    await sink.recordAuthEvent({ action: 'login', userId: 'usr_1' });
    phase = 1;
    await sink.recordAuthEvent({ action: 'logout', userId: 'usr_1' });

    const warns = logs.filter((l) => l.level === 'warn');
    expect(warns).toHaveLength(2);
    expect(warns[1].message).toMatch(/ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED/);
  });
});

/**
 * [#30924] A sign-in the IP allow-list refuses is refused before any account
 * is resolved, and the identifier it carried may name no account at all. Its
 * `login_failed` row is still worth writing — the address and the rule are
 * the record an enforcement report reads — so a `login_failed` is the one
 * event that may name no subject. Every other event still needs one.
 */
describe('[#30924] a login_failed with no resolvable account is still a row', () => {
  it('a subject-less login_failed lands about no record, credits nobody, and keeps the address and the rule', async () => {
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({
      action: 'login_failed',
      ipAddress: '198.51.100.9',
      userAgent: 'scanner/1.0',
      context: { endpoint: '/sign-in/email', reason: 'IP_NOT_ALLOWED', rule: 'ip_allow_list', attempts: 1 },
    });

    const rows = await ledgerRows(engine, { action: 'login_failed' });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row.user_id ?? null).toBeNull();
    expect(row.object_name).toBe('sys_user');
    expect(row.record_id ?? null).toBeNull();
    expect(row.actor ?? null).toBeNull();
    expect(row.tenant_id ?? null).toBeNull();
    expect(row.ip_address).toBe('198.51.100.9');
    expect(row.user_agent).toBe('scanner/1.0');
    expect(JSON.parse(String(row.metadata))).toEqual({
      endpoint: '/sign-in/email',
      reason: 'IP_NOT_ALLOWED',
      rule: 'ip_allow_list',
      attempts: 1,
    });
  });

  it('every other event still needs its subject: no row', async () => {
    const { engine } = await boot();
    const sink = createAuthEventAuditSink({ getEngine: () => engine as any });

    await sink.recordAuthEvent({ action: 'login', sessionId: 'ses_1' });
    await sink.recordAuthEvent({ action: 'logout', sessionId: 'ses_1' });
    await sink.recordAuthEvent({ action: 'account_locked', context: { threshold: 3 } });
    await sink.recordAuthEvent({ action: 'login_failed', userId: '' });

    expect(await ledgerRows(engine)).toHaveLength(1);
    expect((await ledgerRows(engine, { action: 'login_failed' }))[0].user_id ?? null).toBeNull();
  });
});
