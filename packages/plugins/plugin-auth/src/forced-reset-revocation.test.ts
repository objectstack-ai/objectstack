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
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { authIdentityObjects } from './manifest.js';
import { revokeSessionsAndApiKeys } from './forced-reset-revocation.js';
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

  it('a grant store that answers rows on every read is read a bounded number of times', async () => {
    const engine = await rig();
    let added = 0;
    const racing = onEveryRead(engine, 'sys_device_code', (query) => query?.where?.user_id === RESET, async () => {
      if (added === 1_000) return;
      added += 1;
      await engine.insert(
        'sys_device_code',
        {
          id: `dc_${added}`,
          device_code: `device_${added}`,
          user_code: `user_${added}`,
          user_id: RESET,
          status: 'approved',
          expires_at: new Date(Date.now() + 600_000),
        },
        SYS,
      );
    });

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    expect({ added: added < 1_000, outcome }).toMatchObject({ added: true, outcome: { failed: 1, complete: false } });
  }, 60_000);
});
