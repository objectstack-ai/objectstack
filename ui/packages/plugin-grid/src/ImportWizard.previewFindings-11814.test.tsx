/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * The Import Wizard preview, end to end (objectui#11814): an unknown picklist
 * value is marked like a bad number, the preview's findings and the server's
 * dry-run findings read as one list with each row once, and the import button
 * counts only the rows nothing was found on.
 *
 * The reported case: Tasks, two rows, row 2 holding Priority `Bogus` and
 * Estimate `abc`. The preview marked `abc` but not `Bogus`, Validate data named
 * only `Bogus`, and the button read "Import 2 Rows".
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard } from './ImportWizard';

const PRIORITY_OPTIONS = [
  { label: 'Low', value: 'low' },
  { label: 'High', value: 'high' },
];

type WizardField = React.ComponentProps<typeof ImportWizard>['fields'][number];

const TASK_FIELDS: WizardField[] = [
  { name: 'title', label: 'Title', type: 'text' },
  { name: 'priority', label: 'Priority', type: 'select', options: PRIORITY_OPTIONS },
  { name: 'estimate', label: 'Estimate', type: 'number' },
];

/** Paste TSV into the upload step via the wizard's window-level handler. */
function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

/** Open the wizard, paste rows whose headers equal the field labels, go to the preview. */
async function openPreview(tsv: string, fields: WizardField[] = TASK_FIELDS, dataSource: unknown = {}) {
  render(
    <ImportWizard objectName="task" fields={fields} dataSource={dataSource} open onOpenChange={() => {}} />,
  );
  pasteRows(tsv);
  const next = await screen.findByTestId('import-next-btn');
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  return screen.findByTestId('import-run-btn');
}

const REPORTED = 'Title\tPriority\tEstimate\nAlpha\tHigh\t3\nBeta\tBogus\tabc';

const cell = (row: number, col: number) => screen.getByTestId(`import-preview-cell-${row}-${col}`);

