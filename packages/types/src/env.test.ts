// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it, vi } from 'vitest';
// [#18378] The live control below asserts the two axes are independent, which
// needs the wall predicate beside the policy.
import {
  _resetEnvDeprecationWarnings,
  collectConfiguredLocales,
  readEnvWithDeprecation,
  resolveAllowDegradedTenancy,
  resolveAllowDevPlugin,
  resolveMultiOrgEnabled,
  readScheduledWorkSwitch,
  resolveScheduledWorkEnabled,
  resolveScheduledWorkPolicy,
  scheduledWorkDisabledReason,
  type ScheduledWorkPolicy,
  resolveSearchPinyinEnabled,
  resolveSandboxTimeoutMs,
  resolveOrgMembershipLimit,
  resolveOrgInvitationLimit,
  ORG_INVITATION_LIMIT_OFF_VALUES,
  isMcpServerEnabled,
  resolveMcpStdioAutoStart,
  stampSearchPinyinEnabled,
  SCHEDULED_WORK_DISABLED_REASON,
  SCHEDULED_WORK_ENV,
  PLATFORM_OWNER_ORGANIZATION_ENV,
  resolvePlatformOwnerOrganization,
  GROUP_POSTURE_REFUSAL,
  REQUESTABLE_TENANCY_POSTURES,
  isGroupPostureRequest,
  resolveTenancyPosture,
} from './env.js';

describe('readEnvWithDeprecation', () => {
  const originalPreferred = process.env.OS_TEST_FOO;
  const originalLegacy = process.env.TEST_FOO;

  afterEach(() => {
    if (originalPreferred === undefined) delete process.env.OS_TEST_FOO;
    else process.env.OS_TEST_FOO = originalPreferred;
    if (originalLegacy === undefined) delete process.env.TEST_FOO;
    else process.env.TEST_FOO = originalLegacy;
    _resetEnvDeprecationWarnings();
    vi.restoreAllMocks();
  });

  it('returns the preferred OS_ value when set and stays silent', () => {
    process.env.OS_TEST_FOO = 'os-value';
    process.env.TEST_FOO = 'legacy-value';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readEnvWithDeprecation('OS_TEST_FOO', 'TEST_FOO')).toBe('os-value');
    expect(warn).not.toHaveBeenCalled();
  });

  it('falls back to the legacy alias and warns exactly once per process', () => {
    delete process.env.OS_TEST_FOO;
    process.env.TEST_FOO = 'legacy-value';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readEnvWithDeprecation('OS_TEST_FOO', 'TEST_FOO')).toBe('legacy-value');
    expect(readEnvWithDeprecation('OS_TEST_FOO', 'TEST_FOO')).toBe('legacy-value');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('TEST_FOO');
    expect(String(warn.mock.calls[0][0])).toContain('OS_TEST_FOO');
    expect(String(warn.mock.calls[0][0])).toContain('deprecated');
  });

  it('returns the legacy value without warning when silent is set', () => {
    delete process.env.OS_TEST_FOO;
    process.env.TEST_FOO = 'legacy-value';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      readEnvWithDeprecation('OS_TEST_FOO', 'TEST_FOO', { silent: true }),
    ).toBe('legacy-value');
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns undefined and does not warn when neither var is set', () => {
    delete process.env.OS_TEST_FOO;
    delete process.env.TEST_FOO;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readEnvWithDeprecation('OS_TEST_FOO', 'TEST_FOO')).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('treats empty string as set (operator opt-in to blank value)', () => {
    process.env.OS_TEST_FOO = '';
    process.env.TEST_FOO = 'legacy-value';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readEnvWithDeprecation('OS_TEST_FOO', 'TEST_FOO')).toBe('');
    expect(warn).not.toHaveBeenCalled();
  });

  it('checks legacy aliases in order and warns for the matched one', () => {
    const originalAlt = process.env.ALT_TEST_FOO;
    try {
      delete process.env.OS_TEST_FOO;
      delete process.env.TEST_FOO;
      process.env.ALT_TEST_FOO = 'alt-value';
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(
        readEnvWithDeprecation('OS_TEST_FOO', ['TEST_FOO', 'ALT_TEST_FOO']),
      ).toBe('alt-value');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('ALT_TEST_FOO');
    } finally {
      if (originalAlt === undefined) delete process.env.ALT_TEST_FOO;
      else process.env.ALT_TEST_FOO = originalAlt;
    }
  });

  it('first legacy alias wins when multiple are set', () => {
    const originalAlt = process.env.ALT_TEST_FOO;
    try {
      delete process.env.OS_TEST_FOO;
      process.env.TEST_FOO = 'first-legacy';
      process.env.ALT_TEST_FOO = 'second-legacy';
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(
        readEnvWithDeprecation('OS_TEST_FOO', ['TEST_FOO', 'ALT_TEST_FOO']),
      ).toBe('first-legacy');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('TEST_FOO');
    } finally {
      if (originalAlt === undefined) delete process.env.ALT_TEST_FOO;
      else process.env.ALT_TEST_FOO = originalAlt;
    }
  });
});

