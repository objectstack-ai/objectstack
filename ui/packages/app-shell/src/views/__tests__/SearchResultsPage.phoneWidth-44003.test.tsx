/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * On a phone a result of the search page stays inside the screen, with its type
 * badge (objectstack#44003). Every group of results, records and menu entries
 * alike, stands in a grid whose one column is limited to the page. jsdom has no
 * layout engine, so this file pins the class on the real page;
 * `ui/e2e/search-results-phone-44003.spec.ts` measures it.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// The page loads this on demand: pay it at collection, never inside a case's
// clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';

const { LONG } = vi.hoisted(() => ({
  LONG: 'Supplier contracts and renewals for every region the company works in, reviewed each quarter',
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordSearch: () => ({
    results: [{ objectName: 'contract', objectLabel: 'Contracts', recordId: 'r1', display: `Record ${LONG}`, score: 1, raw: {} }],
    isSearching: false,
    error: undefined,
  }),
}));

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({
    apps: [
      {
        name: 'crm',
        label: 'CRM',
        navigation: [
          { id: 'n1', type: 'object', objectName: 'contract', label: LONG },
          { id: 'n2', type: 'dashboard', dashboardName: 'contracts', label: `Dashboard ${LONG}` },
        ],
      },
    ],
    objects: [{ name: 'contract', label: 'Contracts' }],
  }),
}));

vi.mock('../../providers/AdapterProvider', () => ({
  useAdapter: () => ({ find: vi.fn(), searchAll: vi.fn() }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

import { SearchResultsPage } from '../SearchResultsPage';

describe('SearchResultsPage at phone width (objectstack#44003)', () => {
  it.each([
    ['a record', `Record ${LONG}`],
    ['an object', LONG],
    ['a dashboard', `Dashboard ${LONG}`],
  ])('%s with a long name stands in a column limited to the page', (_kind, name) => {
    render(
      <MemoryRouter initialEntries={['/apps/crm/search?q=contracts']}>
        <Routes>
          <Route path="/apps/:appName/search" element={<SearchResultsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    const list = screen.getByText(name).closest('a')!.parentElement!;
    expect(list).toHaveClass('grid', 'grid-cols-1');
  });
});
