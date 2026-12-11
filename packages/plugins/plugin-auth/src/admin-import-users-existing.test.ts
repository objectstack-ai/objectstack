// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// import-users: a row whose user already exists reads `USER_ALREADY_EXISTS` on
// its match field alike on the dry run and on the import, so the Console can
// say so in the reader's language, and the dry run no longer counts it valid.
import { describe, it, expect, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
import { runAdminImportUsers, type IdentityImportDeps } from './admin-import-users.js';
import { asDuplicateUserRefusal, refuseExistingUsersOnDryRun } from './admin-import-users-existing.js';
import type { AdminActor } from './admin-user-endpoints.js';

const ACTOR: AdminActor = { id: 'admin-1', email: 'admin@example.com' };

function request(body: unknown): Request {
  return new Request('http://localhost/api/v1/auth/admin/import-users', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** better-auth's admin `createUser` refusal of a held email: its code rides `body`. */
function vendorDuplicate(): Error {
  return Object.assign(new Error('User already exists. Use another email.'), {
    status: 'BAD_REQUEST',
    statusCode: 400,
    body: { code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', message: 'User already exists. Use another email.' },
  });
}

function deps(existing: Array<Record<string, string>>) {
  let nextId = 1;
  const createUser = vi.fn(async ({ body }: any) => {
    if (existing.some((u) => u.email === body.email)) throw vendorDuplicate();
    return { user: { id: `u-${nextId++}`, email: body.email, name: body.name } };
  });
  const find = vi.fn(async (_obj: string, q: any) => {
    const where = q?.where ?? {};
    return existing.filter((u) => Object.entries(where).every(([k, v]: [string, any]) => {
      if (k.startsWith('$')) throw new Error(`fake engine: unsupported combinator ${k}`);
      return v && typeof v === 'object' && Array.isArray(v.$in) ? v.$in.includes(u[k]) : u[k] === v;
    }));
  });
  const d: IdentityImportDeps = {
    getAuthApi: async () => ({ createUser, requestPasswordReset: vi.fn(async () => ({ status: true })) }),
    getAuthContext: async () => ({ password: { config: { minPasswordLength: 8, maxPasswordLength: 128 } } }),
    getDataEngine: () => ({
      find,
      update: vi.fn(async (_obj: string, data: any, options?: any) => { assertEngineUpdateDispatch(data, options); return {}; }),
      insert: vi.fn(async () => ({})),
    }),
    phoneNumberEnabled: () => false,
    emailServiceAvailable: () => true,
    smsInviteAvailable: () => false,
    sendInviteSms: vi.fn(async () => {}),
    noteMustChangePasswordIssued: vi.fn(),
    logger: { warn: vi.fn() },
  };
  return { d, createUser, find };
}

const ROWS = [
  { email: 'taken@example.com', name: 'Taken' },
  { email: 'not-an-email', name: 'Bad' },
  { email: 'fresh@example.com', name: 'Fresh' },
];

async function importRows(dryRun: boolean, mode?: 'insert' | 'upsert') {
  const m = deps([{ id: 'u-old', email: 'taken@example.com' }]);
  const res = await runAdminImportUsers(
    m.d,
    request({ format: 'json', passwordPolicy: 'temporary', dryRun, rows: ROWS, ...(mode ? { mode } : {}) }),
    ACTOR,
  );
  const data = res.body.data as any;
  return { m, rows: data.rows as any[], summary: data.summary };
}

describe('import-users — a user that already exists', () => {
  it('the dry run refuses the row with USER_ALREADY_EXISTS on email and counts it as an error', async () => {
    const { m, rows, summary } = await importRows(true);
    expect(rows[0]).toMatchObject({ row: 1, ok: false, action: 'failed', code: 'USER_ALREADY_EXISTS', field: 'email' });
    expect(rows[1]).toMatchObject({ row: 2, ok: false, code: 'INVALID_EMAIL' });
    expect(rows[2]).toMatchObject({ row: 3, ok: true });
    expect(summary.errors).toBe(2);
    expect(m.createUser).not.toHaveBeenCalled();
  });

  it('the import refuses the same row with the same code and field', async () => {
    const { rows, summary } = await importRows(false);
    expect(rows[0]).toMatchObject({ row: 1, ok: false, action: 'failed', code: 'USER_ALREADY_EXISTS', field: 'email' });
    expect(rows[0].error).not.toMatch(/Use another email/);
    expect(rows[2]).toMatchObject({ row: 3, ok: true, action: 'created' });
    expect(summary.errors).toBe(2);
  });

  it('a dry upsert still matches the existing user instead of refusing it', async () => {
    const { rows } = await importRows(true, 'upsert');
    expect(rows[0].code).not.toBe('USER_ALREADY_EXISTS');
    expect(rows[0].ok).toBe(true);
  });
});

describe('refuseExistingUsersOnDryRun', () => {
  it('reads each match key once, in one $in read, and narrows the rows in step', async () => {
    const find = vi.fn(async () => [{ email: 'b@x.co' }]);
    const validRows = [{ email: 'a@x.co' }, { email: 'b@x.co' }, { email: 'c@x.co' }];
    const validIndex = [0, 2, 3];
    const results: any[] = new Array(4);
    await refuseExistingUsersOnDryRun({ engine: { find }, context: {}, field: 'email', validRows, validIndex, results });
    expect(find).toHaveBeenCalledTimes(1);
    expect((find.mock.calls[0] as any[])[1].where).toEqual({ email: { $in: ['a@x.co', 'b@x.co', 'c@x.co'] } });
    expect(validRows).toEqual([{ email: 'a@x.co' }, { email: 'c@x.co' }]);
    expect(validIndex).toEqual([0, 3]);
    expect(results[2]).toMatchObject({ row: 3, code: 'USER_ALREADY_EXISTS', field: 'email' });
  });

  it('names phone_number under a phone match', async () => {
    const results: any[] = new Array(1);
    await refuseExistingUsersOnDryRun({
      engine: { find: async () => [{ phone_number: '+8613800000000' }] }, context: {}, field: 'phone_number',
      validRows: [{ phone_number: '+8613800000000' }], validIndex: [0], results,
    });
    expect(results[0]).toMatchObject({ code: 'USER_ALREADY_EXISTS', field: 'phone_number' });
  });
});

describe('asDuplicateUserRefusal', () => {
  it('passes any other error through unchanged', () => {
    const other = Object.assign(new Error('nope'), { body: { code: 'PASSWORD_TOO_SHORT' } });
    expect(asDuplicateUserRefusal(other)).toBe(other);
  });
});
