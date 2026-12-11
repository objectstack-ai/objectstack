/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40749 — a host's own menu entries end `action:bar`'s one
 * overflow menu (`ActionBarHostMenuContext`), so a list page draws one "more"
 * menu, not the bar's ⋯ and the page's ⋮ side by side.
 *
 * Three shapes, as the card asks: host entries only (the bar has no overflow
 * of its own), bar overflow only (no provider: the bar is unchanged), and both
 * (the bar's entries first, then a separator, then the host's). Plus the two
 * ways the bar used to draw nothing — its `visible` gate false, and no action
 * left at all — where the host's entries must still be drawn, alone.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider } from '@object-ui/react';
import { DropdownMenuItem, DropdownMenuLabel } from '../../../ui/dropdown-menu';
// Module scope, per AGENTS.md §测试纪律: the bar resolves its members and its
// overflow menu through the ComponentRegistry at render time.
import { ActionBarHostMenuContext } from '../action-bar';
import '../action-button';
import '../action-menu';

const LOCATION = 'list';
const MORE = 'More actions';

const INLINE = { name: 'inline', label: 'Inline', type: 'api', locations: [LOCATION] };
const SPILLED = { name: 'spilled', label: 'Spilled', type: 'api', locations: [LOCATION] };

afterEach(() => {
  vi.restoreAllMocks();
});

/** What a page hands over: its own items, with their own handler and test ids. */
function HostEntries({ onSettings }: { onSettings: () => void }) {
  return (
    <>
      <DropdownMenuItem onSelect={onSettings} data-testid="host-settings">Object settings</DropdownMenuItem>
      <DropdownMenuLabel data-testid="host-description">What this object is for.</DropdownMenuLabel>
    </>
  );
}

function renderBar({
  actions,
  host,
  visible,
}: {
  actions: Record<string, unknown>[];
  host?: React.ReactNode;
  visible?: string;
}) {
  const C = ComponentRegistry.get('action:bar');
  if (!C) throw new Error('action:bar is not registered');
  const bar = (
    // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered renderer (stable reference), not a component created during render
    <C schema={{ type: 'action:bar', location: LOCATION, maxVisible: 1, mobileMaxVisible: 1, actions, visible }} />
  );
  return render(
    <ActionProvider handlers={{ api: vi.fn(async () => ({ success: true })) }} onToast={vi.fn()}>
      {host === undefined ? bar : <ActionBarHostMenuContext.Provider value={host}>{bar}</ActionBarHostMenuContext.Provider>}
    </ActionProvider>,
  );
}

const triggers = () => screen.queryAllByRole('button', { name: MORE });

async function openMenu() {
  const [trigger] = triggers();
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return screen.findByRole('menu');
}

describe('action:bar ends its one overflow menu with the host’s entries (objectstack#40749)', () => {
  it('host entries only: the bar draws the menu for them, with its inline action still inline', async () => {
    const onSettings = vi.fn();
    renderBar({ actions: [INLINE], host: <HostEntries onSettings={onSettings} /> });
    expect(screen.getByRole('button', { name: 'Inline' })).toBeTruthy();
    expect(triggers()).toHaveLength(1);
    const menu = await openMenu();
    expect(within(menu).getByTestId('host-settings')).toBeTruthy();
    expect(within(menu).getByTestId('host-description').textContent).toBe('What this object is for.');
    expect(within(menu).queryByTestId('action-menu-host-separator')).toBeNull();
    fireEvent.click(within(menu).getByTestId('host-settings'));
    expect(onSettings).toHaveBeenCalledTimes(1);
  });

  it('bar overflow only: no provider, the bar’s menu holds its own entries and nothing else', async () => {
    renderBar({ actions: [INLINE, SPILLED] });
    expect(triggers()).toHaveLength(1);
    const menu = await openMenu();
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent?.trim())).toEqual(['Spilled']);
    expect(within(menu).queryByTestId('host-settings')).toBeNull();
  });

  it('both: the bar’s entries first, a separator, then the host’s, in one menu', async () => {
    renderBar({ actions: [INLINE, SPILLED], host: <HostEntries onSettings={vi.fn()} /> });
    expect(triggers()).toHaveLength(1);
    const menu = await openMenu();
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent?.trim())).toEqual(['Spilled', 'Object settings']);
    const separator = within(menu).getByTestId('action-menu-host-separator');
    expect(separator.compareDocumentPosition(items[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(items[0].compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a bar hidden by its own `visible` gate still draws the host’s entries, alone', async () => {
    renderBar({ actions: [INLINE, SPILLED], host: <HostEntries onSettings={vi.fn()} />, visible: '1 == 2' });
    expect(screen.queryByRole('button', { name: 'Inline' })).toBeNull();
    expect(triggers()).toHaveLength(1);
    const menu = await openMenu();
    expect(within(menu).queryAllByRole('menuitem').map((i) => i.textContent?.trim())).toEqual(['Object settings']);
  });

  it('a bar with no action left still draws the host’s entries; without them it draws nothing', async () => {
    const { unmount } = renderBar({ actions: [], host: <HostEntries onSettings={vi.fn()} /> });
    expect(triggers()).toHaveLength(1);
    unmount();
    renderBar({ actions: [] });
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('a `null` provider value is no host entries: the bar is as it was', () => {
    renderBar({ actions: [INLINE], host: null });
    expect(triggers()).toHaveLength(0);
  });
});
