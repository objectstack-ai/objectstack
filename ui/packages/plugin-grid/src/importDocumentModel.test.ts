/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/** Rows put back together as documents, for what the wizard shows (objectstack#44963). */
import { describe, it, expect } from 'vitest';
import { DOCUMENT_REFUSED, documentFieldLabel, documentsOfRows, reasonsByDocument } from './importDocumentModel';

describe('documentsOfRows', () => {
  it('reads a repeated document and one written once above its lines as the same documents', () => {
    const expected = [{ first: 0, last: 1, key: 'SO-1' }, { first: 2, last: 2, key: 'SO-2' }];
    expect(documentsOfRows([['SO-1', 'Acme', 'a'], ['SO-1', 'Acme', 'b'], ['SO-2', 'Bolt', 'c']], [0], [0, 1])).toEqual(expected);
    expect(documentsOfRows([['SO-1', 'Acme', 'a'], ['', '', 'b'], ['SO-2', 'Bolt', 'c']], [0], [0, 1])).toEqual(expected);
  });

  it('starts a document on a row that fills a cell of it and leaves the key blank', () => {
    expect(documentsOfRows([['SO-1', 'Acme', 'a'], ['', 'Bolt', 'b']], [0], [0, 1]))
      .toEqual([{ first: 0, last: 0, key: 'SO-1' }, { first: 1, last: 1, key: '' }]);
  });

  it('compares each cell a row fills when there is no key', () => {
    expect(documentsOfRows([['Acme', '1 May', 'a'], ['Acme', '', 'b'], ['Acme', '2 May', 'c']], [], [0, 1]))
      .toEqual([{ first: 0, last: 1, key: '' }, { first: 2, last: 2, key: '' }]);
  });
});

describe('reasonsByDocument', () => {
  const documents = [{ first: 0, last: 2, key: 'SO-1' }, { first: 3, last: 4, key: 'SO-2' }];

  it('lists the rows at fault under their document, in the order of the file', () => {
    const reasons = [
      { row: 4, code: 'invalid_number' }, { row: 3, code: DOCUMENT_REFUSED },
      { row: 0, code: DOCUMENT_REFUSED }, { row: 1, code: 'required' }, { row: 2, code: DOCUMENT_REFUSED },
    ];
    expect(reasonsByDocument(documents, reasons)).toEqual([
      { document: documents[0], reasons: [{ row: 1, code: 'required' }] },
      { document: documents[1], reasons: [{ row: 4, code: 'invalid_number' }] },
    ]);
  });

  it('keeps one row that names the row at fault when a capped report lost that row', () => {
    expect(reasonsByDocument(documents, [{ row: 0, code: DOCUMENT_REFUSED }, { row: 2, code: DOCUMENT_REFUSED }]))
      .toEqual([{ document: documents[0], reasons: [{ row: 0, code: DOCUMENT_REFUSED }] }]);
  });
});

describe('documentFieldLabel', () => {
  const side = (labels: Record<string, string>, targets: string[]) => ({ labels: new Map(Object.entries(labels)), targets: new Set(targets) });

  it('takes the label of the object the mapping writes the field on, and names both when it writes both', () => {
    const document = side({ code: 'Order No.', amount: 'Total' }, ['code']);
    expect(documentFieldLabel('code', document, side({ qty: 'Quantity' }, ['qty']))).toBe('Order No.');
    expect(documentFieldLabel('qty', document, side({ qty: 'Quantity' }, ['qty']))).toBe('Quantity');
    expect(documentFieldLabel('amount', document, side({ amount: 'Amount' }, ['amount']))).toBe('Amount');
    expect(documentFieldLabel('code', document, side({ code: 'Item code' }, ['code']))).toBe('Order No. / Item code');
    expect(documentFieldLabel('unknown', document, side({}, []))).toBeUndefined();
  });
});
