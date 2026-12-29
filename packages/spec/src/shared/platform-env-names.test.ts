// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { isPlatformEnvName, PLATFORM_ENV_OLDER_NAMES, platformEnvNameReason, shownCredentialReference, unreadEnvReferenceReason } from './platform-env-names';

describe('isPlatformEnvName', () => {
  it.each(['OS_AUTH_SECRET', 'os_auth_secret', 'Os_X', 'OBJECTSTACK_HOME', 'objectstack_home', 'auth_secret', ...PLATFORM_ENV_OLDER_NAMES])(
    '%s is the platform\'s', (name) => { expect(isPlatformEnvName(name)).toBe(true); });

  it.each(['OS_X', ...PLATFORM_ENV_OLDER_NAMES])('%s is judged as the environment reads it', (name) => {
    expect(isPlatformEnvName(`${name}\0`)).toBe(true);
    expect(isPlatformEnvName(`${name}\0_REST`)).toBe(true);
  });

  it.each(['BILLING_API_TOKEN', 'GITHUB_CLIENT_SECRET', 'POS_TOKEN', 'OSS_KEY', 'MY_OS_KEY', 'DATABASE_URL_REPORTS', 'PGPASSWORD_REPORTS', 'OS', ''])(
    'CONTROL: %j is not', (name) => { expect(isPlatformEnvName(name)).toBe(false); });

  it('the reason names the reference and what to do, and nothing of the environment', () => {
    expect(platformEnvNameReason('OS_X')).toBe(
      "credential 'OS_X' names a setting of the platform, never a credential of the app. Give the credential a name of its own, "
        + "such as 'BILLING_API_TOKEN', and set its value under that name",
    );
  });
});

describe('shownCredentialReference', () => {
  it.each([
    ['BILLING_API_TOKEN', "'BILLING_API_TOKEN'"], ['3SCALE_KEY', "'3SCALE_KEY'"], ['A,B', "'A,B'"], ['*', "'*'"], ['', "''"],
    ['JETON_\u00c9', "'JETON_\\u00c9'"], ['A\u202eB', "'A\\u202eB'"], ['A\u2028B', "'A\\u2028B'"], ["x' is", "'x\\u0027\\u0020is'"], ['a\\u0041', "'a\\u005cu0041'"],
  ])('%j is shown as %s', (ref, shown) => { expect(shownCredentialReference(ref)).toBe(shown); });

  it('a plain name is shown whole, any other long text is cut', () => {
    expect(shownCredentialReference('A'.repeat(200))).toBe(`'${'A'.repeat(200)}'`);
    expect(shownCredentialReference('A,'.repeat(200))).toBe(`'${'A,'.repeat(40)}…'`);
  });
});

describe('unreadEnvReferenceReason', () => {
  it('a platform name has the platform sentence', () => {
    for (const name of ['OS_X', 'PGPASSWORD', 'OS_X=']) expect(unreadEnvReferenceReason(name)).toBe(platformEnvNameReason(name));
  });

  it.each([
    ['A=', "'A='"], ['=', "'='"], ['A\n', "'A\\u000a'"], ['A\0', "'A\\u0000'"], ['A\u007f', "'A\\u007f'"], ['A\ud800', "'A\\ud800'"],
  ])('%j is no variable name, and is shown escaped as %s', (ref, shown) => {
    expect(unreadEnvReferenceReason(ref)).toBe(
      `credential ${shown} is not a name an environment variable can have. Give the credential a name of its own, `
        + "such as 'BILLING_API_TOKEN', and set its value under that name, or answer this one from a stored credential or the "
        + "host's credential resolver, where the server has them",
    );
  });

  it('a platform name is shown escaped the same way', () => {
    expect(platformEnvNameReason('OS_X\n')).toMatch(/^credential 'OS_X\\u000a' names a setting of the platform/);
  });

  it.each(['BILLING_API_TOKEN', 'billing-api.token', 'JETON_É', 'KEY_\u{1f511}'])('CONTROL: the environment is read for %s', (ref) => {
    expect(unreadEnvReferenceReason(ref)).toBeUndefined();
  });
});
