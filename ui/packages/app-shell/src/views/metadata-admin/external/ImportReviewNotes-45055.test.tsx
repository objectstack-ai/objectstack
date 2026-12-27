// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an import says is read where it was started (objectstack#45055). A table
 * imported again answers a review note for each field that takes fewer digits
 * than before, and no draft carries that note: the dialog shows it once the
 * import is done, and "Import selected" lists it under the table.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ImportObjectDialog } from './ImportObjectDialog.js';
import { SchemaBrowser } from './SchemaBrowser.js';

const LOSSY = { column: 'area', remoteType: 'polygon', note: 'unrecognised remote type' };
const LIMIT = { column: 'amount', remoteType: 'numeric', note: 'at most 2 decimal places' };
const TABLE = { name: 'orders', columnCount: 2 };

function serve(answered: ReadonlyArray<typeof LIMIT>) {
  const ok = (data: unknown, status = 200) =>
    ({ ok: true, status, headers: new Headers(), json: async () => ({ success: true, data }) }) as unknown as Response;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/draft')) {
      return ok({ draft: { name: 'orders', datasource: 'erp', definition: { fields: {} }, source: '', review: [LOSSY] } });
    }
    if (url.endsWith('/import')) return ok({ object: { name: 'erp_orders', definition: {}, review: answered } }, 201);
    return ok({ tables: [TABLE] });
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the import dialog, once the import is done', () => {
  const importOrders = async () => {
    render(<ImportObjectDialog datasource="erp" table={TABLE} open onOpenChange={() => {}} />);
    await waitFor(() => expect(screen.getByTestId('import-review-notes')).toHaveTextContent(LOSSY.note));
    fireEvent.click(screen.getByRole('button', { name: /import as object/i }));
    await screen.findByText('erp_orders');
  };

  it('shows a note the draft did not carry, and not the one already read there', async () => {
    serve([LOSSY, LIMIT]);
    await importOrders();
    const notes = screen.getByTestId('import-review-notes');
    expect(within(notes).getAllByRole('listitem')).toHaveLength(1);
    expect(notes).toHaveTextContent(`amount(numeric)— ${LIMIT.note}`);
  });

  it('shows none where the import says nothing new', async () => {
    serve([LOSSY]);
    await importOrders();
    expect(screen.queryByTestId('import-review-notes')).not.toBeInTheDocument();
  });
});

it('"Import selected" lists each note under its table', async () => {
  serve([LIMIT]);
  render(<SchemaBrowser datasource="erp" />);
  await screen.findByText('orders');
  fireEvent.click(screen.getAllByRole('checkbox').at(-1)!);
  fireEvent.click(screen.getByRole('button', { name: /import selected/i }));
  await waitFor(() => expect(screen.getByTestId('schema-browser-batch-results')).toHaveTextContent('erp_orders'));
  expect(screen.getByTestId('schema-browser-batch-results')).toHaveTextContent(`amount(numeric)— ${LIMIT.note}`);
});
