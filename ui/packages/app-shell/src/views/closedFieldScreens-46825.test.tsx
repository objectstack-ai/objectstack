// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46825 — a field the permission answer closes is drawn on none of
 * an app's three screens of a record: the form, the list and the record page.
 * The object's definition here is the whole one, `budget` and the
 * `budget_remaining` computed from it included, so what is drawn is the
 * answer's doing alone. The computed field goes because the answer closes it as
 * well.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { ActionProvider, RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '@object-ui/plugin-form';
import { ListView } from '@object-ui/plugin-list';
import { RecordDetailsRenderer } from '@object-ui/plugin-detail';

registerAllFields();
afterEach(cleanup);

const OBJECT = 'showcase_project';
const FIELDS = {
  name: { type: 'text', label: 'Project name' },
  budget: { type: 'number', label: 'Budget total' },
  budget_remaining: { type: 'formula', label: 'Budget left', returnType: 'number', expression: 'record.budget - 1' },
  site: { type: 'text', label: 'Site' },
};
const NAMES = Object.keys(FIELDS);
const DEFINITION = { name: OBJECT, label: 'Project', fields: FIELDS };
const RECORD = { id: 'p1', name: 'Harbour', budget: 40, budget_remaining: 39, site: 'North' };

const closing = (...fields: string[]): MePermissionsAuthenticatedResponse => ({
  authenticated: true,
  userId: 'u1',
  tenantId: null,
  hasAnyQueue: false,
  objectsUsingQueues: [],
  positions: [],
  permissionSets: ['member'],
  objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  fields: Object.fromEntries(fields.map((f) => [`${OBJECT}.${f}`, { readable: false, editable: false }])),
});

const makeDataSource = () => ({
  getObjectSchema: vi.fn(async () => DEFINITION),
  find: vi.fn(async () => ({ data: [RECORD], total: 1 })),
  findOne: vi.fn(async () => RECORD),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}) as never;

const SCREENS: Record<string, () => React.ReactElement> = {
  form: () => (
    <ObjectForm
      schema={{ type: 'object-form', objectName: OBJECT, mode: 'edit', recordId: 'p1', fields: NAMES } as never}
      dataSource={makeDataSource()}
    />
  ),
  list: () => (
    <ListView schema={{ type: 'list-view', objectName: OBJECT, viewType: 'grid', columns: NAMES } as never} dataSource={makeDataSource()} />
  ),
  'record page': () => (
    <RecordContextProvider objectName={OBJECT} recordId="p1" data={RECORD} objectSchema={DEFINITION as never} dataSource={makeDataSource()}>
      <RecordDetailsRenderer schema={{ type: 'record:details', sections: [{ label: 'Main', columns: 2, fields: NAMES }] } as never} />
    </RecordContextProvider>
  ),
};

/** Which of the object's fields a screen draws, by label. */
async function drawn(screenName: string, answer: MePermissionsAuthenticatedResponse): Promise<string[]> {
  const dataSource = makeDataSource();
  render(
    <MePermissionsProvider initialPermissions={answer}>
      <SchemaRendererProvider dataSource={dataSource}>
        <ActionProvider>{SCREENS[screenName]()}</ActionProvider>
      </SchemaRendererProvider>
    </MePermissionsProvider>,
  );
  await waitFor(() => expect(screen.queryAllByText('Site').length).toBeGreaterThan(0));
  return NAMES.filter((name) => screen.queryAllByText(FIELDS[name as keyof typeof FIELDS].label).length > 0);
}

describe.each(Object.keys(SCREENS))('objectstack#46825 — the %s follows the permission answer', (screenName) => {
  it('draws neither a closed field nor the closed field computed from it', async () => {
    const names = await drawn(screenName, closing('budget', 'budget_remaining'));
    expect(names).toContain('site');
    expect(names).not.toContain('budget');
    expect(names).not.toContain('budget_remaining');
  });

  it('control: draws both with an answer that closes neither', async () => {
    expect(await drawn(screenName, closing())).toEqual(expect.arrayContaining(['budget', 'budget_remaining', 'site']));
  });
});
