// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42573 — fixtures for the `.xlsx` preview cut: a minimal zip
 * writer and reader, and workbook parts of a chosen number of rows.
 */

import { expect } from 'vitest';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { crc32 } from './preview-xlsx-cut.js';

// ── A minimal zip writer and reader, for the fixtures ──────────────────────

export interface FixtureEntry {
  name: string;
  data: Buffer;
  /** Stored (0) or deflated (8). @default 8 */
  method?: 0 | 8;
  /** Write a trailing data descriptor (flag bit 3), as some writers do. */
  descriptor?: boolean;
}

export function zip(entries: FixtureEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(e.data) : e.data;
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const flags = e.descriptor ? 0x0008 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(e.descriptor ? 0 : crc, 14);
    local.writeUInt32LE(e.descriptor ? 0 : body.length, 18);
    local.writeUInt32LE(e.descriptor ? 0 : e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const desc = e.descriptor ? Buffer.alloc(16) : Buffer.alloc(0);
    if (e.descriptor) {
      desc.writeUInt32LE(0x08074b50, 0);
      desc.writeUInt32LE(crc, 4);
      desc.writeUInt32LE(body.length, 8);
      desc.writeUInt32LE(e.data.length, 12);
    }
    parts.push(local, name, body, desc);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(e.data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += local.length + name.length + body.length + desc.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

/** Every entry of a zip, by name: its inflated bytes and its stored (compressed) bytes. */
export function unzip(buf: Buffer): Map<string, { data: Buffer; stored: Buffer; method: number; crc: number }> {
  let eocd = buf.length - 22;
  while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, { data: Buffer; stored: Buffer; method: number; crc: number }>();
  for (let n = 0; n < count; n++) {
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const lo = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    expect(buf.readUInt32LE(lo)).toBe(0x04034b50);
    const start = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    const stored = buf.subarray(start, start + csize);
    const data = method === 8 ? inflateRawSync(stored) : stored;
    expect(crc32(data)).toBe(crc);
    out.set(name, { data, stored, method, crc });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ── Workbook parts ─────────────────────────────────────────────────────────

export function sheetXml(rows: number, opts: { withR?: boolean; prefix?: string; cells?: number } = {}): Buffer {
  const pre = opts.prefix ? `${opts.prefix}:` : '';
  const cells = opts.cells ?? 6;
  const out: string[] = [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<${pre}worksheet xmlns${opts.prefix ? `:${opts.prefix}` : ''}="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`,
    `<${pre}dimension ref="A1:F${rows}"/><${pre}sheetData>`,
  ];
  for (let r = 1; r <= rows; r++) {
    const attr = opts.withR === false ? '' : ` r="${r}"`;
    let row = `<${pre}row${attr}>`;
    for (let c = 0; c < cells; c++) row += `<${pre}c t="inlineStr"><${pre}is><${pre}t>row ${r} cell ${c} padding padding</${pre}t></${pre}is></${pre}c>`;
    out.push(`${row}</${pre}row>`);
  }
  out.push(`</${pre}sheetData><${pre}mergeCells count="1"><${pre}mergeCell ref="A${rows - 1}:B${rows}"/></${pre}mergeCells><${pre}pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></${pre}worksheet>`);
  return Buffer.from(out.join(''), 'utf8');
}

export function rowsIn(xml: Buffer): number {
  return (xml.toString('latin1').match(/<(?:\w+:)?row[\s>/]/g) ?? []).length;
}

export function workbook(sheets: Buffer[], extra: FixtureEntry[] = []): Buffer {
  return zip([
    { name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
    { name: 'xl/workbook.xml', data: Buffer.from('<workbook/>') },
    { name: 'xl/sharedStrings.xml', data: Buffer.from('<sst count="2"><si><t>a</t></si><si><t>b</t></si></sst>') },
    ...sheets.map((data, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data })),
    { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: Buffer.from('<Relationships/>') },
    ...extra,
  ]);
}

