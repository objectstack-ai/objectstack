// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37401 — the Packages page's development face retired: every
 * address of it lands on a working page in one redirect, and the
 * administration face's addresses still draw the page.
 *
 *  - The whole table, pure (`retiredPackagesFaceTarget`): a holder of the
 *    Setup → Packages pair lands on Setup → Packages with the Source filter
 *    and the package the address named; anyone else on that package's 概览 in
 *    Studio, or on Studio's entry.
 *  - The route element (`PackagesRoute`), mounted as `builtinComponents`
 *    registers it, with the capability answer the session gives: the
 *    redirect is a replace (Back does not return to the retired address), and
 *    the router state the address arrived with travels with it.
 */

import '@testing-library/jest-dom/vitest';
// PackagesPage's create form reaches `celAuthoring`'s `import('@objectstack/lint')`:
// paid at collection, never inside a clocked case (`pnpm check:test-source-alias`).
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';

const held = vi.hoisted(() => ({ setupPair: true }));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ hasCapabilities: () => held.setupPair }),
}));
vi.mock('./PackagesPage.js', () => ({ PackagesPage: () => <div data-testid="packages-page" /> }));

import { retiredPackagesFaceTarget } from './retiredPackagesFace';
import { PackagesRoute } from './PackagesRoute';
import { SETUP_PACKAGES_PATH, setupPackagePath } from './packageSource';

const ROUTE = '/apps/:app/component/developer/packages';
const STUDIO_ADDRESS = '/apps/studio/component/developer/packages';

describe('where a retired development-face address lands (objectstack#37401)', () => {
  const holder: Array<[search: string, to: string]> = [
    ['', SETUP_PACKAGES_PATH],
    ['?package=com.acme.crm', setupPackagePath('com.acme.crm')],
    ['?source=authored', `${SETUP_PACKAGES_PATH}&source=authored`],
    ['?source=code&package=com.acme.crm', `${SETUP_PACKAGES_PATH}&source=code&package=com.acme.crm`],
    // An unknown or repeated Source is carried as named: Setup → Packages
    // refuses it by name, as the retired face did.
    ['?source=bogus', `${SETUP_PACKAGES_PATH}&source=bogus`],
    ['?source=code&source=authored', `${SETUP_PACKAGES_PATH}&source=code&source=authored`],
    // A param the retired face read once (`?new=package` opened nothing there) is not carried.
    ['?new=package', SETUP_PACKAGES_PATH],
  ];
  it.each(holder)('a Setup → Packages holder: %j → %s', (search, to) => {
    expect(retiredPackagesFaceTarget(search, true)).toBe(to);
  });

  const nonHolder: Array<[search: string, to: string]> = [
    ['', '/studio'],
    ['?package=com.acme.crm', '/studio/com.acme.crm/overview'],
    ['?source=authored', '/studio'],
  ];
  it.each(nonHolder)('anyone else: %j → %s', (search, to) => {
    expect(retiredPackagesFaceTarget(search, false)).toBe(to);
  });

  const drawn = ['?face=admin', '?face=admin&source=code', '?face=dev', '?face=admin&face=admin', '?source=marketplace'];
  it.each(drawn)('%j is the administration face (or its refusal): no redirect, whoever asks', (search) => {
    expect(retiredPackagesFaceTarget(search, true)).toBeNull();
    expect(retiredPackagesFaceTarget(search, false)).toBeNull();
  });

  it('CONTROL: a repeated marketplace Source is no Installed Apps address: it redirects, carried as named', () => {
    expect(retiredPackagesFaceTarget('?source=marketplace&source=marketplace', true)).toBe(
      `${SETUP_PACKAGES_PATH}&source=marketplace&source=marketplace`,
    );
  });

  it('every landing is a settled address: asked again, it draws', () => {
    for (const [search] of holder) {
      const to = retiredPackagesFaceTarget(search, true)!;
      expect(retiredPackagesFaceTarget(to.slice(to.indexOf('?')), true)).toBeNull();
    }
  });
});

function Where() {
  const { pathname, search, state } = useLocation();
  const type = useNavigationType();
  return (
    <div data-testid="where" data-type={type} data-state={JSON.stringify(state ?? null)}>
      {pathname + search}
    </div>
  );
}

function mount(entry: string, state?: unknown) {
  render(
    <MemoryRouter initialEntries={[{ pathname: entry.split('?')[0], search: entry.includes('?') ? `?${entry.split('?')[1]}` : '', state }]}>
      <Routes>
        <Route path={ROUTE} element={<><PackagesRoute /><Where /></>} />
        <Route path="/studio/*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  held.setupPair = true;
});

describe('the developer:packages route element (objectstack#37401)', () => {
  it('a holder on the retired Studio address lands on Setup → Packages, replacing it, with its state', () => {
    mount(`${STUDIO_ADDRESS}?package=com.acme.crm`, { from: 'sidebar' });
    expect(screen.getByTestId('where')).toHaveTextContent(setupPackagePath('com.acme.crm'));
    expect(screen.getByTestId('where')).toHaveAttribute('data-type', 'REPLACE');
    expect(screen.getByTestId('where')).toHaveAttribute('data-state', JSON.stringify({ from: 'sidebar' }));
    expect(screen.getByTestId('packages-page')).toBeInTheDocument();
  });

  it('anyone else lands on the package in Studio, and never draws the page', () => {
    held.setupPair = false;
    mount(`${STUDIO_ADDRESS}?package=com.acme.crm`);
    expect(screen.getByTestId('where')).toHaveTextContent('/studio/com.acme.crm/overview');
    expect(screen.queryByTestId('packages-page')).toBeNull();
  });

  it('CONTROL: Setup → Packages draws the page where it is', () => {
    mount(SETUP_PACKAGES_PATH);
    expect(screen.getByTestId('packages-page')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(SETUP_PACKAGES_PATH);
    expect(screen.getByTestId('where')).toHaveAttribute('data-type', 'POP');
  });
});