describe('resolveAllowDegradedTenancy (ADR-0093 D5)', () => {
  const original = process.env.OS_ALLOW_DEGRADED_TENANCY;
  afterEach(() => {
    if (original === undefined) delete process.env.OS_ALLOW_DEGRADED_TENANCY;
    else process.env.OS_ALLOW_DEGRADED_TENANCY = original;
  });

  it('defaults OFF (unset → fail fast)', () => {
    delete process.env.OS_ALLOW_DEGRADED_TENANCY;
    expect(resolveAllowDegradedTenancy()).toBe(false);
  });

  it('accepts truthy opt-in values case-insensitively', () => {
    for (const v of ['1', 'true', 'TRUE', 'on', 'Yes']) {
      process.env.OS_ALLOW_DEGRADED_TENANCY = v;
      expect(resolveAllowDegradedTenancy()).toBe(true);
    }
  });

  it('treats anything else as off', () => {
    for (const v of ['0', 'false', 'off', 'no', '', 'maybe']) {
      process.env.OS_ALLOW_DEGRADED_TENANCY = v;
      expect(resolveAllowDegradedTenancy()).toBe(false);
    }
  });
});

describe('resolveAllowDevPlugin (ADR-0115 D6, #3900)', () => {
  const original = process.env.OS_ALLOW_DEV_PLUGIN;
  afterEach(() => {
    if (original === undefined) delete process.env.OS_ALLOW_DEV_PLUGIN;
    else process.env.OS_ALLOW_DEV_PLUGIN = original;
  });

  it('defaults OFF (unset → the production guard refuses)', () => {
    delete process.env.OS_ALLOW_DEV_PLUGIN;
    expect(resolveAllowDevPlugin()).toBe(false);
  });

  it('accepts the same truthy vocabulary as every other OS_ALLOW_* hatch', () => {
    for (const v of ['1', 'true', 'TRUE', 'on', 'Yes', ' 1 ']) {
      process.env.OS_ALLOW_DEV_PLUGIN = v;
      expect(resolveAllowDevPlugin()).toBe(true);
    }
  });

  it('treats anything else as off', () => {
    for (const v of ['0', 'false', 'off', 'no', '', 'maybe']) {
      process.env.OS_ALLOW_DEV_PLUGIN = v;
      expect(resolveAllowDevPlugin()).toBe(false);
    }
  });
});

describe('resolveSearchPinyinEnabled (#2486)', () => {
  const original = process.env.OS_SEARCH_PINYIN_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.OS_SEARCH_PINYIN_ENABLED;
    else process.env.OS_SEARCH_PINYIN_ENABLED = original;
  });

  it('defaults OFF with no env and no locales', () => {
    delete process.env.OS_SEARCH_PINYIN_ENABLED;
    expect(resolveSearchPinyinEnabled()).toBe(false);
    expect(resolveSearchPinyinEnabled({ locales: [] })).toBe(false);
    expect(resolveSearchPinyinEnabled({ locales: ['en', 'ja-JP'] })).toBe(false);
  });

  it('derives ON from any configured zh-* locale when env is unset', () => {
    delete process.env.OS_SEARCH_PINYIN_ENABLED;
    for (const locales of [['zh-CN'], ['en', 'zh-TW'], ['zh'], ['ZH-hans'], ['en', 'zh_CN']]) {
      expect(resolveSearchPinyinEnabled({ locales })).toBe(true);
    }
    expect(resolveSearchPinyinEnabled({ locales: ['zhx-nonsense'] })).toBe(false);
  });

  it('explicit env overrides the locale-derived default in both directions', () => {
    process.env.OS_SEARCH_PINYIN_ENABLED = 'false';
    expect(resolveSearchPinyinEnabled({ locales: ['zh-CN'] })).toBe(false);
    process.env.OS_SEARCH_PINYIN_ENABLED = 'true';
    expect(resolveSearchPinyinEnabled({ locales: ['en'] })).toBe(true);
    expect(resolveSearchPinyinEnabled()).toBe(true);
  });

  it('accepts truthy values case-insensitively; anything else is off', () => {
    for (const v of ['1', 'true', 'TRUE', 'on', 'Yes']) {
      process.env.OS_SEARCH_PINYIN_ENABLED = v;
      expect(resolveSearchPinyinEnabled()).toBe(true);
    }
    for (const v of ['0', 'false', 'off', 'no', 'maybe']) {
      process.env.OS_SEARCH_PINYIN_ENABLED = v;
      expect(resolveSearchPinyinEnabled()).toBe(false);
    }
  });
});

