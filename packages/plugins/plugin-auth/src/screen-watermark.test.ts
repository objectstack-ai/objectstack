// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The screen watermark's text on `GET /auth/get-session`: who it names, and
// that it is there only while the registered service says so. The door cases run
// the real better-auth session read.

import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import type { IScreenWatermarkService } from '@objectstack/spec/contracts';
import { SessionSchema } from '@objectstack/spec/api';
import { AuthManager } from './auth-manager';
import { createMemoryEngine } from './impersonation-bearer-rotation.test';
import { inviteForAudienceGate } from './audience-gate-test-support';
import { memoizeScrypt } from './__tests__/scrypt-memo.testkit';
import { maskPhoneNumber, resolveScreenWatermark, resolveWatermarkPerson, screenWatermarkIdentity } from './screen-watermark';
// better-auth's first module load is paid at module load, not inside a clocked case.
import 'better-auth';
import 'better-auth/api';
import 'better-auth/plugins';
import 'better-auth/plugins/bearer';
import '@better-auth/oauth-provider';
import '@better-auth/core/context';
import '@better-auth/core/error';
import 'better-auth/plugins/admin';

const scrypt = memoizeScrypt();
afterAll(scrypt.restore);

const ID = 'usr_0123456789abcdef';

describe('screenWatermarkIdentity', () => {
  it('names a person by their email', () => {
    expect(screenWatermarkIdentity({ id: ID, name: '王敏', email: 'wang.min@example.com', phone_number: '+8613812345678' }))
      .toEqual({ name: '王敏', account: 'wang.min@example.com' });
  });

  it('names a person without a real email by their starred phone number, never by the generated address', () => {
    expect(screenWatermarkIdentity({
      id: ID, name: '王敏', email: 'u-1f2e@placeholder.invalid', phone_number: '+8613812345678',
    })).toEqual({ name: '王敏', account: '138****5678' });
  });

  it.each(['+8613812345678', '13812345678', '138 1234 5678'])(
    'does not print the number in full when the account is named by it (%s)',
    (name) => {
      expect(screenWatermarkIdentity({ id: ID, name, email: null, phone_number: '+8613812345678' }))
        .toEqual({ account: '138****5678' });
    },
  );

  it('falls back to the end of the user id, so a mark can always be traced', () => {
    expect(screenWatermarkIdentity({ id: ID, name: 'Kiosk', email: 'x@placeholder.invalid' }))
      .toEqual({ name: 'Kiosk', account: '89abcdef' });
  });

  it('prints a name that is the account once', () => {
    expect(screenWatermarkIdentity({ id: ID, name: 'a@example.com', email: 'a@example.com' }))
      .toEqual({ account: 'a@example.com' });
  });
});

describe('maskPhoneNumber', () => {
  it.each([
    ['+8613812345678', '138****5678'],
    ['8613812345678', '138****5678'],
    ['13812345678', '138****5678'],
    ['+1 415 555 0123', '+141****0123'],
    ['+4512345678', '+451****5678'],
    ['20123456', '20****3456'],
    ['12345', '****45'],
  ])('%s reads %s', (phone, masked) => {
    expect(maskPhoneNumber(phone)).toBe(masked);
  });
});

