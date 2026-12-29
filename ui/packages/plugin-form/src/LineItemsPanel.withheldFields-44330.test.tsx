/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44330 — a `record:line_items` panel over a child object a
 * DISABLED package contributes a field to. The served object read names the
 * field under `_withheldFields`, and the data door refuses any read naming it.
 * The master-detail relationship this panel is BUILT AROUND
 * (`relationshipField`, the parent-scope filter) is a field of that object; a
 * withheld relationship field has no list to draw, so the panel shows the
 * shared withheld-fields notice sentence in place of the grid and never issues
 * the read that would 400. A withheld column is left out of the grid, and a
 * withheld field named only in the filter is left out of the read.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';

// Capture the grid's resolved columns without mounting the real editor.
const h = vi.hoisted(() => ({ gridProps: null as any }));
vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...((await importOriginal<any>()) as Record<string, unknown>),
  LineItemsField: (props: any) => {
    h.gridProps = props;
    return <div data-testid="line-items-grid" />;
  },
}));

const CHILD = 'invoice_line';
const WITHHELD = 'crm_project';

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    id: { name: 'id', type: 'text' },
    qty: { name: 'qty', type: 'number' },
    invoice: { name: 'invoice', type: 'lookup', reference: 'invoice' },
  };
  if (!packageOff) fields[WITHHELD] = { name: WITHHELD, type: 'lookup', reference: 'project' };
  const def: Record<string, unknown> = { name: CHILD, fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  return {
    find: vi.fn(async (_object: string, params: unknown) => {
      if (packageOff && JSON.stringify(params ?? {}).includes(WITHHELD)) {
        throw Object.assign(new Error(`Unknown field '${WITHHELD}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
      }
      return { data: [] };
    }),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
    batchTransaction: vi.fn(async () => ({ data: [] })),
  } as any;
}

function panelSchema(extra: Record<string, unknown>) {
  return {
    type: 'record:line_items',
    childObject: CHILD,
    relationshipField: 'invoice',
    parentId: 'inv-1',
    columns: [{ name: 'qty', label: 'Qty', type: 'number' as const }],
    ...extra,
  } as any;
}

function renderPanel(schema: any, ds: any) {
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <LineItemsPanel schema={schema} />
    </SchemaRendererProvider>,
  );
}

const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

afterEach(() => {
  h.gridProps = null;
  cleanup();
});

describe('record:line_items whose relationship field a disabled package withholds (objectstack#44330)', () => {
  it('shows the notice sentence in place of the grid and never issues the read', async () => {
    const ds = makeDataSource(true);
    renderPanel(panelSchema({ relationshipField: WITHHELD }), ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
    expect(document.querySelector('[data-testid="line-items-grid"]')).toBeNull();
    // No raw read error: the parent-scope read was never issued over the field.
    expect(ds.find).not.toHaveBeenCalled();
    expect(document.querySelector('.text-destructive')).toBeNull();
  });
});

describe('record:line_items whose column a disabled package withholds (objectstack#44330)', () => {
  it('leaves the withheld column out of the grid and names it in the notice', async () => {
    const ds = makeDataSource(true);
    renderPanel(panelSchema({ columns: [{ name: 'qty', type: 'number' }, { name: WITHHELD, type: 'lookup' }] }), ds);
    await waitFor(() => expect(h.gridProps).toBeTruthy());
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
    const columnNames = (h.gridProps.field?.columns ?? []).map((c: any) => c.name);
    expect(columnNames).not.toContain(WITHHELD);
    expect(columnNames).toContain('qty');
  });
});

describe('record:line_items whose filter names a withheld field (objectstack#44330)', () => {
  it('leaves the withheld clause out of the read, keeps the rest, and names it in the notice', async () => {
    const ds = makeDataSource(true);
    renderPanel(panelSchema({ filter: [[WITHHELD, '=', 'p1'], ['qty', '>', 0]] }), ds);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    const reads = JSON.stringify(ds.find.mock.calls);
    expect(reads).toContain('qty');
    expect(reads).not.toContain(WITHHELD);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });
});
