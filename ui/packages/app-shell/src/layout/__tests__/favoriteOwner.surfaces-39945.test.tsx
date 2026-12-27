// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39945 — one star per item across apps, on the surfaces that read
 * `useFavoriteElsewhere`:
 *
 * - the list-view switcher's ☆ (`useListViewFavorites` +
 *   `ObjectViewSwitcherMenu`): starred in another app, the ☆ is lit and its
 *   press opens 「已收藏于 X」 with 「在 X 中打开」 (the stored address) and
 *   「取消收藏」; it never toggles, so it never adds a second favorite nor
 *   moves the one there is. Starred here, the ☆ toggles as before;
 * - the ⋯ menus' favorites entry (`FavoriteMenuItem`, and
 *   `useObjectListFavorite` which feeds the list's ⋮ More,
 *   `ObjectViewMoreMenu`): starred elsewhere, the entry reads 「已收藏于 X」
 *   with the two choices as a submenu;
 * - the record header star's reading (`useRecordFavoriteElsewhere`, which
 *   `RecordDetailView` hands to the record context; the star itself is pinned
 *   in `@object-ui/components`' page-header harness);
 * - the ⌘K palette's Current page favorite row (`PaletteCurrentPageGroup`):
 *   starred elsewhere, it offers 「在 X 中打开」 and 「取消收藏」 as two rows.
 *
 * Harness: the real hooks and components, the real router; the favorites
 * store, the metadata app list and the navigation gates are stand-ins, and the
 * translator answers each call site's inline default.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const translate = (key: string, options?: Record<string, unknown>) =>
  String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(options?.[name] ?? ''));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: translate, language: 'en' }),
}));

const CRM = { name: 'crm', _packageId: 'com.acme.crm', label: 'CRM' };
const SALES = { name: 'sales', label: 'Sales' };
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: [CRM, SALES], loading: false }),
}));

vi.mock('../../hooks/useNavMemberGates', () => ({
  useNavMemberGates: () => ({}),
  navEntriesShownToMember: (items: unknown[]) => items,
}));

const store = vi.hoisted(() => ({
  favorites: [] as Array<{ id: string; label: string; href: string; type: string; favoritedAt: string }>,
  toggleFavorite: vi.fn(),
  removeFavorite: vi.fn(),
}));
vi.mock('../../hooks/useFavorites', () => ({
  useFavorites: () => ({
    favorites: store.favorites,
    isFavorite: (id: string) => store.favorites.some((f) => f.id === id),
    toggleFavorite: store.toggleFavorite,
    removeFavorite: store.removeFavorite,
  }),
}));
vi.mock('../../hooks/useRecentItemLabel', () => ({
  useRecentItemLabel: () => (item: { label: string }) => item.label,
}));
vi.mock('../../hooks/useNavPins', () => ({
  useNavPins: () => ({ isPinned: () => false, togglePin: vi.fn() }),
}));

