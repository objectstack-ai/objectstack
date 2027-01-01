/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The full-page search lists only the navigation entries the sidebar shows
 * the member: the page reads the app's navigation through the sidebar's own
 * gates (`useNavMemberGates` + `navEntriesShownToMember`), so an entry whose
 * `visible` is false is not listed, a group whose `visible` is false takes its
 * children with it, and neither is handed to the record search as an object
 * to search in.
 *
 * It flattened the raw navigation tree and read no `visible` at all, so the
 * page listed and linked entries every other surface hid.
 *
 * CONTROL: an entry with `visible: true`, one with no `visible`, and the child
 * of a group whose `visible` is true are listed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import React from 'react';
// The page reads the sidebar's gates, whose expression provider loads this
// module on demand: pay that load during collection, not inside a case.
import '@objectstack/formula/eval-permissions';

const recordSearch = vi.hoisted(() => ({ objectNames: [] as string[] }));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ appName: 'crm' }),
  useSearchParams: () => [new URLSearchParams(''), vi.fn()],
  Link: ({ to, children, ...rest }: { to: unknown; children?: React.ReactNode }) => (
    <a href={typeof to === 'string' ? to : ''} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordSearch: (options: { objectNames: string[] }) => {
    recordSearch.objectNames = options.objectNames;
    return { results: [], isSearching: false, error: undefined };
  },
}));

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({
    apps: [
      {
        name: 'crm',
        label: 'CRM',
        navigation: [
          { id: 'nav_shown', type: 'object', objectName: 'account', label: 'Accounts', visible: true },
          { id: 'nav_plain', type: 'page', pageName: 'home', label: 'Team Home' },
          { id: 'nav_today', type: 'object', objectName: 'account', label: 'Due today', filters: { due_date: '{today}' } },
          { id: 'nav_hidden_leaf', type: 'object', objectName: 'payroll', label: 'Payroll', visible: false },
          {
            id: 'grp_hidden',
            type: 'group',
            label: 'Admin',
            visible: false,
            children: [
              { id: 'nav_in_hidden_group', type: 'object', objectName: 'audit_entry', label: 'Audit entries' },
              { id: 'nav_in_hidden_group_dash', type: 'dashboard', dashboardName: 'ops', label: 'Ops board' },
            ],
          },
          {
            id: 'grp_shown',
            type: 'group',
            label: 'Sales',
            visible: true,
            children: [{ id: 'nav_in_shown_group', type: 'object', objectName: 'deal', label: 'Deals' }],
          },
        ],
      },
    ],
    objects: [],
    dashboards: [],
    reports: [],
    pages: [],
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

/** The title of every nav result card, in render order. */
const titles = () => Array.from(document.querySelectorAll('p.text-sm.font-medium')).map((p) => p.textContent);

describe('SearchResultsPage lists only the navigation entries the sidebar shows', () => {
  beforeEach(() => {
    cleanup();
    recordSearch.objectNames = [];
  });

  it('a leaf whose visible is false is not listed', () => {
    render(<SearchResultsPage />);
    expect(titles()).not.toContain('Payroll');
  });

  it('the children of a group whose visible is false are not listed', () => {
    render(<SearchResultsPage />);
    const listed = titles();
    expect(listed).not.toContain('Audit entries');
    expect(listed).not.toContain('Ops board');
  });

  it('control: a visible leaf, a leaf with no visible, and a visible group child are listed', () => {
    render(<SearchResultsPage />);
    expect(titles()).toEqual(expect.arrayContaining(['Accounts', 'Team Home', 'Deals']));
  });

  it('the record search is scoped to the object entries shown, not the hidden ones', () => {
    render(<SearchResultsPage />);
    expect([...recordSearch.objectNames].sort()).toEqual(['account', 'deal']);
  });
});

describe('SearchResultsPage leaves out an entry that names a value which does not exist (objectstack#47788)', () => {
  it('lists the entries around it and not the one that would open every record', () => {
    cleanup();
    render(<SearchResultsPage />);
    expect(titles()).toContain('Accounts');
    expect(titles()).not.toContain('Due today');
  });
});
