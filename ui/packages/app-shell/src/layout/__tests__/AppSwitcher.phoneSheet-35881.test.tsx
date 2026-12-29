// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35881 — on a phone the app pill opens the app list as a bottom
 * sheet, and a search box narrows it. objectstack#39886 — the list is flat, in
 * the desktop switcher's order (the workbench first, Setup last), with the
 * current app checked and highlighted where it sits. A pick closes the sheet and switches by the
 * app's one address (`appAddressSegment`, objectstack#29024). The list is
 * `PhoneAppList`, the same one a phone's `/home` draws as a page.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

type MockProps = Record<string, unknown> & { children?: ReactNode; onClick?: () => void; className?: string };

// The desktop dropdown drawn inline, so the parity case below can read its
// rows without driving Radix's pointer events; the phone's Sheet stays real.
vi.mock('@object-ui/components', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DropdownMenu: (p: MockProps) => <div>{p.children}</div>,
  DropdownMenuTrigger: (p: MockProps) => <div>{p.children}</div>,
  DropdownMenuContent: (p: MockProps) => <div data-testid="app-switcher-menu">{p.children}</div>,
  DropdownMenuItem: ({ onClick, children, asChild: _asChild, className: _c, ...rest }: MockProps) => (
    <div data-menu-row="" onClick={onClick} {...rest}>{children}</div>
  ),
  DropdownMenuLabel: (p: MockProps) => <div {...p} />,
  DropdownMenuSeparator: () => <hr />,
}));

vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => <span /> }));
vi.mock('@object-ui/i18n', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@object-ui/i18n');
  return {
    ...actual,
    useObjectTranslation: () => ({
      t: (key: string, o?: { defaultValue?: string }) => o?.defaultValue ?? key,
    }),
    useObjectLabel: () => ({
      appLabel: ({ name, label }: { name: string; label?: string }) => label ?? name,
    }),
  };
});
vi.mock('../../utils', async () => {
  const appRoute = await vi.importActual<typeof import('../../utils/appRoute')>('../../utils/appRoute');
  return {
    ...appRoute,
    resolveKeyedI18nLabel: (label: unknown) => (typeof label === 'string' ? label : undefined),
  };
});

let apps: Array<Record<string, unknown>> = [];
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps, loading: false }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
}));
const viewport = vi.hoisted(() => ({ phone: true }));
vi.mock('../../hooks/usePhoneViewport', () => ({ usePhoneViewport: () => viewport.phone }));

import { AppSwitcher } from '../AppSwitcher';
import { LauncherAppsProvider } from '../../hooks/useLauncherApps';
// The source's `import()` targets, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

function renderSwitcher(onAppChange = vi.fn(), showNameOnPhone = false, path = '/apps/crm') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppSwitcher activeAppName="crm" onAppChange={onAppChange} showNameOnPhone={showNameOnPhone} />
    </MemoryRouter>,
  );
  return onAppChange;
}

function openSheet() {
  fireEvent.click(screen.getByTestId('app-switcher-trigger'));
  return within(screen.getByTestId('app-switcher-sheet'));
}

beforeEach(() => {
  viewport.phone = true;
  apps = [
    { name: 'setup', label: 'Setup', _packageId: 'com.objectstack.setup' },
    { name: 'crm', label: 'CRM' },
    { name: 'r6_app', label: 'R6 App', _packageId: 'com.qa.r6nav' },
    { name: 'r6_board', label: 'R6 Board', _packageId: 'com.qa.r6nav' },
  ];
});

afterEach(() => cleanup());

describe('the phone app pill opens the app list as a bottom sheet (objectstack#35881)', () => {
  it('one flat list with Setup last, the current app checked; no group headings', () => {
    renderSwitcher();
    const sheet = openSheet();
    expect(sheet.queryByText('Current app')).toBeNull();
    expect(sheet.queryByText('Other apps')).toBeNull();
    expect(sheet.getByTestId('phone-app-row-crm')).toHaveAttribute('aria-current', 'true');
    const rows = sheet.getAllByRole('button').filter((b) => b.dataset.testid?.startsWith('phone-app-row-'));
    expect(rows.map((b) => b.dataset.testid)).toEqual([
      'phone-app-row-crm',
      'phone-app-row-r6_app',
      'phone-app-row-r6_board',
      'phone-app-row-setup',
    ]);
  });

  it('the current app keeps its place in the order, highlighted there (objectstack#39886)', () => {
    render(
      <MemoryRouter>
        <AppSwitcher activeAppName="r6_board" onAppChange={vi.fn()} />
      </MemoryRouter>,
    );
    const sheet = openSheet();
    const rows = sheet.getAllByRole('button').filter((b) => b.dataset.testid?.startsWith('phone-app-row-'));
    expect(rows.map((b) => b.dataset.testid)).toEqual([
      'phone-app-row-crm',
      'phone-app-row-r6_app',
      'phone-app-row-r6_board',
      'phone-app-row-setup',
    ]);
    expect(rows.filter((b) => b.getAttribute('aria-current') === 'true').map((b) => b.dataset.testid)).toEqual([
      'phone-app-row-r6_board',
    ]);
    expect(sheet.getByTestId('phone-app-row-r6_board').className).toContain('bg-primary/5');
    expect(sheet.getByTestId('phone-app-row-crm').className).not.toContain('bg-primary/5');
  });

  it('search narrows the list; nothing left says so', () => {
    renderSwitcher();
    const sheet = openSheet();
    fireEvent.change(sheet.getByTestId('phone-app-list-search'), { target: { value: 'board' } });
    expect(sheet.queryByTestId('phone-app-row-crm')).toBeNull();
    expect(sheet.getByTestId('phone-app-row-r6_board')).toBeInTheDocument();
    fireEvent.change(sheet.getByTestId('phone-app-list-search'), { target: { value: 'zzz' } });
    expect(sheet.getByTestId('phone-app-list-empty')).toBeInTheDocument();
  });

  it('a pick switches by the app\'s address and closes the sheet; on its menu page the current app does not switch', () => {
    const onAppChange = renderSwitcher();
    let sheet = openSheet();
    fireEvent.click(sheet.getByTestId('phone-app-row-crm'));
    expect(onAppChange).not.toHaveBeenCalled();
    sheet = openSheet();
    fireEvent.click(sheet.getByTestId('phone-app-row-r6_board'));
    expect(onAppChange).toHaveBeenCalledWith('r6_board');
    expect(screen.queryByTestId('app-switcher-sheet')).toBeNull();
  });

  it('from any other page of it, the current app opens its menu page (objectstack#46639)', () => {
    const onAppChange = renderSwitcher(vi.fn(), false, '/apps/crm/dashboard/pipeline');
    fireEvent.click(openSheet().getByTestId('phone-app-row-crm'));
    expect(onAppChange).toHaveBeenCalledWith('crm');
  });

  it('the pill shows the app name only where asked (the menu page and the inboxes)', () => {
    renderSwitcher(vi.fn(), true);
    expect(screen.getByTestId('app-switcher-phone-name')).toHaveTextContent('CRM');
    cleanup();
    renderSwitcher(vi.fn(), false);
    expect(screen.queryByTestId('app-switcher-phone-name')).toBeNull();
  });

  it('CONTROL — above a phone the switcher is the dropdown, with no sheet', () => {
    viewport.phone = false;
    renderSwitcher();
    expect(screen.queryByTestId('app-switcher-sheet')).toBeNull();
    expect(screen.queryByTestId('phone-app-list-sheet')).toBeNull();
    expect(screen.getByTestId('app-switcher-menu')).toBeInTheDocument();
  });
});

