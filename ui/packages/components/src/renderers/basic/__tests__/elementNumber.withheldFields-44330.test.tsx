/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44330 — an `element:number` aggregate over a field a DISABLED
 * package withholds. The served object read names the field under
 * `_withheldFields`, and the data door refuses any read naming it. The number's
 * single value IS the measure field, so a withheld measure field has nothing to
 * draw: the block shows the shared withheld-fields notice sentence in place of
 * the number, never a raw read error. A withheld field named only in the filter
 * is left out of the read and the notice says so.
 *
 * Driven through the real `SchemaRenderer` and this package's own
 * registrations, under the `AdapterCtx` provider the renderer reads its adapter
 * from, with `aggregate` / `getObjectSchema` spies.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { AdapterCtx, SchemaRenderer } from '@object-ui/react';
// Registers every `element:*` renderer at module scope (objectui#3010).
import '../../../renderers';
// [#44330] The source under test (`layout/react-page.tsx`) loads
// `@object-ui/react-runtime` through a dynamic `import()` inside a handler, so
// the first case to reach it would pay that transform inside a clocked
// `testTimeout` window (check:test-source-alias). Pay it at module top during
// COLLECTION instead — this only moves WHERE the load happens, not whether.
import '@object-ui/react-runtime';

afterEach(cleanup);

const OBJECT = 'crm_expense';
const WITHHELD = 'crm_project';

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    name: { type: 'text' },
    amount: { type: 'number' },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'number' };
  const def: Record<string, unknown> = { name: OBJECT, fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeAdapter(packageOff: boolean) {
  return {
    aggregate: vi.fn(async (_object: string, query: unknown) => {
      if (packageOff && JSON.stringify(query ?? {}).includes(WITHHELD)) {
        throw Object.assign(new Error(`Unknown field '${WITHHELD}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
      }
      return [{ [`${WITHHELD}_sum`]: 5, amount_sum: 42, count: 3 }];
    }),
    find: vi.fn(async () => ({ data: [], total: 0 })),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
  };
}

const mount = (schema: Record<string, unknown>, adapter: object) =>
  render(
    <AdapterCtx.Provider value={adapter as never}>
      <SchemaRenderer schema={schema as never} />
    </AdapterCtx.Provider>,
  );

const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

describe('element:number whose measure field a disabled package withholds (objectstack#44330)', () => {
  it('shows the notice sentence in place of the number and never reads the withheld field', async () => {
    const adapter = makeAdapter(true);
    mount({ type: 'element:number', dataSource: { object: OBJECT }, properties: { field: WITHHELD, aggregate: 'sum' } }, adapter);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
    // The notice renders only once the schema has settled and the fetch was
    // declined, so the read decision is final here.
    expect(adapter.aggregate).not.toHaveBeenCalled();
  });

  it('control: with the package on, the number reads the field and draws no notice', async () => {
    const adapter = makeAdapter(false);
    mount({ type: 'element:number', dataSource: { object: OBJECT }, properties: { field: WITHHELD, aggregate: 'sum' } }, adapter);
    await waitFor(() => expect(adapter.aggregate).toHaveBeenCalled());
    expect(JSON.stringify(adapter.aggregate.mock.calls)).toContain(WITHHELD);
    expect(notice()).toBeNull();
  });
});

describe('element:number whose filter names a withheld field (objectstack#44330)', () => {
  it('leaves the withheld clause out of the read, keeps the rest, and names it in the notice', async () => {
    const adapter = makeAdapter(true);
    mount(
      {
        type: 'element:number',
        dataSource: {
          object: OBJECT,
          filter: [
            { field: WITHHELD, operator: 'equals', value: 'p1' },
            { field: 'amount', operator: 'greater_than', value: 1 },
          ],
        },
        properties: { field: 'amount', aggregate: 'sum' },
      },
      adapter,
    );
    await waitFor(() => expect(adapter.aggregate).toHaveBeenCalled());
    const reads = JSON.stringify(adapter.aggregate.mock.calls);
    expect(reads).toContain('amount');
    expect(reads).not.toContain(WITHHELD);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });
});
