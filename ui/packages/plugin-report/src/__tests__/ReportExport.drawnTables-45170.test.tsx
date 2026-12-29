/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `downloadDrawnTables` (objectstack#45170): the report page's writer, handed
 * several tables another page has drawn. The files are read back.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ExcelJS from 'exceljs';
import { downloadDrawnTables, type DrawnTable } from '../index';

const text = (value: string) => ({ text: value, fromData: true });
const TABLES: DrawnTable[] = [
  { label: 'Went in', header: ['Lot', 'Quantity'], rows: [[text('IN-1'), { text: '-3.5', value: -3.5 }], [text('=1+2'), { text: '7', value: 7 }]] },
  { label: 'Came out', header: ['Lot'], rows: Array.from({ length: 1000 }, (_, i) => [text(`OUT-${i + 1}`)]) },
];

let blobs: Blob[];
let names: string[];

beforeEach(() => {
  blobs = [];
  names = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    blobs.push(blob as Blob);
    return 'blob:test';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function readBook(tables: DrawnTable[]): Promise<ExcelJS.Workbook> {
  await downloadDrawnTables('xlsx', tables, 'Batch trail');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await blobs[0]!.arrayBuffer());
  return book;
}

describe('downloadDrawnTables', () => {
  it('writes one sheet per table, every row, a number as a number and formula text as text', async () => {
    const book = await readBook(TABLES);
    expect(names[0]).toMatch(/^Batch trail-\d{8}-\d{6}\.xlsx$/);
    expect(book.worksheets.map((ws) => [ws.name, ws.rowCount])).toEqual([['Went in', 3], ['Came out', 1001]]);
    const first = book.worksheets[0]!;
    expect(first.getCell('B2').value).toBe(-3.5);
    expect(first.getCell('A3').value).toBe('\t=1+2');
  });

  it('gives each sheet a name of its own that Excel takes', async () => {
    const long = 'A label that is much longer than thirty-one characters';
    const book = await readBook(
      ['Lots', 'lots', long, long, "'In/Out'", 'History', undefined].map((label) => ({ label, header: ['A'], rows: [] })),
    );
    expect(book.worksheets.map((ws) => ws.name)).toEqual([
      'Lots',
      'lots (2)',
      'A label that is much longer tha',
      'A label that is much longer (2)',
      'In Out',
      'History (2)',
      'Report',
    ]);
  });

  it('writes several tables into one CSV, each under its label, an empty line between two', async () => {
    await downloadDrawnTables('csv', TABLES, 'Batch trail');
    expect(names[0]).toMatch(/^Batch trail-\d{8}-\d{6}\.csv$/);
    const lines = (await blobs[0]!.text()).replace(/^\uFEFF/, '').split('\r\n');
    expect(lines.slice(0, 8)).toEqual(['Went in', 'Lot,Quantity', 'IN-1,-3.5', '\t=1+2,7', '', 'Came out', 'Lot', 'OUT-1']);
    expect(lines).toHaveLength(7 + 1000);
  });

  it('writes one table as its header and rows alone', async () => {
    await downloadDrawnTables('csv', [TABLES[0]!], 'Batch trail');
    expect((await blobs[0]!.text()).replace(/^\uFEFF/, '')).toBe('Lot,Quantity\r\nIN-1,-3.5\r\n\t=1+2,7');
  });
});
