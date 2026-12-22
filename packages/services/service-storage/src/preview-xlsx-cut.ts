/**
 * objectstack#42573 — the rows of an oversized `.xlsx` a preview converts.
 *
 * A converter (LibreOffice, behind Gotenberg) loads and lays out a whole
 * workbook before it writes a single page, so a sheet of hundreds of
 * thousands of rows runs past the preview timeout however few pages are
 * asked for. The preview door therefore hands the converter a copy cut to
 * the first rows of each sheet: at most `maxSheetRows` per sheet and
 * `maxWorkbookRows` in all, in the order of the sheet parts' numbers (not tab order); a sheet met once the workbook's
 * rows are spent keeps none. The stored file is never touched: the download
 * is always the original.
 *
 * What the cut changes, and what it leaves:
 *
 *  - A workbook whose sheets together inflate to at most `smallSheetBytes`
 *    is answered byte for byte as it came: no entry is inflated.
 *  - In a sheet holding more rows than it may keep, the `<row>` elements past
 *    its allowance are dropped, up to the end of `<sheetData>`. Everything
 *    before and after (the dimension, merged ranges, page setup, drawings,
 *    table parts) is copied as it was. Rows are counted by element, never by
 *    their optional `r` attribute.
 *  - Every other entry, the shared strings table and the workbook's own
 *    parts included, is copied as stored. No sheet is removed, so
 *    `workbook.xml`, the relationships and the content types never change.
 *
 * It reads no XML: a byte scan for the `sheetData` and `row` tags is the
 * whole parse, so there is no entity handling to abuse. It inflates at most
 * `maxInflatedBytes` per workbook, in chunks, yielding to the event loop
 * between them, and keeps at most `maxKeptBytes` of any one sheet and
 * `maxWorkbookKeptBytes` across the workbook. Anything it does not understand (not a zip, a zip64 or
 * encrypted entry, a compression method other than stored or deflated, a
 * sheet without an unprefixed `<sheetData>`, an entry that fails to inflate,
 * the inflate cap, the kept-bytes cap, a kept formula with no saved value
 * when rows were cut) answers the original bytes with the reason, and the
 * conversion goes ahead on them as it did before this cut existed. It never
 * throws.
 */
import { createInflateRaw, deflateRaw } from 'node:zlib';
import { promisify } from 'node:util';

const deflateRawAsync = promisify(deflateRaw);

export interface XlsxCutLimits {
  /** Rows a sheet keeps, from its first. */
  maxSheetRows: number;
  /** Rows the whole workbook keeps, across its sheets in part-number order (not tab order). */
  maxWorkbookRows: number;
  /** Sheets that together inflate to at most this are not looked into. @default 2 MiB */
  smallSheetBytes?: number;
  /** The most bytes inflated for one workbook; past it the original is sent. @default 512 MiB */
  maxInflatedBytes?: number;
  /**
   * The most bytes one sheet's copy may keep (its kept rows plus everything
   * outside `<sheetData>`); past it the original is sent. It bounds what is
   * held in memory and deflated in one go. @default 16 MiB
   */
  maxKeptBytes?: number;
  /** The most bytes all sheets together may keep; past it the original is sent. @default 64 MiB */
  maxWorkbookKeptBytes?: number;
}

export interface XlsxCutResult {
  /** The bytes to convert: the cut copy, or the original. */
  bytes: Buffer;
  /** Whether any sheet lost rows. */
  cut: boolean;
  /** How many sheets lost rows. */
  sheetsCut: number;
  /** Why the original was answered, when it was for a reason other than "nothing to cut". */
  fallback?: string;
}

export const DEFAULT_SMALL_SHEET_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_INFLATED_BYTES = 512 * 1024 * 1024;
export const DEFAULT_MAX_KEPT_BYTES = 16 * 1024 * 1024;
export const DEFAULT_MAX_WORKBOOK_KEPT_BYTES = 64 * 1024 * 1024;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;
/** How much compressed input is handed to the inflater at once. */
const CHUNK = 256 * 1024;

