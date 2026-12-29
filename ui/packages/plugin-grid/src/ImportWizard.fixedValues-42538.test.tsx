/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * An import whose rows all belong to one parent record (objectstack#42538): a
 * related list opens the wizard with the relationship field fixed.
 *
 * Pinned, on the real wizard and the request it sends:
 *   - the file need not carry the parent's column, a required one included;
 *   - a cell naming the same parent, or left empty, imports, and every row is
 *     sent with the parent's id;
 *   - a row naming another parent is refused by a sentence naming the row, is
 *     not in the request, and is counted as failed; the other rows' results
 *     keep the file's own row numbers;
 *   - update and upsert match inside the parent only;
 *   - a saved mapping carries the parent under its own header, and one that
 *     cannot is listed disabled;
 *   - the template is asked for without the parent's column.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard } from './ImportWizard';
import type { SavedMapping } from './savedMapping';
import type { ImportRecordsResult, ImportRequestOptions } from '@object-ui/types';

beforeAll(() => {
  // Radix Select reads these on open; happy-dom lacks them.
  Element.prototype.hasPointerCapture ??= vi.fn(() => false);
  Element.prototype.scrollIntoView ??= vi.fn();
});

type WizardProps = React.ComponentProps<typeof ImportWizard>;

const FIELDS: WizardProps['fields'] = [
  { name: 'name', label: 'Name', type: 'text', required: true },
  { name: 'email', label: 'Email', type: 'text' },
  { name: 'account', label: 'Account', type: 'lookup', required: true },
  { name: 'owner_id', label: 'Owner', type: 'user', system: true },
  { name: 'number', label: 'Number', type: 'text', matchOnly: true },
];

const ACME: WizardProps['fixedValues'] = [{ field: 'account', value: 'acc_1', label: 'Acme', accepts: ['Acme', 'ACC-0001'] }];

/** Paste TSV into the upload step via the wizard's window-level handler. */
function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

/** An import door that creates every row it is sent, unless `failing` names it (its own 1-based number). */
function door(failing: Record<number, string> = {}) {
  const sent: ImportRequestOptions[] = [];
  const importRecords = vi.fn(async (_object: string, request: ImportRequestOptions): Promise<ImportRecordsResult> => {
    sent.push(request);
    const rows = request.rows ?? [];
    const results = rows.map((_, i) => (failing[i + 1]
      ? { row: i + 1, ok: false, action: 'failed' as const, field: 'email', error: failing[i + 1] }
      : { row: i + 1, ok: true, action: 'created' as const }));
    const errors = results.filter((r) => !r.ok).length;
    return {
      object: 'contact', dryRun: request.dryRun === true, writeMode: 'insert', total: rows.length,
      ok: rows.length - errors, errors, created: rows.length - errors, updated: 0, skipped: 0, results,
    };
  });
  return { sent, dataSource: { importRecords } as Record<string, unknown> };
}

function open(props: Partial<WizardProps>) {
  const onComplete = vi.fn();
  render(
    <ImportWizard
      objectName="contact" objectLabel="Contact" fields={FIELDS} dataSource={{}} open onOpenChange={() => {}}
      fixedValues={ACME} onComplete={onComplete} {...props}
    />,
  );
  return onComplete;
}

async function toPreview(tsv: string) {
  pasteRows(tsv);
  const next = await screen.findByTestId('import-next-btn');
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  return screen.findByTestId('import-run-btn');
}

const MIXED = 'Name\tAccount\nAda\tAcme\nBob\tGlobex\nCy\t\nDee\tACC-0001';

describe('ImportWizard with a fixed parent (objectstack#42538)', () => {
  it('says what every row carries, and imports a file without the parent column', async () => {
    const { sent, dataSource } = door();
    const onComplete = open({ dataSource });
    expect(screen.getByTestId('import-fixed-value-note')).toHaveTextContent(
      'Account is set to “Acme” on every row. Your file does not need this column.',
    );
    const run = await toPreview('Name\tEmail\nAda\tada@x.co\nBob\tbob@x.co');
    fireEvent.click(run);
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(sent[0].rows).toEqual([
      { name: 'Ada', email: 'ada@x.co', account: 'acc_1' },
      { name: 'Bob', email: 'bob@x.co', account: 'acc_1' },
    ]);
  });

  it('without a fixed parent the same file is held for the missing required column', async () => {
    open({ fixedValues: undefined });
    pasteRows('Name\tEmail\nAda\tada@x.co');
    expect(await screen.findByTestId('import-missing-required')).toHaveTextContent('Account');
    expect(screen.queryByTestId('import-fixed-value-note')).not.toBeInTheDocument();
  });

  it('refuses the row naming another parent, and never sends it', async () => {
    const { sent, dataSource } = door();
    const onComplete = open({ dataSource });
    const run = await toPreview(MIXED);
    expect(within(screen.getByTestId('import-findings')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Row 2: Account: “Globex” is not “Acme”, the record this import adds to, so this row is not imported.',
    ]);
    expect(run).toHaveTextContent('Import 3 Rows');
    fireEvent.click(run);
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(sent[0].rows).toEqual([
      { name: 'Ada', account: 'acc_1' }, { name: 'Cy', account: 'acc_1' }, { name: 'Dee', account: 'acc_1' },
    ]);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ totalRows: 4, importedRows: 3, skippedRows: 1 });
    expect(screen.getByText(/Row 2: Account: “Globex” is not “Acme”/)).toBeInTheDocument();
  });

  it('reports what the door refused under the row numbers of the file', async () => {
    // The door's second row is the file's third: row 2 was never sent.
    const { dataSource } = door({ 2: 'Email is taken' });
    const onComplete = open({ dataSource });
    fireEvent.click(await toPreview(MIXED));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    const { errors } = onComplete.mock.calls[0][0];
    expect(errors.map((e: { row: number }) => e.row)).toEqual([2, 3]);
    expect(errors[1].message).toBe('Email is taken');
  });

  it('counts the refused row in Validate data, over the rows it did send', async () => {
    const { sent, dataSource } = door();
    open({ dataSource });
    await toPreview(MIXED);
    fireEvent.click(screen.getByTestId('import-validate-btn'));
    expect(await screen.findByTestId('import-validate-result')).toHaveTextContent('3');
    expect(sent[0]).toMatchObject({ dryRun: true });
    expect(sent[0].rows).toHaveLength(3);
    // One finding, not the wizard's and the answer's copies of it.
    expect(within(screen.getByTestId('import-findings')).getAllByRole('listitem')).toHaveLength(1);
  });

  it('imports the row once its cell is cleared in the preview', async () => {
    const { sent, dataSource } = door();
    const onComplete = open({ dataSource });
    const run = await toPreview(MIXED);
    fireEvent.change(screen.getByTestId('import-preview-cell-1-1'), { target: { value: '' } });
    expect(run).toHaveTextContent('Import 4 Rows');
    fireEvent.click(run);
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(sent[0].rows).toHaveLength(4);
  });

  it('sends nothing when every row names another parent', async () => {
    const { sent, dataSource } = door();
    const onComplete = open({ dataSource });
    fireEvent.click(await toPreview('Name\tAccount\nBob\tGlobex'));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(sent).toEqual([]);
    expect(onComplete.mock.calls[0][0]).toMatchObject({ totalRows: 1, importedRows: 0, skippedRows: 1 });
    expect(screen.getByTestId('import-result-headline')).toHaveAttribute('data-outcome', 'failed');
  });

  it('keeps the file row numbers of a background job that ends after the wizard closed', async () => {
    const progress = { jobId: 'j1', object: 'contact', status: 'succeeded', total: 1, processed: 1, percentComplete: 100, created: 0, updated: 0, skipped: 0, errors: 1 };
    const dataSource = {
      importRecords: vi.fn(),
      createImportJob: vi.fn(async (_o: string, _r: ImportRequestOptions) => ({ jobId: 'j1', total: 1 })),
      getImportJobProgress: vi.fn(async () => progress),
      getImportJobResults: vi.fn(async () => ({
        ...progress, resultsTruncated: false, results: [{ row: 1, ok: false, action: 'failed', error: 'Email is taken' }],
      })),
    };
    const onComplete = open({ dataSource });
    const run = await toPreview('Name\tAccount\nBob\tGlobex\nAda\tAcme');
    fireEvent.click(within(screen.getByTestId('import-opt-background')).getByRole('checkbox'));
    fireEvent.click(run);
    await waitFor(() => expect(dataSource.createImportJob).toHaveBeenCalled());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(onComplete).toHaveBeenCalled(), { timeout: 10_000 });
    expect(dataSource.createImportJob.mock.calls[0][1].rows).toEqual([{ name: 'Ada', account: 'acc_1' }]);
    expect(onComplete.mock.calls[0][0].errors.map((e: { row: number }) => e.row)).toEqual([1, 2]);
  }, 15_000);

  it('writes the parent on the per-row fallback, and creates no row naming another', async () => {
    const create = vi.fn(async () => ({}));
    const onComplete = open({ dataSource: { create } });
    fireEvent.click(await toPreview(MIXED));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(create.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      { name: 'Ada', account: 'acc_1' }, { name: 'Cy', account: 'acc_1' }, { name: 'Dee', account: 'acc_1' },
    ]);
  });
});

