// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's Create User and Set Password each answer a refused password with a
 * `userMessage` in the request's language, beside an unchanged `code`,
 * `message`, `status` and `details`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import {
  runAdminCreateUser,
  runAdminSetUserPassword,
  type AdminActor,
  type AdminUserEndpointDeps,
} from './admin-user-endpoints.js';
import { assertPasswordComplexity } from './auth-manager-password-session-policy.js';
import { DEV_SEED_PASSWORD_CHOICE_REFUSAL } from './dev-seed-credential.js';

const ACTOR: AdminActor = { id: 'admin-1', email: 'admin@example.com' };
const TOO_SIMPLE = 'Password must include at least 3 of: uppercase, lowercase, digit, symbol.';

/** Every shipped pack, by the language tag its Console sends. */
const LANGUAGES = Object.keys(SetupAppTranslations);

/** The policy itself, so the refusal is the error it really throws. */
const complexityPolicy = (password: string) =>
  assertPasswordComplexity.call({ config: { passwordRequireComplexity: true, passwordMinClasses: 3 } as never }, password);

interface Door {
  name: string;
  run: typeof runAdminCreateUser | typeof runAdminSetUserPassword;
  body: (password: string) => Record<string, unknown>;
}

const DOORS: Door[] = [
  { name: 'create-user', run: runAdminCreateUser, body: (password) => ({ email: 'a@b.co', name: 'A', password }) },
  { name: 'set-user-password', run: runAdminSetUserPassword, body: (newPassword) => ({ userId: 'user-9', newPassword }) },
];

/** What a refusal says, and that the door wrote nothing. */
async function refuse(
  door: Door,
  password: string,
  language?: string,
  policy: AdminUserEndpointDeps['assertPasswordComplexity'] = async () => undefined,
) {
  const write = vi.fn();
  const deps = {
    getAuthApi: async () => ({ createUser: write }),
    getAuthContext: async () => ({
      password: { hash: write, config: { minPasswordLength: 8, maxPasswordLength: 20 } },
      internalAdapter: { findUserById: write, findAccounts: write, updatePassword: write, createAccount: write },
    }),
    getDataEngine: () => ({ update: write, insert: write }),
    assertPasswordComplexity: policy,
    noteMustChangePasswordIssued: write,
  } as unknown as AdminUserEndpointDeps;
  const request = new Request(`http://localhost/api/v1/auth/admin/${door.name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(language ? { 'accept-language': language } : {}) },
    body: JSON.stringify(door.body(password)),
  });
  const { status, body } = await door.run(deps, request, ACTOR);
  expect(write).not.toHaveBeenCalled();
  const { userMessage, ...rest } = body.error as { code: string; message: string; userMessage?: string };
  return { userMessage, rest: { status, ...rest } };
}

const CASES = [
  {
    name: 'the development seed password',
    password: 'admin123',
    complexity: undefined,
    answers: { status: 400, ...DEV_SEED_PASSWORD_CHOICE_REFUSAL },
    zh: '这是仅供开发使用的默认密码，本系统不接受。请设置其他密码。',
    holds: '',
  },
  {
    name: 'too few kinds of character',
    password: 'alllowercase',
    complexity: complexityPolicy,
    answers: { status: 400, code: 'PASSWORD_POLICY_VIOLATION', message: TOO_SIMPLE },
    zh: '密码过于简单。请设置同时包含大写字母、小写字母、数字和符号的密码。',
    holds: '',
  },
  {
    name: 'too short',
    password: 'Ab1!',
    complexity: undefined,
    answers: { status: 400, code: 'INVALID_REQUEST', message: 'Password must be at least 8 characters' },
    zh: '密码太短。请设置至少 8 个字符的密码。',
    holds: '8',
  },
  {
    name: 'too long',
    password: `Ab1!${'x'.repeat(20)}`,
    complexity: undefined,
    answers: { status: 400, code: 'INVALID_REQUEST', message: 'Password must be at most 20 characters' },
    zh: '密码太长。请设置不超过 20 个字符的密码。',
    holds: '20',
  },
];

// The seed password is refused only outside development mode.
beforeEach(() => { vi.stubEnv('NODE_ENV', 'production'); });
afterEach(() => { vi.unstubAllEnvs(); });

describe.each(DOORS)('$name words a refused password for the administrator', (door) => {
  describe.each(CASES)('$name', ({ password, complexity, answers, zh, holds }) => {
    it('zh-CN: the Chinese sentence, with everything else of the refusal unchanged', async () => {
      expect(await refuse(door, password, 'zh-CN', complexity)).toEqual({ userMessage: zh, rest: answers });
    });

    it('every shipped language has its own sentence, naming the limit where there is one', async () => {
      const said = new Set<string>();
      for (const language of LANGUAGES) {
        const { userMessage, rest } = await refuse(door, password, language, complexity);
        expect(rest, language).toEqual(answers);
        expect(userMessage, language).toContain(holds);
        expect(userMessage, language).not.toMatch(/[{}]|undefined/);
        said.add(userMessage!);
      }
      expect(said.size).toBe(LANGUAGES.length);
    });

    it('no language named, or one the table does not write: the English sentence', async () => {
      const english = (await refuse(door, password, 'en', complexity)).userMessage;
      expect(english).toMatch(/^This .*password/);
      expect((await refuse(door, password, undefined, complexity)).userMessage).toBe(english);
      expect((await refuse(door, password, 'nl-NL', complexity)).userMessage).toBe(english);
    });
  });

  it('a throw that is not the policy\u2019s own refusal keeps its message alone', async () => {
    const { userMessage, rest } = await refuse(door, 'Str0ng!Pass', 'zh-CN', async () => { throw new Error('settings unreadable'); });
    expect(userMessage).toBeUndefined();
    expect(rest).toEqual({ status: 400, code: 'PASSWORD_POLICY_VIOLATION', message: 'settings unreadable' });
  });
});
