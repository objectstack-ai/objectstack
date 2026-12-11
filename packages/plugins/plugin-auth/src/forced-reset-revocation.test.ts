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

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET, { maxRowScan: 2 });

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
    const outcome = await revokeSessionsAndApiKeys(engine as never, RESET, { maxRowScan: 2 });

    expect({ keys: await liveKeys(engine), links: await links(engine) }).toEqual({ keys: [], links: [] });
    expect(outcome).toMatchObject({ apiKeys: 5, signInAccounts: 5, failed: 0, complete: true });
  }, 30_000);

  it('a forced reset ends every way back in before it ends sessions, so a sign-in between its steps leaves nothing alive', async () => {
    const engine = await rig();
    await link(engine, 'lnk_provider');
    await session(engine, 'ses_before', { user_id: RESET });
    // A sign-in through a linked provider lands as the linked sign-ins are read.
    const racing = onFirstRead(engine, 'sys_account', () => session(engine, 'ses_signed_in', { user_id: RESET }));

    const outcome = await revokeSessionsAndApiKeys(racing as never, RESET);

    expect({ sessions: await liveSessions(engine), links: await links(engine) }).toEqual({ sessions: [], links: [] });
    expect(outcome).toMatchObject({ sessions: 2, signInAccounts: 1, complete: true });
  }, 30_000);

  it('a way back in added while a forced reset runs is ended before the reset reports complete', async () => {
    const engine = await rig();
    await session(engine, 'ses_live', { user_id: RESET });
    // A live session adds a key and a linked sign-in as the sessions are read.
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
