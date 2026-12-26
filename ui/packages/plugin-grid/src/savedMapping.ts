// A registered server-side import `mapping` artifact (objectstack-ai/objectstack#2611), fetched
// via the data source and offered in the import wizard as a reusable, governed
// alternative to hand-building the column mapping. The server owns the rename +
// transform pipeline; the wizard only picks a mapping by name and previews it.

import { IMPORT_REQUIRED_HEADER_MARK } from '@objectstack/spec/browser-safe';

export interface SavedMappingEntry {
  source: string | string[];
  target: string | string[];
  transform?: 'none' | 'constant' | 'lookup' | 'split' | 'join' | 'map' | string;
  params?: {
    value?: unknown;
    valueMap?: Record<string, unknown>;
    separator?: string;
  };
}

export interface SavedMapping {
  name: string;
  label?: string;
  targetObject: string;
  sourceFormat?: 'csv' | 'json' | 'xml' | 'sql';
  fieldMapping: SavedMappingEntry[];
  mode?: 'insert' | 'update' | 'upsert';
  upsertKey?: string[];
}

/** Narrow an unknown metadata item to a usable SavedMapping (defensive against
 *  older/looser server payloads). Returns null when it isn't a real mapping. */
export function asSavedMapping(item: unknown): SavedMapping | null {
  if (!item || typeof item !== 'object') return null;
  const m = item as Record<string, unknown>;
  if (typeof m.name !== 'string' || typeof m.targetObject !== 'string') return null;
  if (!Array.isArray(m.fieldMapping)) return null;
  // A mapping that brings lines with each document (objectstack#44963): the wizard shows neither the lines nor that stored ones are replaced.
  if (m.children !== undefined) return null;
  return m as unknown as SavedMapping;
}

/**
 * Rows keyed by SOURCE header name (every column, raw text, corrections
 * applied) — the shape the server's named-mapping import path expects, since
 * IT applies the artifact's fieldMapping (rename + transforms) authoritatively.
 * Deliberately NOT pre-mapped to field names on the client (that would be a
 * second, drifting dialect of the server's mapping logic).
 */
export function buildSourceRows(
  headers: string[],
  rows: string[][],
  corrections: Record<number, Record<number, string>>,
): Array<Record<string, string>> {
  return rows.map((original, i) => {
    const fixes = corrections[i];
    const out: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (!h) return;
      const v = fixes && fixes[idx] !== undefined ? fixes[idx] : (original[idx] ?? '');
      out[h] = v;
    });
    return out;
  });
}

/**
 * A read-only, display-friendly view of what a mapping does — one row per
 * fieldMapping entry: `source → target (transform)`. Used to show the user the
 * chosen mapping without re-implementing any transform on the client.
 *
 * `fieldLabel` names a target the way the rest of the wizard does — by the
 * field's served (already translated) label, never its API name. A target
 * the caller has no field for keeps its name: there is no label to show.
 */
export function summarizeSavedMapping(
  m: SavedMapping,
  fieldLabel: (name: string) => string = (name) => name,
): Array<{ source: string; target: string; transform: string }> {
  return (m.fieldMapping ?? []).map((e) => ({
    source: Array.isArray(e.source) ? e.source.join(' + ') : e.source,
    target: Array.isArray(e.target) ? e.target.map(fieldLabel).join(', ') : fieldLabel(e.target),
    transform: e.transform && e.transform !== 'none' ? e.transform : '',
  }));
}

/** Every source header one entry reads, as the server's `applyMappingToRows`
 *  reads it: `join` each one it lists, `constant` none, any other the first. */
export function savedMappingEntrySources(e: SavedMappingEntry): string[] {
  if (e.transform === 'constant') return [];
  const listed = (Array.isArray(e.source) ? e.source : [e.source]).map(String);
  return e.transform === 'join' ? listed : listed.slice(0, 1);
}

const looseHeader = (h: string) => h.trim().toLowerCase();

/** A header without the mark the import template puts on a required column. */
const unmarkedHeader = (h: string) => {
  const loose = looseHeader(h);
  return loose.endsWith(IMPORT_REQUIRED_HEADER_MARK) ? looseHeader(loose.slice(0, -IMPORT_REQUIRED_HEADER_MARK.length)) : loose;
};

