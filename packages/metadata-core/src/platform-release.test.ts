// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import { resolveInstalledSpecVersion } from './artifact-forward-conversion.js';
import {
  assertPlatformRelease,
  checkPlatformRelease,
  describePlatformUnmetAtStart,
  isPlatformIncompatibleError,
  platformIncompatibleAnswer,
} from './platform-release.js';
import { lowestAdmittedVersionAbove } from './protocol-handshake.js';

const app = (platform?: unknown, id = 'app') => ({ id, engines: { protocol: '^19', ...(platform === undefined ? {} : { platform }) } });

function refusalOf(body: unknown, release: string) {
  try {
    assertPlatformRelease(body, release, () => {});
  } catch (err) {
    if (isPlatformIncompatibleError(err)) return platformIncompatibleAnswer(err);
    throw err;
  }
  return undefined;
}

describe('engines.platform against the running release', () => {
  it.each([
    // range, running release, needed release (null: unmet, and no newer one would do)
    ['>=19.2.0', '19.1.0', '19.2.0'],
    ['>=19.1.1', '19.1.0', '19.1.1'],
    ['^19.2', '19.1.9', '19.2.0'],
    ['>19.1', '19.1.0', '19.2.0'],
    ['>19.1.0', '19.1.0', '19.1.1'],
    ['19.2.x', '19.1.0', '19.2.0'],
    ['>=18 <19 || >=19.3.0', '19.1.0', '19.3.0'],
    ['^21 || ^20', '19.1.0', '20.0.0'],
    ['^18', '19.1.0', null],
    ['>=4.0 <5', '19.1.0', null],
    ['>=19.3.0 <19.2.0', '19.1.0', null],
  ])('%s on %s is refused', (range, release, minimum) => {
    const answer = refusalOf(app(range), release);
    expect(answer).toMatchObject({ status: 422, code: 'OS_PLATFORM_INCOMPATIBLE' });
    expect(answer!.details).toEqual({
      platformVersion: release,
      unmet: [{ packageId: 'app', requiredRange: range }],
      ...(minimum === null ? {} : { minimumVersion: minimum }),
    });
    expect(answer!.message).toContain(release);
    expect(answer!.message).toContain(range);
    if (minimum !== null) expect(answer!.message).toContain(`${minimum} or later`);
  });

  it.each([
    ['>=19.2.0', '19.2.0'],
    ['^19', '19.1.0'],
    ['*', '19.1.0'],
    // A prerelease counts as its release, and one of an earlier release does not.
    ['>=19.2.0', '19.2.0-next.3'],
    ['>=19.1.0', '19.1.0-next.20261228.1'],
  ])('%s on %s is met, without a word', (range, release) => {
    const warn = vi.fn();
    assertPlatformRelease(app(range), release, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a prerelease of an earlier release does not meet the range, and is named as it runs', () => {
    expect(refusalOf(app('>=19.2.0'), '19.1.0-next.3')!.details.platformVersion).toBe('19.1.0-next.3');
  });

  it.each([['workspace:*'], ['latest'], ['>=19.2.0-next.3'], ['>=19.2.0 || latest'], [`>=${'9'.repeat(200)}`]])(
    'the unreadable range %s admits with one warning that names it', (range) => {
      const warn = vi.fn();
      assertPlatformRelease(app(range), '19.1.0', warn);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain(`'${range}'`);
    },
  );

  it.each([[null], ['unknown'], ['main-1f2e3d4']])('a running release that cannot be read (%s) admits with a warning', (release) => {
    const warn = vi.fn();
    assertPlatformRelease(app('>=99'), release, warn);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it.each([[app()], [app('')], [app(19)], [{ id: 'x' }], [{ id: 'x', engines: null }], [null], ['text']])(
    'a body that declares no range is not judged and not warned about: %j', (body) => {
      const warn = vi.fn();
      assertPlatformRelease(body, '19.1.0', warn);
      assertPlatformRelease(body, null, warn);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('every package of an app counts, flat or compiled, and the needed release suits them all', () => {
    const packages = [{ manifest: app('>=19.2.0', 'inner') }, { manifest: app('>=19.3.0', 'other') }, { manifest: app('^19', 'fits') }];
    for (const body of [{ ...app(), packages }, { manifest: app(), id: 'app', packages }]) {
      expect(refusalOf(body, '19.1.0')!.details).toEqual({
        platformVersion: '19.1.0',
        unmet: [{ packageId: 'inner', requiredRange: '>=19.2.0' }, { packageId: 'other', requiredRange: '>=19.3.0' }],
        minimumVersion: '19.3.0',
      });
    }
  });

  it('names no release when none suits every package', () => {
    const body = { ...app('>=19.3.0'), packages: [{ manifest: app('<19.2.0', 'inner') }] };
    expect(refusalOf(body, '19.1.0')!.details).toEqual({
      platformVersion: '19.1.0',
      unmet: [{ packageId: 'app', requiredRange: '>=19.3.0' }],
    });
  });

  it('an app listed among its own packages is named once', () => {
    const body = { ...app('>=19.2.0'), packages: [{ manifest: app('>=19.2.0') }] };
    expect(checkPlatformRelease(body, '19.1.0').unmet).toHaveLength(1);
  });

  it('judges the installed platform packages by default, never the OS_RUNTIME_VERSION label', () => {
    vi.stubEnv('OS_RUNTIME_VERSION', '99.0.0');
    try {
      expect(checkPlatformRelease(app('*')).platformVersion).toBe(resolveInstalledSpecVersion());
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a start gets one line with the app and both versions, or nothing', () => {
    const line = describePlatformUnmetAtStart(app('>=19.2.0'), 'app', '19.1.0');
    expect(line).toContain("'app'");
    expect(line).toContain('19.2.0 or later');
    expect(line).toContain('19.1.0');
    expect(describePlatformUnmetAtStart(app('>=19.1.0'), 'app', '19.1.0')).toBeUndefined();
  });

  it('lowestAdmittedVersionAbove answers null for what it cannot read', () => {
    expect(lowestAdmittedVersionAbove('latest', '19.1.0')).toBeNull();
    expect(lowestAdmittedVersionAbove('>=20', '19.1.0-next.1')).toBeNull();
  });
});