/** A sheet part: `xl/worksheets/<name>.xml`, not its relationships. */
const SHEET_PART = /^xl\/worksheets\/[^/]+\.xml$/;

class NotUnderstood extends Error {}

interface CentralEntry {
  versionMadeBy: number;
  versionNeeded: number;
  flags: number;
  method: number;
  time: number;
  date: number;
  crc: number;
  compressedSize: number;
  size: number;
  name: Buffer;
  extra: Buffer;
  comment: Buffer;
  internalAttrs: number;
  externalAttrs: number;
  localOffset: number;
  /** Where its stored data starts in the source. */
  dataStart: number;
}

function findEndOfCentralDirectory(buf: Buffer): number {
  const lowest = Math.max(0, buf.length - (22 + 0xffff));
  for (let i = buf.length - 22; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  throw new NotUnderstood('not a zip: no end of central directory');
}

function readCentralDirectory(buf: Buffer): CentralEntry[] {
  const eocd = findEndOfCentralDirectory(buf);
  const disk = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0) throw new NotUnderstood('a multi-disk zip');
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new NotUnderstood('a zip64 archive');
  if (cdOffset + cdSize > eocd) throw new NotUnderstood('a central directory past its end record');
  const entries: CentralEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== SIG_CENTRAL) throw new NotUnderstood('a malformed central directory');
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const entry: CentralEntry = {
      versionMadeBy: buf.readUInt16LE(p + 4),
      versionNeeded: buf.readUInt16LE(p + 6),
      flags: buf.readUInt16LE(p + 8),
      method: buf.readUInt16LE(p + 10),
      time: buf.readUInt16LE(p + 12),
      date: buf.readUInt16LE(p + 14),
      crc: buf.readUInt32LE(p + 16),
      compressedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      internalAttrs: buf.readUInt16LE(p + 36),
      externalAttrs: buf.readUInt32LE(p + 38),
      localOffset: buf.readUInt32LE(p + 42),
      name: buf.subarray(p + 46, p + 46 + nameLen),
      extra: buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen),
      comment: buf.subarray(p + 46 + nameLen + extraLen, p + 46 + nameLen + extraLen + commentLen),
      dataStart: 0,
    };
    if (entry.flags & FLAG_ENCRYPTED) throw new NotUnderstood('an encrypted entry');
    if (entry.compressedSize === 0xffffffff || entry.size === 0xffffffff || entry.localOffset === 0xffffffff) {
      throw new NotUnderstood('a zip64 entry');
    }
    if (entry.method !== METHOD_STORED && entry.method !== METHOD_DEFLATED) {
      throw new NotUnderstood(`compression method ${entry.method}`);
    }
    const lo = entry.localOffset;
    if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== SIG_LOCAL) throw new NotUnderstood('a malformed local header');
    entry.dataStart = lo + 30 + buf.readUInt16LE(lo + 26) + buf.readUInt16LE(lo + 28);
    if (entry.dataStart + entry.compressedSize > buf.length) throw new NotUnderstood('an entry past the end of the file');
    entries.push(entry);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** The sheet order: by the number in the part name (`sheet2` before `sheet10`), then by name. */
function sheetOrder(a: CentralEntry, b: CentralEntry): number {
  const na = a.name.toString('latin1');
  const nb = b.name.toString('latin1');
  const ka = Number(/(\d+)\.xml$/.exec(na)?.[1] ?? Number.NaN);
  const kb = Number(/(\d+)\.xml$/.exec(nb)?.[1] ?? Number.NaN);
  if (Number.isFinite(ka) && Number.isFinite(kb) && ka !== kb) return ka - kb;
  return na < nb ? -1 : na > nb ? 1 : 0;
}

// ── The scan ────────────────────────────────────────────────────────────────

