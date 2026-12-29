// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A refusal at the seven account doors carries a sentence in the request's
 * language, beside an unchanged status, `code` and `message`.
 *
 * `ANSWERS` is this suite's own list of what each door can answer, written out
 * rather than read from the table under test, so a code dropped from the table,
 * or a sentence missing in one language, turns it red.
 */

import '@objectstack/core/egress';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { ACCOUNT_REFUSALS_BY_DOOR, accountRefusalResponseInWords } from './account-refusal-words.js';
import { runAdminCreateUser, type AdminUserEndpointDeps } from './admin-user-endpoints.js';
import { AuthManager } from './auth-manager.js';
import { authIdentityObjects } from './manifest.js';

/** Every shipped pack but English, by the language tag its Console sends. */
const LANGUAGES = Object.keys(SetupAppTranslations).filter((tag) => !tag.startsWith('en'));

const ANSWERS: Record<string, string[]> = {
  '/verify-email': [
    'INVALID_TOKEN', 'TOKEN_EXPIRED', 'USER_NOT_FOUND', 'INVALID_USER', 'UNAUTHENTICATED', 'BANNED_USER',
    'IP_NOT_ALLOWED', 'FAILED_TO_CREATE_SESSION', 'SERVICE_UNAVAILABLE',
  ],
  '/change-password': [
    'UNAUTHORIZED', 'INVALID_PASSWORD', 'PASSWORD_TOO_SHORT', 'PASSWORD_TOO_LONG', 'PASSWORD_REUSE',
    'PASSWORD_POLICY_VIOLATION:password_complexity', 'PASSWORD_POLICY_VIOLATION:dev_seed_password',
    'CREDENTIAL_ACCOUNT_NOT_FOUND', 'SERVICE_UNAVAILABLE',
  ],
  '/organization/invite-member': [
    'UNAUTHORIZED', 'INVALID_EMAIL', 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION',
    'USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION', 'YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION',
    'YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE', 'MEMBER_NOT_FOUND', 'ORGANIZATION_NOT_FOUND',
    'ROLE_NOT_FOUND', 'INVITATION_LIMIT_REACHED', 'INVALID_TEAM_ID', 'TEAM_NOT_FOUND', 'TEAM_MEMBER_LIMIT_REACHED',
    'RESOURCE_CONFLICT', 'INVITE_ROLE_ABOVE_ISSUER', 'INVITE_ISSUER_MEMBER_ONLY', 'INVITE_ISSUER_UNVERIFIED',
    'INVITE_PLACEMENT_UNSUPPORTED', 'INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE', 'SERVICE_UNAVAILABLE',
  ],
  '/admin/create-user': [
    'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', 'USER_ALREADY_EXISTS', 'INVALID_EMAIL', 'NO_ACTIVE_ORGANIZATION',
    'FAILED_TO_CREATE_USER',
  ],
  '/organization/create-team': ['TEAM_ALREADY_EXISTS'],
  '/organization/update-team': ['TEAM_ALREADY_EXISTS'],
  '/organization/remove-team': [
    'UNABLE_TO_REMOVE_LAST_TEAM', 'TEAM_NOT_FOUND', 'ORGANIZATION_NOT_FOUND', 'YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_TEAM',
    'YOU_ARE_NOT_ALLOWED_TO_DELETE_TEAMS_IN_THIS_ORGANIZATION', 'NO_ACTIVE_ORGANIZATION',
  ],
};

const asking = (language?: string, url = 'http://localhost/') =>
  new Request(url, { headers: language ? { 'accept-language': language } : {} });

/** A refusal as better-auth writes it, and the one this module hands on. */
async function answer(door: string, name: string, language?: string) {
  const [code, cause] = name.split(':');
  const body = { message: 'The English text', code, ...(cause ? { details: { cause } } : {}) };
  const sent = Response.json(body, { status: 400, headers: { 'set-cookie': 'a=1' } });
  const got = await accountRefusalResponseInWords(door, asking(language), sent);
  const { userMessage, ...rest } = (await got.clone().json()) as { userMessage?: string };
  expect(rest, `${door} ${name} ${language}`).toEqual(body);
  expect([got.status, got.headers.get('set-cookie')]).toEqual([400, 'a=1']);
  return { userMessage, untouched: got === sent };
}

