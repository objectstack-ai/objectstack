// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#48137] The platform release a package with upgrade scripts states. */

import { rangeAdmitsVersion } from '@objectstack/metadata-core';
import { describe, expect, it } from 'vitest';

import { raisePlatformRange, requireUpgradeScriptPlatform } from './upgrade-script-platform.js';

const scripts = [{ name: 'fix' }];

describe('raisePlatformRange', () => {
  it.each([
    ['>=19.0.0', '>=19.2.0'],
    ['*', '>=19.2.0'],
    ['^19.1.0', '>=19.2.0 ^19.1.0'],
    ['>=17 <20', '>=19.2.0 >=17 <20'],
    ['18.0.0 - 20.1.0', '19.2.0 - 20.1.0'],
    ['^18.0.0 || ^19.0.0', '>=19.2.0 ^19.0.0'],
    ['^19.4.0', '^19.4.0'],
    ['>=19.2.0', '>=19.2.0'],
    ['20.x', '20.x'],
    ['^18.0.0', undefined],
    ['19.1.0', undefined],
    ['latest', 'latest'],
  ])('%s becomes %s', (range, expected) => {
    const raised = raisePlatformRange(range);
    expect(raised).toBe(expected);
    if (raised === undefined || raised === 'latest') return;
    // What an install reads: nothing before the release, and everything from it on that was admitted.
    for (const version of ['0.0.0', '17.0.0', '18.9.0', '19.0.0', '19.1.9']) expect(rangeAdmitsVersion(raised, version)).toBe(false);
    for (const version of ['19.2.0', '19.4.1', '20.0.0', '20.1.0', '21.0.0']) {
      expect(rangeAdmitsVersion(raised, version)).toBe(rangeAdmitsVersion(range, version));
    }
  });
});

describe('requireUpgradeScriptPlatform', () => {
  it('leaves a stack without scripts as it is', () => {
    const stack = { manifest: { id: 'a' }, upgradeScripts: [], packages: [{ manifest: { id: 'b' } }] };
    expect(requireUpgradeScriptPlatform(stack)).toEqual({ stack, raised: [], refusals: [] });
    expect(requireUpgradeScriptPlatform(stack).stack).toBe(stack);
  });

  it('writes the release beside what `engines` states already', () => {
    const { stack, raised } = requireUpgradeScriptPlatform({ manifest: { id: 'a', engines: { protocol: '^19' } }, upgradeScripts: scripts });
    expect(stack.manifest).toEqual({ id: 'a', engines: { protocol: '^19', platform: '>=19.2.0' } });
    expect(raised).toEqual(["manifest.engines.platform: '>=19.2.0'"]);
  });

  it('raises only the packages that carry a script, and the manifest the install judges first', () => {
    const { stack } = requireUpgradeScriptPlatform({
      manifest: { id: 'a' }, packages: [{ manifest: { id: 'b', upgradeScripts: scripts } }, { manifest: { id: 'c' } }],
    });
    expect(stack).toEqual({
      manifest: { id: 'a', engines: { platform: '>=19.2.0' } },
      packages: [{ manifest: { id: 'b', upgradeScripts: scripts, engines: { platform: '>=19.2.0' } } }, { manifest: { id: 'c' } }],
    });
  });

  it('refuses a range that leaves no release', () => {
    const { refusals } = requireUpgradeScriptPlatform({ manifest: { engines: { platform: '^18.0.0' } }, upgradeScripts: scripts });
    expect(refusals).toEqual([expect.objectContaining({
      code: 'upgrade-script-platform-range', path: 'manifest.engines.platform', message: expect.stringContaining('19.2.0 or later'),
    })]);
  });
});