describe('ImportWizard preview: picklist values, one findings list, the import count (objectui#11814)', () => {
  it('marks an unknown picklist value the way it marks a bad number', async () => {
    await openPreview(REPORTED);
    expect(cell(1, 1)).toHaveAttribute('aria-invalid', 'true');
    expect(cell(1, 2)).toHaveAttribute('aria-invalid', 'true');
    expect(cell(0, 1)).toHaveAttribute('aria-invalid', 'false');
    expect(cell(1, 1).closest('td')).toHaveAttribute('title', '"Bogus" is not one of the allowed options');
  });

  it('does not count a known-bad row on the import button', async () => {
    const button = await openPreview(REPORTED);
    expect(button).toHaveTextContent('Import 1 Row');
    expect(screen.getByTestId('import-preview-status')).toHaveTextContent('1 row with errors');
  });

  it('lists the row once, with every finding on it', async () => {
    await openPreview(REPORTED);
    const rows = within(screen.getByTestId('import-findings')).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent(
      'Row 3: Priority: "Bogus" is not one of the allowed options; Estimate: "abc" is not a valid number',
    );
  });

  it('counts the row again once the bad cells are corrected inline', async () => {
    const button = await openPreview(REPORTED);
    fireEvent.change(cell(1, 1), { target: { value: 'low' } });
    fireEvent.change(cell(1, 2), { target: { value: '1,500' } });
    expect(button).toHaveTextContent('Import 2 Rows');
    expect(screen.queryByTestId('import-findings')).not.toBeInTheDocument();
  });

  it('with Keep unknown option values on, leaves an unknown value on a writable field unmarked and counts its row (objectui#11970)', async () => {
    // Measured on the server: coercion keeps `Bogus`, and the engine's option
    // check admits exactly the values that import kept (objectstack#22183).
    const button = await openPreview('Title\tPriority\nAlpha\tHigh\nBeta\tBogus');
    expect(cell(1, 1)).toHaveAttribute('aria-invalid', 'true');
    expect(button).toHaveTextContent('Import 1 Row');
    fireEvent.click(within(screen.getByTestId('import-opt-create-options')).getByRole('checkbox'));
    await waitFor(() => expect(cell(1, 1)).toHaveAttribute('aria-invalid', 'false'));
    expect(button).toHaveTextContent('Import 2 Rows');
    expect(screen.queryByTestId('import-findings')).not.toBeInTheDocument();
  });

  it('with Keep unknown option values on, still marks a bad number on the same row', async () => {
    const button = await openPreview(REPORTED);
    fireEvent.click(within(screen.getByTestId('import-opt-create-options')).getByRole('checkbox'));
    await waitFor(() => expect(cell(1, 1)).toHaveAttribute('aria-invalid', 'false'));
    expect(cell(1, 2)).toHaveAttribute('aria-invalid', 'true');
    expect(button).toHaveTextContent('Import 1 Row');
  });

  it('with Keep unknown option values on, leaves an unknown value on a match-only field unmarked', async () => {
    const fields: WizardField[] = [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'code', label: 'Code', type: 'select', options: PRIORITY_OPTIONS, matchOnly: true },
    ];
    const button = await openPreview('Title\tCode\nAlpha\tZed', fields);
    expect(cell(0, 1)).toHaveAttribute('aria-invalid', 'true');
    expect(button).toHaveTextContent('Import 0 Rows');
    fireEvent.click(within(screen.getByTestId('import-opt-create-options')).getByRole('checkbox'));
    await waitFor(() => expect(cell(0, 1)).toHaveAttribute('aria-invalid', 'false'));
    expect(button).toHaveTextContent('Import 1 Row');
  });

  it('merges the dry run into the same rows and counts its failures', async () => {
    const importRecords = vi.fn().mockResolvedValue({
      object: 'task', dryRun: true, writeMode: 'insert', total: 2,
      ok: 0, errors: 2, created: 0, updated: 0, skipped: 0,
      results: [
        // A finding the preview cannot make: a field the file does not map.
        { row: 1, ok: false, action: 'failed', field: 'owner', code: 'required', error: 'Owner is required' },
        // The server's half of row 2, on a field the preview already flagged.
        { row: 2, ok: false, action: 'failed', field: 'priority', code: 'invalid_option', error: 'Priority: "Bogus" is not one of the allowed options' },
      ],
    });
    const fields: WizardField[] = [...TASK_FIELDS, { name: 'owner', label: 'Owner', type: 'text' }];
    const button = await openPreview(REPORTED, fields, { importRecords });
    expect(button).toHaveTextContent('Import 1 Row');

    fireEvent.click(screen.getByTestId('import-validate-btn'));
    await screen.findByTestId('import-validate-result');

    const rows = within(screen.getByTestId('import-findings')).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'Row 2: Owner: This field is required',
      'Row 3: Priority: "Bogus" is not one of the allowed options; Estimate: "abc" is not a valid number',
    ]);
    expect(button).toHaveTextContent('Import 0 Rows');
    expect(screen.getByTestId('import-preview-status')).toHaveTextContent('2 rows with errors');
  });

  it('names a row whose key is taken, and says once each what only the import checks (objectstack#47113)', async () => {
    const note = (field: string, message: string) => ({ field, code: 'judged_on_import', message });
    const importRecords = vi.fn().mockResolvedValue({
      object: 'task', dryRun: true, total: 3, ok: 2, errors: 1, created: 2, updated: 0, skipped: 0,
      results: [
        { row: 1, ok: true, action: 'created', warnings: [note('title', 'Title: looked for among your records')] },
        { row: 2, ok: false, action: 'failed', field: 'title', code: 'UNIQUE_VIOLATION', error: 'A record with this Title already exists' },
        { row: 3, ok: true, action: 'created', warnings: [note('title', 'Title: looked for among your records'), note('estimate', 'Estimate: not checked')] },
      ],
    });
    const button = await openPreview('Title\tEstimate\nAlpha\t1\nBeta\t2\nGamma\t3', TASK_FIELDS, { importRecords });
    expect(button).toHaveTextContent('Import 3 Rows');
    fireEvent.click(screen.getByTestId('import-validate-btn'));
    await screen.findByTestId('import-validate-result');
    expect(within(screen.getByTestId('import-findings')).getAllByRole('listitem').map((r) => r.textContent))
      .toEqual(['Row 3: Title: A record with this Title already exists']);
    expect(button).toHaveTextContent('Import 2 Rows');
    expect(screen.getAllByTestId('import-validate-judged-on-import').map((p) => p.textContent))
      .toEqual(['Title: looked for among your records', 'Estimate: not checked']);
  });

  it('does not mark a formatted number the server reads', async () => {
    const button = await openPreview('Title\tPriority\tEstimate\nAlpha\thigh\t1,234\nBeta\tLOW\t$12');
    expect(cell(0, 2)).toHaveAttribute('aria-invalid', 'false');
    expect(cell(1, 2)).toHaveAttribute('aria-invalid', 'false');
    expect(button).toHaveTextContent('Import 2 Rows');
  });
});