/** Whether the byte after a tag name ends the name (`<row ` / `<row>` / `<row/`). */
function endsName(ch: string | undefined): boolean {
  return ch === ' ' || ch === '>' || ch === '/' || ch === '\t' || ch === '\n' || ch === '\r';
}

/**
 * The byte scan over one sheet's XML, fed in chunks. It keeps what comes
 * before `<sheetData>`'s rows, the first `allowance` rows, and everything
 * from `</sheetData>` on; it counts every row it sees.
 *
 * Tags are searched only where a whole tag fits before the end of what has
 * arrived; the short tail after that is carried into the next chunk.
 */
class SheetScan {
  private state: 'before' | 'openTag' | 'rows' | 'skip' | 'after' = 'before';
  private carry = '';
  /** The last byte of the `<sheetData` start tag seen so far (to tell `/>`). */
  private lastTagByte = '';
  private readonly kept: Buffer[] = [];
  private keptBytes = 0;
  rows = 0;
  cut = false;

  constructor(
    private readonly allowance: number,
    private readonly maxKeptBytes: number,
  ) {}

  private keep(s: string): void {
    if (s.length === 0) return;
    this.keptBytes += s.length;
    if (this.keptBytes > this.maxKeptBytes) throw new NotUnderstood('the kept-bytes cap');
    this.kept.push(Buffer.from(s, 'latin1'));
  }

  push(chunk: Buffer, final = false): void {
    // latin1 maps every byte to one code unit, so string offsets are byte offsets.
    const text = this.carry + chunk.toString('latin1');
    // A tag (`</sheetData>`, the longest) fits whole only before this point.
    const safe = final ? text.length : Math.max(0, text.length - 12);
    let i = 0;
    let keepFrom = this.state === 'skip' ? -1 : 0;
    let endCache = -1;
    for (;;) {
      if (this.state === 'before') {
        let at = text.indexOf('<sheetData', i);
        while (at >= 0 && at < safe && !endsName(text[at + 10])) at = text.indexOf('<sheetData', at + 10);
        if (at < 0 || at >= safe) break;
        this.state = 'openTag';
        i = at + 10;
        continue;
      }
      if (this.state === 'openTag') {
        const close = text.indexOf('>', i);
        if (close < 0 || close >= safe) {
          if (safe > i) this.lastTagByte = text[safe - 1];
          i = Math.max(i, safe);
          break;
        }
        const before = close > i ? text[close - 1] : this.lastTagByte;
        // A self-closed `<sheetData/>` holds no rows.
        this.state = before === '/' ? 'after' : 'rows';
        i = close + 1;
        continue;
      }
      if (this.state === 'rows' || this.state === 'skip') {
        let row = text.indexOf('<row', i);
        while (row >= 0 && row < safe && !endsName(text[row + 4])) row = text.indexOf('<row', row + 4);
        // Looked up once per stretch, not once per row: the scan stays linear.
        if (endCache < i) endCache = text.indexOf('</sheetData>', i);
        if (endCache < 0) endCache = Number.POSITIVE_INFINITY;
        const endAt = endCache < safe ? endCache : -1;
        if (row >= 0 && row < safe && (endAt < 0 || row < endAt)) {
          this.rows += 1;
          if (this.state === 'rows' && this.rows > this.allowance) {
            // The first row past the allowance: keep up to it, skip from it.
            this.keep(text.slice(keepFrom, row));
            keepFrom = -1;
            this.cut = true;
            this.state = 'skip';
          }
          i = row + 4;
          continue;
        }
        if (endAt >= 0) {
          if (this.state === 'skip') keepFrom = endAt;
          this.state = 'after';
          i = endAt + 12;
          continue;
        }
        i = Math.max(i, safe);
        break;
      }
      // after: nothing left to find.
      i = Math.max(i, safe);
      break;
    }
    const settled = Math.max(i, safe);
    if (keepFrom >= 0) this.keep(text.slice(keepFrom, settled));
    this.carry = text.slice(settled);
  }

