// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36908 (epic #36890 decision 9) — bare `/studio` draws no page.
 * It opens the package the author was last in, still named by the package
 * list; otherwise the package list: Setup → Packages for a principal who may
 * open it, the Loose list of flows on the cross-package leg for one who may
 * only enter Studio. (objectstack#37565: the "All metadata" area across
 * packages it landed on first is Setup's environment directory now, which
 * such a principal may not open. objectstack#38150: the package-less scope
 * (`~org`) it landed on next is retired, and that list is where the scope's
 * addresses land.) The retired `/studio?new=package` bookmark lands on
 * Setup's New Package for the first, and on that same list for the second.
 *
 * That such a principal can open the list is measured on the real surface, in
 * `StudioDesignSurface.packageLessFlows-11553.test.tsx`.
 *
 * objectstack#37958 — "opens the package" means its 概览 Overview
 * (`/studio/<package>/overview`; ADR-0084, amended 2026-11-28), the one
 * landing the switcher and the bare package address share. The cases below
 * that pinned the bare address are re-pointed, and the landing has its own
 * block.
 *
 * The recent store and the list read are stubbed at their modules: what is
 * measured is where the entry SENDS the author, read off the router's
 * location.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const recent = vi.hoisted(() => ({ items: [] as Array<{ type: string; name: string }> }));
const listed = vi.hoisted(() => ({ read: async (): Promise<ReadonlySet<string>> => new Set<string>() }));

vi.mock('../../context/RecentItemsProvider.js', () => ({
  useRecentItems: () => ({ recentItems: recent.items }),
}));
vi.mock('./packages-io.js', () => ({
}));
vi.mock('./packageSummaryRead.js', () => ({
  fetchListedPackageSummaries: () => listed.read(),
}));

import { StudioEntryRedirect } from './StudioEntryRedirect';
import { studioPackageOverviewPath } from './studioOverviewAddress';
import { studioPillarRedirect } from './studioPillarRedirectModel';
import { newPackageDoorPath, studioEntryFallbackPath, studioNewPackageEntryPath } from './studioEntryPermissions';
import { retiredOrgScopeTarget } from './studioOrgScopeRetired';

const SETUP_PACKAGES = '/apps/setup/component/developer/packages?face=admin';
/** objectstack#38150 — the Loose list of flows on the cross-package leg, `retiredOrgScopeTarget()`. */
const LOOSE_FLOWS = '/studio/~all/metadata/flow?source=loose';
const ADMIN = ['studio.access', 'setup.access', 'manage_platform_settings'];
/** May enter Studio and author metadata; holds neither capability Setup → Packages is shown under. */
const STUDIO_ONLY = ['studio.access', 'manage_metadata'];

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where">{`${pathname}${search}`}</div>;
}

function renderEntry(url = '/studio', systemPermissions: string[] | undefined = ADMIN) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/studio"
          element={<StudioEntryRedirect systemPermissions={systemPermissions} pending={<div data-testid="pending" />} />}
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

const pkg = (name: string) => ({ type: 'package', name });

afterEach(() => {
  cleanup();
  recent.items = [];
  listed.read = async () => new Set<string>();
});

describe("Studio's entry: the package last opened (objectstack#36908)", () => {
  it('opens the newest remembered package the list still names', async () => {
    recent.items = [{ type: 'object', name: 'account' }, pkg('com.acme.crm'), pkg('com.acme.hr')];
    listed.read = async () => new Set(['com.acme.crm', 'com.acme.hr']);
    renderEntry();
    expect(await screen.findByTestId('where')).toHaveTextContent(/^\/studio\/com\.acme\.crm\/overview$/);
  });

  it('passes over a remembered package the list no longer names', async () => {
    recent.items = [pkg('com.acme.gone'), pkg('com.acme.hr')];
    listed.read = async () => new Set(['com.acme.hr']);
    renderEntry();
    expect(await screen.findByTestId('where')).toHaveTextContent(/^\/studio\/com\.acme\.hr\/overview$/);
  });

  it('with no remembered package the list names, lands on the package list', async () => {
    recent.items = [pkg('com.acme.gone')];
    listed.read = async () => new Set(['com.acme.hr']);
    renderEntry();
    expect(await screen.findByTestId('where')).toHaveTextContent(SETUP_PACKAGES);
  });

  it('draws the pending element while the list is read, never a page of its own', async () => {
    recent.items = [pkg('com.acme.crm')];
    let answer!: (ids: ReadonlySet<string>) => void;
    listed.read = () => new Promise((resolve) => (answer = resolve));
    renderEntry();
    expect(screen.getByTestId('pending')).toBeInTheDocument();
    answer(new Set(['com.acme.crm']));
    expect(await screen.findByTestId('where')).toHaveTextContent(/^\/studio\/com\.acme\.crm\/overview$/);
  });

  it('when the list cannot be read, opens the newest remembered package (Studio reports the read)', async () => {
    recent.items = [pkg('com.acme.crm'), pkg('com.acme.hr')];
    listed.read = async () => {
      throw new Error('503');
    };
    renderEntry();
    expect(await screen.findByTestId('where')).toHaveTextContent(/^\/studio\/com\.acme\.crm\/overview$/);
  });
});

