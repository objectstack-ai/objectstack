// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench's 「All apps」 panel (objectstack#39942): its grouping (product
 * apps, then 「Platform」, never the workbench), its search, the 「Add app」
 * doors only for a viewer who may add apps, and its keyboard path. Also pins
 * the retirement of 「Start with a template」: the 「Add app」 list has no
 * template entry, and no language pack carries the retired label.
 */

// The source loads these on demand; loading them here keeps that out of a test's time limit.
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, cleanup, fireEvent, within, renderHook } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, o?: { defaultValue?: string }) => o?.defaultValue ?? key,
    language: 'en',
  }),
  useObjectLabel: () => ({
    appLabel: (app: { name: string; label?: string }) => app.label ?? app.name,
  }),
}));

const viewer = { isAdmin: true, canAuthor: true };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: viewer.isAdmin, isResolved: true }),
}));
vi.mock('../../../hooks/useCanAuthorMetadata', () => ({ useCanAuthorMetadata: () => viewer.canAuthor }));
vi.mock('../../../hooks/useNewPackageDoorPath', () => ({
  useNewPackageDoorPath: () => '/apps/setup/component/developer/packages?face=admin&new=package',
  useNewPackageDoor: () => ({ to: '/apps/setup/component/developer/packages?face=admin&new=package' }),
}));
const deployment = { aiStudio: true, marketplace: true };
vi.mock('../../../runtime-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isAiStudioEnabled: () => deployment.aiStudio,
  isMarketplaceEnabled: () => deployment.marketplace,
}));

import { builtInLocales } from '@object-ui/i18n/locales';
import {
  WorkbenchAllAppsPanel,
  WorkbenchAllAppsPanelContent,
  allAppsGridMove,
  allAppsPanelGroups,
} from '../WorkbenchAllAppsPanel';
import { useAddAppEntries } from '../../../hooks/useAddAppEntries';

const WORKBENCH = { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench' };
const SETUP = { name: 'setup', label: 'Setup', _packageId: 'com.objectstack.setup' };
const STUDIO = { name: 'studio', label: 'Studio', _packageId: 'com.objectstack.studio' };
const CRM = { name: 'crm', label: 'CRM', _packageId: 'com.acme.crm' };
const HR = { name: 'hr', label: 'Human Resources', _packageId: 'com.acme.hr' };
const products = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ name: `p${i + 1}`, label: `P${i + 1}`, _packageId: `com.acme.p${i + 1}` }));

beforeEach(() => {
  viewer.isAdmin = true;
  viewer.canAuthor = true;
  deployment.aiStudio = true;
  deployment.marketplace = true;
});
afterEach(() => cleanup());

function renderContent(apps: any[]) {
  render(
    <MemoryRouter>
      <WorkbenchAllAppsPanelContent launcherApps={apps} routeApps={apps} />
    </MemoryRouter>,
  );
}
const ids = (testId: string) =>
  Array.from(screen.getByTestId(testId).querySelectorAll('a')).map((a) => a.getAttribute('data-testid'));

describe('allAppsPanelGroups', () => {
  const label = (app: { label: string }) => app.label;

  it('puts product apps first in launcher order, Setup and Studio in 「Platform」, never the workbench', () => {
    const groups = allAppsPanelGroups([SETUP, HR, WORKBENCH, STUDIO, CRM], '', label);
    expect(groups.product.map((a) => a.name)).toEqual(['hr', 'crm']);
    expect(groups.platform.map((a) => a.name)).toEqual(['setup', 'studio']);
  });

  it('narrows both groups as the switcher does: the label, case-insensitive, anywhere in it', () => {
    const groups = allAppsPanelGroups([SETUP, HR, STUDIO, CRM, WORKBENCH], '  RES ', label);
    expect(groups.product.map((a) => a.name)).toEqual(['hr']);
    expect(groups.platform).toEqual([]);
    expect(allAppsPanelGroups([WORKBENCH], 'work', label)).toEqual({ product: [], platform: [] });
  });
});

