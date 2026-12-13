// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A reset's revocation reaches every live session that acts for the account.
 *
 * Driven against a real ObjectQL engine on SQLite (the identity objects
 * plugin-auth ships), through the two doors that run the revocation: the
 * operator's password reset (`os user set-password`) and the revocation the
 * administrator's forced reset runs. What each case reads is the
 * `sys_session` row itself: a revoked row carries `revoked_at` and an
 * `expires_at` in the past, which better-auth's session read refuses.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, ObjectQL } from '@objectstack/objectql';
import { SqlDriver, type SqlDriverConfig } from '@objectstack/driver-sql';
import { authIdentityObjects } from './manifest.js';
import { revokeSessionsAndApiKeys } from './forced-reset-revocation.js';
import { endOAuthGrants, GRANT_ROWS_PER_WRITE, storedOAuthGrants } from './password-reset-ends-added-access.js';
import { registerIdentityWriteGuard } from './identity-write-guard.js';
import { MAX_BULK_PER_ROW_HOOK_ROWS } from '@objectstack/spec/data';
import { setOperatorPassword } from './operator-password-reset.js';
// Vendor module paid at module load, never inside a clocked case.
import 'better-auth/crypto';

const SYS = { context: { isSystem: true } } as const;
const RESET = 'usr_reset';
const OTHER = 'usr_other';
const EMAIL = 'reset@revocation.example';
const NEW_PASSWORD = 'Operator!Chosen-Passw0rd-91';

const engines: ObjectQL[] = [];
afterEach(async () => {
  while (engines.length) {
    try { await engines.pop()?.destroy(); } catch { /* noop */ }
  }
});

async function rig(): Promise<ObjectQL> {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engines.push(engine);
  engine.registerApp({
    id: 'com.objectstack.qa.forced-reset-revocation',
    name: 'Forced reset revocation',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: authIdentityObjects,
  } as any);
  await engine.syncSchemas();
  // The hook roster a served deployment binds: plugin-auth's identity write guard registers a
  // `beforeDelete` on every object, so a predicate delete runs per-row hooks, and the engine refuses
  // one whole above its per-row ceiling (`MAX_BULK_PER_ROW_HOOK_ROWS`).
  registerIdentityWriteGuard(engine, { packageId: 'com.objectstack.plugin-auth.identity-write-guard' });
  for (const [id, email] of [[RESET, EMAIL], [OTHER, 'other@revocation.example']]) {
    await engine.insert('sys_user', { id, email, name: id, email_verified: true, banned: false }, SYS);
    await engine.insert('sys_account', { id: `acc_${id}`, user_id: id, account_id: email, provider_id: 'credential', password: 'x' }, SYS);
  }
  return engine;
}

async function session(engine: ObjectQL, id: string, row: Record<string, unknown>): Promise<void> {
  await engine.insert(
    'sys_session',
    { id, token: `tok_${id}`, expires_at: new Date(Date.now() + 3_600_000), ...row },
    SYS,
  );
}

async function revoked(engine: ObjectQL, id: string): Promise<boolean> {
  const row = ((await engine.find('sys_session', { where: { id }, ...SYS })) as any[])[0];
  return !!row?.revoked_at && new Date(row.expires_at).getTime() <= Date.now();
}

