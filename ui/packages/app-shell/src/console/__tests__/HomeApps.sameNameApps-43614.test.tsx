// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43614 — the launcher tiles of two packages' same-named apps:
 * each opens its own app and carries its own last-opened time, which was kept
 * under the name and so was one time for both.
 */

// Pays the source's first dynamic loads at collection, never inside a clocked case.
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => <span /> }));

import { HomeAppsStrip } from '../home/HomeAppsStrip';
import { lastOpenedByApp } from '../home/appLastOpened';
import { WorkbenchAppDock } from '../workbench/WorkbenchAppDock';

const A = { name: 'sales', label: 'Sales A', _packageId: 'com.vendor.a' };
const B = { name: 'sales', label: 'Sales B', _packageId: 'com.vendor.b' };
const APPS = [A, B];

function draw(ui: ReactElement) {
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter>{ui}</MemoryRouter>
    </I18nProvider>,
  );
}

const link = (label: string) => screen.getByText(label).closest('a')!;

afterEach(() => cleanup());

describe('the launcher tiles of two apps of one name (objectstack#43614)', () => {
  it('Home: each tile opens its app, and only the app that was opened says when', () => {
    const opened = lastOpenedByApp(APPS, [
      { href: '/apps/com.vendor.b/lead', visitedAt: new Date(Date.now() - 2 * 3600_000).toISOString() },
    ]);
    draw(
      <HomeAppsStrip apps={APPS} routeApps={APPS} onBrowseMarketplace={() => {}} isAdmin={false} lastOpened={opened} />,
    );
    expect(link('Sales A')).toHaveAttribute('href', '/apps/com.vendor.a');
    expect(link('Sales B')).toHaveAttribute('href', '/apps/com.vendor.b');
    expect(link('Sales A').textContent).not.toMatch(/ago/);
    expect(link('Sales B').textContent).toMatch(/ago/);
  });

  it('the workbench Dock: each tile opens its app', () => {
    draw(<WorkbenchAppDock launcherApps={APPS} routeApps={APPS} layout="grid" />);
    expect(link('Sales A')).toHaveAttribute('href', '/apps/com.vendor.a');
    expect(link('Sales B')).toHaveAttribute('href', '/apps/com.vendor.b');
  });
});
