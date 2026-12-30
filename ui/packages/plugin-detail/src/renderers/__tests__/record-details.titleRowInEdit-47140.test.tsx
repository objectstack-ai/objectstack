/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47140 — the field the page heading shows is left out of the body
 * while the record is read, and is an input in its authored place while the
 * record is edited in place, for a reader who may edit it.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { HighlightFieldsProvider, InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { RecordDetailsRenderer } from '../record-details';
import { RecordHighlightsRenderer } from '../record-highlights';
import { InlineEditSaveBar } from '../../InlineEditSaveBar';

const OBJECT = 'tri_account';
const OBJECT_SCHEMA = {
  name: OBJECT,
  label: 'Account',
  nameField: 'name',
  fields: {
    industry: { type: 'text', label: 'Industry' },
    name: { type: 'text', label: 'Account Name' },
    revenue: { type: 'number', label: 'Revenue' },
    phone: { type: 'text', label: 'Phone' },
    website: { type: 'text', label: 'Website' },
  },
} as Record<string, any>;
const withName = (name: Record<string, unknown>) => ({
  ...OBJECT_SCHEMA,
  fields: { ...OBJECT_SCHEMA.fields, name: { ...OBJECT_SCHEMA.fields.name, ...name } },
});
const RECORD = { id: 'a1', name: 'Wayne Enterprises', industry: 'Defense', revenue: 42, phone: '555-0100', website: 'wayne.example' };
const LAYOUT = { sections: [{ name: 'profile', label: 'Profile', fields: ['industry', 'name', 'revenue', 'phone'] }] };

const principal = (fields: Record<string, { readable: boolean; editable: boolean }> = {}) => ({
  authenticated: true,
  userId: 'u-1',
  tenantId: null,
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: ['tri_member'],
  objects: { [OBJECT]: { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: false } },
  fields: Object.fromEntries(Object.entries(fields).map(([name, grant]) => [`${OBJECT}.${name}`, grant])),
}) as MePermissionsAuthenticatedResponse;

const makeDS = (extra: Record<string, unknown> = {}) => ({
  getObjectSchema: vi.fn(async () => OBJECT_SCHEMA),
  findOne: vi.fn(async () => ({ ...RECORD })),
  find: vi.fn(async () => ({ data: [] })),
  update: vi.fn(async (_object: string, _id: string, values: any) => ({ ...RECORD, ...values })),
  ...extra,
});

function EditControls() {
  const inline = useInlineEdit();
  return (
    <>
      <button type="button" onClick={() => inline?.enter()}>enter-edit</button>
      <button type="button" onClick={() => inline?.setField('industry', 'Sealed')}>seal</button>
    </>
  );
}

interface PageProps {
  schema?: Record<string, unknown>;
  objectSchema?: Record<string, any>;
  record?: Record<string, unknown>;
  me?: MePermissionsAuthenticatedResponse;
  ds?: ReturnType<typeof makeDS>;
  highlights?: string[];
}
function renderPage({ schema = LAYOUT, objectSchema = OBJECT_SCHEMA, record = RECORD, me = principal(), ds = makeDS(), highlights }: PageProps = {}) {
  ds.getObjectSchema.mockImplementation(async () => objectSchema as never);
  render(
    <MePermissionsProvider initialPermissions={me}>
      <RecordContextProvider objectName={OBJECT} recordId="a1" data={record} objectSchema={objectSchema} dataSource={ds as never}>
        <HighlightFieldsProvider>
          <InlineEditProvider canEdit>
            <EditControls />
            {highlights && <RecordHighlightsRenderer schema={{ fields: highlights } as never} />}
            <RecordDetailsRenderer schema={schema as never} />
            <InlineEditSaveBar objectName={OBJECT} recordId="a1" data={record as never} dataSource={ds as never} />
          </InlineEditProvider>
        </HighlightFieldsProvider>
      </RecordContextProvider>
    </MePermissionsProvider>,
  );
  return ds;
}

const rows = () =>
  Array.from(document.querySelectorAll('[data-detail-field]')).map((row) => row.getAttribute('data-detail-field'));
const row = (name: string) => document.querySelector(`[data-detail-field="${name}"]`) as HTMLElement;
const columns = () => (row('industry').parentElement as HTMLElement).className.split(/\s+/).filter((c) => c.includes('grid-cols-'));
const edit = async () => {
  fireEvent.click(screen.getByText('enter-edit'));
  await waitFor(() => expect(row('industry').querySelector('input')).not.toBeNull());
};

beforeAll(() => Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 }));
beforeEach(() => {
  // `useRecordEditable` probes `POST /api/v1/security/explain`: no real socket.
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ allowed: true }), text: async () => '{"allowed":true}',
  })) as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('record:details — the title field while the record is edited in place (objectstack#47140)', () => {
  it('is out of the body when read, an input in its authored place when edited, and Save stores it', async () => {
    const ds = renderPage();
    expect(rows()).toEqual(['industry', 'revenue', 'phone']);
    const readColumns = columns();
    const body = row('industry').parentElement;

    await edit();
    expect(rows()).toEqual(['industry', 'name', 'revenue', 'phone']);
    // The row joins the layout that is there: same grid, same columns.
    expect(row('industry').parentElement).toBe(body);
    expect(columns()).toEqual(readColumns);

    const input = row('name').querySelector('input') as HTMLInputElement;
    expect(input.value).toBe(RECORD.name);
    fireEvent.change(input, { target: { value: 'Wayne Ltd' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /save/i })); });
    await waitFor(() => expect(ds.update).toHaveBeenCalled());
    expect(ds.update.mock.calls[0].slice(0, 3)).toEqual([OBJECT, 'a1', { name: 'Wayne Ltd' }]);
    await waitFor(() => expect(rows()).toEqual(['industry', 'revenue', 'phone']));
  });

  it('keeps its place, and its row, while its text is cleared', async () => {
    renderPage();
    await edit();
    fireEvent.change(row('name').querySelector('input') as HTMLInputElement, { target: { value: '' } });
    expect(rows()).toEqual(['industry', 'name', 'revenue', 'phone']);
  });

  it('stands before the empty fields the read state did not draw', async () => {
    renderPage({
      schema: { sections: [{ name: 'p', label: 'P', fields: ['phone', 'website', 'industry', 'revenue', 'name'] }] },
      record: { ...RECORD, phone: null },
    });
    expect(rows()).toEqual(['website', 'industry', 'revenue']);
    await edit();
    expect(rows()).toEqual(['website', 'industry', 'revenue', 'name', 'phone']);
  });

  it.each([
    ['the literal candidates', { ...OBJECT_SCHEMA, nameField: undefined }],
    ['a titleFormat of one field', { ...OBJECT_SCHEMA, nameField: undefined, titleFormat: '{name}' }],
  ])('is offered whichever rung named it: %s', async (_rung, objectSchema) => {
    renderPage({ objectSchema });
    expect(rows()).toEqual(['industry', 'revenue', 'phone']);
    await edit();
    expect(row('name').querySelector('input')).not.toBeNull();
  });

  it.each([
    ['the caller may not write it', { me: principal({ name: { readable: true, editable: false } }) }],
    ['it is read-only', { objectSchema: withName({ readonly: true }) }],
    ['it is an auto-number', { objectSchema: withName({ type: 'auto_number' }) }],
    ['it is a formula', { objectSchema: withName({ type: 'formula' }) }],
    ['it is computed from an expression', { objectSchema: withName({ expression: 'record.industry' }) }],
    ['the author hides it', { schema: { ...LAYOUT, hideFields: ['name'] } }],
  ] as Array<[string, PageProps]>)('does not come back, as an input or as text, when %s', async (_why, page) => {
    renderPage(page);
    await edit();
    expect(rows()).toEqual(['industry', 'revenue', 'phone']);
    expect(screen.queryByText(RECORD.name)).toBeNull();
  });

  it('stays absent when it is not served to the caller', async () => {
    // The served definition lacks a field the reader may not read; the layout still names it.
    const { name: _unserved, ...served } = OBJECT_SCHEMA.fields;
    renderPage({
      objectSchema: { ...OBJECT_SCHEMA, fields: served },
      me: { ...principal(), systemPermissions: [] } as MePermissionsAuthenticatedResponse,
    });
    await edit();
    expect(row('name')).toBeNull();
    expect(screen.queryByDisplayValue(RECORD.name)).toBeNull();
  });

  it('is offered on a record whose own field access opens it, though the grant is locked on others', async () => {
    const access = { object: OBJECT, recordId: 'a1', readable: ['id', ...Object.keys(OBJECT_SCHEMA.fields)], editable: ['industry', 'name'] };
    renderPage({
      me: principal({ name: { readable: true, editable: false } }),
      ds: makeDS({ getRecordFieldAccess: vi.fn(async () => access) }),
    });
    await edit();
    await waitFor(() => expect(row('name')?.querySelector('input')).not.toBeNull());
    expect(rows()).toEqual(['industry', 'name', 'revenue', 'phone']);
  });

  it('keeps a typed name on the page when another value of the edit locks the field', async () => {
    renderPage({ objectSchema: withName({ readonlyWhen: "record.industry == 'Sealed'" }) });
    await edit();
    fireEvent.change(row('name').querySelector('input') as HTMLInputElement, { target: { value: 'Wayne Ltd' } });
    fireEvent.click(screen.getByText('seal'));
    await waitFor(() => expect(row('name').querySelector('input')).toBeNull());
    expect(row('name')).toHaveTextContent('Wayne Ltd');
  });

  it('is edited in the highlight strip, once, when the strip holds it', async () => {
    renderPage({ highlights: ['name'] });
    await edit();
    expect(row('name')).toBeNull();
    expect(screen.getAllByDisplayValue(RECORD.name)).toHaveLength(1);
  });
});