describe('a reset ends every session that acts for the account', () => {
  it("an operator password reset ends every session that acts for the account, those it opened acting as another account included", async () => {
    const engine = await rig();
    await session(engine, 'ses_own', { user_id: RESET });
    await session(engine, 'ses_opened_as_other', { user_id: OTHER, impersonated_by: RESET });
    await session(engine, 'ses_other_own', { user_id: OTHER });

    const outcome = await setOperatorPassword(engine as never, { email: EMAIL, password: NEW_PASSWORD });

    expect(outcome).toMatchObject({ outcome: 'set', userId: RESET, sessionsEnded: 2 });
    expect({
      own: await revoked(engine, 'ses_own'),
      openedAsOther: await revoked(engine, 'ses_opened_as_other'),
      otherAccountsOwn: await revoked(engine, 'ses_other_own'),
    }).toEqual({ own: true, openedAsOther: true, otherAccountsOwn: false });
  }, 30_000);

  it('the revocation reaches every live session of the account, however many rows it holds', async () => {
    const engine = await rig();
    const past = new Date(Date.now() - 86_400_000);
    for (let i = 0; i < 600; i += 1) {
      await session(engine, `ses_${String(i).padStart(4, '0')}`, { user_id: RESET, expires_at: past });
    }
    await session(engine, 'ses_live_last', { user_id: RESET });

    const outcome = await revokeSessionsAndApiKeys(engine as never, RESET);

    expect({ sessions: outcome.sessions, live: !(await revoked(engine, 'ses_live_last')) }).toEqual({ sessions: 1, live: false });
  }, 30_000);

  it('the revocation reaches every live session of the account while other writers delete its rows, and reports complete only then', async () => {
    const engine = await rig();
    for (const id of ['ses_a', 'ses_b', 'ses_c', 'ses_d', 'ses_e']) await session(engine, id, { user_id: RESET });
    // A sign-out deletes the account's lowest row after the first page is read and written.
    const find = engine.find.bind(engine);
    let reads = 0;
    const racing = Object.create(engine, {
      find: {
        value: async (object: string, query: any, opts?: any) => {
          if (object === 'sys_session' && query?.where?.user_id === RESET && ++reads === 2) {
            await engine.delete('sys_session', { where: { id: 'ses_a' }, ...SYS } as never);
          }
          return find(object, query, opts);
        },
      },
    });

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET, { pageSize: 2 });

    expect({
      live: (await Promise.all(['ses_b', 'ses_c', 'ses_d', 'ses_e'].map(async (id) => [id, !(await revoked(engine, id))])))
        .filter(([, live]) => live)
        .map(([id]) => id),
      reads: reads > 1,
    }).toEqual({ live: [], reads: true });
    expect(outcome).toMatchObject({ sessions: 5, failed: 0, complete: true });
  }, 30_000);
});

async function apiKey(engine: ObjectQL, id: string): Promise<void> {
  await engine.insert('sys_api_key', { id, name: id, key: `h_${id}`, prefix: 'p', user_id: RESET, revoked: false }, SYS);
}

async function link(engine: ObjectQL, id: string): Promise<void> {
  await engine.insert('sys_account', { id, user_id: RESET, account_id: id, provider_id: 'github' }, SYS);
}

async function liveKeys(engine: ObjectQL): Promise<string[]> {
  const rows = (await engine.find('sys_api_key', { where: { user_id: RESET }, ...SYS })) as any[];
  return rows.filter((row) => row.revoked !== true && row.revoked !== 1).map((row) => String(row.id)).sort();
}

async function links(engine: ObjectQL): Promise<string[]> {
  const rows = (await engine.find('sys_account', { where: { user_id: RESET }, ...SYS })) as any[];
  return rows.filter((row) => row.provider_id !== 'credential').map((row) => String(row.id)).sort();
}

async function liveSessions(engine: ObjectQL): Promise<string[]> {
  const rows = (await engine.find('sys_session', { where: { user_id: RESET }, ...SYS })) as any[];
  const live: string[] = [];
  for (const row of rows) if (!(await revoked(engine, String(row.id)))) live.push(String(row.id));
  return live.sort();
}

/** The engine, with `before` run once ahead of the first read of `object` that matches. */
function onFirstRead(engine: ObjectQL, object: string, before: () => Promise<void>): ObjectQL {
  const find = engine.find.bind(engine);
  let done = false;
  return Object.create(engine, {
    find: {
      value: async (name: string, query: any, opts?: any) => {
        if (name === object && !done) {
          done = true;
          await before();
        }
        return find(name, query, opts);
      },
    },
  });
}