describe('ImportWizard names a row by its number in the file (objectstack#47114)', () => {
  // The header is row 1 and row 3 is blank, so the data rows are 2, 4 and 5.
  const FILE = 'Title\tPriority\tEstimate\nAlpha\tHigh\t3\n\t\t\nBeta\tHigh\t4\nBeta\tHigh\tabc';
  const shared = 'Rows 1, 2 of this import have the same match key (Title), so none of them was written: keep one row per key and import again';
  const sharedInFile = shared.replace('Rows 1, 2', 'Rows 2, 4');
  const answer = (dryRun: boolean) => ({
    object: 'task', dryRun, writeMode: 'insert', total: 3, ok: 0, errors: 3, created: 0, updated: 0, skipped: 0,
    results: [
      { row: 1, ok: false, action: 'failed', code: 'DUPLICATE_MATCH_KEY', error: shared },
      { row: 2, ok: false, action: 'failed', code: 'DUPLICATE_MATCH_KEY', error: shared },
      { row: 3, ok: false, action: 'failed', field: 'estimate', code: 'invalid_number', error: 'estimate: "abc" is not a number' },
    ],
  });
  const importRecords = () => vi.fn(async (_object: string, request: { dryRun?: boolean }) => answer(request.dryRun === true));

  it('in the preview, its findings and the validation', async () => {
    await openPreview(FILE, TASK_FIELDS, { importRecords: importRecords() });
    const numbers = [0, 1, 2].map((i) => within(screen.getByTestId(`import-preview-row-${i}`)).getAllByRole('cell')[0].textContent);
    expect(numbers).toEqual(['2', '4', '5']);
    expect(cell(1, 0)).toHaveAccessibleName(/\b4\b/);
    expect(screen.getByTestId('import-findings')).toHaveTextContent('Row 5: Estimate: "abc" is not a valid number');

    fireEvent.click(screen.getByTestId('import-validate-btn'));
    await waitFor(() => expect(within(screen.getByTestId('import-findings')).getAllByRole('listitem')).toHaveLength(3));
    expect(within(screen.getByTestId('import-findings')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      `Row 2: ${sharedInFile}`, `Row 4: ${sharedInFile}`, 'Row 5: Estimate: "abc" is not a valid number',
    ]);
  });

  it('in the result, while the host is still handed the position among the data rows', async () => {
    const onComplete = vi.fn();
    render(
      <ImportWizard
        objectName="task" fields={TASK_FIELDS} dataSource={{ importRecords: importRecords() }}
        open onOpenChange={() => {}} onComplete={onComplete}
      />,
    );
    pasteRows(FILE);
    const next = await screen.findByTestId('import-next-btn');
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    fireEvent.click(await screen.findByTestId('import-run-btn'));
    expect(await screen.findByText(`Row 2: ${sharedInFile}`)).toBeInTheDocument();
    expect(screen.getByText(`Row 4: ${sharedInFile}`)).toBeInTheDocument();
    expect(screen.getByText('Row 5: Estimate: "abc" is not a valid number')).toBeInTheDocument();
    expect(onComplete.mock.calls[0][0].errors.map((e: { row: number }) => e.row)).toEqual([1, 2, 3]);
  });
});

describe('ImportWizard brings the validation answer into view (objectstack#47411)', () => {
  const scrolled: Array<[string | undefined, unknown]> = [];
  const original = Element.prototype.scrollIntoView;
  afterEach(() => {
    Element.prototype.scrollIntoView = original;
    scrolled.length = 0;
  });

  it('on each validation, and not when a correction withdraws the answer', async () => {
    Element.prototype.scrollIntoView = function (this: HTMLElement, options) {
      scrolled.push([this.dataset.testid, options]);
    };
    const importRecords = vi.fn().mockImplementation(async () => ({
      object: 'task', dryRun: true, writeMode: 'insert', total: 2, ok: 2, errors: 0, created: 2, updated: 0, skipped: 0, results: [],
    }));
    await openPreview('Title\tEstimate\nAlpha\t1\nBeta\t2', TASK_FIELDS, { importRecords });
    expect(scrolled).toEqual([]);

    const answer = ['import-validate-result', { block: 'nearest' }];
    fireEvent.click(screen.getByTestId('import-validate-btn'));
    await screen.findByTestId('import-validate-result');
    // The scroll comes from an effect, which can run after the answer is drawn.
    await waitFor(() => expect(scrolled).toEqual([answer]));

    fireEvent.change(cell(0, 1), { target: { value: '3' } });
    expect(screen.queryByTestId('import-validate-result')).not.toBeInTheDocument();
    expect(scrolled).toEqual([answer]);

    fireEvent.click(screen.getByTestId('import-validate-btn'));
    await screen.findByTestId('import-validate-result');
    await waitFor(() => expect(scrolled).toEqual([answer, answer]));
  });
});

describe('ImportWizard keeps the keyboard on Validate data (objectstack#47411)', () => {
  it('while the check runs and after it, and a second press asks nothing more', async () => {
    let answer: (value: unknown) => void = () => {};
    const importRecords = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    await openPreview('Title\tEstimate\nAlpha\t1', TASK_FIELDS, { importRecords });
    const button = screen.getByTestId('import-validate-btn');
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'));
    // jsdom keeps the focus on a disabled button and a browser does not, so the
    // attribute is what is held here.
    expect(button).toBeEnabled();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(importRecords).toHaveBeenCalledTimes(1);

    await act(async () => answer({
      object: 'task', dryRun: true, writeMode: 'insert', total: 1, ok: 1, errors: 0, created: 1, updated: 0, skipped: 0, results: [],
    }));
    await screen.findByTestId('import-validate-result');
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(importRecords).toHaveBeenCalledTimes(2);
  });
});
