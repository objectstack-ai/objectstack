// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38835 — an unlabelled object entry in the app sidebar shows its
 * object's label once the by-name read of that object lands, not the object's
 * machine name.
 *
 * The cloud#2021 letter-A ruling: an ABSENT nav label shows, at render time,
 * the CURRENT label of what the entry opens. The sidebar's rows are memoised
 * (`@object-ui/layout`'s `sameRowAnswers`, objectstack#37575) and compare the
 * previous label resolver with the new one by what each answers when the
 * comparison runs. `MetadataProvider`'s object scopes are refs, so a resolver
 * that read them live answered the landed label for BOTH resolvers, the row
 * was skipped, and the machine name it was first drawn with stayed. Deep links
 * into an app's object page met it most of the time, with or without a view
 * published on the object.
 *
 * The context here is hand-rolled the way the provider behaves: one live scope
 * store that every published value reads (`readObjectScope`), and a NEW value
 * on each landing (the provider's version bump), over the same store.
 *
 *  - a row drawn while the read is on the wire shows the label once it lands;
 *  - it keeps the object's label after a later landing composes the object's
 *    views (a view published on the object), the card's "after" half;
 *  - one resolver answers what it first answered; a new resolver answers anew;
 *  - CONTROL: a target the scope never answers keeps its machine name.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@object-ui/components';
import { SidebarProvider } from '@object-ui/components';
import { MetadataCtx } from '@object-ui/react';
import { NavigationRenderer, type NavTargetLabelResolver } from '@object-ui/layout';
import { useNavTargetLabel } from './useNavTargetLabel';

/** The app's navigation, as `GET /meta/app/repair_center/bundle` serves it: no entry carries a label. */
const NAVIGATION = [
  { id: 'nav_ticket', type: 'object', objectName: 'repairs_repair_ticket' },
  { id: 'nav_asset', type: 'object', objectName: 'repairs_repair_asset' },
  { id: 'nav_gone', type: 'object', objectName: 'repairs_never_served' },
];

const TICKET = { name: 'repairs_repair_ticket', label: 'Repair Ticket' };
const ASSET = { name: 'repairs_repair_asset', label: 'Repair Asset' };

/** The provider's live scope store: the by-name answers landed so far. */
function liveScope() {
  const store = { items: [] as Array<Record<string, unknown>> };
  /** One published context value, as `MetadataProvider` builds one per version. */
  const value = () => ({
    apps: [],
    get objects() {
      return [];
    },
    dashboards: [],
    reports: [],
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
    // Nothing has loaded the whole registry: the sidebar reads by name.
    getTypeStatus: () => 'idle' as const,
    readObjectScope: (scope: { names?: readonly string[] }) => {
      const objects = store.items.filter((it) => scope.names?.includes(it.name as string));
      return { objects, served: objects, missing: [], settled: true };
    },
  });
  return { store, value };
}

/** The sidebar, wired as `UnifiedSidebar` wires it. */
function Sidebar() {
  const resolveTargetLabel = useNavTargetLabel({ byName: true });
  return (
    <SidebarProvider defaultOpen>
      <nav aria-label="Sidebar">
        <NavigationRenderer items={NAVIGATION as never} basePath="/apps/repair_center" resolveTargetLabel={resolveTargetLabel} />
      </nav>
    </SidebarProvider>
  );
}

function tree(value: unknown) {
  return (
    <MemoryRouter initialEntries={['/apps/repair_center/repairs_repair_ticket']}>
      <MetadataCtx.Provider value={value as never}>
        <Sidebar />
      </MetadataCtx.Provider>
    </MemoryRouter>
  );
}

const sidebar = () => within(screen.getByRole('navigation', { name: 'Sidebar' }));

afterEach(() => {
  cleanup();
});

describe('objectstack#38835 — the sidebar shows an unlabelled object entry by its label once the read lands', () => {
  it('a row first drawn while the by-name read is on the wire shows the label after it lands', () => {
    const { store, value } = liveScope();
    const utils = render(tree(value()));
    // Drawn before the read lands: the ladder's machine-name backstop.
    expect(sidebar().getByRole('link', { name: 'repairs_repair_ticket' })).toBeInTheDocument();

    // The reads land in the live store, and the provider publishes a new value.
    store.items = [TICKET, ASSET];
    act(() => utils.rerender(tree(value())));

    expect(sidebar().getByRole('link', { name: 'Repair Ticket' })).toHaveAttribute('href', '/apps/repair_center/repairs_repair_ticket');
    expect(sidebar().getByRole('link', { name: 'Repair Asset' })).toHaveAttribute('href', '/apps/repair_center/repairs_repair_asset');
    expect(sidebar().queryByText('repairs_repair_ticket')).toBeNull();
    expect(sidebar().queryByText('repairs_repair_asset')).toBeNull();
  });

  it("keeps the object's label after a later landing composes the object's published views", () => {
    const { store, value } = liveScope();
    const utils = render(tree(value()));
    store.items = [TICKET, ASSET];
    act(() => utils.rerender(tree(value())));

    // A view published on the asset: the object now carries its merged views.
    store.items = [
      TICKET,
      { ...ASSET, listViews: { 'repairs_repair_asset.default': { name: 'repairs_repair_asset.default', type: 'grid' } } },
    ];
    act(() => utils.rerender(tree(value())));

    expect(sidebar().getByRole('link', { name: 'Repair Ticket' })).toBeInTheDocument();
    expect(sidebar().getByRole('link', { name: 'Repair Asset' })).toBeInTheDocument();
  });

  it('CONTROL: an object the scope never answers keeps its machine name', () => {
    const { store, value } = liveScope();
    const utils = render(tree(value()));
    store.items = [TICKET, ASSET];
    act(() => utils.rerender(tree(value())));
    expect(sidebar().getByRole('link', { name: 'repairs_never_served' })).toBeInTheDocument();
  });
});

describe('objectstack#38835 — one resolver answers as of the render that made it', () => {
  it('a resolver keeps its first answer over the live store; the next resolver answers anew', () => {
    const { store, value } = liveScope();
    const seen: NavTargetLabelResolver[] = [];
    function Probe() {
      seen.push(useNavTargetLabel({ byName: true }));
      return null;
    }
    const probe = (v: unknown) => (
      <MetadataCtx.Provider value={v as never}>
        <Probe />
      </MetadataCtx.Provider>
    );
    const target = { kind: 'object', objectName: 'repairs_repair_ticket' } as const;

    const utils = render(probe(value()));
    const first = seen[seen.length - 1];
    expect(first(target)).toBeUndefined();

    store.items = [TICKET];
    utils.rerender(probe(value()));
    const next = seen[seen.length - 1];

    expect(next).not.toBe(first);
    // What the memoised row compares: the previous resolver answers what it drew.
    expect(first(target)).toBeUndefined();
    expect(next(target)).toBe('Repair Ticket');
  });
});