/**
 * The file column each of a mapping's source headers is read from. The same
 * spelling wins; then a header that differs only in letter case or outer spaces;
 * then one the import template marked as required (`Code *` for `Code`). A header
 * that is itself another source of the mapping is never taken from it. A column
 * feeds one source header. A header the file repeats is read from its last column.
 */
function matchSourceHeaders(m: SavedMapping, headers: string[]): Map<string, number> {
  const sources = new Set((m.fieldMapping ?? []).flatMap(savedMappingEntrySources));
  const exact = new Map<string, number>();
  const loose = new Map<string, number>();
  const unmarked = new Map<string, number>();
  headers.forEach((h, idx) => {
    if (!h) return;
    exact.set(h, idx);
    if (sources.has(h)) return;
    loose.set(looseHeader(h), idx);
    unmarked.set(unmarkedHeader(h), idx);
  });
  const out = new Map<string, number>();
  const taken = new Set<number>();
  const match = (columnOf: (source: string) => number | undefined) => {
    for (const source of sources) {
      const idx = out.has(source) ? undefined : columnOf(source);
      if (idx === undefined || taken.has(idx)) continue;
      out.set(source, idx);
      taken.add(idx);
    }
  };
  match((source) => exact.get(source));
  match((source) => loose.get(looseHeader(source)));
  match((source) => unmarked.get(looseHeader(source)));
  return out;
}

/**
 * The file's headers as a request naming this mapping must spell them: a column
 * the mapping reads goes under the mapping's own source header, because the
 * server looks a source up by its exact spelling. Every other header is kept.
 */
export function savedMappingRequestHeaders(m: SavedMapping, headers: string[]): string[] {
  const out = [...headers];
  for (const [source, idx] of matchSourceHeaders(m, headers)) out[idx] = source;
  return out;
}

/** What a mapping finds of its source columns in one file. */
export interface SavedMappingCoverage {
  /** The source headers it reads and the file lacks. */
  missing: string[];
  /** The target fields left with no source at all. */
  lostTargets: Set<string>;
  /** False when it reads columns and the file has none of them. */
  readsFile: boolean;
}

/**
 * Compare a mapping's source headers with the file's. An entry whose targets are
 * all in `filled` (fields the import fills itself) needs no column. A `join`
 * loses its target only when every column it lists is missing, and a compound
 * field only when each of its mapped parts is lost.
 */
export function savedMappingCoverage(
  m: SavedMapping,
  headers: string[],
  filled: ReadonlySet<string> = new Set(),
): SavedMappingCoverage {
  const columns = matchSourceHeaders(m, headers);
  const missing = new Set<string>();
  // By target path: the server writes in entry order, so the last entry decides.
  const lost = new Map<string, boolean>();
  let reads = 0;
  let found = 0;
  for (const e of m.fieldMapping ?? []) {
    const targets = (Array.isArray(e.target) ? e.target : [e.target]).map(String);
    if (targets.every((target) => filled.has(target))) continue;
    const sources = savedMappingEntrySources(e);
    const absent = sources.filter((source) => !columns.has(source));
    absent.forEach((source) => missing.add(source));
    reads += sources.length;
    found += sources.length - absent.length;
    targets.forEach((target) => lost.set(target, sources.length > 0 && absent.length === sources.length));
  }
  const byField = new Map<string, boolean>();
  for (const [target, isLost] of lost) {
    const [field] = target.split('.');
    byField.set(field, isLost && (byField.get(field) ?? true));
  }
  return {
    missing: [...missing],
    lostTargets: new Set([...byField].filter(([, isLost]) => isLost).map(([field]) => field)),
    readsFile: reads === 0 || found > 0,
  };
}

/**
 * Best-effort index map (CSV column index → target field) for the PREVIEW only
 * — single-source rename entries whose source header is present in the file.
 * Multi-source (join) and constant entries have no single source column and
 * are omitted from the preview grid (the summary table names them instead).
 */
export function savedMappingToDisplayIndexMap(
  m: SavedMapping,
  headers: string[],
): Record<number, string> {
  const columns = matchSourceHeaders(m, headers);
  const out: Record<number, string> = {};
  for (const e of m.fieldMapping ?? []) {
    if (Array.isArray(e.source) || Array.isArray(e.target)) continue; // join / split
    if (e.transform === 'constant') continue; // no source column
    const idx = columns.get(String(e.source));
    if (idx !== undefined) out[idx] = String(e.target);
  }
  return out;
}
