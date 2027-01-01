// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Company field of Setup's webhook form lists the companies a webhook can be
 * saved with: the top unit of a group is left out, because the save refuses it.
 * Which unit that is, the server says; each case changes its answer. The stand-in
 * for the data source applies the filter it is handed, as the server does.
 */

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '@object-ui/plugin-form';
import { MePermissionsProvider } from '@object-ui/permissions';
import { AdapterCtx, SchemaRendererProvider } from '@object-ui/react';
import './register';
// What the registration loads lazily, paid at collection.
import './RecordCompanyChoiceField';

registerAllFields();

const COMPANY = {
  name: 'record_company_id', type: 'lookup', reference: 'sys_business_unit', label: 'Company', widget: 'record-company-choice',
  lookupFilters: [{ field: 'kind', operator: 'eq', value: 'company' }],
};
const WEBHOOK = { name: 'sys_webhook', label: 'Webhook', fields: { label: { type: 'text', label: 'Display Label' }, record_company_id: COMPANY } };

const UNITS = [
  { id: 'group', name: 'Acme Group', kind: 'company', parent_business_unit_id: null },
  { id: 'east', name: 'East Trading', kind: 'company', parent_business_unit_id: 'group' },
  { id: 'south', name: 'South Trading', kind: 'company', parent_business_unit_id: 'group' },
  { id: 'alone', name: 'Standalone Ltd', kind: 'company', parent_business_unit_id: null },
  { id: 'sales', name: 'Sales', kind: 'department', parent_business_unit_id: 'east' },
];
/** The door's answer: the top unit of a group covers the companies below and not itself. */
const COVERS: Record<string, string[]> = { group: ['east', 'south'], east: ['east'], south: ['south'], alone: ['alone'] };

function matches(row: Record<string, unknown>, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, want]: [string, any]) => {
    if (key === '$and') return want.every((part: unknown) => matches(row, part));
    // The adapter drops a bare `null` from a filter, so it would read every unit.
    if (want === null) throw new Error(`a filter with a bare null for ${key}`);
    if (typeof want !== 'object') return row[key] === want;
    return Object.entries(want).every(([op, value]: [string, any]) => {
      if (op === '$eq') return row[key] === value;
      if (op === '$ne') return row[key] !== value;
      if (op === '$null') return (row[key] === null) === value;
      if (op === '$in') return value.includes(row[key]);
      throw new Error(`the stand-in knows no ${op}`);
    });
  });
}

const error = (httpStatus: number) => Object.assign(new Error('refused'), { httpStatus });

function world(describeCompanyCoverage: (ask: { unitIds: string[] }) => Promise<unknown>) {
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => (name === WEBHOOK.name ? WEBHOOK : { name, fields: { name: { type: 'text', label: 'Name' } } })),
    find: vi.fn(async (_object: string, query: any) => {
      const data = UNITS.filter((row) => matches(row, query?.$filter));
      return { data, total: data.length };
    }),
    findOne: vi.fn(async (object: string, id: string) => (object === WEBHOOK.name ? { id, label: 'ERP', record_company_id: 'east' } : UNITS.find((u) => u.id === id) ?? null)),
    getClient: () => ({ security: { describeCompanyCoverage } }),
  };
  const shell = (children: React.ReactNode) => render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <MePermissionsProvider initialPermissions={{
          authenticated: true, userId: 'u1', tenantId: null, positions: [], permissionSets: ['admin'], fields: {}, systemPermissions: [],
          hasSeveralCompanies: true, objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
        } as never}>
          <AdapterCtx.Provider value={dataSource as never}>
            <SchemaRendererProvider dataSource={dataSource as never}>{children}</SchemaRendererProvider>
          </AdapterCtx.Provider>
        </MePermissionsProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { dataSource, shell };
}

const answered = async ({ unitIds }: { unitIds: string[] }) => ({
  organizationId: 'org', users: [], companies: [], units: unitIds.map((unitId) => ({ unitId, coverage: { companyIds: COVERS[unitId] ?? [] } })),
});

const control = () => screen.getByTestId('lookup-trigger-record_company_id');

/** The names the open list offers. */
async function offered(): Promise<string[]> {
  // Found again each time: the closed list shown while the field loads is another element.
  await waitFor(() => expect(control()).toBeEnabled());
  fireEvent.click(control());
  await screen.findByText('East Trading', { selector: '[role="option"] *' });
  return UNITS.map((u) => u.name).filter((name) => screen.queryAllByRole('option').some((o) => o.textContent?.includes(name)));
}

const SAVABLE = ['East Trading', 'South Trading', 'Standalone Ltd'];
const EVERY_COMPANY = ['Acme Group', ...SAVABLE];

const form = (dataSource: unknown, record?: string) => (
  <ObjectForm
    schema={{ type: 'object-form', objectName: 'sys_webhook', mode: record ? 'edit' : 'create', ...(record ? { recordId: record } : {}) } as never}
    dataSource={dataSource as never}
  />
);
afterEach(cleanup);

describe('the Company field of a webhook', () => {
  it('lists every company but the top unit of a group', async () => {
    const { dataSource, shell } = world(answered);
    shell(form(dataSource));
    expect(await offered()).toEqual(SAVABLE);
  });

  it('names the company a stored webhook has', async () => {
    const { dataSource, shell } = world(answered);
    shell(form(dataSource, 'wh_1'));
    await waitFor(() => expect(control()).toHaveTextContent('East Trading'));
  });

  it.each([['a server without the answer', 404], ['an answer that failed', 500]])('with %s, lists the units of kind company, as before', async (_name, status) => {
    const { dataSource, shell } = world(() => Promise.reject(error(status)));
    shell(form(dataSource));
    expect(await offered()).toEqual(EVERY_COMPANY);
  });

  it('leaves nothing out that the server did not tell about', async () => {
    const { dataSource, shell } = world(async ({ unitIds }) => ({
      organizationId: 'org', users: [], companies: [], units: unitIds.map((unitId) => ({ unitId, coverage: null })),
    }));
    shell(form(dataSource));
    expect(await offered()).toEqual(EVERY_COMPANY);
  });
});
