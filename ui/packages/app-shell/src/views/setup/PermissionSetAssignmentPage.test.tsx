// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41584 — the retired Permission Set Grants page sends every
 * caller to the permission set's Usage tab, where a personal grant asks for an
 * expiry and a reason: `?set=NAME` opens NAME's tab with `?package=PKG`
 * carried, no set opens the permission-set list, and the redirect replaces the
 * history entry, so Back does not bounce through it.
 *
 * The page renders no grant control for anyone and reads nothing: a Setup
 * screen that granted a set without an expiry and a reason is gone.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom';

const metadata = { objects: [], ensureType: vi.fn(async () => []), getTypeStatus: vi.fn(() => 'ready'), refresh: vi.fn() };
const adapter = { find: vi.fn(async () => ({ data: [] })), create: vi.fn() };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
  useMetadata: () => metadata,
}));

import { PermissionSetAssignmentPage } from './PermissionSetAssignmentPage';
import { permissionSetAssignmentPagePath, permissionSetUsageAddress } from './peopleAssignments';

const OLD = '/apps/setup/component/security/permission-set-assignment';
const LIST = '/apps/setup/component/security/access-directory/permission';

function LocationProbe() {
  const location = useLocation();
  const navigation = useNavigationType();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="location" data-navigation={navigation}>
        {location.pathname}
        {location.search}
      </output>
      <button type="button" onClick={() => navigate(-1)}>
        back
      </button>
    </>
  );
}

function renderPage(address: string) {
  return render(
    <MemoryRouter initialEntries={['/apps/setup', address]} initialIndex={1}>
      <Routes>
        <Route
          path={OLD}
          element={
            <>
              <PermissionSetAssignmentPage />
              <LocationProbe />
            </>
          }
        />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  metadata.ensureType.mockClear();
  adapter.find.mockClear();
  adapter.create.mockClear();
});

afterEach(cleanup);

describe('the retired Permission Set Grants page sends every caller to the Usage tab', () => {
  it("opens the named set's Usage tab, replacing the entry, and grants nothing on the way", async () => {
    renderPage(`${OLD}?set=sales%20user`);
    const probe = await screen.findByTestId('location');
    expect(probe).toHaveTextContent(new RegExp(`^${LIST}/sales%20user/usage$`));
    expect(probe).toHaveAttribute('data-navigation', 'REPLACE');
    expect(screen.queryByTestId('setup-permission-set-assignment')).toBeNull();
    expect(metadata.ensureType).not.toHaveBeenCalled();
    expect(adapter.find).not.toHaveBeenCalled();
    expect(adapter.create).not.toHaveBeenCalled();
  });

  it('Back leaves for the page before the old address, never back onto it (no loop)', async () => {
    renderPage(`${OLD}?set=sales_user`);
    expect(await screen.findByTestId('location')).toHaveTextContent(`${LIST}/sales_user/usage`);
    fireEvent.click(screen.getByRole('button', { name: 'back' }));
    expect(await screen.findByTestId('location')).toHaveTextContent(/^\/apps\/setup$/);
  });

  it('carries the holder package of a name more than one package holds (objectstack#32537)', async () => {
    // The very address the old helper wrote for such a holder.
    renderPage(permissionSetAssignmentPagePath('sales_user', 'com.acme.crm'));
    expect(await screen.findByTestId('location')).toHaveTextContent(`${LIST}/sales_user/usage?package=com.acme.crm`);
  });

  it('opens the permission-set list, in the environment scope, when no set is named', async () => {
    renderPage(OLD);
    expect(await screen.findByTestId('location')).toHaveTextContent(new RegExp(`^${LIST}\\?scope=environment$`));
  });

  it('builds the same addresses the redirect lands on', () => {
    expect(permissionSetUsageAddress('auditor_read')).toBe(`${LIST}/auditor_read/usage`);
    expect(permissionSetUsageAddress('a/b', ' ')).toBe(`${LIST}/a%2Fb/usage`);
    expect(permissionSetUsageAddress(' ', 'com.acme.crm')).toBe(`${LIST}?scope=environment`);
    expect(permissionSetUsageAddress(null, null)).toBe(`${LIST}?scope=environment`);
  });
});
