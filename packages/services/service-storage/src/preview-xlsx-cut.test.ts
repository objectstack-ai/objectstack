// objectstack#42573 — the rows of an oversized .xlsx a preview converts.
import { describe, expect, it } from 'vitest';
import { cutXlsxForPreview } from './preview-xlsx-cut.js';
import { rowsIn, sheetXml, unzip, workbook, zip } from './preview-xlsx-cut.testkit.js';

const LIMITS = { maxSheetRows: 1000, maxWorkbookRows: 10_000, smallSheetBytes: 64 * 1024 };

describe('cutXlsxForPreview (objectstack#42573)', () => {
  it('answers a 500-row workbook byte for byte, inflating nothing', async () => {
    const source = workbook([sheetXml(500)]);
    const out = await cutXlsxForPreview(source, { maxSheetRows: 1000, maxWorkbookRows: 10_000 });
    expect(out.cut).toBe(false);
    expect(out.fallback).toBeUndefined();
    expect(out.bytes).toBe(source);
  });

  it('cuts an oversized sheet to its first 1,000 rows and keeps the rest of the sheet and every other entry', async () => {
    const source = workbook([sheetXml(5000)]);
    const out = await cutXlsxForPreview(source, LIMITS);
    expect(out).toMatchObject({ cut: true, sheetsCut: 1 });
    const before = unzip(source);
    const after = unzip(out.bytes);
    expect([...after.keys()]).toEqual([...before.keys()]);
    const sheet = after.get('xl/worksheets/sheet1.xml')!.data.toString('utf8');
    expect(rowsIn(Buffer.from(sheet))).toBe(1000);
    expect(sheet).toContain('<row r="1000">');
    expect(sheet).not.toContain('<row r="1001">');
    // What follows the rows is copied as it was: the merged range past the cut, the page setup.
    expect(sheet).toMatch(/<\/sheetData><mergeCells count="1"><mergeCell ref="A4999:B5000"\/><\/mergeCells><pageMargins [^>]*\/><\/worksheet>$/);
    // And what precedes them: the declaration, the dimension (left as it was), the start of the data.
    expect(sheet.split('<row')[0]).toBe(sheetXml(5000).toString('utf8').split('<row')[0]);
    // Every other entry is copied as stored, the shared strings included.
    for (const name of before.keys()) {
      if (name === 'xl/worksheets/sheet1.xml') continue;
      expect(after.get(name)!.stored.equals(before.get(name)!.stored)).toBe(true);
    }
  });

  it('cuts a workbook whose formulas carry their saved values', async () => {
    const [head, rest] = sheetXml(5000).toString('utf8').split('<row r="1">');
    const total = '<row r="1"><c r="A1"><f>SUM(A2:A5000)</f><v>5000</v></c><c r="B1"><f t="shared" si="0"/><v>1</v></c></row><row r="1">';
    const out = await cutXlsxForPreview(workbook([Buffer.from(`${head}${total}${rest}`, 'utf8')]), LIMITS);
    expect(out).toMatchObject({ cut: true, sheetsCut: 1 });
  });

  it('cuts a workbook whose formula saved the empty string (<v></v> on t="str", as Excel and LibreOffice write it)', async () => {
    const [head, rest] = sheetXml(5000).toString('utf8').split('<row r="1">');
    const blank = '<row r="1"><c r="B1" t="str"><f aca="false">IF(A2=&quot;&quot;,&quot;&quot;,A2)</f><v></v></c></row><row r="1">';
    const out = await cutXlsxForPreview(workbook([Buffer.from(`${head}${blank}${rest}`, 'utf8')]), LIMITS);
    expect(out).toMatchObject({ cut: true, sheetsCut: 1 });
  });

  it('counts row elements, not their optional r attribute', async () => {
    const out = await cutXlsxForPreview(workbook([sheetXml(3000, { withR: false })]), LIMITS);
    expect(out.cut).toBe(true);
    expect(rowsIn(unzip(out.bytes).get('xl/worksheets/sheet1.xml')!.data)).toBe(1000);
  });

  it('spends a workbook budget: 30 sheets of 5,000 rows send 10,000 rows, and later sheets keep none', async () => {
    const sheets = Array.from({ length: 30 }, () => sheetXml(5000, { cells: 1 }));
    const out = await cutXlsxForPreview(workbook(sheets), LIMITS);
    expect(out).toMatchObject({ cut: true, sheetsCut: 30 });
    const after = unzip(out.bytes);
    const counts = sheets.map((_, i) => rowsIn(after.get(`xl/worksheets/sheet${i + 1}.xml`)!.data));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(10_000);
    expect(counts.slice(0, 10)).toEqual(Array(10).fill(1000));
    expect(counts.slice(10)).toEqual(Array(20).fill(0));
    // No sheet is removed, and a sheet with no rows left still closes its data.
    expect(after.get('xl/worksheets/sheet30.xml')!.data.toString('utf8')).toContain('<sheetData></sheetData><mergeCells');
  });

  it('takes sheets in their number order (sheet2 before sheet10) for the budget', async () => {
    const sheets = Array.from({ length: 10 }, () => sheetXml(1500, { cells: 1 }));
    const out = await cutXlsxForPreview(workbook(sheets), { ...LIMITS, maxWorkbookRows: 2500 });
    const after = unzip(out.bytes);
    expect(rowsIn(after.get('xl/worksheets/sheet1.xml')!.data)).toBe(1000);
    expect(rowsIn(after.get('xl/worksheets/sheet2.xml')!.data)).toBe(1000);
    expect(rowsIn(after.get('xl/worksheets/sheet3.xml')!.data)).toBe(500);
    expect(rowsIn(after.get('xl/worksheets/sheet10.xml')!.data)).toBe(0);
  });

  it('leaves a large sheet with no more rows than it may keep as stored', async () => {
    const big = sheetXml(900, { cells: 20 });
    const source = workbook([big]);
    const out = await cutXlsxForPreview(source, LIMITS);
    expect(out.cut).toBe(false);
    expect(out.bytes).toBe(source);
  });

  it('reads stored entries and entries written with a data descriptor', async () => {
    const source = zip([
      { name: 'xl/workbook.xml', data: Buffer.from('<workbook/>'), descriptor: true },
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml(2000), method: 0 },
      { name: 'xl/worksheets/sheet2.xml', data: sheetXml(2000), descriptor: true },
    ]);
    const out = await cutXlsxForPreview(source, LIMITS);
    expect(out).toMatchObject({ cut: true, sheetsCut: 2 });
    const after = unzip(out.bytes);
    expect(rowsIn(after.get('xl/worksheets/sheet1.xml')!.data)).toBe(1000);
    expect(rowsIn(after.get('xl/worksheets/sheet2.xml')!.data)).toBe(1000);
    expect(after.get('xl/workbook.xml')!.data.toString()).toBe('<workbook/>');
  });

  it('carries a shared strings table of a million entries through unchanged', async () => {
    const sst = Buffer.from(`<sst count="1000000">${'<si><t>x</t></si>'.repeat(1_000_000)}</sst>`);
    const source = workbook([sheetXml(3000)], [{ name: 'xl/sharedStrings2.xml', data: sst }]);
    const out = await cutXlsxForPreview(source, LIMITS);
    expect(out.cut).toBe(true);
    expect(unzip(out.bytes).get('xl/sharedStrings2.xml')!.stored.equals(unzip(source).get('xl/sharedStrings2.xml')!.stored)).toBe(true);
  });

  describe('anything it does not understand answers the original, never an exception', () => {
    it('not a zip', async () => {
      const source = Buffer.from('this is not a workbook at all, just some bytes');
      const out = await cutXlsxForPreview(source, LIMITS);
      expect(out).toMatchObject({ cut: false, fallback: 'not a zip: no end of central directory' });
      expect(out.bytes).toBe(source);
    });

    it('a truncated zip', async () => {
      const full = workbook([sheetXml(3000)]);
      const source = Buffer.concat([full.subarray(0, 200), full.subarray(full.length - 22)]);
      const out = await cutXlsxForPreview(source, LIMITS);
      expect(out.cut).toBe(false);
      expect(out.fallback).toBeTruthy();
      expect(out.bytes).toBe(source);
    });

    it('a sheet that inflates past the cap (a zip bomb)', async () => {
      const source = workbook([sheetXml(5000)]);
      const out = await cutXlsxForPreview(source, { ...LIMITS, maxInflatedBytes: 100 * 1024 });
      expect(out).toMatchObject({ cut: false, fallback: 'the inflate cap' });
      expect(out.bytes).toBe(source);
    });

    it('a sheet whose kept part passes the kept-bytes cap (a huge tail after the rows)', async () => {
      // 1,100 rows, so the sheet is cut, then a <mergeCells> tail of 17 MiB that would all be kept.
      const head = sheetXml(1100).toString('utf8').split('</sheetData>')[0];
      const merge = '<mergeCell ref="A1:B2"/>'.repeat(Math.ceil((17 * 1024 * 1024) / 24));
      const sheet = Buffer.from(`${head}</sheetData><mergeCells>${merge}</mergeCells></worksheet>`, 'utf8');
      const source = workbook([sheet]);
      const out = await cutXlsxForPreview(source, { maxSheetRows: 1000, maxWorkbookRows: 10_000 });
      expect(out).toMatchObject({ cut: false, fallback: 'the kept-bytes cap' });
      expect(out.bytes).toBe(source);
    }, 30_000);

    it('a sheet whose bulk lies before its rows passes the kept-bytes cap too', async () => {
      const [head, rest] = sheetXml(1100).toString('utf8').split('<sheetData>');
      const filler = '<cols><col min="1" max="1" width="9"/></cols>'.repeat(Math.ceil((17 * 1024 * 1024) / 44));
      const source = workbook([Buffer.from(`${head}${filler}<sheetData>${rest}`, 'utf8')]);
      const out = await cutXlsxForPreview(source, { maxSheetRows: 1000, maxWorkbookRows: 10_000 });
      expect(out).toMatchObject({ cut: false, fallback: 'the kept-bytes cap' });
      expect(out.bytes).toBe(source);
    }, 30_000);

    it('sheets each under the per-sheet cap that together pass the workbook kept-bytes cap', async () => {
      // Five sheets of 1,100 rows, each with a 1.5 MiB tail: under a 2 MiB sheet cap, past a 4 MiB workbook cap.
      const tail = '<mergeCell ref="A1:B2"/>'.repeat(Math.ceil((1.5 * 1024 * 1024) / 24));
      const one = () => {
        const head = sheetXml(1100).toString('utf8').split('</sheetData>')[0];
        return Buffer.from(`${head}</sheetData><mergeCells>${tail}</mergeCells></worksheet>`, 'utf8');
      };
      const source = workbook([one(), one(), one(), one(), one()]);
      const out = await cutXlsxForPreview(source, {
        maxSheetRows: 1000,
        maxWorkbookRows: 10_000,
        maxKeptBytes: 2 * 1024 * 1024,
        maxWorkbookKeptBytes: 4 * 1024 * 1024,
      });
      expect(out).toMatchObject({ cut: false, fallback: 'the workbook kept-bytes cap' });
      expect(out.bytes).toBe(source);
    });

    it('a cut workbook whose kept rows hold a formula with no saved value (it would be recalculated over the kept rows)', async () => {
      const [head, rest] = sheetXml(1100).toString('utf8').split('<row r="1">');
      const total = '<row r="1"><c r="A1"><f>SUM(A2:A1100)</f></c></row><row r="1">';
      const source = workbook([Buffer.from(`${head}${total}${rest}`, 'utf8')]);
      const out = await cutXlsxForPreview(source, LIMITS);
      expect(out).toMatchObject({ cut: false, fallback: 'formulas without saved values' });
      expect(out.bytes).toBe(source);
    });

    it('a formula on a sheet that is not cut, summing one that is, sends the original too', async () => {
      const summary = Buffer.from(
        sheetXml(5).toString('utf8').replace('<row r="1">', '<row r="0"><c r="A0"><f>SUM(Sheet2!A1:A5000)</f></c></row><row r="1">'),
        'utf8',
      );
      const source = workbook([summary, sheetXml(5000)]);
      const out = await cutXlsxForPreview(source, LIMITS);
      expect(out).toMatchObject({ cut: false, fallback: 'formulas without saved values' });
      expect(out.bytes).toBe(source);
    });

    it('a formula whose value is self-closed (<v/>) counts as no value', async () => {
      const [head, rest] = sheetXml(1100).toString('utf8').split('<row r="1">');
      const total = '<row r="1"><c r="A1"><f>SUM(A2:A1100)</f><v/></c></row><row r="1">';
      const out = await cutXlsxForPreview(workbook([Buffer.from(`${head}${total}${rest}`, 'utf8')]), LIMITS);
      expect(out).toMatchObject({ cut: false, fallback: 'formulas without saved values' });
    });

    it('answers in linear time on a near-cap run of unclosed <c start tags after a formula', async () => {
      // One row holding a formula and ~15 MiB of `<c` with no end tag: a backtracking
      // pattern is quadratic here; the forward pass must answer well inside the timeout.
      const [head, rest] = sheetXml(1100).toString('utf8').split('<row r="1">');
      const bad = `<row r="1"><c r="A1"><f>1</f>${'<c '.repeat(5_000_000)}</row><row r="1">`;
      const started = Date.now();
      const out = await cutXlsxForPreview(workbook([Buffer.from(`${head}${bad}${rest}`, 'utf8')]), LIMITS);
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(out).toMatchObject({ cut: false, fallback: 'formulas without saved values' });
    }, 30_000);

    it('an entry whose deflate stream is corrupt', async () => {
      const source = workbook([sheetXml(3000)]);
      const entries = unzip(source);
      const sheet = entries.get('xl/worksheets/sheet1.xml')!;
      const at = source.indexOf(sheet.stored);
      const broken = Buffer.from(source);
      broken.fill(0xff, at + 10, at + 400);
      const out = await cutXlsxForPreview(broken, LIMITS);
      expect(out.cut).toBe(false);
      expect(out.fallback).toMatch(/fails to inflate|sheetData/);
      expect(out.bytes).toBe(broken);
    });

    it('a sheet whose elements carry a namespace prefix', async () => {
      const source = workbook([sheetXml(3000, { prefix: 'x' })]);
      const out = await cutXlsxForPreview(source, LIMITS);
      expect(out).toMatchObject({ cut: false, fallback: 'a sheet without an unprefixed <sheetData>' });
    });

    it('an encrypted entry', async () => {
      const source = workbook([sheetXml(3000)]);
      // Set flag bit 0 on the first central directory entry.
      let eocd = source.length - 22;
      while (source.readUInt32LE(eocd) !== 0x06054b50) eocd--;
      const cd = source.readUInt32LE(eocd + 16);
      const encrypted = Buffer.from(source);
      encrypted.writeUInt16LE(1, cd + 8);
      const out = await cutXlsxForPreview(encrypted, LIMITS);
      expect(out).toMatchObject({ cut: false, fallback: 'an encrypted entry' });
    });
  });
});
