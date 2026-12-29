/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — the words the list draws itself read the bundle: the
 * tab bar of the user filters, the refusal of a `list-view` node and the
 * gallery's loading line.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { MePermissionsProvider } from '@object-ui/permissions';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import '../index';
import { ObjectGallery } from '../ObjectGallery';
import { UserFilters } from '../UserFilters';

afterEach(cleanup);

const providerFor = (language: string) =>
  function Provider({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

const EN = {
  none: 'No filter fields', addTitle: 'Add filter tab', name: 'Tab name', add: 'Add tab',
  hint: 'Name this tab. It keeps the filters applied right now, and lives in this session only.',
  remove: 'Remove tab', removeNamed: 'Remove tab Mine',
  refused: 'Insufficient permissions to view list.', loading: 'Loading records…',
};
const DE: typeof EN = {
  none: 'Keine Filterfelder', addTitle: 'Filter-Tab hinzufügen', name: 'Name des Tabs', add: 'Tab hinzufügen',
  hint: 'Benennen Sie diesen Tab. Er behält die gerade angewendeten Filter und gilt nur für diese Sitzung.',
  remove: 'Tab entfernen', removeNamed: 'Tab Mine entfernen',
  refused: 'Keine ausreichenden Berechtigungen zum Anzeigen der Liste.', loading: 'Datensätze werden geladen…',
};

const dataSource = () => ({
  find: vi.fn(() => new Promise(() => {})),
  findOne: vi.fn(async () => null),
  getObjectSchema: vi.fn(async () => ({ name: 'task', fields: { name: { name: 'name', type: 'text' } } })),
  onMutation: () => () => {},
});

const NOBODY = {
  authenticated: true, userId: 'u', tenantId: 't', positions: [], hasAnyQueue: false, objectsUsingQueues: [],
  permissionSets: [], systemPermissions: [], fields: {},
  objects: { task: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false } },
};

describe.each([
  ['German', providerFor('de'), DE],
  ['English', providerFor('en'), EN],
  ['no provider', undefined, EN],
] as const)('the list in %s', (_name, wrapper, w) => {
  it('user filters with no field', () => {
    render(<UserFilters config={{ element: 'dropdown', fields: [] } as never} data={[]} onFilterChange={vi.fn()} />, { wrapper });
    expect(screen.getByTestId('user-filters-empty')).toHaveTextContent(w.none);
  });

  it('naming, adding and removing a filter tab', () => {
    render(
      <UserFilters
        config={{ element: 'tabs', allowAddTab: true, tabs: [{ name: 'open', label: 'Open', filter: [] }] } as never}
        data={[]}
        onFilterChange={vi.fn()}
      />,
      { wrapper },
    );
    expect(screen.getByTestId('filter-tab-add')).toHaveAttribute('title', w.addTitle);
    fireEvent.click(screen.getByTestId('filter-tab-add'));
    expect(screen.getByText(w.hint)).toBeInTheDocument();
    expect(screen.getByTestId('filter-tab-add-confirm')).toHaveTextContent(w.add);
    fireEvent.change(screen.getByPlaceholderText(w.name), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByTestId('filter-tab-add-confirm'));
    expect(screen.getByRole('button', { name: w.removeNamed })).toHaveAttribute('title', w.remove);
  });

  it('a `list-view` node the reader may not see', async () => {
    render(
      <MePermissionsProvider initialPermissions={NOBODY as never}>
        <SchemaRendererProvider dataSource={dataSource() as never}>
          <SchemaRenderer
            schema={{
              type: 'list-view',
              properties: { data: { provider: 'object', object: 'task' }, columns: ['name'], requiredPermissions: ['crm.manage'] },
            } as never}
          />
        </SchemaRendererProvider>
      </MePermissionsProvider>,
      { wrapper },
    );
    await waitFor(() => expect(screen.getByTestId('list-view-insufficient-permissions')).toHaveTextContent(w.refused));
  });

  it('a gallery still loading', async () => {
    render(<ObjectGallery schema={{ type: 'object-gallery', objectName: 'task' } as never} dataSource={dataSource() as never} />, { wrapper });
    expect(await screen.findByText(w.loading)).toBeInTheDocument();
  });
});
