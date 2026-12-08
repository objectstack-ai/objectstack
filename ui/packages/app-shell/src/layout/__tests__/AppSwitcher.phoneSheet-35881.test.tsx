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

function renderSwitcher(onAppChange = vi.fn(), showNameOnPhone = false) {
  render(
    <MemoryRouter>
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

  it('a pick switches by the app\'s address and closes the sheet; the current app does not switch', () => {
    const onAppChange = renderSwitcher();
    let sheet = openSheet();
    fireEvent.click(sheet.getByTestId('phone-app-row-crm'));
    expect(onAppChange).not.toHaveBeenCalled();
    sheet = openSheet();
    fireEvent.click(sheet.getByTestId('phone-app-row-r6_board'));
    expect(onAppChange).toHaveBeenCalledWith('r6_board');
    expect(screen.queryByTestId('app-switcher-sheet')).toBeNull();
  });

  it('the pill shows the app name only where asked (the three tab pages)', () => {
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
    expect(phoneOrder()).toEqual(desktop);
  });
});

describe('the workbench is the first app of the phone list (objectstack#39885)', () => {
  /** The list's app rows, top to bottom. */
  function rowIds(sheet: ReturnType<typeof openSheet>): Array<string | undefined> {
    return sheet
      .getAllByRole('button')
      .filter((b) => b.dataset.testid?.startsWith('phone-app-row-'))
      .map((b) => b.dataset.testid);
  }

  beforeEach(() => {
    // Served last on purpose: the list, not the server's order, puts it first.
    apps = [...apps, { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench' }];
  });

  it('from inside another app: the workbench first, then the apps in order', () => {
    renderSwitcher();
    const sheet = openSheet();
    expect(rowIds(sheet)).toEqual([
      'phone-app-row-workbench',
      'phone-app-row-crm',
      'phone-app-row-r6_app',
      'phone-app-row-r6_board',
      'phone-app-row-setup',
    ]);
  });

  it('a pick opens the workbench by its address', () => {
    const onAppChange = renderSwitcher();
    fireEvent.click(openSheet().getByTestId('phone-app-row-workbench'));
    expect(onAppChange).toHaveBeenCalledWith('com.objectstack.workbench');
  });
  it('inside the workbench it is the current app, checked, and not drawn twice', () => {
    render(
      <MemoryRouter>
        <AppSwitcher activeAppName="com.objectstack.workbench" onAppChange={vi.fn()} />
      </MemoryRouter>,
    );
    const sheet = openSheet();
    expect(rowIds(sheet)).toEqual([
      'phone-app-row-workbench',
      'phone-app-row-crm',
      'phone-app-row-r6_app',
      'phone-app-row-r6_board',
      'phone-app-row-setup',
    ]);
    expect(sheet.getByTestId('phone-app-row-workbench')).toHaveAttribute('aria-current', 'true');
  });

  it('search narrows the workbench row like any other', () => {
    renderSwitcher();
    const sheet = openSheet();
    fireEvent.change(sheet.getByTestId('phone-app-list-search'), { target: { value: 'work' } });
    expect(rowIds(sheet)).toEqual(['phone-app-row-workbench']);
    fireEvent.change(sheet.getByTestId('phone-app-list-search'), { target: { value: 'board' } });
    expect(sheet.queryByTestId('phone-app-row-workbench')).toBeNull();
  });

  it('CONTROL — a list without the workbench is drawn as before', () => {
    apps = apps.filter((app) => app.name !== 'workbench');
    renderSwitcher();
    expect(rowIds(openSheet())[0]).toBe('phone-app-row-crm');
  });
  it('a permission set that hides the workbench (`/me/apps`) hides its row too', async () => {
    const fetcher = vi.fn(
      async (_url: unknown) =>
        new Response(JSON.stringify({ apps: ['setup', 'crm', 'r6_app', 'r6_board'].map((name) => ({ name })) }), {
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
      'phone-app-row-r6_board',
      'phone-app-row-setup',
    ]);
  });
});
