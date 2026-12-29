/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette offers `doc` and `action` navigation entries
 * (objectstack#39168).
 *
 * - A doc entry is found by its label, the doc and book it names, its
 *   `keywords` and its groups; it is offered only when the sidebar's
 *   readability answer (`useNavDocTargetCheck`) would draw it, and opens the
 *   address its sidebar row opens.
 * - An action entry is found the same way, by its action's name for a machine
 *   name; it is drawn in its own group after every navigation result, carries
 *   a "runs" marker, and Enter on it runs it through the sidebar's dispatcher
 *   (`useNavActionDispatch`). An action that declares no `confirmText` is asked
 *   first, in the runner's own confirm dialog, with Cancel focused; one that
 *   declares its own is asked that, unchanged.
 *
 * The action runs through the real `ActionProvider` / `ActionRunner`, whose
 * `onConfirm` draws the console's `ActionConfirmDialog`, as the console's
 * runtime does; only the action's `api` handler and the metadata read are
 * stand-ins.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, act, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { ActionProvider } from '@object-ui/react';
import { resolveHref, type DocNavTarget } from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

/** The member holds every permission but `denied_39168`. */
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
  hasCapabilities: (perms: string[]) => !perms.includes('denied_39168'),
  hasAnyQueue: undefined,
  objectsUsingQueues: undefined,
};
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => PERMS,
}));

/** The `action` metadata the dispatcher reads, by name (the package-scoped read's stand-in). */
const getItem = vi.fn();
vi.mock('../providers/MetadataProvider', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown> & { useMetadata: () => Record<string, unknown> }>();
  return { ...actual, useMetadata: () => ({ ...actual.useMetadata(), getItem }) };
});

/**
 * The sidebar's readability answer for `doc` entries: `undefined` (not known
 * yet, every entry passes) or the docs the member may read.
 */
let readableDocs: Set<string> | undefined;
const docCheckTrees = vi.fn();
vi.mock('../hooks/useNavDocTargetCheck', () => ({
  useNavDocTargetCheck: (trees: unknown) => {
    docCheckTrees(trees);
    const docs = readableDocs;
    return docs ? ({ doc }: DocNavTarget) => doc === undefined || docs.has(doc) : undefined;
  },
}));

// The record preview's key fields draw through `lazy()`: load the detail entry
// at module scope, so its cost is paid at import (ui/AGENTS.md, lazy boundaries).
import '@object-ui/plugin-detail';

import { CommandPalette } from './CommandPalette';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';
import { ActionConfirmDialog, type ConfirmDialogState } from '../views/ActionConfirmDialog';

/** A doc entry: a page in a book. */
const GUIDE = { id: 'nav_guide', type: 'doc', label: 'Admin Guide', book: 'admin_book', doc: 'admin_guide', keywords: ['Manual'] };

const APP = {
  name: 'ops_39168',
  label: 'Operations',
  _packageId: 'com.acme.ops',
  navigation: [
    { id: 'nav_export_page', type: 'page', pageName: 'export_center', label: 'Export Center' },
    { id: 'nav_export_run', type: 'action', label: 'Export Data', actionDef: { actionName: 'export_data' } },
    {
      id: 'nav_purge',
      type: 'action',
      label: 'Purge Cache',
      keywords: ['Flush'],
      actionDef: { actionName: 'purge_cache' },
    },
    {
      id: 'group_help',
      type: 'group',
      label: 'Help',
      children: [
        GUIDE,
        { id: 'nav_secret_doc', type: 'doc', label: 'Secret Runbook', doc: 'secret_runbook' },
      ],
    },
  ],
};

/** The current address, so a test can read where a pick went. */
function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

/** The console runtime's confirm seam, in miniature: `onConfirm` opens the console's `ActionConfirmDialog`. */
function ActionRuntime({ api, children }: { api: (...args: unknown[]) => unknown; children: React.ReactNode }) {
  const [state, setState] = React.useState<ConfirmDialogState>({ open: false, message: '' });
  const onConfirm = React.useCallback(
    (message: string, options?: ConfirmDialogState['options']) =>
      new Promise<boolean>((resolve) => setState({ open: true, message, options, resolve })),
    [],
  );
  return (
    <ActionProvider
      onConfirm={onConfirm as never}
      handlers={{ api: async (action) => (api(action), { success: true }) }}
    >
      {children}
      <ActionConfirmDialog state={state} onOpenChange={(open) => setState((s) => ({ ...s, open }))} />
    </ActionProvider>
  );
}