describe('a forced reset ends every way back in before it ends sessions, without a row cap', () => {
  it('a forced reset ends every API key and every linked sign-in of the account, however many it holds', async () => {
    const engine = await rig();
    for (let i = 0; i < 5; i += 1) {
      await apiKey(engine, `key_${i}`);
      await link(engine, `lnk_${i}`);
    }

    // A page of two rows: five of each kind is more than any one read asks for.
    const outcome = await revokeSessionsAndApiKeys(engine as never, RESET, { pageSize: 2 });

    expect({ keys: await liveKeys(engine), links: await links(engine) }).toEqual({ keys: [], links: [] });
    expect(outcome).toMatchObject({ apiKeys: 5, signInAccounts: 5, failed: 0, complete: true });
  }, 30_000);

  it('a forced reset with no page option ends every API key and linked sign-in past one default page', async () => {
    const engine = await rig();
    // More rows of each kind than two default pages hold: past the first page, and more than the
    // revocation's later passes would reach a page at a time, so only a walk that pages ends them all.
    const rows = 1001;
    for (let i = 0; i < rows; i += 1) {
      const n = String(i).padStart(4, '0');
      await apiKey(engine, `key_${n}`);
      await link(engine, `lnk_${n}`);
    }

    const outcome = await revokeSessionsAndApiKeys(engine as never, RESET);

    expect({ keys: (await liveKeys(engine)).length, links: (await links(engine)).length }).toEqual({ keys: 0, links: 0 });
    expect(outcome).toMatchObject({ apiKeys: rows, signInAccounts: rows, failed: 0, complete: true });
  }, 60_000);

  it('a forced reset ends every way back in before it ends sessions', async () => {
    const engine = await rig();
    await link(engine, 'lnk_provider');
    await session(engine, 'ses_before', { user_id: RESET });
    const racing = onFirstRead(engine, 'sys_account', () => session(engine, 'ses_signed_in', { user_id: RESET }));

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    expect({ sessions: await liveSessions(engine), links: await links(engine) }).toEqual({ sessions: [], links: [] });
    expect(outcome).toMatchObject({ sessions: 2, signInAccounts: 1, complete: true });
  }, 30_000);

  it('a way back in added while a forced reset runs is ended before the reset reports complete', async () => {
    const engine = await rig();
    await session(engine, 'ses_live', { user_id: RESET });
    const racing = onFirstRead(engine, 'sys_session', async () => {
      await apiKey(engine, 'key_added');
      await link(engine, 'lnk_added');
    });

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    expect({ sessions: await liveSessions(engine), keys: await liveKeys(engine), links: await links(engine) })
      .toEqual({ sessions: [], keys: [], links: [] });
    expect(outcome).toMatchObject({ sessions: 1, apiKeys: 1, signInAccounts: 1, complete: true });
  }, 30_000);
});

/** The engine, with `before` run ahead of every read of `object` whose query `matches`. */
function onEveryRead(
  engine: ObjectQL,
  object: string,
  matches: (query: any) => boolean,
  before: () => Promise<void>,
): ObjectQL {
  const find = engine.find.bind(engine);
  return Object.create(engine, {
    find: {
      value: async (name: string, query: any, opts?: any) => {
        if (name === object && matches(query)) await before();
        return find(name, query, opts);
      },
    },
  });
}

/** The engine, with `after` run after every update of `object` that lands. */
function onUpdate(
  engine: ObjectQL,
  object: string,
  after: (doc: Record<string, any>, call: number) => Promise<void>,
): ObjectQL {
  const update = engine.update.bind(engine);
  let calls = 0;
  return Object.create(engine, {
    update: {
      value: async (name: string, doc: Record<string, any>, opts?: any) => {
        if (name !== object) return update(name, doc, opts);
        calls += 1;
        const result = await update(name, doc, opts);
        await after(doc, calls);
        return result;
      },
    },
  });
}

const ownSessionRead = (query: any): boolean => query?.where?.user_id === RESET;

