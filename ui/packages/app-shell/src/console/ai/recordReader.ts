// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The body reader's model, apart from its drawer (`RecordReaderDrawer.tsx`):
 * what a chat host opens it with, how it picks the body field, and how it
 * finds a passage in the drawn body. See the drawer for the behaviour.
 */

import * as React from 'react';

/** What the reader opens: a record, and the passage of it to open at. */
export interface RecordReaderTarget {
  objectName: string;
  recordId: string;
  anchor?: string;
  quote?: string;
  /** The answer's other passages of the same record: marked too, more lightly. */
  siblingQuotes?: string[];
  /** The context pack the citation was read through, when it names one (ADR-0160 D9). */
  context?: string;
}

/** A passage found in a record's body (ADR-0160 D9's citation shape). */
export interface LocatedQuote {
  object: string;
  id: string;
  quote: string;
}

/** The reader a chat host offers its answers (`ChatPane`'s record opener reads it). */
export interface RecordReaderApi {
  /** Open the record in the reader; `openFull` opens it as its full page (a new tab). */
  open(target: RecordReaderTarget, openFull: () => void): void;
  /**
   * The passages of `quotes` the records `records` hold (their bodies, then
   * the rows their packs read with them), read as the signed-in user. Where
   * several hold a quote, the one its answer line (`lines[i]`) names, or that
   * holds more of that line's quotes, is cited. A record that cannot be read
   * holds nothing.
   */
  locateQuotes(
    records: ReadonlyArray<{ object: string; id: string }>,
    quotes: readonly string[],
    lines?: readonly string[],
  ): Promise<LocatedQuote[]>;
}

export const RecordReaderContext = React.createContext<RecordReaderApi | null>(null);

/** The nearest body reader, or `null` where records open as pages. */
export function useRecordReader(): RecordReaderApi | null {
  return React.useContext(RecordReaderContext);
}

const BODY_TYPES = ['markdown', 'html', 'richtext', 'textarea'] as const;
export type BodyType = (typeof BODY_TYPES)[number];