import { Command, CommandList, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@object-ui/components';
import { useListViewFavorites } from '../listViewFavorites';
import { FavoriteMenuItem, useObjectListFavorite } from '../SidebarItemMenu';
import { useRecordFavoriteElsewhere } from '../favoriteOwner';
import { ObjectViewSwitcherMenu } from '../../views/objectViewSwitcherMenu';
import { ObjectViewMoreMenu } from '../../views/objectViewPageHeader';
// Reached through a dynamic import by the console sources under test: its first
// load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { PaletteCurrentPageGroup, usePaletteCurrentPageRows } from '../../chrome/PaletteCurrentPage';

const VIEW_HREF = '/apps/com.acme.crm/crm_lead/view/hot';
const starViewIn = (href: string) => {
  store.favorites = [{ id: 'view:crm_lead:hot', label: 'Hot leads', href, type: 'view', favoritedAt: '2026-12-06T00:00:00Z' }];
};

afterEach(() => {
  cleanup();
  store.favorites = [];
  store.toggleFavorite.mockReset();
  store.removeFavorite.mockReset();
});

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function Switcher({ appSegment, onClose = () => {} }: { appSegment: string; onClose?: () => void }) {
  const favorites = useListViewFavorites({ appSegment, objectName: 'crm_lead', viewIds: ['hot', 'all'] });
  return (
    <ObjectViewSwitcherMenu
      views={[
        { id: 'hot', label: 'Hot leads', type: 'grid' },
        { id: 'all', label: 'All leads', type: 'grid' },
      ] as never}
      activeViewId="all"
      onChoose={() => {}}
      onClose={onClose}
      favorites={favorites}
      t={translate as never}
    />
  );
}

function mount(node: React.ReactNode, at = '/apps/sales/crm_lead') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="*" element={<>{node}<Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

const hotStar = () =>
  screen.getByTestId('view-switcher-row-hot').querySelector('[data-testid="view-switcher-star"]') as HTMLElement;

describe('the list-view switcher ☆ (objectstack#39945)', () => {
  it('starred in another app: lit, and the press offers that app instead of toggling', async () => {
    starViewIn(VIEW_HREF);
    const onClose = vi.fn();
    mount(<Switcher appSegment="sales" onClose={onClose} />);

    const star = hotStar();
    expect(star).toHaveAttribute('aria-label', 'Starred in CRM');
    expect(star.querySelector('svg')).toHaveClass('fill-current');

    fireEvent.click(star);
    const popover = await screen.findByTestId('favorite-elsewhere-popover');
    expect(popover).toHaveTextContent('Starred in CRM');
    expect(store.toggleFavorite).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('favorite-elsewhere-open'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(VIEW_HREF));
    expect(onClose).toHaveBeenCalled();
    expect(store.toggleFavorite).not.toHaveBeenCalled();
    expect(store.removeFavorite).not.toHaveBeenCalled();
  });

  it('取消收藏 removes the one favorite, by its id', async () => {
    starViewIn(VIEW_HREF);
    mount(<Switcher appSegment="sales" />);
    fireEvent.click(hotStar());
    fireEvent.click(await screen.findByTestId('favorite-elsewhere-remove'));
    expect(store.removeFavorite).toHaveBeenCalledWith('view:crm_lead:hot');
    expect(store.toggleFavorite).not.toHaveBeenCalled();
  });

  it('starred here (either address of the app): the ☆ toggles as before, no popover', () => {
    starViewIn(VIEW_HREF);
    mount(<Switcher appSegment="crm" />, '/apps/crm/crm_lead');
    const star = hotStar();
    expect(star).toHaveAttribute('aria-label', 'Remove from favorites');
    expect(star).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(star);
    expect(screen.queryByTestId('favorite-elsewhere-popover')).toBeNull();
    expect(store.toggleFavorite).toHaveBeenCalledWith(expect.objectContaining({ id: 'view:crm_lead:hot' }));
  });

  it('not starred: the ☆ stars it in the current app', () => {
    mount(<Switcher appSegment="sales" />);
    fireEvent.click(hotStar());
    expect(store.toggleFavorite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'view:crm_lead:hot', href: '/apps/sales/crm_lead/view/hot' }),
    );
  });

  it('owned by no app (its app is gone): reads starred here in every app', () => {
    starViewIn('/apps/retired_app/crm_lead/view/hot');
    mount(<Switcher appSegment="sales" />);
    expect(hotStar()).toHaveAttribute('aria-label', 'Remove from favorites');
  });

  it('the hook refuses a toggle of a view starred elsewhere: never a second favorite, never a move', () => {
    starViewIn(VIEW_HREF);
    const { result } = renderHook(
      () => useListViewFavorites({ appSegment: 'sales', objectName: 'crm_lead', viewIds: ['hot'] }),
      { wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter> },
    );
    result.current!.toggle('hot', 'Hot leads');
    expect(store.toggleFavorite).not.toHaveBeenCalled();
    expect(result.current!.elsewhere?.('hot')).toEqual(
      expect.objectContaining({ appLabel: 'CRM', href: VIEW_HREF }),
    );
  });
});

