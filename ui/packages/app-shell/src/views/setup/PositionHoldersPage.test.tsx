// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41278 — the retired Position Members page lands on the position
 * page's Members tab: `?position=NAME` opens NAME's tab, no position opens the
 * positions list, and the redirect replaces the history entry.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { PositionHoldersPage } from './PositionHoldersPage';
import { positionMembersAddress } from './positions/members/membersAddress';

const OLD = '/apps/setup/component/security/position-holders';

function LocationProbe() {
  const location = useLocation();
  const navigation = useNavigationType();
  return (
    <output data-testid="location" data-navigation={navigation}>
      {location.pathname}
      {location.search}
    </output>
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={OLD} element={<PositionHoldersPage />} />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('the Position Members page redirects to the Members tab (objectstack#41278)', () => {
  it("opens the named position's Members tab, the name encoded once", async () => {
    renderAt(`${OLD}?position=sales%20rep`);
    const probe = await screen.findByTestId('location');
    expect(probe).toHaveTextContent('/apps/setup/component/security/access-directory/position/sales%20rep/members');
    expect(probe).toHaveAttribute('data-navigation', 'REPLACE');
  });

  it('opens the positions list when no position is named', async () => {
    renderAt(OLD);
    expect(await screen.findByTestId('location')).toHaveTextContent(
      /^\/apps\/setup\/component\/security\/access-directory\/position$/,
    );
  });

  it('builds the same addresses the redirect lands on', () => {
    expect(positionMembersAddress('auditor')).toBe('/apps/setup/component/security/access-directory/position/auditor/members');
    expect(positionMembersAddress('  ')).toBe('/apps/setup/component/security/access-directory/position');
    expect(positionMembersAddress(null)).toBe('/apps/setup/component/security/access-directory/position');
  });
});