describe('ImportWizard with a fixed parent: saved mappings', () => {
  const HUBSPOT: SavedMapping = {
    name: 'hubspot', label: 'HubSpot', targetObject: 'contact', mode: 'upsert', upsertKey: ['email'],
    fieldMapping: [
      { source: 'Mail', target: 'email' }, { source: 'Who', target: 'name' },
      { source: 'Company', target: 'account', transform: 'lookup' },
    ],
  };
  const NO_ACCOUNT: SavedMapping = {
    name: 'cards', label: 'Business cards', targetObject: 'contact', fieldMapping: [{ source: 'Who', target: 'name' }],
  };

  it('sends the parent under the mapping’s own header, and matches inside the parent', async () => {
    const { sent, dataSource } = door();
    // The only applicable mapping is preselected; the other cannot carry the parent.
    const onComplete = open({ dataSource, savedMappings: [NO_ACCOUNT, HUBSPOT] });
    fireEvent.click(await toPreview('Who\tMail\tCompany\nAda\ta@x.co\tAcme\nBob\tb@x.co\tGlobex\nCy\tc@x.co\t'));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(sent[0]).toMatchObject({ mappingName: 'hubspot', matchFields: ['email', 'account'] });
    expect(sent[0].rows).toEqual([
      { Who: 'Ada', Mail: 'a@x.co', Company: 'acc_1' }, { Who: 'Cy', Mail: 'c@x.co', Company: 'acc_1' },
    ]);
    expect(onComplete.mock.calls[0][0].errors).toEqual([expect.objectContaining({ row: 2, field: 'account' })]);
  });

  // The parent joins a key and never stands in for one: matched on the parent
  // alone, a one-row file updates whichever child the parent has.
  const COMPANY = { source: 'Company', target: 'account', transform: 'lookup' } as const;
  it.each<[string, Partial<SavedMapping>, string, string[] | undefined]>([
    ['joined from two columns', {
      mode: 'upsert', upsertKey: ['name'],
      fieldMapping: [{ source: ['First', 'Last'], target: 'name', transform: 'join' }, COMPANY],
    }, 'First\tLast\nAda\tLovelace', ['name', 'account']],
    ['not stated at all', {
      mode: 'update', fieldMapping: [{ source: 'Who', target: 'name' }, COMPANY],
    }, 'Who\nAda', undefined],
  ])('keeps the mapping’s own key when it is %s', async (_case, over, file, matchFields) => {
    const { sent, dataSource } = door();
    const mapping = { name: 'm', label: 'M', targetObject: 'contact', fieldMapping: [], ...over } as SavedMapping;
    const onComplete = open({ dataSource, savedMappings: [mapping] });
    fireEvent.click(await toPreview(file));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(sent[0].mappingName).toBe('m');
    expect(sent[0].matchFields).toEqual(matchFields);
  });

  // The parent is filled for every row, so it cannot hold Next; the key the file
  // lacks does (objectstack#43731).
  it('holds Next when the mapping’s own key is read from a column the file does not have', async () => {
    open({ savedMappings: [HUBSPOT] });
    pasteRows('Who\nAda');
    await userEvent.click(await screen.findByTestId('import-saved-mapping-select'));
    await userEvent.click(await screen.findByTestId('import-saved-mapping-option-hubspot'));
    expect(screen.getByTestId('import-next-btn')).toBeDisabled();
    expect(screen.getByTestId('import-missing-required')).toHaveTextContent('Email');
    expect(screen.queryAllByTestId(/^import-source-missing-/).map((el) => el.textContent?.trim())).toEqual(['no Mail column']);
  });

  it('adds the mapping’s header when the file has no such column', async () => {
    const { sent, dataSource } = door();
    const onComplete = open({ dataSource, savedMappings: [HUBSPOT] });
    fireEvent.click(await toPreview('Who\tMail\nAda\ta@x.co'));
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(sent[0].rows).toEqual([{ Who: 'Ada', Mail: 'a@x.co', Company: 'acc_1' }]);
  });

  it('lists a mapping that cannot carry the parent disabled, saying why', async () => {
    open({ savedMappings: [NO_ACCOUNT] });
    pasteRows('Who\nAda');
    await userEvent.click(await screen.findByTestId('import-saved-mapping-select'));
    const option = await screen.findByTestId('import-saved-mapping-option-cards');
    expect(option).toHaveTextContent('Business cards (no Account column)');
    expect(option).toHaveAttribute('data-disabled');
  });
});