describe('collectConfiguredLocales / stampSearchPinyinEnabled (#3955)', () => {
  const original = process.env.OS_SEARCH_PINYIN_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.OS_SEARCH_PINYIN_ENABLED;
    else process.env.OS_SEARCH_PINYIN_ENABLED = original;
  });

  it('collects defaultLocale, fallbackLocale and supportedLocales; garbage collapses to []', () => {
    expect(
      collectConfiguredLocales({ defaultLocale: 'en', fallbackLocale: 'en', supportedLocales: ['en', 'zh-CN'] }),
    ).toEqual(['en', 'en', 'en', 'zh-CN']);
    expect(collectConfiguredLocales({ supportedLocales: ['en', 42, null] })).toEqual(['en']);
    expect(collectConfiguredLocales(undefined)).toEqual([]);
    expect(collectConfiguredLocales(null)).toEqual([]);
    expect(collectConfiguredLocales('zh-CN')).toEqual([]);
  });

  it('stamps OS_SEARCH_PINYIN_ENABLED=true when a zh-* locale is configured and env is unset', () => {
    delete process.env.OS_SEARCH_PINYIN_ENABLED;
    expect(stampSearchPinyinEnabled({ defaultLocale: 'en', supportedLocales: ['en', 'zh-CN'] })).toBe(true);
    expect(process.env.OS_SEARCH_PINYIN_ENABLED).toBe('true');
    // Downstream no-arg consumers (per-engine SchemaRegistry, the plugin
    // gate) now read the same decision — the whole point of the stamp.
    expect(resolveSearchPinyinEnabled()).toBe(true);
  });

  it('leaves the env untouched (and returns false) for a non-Chinese config', () => {
    delete process.env.OS_SEARCH_PINYIN_ENABLED;
    expect(stampSearchPinyinEnabled({ defaultLocale: 'en', supportedLocales: ['en', 'ja-JP'] })).toBe(false);
    expect(process.env.OS_SEARCH_PINYIN_ENABLED).toBeUndefined();
    expect(stampSearchPinyinEnabled(undefined)).toBe(false);
    expect(process.env.OS_SEARCH_PINYIN_ENABLED).toBeUndefined();
  });

  it('an explicit env opt-out beats the locale-derived default and is not overwritten', () => {
    process.env.OS_SEARCH_PINYIN_ENABLED = 'false';
    expect(stampSearchPinyinEnabled({ supportedLocales: ['zh-CN'] })).toBe(false);
    expect(process.env.OS_SEARCH_PINYIN_ENABLED).toBe('false');
  });

  it('an explicit env opt-in wins even with no zh locale configured', () => {
    process.env.OS_SEARCH_PINYIN_ENABLED = 'true';
    expect(stampSearchPinyinEnabled({ supportedLocales: ['en'] })).toBe(true);
    expect(process.env.OS_SEARCH_PINYIN_ENABLED).toBe('true');
  });
});

describe('MCP switches — HTTP surface vs stdio auto-start are decoupled (#3167)', () => {
  const origServer = process.env.OS_MCP_SERVER_ENABLED;
  const origServerLegacy = process.env.MCP_SERVER_ENABLED;
  const origStdio = process.env.OS_MCP_STDIO_ENABLED;
  const restore = (key: string, val: string | undefined) => {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  };
  afterEach(() => {
    restore('OS_MCP_SERVER_ENABLED', origServer);
    restore('MCP_SERVER_ENABLED', origServerLegacy);
    restore('OS_MCP_STDIO_ENABLED', origStdio);
  });

  it('isMcpServerEnabled (HTTP surface): default-on, only explicit falsy opts out', () => {
    delete process.env.OS_MCP_SERVER_ENABLED;
    expect(isMcpServerEnabled()).toBe(true);
    for (const v of ['false', '0', 'off', 'no', 'FALSE']) {
      process.env.OS_MCP_SERVER_ENABLED = v;
      expect(isMcpServerEnabled(), `${v} should opt out`).toBe(false);
    }
    for (const v of ['true', '1', 'anything']) {
      process.env.OS_MCP_SERVER_ENABLED = v;
      expect(isMcpServerEnabled(), `${v} keeps HTTP on`).toBe(true);
    }
  });

  it('stdio auto-start: default OFF when nothing is set', () => {
    delete process.env.OS_MCP_SERVER_ENABLED;
    delete process.env.OS_MCP_STDIO_ENABLED;
    expect(resolveMcpStdioAutoStart()).toEqual({ enabled: false, viaDeprecatedAlias: false });
  });

  it('stdio auto-start: canonical OS_MCP_STDIO_ENABLED (truthy, no deprecation)', () => {
    delete process.env.OS_MCP_SERVER_ENABLED;
    for (const v of ['1', 'true', 'on', 'yes', 'TRUE']) {
      process.env.OS_MCP_STDIO_ENABLED = v;
      expect(resolveMcpStdioAutoStart(), v).toEqual({ enabled: true, viaDeprecatedAlias: false });
    }
  });

  it('stdio auto-start: legacy OS_MCP_SERVER_ENABLED=true still starts it, flagged deprecated', () => {
    delete process.env.OS_MCP_STDIO_ENABLED;
    process.env.OS_MCP_SERVER_ENABLED = 'true';
    expect(resolveMcpStdioAutoStart()).toEqual({ enabled: true, viaDeprecatedAlias: true });
  });

  it('stdio auto-start: OS_MCP_SERVER_ENABLED=false (or other) never starts stdio — no footgun', () => {
    delete process.env.OS_MCP_STDIO_ENABLED;
    for (const v of ['false', '0', 'off', '1', 'on', 'yes']) {
      process.env.OS_MCP_SERVER_ENABLED = v;
      // Only the literal `true` was ever the legacy stdio trigger.
      expect(resolveMcpStdioAutoStart().enabled, `server=${v}`).toBe(false);
    }
  });

  it('canonical switch wins over the legacy alias (no deprecation flag)', () => {
    process.env.OS_MCP_STDIO_ENABLED = 'true';
    process.env.OS_MCP_SERVER_ENABLED = 'true';
    expect(resolveMcpStdioAutoStart()).toEqual({ enabled: true, viaDeprecatedAlias: false });
  });
});

