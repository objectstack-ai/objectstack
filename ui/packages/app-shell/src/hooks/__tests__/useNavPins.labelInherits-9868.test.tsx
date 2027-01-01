/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Pinning a navigation entry with NO `label` stores text, not `undefined`
 * (objectui#9868).
 *
 * `togglePin` writes a portable `type: 'nav'` favorite record. It used to copy
 * `item.label` verbatim, which is `undefined` for an entry that inherits its
 * target's label at render time — a record whose `label: string` member then
 * held nothing. It now stores `resolveNavItemLabel(item)`: the machine-name
 * text the renderer falls back to (the sidebar renders the live nav tree's
 * label for a nav pin, so this stored text is a placeholder, like the one
 * `migrateLegacyNavPins` writes). CONTROL: an authored label is stored verbatim.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const favorites = vi.hoisted(() => ({
  addFavorite: vi.fn(),
  removeFavorite: vi.fn(),
  setPinned: vi.fn(),
}));

vi.mock('../../context/FavoritesProvider', () => ({
  useFavorites: () => ({ favorites: [], pinnedNavIds: new Set<string>(), ...favorites }),
}));

// The source under test reaches these on first use: pay their load at collection.
import '@objectstack/formula/eval-permissions';
import { useNavPins } from '../useNavPins';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('objectui#9868 — pinning a label-less nav entry', () => {
  it('stores the machine-name text the renderer falls back to, never undefined', () => {
    const { result } = renderHook(() => useNavPins());
    result.current.togglePin('nav_page', true, { id: 'nav_page', type: 'page', pageName: 'my_page' }, '/apps/crm');

    expect(favorites.addFavorite).toHaveBeenCalledTimes(1);
    const record = favorites.addFavorite.mock.calls[0][0];
    expect(record).toMatchObject({ id: 'nav:nav_page', type: 'nav', navId: 'nav_page', label: 'my_page' });
    expect(typeof record.label).toBe('string');
  });

  it('control: an authored label is stored verbatim', () => {
    const { result } = renderHook(() => useNavPins());
    result.current.togglePin(
      'nav_home',
      true,
      { id: 'nav_home', type: 'page', pageName: 'home', label: 'Team Home' },
      '/apps/crm',
    );
    expect(favorites.addFavorite.mock.calls[0][0]).toMatchObject({ label: 'Team Home' });
  });
});

describe('objectstack#47788 — pinning an entry that names a value which does not exist', () => {
  it('stores no address, so no list of every record', () => {
    const app = { name: 'crm', navigation: [] };
    const { result } = renderHook(() => useNavPins({ app, apps: [app] }));
    const entry = { id: 'nav_today', type: 'object' as const, objectName: 'task', label: 'Due today' };
    result.current.togglePin('nav_today', true, { ...entry, filters: { due_date: '{today}' } }, '/apps/crm');
    expect(favorites.addFavorite.mock.calls[0][0]).toMatchObject({ navId: 'nav_today', href: '' });
    // CONTROL: a condition that holds is stored with its address.
    result.current.togglePin('nav_today', true, { ...entry, filters: { status: 'open' } }, '/apps/crm');
    expect(favorites.addFavorite.mock.calls[1][0].href).toMatch(/\/task\/data\?filter/);
  });
});