describe('the seven account doors', () => {
  it('cover the shipped languages', () => {
    expect(LANGUAGES).toHaveLength(10);
    expect(Object.keys(ACCOUNT_REFUSALS_BY_DOOR).sort()).toEqual(Object.keys(ANSWERS).sort());
  });

  describe.each(Object.entries(ANSWERS))('%s', (door, names) => {
    it.each(names)('%s has its own sentence in every language, and none in English', async (name) => {
      const said = new Set<string>();
      for (const language of LANGUAGES) {
        const { userMessage } = await answer(door, name, language);
        expect(userMessage, language).toEqual(expect.any(String));
        said.add(userMessage!);
      }
      expect(said.size).toBe(LANGUAGES.length);
      for (const language of ['en', 'en-GB', 'xx', undefined]) {
        expect(await answer(door, name, language)).toEqual({ userMessage: undefined, untouched: true });
      }
    });

    it('a code the door does not name keeps the server text alone', async () => {
      expect(await answer(door, 'SOMETHING_ELSE', 'zh-CN')).toEqual({ userMessage: undefined, untouched: true });
    });
  });

  it('a verification link does not say whether an account exists', async () => {
    const said = await Promise.all(
      ['INVALID_TOKEN', 'USER_NOT_FOUND', 'INVALID_USER'].map((code) => answer('/verify-email', code, 'zh-CN')),
    );
    expect(new Set(said.map(({ userMessage }) => userMessage)).size).toBe(1);
  });

  it('a wrong password on the change-password form names the current password, as the field label does', async () => {
    for (const language of LANGUAGES) {
      // The sentence is the Console pack's, whose profile page labels the field 當前密碼; the dialog says 目前密碼.
      const label = language === 'zh-Hant'
        ? '當前密碼'
        : SetupAppTranslations[language]?.objects?.sys_user?._actions?.change_my_password?.params?.currentPassword?.label;
      const { userMessage } = await answer('/change-password', 'INVALID_PASSWORD', language);
      // Word by word without the last letter: German inflects the label's adjective in a sentence.
      for (const word of label!.toLowerCase().split(' ')) {
        expect(userMessage!.toLowerCase(), language).toContain(word.slice(0, -1));
      }
    }
  });

  it('leaves another door, a success and an already worded refusal as they are', async () => {
    const refusal = () => Response.json({ code: 'INVALID_TOKEN', message: 'x' }, { status: 400 });
    const cases: [string, Response][] = [
      ['/reset-password', refusal()],
      ['/verify-email', Response.json({ status: true, code: 'INVALID_TOKEN' })],
      ['/verify-email', Response.json({ code: 'INVALID_TOKEN', message: 'x', userMessage: 'y' }, { status: 400 })],
      ['/verify-email', new Response('not json', { status: 400 })],
    ];
    for (const [door, response] of cases) {
      expect(await accountRefusalResponseInWords(door, asking('zh-CN'), response)).toBe(response);
    }
  });
});

describe('create-user', () => {
  const create = async (body: Record<string, unknown>, language?: string, createUser: unknown = undefined) => {
    const deps = {
      getAuthApi: async () => ({ createUser }),
      getAuthContext: async () => ({ password: { config: { minPasswordLength: 8, maxPasswordLength: 128 } } }),
      getDataEngine: () => ({ findOne: async () => ({ id: 'u1' }), find: async () => [{ id: 'u1' }] }),
      phoneNumberEnabled: () => true,
      assertPasswordComplexity: async () => undefined,
    } as unknown as AdminUserEndpointDeps;
    const request = new Request('http://localhost/api/v1/auth/admin/create-user', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(language ? { 'accept-language': language } : {}) },
      body: JSON.stringify({ generatePassword: true, ...body }),
    });
    const { status, body: answered } = await runAdminCreateUser(deps, request, { id: 'admin-1' });
    return { status, ...answered.error };
  };
  const duplicate = async () => {
    throw Object.assign(new Error('x'), {
      statusCode: 400,
      body: { code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', message: 'User already exists. Use another email.' },
    });
  };

  it.each([
    [{ email: 'a@b.co' }, 400, 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', '已有用户使用这个邮箱地址。请使用其他邮箱地址。'],
    [{ email: 'nope' }, 400, 'INVALID_REQUEST', '请输入有效的邮箱地址，例如 name@example.com'],
    [{ phoneNumber: '12' }, 400, 'INVALID_REQUEST', '请输入有效的手机号码（含国家/地区代码），例如 +8613800000000。'],
    [{ phoneNumber: '+8613800138000' }, 409, 'USER_ALREADY_EXISTS', '已有其他用户使用这个手机号码登录。请使用其他手机号码。'],
  ])('%o', async (body, status, code, userMessage) => {
    const english = await create(body, 'en-US', duplicate);
    expect(english).toEqual({ status, code, message: expect.any(String) });
    expect(await create(body, 'zh-CN', duplicate)).toEqual({ ...english, userMessage });
  });
});

