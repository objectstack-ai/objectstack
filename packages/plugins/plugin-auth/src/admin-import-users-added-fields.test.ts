// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42798] import-users saves the fields a package adds to `sys_user` under the
 * importing administrator's own access, and names the columns nothing took.
 *
 * The engine here is a fake that judges writes by its own small rules, so this
 * file pins what the import asks of it and how it reports the answer. The real
 * permissions, guard and database answer in
 * `packages/qa/dogfood/test/import-users-added-fields.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
import { runAdminImportUsers, type IdentityImportDeps } from './admin-import-users.js';

const ACTOR = { id: 'admin-1', email: 'admin@example.com' };
const ACTOR_CTX = { userId: 'admin-1', positions: [], permissions: [] };

const refusal = (code: string, status: number) => Object.assign(new Error(code), { code, status });

function makeDeps(opts: {
  added?: string[];
  existing?: Array<Record<string, any>>;
  /** field → the refusal a write of it meets. */
  refuse?: Record<string, Error>;
  grant?: 'absent' | 'unresolved';
  phoneEnabled?: boolean;
} = {}) {
  const users = opts.existing ?? [];
  const createUser = vi.fn(async ({ body }: any) => {
    const user = { id: `u-${users.length + 1}`, email: body.email, name: body.name };
    users.push(user);
    return { user };
  });
  const update = vi.fn(async (_object: string, data: any, options?: any) => {
    assertEngineUpdateDispatch(data, options);
    if (!options?.context?.isSystem) {
      for (const field of Object.keys(data)) if (opts.refuse?.[field]) throw opts.refuse[field];
    }
    Object.assign(users.find((u) => u.id === data.id) ?? {}, data);
    return {};
  });
  const insert = vi.fn(async () => ({}));
  const warn = vi.fn();
  const engine = {
    find: async (_object: string, q: any) => {
      const found = users.filter((u) => Object.entries(q?.where ?? {}).every(([k, v]) => {
        if (k.startsWith('$')) throw new Error(`fake engine: unsupported operator ${k}`);
        return u[k] === v;
      }));
      return typeof q?.limit === 'number' ? found.slice(0, q.limit) : found;
    },
    update,
    insert,
    registry: {
      getPackagedObjectOwner: () => ({ definition: { fields: { email: {}, name: {}, image: {}, locale: {}, role: {}, banned: {} } } }),
      getPackagedObjectBase: () => ({
        fields: Object.fromEntries(['email', 'name', 'banned', ...(opts.added ?? ['acme_badge', 'acme_lock'])].map((f) => [f, {}])),
      }),
    },
  };
  const resolveActorContext = vi.fn(async () => (opts.grant === 'unresolved' ? undefined : ACTOR_CTX));
  const deps = {
    getAuthApi: async () => ({ createUser }),
    getAuthContext: async () => ({ password: { config: { minPasswordLength: 8, maxPasswordLength: 128 } } }),
    getDataEngine: () => engine,
    phoneNumberEnabled: () => opts.phoneEnabled ?? false,
    emailServiceAvailable: () => true,
    smsInviteAvailable: () => false,
    sendInviteSms: async () => {},
    noteMustChangePasswordIssued: () => {},
    logger: { warn },
    ...(opts.grant === 'absent'
      ? {}
      : { createGrant: { resolveActorContext, runAtomically: async (run: () => Promise<unknown>) => run() } }),
  } as unknown as IdentityImportDeps;
  const run = async (body: Record<string, unknown>) => {
    const res = await runAdminImportUsers(deps, new Request('http://localhost/api/v1/auth/admin/import-users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passwordPolicy: 'none', format: 'json', ...body }),
    }), ACTOR);
    expect(res.status).toBe(200);
    return res.body.data as any;
  };
  /** The writes the import made under the administrator's own access. */
  const actorWrites = () => update.mock.calls.filter(([, , o]) => !o?.context?.isSystem);
  return { run, users, update, insert, warn, resolveActorContext, actorWrites };
}

describe('import-users: the fields a package adds', () => {
  it('saves them on new and existing users, in one strict write per row under the importer\'s own access', async () => {
    const m = makeDeps({ existing: [{ id: 'old', email: 'old@x.co', name: 'Old' }] });
    const data = await m.run({
      mode: 'upsert',
      rows: [
        { email: 'new@x.co', acme_badge: 'B1', acme_lock: 'L1' },
        { email: 'old@x.co', name: 'Renamed', acme_badge: 'B2' },
      ],
    });
    expect(m.actorWrites()).toEqual([
      ['sys_user', { id: 'u-2', acme_badge: 'B1', acme_lock: 'L1' }, { context: ACTOR_CTX, strictReadonlyWrites: true }],
      ['sys_user', { id: 'old', acme_badge: 'B2' }, { context: ACTOR_CTX, strictReadonlyWrites: true }],
    ]);
    // Never carried by a write under the system identity.
    for (const [, written, options] of m.update.mock.calls) {
      if (options?.context?.isSystem) expect(Object.keys(written)).not.toContain('acme_badge');
    }
    expect(data.rows.map((r: any) => r.addedFields)).toEqual([
      [{ field: 'acme_badge', outcome: 'saved' }, { field: 'acme_lock', outcome: 'saved' }],
      [{ field: 'acme_badge', outcome: 'saved' }],
    ]);
    expect(data.summary.addedFields).toEqual({ saved: 3, refused: 0 });
    expect(data.summary.ignoredColumns).toEqual([]);
  });

  it('a refused field is named with its code; the other fields and the user stay', async () => {
    const m = makeDeps({ refuse: { acme_lock: refusal('PERMISSION_DENIED', 403) } });
    const data = await m.run({ rows: [{ email: 'a@x.co', acme_badge: 'B', acme_lock: 'L' }] });
    expect(data.rows[0]).toMatchObject({
      ok: true,
      action: 'created',
      addedFields: [
        { field: 'acme_badge', outcome: 'saved' },
        { field: 'acme_lock', outcome: 'refused', code: 'PERMISSION_DENIED' },
      ],
      error: expect.stringContaining('acme_lock (PERMISSION_DENIED)'),
    });
    expect(data.rows[0].code).toBeUndefined();
    expect(m.users[0]).toMatchObject({ acme_badge: 'B' });
    expect(m.users[0]).not.toHaveProperty('acme_lock');
    expect(data.summary).toMatchObject({ created: 1, errors: 0, addedFields: { saved: 1, refused: 1 } });
    expect(m.warn).not.toHaveBeenCalled();
    const audit = m.insert.mock.calls.find((call: any[]) => call[0] === 'sys_audit_log') as any[] | undefined;
    expect(JSON.parse(audit![1].metadata).addedFields).toEqual({ saved: 1, refused: 1 });
  });

  it('an unexpected fault is reported on the row and logged', async () => {
    const m = makeDeps({ refuse: { acme_badge: new Error('driver down') } });
    const data = await m.run({ rows: [{ email: 'a@x.co', acme_badge: 'B' }] });
    expect(data.rows[0]).toMatchObject({ ok: true, addedFields: [{ field: 'acme_badge', outcome: 'refused', code: 'INTERNAL_ERROR' }] });
    expect(JSON.stringify(data)).not.toContain('driver down');
    expect(m.warn).toHaveBeenCalledWith(expect.stringContaining('driver down'));
  });

  it('a stale roll-up after the write is not a refusal: the value was saved', async () => {
    const m = makeDeps({ refuse: { acme_badge: Object.assign(new Error('stale'), { code: 'ERR_SUMMARY_RECOMPUTE' }) } });
    const data = await m.run({ rows: [{ email: 'a@x.co', acme_badge: 'B' }] });
    expect(data.rows[0].addedFields).toEqual([{ field: 'acme_badge', outcome: 'saved' }]);
  });

  it.each([
    ['absent', 'NOT_IMPLEMENTED'],
    ['unresolved', 'PERMISSION_DENIED'],
  ] as const)('with the importer\'s access %s the users land and every field is refused, never written as system', async (grant, code) => {
    const m = makeDeps({ grant });
    const data = await m.run({ rows: [{ email: 'a@x.co', acme_badge: 'B' }] });
    expect(data.rows[0]).toMatchObject({ ok: true, action: 'created', addedFields: [{ field: 'acme_badge', outcome: 'refused', code }] });
    expect(m.update).not.toHaveBeenCalled();
    expect(data.summary).toMatchObject({ created: 1, addedFields: { saved: 0, refused: 1 } });
  });

  it('two rows of one user are refused before either is written, so no value is saved', async () => {
    const m = makeDeps({ existing: [{ id: 'old', email: 'old@x.co' }] });
    const data = await m.run({
      mode: 'upsert', rows: [{ email: 'old@x.co', acme_badge: '1' }, { email: 'OLD@x.co', acme_badge: '2' }],
    });
    expect(data.rows.map((r: any) => r.code)).toEqual(['DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY']);
    expect(m.update).not.toHaveBeenCalled();
  });

  it('a file that names none, or only blank cells, reads no access and writes nothing', async () => {
    const m = makeDeps();
    const data = await m.run({ rows: [{ email: 'a@x.co', acme_badge: '  ' }, { email: 'b@x.co' }] });
    expect(m.resolveActorContext).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
    expect(data.rows.some((r: any) => 'addedFields' in r)).toBe(false);
    expect(data.summary.ignoredColumns).toEqual([]);
  });

  it('a dry run writes nothing and reports zeros', async () => {
    const m = makeDeps();
    const data = await m.run({ dryRun: true, rows: [{ email: 'a@x.co', acme_badge: 'B', bogus: 'x' }] });
    expect(m.update).not.toHaveBeenCalled();
    expect(m.resolveActorContext).not.toHaveBeenCalled();
    expect(data.summary).toMatchObject({
      addedFields: { saved: 0, refused: 0 }, ignoredColumns: [{ column: 'bogus', rows: 1 }],
    });
  });
});

describe('import-users: the columns nothing took', () => {
  it('names each with the rows it held a value on; a failed row and a blank cell do not count', async () => {
    const m = makeDeps({ existing: [{ id: 'old', email: 'old@x.co' }] });
    const data = await m.run({
      mode: 'upsert',
      rows: [
        { email: 'a@x.co', bogus: '1', banned: 'true', image: 'https://x.co/i.png' },
        { email: 'old@x.co', bogus: '2', banned: '', image: 'https://x.co/i.png' },
        { email: 'not an address', bogus: '3' },
      ],
    });
    // `image` is saved on an existing user and dropped on a new one.
    expect(data.summary.ignoredColumns).toEqual([
      { column: 'bogus', rows: 2 }, { column: 'banned', rows: 1 }, { column: 'image', rows: 1 },
    ]);
    expect(m.users.find((u) => u.id === 'old')).toMatchObject({ image: 'https://x.co/i.png' });
    expect(m.users.some((u) => 'banned' in u || 'bogus' in u)).toBe(false);
  });

  it('names the email of a user matched by phone, which an import never changes', async () => {
    const m = makeDeps({ phoneEnabled: true, existing: [{ id: 'old', email: 'old@x.co', phone_number: '+8613800000000' }] });
    const data = await m.run({
      mode: 'upsert', matchBy: 'phone', rows: [{ phone: '+8613800000000', email: 'other@x.co' }],
    });
    expect(data.rows[0]).toMatchObject({ ok: true, action: 'updated' });
    expect(m.users[0].email).toBe('old@x.co');
    expect(data.summary.ignoredColumns).toEqual([{ column: 'email', rows: 1 }]);
  });
});
