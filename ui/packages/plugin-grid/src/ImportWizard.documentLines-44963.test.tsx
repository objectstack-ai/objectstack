/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * A saved mapping whose file brings documents with their lines
 * (objectstack#44963), driven through the real wizard: it is offered and its
 * template asked for by name, the preview says that stored lines are replaced,
 * and the check and the result count documents and lines and name a refused
 * document with its rows.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard, __testables } from './ImportWizard';
import type { SavedMapping } from './savedMapping';
import type { ImportRecordsResult, ImportRequestOptions } from '@object-ui/types';

beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = vi.fn(() => false);
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn();
});

type WizardProps = React.ComponentProps<typeof ImportWizard>;

const FIELDS: WizardProps['fields'] = [
  { name: 'code', label: 'Order No.', type: 'text', required: true },
  { name: 'supplier', label: 'Supplier', type: 'text', required: true },
];

const ORDER_FILE: SavedMapping = {
  name: 'order_file', label: 'Orders with lines', targetObject: 'order', mode: 'upsert', upsertKey: ['code'],
  fieldMapping: [{ source: 'Order No.', target: 'code' }, { source: 'Supplier', target: 'supplier' }],
  children: [{
    targetObject: 'order_line', absentLines: 'delete',
    fieldMapping: [{ source: 'Product', target: 'product' }, { source: 'Qty', target: 'quantity' }],
  }],
};

const FILE = [
  'Order No.\tSupplier\tProduct\tQty',
  'SO-1\tAcme\tPaper\t20',
  '\t\tToner\t2',
  'SO-2\tBolt\tDesk\tten',
  '\t\tChair\t4',
].join('\n');

/** The door's answer to that file: SO-1 replaces three stored lines, SO-2 has a cell that is no number. */
const ANSWER: ImportRecordsResult = {
  object: 'order', dryRun: false, writeMode: 'upsert', total: 4, ok: 2, errors: 2, created: 0, updated: 2, skipped: 0,
  documents: { total: 2, created: 0, updated: 1, skipped: 0, failed: 1 },
  lines: { created: 2, deleted: 3 },
  results: [
    { row: 1, ok: true, action: 'updated', id: 'o1' },
    { row: 2, ok: true, action: 'updated', id: 'o1' },
    { row: 3, ok: false, action: 'failed', field: 'quantity', code: 'invalid_number', error: 'quantity: "ten" is not a number' },
    { row: 4, ok: false, action: 'failed', code: 'DOCUMENT_REFUSED', error: 'The Order this row belongs to was not written, because of row 3' },
  ],
};

function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: { getData: (type: string) => string } };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

function open(props: Partial<WizardProps> = {}, source: Record<string, unknown> = {}) {
  const sent: ImportRequestOptions[] = [];
  const dataSource = {
    importRecords: vi.fn(async (_object: string, request: ImportRequestOptions): Promise<ImportRecordsResult> => {
      sent.push(request);
      if (!request.dryRun) return ANSWER;
      const [first, ...rest] = ANSWER.results;
      const warnings = [{ field: 'order', code: 'judged_on_import', message: 'The lines of this Order were checked cell by cell only' }];
      return { ...ANSWER, dryRun: true, results: [{ ...first, warnings }, ...rest] };
    }),
    getObjectSchema: vi.fn(async (name: string) => (name === 'order_line'
      ? { name, label: 'Order line', fields: { product: { label: 'Product' }, quantity: { label: 'Quantity' } } }
      : { name, label: 'Order', fields: {} })),
    ...source,
  };
  render(
    <ImportWizard
      objectName="order" objectLabel="Order" fields={FIELDS} dataSource={dataSource as never}
      open onOpenChange={() => {}} savedMappings={[ORDER_FILE]} {...props}
    />,
  );
  return { sent };
}

async function toPreview(file = FILE) {
  pasteRows(file);
  const next = await screen.findByTestId('import-next-btn');
  await waitFor(() => expect(next).toBeEnabled());
  await waitFor(() => expect(screen.getByTestId('import-saved-mapping-summary')).toHaveTextContent('Order line · Quantity'));
  fireEvent.click(next);
  return screen.findByTestId('import-run-btn');
}

