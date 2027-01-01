// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ⌘K palette finds the recycle bin from a business app (objectstack#47369).
 *
 * The bin is a Setup page no business app lists, so its name found nothing and
 * was offered as a new record's. The row is for a caller who can use the page:
 * it opens on the object of the page on screen when they manage that object's
 * bin, and on every object when they manage another's.
 *
 * Real throughout: the palette behind its `?palette=1` deep link, the router,
 * the permissions provider and the language packs.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';
import { MetadataCtx } from '@object-ui/react';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

// The source's `import()` targets, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';
import { CommandPalette } from './CommandPalette';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';
import { registerUnsavedEdits } from './unsavedEdits';

const COMPANY = 'crm_company';
const DEAL = 'crm_deal';
const OBJECTS = [
  { name: COMPANY, label: '公司', nameField: 'name', fields: { name: { type: 'text', label: '名称' } } },
  { name: DEAL, label: '商机', nameField: 'name', fields: { name: { type: 'text', label: '名称' } } },
];
const ENTRIES = [
  { id: 'n_company', type: 'object', objectName: COMPANY, label: '公司' },
  { id: 'n_deal', type: 'object', objectName: DEAL, label: '商机' },
];
const BIN = '/apps/setup/component/data/recycle-bin';

const may = (over: Record<string, unknown> = {}) => ({ allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, ...over });
const permissions = (objects: Record<string, unknown>, systemPermissions = ['setup.access']) =>
  ({
    systemPermissions,
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    positions: [],
    permissionSets: [],
    objects,
    fields: {},
    hasAnyQueue: false,
    objectsUsingQueues: [],
  }) as unknown as MePermissionsResponse;
const MANAGER = permissions({ [COMPANY]: may({ manageRecycleBin: true }), [DEAL]: may() });

const METADATA = {
  apps: [], objects: [], dashboards: [], reports: [], pages: [],
  loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
  getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
};

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function search(query: string, { at = `/apps/crm/${COMPANY}`, perms = MANAGER, language = 'zh-Hans', navigation = ENTRIES as unknown[] } = {}) {
  const app = { name: 'crm', label: 'CRM', navigation };
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false, resources: builtInLocales as never }} persistLanguage={false}>
      <MePermissionsProvider initialPermissions={perms}>
        <MetadataCtx.Provider value={METADATA as never}>
          <MemoryRouter initialEntries={[`${at}?palette=1`]}>
            <CommandPaletteProvider>
              <Address />
              <CommandPalette apps={[app]} activeApp={app} objects={OBJECTS} onAppChange={() => {}} />
            </CommandPaletteProvider>
          </MemoryRouter>
        </MetadataCtx.Provider>
      </MePermissionsProvider>
    </I18nProvider>,
  );
  if (query !== '') fireEvent.change(input(), { target: { value: query } });
}

const input = () => document.querySelector('[cmdk-input]') as HTMLInputElement;
const rows = (prefix: string) => [...document.querySelectorAll(`[cmdk-item][data-value^="${prefix}"]`)];
const bin = () => rows('component data:recycle-bin');
const address = () => screen.getByTestId('address').textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('⌘K finds the recycle bin from a business app (objectstack#47369)', () => {
  it('on an object\'s list, its name opens the bin on that object, and is not offered as a new record', () => {
    search('回收站');
    expect(bin()).toHaveLength(1);
    expect(bin()[0]).toHaveTextContent('回收站公司');
    expect(rows('create')).toEqual([]);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(address()).toBe(`${BIN}?object=${COMPANY}`);
  });

  it('on a record it opens on the record\'s object; the English name finds it in every language', () => {
    search('recycle', { at: `/apps/crm/${COMPANY}/record/r1` });
    expect(bin()).toHaveLength(1);
    fireEvent.click(bin()[0]);
    expect(address()).toBe(`${BIN}?object=${COMPANY}`);
  });

  it('on a page of no object, or of one whose bin they do not manage, it opens on every object', () => {
    for (const at of ['/apps/crm', `/apps/crm/${DEAL}`]) {
      search('回收站', { at });
      expect(bin()).toHaveLength(1);
      expect(bin()[0]).toHaveTextContent(/^回收站$/);
      fireEvent.click(bin()[0]);
      expect(address()).toBe(BIN);
      cleanup();
    }
  });

  it('is not offered to a caller who manages no bin, nor to one who cannot open Setup', async () => {
    for (const perms of [
      permissions({ [COMPANY]: may({ allowRestoreOwnDeleted: true }), [DEAL]: may() }),
      permissions({ [COMPANY]: may({ manageRecycleBin: true }) }, []),
    ]) {
      search('回收站', { perms });
      // The row the query falls back to is drawn, so the answer is in.
      await waitFor(() => expect(rows(`create as ${COMPANY}`)).toHaveLength(1));
      expect(bin()).toEqual([]);
      cleanup();
    }
  });

  it('is not listed before anything is typed, and not twice where the app lists the page', () => {
    search('');
    expect(bin()).toEqual([]);
    cleanup();
    search('回收站', {
      navigation: [...ENTRIES, { id: 'n_bin', type: 'component', label: '回收站', componentRef: 'data:recycle-bin' }],
    });
    expect(rows('component')).toHaveLength(1);
    expect(rows('component')[0].getAttribute('data-value')).toContain('n_bin');
  });

  it('asks before it leaves unsaved edits', () => {
    const release = registerUnsavedEdits('Leave?');
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    search('回收站');
    fireEvent.click(bin()[0]);
    expect(confirm).toHaveBeenCalledWith('Leave?');
    expect(address()).toBe(`/apps/crm/${COMPANY}`);
    release();
  });
});
