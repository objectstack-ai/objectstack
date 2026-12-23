// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43614 — the ⌘K palette's "Switch app" group tells two packages'
 * same-named apps apart: "Current" marks the open one alone, each item has its
 * own cmdk value (cmdk selects by value, so one value selected both), and each
 * opens its own app.
 *
 * The harness is `CommandPalette.packageAppAddress-29024.test.tsx`'s.
 */

// Pays the source's first dynamic loads at collection, never inside a clocked case.
import '@object-ui/plugin-detail';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

const state = vi.hoisted(() => ({ apps: [] as Array<Record<string, unknown>> }));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));
vi.mock('../providers/MetadataProvider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../providers/MetadataProvider')>();
  return {
    ...actual,
    useMetadata: () => ({ ...actual.useMetadata(), apps: state.apps, loading: false }),
  };
});

import { CommandPalette } from './CommandPalette';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';
import { LauncherAppsProvider } from '../hooks/useLauncherApps';

// One label too: the two differ by their package alone.
const FIRST = { name: 'sales', label: 'Sales', _packageId: 'com.vendor.a', navigation: [] };
const SECOND = { name: 'sales', label: 'Sales', _packageId: 'com.vendor.b', navigation: [] };
const SOLO = { name: 'solo_app', label: 'Solo', _packageId: 'com.qa.solo', navigation: [] };

function mount(apps: Array<Record<string, unknown>>, activeApp: Record<string, unknown>) {
  state.apps = apps;
  const onAppChange = vi.fn();
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter initialEntries={[`/apps/${activeApp._packageId}?palette=1`]}>
        <LauncherAppsProvider endpoint="/me-apps-double" fetcher={(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch}>
          <CommandPaletteProvider>
            <CommandPalette
              apps={state.apps}
              activeApp={activeApp}
              objects={[]}
              onAppChange={onAppChange}
              dataSource={{ find: vi.fn(async () => ({ data: [] })), searchAll: vi.fn(async () => ({ hits: [] })) }}
            />
          </CommandPaletteProvider>
        </LauncherAppsProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return onAppChange;
}

const appItems = () => Array.from(document.querySelectorAll('[cmdk-item][data-value^="app "]'));
const isCurrent = (item: Element) => /Current$/.test(item.textContent ?? '');

afterEach(() => cleanup());

describe('the palette tells two apps of one name apart (objectstack#43614)', () => {
  it('marks the open one alone, gives each its own value, and opens the other', async () => {
    const onAppChange = mount([FIRST, SECOND, SOLO], SECOND);
    await waitFor(() => expect(appItems()).toHaveLength(3));
    expect(appItems().map(isCurrent)).toEqual([false, true, false]);
    expect(new Set(appItems().map((i) => i.getAttribute('data-value'))).size).toBe(3);
    fireEvent.click(appItems()[0]);
    await waitFor(() => expect(onAppChange.mock.calls).toEqual([['com.vendor.a']]));
  });

  it('control: apps whose names nobody shares keep their value', async () => {
    mount([FIRST, SOLO], SOLO);
    await waitFor(() => expect(appItems()).toHaveLength(2));
    expect(appItems().map((i) => i.getAttribute('data-value'))).toEqual(['app Sales sales', 'app Solo solo_app']);
    expect(appItems().map(isCurrent)).toEqual([false, true]);
  });
});
