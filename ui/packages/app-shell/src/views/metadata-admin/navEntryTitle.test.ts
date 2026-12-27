// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { navEntryTitle } from './navEntryTitle';

const BASE = '/apps/com.objectstack.setup';
const PAGE = '/component/security/access-directory/position';
const t = (key: string) => key;

const setup = {
  name: 'setup',
  _packageId: 'com.objectstack.setup',
  navigation: [
    { id: 'nav_positions', type: 'url', label: 'Position list', url: `/apps/setup${PAGE}?scope=environment` },
    { id: 'nav_other', type: 'url', label: 'Another app', url: `/apps/crm${PAGE}/x` },
  ],
};

describe('navEntryTitle', () => {
  it('takes the label of an entry that names the app, while the page is on its package id (objectstack#46233)', () => {
    expect(navEntryTitle([setup], setup, BASE, `${BASE}${PAGE}`, '?scope=environment', t, 'en')).toBe('Position list');
  });

  it('takes no label from an entry of another page or another app', () => {
    expect(navEntryTitle([setup], setup, BASE, `${BASE}${PAGE}/x`, '', t, 'en')).toBeUndefined();
  });
});
