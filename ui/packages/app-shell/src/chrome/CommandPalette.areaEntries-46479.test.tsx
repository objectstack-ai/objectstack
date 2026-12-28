// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46479 — of an app whose menu is divided into areas, the ⌘K
 * palette lists what the sidebar offers this member: the entries of every area
 * they see, each under its area's name, with the "New OBJECT" rows and the
 * record search over the same objects. What the sidebar hides, an entry or a
 * whole area, is nowhere in the palette, a report's own row included.
 *
 * An entry two areas hold is listed once for each, and opens in the area its
 * row names.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { MetadataCtx } from '@object-ui/react';
import { translateApp, type TranslationBundle } from '@objectstack/spec/system';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

/** The member holds every permission but `denied_46479`, and may read every object but `payroll`. */
const PERMS = {
  isLoaded: true,
  can: (subject: string) => subject !== 'denied_46479' && subject !== 'payroll',
  cannot: (subject: string) => subject === 'denied_46479' || subject === 'payroll',
  check: () => ({ allowed: true }),
  checkField: () => true,
  getFieldPermissions: () => [],
  getRowFilter: () => undefined,
  getObjectApiOperations: () => undefined,
  roles: [],
  userId: 'u1',
  systemPermissions: undefined,
  hasCapabilities: (perms: string[]) => !perms.includes('denied_46479'),
  hasAnyQueue: undefined,
  objectsUsingQueues: undefined,
};
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => PERMS,
}));

/** The served lists, by type; what was asked for is recorded. */
let lists: Record<string, unknown[]> = {};
const readTypes = new Set<string>();
const getItemsByType = (type: string) => {
  readTypes.add(type);
  return lists[type] ?? [];
};
const METADATA = {
  apps: [],
  objects: [],
  getItemsByType,
  get reports() {
    return getItemsByType('report');
  },
  getTypeStatus: () => 'ready',
  getItem: async () => null,
};

// The record preview's key fields draw through `lazy()`: load the detail entry
// at module scope, so its cost is paid at import (ui/AGENTS.md, lazy boundaries).
import '@object-ui/plugin-detail';
import '@objectstack/formula/eval-permissions';

import { CommandPalette } from './CommandPalette';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';
import { appShippedReports, navigationObjectOrder } from '../views/appReportIndex';

const entry = (id: string, objectName: string, label: string, extra: object = {}) => ({ id, type: 'object', objectName, label, ...extra });
const area = (id: string, label: string, ...navigation: object[]) => ({ id, label, navigation });

/** Areas alone, as HotERP has them. */
const ERP = {
  name: 'erp_46479',
  label: 'Northwind ERP',
  _packageId: 'com.example.erp',
  areas: [
    area(
      'sales',
      'Sales',
      entry('nav_orders', 'sales_order', 'Orders'),
      {
        id: 'grp_partners',
        type: 'group',
        label: 'Partners',
        children: [entry('nav_customers', 'customer', 'Customers')],
      },
      entry('nav_margins', 'margin', 'Margins', { requiredPermissions: ['denied_46479'] }),
    ),
    area(
      'finance',
      'Finance',
      entry('nav_customers', 'customer', 'Customers'),
      entry('nav_invoices', 'invoice', 'Invoices'),
      { id: 'nav_cash', type: 'dashboard', dashboardName: 'cash', label: 'Cash' },
      { id: 'nav_close', type: 'page', pageName: 'month_end', label: 'Month End' },
      { id: 'nav_ageing', type: 'report', reportName: 'ageing', label: 'Ageing' },
      { id: 'nav_rates', type: 'url', url: '/apps/erp_46479/rates', label: 'Exchange Rates' },
      { id: 'nav_run', type: 'action', actionDef: { actionName: 'send_reminders' }, label: 'Send Reminders' },
      { id: 'nav_guide', type: 'doc', doc: 'finance_guide', label: 'Finance Guide' },
      { id: 'nav_secret', type: 'doc', doc: 'secret_guide', label: 'Secret Guide' },
    ),
    // Every entry is hidden from this member, each by another gate: so is the area.
    area(
      'people',
      'People',
      entry('nav_payroll', 'payroll', 'Payroll'),
      entry('nav_contracts', 'contract', 'Contracts', { visible: false }),
      { id: 'nav_raises', type: 'report', reportName: 'raises', label: 'Raises', visible: false },
      { id: 'grp_hr', type: 'group', label: 'HR', visible: false, children: [entry('nav_leave', 'leave', 'Leave')] },
    ),
  ],
};
/** The same areas beside a `navigation`, which the menus offer as *Other*. */
const MIXED = { ...ERP, navigation: [entry('nav_tickets', 'ticket', 'Tickets')] };
/** Two declared areas, one of which this member sees: an ordinary app to them. */
const ONE_AREA = { ...ERP, areas: [ERP.areas[0], ERP.areas[2]] };

