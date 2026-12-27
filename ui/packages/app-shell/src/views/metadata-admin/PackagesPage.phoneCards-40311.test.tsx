// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40311 — Setup → Packages on a phone.
 *
 * At 390 px the list was one table that scrolled sideways and cut off the
 * Source column. Below the 768 px app breakpoint (`max-md:`, the width the
 * object list's card rows switch at) the same rows now stack as cards: the
 * header row is hidden, each row is a bordered column, and each value cell is
 * a line that names its column through `data-label` (drawn by CSS
 * `content: attr(data-label)`, so a cell's text stays its value alone and the
 * desktop table is unchanged). An empty cell draws no line.
 *
 * jsdom applies no CSS, so these pins hold the markup the phone face is drawn
 * from; the screenshots on the PR show it drawn at 390 and 1280.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

import { PackagesPage, type InstalledPackageRow } from './PackagesPage';
import '@objectstack/formula';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { t } from './i18n';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';
// Pay the source's dynamic loads during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/formula/formula-return';

const CODE: InstalledPackageRow = {
  manifest: { id: 'com.acme.code', name: 'Code App', version: '1.0.0', scope: 'project' },
  enabled: true,
  source: 'code',
  writable: false,
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function serve(packages: unknown[]) {
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async () => reply(200, { features: { installLocal: false } })));
  await initRuntimeConfig();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const path = new URL(String(input), 'http://console.test').pathname;
      if (path === '/api/v1/packages/summary') return reply(200, { success: true, data: { packages } });
      return reply(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${path}` } });
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

const classes = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/);

describe('Setup → Packages stacks its rows as cards below the app breakpoint (objectstack#40311)', () => {
  it('hides the header row and draws each row as a bordered column', async () => {
    await serve([CODE]);
    render(
      <MemoryRouter initialEntries={['/apps/setup/component/developer/packages?face=admin']}>
        <PackagesPage />
      </MemoryRouter>,
    );

    const row = await screen.findByTestId('pkg-row-com.acme.code');
    const table = screen.getByTestId('pkg-installed-apps-table');
    expect(classes(table)).toContain('max-md:block');
    expect(classes(table.querySelector('thead')!)).toContain('max-md:hidden');
    expect(classes(table.querySelector('tbody')!)).toEqual(expect.arrayContaining(['max-md:flex', 'max-md:flex-col']));
    expect(classes(row)).toEqual(expect.arrayContaining(['max-md:flex', 'max-md:flex-col', 'max-md:border']));
  });

  it('names every value cell by its column, and keeps the cell text the value alone', async () => {
    await serve([CODE]);
    render(
      <MemoryRouter initialEntries={['/apps/setup/component/developer/packages?face=admin']}>
        <PackagesPage />
      </MemoryRouter>,
    );

    const row = await screen.findByTestId('pkg-row-com.acme.code');
    const cells = Array.from(row.querySelectorAll('td'));
    const labelled = cells.filter((c) => c.hasAttribute('data-label'));
    expect(labelled.map((c) => c.getAttribute('data-label'))).toEqual([
      t('engine.packages.col.version', 'en'),
      t('engine.packages.col.status', 'en'),
      t('engine.packages.col.source', 'en'),
      t('engine.packages.installedApps.col.update', 'en'),
    ]);
    for (const cell of labelled) {
      expect(classes(cell)).toEqual(
        expect.arrayContaining(['max-md:flex', 'max-md:empty:hidden', 'max-md:before:content-[attr(data-label)]']),
      );
    }
    // The label is drawn by CSS, never put in the cell's text.
    expect(labelled[0]).toHaveTextContent(/^1\.0\.0$/);
    expect(within(labelled[2]).getByTestId('pkg-source')).toHaveAttribute('data-source', 'code');
    // A code package has no update line: the cell is empty, so the phone face draws none.
    expect(labelled[3]).toBeEmptyDOMElement();
  });
});