describe('ImportWizard with a fixed parent: match key and template', () => {
  it('joins the parent to the match key of an upsert, and does not offer it as one', async () => {
    const { sent, dataSource } = door();
    const onComplete = open({ dataSource, writeModes: ['upsert'] });
    const run = await toPreview('Name\tEmail\tAccount\nAda\ta@x.co\tAcme');
    expect(screen.queryByTestId('import-matchfield-account')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('import-matchfield-email')).getByRole('checkbox'));
    fireEvent.click(run);
    await waitFor(() => expect(onComplete).toHaveBeenCalled());
    expect(sent[0]).toMatchObject({ writeMode: 'upsert', matchFields: ['email', 'account'] });
  });

  it('sends no key for Validate data while no match field is ticked', async () => {
    const { sent, dataSource } = door();
    open({ dataSource, writeModes: ['upsert'] });
    await toPreview('Name\tEmail\nAda\ta@x.co');
    fireEvent.click(screen.getByRole('button', { name: 'Validate data' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ dryRun: true, writeMode: 'upsert', matchFields: [] });
  });

  it('asks for the template by the columns the file can fill, the parent left out', async () => {
    const downloadImportTemplate = vi.fn(async () => new Blob(['x']));
    open({ dataSource: { downloadImportTemplate } });
    fireEvent.click(screen.getByTestId('import-download-template'));
    await waitFor(() => expect(downloadImportTemplate).toHaveBeenCalled());
    // `owner_id` is a platform column and `number` cannot be written: the server's own rule leaves both out.
    expect(downloadImportTemplate).toHaveBeenCalledWith('contact', { fields: ['name', 'email'] });
  });

  it('leaves the columns to the server when nothing is fixed', async () => {
    const downloadImportTemplate = vi.fn(async () => new Blob(['x']));
    open({ dataSource: { downloadImportTemplate }, fixedValues: undefined });
    fireEvent.click(screen.getByTestId('import-download-template'));
    await waitFor(() => expect(downloadImportTemplate).toHaveBeenCalledWith('contact'));
  });
});