const api = vi.fn();

/** A second app, whose name a query can share with a menu action. */
const PURGE_DESK = { name: 'purge_desk_39168', label: 'Purge Desk', navigation: [] };

function mount(query: string, apps: unknown[] = [APP]) {
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter initialEntries={['/apps/ops_39168/page/export_center?palette=1']}>
        <ActionRuntime api={api}>
          <CommandPaletteProvider>
            <Routes>
              <Route path="*" element={<Where />} />
            </Routes>
            <CommandPalette apps={apps as never[]} activeApp={APP} objects={[]} onAppChange={() => {}} />
          </CommandPaletteProvider>
        </ActionRuntime>
      </MemoryRouter>
    </I18nProvider>,
  );
  const input = document.querySelector('[cmdk-input]') as HTMLInputElement | null;
  if (!input) throw new Error('the palette did not open');
  if (query) fireEvent.change(input, { target: { value: query } });
  return input;
}

/** Every rendered palette row, in order: its cmdk value's kind word and its text. */
function rows(): Array<{ kind: string; text: string }> {
  return Array.from(document.querySelectorAll('[cmdk-item]')).map((el) => ({
    kind: (el.getAttribute('data-value') ?? '').split(' ', 1)[0],
    text: (el.querySelector('[data-testid="palette-nav-entry-path"]')?.textContent ?? el.textContent ?? '').trim(),
  }));
}

const heading = (row: Element) => row.closest('[cmdk-group]')?.querySelector('[cmdk-group-heading]')?.textContent;

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });

