/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40296 — four refusal codes the console's auth forms can receive
 * had no entry in the host maps, so the forms fell back to better-auth's English
 * `message` in every language:
 *
 *   - `INVALID_ORIGIN` (403, the origin check on every auth POST): the page was
 *     opened at an address the server does not trust. The sentence names the
 *     served `features.publicBaseUrl` the person should open instead.
 *   - bare `BANNED_USER` (403, an administrator's ban): the account is disabled,
 *     and the person asks an administrator. The SCIM cause keeps its own entry.
 *   - `PASSWORD_TOO_SHORT` / `PASSWORD_TOO_LONG` (400): the server's length
 *     bounds. The minimum is not served to the client, so the sentence states no
 *     number (it would contradict a configured minimum).
 *
 * The maps are driven through the REAL catalogues, so each pin is the line a
 * person reads, and the zh line is required to differ from the en one.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { createI18n, loadBuiltInLocale, type TranslateFn } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { passwordDoorRefusalMessages, signInRefusalMessages } from '../signInRefusalMessages';
import { signUpRefusalMessages } from '../signUpRefusalMessages';

const BASE_URL = 'https://crm.example.com';

/** The better-auth `message` each code arrives with, which must never be the shown line. */
const VENDOR_MESSAGE = {
  INVALID_ORIGIN: 'Invalid origin',
  BANNED_USER: 'You have been banned from this application. Please contact support if you believe this is an error.',
  PASSWORD_TOO_SHORT: 'Password too short',
  PASSWORD_TOO_LONG: 'Password too long',
} as const;

async function translatorFor(language: 'en' | 'zh'): Promise<TranslateFn> {
  expect(await loadBuiltInLocale(language)).not.toBeNull();
  const i18n = createI18n({ defaultLanguage: language, detectBrowserLanguage: false, warnMissingKeys: false });
  await i18n.changeLanguage(language);
  return ((key: string, opts?: Record<string, unknown>) => String(i18n.t(key, opts))) as TranslateFn;
}

let zhT: TranslateFn;
let enT: TranslateFn;

beforeAll(async () => {
  zhT = await translatorFor('zh');
  enT = await translatorFor('en');
});

describe('signInRefusalMessages — origin and administrator ban (objectstack#40296)', () => {
  it('INVALID_ORIGIN names the served public base URL, in the session language', () => {
    const zh = signInRefusalMessages(zhT, { publicBaseUrl: BASE_URL }).INVALID_ORIGIN;
    const en = signInRefusalMessages(enT, { publicBaseUrl: BASE_URL }).INVALID_ORIGIN;
    expect(zh).toContain(BASE_URL);
    expect(en).toContain(BASE_URL);
    expect(zh).not.toBe(en);
    expect(zh).not.toContain(VENDOR_MESSAGE.INVALID_ORIGIN);
  });

  it('INVALID_ORIGIN without a served address still says what to do, and names no address', () => {
    const zh = signInRefusalMessages(zhT).INVALID_ORIGIN;
    expect(zh).toBeTruthy();
    expect(zh).not.toContain('{{');
    expect(zh).not.toBe(signInRefusalMessages(zhT, { publicBaseUrl: BASE_URL }).INVALID_ORIGIN);
    expect(zh).not.toBe(signInRefusalMessages(enT).INVALID_ORIGIN);
  });

  it('bare BANNED_USER says the account is disabled, apart from the SCIM cause entry', () => {
    const map = signInRefusalMessages(zhT);
    expect(map.BANNED_USER).toBeTruthy();
    expect(map.BANNED_USER).not.toBe(signInRefusalMessages(enT).BANNED_USER);
    expect(map.BANNED_USER).not.toContain('banned from this application');
    // CONTROL: the identity provider's deactivation keeps its own sentence.
    expect(map['BANNED_USER:scim_deactivated']).toBe(builtInLocales['zh-Hans'].auth.login.errors.accountDeactivated);
    expect(map.BANNED_USER).not.toBe(map['BANNED_USER:scim_deactivated']);
  });
});

describe('signUpRefusalMessages — origin and password length (objectstack#40296)', () => {
  it('INVALID_ORIGIN names the served public base URL, in the session language', () => {
    const zh = signUpRefusalMessages(zhT, undefined, { publicBaseUrl: BASE_URL }).INVALID_ORIGIN;
    expect(zh).toContain(BASE_URL);
    expect(zh).not.toBe(signUpRefusalMessages(enT, undefined, { publicBaseUrl: BASE_URL }).INVALID_ORIGIN);
  });

  it('INVALID_ORIGIN without a served address says what to do and names none', () => {
    const zh = signUpRefusalMessages(zhT).INVALID_ORIGIN;
    expect(zh).toBeTruthy();
    expect(zh).not.toContain('{{');
    expect(zh).not.toBe(signUpRefusalMessages(enT).INVALID_ORIGIN);
  });

  it('an invitation visitor gets the same origin sentence', () => {
    expect(signUpRefusalMessages(zhT, { preview: null }, { publicBaseUrl: BASE_URL }).INVALID_ORIGIN).toContain(BASE_URL);
    expect(
      signUpRefusalMessages(zhT, { preview: null }, { publicBaseUrl: BASE_URL }).INVALID_ORIGIN,
    ).toBe(signUpRefusalMessages(zhT, undefined, { publicBaseUrl: BASE_URL }).INVALID_ORIGIN);
  });

  it('the length refusals read the password-door sentences', () => {
    const signUp = signUpRefusalMessages(zhT);
    const doors = passwordDoorRefusalMessages(zhT);
    expect(signUp.PASSWORD_TOO_SHORT).toBeTruthy();
    expect(signUp.PASSWORD_TOO_LONG).toBeTruthy();
    expect(signUp.PASSWORD_TOO_SHORT).toBe(doors.PASSWORD_TOO_SHORT);
    expect(signUp.PASSWORD_TOO_LONG).toBe(doors.PASSWORD_TOO_LONG);
  });
});

describe('passwordDoorRefusalMessages — the length bounds (objectstack#40296)', () => {
  it('PASSWORD_TOO_SHORT and PASSWORD_TOO_LONG are localized sentences', () => {
    const zh = passwordDoorRefusalMessages(zhT);
    const en = passwordDoorRefusalMessages(enT);
    for (const code of ['PASSWORD_TOO_SHORT', 'PASSWORD_TOO_LONG'] as const) {
      expect(zh[code]).toBeTruthy();
      expect(zh[code]).not.toBe(en[code]);
      expect(zh[code]).not.toBe(VENDOR_MESSAGE[code]);
    }
    expect(zh.PASSWORD_TOO_SHORT).not.toBe(zh.PASSWORD_TOO_LONG);
  });

  it('the too-short sentence states no number: the minimum is configurable and not served', () => {
    for (const t of [zhT, enT]) {
      expect(passwordDoorRefusalMessages(t).PASSWORD_TOO_SHORT).not.toMatch(/\d/);
    }
  });
});

describe('a default password reads its own sentence, never the bare code (objectstack#43177)', () => {
  const CHOICE = 'PASSWORD_POLICY_VIOLATION:dev_seed_password';
  const zh = builtInLocales['zh-Hans'].auth.login.errors;

  it('chosen: one sentence in every map a password-setting page reads', () => {
    for (const map of [signInRefusalMessages(zhT), signUpRefusalMessages(zhT), passwordDoorRefusalMessages(zhT)]) {
      expect(map[CHOICE]).toBe(zh.defaultPasswordChoice);
      expect(map.PASSWORD_POLICY_VIOLATION).toBeUndefined();
    }
  });

  it('used to sign in: the sign-in map only', () => {
    expect(signInRefusalMessages(zhT)['PERMISSION_DENIED:dev_seed_password']).toBe(zh.defaultPasswordSignIn);
    expect(signInRefusalMessages(zhT).PERMISSION_DENIED).toBeUndefined();
    expect(passwordDoorRefusalMessages(zhT)['PERMISSION_DENIED:dev_seed_password']).toBeUndefined();
  });
});

describe('a password with too few kinds of character reads its own sentence (objectstack#42983)', () => {
  const COMPLEXITY = 'PASSWORD_POLICY_VIOLATION:password_complexity';

  it('one sentence in every map a password-setting page reads, apart from the default password’s', () => {
    for (const [t, pack] of [[zhT, builtInLocales['zh-Hans']], [enT, builtInLocales.en]] as const) {
      for (const map of [signInRefusalMessages(t), signUpRefusalMessages(t), passwordDoorRefusalMessages(t)]) {
        expect(map[COMPLEXITY]).toBe(pack.auth.login.errors.passwordTooSimple);
        expect(map[COMPLEXITY]).not.toBe(map['PASSWORD_POLICY_VIOLATION:dev_seed_password']);
      }
    }
  });
});

describe('every shipped pack carries the new sentences (objectstack#40296)', () => {
  const LOGIN_KEYS = [
    'invalidOrigin',
    'invalidOriginNoUrl',
    'accountDisabled',
    'passwordTooShort',
    'passwordTooLong',
    'defaultPasswordChoice',
    'passwordTooSimple',
    'defaultPasswordSignIn',
  ] as const;
  const REGISTER_KEYS = ['invalidOrigin', 'invalidOriginNoUrl'] as const;
  const en = builtInLocales.en.auth;

  for (const [code, pack] of Object.entries(builtInLocales)) {
    it(`${code}: auth.login.errors and auth.register.errors define each key`, () => {
      const login = pack.auth.login.errors as Record<string, string | undefined>;
      const register = pack.auth.register.errors as Record<string, string | undefined>;
      for (const key of LOGIN_KEYS) {
        expect(login[key], `auth.login.errors.${key}`).toBeTruthy();
        if (code !== 'en') expect(login[key]).not.toBe((en.login.errors as Record<string, string>)[key]);
      }
      for (const key of REGISTER_KEYS) {
        expect(register[key], `auth.register.errors.${key}`).toBeTruthy();
        if (code !== 'en') expect(register[key]).not.toBe((en.register.errors as Record<string, string>)[key]);
      }
      expect(login.invalidOrigin).toContain('{{url}}');
      expect(register.invalidOrigin).toContain('{{url}}');
    });
  }
});
