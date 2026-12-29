// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46559 — of an app whose menu is divided into areas, the full
 * search page lists what the sidebar offers this member, as the ⌘K palette
 * does: the entries of every area they see, each under its area's name, with
 * the record search over their objects, each once. Where the app lists objects
 * and hides every one of them from this member, no record search is sent.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, screen, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { AdapterCtx, MetadataCtx } from '@object-ui/react';
import { translateApp, type TranslationBundle } from '@objectstack/spec/system';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

/** The member may read every object but `payroll`. */
const PERMS = {
  isLoaded: true,
  can: (subject: string) => subject !== 'payroll',
  checkField: () => true,
  hasCapabilities: () => true,
};
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => PERMS,
}));

// The page reads the sidebar's gates, whose expression provider loads this
// module on demand: pay that load during collection, not inside a case.
import '@objectstack/formula/eval-permissions';

import { SearchResultsPage } from '../SearchResultsPage';

const entry = (id: string, objectName: string, label: string, extra: object = {}) => ({ id, type: 'object', objectName, label, ...extra });
const area = (id: string, label: string, ...navigation: object[]) => ({ id, label, navigation });

const SALES = area(
  'sales',
  'Sales',
  entry('nav_orders', 'sales_order', 'Orders'),
  { id: 'grp_partners', type: 'group', label: 'Partners', children: [entry('nav_customers', 'customer', 'Customers')] },
  entry('nav_margins', 'margin', 'Margins', { visible: false }),
);
const FINANCE = area(
  'finance',
  'Finance',
  entry('nav_customers', 'customer', 'Customers'),
  entry('nav_invoices', 'invoice', 'Invoices'),
  { id: 'nav_portal', type: 'url', url: '/api/v1/portal', label: 'Portal' },
  { id: 'nav_guide', type: 'doc', doc: 'finance_guide', label: 'Finance Guide' },
  { id: 'nav_secret', type: 'doc', doc: 'secret_guide', label: 'Secret Guide' },
);
/** Every entry is hidden from this member: so is the area. */
const PEOPLE = area(
  'people',
  'People',
  entry('nav_payroll', 'payroll', 'Payroll'),
  { id: 'grp_hr', type: 'group', label: 'HR', visible: false, children: [entry('nav_leave', 'leave', 'Leave')] },
);
const ERP = { name: 'erp_46559', label: 'Northwind ERP', _packageId: 'com.example.erp', areas: [SALES, FINANCE, PEOPLE] };
const TICKETS = entry('nav_tickets', 'ticket', 'Tickets');

const NAMES = ['sales_order', 'customer', 'margin', 'invoice', 'payroll', 'leave', 'ticket', 'stranger'];
const OBJECTS = NAMES.map((name) => ({ name, label: name, fields: { name: { type: 'text', label: 'Name' } } }));

const BUNDLE: TranslationBundle = {
  'zh-CN': { apps: { [ERP.name]: { navigation: { sales: { label: '销售' }, finance: { label: '财务' }, nav_customers: { label: '客户' } } } } },
};

const find = vi.fn(async (name: string) => ({ data: [{ id: `${name}-1`, name: `Release ${name}` }] }));
const searched = () => find.mock.calls.map(([name]) => name);

function Where() {
  const { pathname, state } = useLocation();
  return <output data-testid="where">{JSON.stringify({ pathname, state })}</output>;
}

function mount(app: object, query = '', locale: 'en' | 'zh-CN' = 'en') {
  const served = translateApp(app as never, BUNDLE, { locale, defaultLocale: 'en' });
  const metadata = {
    apps: [served],
    objects: OBJECTS,
    getItemsByType: (type: string) => (type === 'doc' ? [{ name: 'finance_guide' }] : []),
    getTypeStatus: () => 'ready',
    getItem: async () => null,
  };
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: locale === 'en' ? 'en' : 'zh', detectBrowserLanguage: false })} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata as never}>
        <AdapterCtx.Provider value={{ find } as never}>
          <MemoryRouter initialEntries={[`/apps/${ERP.name}/search?q=${encodeURIComponent(query)}`]}>
            <Routes>
              <Route path="/apps/:appName/search" element={<SearchResultsPage />} />
              <Route path="*" element={<Where />} />
            </Routes>
          </MemoryRouter>
        </AdapterCtx.Provider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
}