const NAMES = ['sales_order', 'customer', 'margin', 'invoice', 'payroll', 'contract', 'leave', 'ticket', 'stranger'];
const OBJECTS = NAMES.map((name) => ({ name, label: name, fields: { name: { type: 'text', label: 'Name' } } }));

const BUNDLE: TranslationBundle = {
  'zh-CN': {
    apps: {
      [ERP.name]: {
        navigation: {
          sales: { label: '销售' },
          finance: { label: '财务' },
          nav_customers: { label: '客户' },
          nav_tickets: { label: '工单' },
        },
      },
    },
  },
};

function Probe() {
  const { pathname, state } = useLocation();
  const how = useNavigationType();
  return <output data-testid="where" data-how={how}>{JSON.stringify({ pathname, state })}</output>;
}
const where = () => JSON.parse(screen.getByTestId('where').textContent!) as { pathname: string; state: unknown };

const find = vi.fn(async (name: string) => ({ data: [{ id: `${name}-1`, name: `Release ${name}` }] }));

interface MountOptions {
  locale?: 'en' | 'zh-CN';
  open?: boolean;
  /** The page the palette is opened on. */
  at?: string;
  /** The app as a host built it in code, not as the server's JSON. */
  asBuilt?: boolean;
}
function mount(app: object, query: string, { locale = 'en', open = true, at, asBuilt = false }: MountOptions = {}) {
  const served = (asBuilt ? app : translateApp(app as never, BUNDLE, { locale, defaultLocale: 'en' })) as { name: string };
  render(
    <I18nProvider
      instance={createI18n({ defaultLanguage: locale === 'en' ? 'en' : 'zh', detectBrowserLanguage: false })}
      persistLanguage={false}
    >
      <MetadataCtx.Provider value={METADATA as never}>
        <MemoryRouter initialEntries={[`${at ?? `/apps/${served.name}/page/start`}${open ? '?palette=1' : ''}`]}>
          <CommandPaletteProvider>
            <Probe />
            <CommandPalette apps={[served]} activeApp={served} objects={OBJECTS} onAppChange={() => {}} dataSource={{ find }} />
          </CommandPaletteProvider>
        </MemoryRouter>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  if (open && query) fireEvent.change(document.querySelector('[cmdk-input]')!, { target: { value: query } });
}

/** The navigation rows, as the palette names them. */
const paths = () => screen.queryAllByTestId('palette-nav-entry-path').map((el) => el.textContent);
const row = (path: string) => {
  const found = screen.getAllByTestId('palette-nav-entry-path').find((el) => el.textContent === path);
  return found!.closest('[cmdk-item]')!;
};
const rows = (kind: string) => Array.from(document.querySelectorAll(`[cmdk-item][data-value^="${kind} "]`));

beforeEach(() => {
  lists = {
    doc: [{ name: 'finance_guide' }],
    report: [
      { name: 'ageing', label: 'Ageing', _packageId: ERP._packageId },
      { name: 'raises', label: 'Raises', _packageId: ERP._packageId },
      { name: 'unlisted', label: 'Unlisted', _packageId: ERP._packageId },
    ],
  };
  readTypes.clear();
  find.mockClear();
});
afterEach(() => cleanup());

describe('objectstack#46479 — the entries of an app divided into areas', () => {
  it('lists the entries of every area the member sees, under the area and then the group', () => {
    mount(ERP, '');
    expect(paths().sort()).toEqual([
      'Finance › Ageing',
      'Finance › Cash',
      'Finance › Customers',
      'Finance › Exchange Rates',
      'Finance › Finance Guide',
      'Finance › Invoices',
      'Finance › Month End',
      'Finance › Send Reminders',
      'Sales › Orders',
      'Sales › Partners › Customers',
    ]);
  });

  it.each(['Margins', 'Payroll', 'Contracts', 'Leave', 'HR', 'Secret', 'Raises', 'People'])(
    'an entry or an area hidden from the member is not found: %s',
    (query) => {
      mount(ERP, query);
      expect(document.querySelectorAll('[cmdk-item]')).toHaveLength(0);
    },
  );

  it('a report no entry names is still listed', () => {
    mount(ERP, 'Unlisted');
    expect(rows('report')).toHaveLength(1);
  });

  it('beside areas, what `navigation` holds is listed under Other', () => {
    mount(MIXED, 'Tickets');
    expect(paths()).toEqual(['Other › Tickets']);
  });

  it('with one area visible the menus name no area, and the palette names none', () => {
    mount(ONE_AREA, '');
    expect(paths()).toEqual(['Orders', 'Partners › Customers']);
  });

  it('an area whose one page the member may not read counts as none', () => {
    const library = area('library', 'Library', { id: 'nav_secret', type: 'doc', doc: 'secret_guide', label: 'Secret Guide' });
    mount({ ...ERP, areas: [ERP.areas[0], library] }, '');
    expect(paths()).toEqual(['Orders', 'Partners › Customers']);
  });

  it("names an area in the reader's language, and finds its entries by that name", () => {
    mount(MIXED, '财务', { locale: 'zh-CN' });
    expect(paths()).toContain('财务 › 客户');
    expect(paths().every((path) => path!.startsWith('财务 › '))).toBe(true);
    cleanup();
    mount(MIXED, '工单', { locale: 'zh-CN' });
    expect(paths()).toEqual(['其他 › 工单']);
  });

  it('a closed palette reads no list', () => {
    mount(ERP, '', { open: false });
    expect([...readTypes]).toEqual([]);
  });
});

describe('objectstack#46479 — an entry two areas hold', () => {
  it('is listed for each area, one of them selected at a time', () => {
    mount(ERP, 'customers');
    expect(paths()).toEqual(['Sales › Partners › Customers', 'Finance › Customers']);
    expect(document.querySelectorAll('[cmdk-item][aria-selected="true"]')).toHaveLength(1);
  });

  it.each([
    ['Sales › Partners › Customers', 'sales'],
    ['Finance › Customers', 'finance'],
  ])('%s opens in its own area', (path, sidebarArea) => {
    mount(ERP, 'customers');
    fireEvent.click(row(path));
    expect(where()).toEqual({ pathname: `/apps/${ERP._packageId}/customer`, state: { sidebarArea } });
  });

  it.each([
    ['dashboard', { dashboardName: 'cash' }, 'dashboard/cash'],
    ['page', { pageName: 'month_end' }, 'page/month_end'],
    ['report', { reportName: 'ageing' }, 'report/ageing'],
    ['url', { url: `/apps/${ERP.name}/rates` }, 'rates'],
    ['component', { componentRef: 'ledger:close' }, 'component/ledger/close'],
    ['doc', { doc: 'finance_guide' }, 'docs/finance_guide'],
  ])('a %s entry: one row for each area, one selected at a time, each opening in its own', (type, target, page) => {
    const shared = { id: 'nav_shared', type, label: 'Shared', ...target };
    // One object in both, as a host that builds its app in code may write it.
    const app = { ...ERP, areas: [area('sales', 'Sales', shared), area('finance', 'Finance', shared)] };
    for (const [path, sidebarArea] of [['Sales › Shared', 'sales'], ['Finance › Shared', 'finance']]) {
      mount(app, 'shared', { asBuilt: true });
      expect(paths()).toEqual(['Sales › Shared', 'Finance › Shared']);
      expect(document.querySelectorAll('[cmdk-item][aria-selected="true"]')).toHaveLength(1);
      fireEvent.click(row(path));
      expect(where()).toEqual({ pathname: expect.stringMatching(new RegExp(`${page}$`)), state: { sidebarArea } });
      cleanup();
    }
  });

  it('picked on its own page it turns the sidebar alone: Back does not come to the page again', () => {
    mount(ERP, 'orders', { at: `/apps/${ERP._packageId}/sales_order` });
    fireEvent.click(row('Sales › Orders'));
    expect(where().state).toEqual({ sidebarArea: 'sales' });
    expect(screen.getByTestId('where')).toHaveAttribute('data-how', 'REPLACE');
    cleanup();
    // CONTROL: from another page the pick is a step Back returns from.
    mount(ERP, 'orders');
    fireEvent.click(row('Sales › Orders'));
    expect(screen.getByTestId('where')).toHaveAttribute('data-how', 'PUSH');
  });

  it('an object in two groups of one menu: one row selected at a time', () => {
    const group = (id: string) => ({ id, type: 'group', label: id, children: [entry(`${id}_customers`, 'customer', 'Customers')] });
    mount({ ...ERP, areas: undefined, navigation: [group('North'), group('South')] }, 'customers');
    expect(paths()).toEqual(['North › Customers', 'South › Customers']);
    expect(document.querySelectorAll('[cmdk-item][aria-selected="true"]')).toHaveLength(1);
  });

  it('an app without areas says nothing of one', () => {
    mount({ ...ERP, areas: undefined, navigation: ERP.areas[0].navigation }, 'orders');
    fireEvent.click(row('Orders'));
    expect(where()).toEqual({ pathname: `/apps/${ERP._packageId}/sales_order`, state: null });
  });

  it('two areas may use one id for their own actions', () => {
    const run = (label: string) => ({ id: 'nav_run', type: 'action', actionDef: { actionName: 'remind' }, label });
    mount({ ...ERP, areas: [area('sales', 'Sales', run('Remind')), area('finance', 'Finance', run('Remind'))] }, 'remind');
    expect(paths()).toEqual(['Sales › Remind', 'Finance › Remind']);
    expect(document.querySelectorAll('[cmdk-item][aria-selected="true"]')).toHaveLength(1);
  });
});

describe('objectstack#46479 — the objects of the areas', () => {
  const created = () => rows('create').map((el) => el.getAttribute('data-value'));

  it.each([
    ['areas alone', ERP, ['sales_order', 'customer', 'invoice']],
    ['areas beside a navigation', MIXED, ['sales_order', 'customer', 'invoice', 'ticket']],
  ])('%s: a "New" row for each object once, and none for a hidden one', (_name, app, names) => {
    mount(app, 'create new');
    expect(created()).toEqual(names.map((name) => `create new ${name}`));
  });

  it.each([
    ['areas alone', ERP, ['customer', 'invoice', 'sales_order']],
    ['areas beside a navigation', MIXED, ['customer', 'invoice', 'sales_order', 'ticket']],
  ])('%s: the record search covers those objects and no other', async (_name, app, names) => {
    mount(app, 'release');
    await waitFor(() => expect(rows('record')).toHaveLength(names.length), { timeout: 4000 });
    expect([...new Set(find.mock.calls.map(([name]) => name))].sort()).toEqual(names);
  });
});

describe('objectstack#46479 — the report index reads the areas as the palette does', () => {
  it("lists another package's report that an area's entry names", () => {
    const foreign = { name: 'ageing', _packageId: 'com.example.ledger' };
    expect(appShippedReports([foreign, { name: 'elsewhere', _packageId: 'com.example.ledger' }], ERP)).toEqual([foreign]);
  });

  it('orders its sections by the objects of each area, then of `navigation`', () => {
    expect(navigationObjectOrder(MIXED)).toEqual(['sales_order', 'customer', 'margin', 'invoice', 'payroll', 'contract', 'leave', 'ticket']);
  });
});