  /** The kept bytes, once the input is over; throws when the sheet was not understood. */
  finish(): Buffer {
    this.push(Buffer.alloc(0), true);
    if (this.state === 'before') throw new NotUnderstood('a sheet without an unprefixed <sheetData>');
    if (this.state !== 'after') throw new NotUnderstood('a sheet whose <sheetData> never closes');
    return Buffer.concat(this.kept);
  }
}

/** Inflate one entry in chunks through `scan`, counting against `budget`. */
async function scanEntry(src: Buffer, entry: CentralEntry, scan: SheetScan, budget: { left: number }): Promise<void> {
  const data = src.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  if (entry.method === METHOD_STORED) {
    budget.left -= data.length;
    if (budget.left < 0) throw new NotUnderstood('the inflate cap');
    for (let off = 0; off < data.length; off += CHUNK) {
      scan.push(data.subarray(off, off + CHUNK));
      await new Promise<void>((r) => setImmediate(r));
    }
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const inflater = createInflateRaw({ chunkSize: CHUNK });
    let failed = false;
    const fail = (err: Error) => {
      if (failed) return;
      failed = true;
      inflater.destroy();
      reject(err);
    };
    inflater.on('data', (out: Buffer) => {
      if (failed) return;
      budget.left -= out.length;
      if (budget.left < 0) return fail(new NotUnderstood('the inflate cap'));
      try {
        scan.push(out);
      } catch (err) {
        fail(err as Error);
      }
    });
    inflater.on('error', (err) => fail(new NotUnderstood(`an entry that fails to inflate (${err.message})`)));
    inflater.on('end', () => {
      if (!failed) resolve();
    });
    // Feed it in chunks, waiting for the inflater to drain, so the event loop is not held.
    let off = 0;
    const feed = () => {
      while (!failed && off < data.length) {
        const piece = data.subarray(off, off + CHUNK);
        off += piece.length;
        if (!inflater.write(piece)) {
          inflater.once('drain', feed);
          return;
        }
      }
      if (!failed) inflater.end();
    };
    feed();
  });
}

// ── The writer ──────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface Replacement {
  data: Buffer;
  crc: number;
  size: number;
}

