// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { isPlatformEnvName, PLATFORM_ENV_OLDER_NAMES, platformEnvNameReason } from './platform-env-names';

describe('isPlatformEnvName', () => {
  it.each(['OS_AUTH_SECRET', 'os_auth_secret', 'Os_X', 'OBJECTSTACK_HOME', 'objectstack_home', 'auth_secret', ...PLATFORM_ENV_OLDER_NAMES])(
    '%s is the platform\'s', (name) => { expect(isPlatformEnvName(name)).toBe(true); });

  it.each(['OS_X', ...PLATFORM_ENV_OLDER_NAMES])('%s is judged up to the first NUL', (name) => {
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
