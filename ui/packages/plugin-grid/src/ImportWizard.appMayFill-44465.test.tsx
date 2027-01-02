/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * "Validate data" where a hook of the app may fill a blank field
 * (objectstack#44465). The server's dry run runs no hook, so it accepts such a
 * row and names the blank in the row's `warnings`. The wizard then offers the
 * row, its own "This field is required" on that cell gives way, and one line
 * says which fields the app may fill.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard } from './ImportWizard';

type WizardField = React.ComponentProps<typeof ImportWizard>['fields'][number];

const FIELDS: WizardField[] = [
  { name: 'item', label: 'Item', type: 'text' },
  { name: 'location', label: 'Location', type: 'text', required: true },
  { name: 'quantity', label: 'Quantity', type: 'number' },
  { name: 'unit', label: 'Unit', type: 'text' },
];
// Row 2 leaves the required location blank, row 3 the unit its quantity needs.
const ROWS = 'Item\tLocation\tQuantity\tUnit\nA\tL1\t1\tKGM\nB\t\t2\tKGM\nC\tL1\t3\t';

/** Paste TSV into the upload step via the wizard's window-level handler. */
function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

/** Opens the preview of ROWS over a server whose dry run answers `results`, and runs "Validate data". */
async function validate(results: Array<Record<string, unknown>>) {
  const errors = results.filter((r) => !r.ok).length;
  const importRecords = vi.fn().mockResolvedValue({
    object: 'stock_line', dryRun: true, writeMode: 'insert', total: results.length,
    ok: results.length - errors, errors, created: results.length - errors, updated: 0, skipped: 0, results,
  });
  render(
    <ImportWizard objectName="stock_line" fields={FIELDS} dataSource={{ importRecords } as never} open onOpenChange={() => {}} />,
  );
  pasteRows(ROWS);
  const next = await screen.findByTestId('import-next-btn');
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  const button = await screen.findByTestId('import-run-btn');
  // Before the server has answered, the wizard's own check is all there is.
  expect(button).toHaveTextContent('Import 2 Rows');
  fireEvent.click(screen.getByTestId('import-validate-btn'));
  await screen.findByTestId('import-validate-result');
  return button;
}

const blank = (field: string, code: string) => ({ field, code, message: `'${field}' is blank.` });
const ACCEPTED = { row: 1, ok: true, action: 'created' };

describe('ImportWizard: a blank the app may fill (objectstack#44465)', () => {
  it('offers every row, unmarks the blank cell and names the fields once', async () => {
    const button = await validate([
      ACCEPTED,
      { row: 2, ok: true, action: 'created', warnings: [blank('location', 'required')] },
      { row: 3, ok: true, action: 'created', warnings: [blank('unit', 'ERR_UNIT_CODE_REQUIRED')] },
    ]);
    expect(button).toHaveTextContent('Import 3 Rows');
    expect(screen.getByTestId('import-validate-result')).toHaveTextContent('All 3 rows passed this check.');
    expect(screen.getByTestId('import-validate-app-may-fill')).toHaveTextContent(
      'Your app may fill these blank fields when the rows are saved: Location, Unit. A row where one stays blank is not imported.',
    );
    expect(screen.queryByTestId('import-findings')).not.toBeInTheDocument();
    expect(screen.getByTestId('import-preview-cell-1-1')).toHaveAttribute('aria-invalid', 'false');
  });

  it('without such a warning, the blank is refused as before and nothing is said about the app', async () => {
    const button = await validate([
      ACCEPTED,
      { row: 2, ok: false, action: 'failed', field: 'location', code: 'required', error: 'Location is required' },
      { row: 3, ok: false, action: 'failed', field: 'unit', code: 'ERR_UNIT_CODE_REQUIRED', error: 'the unit is blank' },
    ]);
    expect(button).toHaveTextContent('Import 1 Row');
    expect(screen.queryByTestId('import-validate-app-may-fill')).not.toBeInTheDocument();
    expect(screen.getByTestId('import-findings-row-1')).toHaveTextContent('This field is required');
  });

  it('a warning of another kind says nothing about the app, and leaves the wizard\'s own finding', async () => {
    const button = await validate([
      { ...ACCEPTED, warnings: [{ field: 'item', code: 'rule_violation', message: 'check it', rule: 'r', severity: 'warning' }] },
      { row: 2, ok: true, action: 'created' },
      { row: 3, ok: true, action: 'created' },
    ]);
    expect(button).toHaveTextContent('Import 2 Rows');
    expect(screen.queryByTestId('import-validate-app-may-fill')).not.toBeInTheDocument();
  });
});
