// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43695 — two installed packages ship a page of one name, and what
 * each app's navigation opens, or names, is the page of its own package.
 *
 *  - An `action` entry of the navigation, of the ⌘K palette and of the account
 *    menu reaches the page through the console's root runner, whose modal
 *    handler is `useActionModal`'s. The doors are the console's own
 *    (`useNavActionDispatch`, `usePaletteNavActionRunner`, `AccountMenu`),
 *    wired to that runner as `ConsoleShell` wires them.
 *  - A `page` entry with no label is named by `useNavTargetLabel` from the app
 *    the frame shows.
 *
 * The metadata reads answer as the server does: a bare name that two packages
 * ship is refused, or answered with the page the console already holds; the
 * package's own address is exact. A refused read is `null` (`getItem`).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider, MetadataCtx } from '@object-ui/react';
import type { NavigationItem } from '@object-ui/types';
// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: { id: 'u1', name: 'Lin Yue', email: 'linyue@example.com' },
    signOut: vi.fn(),
    isAuthEnabled: true,
    organizations: [],
    activeOrganization: null,
    isOrganizationsLoading: false,
    getAuthConfig: undefined,
  }),
}));

import { usePaletteNavActionRunner } from '../../chrome/PaletteNavActions';
import { useActionModal } from '../../hooks/useActionModal';
import { useNavActionDispatch } from '../../hooks/useNavActionDispatch';
import { useNavTargetLabel } from '../../hooks/useNavTargetLabel';
import { AccountMenu } from '../../layout/AccountMenu';
import { menuRow, servedAccountApp } from '../../layout/__tests__/accountMenu.harness';
import { ExpressionProvider } from '../../providers/ExpressionProvider';
import { BundledReadsCtx, type BundledReads } from '../../providers/bundledReads';

const SALES = 'com.acme.sales';
const STORE = 'com.acme.store';
const BASE = 'com.acme.base';

const page = (name: string, _packageId: string) => ({ name, type: 'utility', label: `${name} of ${_packageId}`, _packageId });
const PAGES = [page('document', SALES), page('document', STORE), page('guide', BASE)];
/** Each package's own global actions, as `GET /meta/action/NAME?package=` serves them. */
const ACTIONS = [SALES, STORE, BASE].flatMap((_packageId) => [
  { name: 'open_document', type: 'modal', target: 'document', _packageId },
  { name: 'open_guide', type: 'modal', target: 'guide', _packageId },
]);

type PageStatus = 'idle' | 'ready';

/** The metadata of one console: `held` is the package whose page answers a shared bare name; none, and it is refused. */
function metadata(held: string | undefined, over: { apps?: unknown[]; pages?: typeof PAGES; pageStatus?: PageStatus } = {}) {
  const listed = over.pages ?? PAGES;
  const getItem = vi.fn(async (type: string, name: string, options?: { packageId?: string }) => {
    const named = (type === 'page' ? listed : ACTIONS).filter((item) => item.name === name);
    if (options?.packageId) return named.find((item) => item._packageId === options.packageId) ?? null;
    return (named.length === 1 ? named[0] : named.find((item) => item._packageId === held)) ?? null;
  });
  const pagesRead = vi.fn(() => listed);
  const value = {
    apps: over.apps ?? [], objects: [], dashboards: [], reports: [],
    get pages() { return pagesRead(); },
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem, getItemsByType: () => [], getTypeStatus: () => over.pageStatus ?? 'idle',
  } as unknown as React.ComponentProps<typeof MetadataCtx.Provider>['value'];
  const pageReads = () => getItem.mock.calls.filter(([type]) => type === 'page');
  return { value, pageReads, pagesRead };
}

const entry = (actionName: string) => ({ id: 'nav_open', type: 'action', label: 'Open', actionDef: { actionName } });

function NavigationDoor({ packageId, item }: { packageId: string; item: NavigationItem }) {
  const run = useNavActionDispatch(packageId);
  return <button onClick={() => run(item)}>Open</button>;
}
function PaletteDoor({ packageId, item }: { packageId: string; item: NavigationItem }) {
  const run = usePaletteNavActionRunner(packageId, () => 'Open');
  return <button onClick={() => run(item)}>Open</button>;
}

/** The console's root runner, as `ConsoleShell` builds it. */
function RootRunner({ children }: { children: React.ReactNode }) {
  const { modalHandler, modalElement } = useActionModal();
  return (
    <ActionProvider onConfirm={async () => true} onModal={modalHandler}>
      {children}
      {modalElement}
    </ActionProvider>
  );
}

const DOORS = {
  navigation: { element: NavigationDoor, press: () => fireEvent.click(screen.getByRole('button', { name: 'Open' })) },
  'command palette': { element: PaletteDoor, press: () => fireEvent.click(screen.getByRole('button', { name: 'Open' })) },
  'account menu': {
    element: () => <AccountMenu trigger="avatar" />,
    press: () => {
      fireEvent.keyDown(screen.getByRole('button', { name: 'Account menu' }), { key: 'Enter' });
      fireEvent.click(screen.getByTestId(menuRow('nav_open')));
    },
  },
} as const;