describe('resolveScreenWatermark', () => {
  const user = { id: ID, name: 'Ada', email: 'ada@example.com' };
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it('reads nothing where no service is registered', async () => {
    const findOne = vi.fn();
    expect(await resolveScreenWatermark({ source: () => undefined, engine: { findOne }, user, session: {} })).toBeUndefined();
    expect(await resolveScreenWatermark({ source: undefined, engine: { findOne }, user, session: {} })).toBeUndefined();
    expect(findOne).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('shows no mark, and says so, when the switch cannot be read', async () => {
    const source = () => ({ isShown: async () => { throw new Error('settings are down'); } });
    expect(await resolveScreenWatermark({ source, engine: undefined, user, session: {} })).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('still marks a person whose row cannot be read, from the session', async () => {
    const source = () => ({ isShown: async () => true });
    const engine = { findOne: async () => { throw new Error('gone'); } };
    expect(await resolveScreenWatermark({ source, engine, user, session: {} }))
      .toEqual({ name: 'Ada', account: 'ada@example.com' });
    // Never the impersonated person's name in the administrator's place.
    expect(await resolveScreenWatermark({ source, engine, user, session: { impersonatedBy: 'usr_admin_00000001' } }))
      .toEqual({ account: '00000001' });
  });
});

describe('resolveWatermarkPerson (#46319: the person on a downloaded copy)', () => {
  it('reads the person, and the administrator in an impersonation, with no switch to ask', async () => {
    const rows: Record<string, unknown> = {
      [ID]: { id: ID, name: 'Ada', email: 'ada@example.com' },
      usr_admin_1: { id: 'usr_admin_1', name: '李总', email: 'boss@example.com' },
    };
    const engine = { findOne: async (_object: string, query: any) => rows[query.where.id] };
    // The door knows an id only; the name comes from the row.
    expect(await resolveWatermarkPerson({ engine, user: { id: ID } })).toEqual({ name: 'Ada', account: 'ada@example.com' });
    expect(await resolveWatermarkPerson({ engine, user: { id: ID }, impersonatedBy: 'usr_admin_1' }))
      .toEqual({ name: '李总', account: 'boss@example.com' });
  });
});

describe('GET /auth/get-session', () => {
  const BASE = 'http://localhost:3000/api/v1/auth';
  const PASSWORD = 'S3cure!Passw0rd-watermark';
  const EMAIL = 'member@example.com';

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const post = (manager: AuthManager, path: string, body: unknown) => manager.handleRequest(new Request(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));

  async function arrange() {
    const engine: any = createMemoryEngine();
    const manager = new AuthManager({
      secret: 'test-secret-at-least-32-chars-long!!', baseUrl: 'http://localhost:3000', dataEngine: engine,
      // The field an impersonation puts on the session is the `admin` plugin's.
      plugins: { admin: true },
    } as any);
    const invitationId = await inviteForAudienceGate(manager, EMAIL);
    await post(manager, '/sign-up/email', { email: EMAIL, password: PASSWORD, name: 'Org Member', invitationId });
    const row = (engine.tables.get('sys_user') as any[]).find((r) => r.email === EMAIL);
    await engine.insert('sys_organization', { id: 'org_a', name: 'A', slug: 'a' });
    await engine.insert('sys_member', { organization_id: 'org_a', user_id: row.id, role: 'member' });
    const bearer = (await post(manager, '/sign-in/email', { email: EMAIL, password: PASSWORD })).headers.get('set-auth-token');
    const headers = { authorization: `Bearer ${bearer}` };
    const read = async () => (await manager.handleRequest(new Request(`${BASE}/get-session`, { headers }))).json();
    return { engine, manager, row, headers, read };
  }

  it('carries the mark only while the service says so, asked for the session\'s organization', async () => {
    const { manager, read } = await arrange();
    expect((await read()).session).not.toHaveProperty('screenWatermark');

    let on = true;
    const isShown = vi.fn<IScreenWatermarkService['isShown']>(async () => on);
    manager.setScreenWatermarkSource(() => ({ isShown }));
    const body = await read();
    expect(body.session.screenWatermark).toEqual({ name: 'Org Member', account: EMAIL });
    expect(SessionSchema.shape.screenWatermark.parse(body.session.screenWatermark)).toEqual(body.session.screenWatermark);
    expect(isShown).toHaveBeenCalledWith({ organizationId: 'org_a' });

    on = false;
    expect((await read()).session).not.toHaveProperty('screenWatermark');
  });

  it('names the administrator in an impersonation session', async () => {
    const { engine, manager, row, read } = await arrange();
    manager.setScreenWatermarkSource(() => ({ isShown: async () => true }));
    await engine.insert('sys_user', {
      id: 'usr_admin_1', name: '李总', email: 'u-9@placeholder.invalid', phone_number: '+8613900001111',
    });
    const session = (engine.tables.get('sys_session') as any[]).filter((r) => r.user_id === row.id).at(-1);
    await engine.update('sys_session', { id: session.id, impersonated_by: 'usr_admin_1' });
    const body = await read();
    expect(body.user.id).toBe(row.id);
    expect(body.session.screenWatermark).toEqual({ name: '李总', account: '139****1111' });
  });

  it('asks nothing for an in-process session read', async () => {
    const { manager, headers } = await arrange();
    const isShown = vi.fn(async () => true);
    manager.setScreenWatermarkSource(() => ({ isShown }));
    const auth: any = await manager.getAuthInstance();
    const read = await auth.api.getSession({ headers: new Headers(headers) });
    expect(read.user.email).toBe(EMAIL);
    expect(isShown).not.toHaveBeenCalled();
  });
});