describe('desktop and phone list the same apps in the same order (objectstack#39886)', () => {
  /** The desktop dropdown's apps top to bottom: its app rows, then its 「Settings」 row (Setup). */
  function desktopOrder(): string[] {
    viewport.phone = false;
    renderSwitcher();
    const menu = within(screen.getByTestId('app-switcher-menu'));
    const names = menu
      .getAllByTestId(/^app-switcher-row-/)
      .map((el) => el.dataset.testid!.replace('app-switcher-row-', ''));
    if (menu.queryByTestId('app-switcher-settings')) names.push('setup');
    cleanup();
    return names;
  }

  function phoneOrder(): string[] {
    viewport.phone = true;
    renderSwitcher();
    const names = openSheet()
      .getAllByRole('button')
      .filter((b) => b.dataset.testid?.startsWith('phone-app-row-'))
      .map((b) => b.dataset.testid!.replace('phone-app-row-', ''));
    cleanup();
    return names;
  }

  it('without the workbench', () => {
    const desktop = desktopOrder();
    expect(desktop).toEqual(['crm', 'r6_app', 'r6_board', 'setup']);
    expect(phoneOrder()).toEqual(desktop);
  });

  it('with the workbench, served last', () => {
    apps = [...apps, { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench' }];
    const desktop = desktopOrder();
    expect(desktop).toEqual(['workbench', 'crm', 'r6_app', 'r6_board', 'setup']);
    // On a phone the workbench is the home, which the bottom bar opens (objectstack#46639).
    expect(phoneOrder()).toEqual(desktop.slice(1));
  });
});

describe('the workbench is the home, not an app of the phone list (objectstack#46639)', () => {
  /** The list's app rows, top to bottom. */
  function rowIds(sheet: ReturnType<typeof openSheet>): Array<string | undefined> {
    return sheet
      .getAllByRole('button')
      .filter((b) => b.dataset.testid?.startsWith('phone-app-row-'))
      .map((b) => b.dataset.testid);
  }
  const PRODUCT_ROWS = ['phone-app-row-crm', 'phone-app-row-r6_app', 'phone-app-row-r6_board', 'phone-app-row-setup'];

  beforeEach(() => {
    apps = [...apps, { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench' }];
  });

  it('it is no row, from an app or from the workbench itself', () => {
    renderSwitcher();
    expect(rowIds(openSheet())).toEqual(PRODUCT_ROWS);
    cleanup();
    render(
      <MemoryRouter>
        <AppSwitcher activeAppName="com.objectstack.workbench" onAppChange={vi.fn()} />
      </MemoryRouter>,
    );
    expect(rowIds(openSheet())).toEqual(PRODUCT_ROWS);
  });

  it('search does not find it', () => {
    renderSwitcher();
    const sheet = openSheet();
    fireEvent.change(sheet.getByTestId('phone-app-list-search'), { target: { value: 'work' } });
    expect(sheet.getByTestId('phone-app-list-empty')).toBeInTheDocument();
  });

  it('CONTROL — the list is narrowed by `/me/apps`', async () => {
    const fetcher = vi.fn(
      async (_url: unknown) =>
        new Response(JSON.stringify({ apps: ['setup', 'crm', 'r6_app'].map((name) => ({ name })) }), {
          status: 200,
        }),
    );
    render(
      <MemoryRouter>
        <LauncherAppsProvider endpoint="/me-apps-double" fetcher={fetcher as unknown as typeof fetch}>
          <AppSwitcher activeAppName="crm" onAppChange={vi.fn()} />
        </LauncherAppsProvider>
      </MemoryRouter>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(rowIds(openSheet())).toEqual([
      'phone-app-row-crm',
      'phone-app-row-r6_app',
      'phone-app-row-setup',
    ]);
  });
});