describe('the ⋯ menus’ favorites entry (objectstack#39945)', () => {
  function ListMenu({ appSegment }: { appSegment: string }) {
    const listFavorite = useObjectListFavorite({ appSegment, objectName: 'crm_lead', label: 'Leads' });
    return (
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>more</DropdownMenuTrigger>
        <DropdownMenuContent>
          <FavoriteMenuItem
            isFavorite={!!listFavorite?.isFavorite}
            onToggle={() => listFavorite?.toggle()}
            elsewhere={listFavorite?.elsewhere}
            testId="menu-favorite"
          />
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  const starObjectIn = (href: string) => {
    store.favorites = [{ id: 'object:crm_lead', label: 'Leads', href, type: 'object', favoritedAt: '2026-12-06T00:00:00Z' }];
  };

  it('starred in another app: reads 「Starred in X」, with Open in X and Remove as a submenu', async () => {
    starObjectIn('/apps/com.acme.crm/crm_lead');
    mount(<ListMenu appSegment="sales" />);
    const entry = await screen.findByTestId('menu-favorite');
    expect(entry).toHaveTextContent('Starred in CRM');
    fireEvent.keyDown(entry, { key: 'ArrowRight' });
    fireEvent.click(entry);
    expect(await screen.findByTestId('favorite-elsewhere-open')).toHaveTextContent('Open in CRM');
    fireEvent.click(screen.getByTestId('favorite-elsewhere-remove'));
    expect(store.removeFavorite).toHaveBeenCalledWith('object:crm_lead');
    expect(store.toggleFavorite).not.toHaveBeenCalled();
  });

  it('starred here: the plain Remove from favorites toggle', async () => {
    starObjectIn('/apps/sales/crm_lead');
    mount(<ListMenu appSegment="sales" />);
    const entry = await screen.findByTestId('menu-favorite');
    expect(entry).toHaveTextContent('Remove from favorites');
    expect(entry).not.toHaveAttribute('data-favorite-elsewhere');
  });
});

const RECORD_ID = 'record:crm_lead:L1';
const RECORD_HREF = '/apps/com.acme.crm/crm_lead/record/L1';
const starRecordIn = (href: string) => {
  store.favorites = [{ id: RECORD_ID, label: 'Ada', href, type: 'record', favoritedAt: '2026-12-06T00:00:00Z' }];
};

describe('the list ⋮ More favorites entry (objectstack#39945)', () => {
  function More({ appSegment }: { appSegment: string }) {
    const listFavorite = useObjectListFavorite({ appSegment, objectName: 'crm_lead', label: 'Leads' });
    return (
      <ObjectViewMoreMenu
        importShown={false}
        setShowImport={() => {}}
        importDisabled={false}
        listFavorite={listFavorite}
        t={translate as never}
      />
    );
  }

  it('starred in another app: the entry reads 「Starred in X」, not a toggle', async () => {
    store.favorites = [{ id: 'object:crm_lead', label: 'Leads', href: '/apps/com.acme.crm/crm_lead', type: 'object', favoritedAt: '2026-12-06T00:00:00Z' }];
    mount(<More appSegment="sales" />);
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' });
    const entry = await screen.findByTestId('object-view-favorite');
    expect(entry).toHaveTextContent('Starred in CRM');
    expect(entry).toHaveAttribute('data-favorite-elsewhere');
    fireEvent.click(entry);
    expect(store.toggleFavorite).not.toHaveBeenCalled();
  });
});

describe('the record header star’s reading (objectstack#39945)', () => {
  const read = (segment: string, at = `/apps/${segment}/crm_lead/record/L1`) =>
    renderHook(() => useRecordFavoriteElsewhere(segment, RECORD_ID), {
      wrapper: ({ children }) => (
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path="*" element={<>{children}<Where /></>} />
          </Routes>
        </MemoryRouter>
      ),
    });

  it('starred in another app: names it, opens its stored address, removes the one favorite', async () => {
    starRecordIn(RECORD_HREF);
    const { result } = read('sales');
    expect(result.current?.appLabel).toBe('CRM');
    result.current!.onRemove();
    expect(store.removeFavorite).toHaveBeenCalledWith(RECORD_ID);
    expect(store.toggleFavorite).not.toHaveBeenCalled();
    result.current!.onOpen();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(RECORD_HREF));
  });

  it('starred here, not starred, or owned by no app: no reading, the star toggles', () => {
    starRecordIn(RECORD_HREF);
    expect(read('crm').result.current).toBeNull();
    cleanup();
    store.favorites = [];
    expect(read('sales').result.current).toBeNull();
    cleanup();
    starRecordIn('/apps/retired_app/crm_lead/record/L1');
    expect(read('sales').result.current).toBeNull();
  });
});

describe('the ⌘K palette’s Current page favorite row (objectstack#39945)', () => {
  function Palette({ run = (command: () => void) => command() }: { run?: (command: () => void) => void }) {
    const rows = usePaletteCurrentPageRows(
      { kind: 'record', appSegment: 'sales', objectName: 'crm_lead', recordId: 'L1' },
      { name: 'crm_lead', label: 'Lead', pluralLabel: 'Leads' },
    );
    return (
      <Command>
        <CommandList>
          <PaletteCurrentPageGroup rows={rows} run={run} />
        </CommandList>
      </Command>
    );
  }

  it('starred in another app: Open in X and Remove, never a toggle', async () => {
    starRecordIn(RECORD_HREF);
    mount(<Palette />, '/apps/sales/crm_lead/record/L1');
    expect(screen.getByTestId('palette-current-page-favorite-owner')).toHaveTextContent('Starred in CRM');
    const open = screen.getByTestId('palette-current-page-favorite-open');
    expect(open).toHaveTextContent('Open in CRM');
    fireEvent.click(open);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(RECORD_HREF));
    expect(store.toggleFavorite).not.toHaveBeenCalled();
  });

  it('its Remove row removes the one favorite by its id', () => {
    starRecordIn(RECORD_HREF);
    mount(<Palette />, '/apps/sales/crm_lead/record/L1');
    const remove = screen.getByTestId('palette-current-page-favorite');
    expect(remove).toHaveTextContent('Remove from favorites');
    fireEvent.click(remove);
    expect(store.removeFavorite).toHaveBeenCalledWith(RECORD_ID);
    expect(store.toggleFavorite).not.toHaveBeenCalled();
  });

  it('CONTROL: starred here, one toggle row and no Open in X', () => {
    starRecordIn('/apps/sales/crm_lead/record/L1');
    mount(<Palette />, '/apps/sales/crm_lead/record/L1');
    expect(screen.queryByTestId('palette-current-page-favorite-open')).toBeNull();
    fireEvent.click(screen.getByTestId('palette-current-page-favorite'));
    expect(store.toggleFavorite).toHaveBeenCalledWith(expect.objectContaining({ id: RECORD_ID }));
    expect(store.removeFavorite).not.toHaveBeenCalled();
  });
});