describe('resolveSandboxTimeoutMs (#3259)', () => {
  const HOOK = 'OS_SANDBOX_HOOK_TIMEOUT_MS';
  const ACTION = 'OS_SANDBOX_ACTION_TIMEOUT_MS';
  const WALL = 'OS_SANDBOX_WALL_CEILING_MS';
  const origHook = process.env[HOOK];
  const origAction = process.env[ACTION];
  const origWall = process.env[WALL];
  afterEach(() => {
    if (origHook === undefined) delete process.env[HOOK];
    else process.env[HOOK] = origHook;
    if (origAction === undefined) delete process.env[ACTION];
    else process.env[ACTION] = origAction;
    if (origWall === undefined) delete process.env[WALL];
    else process.env[WALL] = origWall;
  });

  it('returns the fallback unchanged when the var is unset', () => {
    delete process.env[HOOK];
    delete process.env[ACTION];
    expect(resolveSandboxTimeoutMs('hook', 250)).toBe(250);
    expect(resolveSandboxTimeoutMs('action', 5000)).toBe(5000);
  });

  it('reads the kind-specific var and parses a positive integer', () => {
    process.env[HOOK] = '10000';
    process.env[ACTION] = '20000';
    expect(resolveSandboxTimeoutMs('hook', 250)).toBe(10000);
    expect(resolveSandboxTimeoutMs('action', 5000)).toBe(20000);
  });

  it('does not cross the wires between the hook and action vars', () => {
    process.env[HOOK] = '999';
    delete process.env[ACTION];
    expect(resolveSandboxTimeoutMs('hook', 250)).toBe(999);
    expect(resolveSandboxTimeoutMs('action', 5000)).toBe(5000); // action unset → fallback
  });

  it('ignores empty / non-numeric / non-positive values and keeps the fallback', () => {
    for (const bad of ['', '   ', 'abc', '0', '-5', 'NaN']) {
      process.env[HOOK] = bad;
      expect(resolveSandboxTimeoutMs('hook', 250), `value=${JSON.stringify(bad)}`).toBe(250);
    }
  });

  it('tolerates a leading integer with trailing junk (parseInt semantics, as resolveOrgLimit)', () => {
    process.env[HOOK] = '3000ms';
    expect(resolveSandboxTimeoutMs('hook', 250)).toBe(3000);
  });

  it("resolves the wall-ceiling kind from OS_SANDBOX_WALL_CEILING_MS (ADR-0102)", () => {
    delete process.env[WALL];
    expect(resolveSandboxTimeoutMs('wallCeiling', 30_000)).toBe(30_000); // unset → fallback
    process.env[WALL] = '60000';
    expect(resolveSandboxTimeoutMs('wallCeiling', 30_000)).toBe(60_000);
    // Independent of the hook/action vars.
    process.env[HOOK] = '111';
    process.env[ACTION] = '222';
    expect(resolveSandboxTimeoutMs('wallCeiling', 30_000)).toBe(60_000);
  });
});

/**
 * The vendor default this exists to displace: better-auth's organization plugin
 * reads `count >= (membershipLimit || 100)`, so leaving the option unset caps
 * every organization at 100 members and reports it as
 * `Organization membership limit reached`. The platform meters AI seats, not
 * membership, so "unset" here has to mean UNSET — never zero, and never a
 * number the auth plugin would forward as a real cap.
 */
