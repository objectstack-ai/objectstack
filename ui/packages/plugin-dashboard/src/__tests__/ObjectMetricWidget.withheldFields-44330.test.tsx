/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44330 — an `object-metric` block over a field a DISABLED package
 * withholds. The served object read names the field under `_withheldFields`,
 * and the data door refuses any read naming it (`400 INVALID_FIELD`). The
 * metric's single value IS the aggregated field, so a withheld aggregate field
 * has nothing to draw: the block shows the shared withheld-fields notice
 * sentence in place of the tile, never a raw read error. A withheld field named
 * only in the filter is left out of the read and the notice says so.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
// Registers `object-metric`.
import '../index';

const OBJECT = 'crm_expense';
const WITHHELD = 'crm_project';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'number', label: 'Project' };
  const def: Record<string, unknown> = { name: OBJECT, label: 'Expense', fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  return {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(),
    aggregate: vi.fn(async (_object: string, query: unknown) => {
      if (packageOff && JSON.stringify(query ?? {}).includes(WITHHELD)) {
        throw Object.assign(new Error(`Unknown field '${WITHHELD}' on object '${OBJECT}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
      }
      return [{ amount_sum: 42 }];
    }),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
  } as any;
}

const renderBlock = (schema: Record<string, unknown>, ds: any) =>
  render(
    <SchemaRendererProvider dataSource={ds}>
      <SchemaRenderer schema={schema as any} />
    </SchemaRendererProvider>,
  );

const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

describe('object-metric whose aggregate field a disabled package withholds (objectstack#44330)', () => {
  it('shows the notice sentence in place of the tile and never reads the withheld field', async () => {
    const ds = makeDataSource(true);
    renderBlock({ type: 'object-metric', objectName: OBJECT, aggregate: { field: WITHHELD, function: 'sum' }, label: 'Projects' }, ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
    // The notice renders only once the schema has settled and the fetch was
    // declined, so no raw read was ever issued over the withheld field.
    expect(ds.aggregate).not.toHaveBeenCalled();
  });

  it('control: with the package on, the tile reads the field and draws no notice', async () => {
    const ds = makeDataSource(false);
    renderBlock({ type: 'object-metric', objectName: OBJECT, aggregate: { field: WITHHELD, function: 'sum' }, label: 'Projects' }, ds);
    await waitFor(() => expect(ds.aggregate).toHaveBeenCalled());
    expect(JSON.stringify(ds.aggregate.mock.calls)).toContain(WITHHELD);
    expect(notice()).toBeNull();
  });
});

describe('object-metric whose filter names a withheld field (objectstack#44330)', () => {
  it('leaves the withheld clause out of the read, keeps the rest, and names it in the notice', async () => {
    const ds = makeDataSource(true);
    renderBlock(
      {
        type: 'object-metric',
        objectName: OBJECT,
        aggregate: { field: 'amount', function: 'sum' },
        filter: [[WITHHELD, '=', 'p1'], ['amount', '>', 1]],
        label: 'Pipeline',
      },
      ds,
    );
    await waitFor(() => expect(ds.aggregate).toHaveBeenCalled());
    const reads = JSON.stringify(ds.aggregate.mock.calls);
    expect(reads).toContain('amount');
    expect(reads).not.toContain(WITHHELD);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });
});