describe('a saved mapping that brings documents with their lines', () => {
  it('is applied to a file that has columns of both, and names the lines’ own fields', async () => {
    open();
    pasteRows(FILE);
    const summary = await screen.findByTestId('import-saved-mapping-summary');
    expect(screen.getByTestId('import-saved-mapping-select')).toHaveTextContent('Orders with lines');
    await waitFor(() => expect(summary).toHaveTextContent('Order line · Product'));
  });

  it('is not applied by itself to a file with no column of the lines', async () => {
    open();
    pasteRows('Order No.\tSupplier\nSO-1\tAcme');
    await screen.findByTestId('import-saved-mapping-bar');
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('import-saved-mapping-summary')).not.toBeInTheDocument();
  });

  it('says before the import that stored lines are replaced, shows the lines’ columns, and flags no blank of a row that goes on', async () => {
    open();
    const run = await toPreview();
    expect(screen.getByTestId('import-document-replace-note')).toHaveTextContent('replace all of its stored lines');
    expect(screen.getByRole('columnheader', { name: 'Order line · Quantity' })).toBeInTheDocument();
    expect(screen.getByTestId('import-preview-cell-2-3')).toHaveValue('ten');
    expect(screen.queryByTestId('import-findings')).not.toBeInTheDocument();
    expect(run).toHaveTextContent('Import 4 Rows');
  });

  it('tells a column of the lines from the document’s of the same label, in the preview and in the errors', async () => {
    const lines = ORDER_FILE.children![0];
    const mapping: SavedMapping = {
      ...ORDER_FILE,
      children: [{ ...lines, fieldMapping: [{ source: 'Product', target: 'supplier' }, { source: 'Qty', target: 'quantity' }] }],
    };
    const results = [
      { row: 1, ok: false, action: 'failed' as const, field: 'supplier', code: 'required', error: 'supplier is required' },
      { row: 3, ok: false, action: 'failed' as const, field: 'quantity', code: 'invalid_number', error: 'quantity: "ten" is not a number' },
    ];
    open({ savedMappings: [mapping] }, {
      getObjectSchema: vi.fn(async (name: string) => (name === 'order_line'
        ? { name, label: 'Order line', fields: { supplier: { label: 'Supplier' }, quantity: { label: 'Order No.' } } }
        : { name, label: 'Order', fields: {} })),
      importRecords: vi.fn(async () => ({ ...ANSWER, dryRun: true, results })),
    });
    pasteRows(FILE);
    const next = await screen.findByTestId('import-next-btn');
    await waitFor(() => expect(screen.getByTestId('import-saved-mapping-summary')).toHaveTextContent('Order line · Supplier'));
    fireEvent.click(next);
    await screen.findByTestId('import-run-btn');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent))
      .toEqual(['#', 'Order No.', 'Supplier', 'Order line · Supplier', 'Order line · Order No.']);
    expect(screen.getByTestId('import-preview-cell-0-1')).toHaveAccessibleName(expect.stringMatching(/^Supplier\b/));
    expect(screen.getByTestId('import-preview-cell-0-2')).toHaveAccessibleName(expect.stringMatching(/^Order line · Supplier\b/));
    fireEvent.click(screen.getByTestId('import-validate-btn'));
    // The server does not say which of the two a name both objects have is.
    await waitFor(() => expect(screen.getByTestId('import-refused-document-0')).toHaveTextContent('Row 2: Supplier / Order line · Supplier: '));
    expect(screen.getByTestId('import-refused-document-2')).toHaveTextContent('Row 4: Order line · Order No.: "ten"');
  });

  it('names the document’s own field alone where the wizard itself refuses its cell', async () => {
    const lines = ORDER_FILE.children![0];
    open({
      fields: [...FIELDS, { name: 'amount', label: 'Amount', type: 'number' }],
      savedMappings: [{
        ...ORDER_FILE,
        fieldMapping: [...ORDER_FILE.fieldMapping, { source: 'Amount', target: 'amount' }],
        children: [{ ...lines, fieldMapping: [{ source: 'Product', target: 'product' }, { source: 'Line amount', target: 'amount' }] }],
      }],
    }, {
      getObjectSchema: vi.fn(async (name: string) => (name === 'order_line'
        ? { name, label: 'Order line', fields: { product: { label: 'Product' }, amount: { label: 'Amount' } } }
        : { name, label: 'Order', fields: {} })),
    });
    pasteRows('Order No.\tSupplier\tAmount\tProduct\tLine amount\nSO-1\tAcme\tlots\tPaper\t20');
    const next = await screen.findByTestId('import-next-btn');
    await waitFor(() => expect(screen.getByTestId('import-saved-mapping-summary')).toHaveTextContent('Order line · Amount'));
    fireEvent.click(next);
    await waitFor(() => expect(screen.getByTestId('import-refused-document-0')).toHaveTextContent('Row 2: Amount: "lots"'));
  });

  it('says nothing of a replacement where the mapping only adds', async () => {
    const { children, upsertKey: _key, ...insert } = ORDER_FILE;
    open({ savedMappings: [{ ...insert, mode: 'insert', children: [{ ...children![0], absentLines: undefined }] }] });
    await toPreview();
    expect(screen.getByTestId('import-document-note')).toBeInTheDocument();
    expect(screen.queryByTestId('import-document-replace-note')).not.toBeInTheDocument();
  });

  it('counts documents and lines in the check, and names the refused document with its rows', async () => {
    open();
    const run = await toPreview();
    fireEvent.click(screen.getByTestId('import-validate-btn'));
    const counts = await screen.findByTestId('import-document-counts');
    expect(counts).toHaveTextContent('Order1 updated1 not imported');
    expect(counts).toHaveTextContent('Order line2 created3 deleted');
    expect(screen.getByTestId('import-validate-judged-on-import')).toHaveTextContent('checked cell by cell only');
    const refused = screen.getByTestId('import-refused-document-2');
    expect(refused).toHaveTextContent('Order SO-2 (rows 4–5)Row 4: Order line · Quantity: "ten" is not a valid number');
    expect(refused).not.toHaveTextContent('Row 5');
    // The rows of the refused document are none the import will write.
    expect(run).toHaveTextContent('Import 2 Rows');
  });

  it('sends the rows under the mapping’s own headers and none of the settings such a mapping decides', async () => {
    const { sent } = open();
    fireEvent.click(await toPreview(FILE.replace('Product\tQty', 'product\tQty *')));
    await screen.findByTestId('import-result-headline');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      format: 'json', mappingName: 'order_file',
      rows: [
        { 'Order No.': 'SO-1', Supplier: 'Acme', Product: 'Paper', Qty: '20' },
        { 'Order No.': '', Supplier: '', Product: 'Toner', Qty: '2' },
        { 'Order No.': 'SO-2', Supplier: 'Bolt', Product: 'Desk', Qty: 'ten' },
        { 'Order No.': '', Supplier: '', Product: 'Chair', Qty: '4' },
      ],
    });
  });

  it('counts documents and lines in the result, and the file of failed rows holds the refused document whole', async () => {
    const written: Blob[] = [];
    const original = URL.createObjectURL;
    URL.createObjectURL = ((blob: Blob) => { written.push(blob); return 'blob:x'; }) as typeof URL.createObjectURL;
    try {
      open();
      fireEvent.click(await toPreview());
      await waitFor(() => expect(screen.getByTestId('import-result-headline')).toHaveAttribute('data-outcome', 'partial'));
      expect(screen.getByTestId('import-document-count')).toHaveTextContent('1 updated1 not imported');
      expect(screen.getByTestId('import-line-count')).toHaveTextContent('2 created3 deleted');
      expect(screen.getByTestId('import-refused-document-2')).toHaveTextContent('Order SO-2 (rows 4–5)');
      fireEvent.click(screen.getByTestId('import-download-failed'));
      const csv = (await written[0].text()).split('\n');
      expect(csv[0]).toContain('Order No.,Supplier,Product,Qty,_error');
      expect(csv).toHaveLength(3);
      expect(csv[1]).toContain('SO-2,Bolt,Desk,ten,');
      expect(csv[2]).toContain(',,Chair,4,');
    } finally {
      URL.createObjectURL = original;
    }
  });

  it('keeps the counts of a background job, and has none where the job stored none', () => {
    const job = { ...ANSWER, jobId: 'j1', status: 'succeeded' as const, processed: 4, percentComplete: 100, resultsTruncated: false };
    expect(__testables.jobResultToImportResult(job)).toMatchObject({ documents: ANSWER.documents, lines: ANSWER.lines });
    expect(__testables.jobResultToImportResult({ ...job, documents: undefined, lines: undefined })).not.toHaveProperty('documents');
  });

  it('is not offered where the import fixes a field on every row', async () => {
    open({ fixedValues: [{ field: 'supplier', value: 's1' }] });
    pasteRows(FILE);
    await screen.findByTestId('import-next-btn');
    expect(screen.queryByTestId('import-saved-mapping-bar')).not.toBeInTheDocument();
  });

  it('writes nothing where the server import is not there: row by row there is no document', async () => {
    const create = vi.fn();
    const unsupported = Object.assign(new Error('no route'), { code: 'UNSUPPORTED_OPERATION' });
    open({}, { create, importRecords: vi.fn(async () => { throw unsupported; }) });
    fireEvent.click(await toPreview());
    await waitFor(() => expect(screen.getByTestId('import-result-headline')).toHaveAttribute('data-outcome', 'failed'));
    expect(create).not.toHaveBeenCalled();
  });
});

describe('the template of such a mapping', () => {
  const originalCreate = URL.createObjectURL;
  let files: string[];
  beforeEach(() => {
    files = [];
    URL.createObjectURL = (() => 'blob:template') as typeof URL.createObjectURL;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { files.push(this.download); });
  });
  afterEach(() => { URL.createObjectURL = originalCreate; vi.restoreAllMocks(); });

  it('is asked for by the mapping’s name and saved under its label', async () => {
    const downloadImportTemplate = vi.fn(async () => new Blob(['x']));
    open({ savedMappings: [ORDER_FILE, { ...ORDER_FILE, name: 'plain', children: undefined }] }, { downloadImportTemplate });
    expect(screen.queryByTestId('import-download-template-plain')).not.toBeInTheDocument();
    const button = screen.getByTestId('import-download-template-order_file');
    expect(button).toHaveTextContent('Download template: Orders with lines');
    fireEvent.click(button);
    await waitFor(() => expect(files).toEqual(['Orders with lines-import-template.xlsx']));
    expect(downloadImportTemplate).toHaveBeenCalledWith('order', { mappingName: 'order_file' });
  });
});