/** Presses `packageId`'s entry at `door` and answers the title of the dialog it opens. */
async function opens(door: keyof typeof DOORS, packageId: string, actionName: string, held?: string) {
  const item = entry(actionName);
  const account = { ...servedAccountApp({ menu: [item] }), _packageId: packageId };
  const { value, pageReads } = metadata(held, { apps: [account] });
  const Door = DOORS[door].element;
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <MetadataCtx.Provider value={value}>
          <RootRunner><Door packageId={packageId} item={item as NavigationItem} /></RootRunner>
        </MetadataCtx.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  DOORS[door].press();
  await waitFor(() => expect(pageReads().length).toBeGreaterThan(0));
  await act(async () => {});
  const title = screen.queryByRole('heading', { level: 2 })?.textContent ?? null;
  cleanup();
  return { title, pageReads: pageReads() };
}

afterEach(cleanup);

describe.each(Object.keys(DOORS) as Array<keyof typeof DOORS>)('a modal action of the %s (objectstack#43695)', (door) => {
  it.each([
    ['the shared name is refused', undefined],
    ['the console holds the page of the first package', SALES],
    ['the console holds the page of the second package', STORE],
  ])('each package\'s action opens its own page: %s', async (_case, held) => {
    expect((await opens(door, SALES, 'open_document', held)).title).toBe(`document of ${SALES}`);
    expect((await opens(door, STORE, 'open_document', held)).title).toBe(`document of ${STORE}`);
  });

  it('asks nothing more where one package ships the page', async () => {
    const { title, pageReads } = await opens(door, BASE, 'open_guide');
    expect(title).toBe(`guide of ${BASE}`);
    expect(pageReads).toEqual([['page', 'guide']]);
  });
});

describe('the label of a page entry (objectstack#43695)', () => {
  type Setup = Parameters<typeof metadata>[1] & { held?: string; byName: boolean; bundled?: BundledReads };
  /** What the open app of `packageId` calls the page `name`. */
  async function named(packageId: string | undefined, name: string, { held, byName, bundled, ...over }: Setup) {
    const { value, pageReads, pagesRead } = metadata(held, over);
    const { result } = renderHook(() => useNavTargetLabel({ byName }), {
      wrapper: ({ children }) => (
        <MetadataCtx.Provider value={value}>
          <BundledReadsCtx.Provider value={bundled ?? null}>
            <ExpressionProvider app={packageId ? { name: 'shop', _packageId: packageId } : { name: 'shop' }}>{children}</ExpressionProvider>
          </BundledReadsCtx.Provider>
        </MetadataCtx.Provider>
      ),
    });
    result.current({ kind: 'page', pageName: name });
    await act(async () => {});
    const label = result.current({ kind: 'page', pageName: name });
    return { label, pageReads: pageReads(), listReads: pagesRead.mock.calls.length };
  }

  const STATES: Array<[string, Setup]> = [
    ['read by name, refused', { byName: true }],
    ['read by name, answered with the first package\'s', { byName: true, held: SALES }],
    ['read by name, answered with the second package\'s', { byName: true, held: STORE }],
    ['read from the list', { byName: false, pageStatus: 'ready' }],
    ['read from the list, installed the other way round', { byName: false, pageStatus: 'ready', pages: [...PAGES].reverse() }],
  ];
  it.each(STATES)('is the page\'s of the app\'s own package: %s', async (_case, setup) => {
    expect((await named(SALES, 'document', setup)).label).toBe(`document of ${SALES}`);
    expect((await named(STORE, 'document', setup)).label).toBe(`document of ${STORE}`);
  });

  it('is the dependency\'s where the app\'s package ships no such page', async () => {
    expect((await named(SALES, 'guide', { byName: true })).label).toBe(`guide of ${BASE}`);
  });

  it('asks nothing more where the app\'s package alone ships the page', async () => {
    expect(await named(BASE, 'guide', { byName: true })).toEqual({ label: `guide of ${BASE}`, pageReads: [['page', 'guide']], listReads: 0 });
  });

  it('is read as before in an app with no package', async () => {
    expect(await named(undefined, 'document', { byName: true, held: STORE })).toEqual({
      label: `document of ${STORE}`, pageReads: [['page', 'document']], listReads: 0,
    });
  });

  it('is the bundle\'s where the open app\'s bundle holds the page, with no read at all', async () => {
    const bundled = { item: () => ({ state: 'hit', value: PAGES[1] }) } as unknown as BundledReads;
    expect(await named(STORE, 'document', { byName: true, bundled })).toEqual({
      label: `document of ${STORE}`, pageReads: [], listReads: 0,
    });
  });
});
