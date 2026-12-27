// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { isLooseMetadataItem, isPackageLessMetadataItem } from './loose-metadata-item';

type Served = { _packageId?: unknown; _provenance?: unknown };

describe('the loose reading of a served metadata item (#42690)', () => {
  it.each<[string, Served, boolean, boolean]>([
    ['no binding at all', {}, true, true],
    ['an empty binding', { _packageId: '' }, true, true],
    ['a null binding', { _packageId: null }, true, true],
    ['the database pseudo-package', { _packageId: 'sys_metadata' }, true, true],
    ['an author\'s row', { _provenance: 'org' }, true, true],
    ['an app\'s item', { _packageId: 'com.acme.crm', _provenance: 'package' }, false, false],
    ['a customization package\'s item', { _packageId: 'com.acme.crm.custom' }, false, false],
    // The one row the two readings part on: the platform's own record.
    ['a record the platform registered', { _provenance: 'platform' }, true, false],
  ])('%s', (_label, item, packageLess, loose) => {
    expect(isPackageLessMetadataItem(item)).toBe(packageLess);
    expect(isLooseMetadataItem(item)).toBe(loose);
  });
});
