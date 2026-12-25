// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { rangeAdmitsVersion } from '@objectstack/metadata-core';
import { installedVersionRange } from './packageDependencyRange';

describe('installedVersionRange (objectstack#44767)', () => {
  it.each([
    ['7.1.0', '^7.0.0'],
    ['1.0.0', '^1.0.0'],
    ['12.3.4+build.7', '^12.0.0'],
    ['0.4.2', '^0.4.0'],
    ['0.0.3', '^0.0.3'],
    ['0.0.0', '^0.0.0'],
  ])('%s gives %s, a range the platform reads as admitting that version', (version, range) => {
    expect(installedVersionRange(version)).toBe(range);
    // The one range reader the install doors use, not a second reading here.
    expect(rangeAdmitsVersion(range, version)).toBe(true);
  });

  it.each([['2.0.0-beta.1'], ['1.0'], ['latest'], [''], [undefined], [7]])('%s cannot be read: the box stays empty', (version) => {
    expect(installedVersionRange(version)).toBe('');
  });
});