describe('resolveOrgMembershipLimit (OS_ORG_MEMBERSHIP_LIMIT)', () => {
  const KEY = 'OS_ORG_MEMBERSHIP_LIMIT';
  const original = process.env[KEY];

  afterEach(() => {
    if (original === undefined) delete process.env[KEY];
    else process.env[KEY] = original;
  });

  it('is undefined when unset — the auth plugin turns that into no cap', () => {
    delete process.env[KEY];
    expect(resolveOrgMembershipLimit()).toBeUndefined();
  });

  it('reads a positive integer as the ceiling a deployment asked for', () => {
    process.env[KEY] = '25';
    expect(resolveOrgMembershipLimit()).toBe(25);
  });

  it('reads unusable values as UNSET, never as a cap — a typo must not lock an organization', () => {
    for (const bad of ['', '   ', 'abc', '0', '-5', 'NaN']) {
      process.env[KEY] = bad;
      expect(resolveOrgMembershipLimit(), `value=${JSON.stringify(bad)}`).toBeUndefined();
    }
  });

  it('is independent of OS_ORG_LIMIT, which caps a different thing', () => {
    process.env.OS_ORG_LIMIT = '3';
    delete process.env[KEY];
    expect(resolveOrgMembershipLimit()).toBeUndefined();
    delete process.env.OS_ORG_LIMIT;
  });
});

/**
 * The pending-invitation limit a host may set or turn off. Unset must stay
 * UNSET (the auth plugin then leaves better-auth's own 100 in place), so an
 * unconfigured deployment refuses the 101st pending invitation exactly as before.
 */
describe('resolveOrgInvitationLimit (OS_ORG_INVITATION_LIMIT)', () => {
  const KEY = 'OS_ORG_INVITATION_LIMIT';
  const original = process.env[KEY];

  afterEach(() => {
    if (original === undefined) delete process.env[KEY];
    else process.env[KEY] = original;
  });

  it('is undefined when unset — the vendor default stays in force', () => {
    delete process.env[KEY];
    expect(resolveOrgInvitationLimit()).toBeUndefined();
  });

  it('reads a positive integer as the limit a deployment asked for', () => {
    process.env[KEY] = '250';
    expect(resolveOrgInvitationLimit()).toBe(250);
  });

  it('reads off / unlimited / none, in any case and padding, as no limit', () => {
    for (const off of ['off', 'OFF', ' unlimited ', 'None']) {
      process.env[KEY] = off;
      expect(resolveOrgInvitationLimit(), `value=${JSON.stringify(off)}`).toBe('off');
    }
    expect(ORG_INVITATION_LIMIT_OFF_VALUES).toEqual(['off', 'unlimited', 'none']);
  });

  it('reads unusable values, 0 included, as UNSET — never as a limit that refuses every invitation', () => {
    for (const bad of ['', '   ', 'abc', '0', '-5', 'NaN', 'false', 'infinity', '1e3', '2.5', '1_000', '10abc']) {
      process.env[KEY] = bad;
      expect(resolveOrgInvitationLimit(), `value=${JSON.stringify(bad)}`).toBeUndefined();
    }
  });

  it('is independent of OS_ORG_MEMBERSHIP_LIMIT, which limits a different thing', () => {
    const savedMembership = process.env.OS_ORG_MEMBERSHIP_LIMIT;
    try {
      process.env.OS_ORG_MEMBERSHIP_LIMIT = '7';
      delete process.env[KEY];
      expect(resolveOrgInvitationLimit()).toBeUndefined();
    } finally {
      if (savedMembership === undefined) delete process.env.OS_ORG_MEMBERSHIP_LIMIT;
      else process.env.OS_ORG_MEMBERSHIP_LIMIT = savedMembership;
    }
  });
});

/**
 * [#17396] The deployment switch for PACKAGE-AUTHORED SCHEDULED WORK, pinned in
 * the package that owns it.
 *
 * Its accept set is stated in three places an operator reads — the docblock on
 * `resolveScheduledWorkEnabled`, `content/docs/deployment/environment-variables.mdx`
 * and `content/docs/automation/flows.mdx` — and every consumer (both time
 * triggers, the automation engine's binding audit, the AppPlugin job loop,
 * `os doctor`) reads the deployment through these two functions. Pinned here so
 * the vocabulary is a contract of THIS package rather than a side effect
 * observable only from a trigger suite.
 *
 * On unless it was turned off, and a value in neither vocabulary is off AND
 * reported: the default changed, the way a typo falls did not.
 */
