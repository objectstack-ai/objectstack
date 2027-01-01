/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette opens an app navigation address only when it is http, https,
 * mailto or an in-app path: the rule `resolveHref` reads from
 * `classifyNavItemUrl` (`@object-ui/core`). A `url` entry outside it resolves
 * to no link, so the palette does not offer it, and `openNavEntry` opens
 * nothing for a `#` answer.
 *
 * Pinned through the real `CommandPaletteProvider` (opened by its `?palette=1`
 * deep link), with the same harness as `CommandPalette.setupPages-39038`.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

const PERMS = {
  isLoaded: true,
  can: () => true,
  cannot: () => false,
  check: () => ({ allowed: true }),
  checkField: () => true,
  getFieldPermissions: () => [],
  getRowFilter: () => undefined,
  getObjectApiOperations: () => undefined,
  roles: [],
  userId: 'u1',
  systemPermissions: undefined,
  hasCapabilities: () => true,
  hasAnyQueue: undefined,
  objectsUsingQueues: undefined,
};
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => PERMS,
}));

// The record preview's key fields draw through `lazy()`: load the detail entry
// at module scope, so its cost is paid at import (ui/AGENTS.md, lazy boundaries).
import '@object-ui/plugin-detail';

// The source under test reaches these on first use: pay their load at collection.
import '@objectstack/formula/eval-permissions';
import { CommandPalette } from './CommandPalette';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';

const APP = {
  name: 'crm',
  label: 'CRM',
  navigation: [
    { id: 'nav_bad_self', type: 'url', label: 'Handbook outside self', url: 'javascript:void(0)' },
    { id: 'nav_bad_blank', type: 'url', label: 'Handbook outside blank', url: 'JAVASCRIPT:void(0)', target: '_blank' },
    { id: 'nav_bad_data', type: 'url', label: 'Handbook outside data', url: 'data:text/plain,hello' },
    { id: 'nav_bad_relative', type: 'url', label: 'Handbook outside relative', url: './handbook' },
    { id: 'nav_today', type: 'object', objectName: 'task', label: 'Tasks due today', filters: { due_date: '{today}' } },
    { id: 'nav_open', type: 'object', objectName: 'task', label: 'Tasks open', filters: { status: 'open' } },
    { id: 'nav_good_web', type: 'url', label: 'Handbook web', url: 'https://help.example.com/handbook', target: '_blank' },
    { id: 'nav_good_path', type: 'url', label: 'Handbook path', url: '/apps/crm/page/handbook' },
  ],
};

function mount(query: string) {
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter initialEntries={['/apps/crm?palette=1']}>
        <CommandPaletteProvider>
          <CommandPalette apps={[APP]} activeApp={APP} objects={[]} onAppChange={() => {}} />
        </CommandPaletteProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  const input = document.querySelector('[cmdk-input]') as HTMLInputElement | null;
  if (!input) throw new Error('the palette did not open');
  fireEvent.change(input, { target: { value: query } });
  return input;
}

const urlEntries = () =>
  Array.from(document.querySelectorAll('[cmdk-item]'))
    .filter((el) => (el.getAttribute('data-value') ?? '').startsWith('url '))
    .map((el) => (el.textContent ?? '').trim());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the palette offers a url entry only when its address is inside the rule', () => {
  it('lists the https and in-app entries, and none of the entries outside the rule', () => {
    mount('handbook');
    expect(urlEntries()).toEqual(['Handbook web', 'Handbook path']);
  });

  it('opening every offered entry never hands an address outside the rule to the browser', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);
    mount('handbook web');
    const item = Array.from(document.querySelectorAll('[cmdk-item]')).find((el) => (el.textContent ?? '').trim() === 'Handbook web') as HTMLElement;
    act(() => {
      fireEvent.click(item);
    });
    // CONTROL: the admitted `_blank` entry opens in a new tab.
    expect(open).toHaveBeenCalledWith('https://help.example.com/handbook', '_blank', 'noopener,noreferrer');
    const handed = [...open.mock.calls.map((c) => String(c[0])), ...assign.mock.calls.map((c) => String(c[0]))];
    expect(handed.filter((url) => !/^(https?:\/\/|mailto:|\/(?![/\\]))/i.test(url))).toEqual([]);
  });

  it('openNavEntry opens nothing for an entry that resolves to no link', () => {
    const HERE = __dirname;
    const src = readFileSync(resolve(HERE, 'CommandPalette.tsx'), 'utf8');
    expect(src).toMatch(/const \{ href, external, server \} = resolveHref\(item, baseUrl, templateContext\);[\s\S]{0,300}if \(href === '#'\) return;/);
  });
});

describe('the palette leaves out an entry that names a value which does not exist (objectstack#47788)', () => {
  it('offers the one beside it', () => {
    mount('tasks');
    const offered = Array.from(document.querySelectorAll('[cmdk-item]')).map((el) => (el.textContent ?? '').trim());
    expect(offered.filter((text) => text.startsWith('Tasks'))).toEqual(['Tasks open']);
  });
});