/** The archive again, entries in their stored order, with the replaced entries' new data. */
function rewrite(src: Buffer, entries: CentralEntry[], replaced: Map<CentralEntry, Replacement>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const inOrder = [...entries].sort((a, b) => a.localOffset - b.localOffset);
  for (const e of inOrder) {
    const r = replaced.get(e);
    const data = r ? r.data : src.subarray(e.dataStart, e.dataStart + e.compressedSize);
    const method = r ? METHOD_DEFLATED : e.method;
    const crc = r ? r.crc : e.crc;
    const size = r ? r.size : e.size;
    // Sizes are in the header, so no entry needs a trailing data descriptor.
    const flags = e.flags & ~FLAG_DATA_DESCRIPTOR;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0);
    local.writeUInt16LE(e.versionNeeded, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(e.time, 10);
    local.writeUInt16LE(e.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(e.name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, e.name, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(SIG_CENTRAL, 0);
    cd.writeUInt16LE(e.versionMadeBy, 4);
    cd.writeUInt16LE(e.versionNeeded, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(e.time, 12);
    cd.writeUInt16LE(e.date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(size, 24);
    cd.writeUInt16LE(e.name.length, 28);
    cd.writeUInt16LE(e.extra.length, 30);
    cd.writeUInt16LE(e.comment.length, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(e.internalAttrs, 36);
    cd.writeUInt32LE(e.externalAttrs, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, e.name, e.extra, e.comment);
    offset += local.length + e.name.length + data.length;
  }
  const cdBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(SIG_EOCD, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBytes, end]);
}

/**
 * Whether a kept part has a cell with a formula (`<f`) and no saved value
 * (`<v`). Excel, LibreOffice and WPS save one; some generators do not, and
 * the converter then calculates over whatever rows the copy holds.
 */
export function hasFormulaWithoutValue(kept: Buffer): boolean {
  // One forward pass with indexOf: each cursor only moves forward, so the work
  // is linear in the kept bytes whatever they hold (no backtracking pattern).
  const text = kept.toString('latin1');
  // The element itself (`<f>`, `<f t=…>`, `<f/>`), not `<formula>` or `<filter…>`.
  const next = (name: string, from: number): number => {
    for (let at = text.indexOf(name, from); at >= 0; at = text.indexOf(name, at + name.length)) {
      const ch = text.charCodeAt(at + name.length);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d || ch === 0x3e || ch === 0x2f) return at;
    }
    return -1;
  };
  for (let f = next('<f', 0); f >= 0; ) {
    const cellEnd = text.indexOf('</c>', f);
    if (cellEnd < 0) return true; // the cell never closes: not judged, send the original
    // The schema writes v after f inside the cell.
    const value = next('<v', f);
    if (value < 0 || value > cellEnd) return true;
    // A self-closed `<v/>` holds no value. `<v></v>` does: it is how Excel and
    // LibreOffice save a formula whose result is the empty string (`t="str"`).
    if (text.startsWith('<v/>', value)) return true;
    f = next('<f', cellEnd);
  }
  return false;
}

// ── The cut ─────────────────────────────────────────────────────────────────

/** The copy of `source` a preview converts: see the module comment. Never throws. */
export async function cutXlsxForPreview(source: Buffer, limits: XlsxCutLimits): Promise<XlsxCutResult> {
  const original = (fallback?: string): XlsxCutResult => ({ bytes: source, cut: false, sheetsCut: 0, ...(fallback ? { fallback } : {}) });
  try {
    const entries = readCentralDirectory(source);
    const sheets = entries.filter((e) => SHEET_PART.test(e.name.toString('latin1'))).sort(sheetOrder);
    const stated = sheets.reduce((sum, e) => sum + e.size, 0);
    if (stated <= (limits.smallSheetBytes ?? DEFAULT_SMALL_SHEET_BYTES)) return original();

    const budget = { left: limits.maxInflatedBytes ?? DEFAULT_MAX_INFLATED_BYTES };
    let workbookLeft = limits.maxWorkbookRows;
    let keptLeft = limits.maxWorkbookKeptBytes ?? DEFAULT_MAX_WORKBOOK_KEPT_BYTES;
    let unsavedFormula = false;
    const replaced = new Map<CentralEntry, Replacement>();
    for (const sheet of sheets) {
      const allowance = Math.max(0, Math.min(limits.maxSheetRows, workbookLeft));
      const scan = new SheetScan(allowance, limits.maxKeptBytes ?? DEFAULT_MAX_KEPT_BYTES);
      await scanEntry(source, sheet, scan, budget);
      const kept = scan.finish();
      keptLeft -= kept.length;
      if (keptLeft < 0) throw new NotUnderstood('the workbook kept-bytes cap');
      // A formula with no saved value is recalculated by the converter over the
      // kept rows only, which can show a wrong total: once any sheet is cut, such
      // a workbook is sent whole.
      if (!unsavedFormula) unsavedFormula = hasFormulaWithoutValue(kept);
      if (unsavedFormula && (scan.cut || replaced.size > 0)) throw new NotUnderstood('formulas without saved values');
      workbookLeft -= Math.min(scan.rows, allowance);
      if (!scan.cut) continue;
      // Off the event loop: zlib's thread pool deflates the (capped) kept part.
      replaced.set(sheet, { data: await deflateRawAsync(kept), crc: crc32(kept), size: kept.length });
    }
    if (replaced.size === 0) return original();
    return { bytes: rewrite(source, entries, replaced), cut: true, sheetsCut: replaced.size };
  } catch (err) {
    return original(err instanceof NotUnderstood ? err.message : `an unexpected error (${(err as Error)?.message ?? err})`);
  }
}