describe('a forced reset settles only on a read of the ways in that ends nothing', () => {
  it('the revocation settles only on a read of the ways in taken after the last read of the sessions', async () => {
    const engine = await rig();
    let added = 0;
    const racing = onEveryRead(engine, 'sys_session', ownSessionRead, async () => {
      if (added === 0) await apiKey(engine, `key_${++added}`);
    });

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    expect({ added, keys: await liveKeys(engine) }).toEqual({ added: 1, keys: [] });
    expect(outcome).toMatchObject({ apiKeys: 1, failed: 0, complete: true });
  }, 30_000);

  it('a revocation that does not settle reports itself incomplete', async () => {
    const engine = await rig();
    let added = 0;
    const racing = onEveryRead(engine, 'sys_session', ownSessionRead, () => apiKey(engine, `key_${++added}`));

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    expect({ added, keys: await liveKeys(engine) }).toEqual({ added: 3, keys: ['key_3'] });
    expect(outcome).toMatchObject({ apiKeys: 2, failed: 0, complete: false });
  }, 30_000);

  it('a refusal a later read of the ways in lands is not counted', async () => {
    const engine = await rig();
    await apiKey(engine, 'key_refused_once');
    const update = engine.update.bind(engine);
    let refused = 0;
    const refusing = Object.create(engine, {
      update: {
        value: async (name: string, doc: Record<string, any>, opts?: any) => {
          if (name === 'sys_api_key' && refused === 0) {
            refused += 1;
            throw new Error('write refused');
          }
          return update(name, doc, opts);
        },
      },
    });

    const outcome = await revokeSessionsAndApiKeys(refusing as never, RESET);

    expect({ refused, keys: await liveKeys(engine) }).toEqual({ refused: 1, keys: [] });
    expect(outcome).toMatchObject({ apiKeys: 1, failed: 0, complete: true });
  }, 30_000);

  it('a row the revocation ended that a later read answers live is a failure, counted once', async () => {
    const engine = await rig();
    await apiKey(engine, 'key_restored');
    let linked = 0;
    const restoring = onUpdate(engine, 'sys_api_key', async (doc) => {
      await engine.update('sys_api_key', { id: doc.id, revoked: false }, SYS);
    });
    const racing = onEveryRead(restoring, 'sys_session', ownSessionRead, async () => {
      if (linked === 0) await link(engine, `lnk_${++linked}`);
    });

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    expect({ linked, keys: await liveKeys(engine), links: await links(engine) })
      .toEqual({ linked: 1, keys: ['key_restored'], links: [] });
    expect(outcome).toMatchObject({ apiKeys: 1, signInAccounts: 1, failed: 1, complete: false });
  }, 30_000);

  it('a link the revocation deleted that a later read still answers is a failure, counted once', async () => {
    const engine = await rig();
    await link(engine, 'lnk_kept');
    const remove = engine.delete.bind(engine);
    // A delete hook keeps the account's link: the delete answers, the row stays.
    const keeping = Object.create(engine, {
      delete: {
        value: async (name: string, options?: any) => (name === 'sys_account' ? true : remove(name, options)),
      },
    });

    const outcome = await revokeSessionsAndApiKeys(keeping as never, RESET);

    expect(await links(engine)).toEqual(['lnk_kept']);
    expect(outcome).toMatchObject({ signInAccounts: 1, failed: 1, complete: false });
  }, 30_000);

  it('a session the revocation ended that a later read answers live is a failure, counted once', async () => {
    const engine = await rig();
    await session(engine, 'ses_restored', { user_id: RESET });
    let added = 0;
    const restoring = onUpdate(engine, 'sys_session', async (doc) => {
      await engine.update('sys_session', { id: doc.id, revoked_at: null, expires_at: new Date(Date.now() + 3_600_000) }, SYS);
    });
    // A key added while the sessions are first read: the ways in end it, so the sessions are read again.
    const racing = onEveryRead(restoring, 'sys_session', ownSessionRead, async () => {
      if (added === 0) await apiKey(engine, `key_${++added}`);
    });

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    expect({ added, sessions: await liveSessions(engine), keys: await liveKeys(engine) })
      .toEqual({ added: 1, sessions: ['ses_restored'], keys: [] });
    expect(outcome).toMatchObject({ sessions: 1, apiKeys: 1, failed: 1, complete: false });
  }, 30_000);
});