describe('allAppsGridMove', () => {
  // Two full rows of four, a row of two, then two door rows of one.
  const rows = [4, 4, 2, 1, 1];

  it('Left and Right walk the reading order across rows', () => {
    expect(allAppsGridMove(rows, { row: 0, col: 3 }, 'ArrowRight')).toEqual({ row: 1, col: 0 });
    expect(allAppsGridMove(rows, { row: 1, col: 0 }, 'ArrowLeft')).toEqual({ row: 0, col: 3 });
    expect(allAppsGridMove(rows, { row: 0, col: 0 }, 'ArrowLeft')).toBeNull();
    expect(allAppsGridMove(rows, { row: 4, col: 0 }, 'ArrowRight')).toBeNull();
  });

  it('Up and Down keep the column, clamped to a shorter row; Up from the first row leaves the grid', () => {
    expect(allAppsGridMove(rows, { row: 0, col: 2 }, 'ArrowDown')).toEqual({ row: 1, col: 2 });
    expect(allAppsGridMove(rows, { row: 1, col: 3 }, 'ArrowDown')).toEqual({ row: 2, col: 1 });
    expect(allAppsGridMove(rows, { row: 2, col: 1 }, 'ArrowDown')).toEqual({ row: 3, col: 0 });
    expect(allAppsGridMove(rows, { row: 0, col: 1 }, 'ArrowUp')).toBeNull();
    expect(allAppsGridMove(rows, { row: 4, col: 0 }, 'ArrowDown')).toBeNull();
  });
});

