// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38454 — a conversation starred on an app's `ai:chat` page
 * reopens on that page; one starred in the drawer, or stored before, keeps
 * opening in the drawer.
 *
 * - `conversationFavoriteItem` stores the address a host other than the
 *   drawer hands it as the entry's `href`; with none it stores the drawer's
 *   `/ai…` address, as before.
 * - `conversationFavoritePage` names the page a favourite reopens on: its
 *   `href` when that is not an `/ai…` address, else nothing.
 *
 * The sidebar row's click is pinned in
 * `UnifiedSidebar.conversationFavorites-37863.test.tsx`, and the page's ☆ in
 * `console/ai/__tests__/AppAskPage-37788.test.tsx`.
 */

import { describe, expect, it } from 'vitest';
import type { FavoriteItem } from '../../context/FavoritesProvider';
import {
  conversationFavoriteItem,
  conversationFavoritePage,
  conversationFavoriteTarget,
} from '../conversationFavorites';

const PAGE_HREF = '/apps/crm/component/ai/chat?c=c-1';
const stored = (item: Omit<FavoriteItem, 'favoritedAt'>): FavoriteItem => ({
  ...item,
  favoritedAt: '2026-12-01T00:00:00.000Z',
});

describe('conversationFavoriteItem with a host address (objectstack#38454)', () => {
  it('stores the page address as the href, the rest as the drawer stores it', () => {
    expect(conversationFavoriteItem({ conversationId: 'c-1', agent: 'ask', label: 'Leave', href: PAGE_HREF })).toEqual({
      id: 'conversation:c-1',
      label: 'Leave',
      href: PAGE_HREF,
      type: 'conversation',
      conversationId: 'c-1',
      agent: 'ask',
    });
  });

  it('with no host address, stores the drawer address', () => {
    expect(conversationFavoriteItem({ conversationId: 'c-1', agent: 'ask', label: 'Leave' }).href).toBe('/ai/ask/c-1');
  });
});

describe('conversationFavoritePage (objectstack#38454)', () => {
  it('a favourite the page starred reopens on the page', () => {
    const item = stored(conversationFavoriteItem({ conversationId: 'c-1', agent: 'ask', label: 'Leave', href: PAGE_HREF }));
    expect(conversationFavoritePage(item)).toBe(PAGE_HREF);
  });

  it('a favourite the drawer starred has no page, and opens its drawer target', () => {
    const item = stored(conversationFavoriteItem({ conversationId: 'c-1', agent: 'ask', label: 'Leave' }));
    expect(conversationFavoritePage(item)).toBeUndefined();
    expect(conversationFavoriteTarget(item)).toEqual({ agent: 'ask', conversationId: 'c-1' });
  });

  it.each([
    ['/ai/ask/c-1', 'an agent conversation address'],
    ['/ai', 'the bare drawer address'],
    ['/ai?new=1', 'a drawer address with a query'],
  ])('a stored favourite whose href is %s (%s) has no page', (href) => {
    const item: FavoriteItem = {
      id: 'conversation:c-1',
      label: 'Leave',
      href,
      type: 'conversation',
      conversationId: 'c-1',
      agent: 'ask',
      favoritedAt: '2026-11-27T00:00:00.000Z',
    };
    expect(conversationFavoritePage(item)).toBeUndefined();
  });

  it('an address that only starts with the letters ai is a page', () => {
    const item = stored({ id: 'conversation:c-1', label: 'Leave', href: '/aircraft?c=c-1', type: 'conversation', conversationId: 'c-1' });
    expect(conversationFavoritePage(item)).toBe('/aircraft?c=c-1');
  });

  it('any other favourite has no page', () => {
    const record = stored({ id: 'record:account:1', label: 'Acme', href: '/apps/crm/account/record/1', type: 'record' });
    expect(conversationFavoritePage(record)).toBeUndefined();
  });
});
