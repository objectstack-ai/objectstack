// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38859 — the icon and colour resolvers answer as of the render
 * that made them, as the label resolver does (objectstack#38835).
 *
 * The sidebar's rows are memoised (`@object-ui/layout`'s `sameRowAnswers`,
 * objectstack#37575) and compare the previous resolver with the new one by
 * what each answers when the comparison runs. `MetadataProvider`'s object
 * scopes are refs, so a resolver that read them live answered the landed
 * colour for BOTH resolvers, the row was skipped, and the tile first drawn
 * while the object's by-name read was on the wire stayed gray.
 *
 * The context is hand-rolled the way the provider behaves: one live scope
 * store every published value reads (`readObjectScope`), and a NEW value on
 * each landing over the same store.
 *
 *  - a tile drawn while the read is on the wire takes the object's colour once
 *    it lands;
 *  - one icon or colour resolver answers what it first answered; a new
 *    resolver answers anew;
 *  - CONTROL: an object the scope never answers keeps the neutral tile.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@object-ui/components';
import { SidebarProvider } from '@object-ui/components';
import { MetadataCtx } from '@object-ui/react';
import { NavigationRenderer, type NavTargetColorResolver, type NavTargetIconResolver } from '@object-ui/layout';
import { useNavTargetColor, useNavTargetIcon } from './useNavTargetIcon';

/** Labelled entries, so only the tile depends on the object read. */
const NAVIGATION = [
  { id: 'nav_ticket', type: 'object', objectName: 'repairs_repair_ticket', label: 'Tickets' },
  { id: 'nav_gone', type: 'object', objectName: 'repairs_never_served', label: 'Never served' },
];

const TICKET = { name: 'repairs_repair_ticket', label: 'Repair Ticket', icon: 'wrench', color: 'orange' };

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

/** The sidebar, wired as `UnifiedSidebar` wires the two resolvers. */
function Sidebar() {
  const resolveTargetIcon = useNavTargetIcon();
  const resolveTargetColor = useNavTargetColor();
  return (
    <SidebarProvider defaultOpen>
      <nav aria-label="Sidebar">
        <NavigationRenderer
          items={NAVIGATION as never}
          basePath="/apps/repair_center"
          resolveTargetIcon={resolveTargetIcon}
          resolveTargetColor={resolveTargetColor}
        />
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

function tileOf(label: string): string | null | undefined {
  return screen
    .getByText(label)
    .closest('[data-sidebar="menu-button"]')
    ?.querySelector('[data-object-icon-tile]')
    ?.getAttribute('data-object-icon-tile');
}

afterEach(() => {
  cleanup();
});

describe('objectstack#38859 — a sidebar tile takes its object colour once the read lands', () => {
  it('a tile first drawn while the by-name read is on the wire takes the colour after it lands', () => {
    const { store, value } = liveScope();
    const utils = render(tree(value()));
    // Drawn before the read lands: the neutral gray tile.
    expect(tileOf('Tickets')).toBe('gray');

    // The read lands in the live store, and the provider publishes a new value.
    store.items = [TICKET];
    act(() => utils.rerender(tree(value())));

    expect(tileOf('Tickets')).toBe('orange');
  });

  it('CONTROL: an object the scope never answers keeps the gray tile', () => {
    const { store, value } = liveScope();
    const utils = render(tree(value()));
    store.items = [TICKET];
    act(() => utils.rerender(tree(value())));
    expect(tileOf('Never served')).toBe('gray');
  });
});

describe('objectstack#38859 — one icon or colour resolver answers as of the render that made it', () => {
  it('each resolver keeps its first answer over the live store; the next resolver answers anew', () => {
    const { store, value } = liveScope();
    const icons: NavTargetIconResolver[] = [];
    const colors: NavTargetColorResolver[] = [];
    function Probe() {
      icons.push(useNavTargetIcon());
      colors.push(useNavTargetColor());
      return null;
    }
    const probe = (v: unknown) => (
      <MetadataCtx.Provider value={v as never}>
        <Probe />
      </MetadataCtx.Provider>
    );
    const target = { kind: 'object', objectName: 'repairs_repair_ticket' } as const;

    const utils = render(probe(value()));
    const firstIcon = icons[icons.length - 1];
    const firstColor = colors[colors.length - 1];
    expect(firstIcon(target)).toBeUndefined();
    expect(firstColor(target)).toBeUndefined();

    store.items = [TICKET];
    utils.rerender(probe(value()));
    const nextIcon = icons[icons.length - 1];
    const nextColor = colors[colors.length - 1];

    expect(nextIcon).not.toBe(firstIcon);
    expect(nextColor).not.toBe(firstColor);
    // What the memoised row compares: the previous resolver answers what it drew.
    expect(firstIcon(target)).toBeUndefined();
    expect(firstColor(target)).toBeUndefined();
    expect(nextIcon(target)).toBe('wrench');
    expect(nextColor(target)).toBe('orange');
  });
});
