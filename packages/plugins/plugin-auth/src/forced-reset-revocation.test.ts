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
    // A sign-out deletes the account's lowest row between the first and the second page read.
    const find = engine.find.bind(engine);
    let reads = 0;
    const racing = Object.create(engine, {
      find: {
        value: async (object: string, query: any, opts?: any) => {
          const answer = await find(object, query, opts);
          if (object === 'sys_session' && query?.where?.user_id === RESET && ++reads === 1) {
            await engine.delete('sys_session', { where: { id: 'ses_a' }, ...SYS } as never);
          }
          return answer;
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