describe('readScheduledWorkSwitch / resolveScheduledWorkEnabled', () => {
  const original = process.env[SCHEDULED_WORK_ENV];
  const originalMultiOrg = process.env.OS_MULTI_ORG_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = original;
    if (originalMultiOrg === undefined) delete process.env.OS_MULTI_ORG_ENABLED;
    else process.env.OS_MULTI_ORG_ENABLED = originalMultiOrg;
  });

  it('is the variable the docs and `os doctor` name', () => {
    // The constant exists so one spelling reaches every surface; a test that
    // only ever indexes `process.env` BY that constant would pass on a typo.
    expect(SCHEDULED_WORK_ENV).toBe('OS_AUTOMATION_SCHEDULED_WORK_ENABLED');
  });

  it('unset is ON, and says nobody chose it', () => {
    delete process.env[SCHEDULED_WORK_ENV];
    expect(resolveScheduledWorkEnabled()).toBe(true);
    expect(readScheduledWorkSwitch()).toEqual({ enabled: true, explicit: false });
  });

  it.each(['1', 'true', 'TRUE', 'True', 'on', 'ON', 'yes', 'Yes', ' true ', ' 1 '])('%j is on, by name', (v) => {
    process.env[SCHEDULED_WORK_ENV] = v;
    expect(resolveScheduledWorkEnabled()).toBe(true);
    expect(readScheduledWorkSwitch()).toEqual({ enabled: true, explicit: true });
  });

  it.each(['0', 'false', 'FALSE', 'off', 'Off', 'no', 'NO', ' false '])('%j is off, by name', (v) => {
    process.env[SCHEDULED_WORK_ENV] = v;
    expect(resolveScheduledWorkEnabled()).toBe(false);
    expect(readScheduledWorkSwitch()).toEqual({ enabled: false, explicit: true });
    expect(scheduledWorkDisabledReason(resolveScheduledWorkPolicy())).toBe(SCHEDULED_WORK_DISABLED_REASON);
  });

  it.each(['ture', 'flase', 'maybe', 'enabled', 'disabled', 't', 'n', '', '   '])('%j is a mistyped value: off, and named in the reason', (v) => {
    process.env[SCHEDULED_WORK_ENV] = v;
    expect(resolveScheduledWorkEnabled()).toBe(false);
    expect(readScheduledWorkSwitch()).toEqual({ enabled: false, explicit: true, unrecognizedValue: v });
    const policy = resolveScheduledWorkPolicy();
    expect(policy).toMatchObject({ enabled: false, unrecognizedValue: v });
    const reason = scheduledWorkDisabledReason(policy);
    expect(reason).toContain(`${SCHEDULED_WORK_ENV} is ${JSON.stringify(v)}`);
    expect(reason, 'a deliberate off has its own sentence').not.toBe(SCHEDULED_WORK_DISABLED_REASON);
    expect(reason).not.toMatch(/binding failed/i);
  });

  it('a typo does not arm the workload, where `resolveMultiOrgEnabled` reads one as on', () => {
    process.env[SCHEDULED_WORK_ENV] = 'ture';
    process.env.OS_MULTI_ORG_ENABLED = 'ture';
    expect(resolveScheduledWorkEnabled()).toBe(false);
    expect(resolveMultiOrgEnabled(), 'control: the opt-OUT sibling really does read this as on').toBe(true);
  });

  it('the OFF reason is a deployment-policy sentence, never a binding failure', () => {
    // Ruled item 6 in the package that owns the sentence: it must name the
    // switch the operator has to set, and must NOT read as "binding failed".
    expect(SCHEDULED_WORK_DISABLED_REASON).toContain(SCHEDULED_WORK_ENV);
    expect(SCHEDULED_WORK_DISABLED_REASON).not.toMatch(/binding failed/i);
  });
});

/**
 * [#17396] The three bind states, as one reading.
 *
 * `resolveScheduledWorkPolicy` exists so both time triggers, the binding audit
 * and the packaged-job loop cannot disagree about which of the three a
 * deployment is in; this is the table its docblock states.
 */
describe("resolveTenancyPosture: the 'group' posture is refused", () => {
  const KEYS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_ALLOW_DEGRADED_TENANCY'] as const;
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  const restore = () => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  };
  const under = (env: Partial<Record<(typeof KEYS)[number], string>>) => {
    for (const key of KEYS) delete process.env[key];
    Object.assign(process.env, env);
    return resolveTenancyPosture();
  };
  afterEach(restore);

  it.each(['group', ' Group ', 'GROUP'])('%j is refused, naming the variable and the posture to set', (value) => {
    let message = '';
    try {
      under({ OS_TENANCY_POSTURE: value });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('OS_TENANCY_POSTURE');
    expect(message).toContain(GROUP_POSTURE_REFUSAL);
    expect(GROUP_POSTURE_REFUSAL).toContain('OS_TENANCY_POSTURE=isolated');
    // `single` draws no line between organizations, so the text warns against it.
    expect(GROUP_POSTURE_REFUSAL).toContain('Do not choose single for such a deployment');
  });

  it('OS_ALLOW_DEGRADED_TENANCY does not let it through, and neither does the legacy boolean', () => {
    expect(() => under({ OS_TENANCY_POSTURE: 'group', OS_ALLOW_DEGRADED_TENANCY: '1' })).toThrow(GROUP_POSTURE_REFUSAL);
    expect(() => under({ OS_TENANCY_POSTURE: 'group', OS_MULTI_ORG_ENABLED: 'false' })).toThrow(GROUP_POSTURE_REFUSAL);
  });

  it('every other spelling resolves as before', () => {
    expect(under({ OS_TENANCY_POSTURE: 'isolated' })).toBe('isolated');
    expect(under({ OS_TENANCY_POSTURE: 'multi' })).toBe('isolated');
    expect(under({ OS_TENANCY_POSTURE: 'single' })).toBe('single');
    expect(under({ OS_MULTI_ORG_ENABLED: 'true' })).toBe('isolated');
    expect(under({})).toBe('single');
  });

  it('an unrecognized value is refused as before, listing only the postures a deployment can request', () => {
    expect(() => under({ OS_TENANCY_POSTURE: 'isolatd' })).toThrow(/Expected one of: single, isolated/);
    expect(REQUESTABLE_TENANCY_POSTURES).toEqual(['single', 'isolated']);
  });

  it('isGroupPostureRequest answers for the raw spelling', () => {
    for (const value of ['group', ' Group ']) expect(isGroupPostureRequest(value)).toBe(true);
    for (const value of ['single', 'isolated', 'multi', 'groups', '', undefined]) expect(isGroupPostureRequest(value)).toBe(false);
  });
});