describe('WorkbenchAllAppsPanelContent', () => {
  it('draws product apps, then the 「Platform」 group with Setup and Studio only; never the workbench', () => {
    renderContent([SETUP, WORKBENCH, HR, STUDIO, CRM]);
    expect(ids('workbench-all-apps-product')).toEqual(['workbench-all-apps-app-hr', 'workbench-all-apps-app-crm']);
    expect(ids('workbench-all-apps-platform')).toEqual(['workbench-all-apps-app-setup', 'workbench-all-apps-app-studio']);
    expect(screen.getByRole('heading', { name: 'Platform' })).toBeInTheDocument();
    expect(screen.queryByTestId('workbench-all-apps-app-workbench')).not.toBeInTheDocument();
    expect(screen.getByTestId('workbench-all-apps-app-hr')).toHaveAttribute('href', '/apps/com.acme.hr');
    // Product group before the platform group, the doors last.
    const panel = screen.getByTestId('workbench-all-apps-panel');
    const order = ['workbench-all-apps-product', 'workbench-all-apps-platform', 'workbench-all-apps-add'].map((id) =>
      Array.from(panel.querySelectorAll('[data-testid]')).findIndex((n) => n.getAttribute('data-testid') === id),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('searching filters the panel; a search that matches nothing says so', () => {
    renderContent([SETUP, WORKBENCH, HR, STUDIO, CRM]);
    const search = screen.getByTestId('workbench-all-apps-search');
    fireEvent.change(search, { target: { value: 'stu' } });
    expect(screen.queryByTestId('workbench-all-apps-product')).not.toBeInTheDocument();
    expect(ids('workbench-all-apps-platform')).toEqual(['workbench-all-apps-app-studio']);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByTestId('workbench-all-apps-empty')).toHaveTextContent('No apps match');
    // The doors are actions, not apps: a search never hides them.
    expect(screen.getByTestId('workbench-all-apps-add')).toBeInTheDocument();
  });

  it('a viewer who may add apps sees exactly 「New blank app」 and 「Install from Marketplace」', () => {
    renderContent([WORKBENCH, CRM]);
    expect(ids('workbench-all-apps-add')).toEqual(['workbench-all-apps-add-new-in-studio', 'workbench-all-apps-add-marketplace']);
    const add = within(screen.getByTestId('workbench-all-apps-add'));
    expect(add.getByTestId('workbench-all-apps-add-new-in-studio')).toHaveTextContent('New blank app');
    expect(add.getByTestId('workbench-all-apps-add-marketplace')).toHaveTextContent('Install from Marketplace');
    expect(add.getByTestId('workbench-all-apps-add-marketplace')).toHaveAttribute('href', '/apps/setup/system/marketplace');
  });

  it.each([
    ['a member', false, true],
    ['an admin who may not author metadata', true, false],
  ])('%s sees no add entries', (_who, isAdmin, canAuthor) => {
    viewer.isAdmin = isAdmin;
    viewer.canAuthor = canAuthor;
    renderContent([WORKBENCH, CRM, SETUP]);
    expect(screen.queryByTestId('workbench-all-apps-add')).not.toBeInTheDocument();
    expect(ids('workbench-all-apps-product')).toEqual(['workbench-all-apps-app-crm']);
  });

  it('focus lands in the search field; ArrowDown enters the grid; arrows move by tile and by row; ArrowUp returns', () => {
    renderContent([WORKBENCH, ...products(5), SETUP]);
    const search = screen.getByTestId('workbench-all-apps-search');
    expect(search).toHaveFocus();
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(screen.getByTestId('workbench-all-apps-app-p1')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(screen.getByTestId('workbench-all-apps-app-p2')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    // Row two holds p5 alone: the column clamps to it.
    expect(screen.getByTestId('workbench-all-apps-app-p5')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(screen.getByTestId('workbench-all-apps-app-setup')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(screen.getByTestId('workbench-all-apps-add-new-in-studio')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(screen.getByTestId('workbench-all-apps-add-marketplace')).toHaveFocus();
    for (let i = 0; i < 5; i++) fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(search).toHaveFocus();
  });
});

describe('the tiles in a right-to-left page (objectstack#44676)', () => {
  afterEach(() => document.documentElement.removeAttribute('dir'));

  it('ArrowLeft moves to the next tile, ArrowRight back', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    renderContent([WORKBENCH, ...products(5), SETUP]);
    fireEvent.keyDown(screen.getByTestId('workbench-all-apps-search'), { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(screen.getByTestId('workbench-all-apps-app-p2')).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(screen.getByTestId('workbench-all-apps-app-p1')).toHaveFocus();
  });
});

describe('WorkbenchAllAppsPanel', () => {
  it('opens a popover from its trigger, and Escape closes it', async () => {
    render(
      <MemoryRouter>
        <WorkbenchAllAppsPanel launcherApps={[WORKBENCH, CRM, SETUP]} routeApps={[WORKBENCH, CRM, SETUP]} variant="popover">
          <button type="button">All apps</button>
        </WorkbenchAllAppsPanel>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'All apps' }));
    const popover = await screen.findByTestId('workbench-all-apps-popover');
    expect(within(popover).getByTestId('workbench-all-apps-search')).toHaveFocus();
    fireEvent.keyDown(within(popover).getByTestId('workbench-all-apps-search'), { key: 'Escape' });
    expect(screen.queryByTestId('workbench-all-apps-popover')).not.toBeInTheDocument();
  });

  it('opens a bottom sheet where the caller asks for one (the phone)', async () => {
    render(
      <MemoryRouter>
        <WorkbenchAllAppsPanel launcherApps={[WORKBENCH, CRM]} routeApps={[WORKBENCH, CRM]} variant="sheet">
          <button type="button">All apps</button>
        </WorkbenchAllAppsPanel>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'All apps' }));
    const sheet = await screen.findByTestId('workbench-all-apps-sheet');
    expect(within(sheet).getByTestId('workbench-all-apps-app-crm')).toBeInTheDocument();
  });
});

describe('「Start with a template」 is retired everywhere (objectstack#39942)', () => {
  it('the 「Add app」 list has no template entry', () => {
    const { result } = renderHook(() => useAddAppEntries(), { wrapper: MemoryRouter });
    expect(result.current.map((e) => e.key)).toEqual(['new-in-studio', 'marketplace']);
    expect(result.current.map((e) => e.label)).not.toContain('Start with a template');
  });

  // The released `home.template.*` keys stay in the packs, unread, until their
  // own retirement: the label may live there and nowhere else.
  const KEPT_UNREAD = new Set(['home.template.title', 'home.template.marketplaceDisabled']);

  it('no language pack carries the retired label outside the kept, unread `home.template` keys', () => {
    const offenders: string[] = [];
    const walk = (node: unknown, path: string, lang: string) => {
      if (typeof node === 'string') {
        if (!KEPT_UNREAD.has(path) && /从模板开始|從模板開始|start with a template/i.test(node)) offenders.push(`${lang} :: ${path}`);
        return;
      }
      if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) walk(v, path ? `${path}.${k}` : k, lang);
      }
    };
    const langs = Object.keys(builtInLocales);
    expect(langs.length).toBeGreaterThanOrEqual(10);
    for (const lang of langs) {
      const pack = (builtInLocales as Record<string, any>)[lang];
      walk(pack, '', lang);
      expect(pack?.home?.marketplace?.install, lang).toEqual(expect.any(String));
    }
    expect(offenders).toEqual([]);
  });

  it('no app-shell source reads a kept `home.template` key', () => {
    const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    const sources = (readdirSync(srcRoot, { recursive: true }) as string[])
      .filter((path) => /\.tsx?$/.test(path) && !path.includes('__tests__') && !/\.test\.tsx?$/.test(path))
      .map((path) => [path, readFileSync(join(srcRoot, path), 'utf8')] as const);
    expect(sources.length).toBeGreaterThan(100);
    const readers = sources.filter(([, text]) => /['"`]home\.template\./.test(text)).map(([path]) => path);
    expect(readers).toEqual([]);
  });
});