beforeEach(() => {
  readableDocs = undefined;
  getItem.mockReset();
  api.mockReset();
  docCheckTrees.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('objectstack#39168 — a doc entry is a palette hit', () => {
  it('is found by its label, its doc name, its keywords and its group, under its group path', () => {
    for (const query of ['admin guide', 'admin_guide', 'manual', 'help']) {
      mount(query);
      expect(rows().filter((row) => row.kind === 'doc'), query).toEqual([
        { kind: 'doc', text: 'Help › Admin Guide' },
        ...(query === 'help' ? [{ kind: 'doc', text: 'Help › Secret Runbook' }] : []),
      ]);
      cleanup();
    }
  });

  it('opens the address its sidebar row opens', () => {
    const input = mount('admin guide');
    fireEvent.keyDown(input, { key: 'Enter' });
    // The sidebar's own answer for the row: `resolveHref` under the app's address (its package id).
    const sidebarHref = resolveHref(GUIDE as NavigationItem, '/apps/com.acme.ops').href;
    expect(sidebarHref).toBe('/apps/com.acme.ops/docs/admin_book/admin_guide');
    expect(screen.getByTestId('where').textContent).toBe(sidebarHref);
  });

  it('is left out when the sidebar would not draw it: the same readability answer', () => {
    readableDocs = new Set(['admin_guide']);
    mount('help');
    expect(rows().filter((row) => row.kind === 'doc')).toEqual([{ kind: 'doc', text: 'Help › Admin Guide' }]);
    // The palette asked the sidebar's hook about the app's navigation it lists.
    expect(docCheckTrees).toHaveBeenLastCalledWith([APP.navigation]);
  });

  it('CONTROL: while the answer is not known, every doc entry stands, as on the sidebar', () => {
    readableDocs = undefined;
    mount('secret runbook');
    expect(rows().filter((row) => row.kind === 'doc')).toEqual([{ kind: 'doc', text: 'Help › Secret Runbook' }]);
  });
});

describe('objectstack#39168 — an action entry is a palette hit, drawn apart', () => {
  it('is found by its label, its action name and its keywords', () => {
    for (const [query, text] of [
      ['purge', 'Purge Cache'],
      ['purge_cache', 'Purge Cache'],
      ['flush', 'Purge Cache'],
    ] as const) {
      mount(query);
      expect(rows().filter((row) => row.kind === 'nav-action'), query).toEqual([{ kind: 'nav-action', text }]);
      cleanup();
    }
  });

  it('a query that finds a page and an action puts the page first, the action in its own group after it', () => {
    mount('export');
    const items = Array.from(document.querySelectorAll('[cmdk-item]'));
    expect(rows().map((row) => row.kind)).toEqual(['page', 'nav-action']);
    expect(heading(items[0])).toBe('Pages');
    expect(heading(items[1])).toBe('Run an action');
    // The page is the selected row, so Enter opens it.
    expect(items[0].getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('palette-enter-hint').getAttribute('data-enter-action')).toBe('open');
  });

  it('a query that finds an app to switch to and an action puts the app first: an action follows every place to go', () => {
    mount('purge', [APP, PURGE_DESK]);
    const items = Array.from(document.querySelectorAll('[cmdk-item]'));
    expect(rows().map((row) => row.kind)).toEqual(['app', 'nav-action']);
    expect(heading(items[0])).toBe('Switch App');
    expect(heading(items[1])).toBe('Run an action');
    // The app row is the selected row, so Enter switches app, never runs the action.
    expect(items[0].getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('palette-enter-hint').getAttribute('data-enter-action')).toBe('switchApp');
  });

  it('each action row carries a visible "Runs" marker, and the footer reads "Run" on it', () => {
    const input = mount('export');
    const actionRow = document.querySelector('[cmdk-item][data-value^="nav-action "]')!;
    expect(actionRow.querySelector('[data-testid="palette-nav-action-runs"]')?.textContent).toBe('Runs');
    // CONTROL: a page row carries no marker.
    const pageRow = document.querySelector('[cmdk-item][data-value^="page "]')!;
    expect(pageRow.querySelector('[data-testid="palette-nav-action-runs"]')).toBeNull();

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(actionRow.getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId('palette-enter-hint').getAttribute('data-enter-action')).toBe('run');
    expect(screen.getByTestId('palette-enter-hint').textContent).toContain('Run');
  });

  it('a keyword hit names the keyword, as every navigation hit does', () => {
    mount('flush');
    const row = document.querySelector('[cmdk-item][data-value^="nav-action "]')!;
    expect(row.querySelector('[data-testid="palette-nav-entry-keyword"]')?.textContent).toBe('Formerly Flush');
  });
});

describe('objectstack#39168 — Enter on an action hit runs it through the sidebar\'s dispatcher', () => {
  it('an action that declares no confirm is asked first, Cancel focused; Cancel runs nothing', async () => {
    getItem.mockResolvedValue({ name: 'purge_cache', type: 'api', target: '/purge', label: 'Purge Cache' });
    const input = mount('purge');
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();

    // The package-scoped read the sidebar makes for this app's entries.
    expect(getItem).toHaveBeenCalledWith('action', 'purge_cache', { packageId: 'com.acme.ops' });
    // The palette closed; the runner's confirm dialog asks the palette's question.
    expect(document.querySelector('[cmdk-input]')).toBeNull();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Run "Purge Cache" now?');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);

    fireEvent.click(cancel);
    await settle();
    expect(api).not.toHaveBeenCalled();
  });

  it('confirming the palette\'s question runs the action', async () => {
    getItem.mockResolvedValue({ name: 'purge_cache', type: 'api', target: '/purge', label: 'Purge Cache' });
    const input = mount('purge');
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Purge Cache' }));
    await settle();
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][0]).toMatchObject({ name: 'purge_cache', target: '/purge' });
  });

  it('an action that declares its own confirm is asked that, unchanged', async () => {
    getItem.mockResolvedValue({
      name: 'export_data',
      type: 'api',
      target: '/exports',
      label: 'Export Data',
      confirmText: 'Export every record?',
    });
    const input = mount('export data');
    fireEvent.keyDown(input, { key: 'Enter' });
    await settle();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain('Export every record?');
    expect(dialog.textContent).not.toContain('now?');
  });
});