/** A text's letters and digits of every script, lowercased: how a passage is matched. */
export function readingOf(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** The long-text fields of a schema, in its field order. */
function bodyFieldsOf(schema: unknown): Array<{ name: string; type: BodyType; label?: string }> {
  const fields = (schema as { fields?: unknown } | null)?.fields;
  const out: Array<{ name: string; type: BodyType; label?: string }> = [];
  if (!fields || typeof fields !== 'object') return out;
  const entries = Array.isArray(fields)
    ? (fields as Array<Record<string, unknown>>).map((f) => [String(f.name ?? ''), f] as const)
    : Object.entries(fields as Record<string, Record<string, unknown>>);
  for (const [name, def] of entries) {
    const type = def?.type;
    if (name && typeof type === 'string' && (BODY_TYPES as readonly string[]).includes(type)) {
      out.push({ name, type: type as BodyType, label: typeof def.label === 'string' ? def.label : undefined });
    }
  }
  return out;
}

/**
 * The field the reader draws for `record`, given the quote it opens at.
 *
 * The body a context pack declares for the object comes first (`body.field`,
 * ADR-0160 D1): it is the field the citation was verified against. The
 * declared fields are tried in order (the citation's own pack first) and the
 * first that holds the quote, or, with no quote, the first that has text, is
 * the body. With no pack, or none that applies, the record's long-text fields
 * are read instead: with a quote, the first that holds it; without one, the
 * first that has text, a `markdown` / `html` / `richtext` field before a
 * `textarea`.
 */
export function pickBodyField(
  schema: unknown,
  record: Record<string, unknown>,
  quote: string | undefined,
  declared: readonly string[] = [],
): { name: string; type: BodyType; label?: string } | undefined {
  const hasText = (name: string) => typeof record[name] === 'string' && (record[name] as string).trim().length > 0;
  const candidates = bodyFieldsOf(schema).filter((f) => hasText(f.name));
  if (candidates.length === 0) {
    // The schema could not be read: a declared body the record holds is still the body.
    const name = declared.find(hasText);
    return name ? { name, type: 'markdown' } : undefined;
  }
  const q = quote ? readingOf(quote.replace(/<[^>]*>/g, ' ')) : '';
  const readOf = (name: string) => readingOf((record[name] as string).replace(/<[^>]*>/g, ' '));
  const holds = (f: { name: string }) => !q || readOf(f.name).includes(q);
  for (const name of declared) {
    const f = candidates.find((c) => c.name === name);
    if (f && holds(f)) return f;
  }
  if (q) {
    const holding = candidates.find((f) => readOf(f.name).includes(q));
    if (holding) return holding;
  }
  return candidates.find((f) => f.type !== 'textarea') ?? candidates[0];
}

/**
 * The readings of the text the reader could draw for `record`: the bodies its
 * packs declare, then its long-text fields (the fields {@link pickBodyField}
 * picks from).
 */
export function bodyReadingsOf(schema: unknown, record: Record<string, unknown>, declared: readonly string[] = []): string[] {
  const names = [...declared, ...bodyFieldsOf(schema).map((f) => f.name)];
  const out: string[] = [];
  for (const name of new Set(names)) {
    const value = record[name];
    if (typeof value === 'string' && value.trim()) out.push(readingOf(value.replace(/<[^>]*>/g, ' ')));
  }
  return out;
}

/** A context pack, as far as the reader reads it. */
export interface ReaderPack {
  name?: string;
  object?: string;
  body?: { field?: string };
  /** The rows the pack reads with the record (ADR-0160 D1 `related`): an attachment's text, say. */
  related?: Array<{ object?: string; field?: string; fields?: string[]; limit?: number }>;
}

/** The related rows the packs for `objectName` read with a record of it, each spec once. */
export function relatedOfPacks(
  packs: readonly ReaderPack[],
  objectName: string,
): Array<{ object: string; field: string; fields?: string[]; limit?: number }> {
  const out: Array<{ object: string; field: string; fields?: string[]; limit?: number }> = [];
  const seen = new Set<string>();
  for (const pack of packs) {
    if (pack.object !== objectName || !Array.isArray(pack.related)) continue;
    for (const r of pack.related) {
      if (typeof r?.object !== 'string' || typeof r.field !== 'string') continue;
      const key = `${r.object}.${r.field}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ object: r.object, field: r.field, ...(Array.isArray(r.fields) ? { fields: r.fields } : {}), ...(typeof r.limit === 'number' ? { limit: r.limit } : {}) });
    }
  }
  return out;
}

/** The packs read so far, per console client: a sign-in as someone else or another environment gets its own read. */
const packsRead = new WeakMap<object, Promise<ReaderPack[]>>();

/**
 * The context packs this user is served (`GET /meta/ai_context`), read once
 * per page load through the console's client. A read that fails is no pack:
 * the reader then picks the body from the record's fields.
 */
export function readPacks(adapter: unknown): Promise<ReaderPack[]> {
  const client = (adapter as { getClient?: () => { meta?: { getItems?: (t: string) => Promise<{ items?: unknown }> } } } | null)
    ?.getClient?.();
  const getItems = client?.meta?.getItems;
  if (!client || typeof getItems !== 'function') return Promise.resolve([]);
  let read = packsRead.get(client);
  if (!read) {
    read = getItems.call(client.meta, 'ai_context').then(
      (r) => (Array.isArray(r?.items) ? (r!.items as ReaderPack[]) : []),
      () => {
        packsRead.delete(client);
        return [];
      },
    );
    packsRead.set(client, read);
  }
  return read;
}

/** Whether a citation's `context` names this pack (a packaged pack is cited as `NS-NAME`). */
function namesPack(context: string | undefined, pack: ReaderPack): boolean {
  return !!context && !!pack.name && (context === pack.name || context.endsWith(`-${pack.name}`));
}

/** The body fields the packs declare for `objectName`, the citation's own pack first. */
export function declaredBodyFields(packs: readonly ReaderPack[], objectName: string, context?: string): string[] {
  const own = packs.filter((p) => p.object === objectName && typeof p.body?.field === 'string');
  own.sort((a, b) => Number(namesPack(context, b)) - Number(namesPack(context, a)));
  return [...new Set(own.map((p) => p.body!.field!))];
}

const BLOCK_SELECTOR = 'p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, pre, dd, dt';

/** The drawn blocks of `root` that hold text, innermost only, in document order. */
function textBlocksOf(root: HTMLElement): HTMLElement[] {
  const all = Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR));
  return all.filter((el) => !all.some((other) => other !== el && el.contains(other)));
}

/** The blocks a quote spans in `root`, or `undefined` when it is not drawn there. */
export function locateQuote(root: HTMLElement, quote: string): HTMLElement[] | undefined {
  const blocks = textBlocksOf(root);
  if (blocks.length === 0) return undefined;
  const starts: number[] = [];
  let joined = '';
  for (const b of blocks) {
    starts.push(joined.length);
    joined += readingOf(b.textContent ?? '');
  }
  const whole = readingOf(quote.replace(/<[^>]*>/g, ' '));
  const tries = whole.length > 24 ? [whole, whole.slice(0, 24)] : [whole];
  for (const q of tries) {
    if (!q) continue;
    const at = joined.indexOf(q);
    if (at < 0) continue;
    const end = at + q.length;
    const hit: HTMLElement[] = [];
    blocks.forEach((b, i) => {
      const s = starts[i];
      const e = i + 1 < starts.length ? starts[i + 1] : joined.length;
      if (e > at && s < end) hit.push(b);
    });
    if (hit.length > 0) return hit;
  }
  return undefined;
}

