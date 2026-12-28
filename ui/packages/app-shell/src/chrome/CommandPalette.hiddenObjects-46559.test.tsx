// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46559 — an app that lists no object is searched over every
 * object in hand; an app that lists some and hides every one of them from this
 * member is not searched at all. An empty list of shown objects used to read
 * as the first in both cases, so ⌘K found records of the objects the menu hid.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

// The record preview's key fields draw through `lazy()`: load the detail entry
// at module scope, so its cost is paid at import (ui/AGENTS.md, lazy boundaries).
import '@object-ui/plugin-detail';
import '@objectstack/formula/eval-permissions';

import { CommandPalette } from './CommandPalette';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';

const HIDDEN = { id: 'nav_payroll', type: 'object', objectName: 'payroll', label: 'Payroll', visible: false };
const SHOWN = { id: 'nav_orders', type: 'object', objectName: 'sales_order', label: 'Orders' };
const HOME = { id: 'nav_home', type: 'page', pageName: 'home', label: 'Home' };
const NAMES = ['payroll', 'sales_order', 'stranger'];
const OBJECTS = NAMES.map((name) => ({ name, label: name, fields: { name: { type: 'text', label: 'Name' } } }));

const find = vi.fn(async (name: string) => ({ data: [{ id: `${name}-1`, name: `Release ${name}` }] }));

/** The objects ⌘K searched for the words `release` in an app with this menu. */
async function searchedIn(menu: object): Promise<string[]> {
  const app = { name: 'erp_46559', label: 'Northwind ERP', ...menu };
  render(
    <MemoryRouter initialEntries={['/apps/erp_46559/page/start?palette=1']}>
      <CommandPaletteProvider>
        <CommandPalette apps={[app]} activeApp={app} objects={OBJECTS} onAppChange={() => {}} dataSource={{ find }} />
      </CommandPaletteProvider>
    </MemoryRouter>,
  );
  fireEvent.change(document.querySelector('[cmdk-input]')!, { target: { value: 'release' } });
  // The search's debounce runs out and its answers land.
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  return find.mock.calls.map(([name]) => name);
}

beforeEach(() => {
  vi.useFakeTimers();
  find.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("objectstack#46559 — ⌘K's record search and hidden object entries", () => {
  it.each([
    ['in `navigation`', { navigation: [HOME, HIDDEN] }],
    ['in areas', { areas: [{ id: 'people', label: 'People', navigation: [HIDDEN] }, { id: 'start', label: 'Start', navigation: [HOME] }] }],
  ])('every object entry hidden, %s: no search is sent', async (_where, menu) => {
    expect(await searchedIn(menu)).toEqual([]);
  });

  it('one object entry shown: that object alone', async () => {
    expect(await searchedIn({ navigation: [SHOWN, HIDDEN] })).toEqual(['sales_order']);
  });

  it('no object entry in the app: every object in hand', async () => {
    expect(await searchedIn({ navigation: [HOME] })).toEqual(NAMES);
  });
});