describe("Studio's entry opens the last package on its 概览 Overview (objectstack#37958)", () => {
  it('lands on `/studio/<package>/overview`, where the bare package address lands too', async () => {
    recent.items = [pkg('com.acme.crm')];
    listed.read = async () => new Set(['com.acme.crm']);
    renderEntry();
    const where = await screen.findByTestId('where');
    expect(where).toHaveTextContent(/^\/studio\/com\.acme\.crm\/overview$/);
    expect(where.textContent).toBe(studioPackageOverviewPath('com.acme.crm'));
    // One landing: the route sends the bare address to the very same place.
    expect(studioPillarRedirect('com.acme.crm', undefined, '')).toEqual({ kind: 'navigate', to: where.textContent });
  });

  it('the same landing when the list cannot be read', async () => {
    recent.items = [pkg('com.acme.hr')];
    listed.read = async () => {
      throw new Error('503');
    };
    renderEntry();
    expect(await screen.findByTestId('where')).toHaveTextContent(/^\/studio\/com\.acme\.hr\/overview$/);
  });
});

describe("Studio's entry: the package list (objectstack#36908)", () => {
  it('with nothing remembered, an administrator lands on Setup → Packages without reading the list', async () => {
    const read = vi.fn(async () => new Set<string>());
    listed.read = read;
    renderEntry();
    expect(await screen.findByTestId('where')).toHaveTextContent(SETUP_PACKAGES);
    expect(read).not.toHaveBeenCalled();
  });

  it('a principal who may enter Studio but not Setup → Packages lands on the Loose list of flows', async () => {
    renderEntry('/studio', ['studio.access', 'setup.access']);
    expect((await screen.findByTestId('where')).textContent).toBe(LOOSE_FLOWS);
  });

  // objectstack#38150 — the landing is the very address the retired scope's redirect uses, so an
  // old bookmark of the previous landing (`/studio/~org/…`) and this entry reach one page.
  it('that landing is where every address of the retired package-less scope lands', () => {
    expect(studioEntryFallbackPath(STUDIO_ONLY)).toBe(retiredOrgScopeTarget());
    expect(studioPillarRedirect('~org', undefined, '')).toEqual({ kind: 'navigate', to: studioEntryFallbackPath(STUDIO_ONLY) });
    expect(studioEntryFallbackPath(STUDIO_ONLY)).not.toContain('~org');
  });

  it('the fallback reads the two capabilities Setup → Packages is shown under, and holds nothing for no answer', () => {
    expect(studioEntryFallbackPath(ADMIN)).toBe(SETUP_PACKAGES);
    expect(studioEntryFallbackPath(['studio.access', 'manage_platform_settings'])).toBe(LOOSE_FLOWS);
    expect(studioEntryFallbackPath(['studio.access', 'setup.access'])).toBe(LOOSE_FLOWS);
    expect(studioEntryFallbackPath(undefined)).toBe(LOOSE_FLOWS);
  });
});

describe('the retired `/studio?new=package` bookmark (objectstack#36908)', () => {
  it("CONTROL — an administrator lands on Setup's New Package, whatever is remembered", async () => {
    recent.items = [pkg('com.acme.crm')];
    listed.read = async () => new Set(['com.acme.crm']);
    renderEntry('/studio?new=package');
    expect(await screen.findByTestId('where')).toHaveTextContent(`${SETUP_PACKAGES}&new=package`);
  });

  it('a principal who may enter Studio but not Setup → Packages is never sent to Setup: the Loose list of flows', async () => {
    recent.items = [pkg('com.acme.crm')];
    listed.read = async () => new Set(['com.acme.crm']);
    renderEntry('/studio?new=package', STUDIO_ONLY);
    const where = await screen.findByTestId('where');
    expect(where.textContent).toBe(LOOSE_FLOWS);
    expect(where.textContent).not.toContain('/apps/setup');
  });

  it('the forward reads the same two capabilities as the fallback, and holds nothing for no answer', () => {
    expect(studioNewPackageEntryPath(ADMIN)).toBe(`${SETUP_PACKAGES}&new=package`);
    expect(studioNewPackageEntryPath(['studio.access', 'manage_platform_settings'])).toBe(LOOSE_FLOWS);
    expect(studioNewPackageEntryPath(['studio.access', 'setup.access'])).toBe(LOOSE_FLOWS);
    expect(studioNewPackageEntryPath(undefined)).toBe(LOOSE_FLOWS);
  });

  it('the console doors outside Studio (Home, /ai, 「Add app」) make the same choice from the session\'s own answer', () => {
    expect(newPackageDoorPath(true)).toBe(`${SETUP_PACKAGES}&new=package`);
    expect(newPackageDoorPath(false)).toBe(LOOSE_FLOWS);
  });
});
