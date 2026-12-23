// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43614 — two packages may each ship an app of one name
 * (ADR-0048), and the menus treated the two as one: both rows were checked and
 * choosing the other did nothing. The current app is the app AND its package,
 * in each of the three menus that list apps: the sidebar's app menu, the top
 * bar's switcher and the phone's app list.
 *
 * The key each menu is handed is `appIdentityKey`'s, as `AppContent` hands it.
 */

// Pays the source's first dynamic loads at collection, never inside a clocked case.
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

type MockProps = Record<string, unknown> & {
  children?: ReactNode;
  onClick?: () => void;
  onSelect?: () => void;
  className?: string;
};

// The dropdowns drawn inline, so their rows are read without driving Radix's
// pointer events; the phone's Sheet stays real.
vi.mock('@object-ui/components', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DropdownMenu: (p: MockProps) => <div>{p.children}</div>,
  DropdownMenuTrigger: (p: MockProps) => <div>{p.children}</div>,
  DropdownMenuContent: (p: MockProps) => <div data-testid="open-menu">{p.children}</div>,
  DropdownMenuItem: ({ onClick, onSelect, children, asChild: _asChild, className: _c, ...rest }: MockProps) => (
    <div onClick={onClick ?? onSelect} {...rest}>{children}</div>
  ),
  DropdownMenuLabel: (p: MockProps) => <div>{p.children}</div>,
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

let apps: Array<Record<string, unknown>> = [];
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps, loading: false }),
}));
const viewport = vi.hoisted(() => ({ phone: false }));
vi.mock('../../hooks/usePhoneViewport', () => ({ usePhoneViewport: () => viewport.phone }));

import { AppSwitcher } from '../AppSwitcher';
import { SidebarAppMenu } from '../SidebarAppMenu';
import { appIdentityKey } from '../../utils/appRoute';

const SHOWCASE = { name: 'showcase_app', label: 'Showcase', _packageId: 'com.example.showcase' };
const OWN = { name: 'showcase_app', label: 'OWN APP', _packageId: 'com.example.qaholder' };
const CRM = { name: 'crm', label: 'CRM', _packageId: 'com.example.crm' };

/** Each menu, with its rows' test-id prefix and its trigger. */
const MENUS = [
  { menu: 'the sidebar app menu', phone: false, prefix: 'sidebar-app-menu-row-', trigger: 'sidebar-app-menu-trigger', Menu: SidebarAppMenu },
  { menu: 'the switcher', phone: false, prefix: 'app-switcher-row-', trigger: 'app-switcher-trigger', Menu: AppSwitcher },
  { menu: 'the phone list', phone: true, prefix: 'phone-app-row-', trigger: 'app-switcher-trigger', Menu: AppSwitcher },
] as const;

type MenuCase = (typeof MENUS)[number];

function open({ phone, prefix, trigger, Menu }: MenuCase, activeAppName: string) {
  viewport.phone = phone;
  const onAppChange = vi.fn();
  render(
    <MemoryRouter>
      <Menu activeAppName={activeAppName} onAppChange={onAppChange} />
    </MemoryRouter>,
  );
  const named = screen.getByTestId(trigger).getAttribute('title');
  if (phone) fireEvent.click(screen.getByTestId(trigger));
  const box = within(phone ? screen.getByTestId('app-switcher-sheet') : screen.getByTestId('open-menu'));
  const rows = () => box.getAllByTestId((id) => id.startsWith(prefix));
  return {
    onAppChange,
    named,
    labels: () => rows().map((r) => r.textContent),
    checked: () => rows().filter((r) => r.querySelector('svg.lucide-check')).map((r) => r.textContent),
    ids: () => rows().map((r) => r.dataset.testid!.slice(prefix.length)),
    pick: (label: string) => fireEvent.click(rows().find((r) => r.textContent === label)!),
  };
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"data":[]}', { status: 200 })));
  apps = [SHOWCASE, OWN, CRM];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(MENUS)('$menu tells two apps of one name apart (objectstack#43614)', (menu) => {
  it.each([
    { current: SHOWCASE, other: OWN },
    { current: OWN, other: SHOWCASE },
  ])('in $current.label: it names that app, checks that row alone, and opens $other.label', ({ current, other }) => {
    const drawn = open(menu, appIdentityKey(apps, current)!);
    expect(drawn.named).toBe(current.label);
    expect(drawn.labels()).toEqual(['Showcase', 'OWN APP', 'CRM']);
    expect(drawn.checked()).toEqual([current.label]);
    drawn.pick(other.label);
    expect(drawn.onAppChange.mock.calls).toEqual([[other._packageId]]);
  });

  it('an app no package owns opens by the shared name, and is told apart from the packaged one', () => {
    const LOCAL = { name: 'showcase_app', label: 'Local' };
    apps = [SHOWCASE, LOCAL];
    const inPackaged = open(menu, appIdentityKey(apps, SHOWCASE)!);
    expect(inPackaged.checked()).toEqual(['Showcase']);
    inPackaged.pick('Local');
    expect(inPackaged.onAppChange).toHaveBeenCalledWith('showcase_app');
    cleanup();
    const inLocal = open(menu, appIdentityKey(apps, LOCAL)!);
    expect(inLocal.named).toBe('Local');
    expect(inLocal.checked()).toEqual(['Local']);
  });

  it('control: an app whose name nobody shares is found by that name, its row id unchanged', () => {
    apps = [SHOWCASE, CRM];
    const drawn = open(menu, 'crm');
    expect(drawn.named).toBe('CRM');
    expect(drawn.checked()).toEqual(['CRM']);
    expect(drawn.ids()).toEqual(['showcase_app', 'crm']);
    drawn.pick('Showcase');
    expect(drawn.onAppChange.mock.calls).toEqual([['com.example.showcase']]);
  });
});