async function deviceCodes(engine: ObjectQL, from: number, count: number, prefix = 'dc_'): Promise<void> {
  const expiresAt = new Date(Date.now() + 600_000);
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${from + i}`,
    device_code: `device_${prefix}${from + i}`,
    user_code: `user_${prefix}${from + i}`,
    user_id: RESET,
    status: 'approved',
    expires_at: expiresAt,
  }));
  for (let i = 0; i < rows.length; i += 5_000) {
    const outcomes = await engine.insertMany('sys_device_code', rows.slice(i, i + 5_000), SYS as never);
    expect(outcomes.filter((o) => !o.ok)).toEqual([]);
  }
}

async function heldDeviceCodes(engine: ObjectQL): Promise<number> {
  return engine.count('sys_device_code', { where: { user_id: RESET } } as never, SYS as never);
}

describe("no grant store's size decides a reset's outcome, and no failed store stops the next", () => {
  // The rig binds plugin-auth's identity write guard, as a served deployment does: a delete that
  // matches more rows than the engine's per-row ceiling is refused whole.
  const AT_THE_CEILING = MAX_BULK_PER_ROW_HOOK_ROWS;
  const PAST_THE_CEILING = MAX_BULK_PER_ROW_HOOK_ROWS + 1;
  // The old read bound: 100 reads of 500 rows, a pass. One row past one pass's worth.
  const PAST_ONE_PASS = 100 * 500 + 1;
  // A forced reset reads the ways in up to three times: one row past two bounded passes' worth, so
  // the third pass still ends a row and, under a read bound, the revocation never settles.
  const PAST_THE_FORCED_PASSES = 2 * 100 * 500 + 1;

  for (const size of [AT_THE_CEILING, PAST_THE_CEILING, PAST_ONE_PASS]) {
    it(`the grant arm every reset shares ends a store of ${size} rows whole, under the delete hooks a served deployment binds`, async () => {
      const engine = await rig();
      await deviceCodes(engine, 0, size);

      const ended = await endOAuthGrants(storedOAuthGrants(engine as never), RESET);

      expect({ held: await heldDeviceCodes(engine), ended }).toEqual({
        held: 0,
        ended: { authorizedApps: 0, oauthTokens: 0, deviceCodes: size },
      });
    }, 120_000);
  }

  for (const size of [AT_THE_CEILING, PAST_THE_CEILING, PAST_THE_FORCED_PASSES]) {
    it(`a forced reset ends a grant store of ${size} rows whole and reports complete, under the delete hooks a served deployment binds`, async () => {
      const engine = await rig();
      await deviceCodes(engine, 0, size);
      expect(await heldDeviceCodes(engine)).toBe(size);

      const outcome = await revokeSessionsAndApiKeys(engine as never, RESET);

      expect(await heldDeviceCodes(engine)).toBe(0);
      expect(outcome).toMatchObject({ failed: 0, complete: true });
    }, 240_000);
  }

  it('a row a delete hook refuses keeps the chunk it is in; the other chunks end, and the store reports not ended', async () => {
    const engine = await rig();
    await deviceCodes(engine, 0, PAST_THE_CEILING);
    const kept = 'dc_7';
    engine.registerHook('beforeDelete', async (ctx: any) => {
      const ids: unknown = ctx.input?.where?.id?.$in ?? ctx.input?.id;
      if (ctx.object === 'sys_device_code' && (ids === kept || (Array.isArray(ids) && ids.includes(kept)))) {
        throw new Error('this device sign-in is kept');
      }
    }, { packageId: 'test.keeps-one-device-code' });
    const ended = { authorizedApps: 0, oauthTokens: 0, deviceCodes: 0 };

    await expect(endOAuthGrants(storedOAuthGrants(engine as never), RESET, ended)).rejects.toThrow(/this device sign-in is kept/);

    // One chunk is kept whole, kept row included; every other chunk's delete landed and counted.
    expect({ held: await heldDeviceCodes(engine), ended: ended.deviceCodes, keptHeld: (await engine.find('sys_device_code', { where: { id: kept }, ...SYS })).length })
      .toEqual({ held: GRANT_ROWS_PER_WRITE, ended: PAST_THE_CEILING - GRANT_ROWS_PER_WRITE, keptHeld: 1 });
  }, 120_000);

  it('a grant store that keeps growing while the reset ends it reports incomplete, and the reset returns', async () => {
    const engine = await rig();
    let added = 0;
    // An adder that never stops: a row lands ahead of every read of the account's device sign-ins.
    const racing = onEveryRead(engine, 'sys_device_code', (query) => query?.where?.user_id === RESET, async () => {
      added += 1;
      await deviceCodes(engine, added, 1);
    });

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    // At most two reads of the store a pass (the snapshot's one page, the closing read), three passes.
    expect({ added: added <= 6, held: await heldDeviceCodes(engine) }).toEqual({ added: true, held: 1 });
    expect(outcome).toMatchObject({ failed: 1, complete: false });
  }, 60_000);

  it('a grant store that grows a full page ahead of every read: the walk stops at the count, and the store reports not ended', async () => {
    const engine = await rig();
    await deviceCodes(engine, 0, GRANT_ROWS_PER_WRITE);
    let reads = 0;
    // Ahead of every read of the account's rows, a full page of rows whose ids sort after every id
    // already there: a walk that followed the store would never reach a short page.
    const racing = onEveryRead(engine, 'sys_device_code', (query) => query?.where?.user_id === RESET, async () => {
      reads += 1;
      if (reads <= 20) await deviceCodes(engine, reads * GRANT_ROWS_PER_WRITE, GRANT_ROWS_PER_WRITE, 'zz_');
    });
    const ended = { authorizedApps: 0, oauthTokens: 0, deviceCodes: 0 };

    await expect(endOAuthGrants(storedOAuthGrants(racing as never), RESET, ended)).rejects.toThrow(/still read after they were deleted/);

    // One read takes the snapshot (as many ids as the count answered), one closing read finds the growth.
    expect({ reads, ended: ended.deviceCodes }).toEqual({ reads: 2, ended: GRANT_ROWS_PER_WRITE });
  }, 120_000);

  it('a grant store that fails does not stop the stores after it', async () => {
    const engine = await rig();
    // A refresh token the refusing store holds, and device sign-ins in the store after it.
    await engine.insert(
      'sys_oauth_refresh_token',
      { id: 'rt_held', token: 'refresh-held', client_id: 'assistant', user_id: RESET, scopes: JSON.stringify(['openid']), expires_at: new Date(Date.now() + 600_000) },
      SYS,
    );
    await deviceCodes(engine, 0, 3);
    const remove = engine.delete.bind(engine);
    const refusing = Object.create(engine, {
      delete: {
        value: async (name: string, options?: any) => {
          if (name === 'sys_oauth_refresh_token') throw new Error('the refresh token store refused the delete');
          return remove(name, options);
        },
      },
    });

    const outcome = await revokeSessionsAndApiKeys(refusing as never, RESET);

    expect({ refreshTokens: (await engine.find('sys_oauth_refresh_token', { where: { user_id: RESET }, ...SYS })).length, deviceCodes: await heldDeviceCodes(engine) })
      .toEqual({ refreshTokens: 1, deviceCodes: 0 });
    expect(outcome).toMatchObject({ failed: 1, complete: false });
  }, 30_000);
});

/** A grant store with no count and no delete by id: rows by offset, deleted one at a time; `beforeRead` runs ahead of every read. */
function rowByRowStore(count: number, beforeRead: (rows: Array<{ id: string; userId: string }>) => void = () => {}) {
  const rows = Array.from({ length: count }, (_, i) => ({ id: `dc_${String(i).padStart(6, '0')}`, userId: RESET }));
  let reads = 0;
  const store = {
    async findMany({ where, limit, offset }: { where: Array<{ field: string; value: unknown }>; limit?: number; offset?: number }) {
      reads += 1;
      beforeRead(rows);
      const mine = rows.filter((row) => row.userId === where[0]?.value);
      return mine.slice(offset ?? 0, (offset ?? 0) + (limit ?? mine.length));
    },
    async delete({ where }: { where: Array<{ field: string; value: unknown }> }) {
      const at = rows.findIndex((row) => row.id === where[0]?.value);
      if (at >= 0) rows.splice(at, 1);
    },
  };
  const onlyDevices = { store, mounted: (plugin: string) => plugin === 'device-authorization' };
  return { grants: onlyDevices, rows, reads: () => reads };
}

describe('a grant store that cannot count and delete by id ends nothing: holding a row of the account, it fails', () => {
  it('a store with no count and no delete by id that holds none of the account\'s rows ends with nothing to end', async () => {
    const empty = rowByRowStore(0);

    const ended = await endOAuthGrants(empty.grants, RESET);

    expect({ deviceCodes: ended.deviceCodes, reads: empty.reads() }).toEqual({ deviceCodes: 0, reads: 1 });
  });

  it('a store with no count and no delete by id that holds the account\'s rows fails on one read, however many it holds', async () => {
    const held = rowByRowStore(100 * 500 + 1);

    await expect(endOAuthGrants(held.grants, RESET)).rejects.toThrow(/cannot count and delete the account's rows by id/);
    expect({ left: held.rows.length, reads: held.reads() }).toEqual({ left: 100 * 500 + 1, reads: 1 });
  });

  it('a store with no count and no delete by id that grows a full page on every read fails without walking it', async () => {
    const growing = rowByRowStore(500, (rows) => {
      // A walk of the store would never end: stop it here, so a walk fails this case instead of hanging it.
      if (rows.length >= 500 * 50) throw new Error('the store was walked while it grew');
      const from = rows.length;
      for (let i = 0; i < 500; i += 1) rows.push({ id: `dc_added_${String(from + i).padStart(6, '0')}`, userId: RESET });
    });

    await expect(endOAuthGrants(growing.grants, RESET)).rejects.toThrow(/cannot count and delete the account's rows by id/);
    expect(growing.reads()).toBe(1);
  });
});

describe("one chunk of a grant store's delete fits every SQL dialect the engine serves", () => {
  // Compiles a predicate on the SQL driver of a dialect offline, through the driver's own filter
  // compiler (which refuses a SQL Server `$in` list past that server's request ceiling).
  class CompileProbe extends SqlDriver {
    constructor(config: Record<string, unknown>) {
      super({ ...config, schemaMode: 'external' } as unknown as SqlDriverConfig);
      this.registerExternalObject({
        name: 'sys_device_code',
        fields: { user_id: { type: 'text' } },
        external: { remoteName: 'sys_device_code' },
      } as never);
    }
    compileWhere(where: unknown): { sql: string; bindings: readonly unknown[] } {
      const builder = this.getKnex()('sys_device_code');
      this.applyFilters(builder, where);
      const native = builder.toSQL().toNative();
      return { sql: native.sql, bindings: native.bindings };
    }
  }
  // The lowest per-request parameter ceiling of the served dialects: SQL Server's.
  const MSSQL_REQUEST_PARAMETERS = 2_100;

  /** The `where` the grant arm hands the engine for one delete of a full chunk. */
  async function oneChunkDelete(): Promise<unknown> {
    const held: Array<Record<string, unknown>> = [];
    for (let i = 0; i <= GRANT_ROWS_PER_WRITE; i += 1) held.push({ id: `dc_${String(i).padStart(6, '0')}`, user_id: RESET });
    const deletes: unknown[] = [];
    const engine = {
      async count() { return held.length; },
      async find(_object: string, query: any) {
        const where: Record<string, unknown> = query?.where ?? {};
        // Equality on a field, or a string key past `$gt`: the two clauses the grant arm reads by.
        const rows = held.filter((row) => Object.entries(where).every(([field, test]) => {
          if (field.startsWith('$')) throw new Error(`this double reads no ${field} combinator`);
          const after = (test as { $gt?: unknown } | null)?.$gt;
          const value = row[field];
          return typeof after === 'string' ? typeof value === 'string' && value > after : value === test;
        }));
        return typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
      },
      async delete(_object: string, options: any) {
        assertEngineDeleteDispatch(options);
        deletes.push(options.where);
        return held.splice(0, (options.where.id.$in as string[]).length).length;
      },
    };
    await endOAuthGrants({ ...storedOAuthGrants(engine as never), mounted: (plugin) => plugin === 'device-authorization' }, RESET);
    expect(deletes).toHaveLength(2);
    return deletes[0];
  }

  it('the chunk sits inside the per-row hook ceiling', () => {
    expect(GRANT_ROWS_PER_WRITE).toBeLessThanOrEqual(MAX_BULK_PER_ROW_HOOK_ROWS);
  });

  it('SQL Server compiles the delete predicate of a full chunk, the account and every id bound, within its request ceiling', async () => {
    const where = await oneChunkDelete();
    expect(where).toMatchObject({ user_id: RESET, id: { $in: expect.any(Array) } });

    const { sql, bindings } = new CompileProbe({ client: 'mssql', connection: {} }).compileWhere(where);

    expect(sql).toMatch(/\[user_id\] = @p0 and \[id\] in \(/);
    expect(bindings).toHaveLength(GRANT_ROWS_PER_WRITE + 1);
    expect(bindings.length).toBeLessThanOrEqual(MSSQL_REQUEST_PARAMETERS);
  });
});