/** Each result card: its name, then the area and the groups it sits in. */
const cards = () =>
  Array.from(document.querySelectorAll('a p.text-sm.font-medium')).map((title) => {
    const path = title.parentElement!.querySelector('[data-testid="search-result-path"]');
    return path ? `${title.textContent} (${path.textContent})` : title.textContent;
  });

/** Lets the record search's debounce run out and its answers land. */
const settleSearch = () => act(async () => { await vi.advanceTimersByTimeAsync(1000); });

beforeEach(() => {
  vi.useFakeTimers();
  find.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('objectstack#46559 — the full search page of an app divided into areas', () => {
  it('lists the entries of every area the member sees, each with its area and group, and none hidden from them', () => {
    mount(ERP);
    expect(cards().sort()).toEqual([
      'Customers (Finance)',
      'Customers (Sales › Partners)',
      'Finance Guide (Finance)',
      'Invoices (Finance)',
      'Orders (Sales)',
      'Portal (Finance)',
    ]);
  });

  it('lists what `navigation` holds beside the areas under Other', () => {
    mount({ ...ERP, navigation: [TICKETS] }, 'tickets');
    expect(cards()).toEqual(['Tickets (Other)']);
  });

  it('names no area where the member sees one alone, nor in an app without areas', () => {
    mount({ ...ERP, areas: [SALES, PEOPLE] });
    expect(cards()).toEqual(['Orders', 'Customers']);
    cleanup();
    mount({ ...ERP, areas: undefined, navigation: SALES.navigation });
    expect(cards()).toEqual(['Orders', 'Customers']);
  });

  it("names an area in the reader's language, and finds its entries by that name", () => {
    mount(ERP, '财务', 'zh-CN');
    expect(cards()).toContain('客户 (财务)');
    expect(cards()).toHaveLength(4);
    cleanup();
    mount({ ...ERP, navigation: [TICKETS] }, '其他', 'zh-CN');
    expect(cards()).toEqual(['Tickets (其他)']);
  });

  it.each([
    ['Sales › Partners', 'sales'],
    ['Finance', 'finance'],
  ])('an entry two areas hold opens in the area its card names: %s', (path, sidebarArea) => {
    mount(ERP, 'customers');
    fireEvent.click(screen.getByText(path).closest('a')!);
    expect(JSON.parse(screen.getByTestId('where').textContent!)).toEqual({
      pathname: `/apps/${ERP.name}/customer`,
      state: { sidebarArea },
    });
  });

  it('two areas may use one id for their own entries', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    // `nav_customers` in both: React names two cards of one key in an error.
    mount(ERP, 'customers');
    expect(logged.mock.calls.filter(([message]) => String(message).includes('same key'))).toEqual([]);
    logged.mockRestore();
  });

  it("a server path in an area stays the browser's own link", () => {
    mount(ERP, 'portal');
    const link = screen.getByText('Portal').closest('a')!;
    expect(link).not.toHaveAttribute('state');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    // The router's link would take the click over; the browser's leaves it alone.
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });
});

describe("objectstack#46559 — the full search page's record search", () => {
  it("covers the objects of the areas' entries, each once, and no other", async () => {
    mount({ ...ERP, navigation: [TICKETS] }, 'release');
    await settleSearch();
    expect(searched()).toEqual(['sales_order', 'customer', 'invoice', 'ticket']);
    expect(screen.getAllByText('Release customer')).toHaveLength(1);
  });

  it.each([
    ['in areas', { ...ERP, areas: [PEOPLE] }],
    ['in `navigation`', { ...ERP, areas: undefined, navigation: PEOPLE.navigation }],
  ])('is not sent where every object entry is hidden from the member, %s', async (_where, app) => {
    mount(app, 'release');
    await settleSearch();
    expect(searched()).toEqual([]);
  });

  it('covers every object in hand where the app lists none', async () => {
    mount({ ...ERP, areas: undefined, navigation: [{ id: 'nav_home', type: 'page', pageName: 'home', label: 'Home' }] }, 'release');
    await settleSearch();
    expect(searched()).toEqual(NAMES);
  });
});