describe('the running auth service', () => {
  const engines: ObjectQL[] = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    while (engines.length) await (engines.pop() as unknown as { destroy?(): Promise<void> }).destroy?.();
  });

  it('words the refusals of better-auth and of the plugin hooks alike', async () => {
    const engine = new ObjectQL();
    engines.push(engine);
    engine.registerDriver(
      new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      true,
    );
    await engine.init();
    for (const object of authIdentityObjects) engine.registry.registerObject(object as never, '@objectstack/plugin-auth');
    await engine.syncSchemas();
    const ORIGIN = 'http://localhost:3000';
    const manager = new AuthManager({
      secret: 'test-secret-at-least-32-chars-long-refusals',
      baseUrl: ORIGIN,
      dataEngine: engine as never,
      passwordRequireComplexity: true,
      passwordMinClasses: 4,
    } as never);
    const call = async (path: string, body?: unknown, cookie = '') => {
      const res = await manager.handleRequest(new Request(`${ORIGIN}/api/v1/auth${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', origin: ORIGIN, 'accept-language': 'zh-CN', cookie },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }));
      return { res, answer: { status: res.status, ...((await res.clone().json()) as Record<string, unknown>) } };
    };
    const password = 'A-long-Passw0rd';
    const signedUp = await call('/sign-up/email', { email: 'a@b.co', name: 'A', password });
    expect(signedUp.answer).toMatchObject({ status: 200 });
    const cookie = signedUp.res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

    expect((await call('/verify-email?token=nope')).answer).toEqual({
      status: 401, code: 'INVALID_TOKEN', message: 'Invalid token', userMessage: '这个验证链接无效，请重新获取验证链接。',
    });
    expect((await call('/change-password', { currentPassword: 'wrong', newPassword: 'B-long-Passw0rd' }, cookie)).answer).toEqual({
      status: 400, code: 'INVALID_PASSWORD', message: 'Invalid password', userMessage: '当前密码不正确，请检查后重试。',
    });
    // Thrown by this plugin's before-hook, ahead of better-auth's endpoint.
    expect((await call('/change-password', { currentPassword: password, newPassword: 'alllowercase' }, cookie)).answer).toMatchObject({
      status: 400, code: 'PASSWORD_POLICY_VIOLATION', details: { cause: 'password_complexity' },
      userMessage: '密码过于简单。请设置同时包含大写字母、小写字母、数字和符号的密码。',
    });

    // The organization of a team, whose last one stays.
    const team = (body: object, as = cookie) => call('/organization/remove-team', body, as);
    expect((await team({ teamId: 'nope' })).answer).toEqual({
      status: 400, code: 'NO_ACTIVE_ORGANIZATION', message: 'No active organization',
      userMessage: '你当前没有进入任何组织。请先切换到该团队所属的组织，然后重试。',
    });
    const organizationId = 'org-1';
    const teamId = 'team-1';
    const isSystem = { context: { isSystem: true } } as never;
    const userId = ((signedUp.answer as Record<string, unknown>).user as { id: string }).id;
    await engine.insert('sys_organization', { id: organizationId, name: 'Org', slug: 'org-1' }, isSystem);
    await engine.insert('sys_member', { id: 'm1', organization_id: organizationId, user_id: userId, role: 'owner' }, isSystem);
    await engine.insert('sys_team', { id: teamId, name: 'Team', organization_id: organizationId }, isSystem);
    expect((await team({ teamId: 'nope', organizationId })).answer).toEqual({
      status: 400, code: 'TEAM_NOT_FOUND', message: 'Team not found', userMessage: '找不到该团队。请选择其他团队。',
    });
    expect((await team({ teamId, organizationId })).answer).toEqual({
      status: 400, code: 'UNABLE_TO_REMOVE_LAST_TEAM', message: 'Unable to remove last team',
      userMessage: '无法删除最后一个团队。请先创建另一个团队，再删除这个团队。',
    });
    // A name the organization already uses, on a create and on a rename.
    const taken = {
      status: 400, code: 'TEAM_ALREADY_EXISTS',
      message: 'This organization already has a team with this name. Use a different name.',
      userMessage: '本组织已有同名团队。请使用其他名称。',
    };
    expect((await call('/organization/create-team', { name: 'Team', organizationId }, cookie)).answer).toEqual(taken);
    const second = await call('/organization/create-team', { name: 'Second', organizationId }, cookie);
    expect(second.answer).toMatchObject({ status: 200, name: 'Second' });
    expect((await call('/organization/update-team', { teamId: (second.answer as { id?: string }).id, data: { name: 'Team', organizationId } }, cookie)).answer).toEqual(taken);
    await engine.update('sys_member', { id: 'm1', role: 'member' }, isSystem);
    expect((await team({ teamId, organizationId })).answer).toEqual({
      status: 403, code: 'YOU_ARE_NOT_ALLOWED_TO_DELETE_TEAMS_IN_THIS_ORGANIZATION',
      message: 'You are not allowed to delete teams in this organization',
      userMessage: '你无权删除该组织的团队。请联系组织管理员。',
    });
    const signedOut = await manager.handleRequest(new Request(`${ORIGIN}/api/v1/auth/organization/remove-team`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, 'accept-language': 'zh-CN' },
      body: JSON.stringify({ teamId, organizationId }),
    }));
    expect([signedOut.status, await signedOut.text()]).toEqual([401, '']);
  });
});