describe('resolveScheduledWorkPolicy (#17396 ruling G, #18378 ruling A′ — the four bind states)', () => {
  const originalSwitch = process.env[SCHEDULED_WORK_ENV];
  const originalPosture = process.env.OS_TENANCY_POSTURE;
  const originalMultiOrg = process.env.OS_MULTI_ORG_ENABLED;
  afterEach(() => {
    if (originalSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = originalSwitch;
    if (originalPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
    else process.env.OS_TENANCY_POSTURE = originalPosture;
    if (originalMultiOrg === undefined) delete process.env.OS_MULTI_ORG_ENABLED;
    else process.env.OS_MULTI_ORG_ENABLED = originalMultiOrg;
  });

  /** The default deployment: nothing set at all. */
  const clean = (): void => {
    delete process.env[SCHEDULED_WORK_ENV];
    delete process.env.OS_TENANCY_POSTURE;
    delete process.env.OS_MULTI_ORG_ENABLED;
  };

  it('the default deployment reads as ON under `single`', () => {
    clean();
    expect(resolveScheduledWorkPolicy()).toEqual({
      enabled: true,
      posture: 'single',
      requiresActingOrganization: false,
      runOwnership: 'unscoped',
    });
  });

  it('row 1 — OFF: nothing binds, and no declaration is demanded either', () => {
    clean();
    process.env[SCHEDULED_WORK_ENV] = 'false';
    expect(resolveScheduledWorkPolicy()).toEqual({
      enabled: false,
      posture: 'single',
      requiresActingOrganization: false,
      runOwnership: 'unscoped',
    });
  });

  it('row 1 holds under a WALL too — the OFF reason is the one to report, not an authoring remedy', () => {
    clean();
    process.env[SCHEDULED_WORK_ENV] = 'false';
    // ⚠️ `runOwnership` still reports the posture's rule while the switch is
    // OFF — it is a fact about the posture, not about the switch — but nothing
    // binds, so no run can reach it. `enabled` is the discriminator, and the
    // pin asserts both rather than letting the pair drift.
    process.env.OS_TENANCY_POSTURE = 'isolated';
    expect(resolveScheduledWorkPolicy()).toEqual({
      enabled: false,
      posture: 'isolated',
      requiresActingOrganization: false,
      runOwnership: 'declared',
    });
  });

  it('row 2 — ON under `single`: binds, and requires NO acting organization', () => {
    clean();
    process.env[SCHEDULED_WORK_ENV] = 'true';
    process.env.OS_TENANCY_POSTURE = 'single';
    expect(resolveScheduledWorkPolicy()).toEqual({
      enabled: true,
      posture: 'single',
      requiresActingOrganization: false,
      runOwnership: 'unscoped',
    });
  });

  it('row 3 — ON under `isolated`: the declaration is required, unchanged', () => {
    clean();
    process.env[SCHEDULED_WORK_ENV] = 'true';
    process.env.OS_TENANCY_POSTURE = 'isolated';
    expect(resolveScheduledWorkPolicy()).toEqual({
      enabled: true,
      posture: 'isolated',
      requiresActingOrganization: true,
      runOwnership: 'declared',
    });
  });

  it('reports the REQUESTED posture, derived from the legacy boolean when unset', () => {
    clean();
    process.env[SCHEDULED_WORK_ENV] = 'true';
    process.env.OS_MULTI_ORG_ENABLED = 'true';
    expect(resolveScheduledWorkPolicy()).toEqual({
      enabled: true,
      posture: 'isolated',
      requiresActingOrganization: true,
      runOwnership: 'declared',
    });
  });

  it('throws on a bogus posture rather than resolving to `single` and dropping the requirement', () => {
    // A typo'd posture that fell back to `single` would silently remove the
    // declaration requirement with it — the deployment-layer form of the
    // "declared but unenforced" defect. It throws in BOTH switch states,
    // because the posture is resolved before the switch is consulted.
    clean();
    process.env.OS_TENANCY_POSTURE = 'mutli';
    process.env[SCHEDULED_WORK_ENV] = 'true';
    expect(() => resolveScheduledWorkPolicy()).toThrow(/Invalid OS_TENANCY_POSTURE/);
    delete process.env[SCHEDULED_WORK_ENV];
    expect(() => resolveScheduledWorkPolicy()).toThrow(/Invalid OS_TENANCY_POSTURE/);
  });
});

/**
 * [#21110] The ONE answer to "why is scheduled work not armed under this
 * policy?" — what the engine's bind log, its binding audit and `/_status` row,
 * and both schedule triggers' own refusal report.
 *
 * A host that turns one kernel off for a reason of its own (a plan) used to be
 * reported with the deployment sentence, which names a variable the reader
 * cannot set and that is already set. The host's reason now wins when the
 * policy carries one; without one, the deployment sentence is kept byte for
 * byte.
 */
describe('scheduledWorkDisabledReason (#21110 — a host-injected OFF carries its own reason)', () => {
  const HOST_OFF: ScheduledWorkPolicy = {
    enabled: false,
    posture: 'single',
    requiresActingOrganization: false,
    runOwnership: 'unscoped',
  };
  const HOST_REASON = 'Scheduled flows are not included in the Free plan; upgrade the plan to run them.';

  it("a host policy that carries a reason answers the host's sentence, verbatim", () => {
    const reason = scheduledWorkDisabledReason({ ...HOST_OFF, hostDisabledReason: HOST_REASON });
    expect(reason).toBe(HOST_REASON);
    expect(reason, 'the host reason must not be wrapped in the deployment sentence').not.toContain(SCHEDULED_WORK_ENV);
  });

  it('a host policy with NO reason keeps the deployment sentence, byte for byte', () => {
    expect(scheduledWorkDisabledReason(HOST_OFF)).toBe(SCHEDULED_WORK_DISABLED_REASON);
  });

  describe("the deployment's own reading", () => {
    const originalSwitch = process.env[SCHEDULED_WORK_ENV];
    const originalPosture = process.env.OS_TENANCY_POSTURE;
    afterEach(() => {
      if (originalSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
      else process.env[SCHEDULED_WORK_ENV] = originalSwitch;
      if (originalPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
      else process.env.OS_TENANCY_POSTURE = originalPosture;
    });

    it('never carries a host reason, so a switch set to off reports the deployment sentence (the control)', () => {
      process.env[SCHEDULED_WORK_ENV] = 'false';
      delete process.env.OS_TENANCY_POSTURE;
      const policy = resolveScheduledWorkPolicy();
      expect(policy.enabled).toBe(false);
      // By key presence, not by value: `toEqual` reads an `undefined` member as
      // absent, and this pin is about the resolver never minting the key.
      expect(Object.keys(policy)).not.toContain('hostDisabledReason');
      expect(scheduledWorkDisabledReason(policy)).toBe(SCHEDULED_WORK_DISABLED_REASON);
    });
  });
});

describe('resolvePlatformOwnerOrganization (#25413)', () => {
  const original = process.env[PLATFORM_OWNER_ORGANIZATION_ENV];
  afterEach(() => {
    if (original === undefined) delete process.env[PLATFORM_OWNER_ORGANIZATION_ENV];
    else process.env[PLATFORM_OWNER_ORGANIZATION_ENV] = original;
  });

  it('is spelled OS_PLATFORM_OWNER_ORGANIZATION', () => {
    expect(PLATFORM_OWNER_ORGANIZATION_ENV).toBe('OS_PLATFORM_OWNER_ORGANIZATION');
  });

  it('unset and blank answer undefined (the control)', () => {
    delete process.env[PLATFORM_OWNER_ORGANIZATION_ENV];
    expect(resolvePlatformOwnerOrganization()).toBeUndefined();
    process.env[PLATFORM_OWNER_ORGANIZATION_ENV] = '   ';
    expect(resolvePlatformOwnerOrganization()).toBeUndefined();
  });

  it('echoes an id or a slug trimmed, read live on each call', () => {
    process.env[PLATFORM_OWNER_ORGANIZATION_ENV] = '  org_platform ';
    expect(resolvePlatformOwnerOrganization()).toBe('org_platform');
    process.env[PLATFORM_OWNER_ORGANIZATION_ENV] = 'platform-ops';
    expect(resolvePlatformOwnerOrganization()).toBe('platform-ops');
  });
});
