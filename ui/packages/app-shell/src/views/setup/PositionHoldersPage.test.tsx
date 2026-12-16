// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41278, objectstack#41584 — the retired Position Members page
 * sends every caller to the position page's Members tab: `?position=NAME`
 * opens NAME's tab, no position opens the positions list, and the redirect
 * replaces the history entry, so Back does not bounce through it.
 *
 * Every caller, whatever they hold (ruled: the old page goes for everyone):
 * the page renders no picker and no holder list of its own, and reads nothing.
 * Whether the caller may open the tab is the access directory's question,
 * answered there.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom';

/** The caller's capability answer, as `usePermissions` serves it. */
const caps: { value: string[] | undefined } = { value: ['setup.access', 'studio.access'] };
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({ ...actual.usePermissions(), systemPermissions: caps.value }),
  };
});

const metadata = { objects: [], ensureType: vi.fn(async () => []), getTypeStatus: vi.fn(() => 'ready'), refresh: vi.fn() };
const adapter = { find: vi.fn(async () => ({ data: [] })) };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
  useMetadata: () => metadata,
}));

import { PositionHoldersPage } from './PositionHoldersPage';
import { positionMembersAddress } from './positions/members/membersAddress';

const OLD = '/apps/setup/component/security/position-holders';
const LIST = '/apps/setup/component/security/access-directory/position';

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

function renderPage(search = '') {
  return render(
    <MemoryRouter initialEntries={['/apps/setup', `${OLD}${search}`]} initialIndex={1}>
      <Routes>
        <Route
          path={OLD}
          element={
            <>
              <PositionHoldersPage />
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
  caps.value = ['setup.access', 'studio.access'];
  metadata.ensureType.mockClear();
  adapter.find.mockClear();
});

afterEach(cleanup);

describe('the retired Position Members page sends every caller to the Members tab', () => {
  it.each([
    ['studio.access', ['setup.access', 'studio.access']],
    ['setup.access only', ['setup.access']],
    ['no capability answer', undefined],
  ] as const)("%s: opens the named position's Members tab, replacing the entry", async (_who, held) => {
    caps.value = held as string[] | undefined;
    renderPage('?position=sales%20rep');
    const probe = await screen.findByTestId('location');
    expect(probe).toHaveTextContent(`${LIST}/sales%20rep/members`);
    expect(probe).toHaveAttribute('data-navigation', 'REPLACE');
    // No picker, no holder list, no read of its own.
    expect(screen.queryByTestId('setup-position-holders')).toBeNull();
    expect(metadata.ensureType).not.toHaveBeenCalled();
    expect(adapter.find).not.toHaveBeenCalled();
  });

  it('Back leaves for the page before the old address, never back onto it (no loop)', async () => {
    renderPage('?position=auditor');
    expect(await screen.findByTestId('location')).toHaveTextContent(`${LIST}/auditor/members`);
    fireEvent.click(screen.getByRole('button', { name: 'back' }));
    expect(await screen.findByTestId('location')).toHaveTextContent(/^\/apps\/setup$/);
  });

  it('opens the positions list when no position is named', async () => {
    renderPage();
    expect(await screen.findByTestId('location')).toHaveTextContent(new RegExp(`^${LIST}$`));
  });

  it('builds the same addresses the redirect lands on', () => {
    expect(positionMembersAddress('auditor')).toBe(`${LIST}/auditor/members`);
    expect(positionMembersAddress('  ')).toBe(LIST);
    expect(positionMembersAddress(null)).toBe(LIST);
  });
});
