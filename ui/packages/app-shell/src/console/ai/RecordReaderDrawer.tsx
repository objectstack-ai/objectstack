// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The body reader of the `ai:chat` page: a record an answer cites (or links)
 * opens in a drawer on the right that shows the record's BODY alone — the
 * long-text field it is read for — and, for a citation, scrolls to the cited
 * passage and marks it. The conversation stays where it is beside it.
 *
 * - **Which field is the body.** The record's long-text fields (`markdown`,
 *   `html`, `richtext`, `textarea`), in the object's field order. With a quote,
 *   the first one that holds the quote; without one, the first that has text,
 *   a `markdown` / `html` / `richtext` field before a `textarea`.
 * - **How the passage is found.** By reading, not by source: the drawn text of
 *   the body's blocks (paragraphs, list items, cells, headings) and the quote
 *   are both read as their letters and digits only, so markdown markup
 *   (`**第五条**`), entities and line breaks do not stop a match. The blocks
 *   the quote spans are marked and the first is scrolled to the middle. A quote
 *   that is not found as a whole is looked for by its first 24 letters and
 *   digits; not found either, the body opens at its top with a notice.
 * - **What it reads.** One `findOne` and the object's schema through the
 *   console's adapter, as the signed-in user: the same reads the record page
 *   makes, so a field the user may not read is not drawn.
 *
 * Nothing here verifies a citation: what the chip carries was verified when
 * the answer was produced (ADR-0160 D9).
 */

import * as React from 'react';
import { ExternalLink, FileText } from 'lucide-react';
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@object-ui/components';
import { HtmlCellRenderer, MarkdownCellRenderer } from '@object-ui/fields';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAdapter } from '@object-ui/react';
import { useLocation } from 'react-router-dom';
import { bodyReadingsOf, declaredBodyFields, relatedOfPacks, locateQuote, pickBodyField, readingOf, readPacks, RecordReaderContext, type BodyType, type LocatedQuote, type ReaderPack, type RecordReaderApi, type RecordReaderTarget } from './recordReader.js';

/** The record's title, as the console names a record: its display field, else a usual name field. */
function titleOf(schema: unknown, record: Record<string, unknown>): string {
  const s = (schema ?? {}) as { titleFormat?: unknown; nameField?: unknown; displayNameField?: unknown };
  for (const key of [s.displayNameField, s.nameField, 'display_name', 'name', 'title']) {
    const v = typeof key === 'string' ? record[key] : undefined;
    if (typeof v === 'string' && v.trim()) return v;
  }
  return String(record.id ?? '');
}

/** The attribute a marked block carries. */
const MARK_ATTR = 'data-record-reader-mark';
/** The passage the click opened at. */
const MARK_CLASSES = ['rounded-sm', 'bg-yellow-200/70', 'dark:bg-yellow-500/30', 'ring-4', 'ring-yellow-200/70', 'dark:ring-yellow-500/30'];
/** The answer's other passages of the record: the same colour, lighter, so the cited places read at a glance. */
const SIBLING_MARK_CLASSES = ['rounded-sm', 'bg-yellow-200/30', 'dark:bg-yellow-500/15'];

/** How long the reader waits for the body to be drawn before it settles. */
const SETTLE_MS = 4000;

/** Where the reader's dragged width is remembered, per browser. */
const READER_WIDTH_KEY = 'objectstack:record-reader-width';
const READER_MIN_WIDTH = 360;

function readStoredWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(READER_WIDTH_KEY);
    const n = raw ? Number.parseInt(raw, 10) : NaN;
    return Number.isFinite(n) && n >= READER_MIN_WIDTH ? n : null;
  } catch {
    return null;
  }
}

/** The widest the reader may be: most of the window, so the conversation stays in reach. */
function maxReaderWidth(): number {
  return Math.max(READER_MIN_WIDTH, Math.round(window.innerWidth * 0.85));
}

/**
 * The reader's width: dragged on its inner edge, remembered across visits;
 * `null` until the reader is dragged (the sheet's own width applies).
 * A double click on the edge goes back to that width.
 */
function useReaderWidth(side: 'left' | 'right') {
  const [width, setWidth] = React.useState<number | null>(() => (typeof window === 'undefined' ? null : readStoredWidth()));
  // The drag in progress, ended on unmount too, so no listener or body style outlives the reader.
  const endDrag = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => endDrag.current?.(), []);
  const onPointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const handle = e.currentTarget;
      const sheet = (handle.parentElement as HTMLElement | null) ?? null;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startWidth = sheet?.getBoundingClientRect().width ?? width ?? 576;
      let latest = startWidth;
      let moved = false;
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      try {
        handle.setPointerCapture(pointerId);
      } catch {
        // A pointer that cannot be captured still drags through the window listeners.
      }
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const delta = side === 'right' ? startX - ev.clientX : ev.clientX - startX;
        if (Math.abs(delta) >= 2) moved = true;
        latest = Math.min(maxReaderWidth(), Math.max(READER_MIN_WIDTH, Math.round(startWidth + delta)));
        if (moved) setWidth(latest);
      };
      const finish = (keep: boolean) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        endDrag.current = null;
        // A plain click on the edge changes nothing and remembers nothing.
        if (!keep || !moved) return;
        try {
          window.localStorage.setItem(READER_WIDTH_KEY, String(latest));
        } catch {
          // Private mode or a full store: the width lasts until the page reloads.
        }
      };
      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) finish(true);
      };
      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) finish(false);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      endDrag.current = () => finish(false);
    },
    [side, width],
  );
  const onDoubleClick = React.useCallback(() => {
    setWidth(null);
    try {
      window.localStorage.removeItem(READER_WIDTH_KEY);
    } catch {
      // Nothing remembered to forget.
    }
  }, []);
  return { width, onPointerDown, onDoubleClick };
}

type Loaded =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; title: string; objectLabel?: string; field?: { name: string; type: BodyType; label?: string }; value?: string };

/** One record's read: what the body is picked from on every click. */
type RecordRead =
  | { key: string; state: 'ready'; record: Record<string, unknown>; schema: unknown; packs: ReaderPack[] }
  | { key: string; state: 'failed' };

/** A record's text the answers' quotes are looked up in: its body (`own`) or a row read with it. */
interface HeldText {
  object: string;
  id: string;
  /** The linked record it was read with (`object:id`): its own body, or a row of it. */
  parent: string;
  own: boolean;
  readings: string[];
  /** The readings of its name fields (an attachment's label and title): how an answer line names it. */
  names: string[];
}

/** The fields a record is named by, as far as an answer line names one. */
const NAME_FIELDS = ['display_name', 'title', 'label', 'name'];

/** The readings of `row`'s name fields, two letters or digits or more. */
function namesOf(row: Record<string, unknown> | null | undefined): string[] {
  return NAME_FIELDS.map((f) => row?.[f])
    .filter((v): v is string => typeof v === 'string')
    .map((v) => readingOf(v))
    .filter((r) => r.length >= 2);
}

/** Whether `context` spells `name` as a whole: 「附件1」 is not named by 「附件10」. */
function namesIn(context: string, name: string): boolean {
  if (!/\p{N}$/u.test(name)) return context.includes(name);
  for (let at = context.indexOf(name); at >= 0; at = context.indexOf(name, at + 1)) {
    if (!/\p{N}/u.test(context.charAt(at + name.length))) return true;
  }
  return false;
}

/** The longest run `a` and `b` share. */
function sharedRun(a: string, b: string): number {
  let best = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      let k = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
      if (k > best) best = k;
    }
  }
  return best;
}

/** How much of the text just before a passage the label is read against: a heading or clause number sits there. */
const LABEL_WINDOW = 200;

/** At most this many rows of one related list are read for a record. */
const RELATED_ROWS_READ = 50;

/**
 * The texts of `object`/`id`, read as the signed-in user: its body (the field
 * its packs declare, then its long-text fields), and the rows its packs read
 * with it (`related`), each the text of its own record.
 */
async function readHeldTexts(
  adapter: {
    findOne?: (object: string, id: string) => Promise<unknown>;
    find?: (object: string, params: Record<string, unknown>) => Promise<unknown>;
    getObjectSchema?: (object: string) => Promise<unknown>;
  },
  object: string,
  id: string,
): Promise<HeldText[]> {
  const [record, schema, packs] = await Promise.all([
    adapter.findOne!(object, id),
    adapter.getObjectSchema ? adapter.getObjectSchema(object).catch(() => null) : Promise.resolve(null),
    readPacks(adapter),
  ]);
  const held: HeldText[] = [
    {
      object,
      id,
      parent: `${object}:${id}`,
      own: true,
      readings: bodyReadingsOf(schema, (record ?? {}) as Record<string, unknown>, declaredBodyFields(packs, object)),
      names: namesOf(record as Record<string, unknown> | null),
    },
  ];
  if (!adapter.find) return held;
  const lists = await Promise.all(
    relatedOfPacks(packs, object).map(async (rel) => {
      try {
        const res = (await adapter.find!(rel.object, {
          $filter: { [rel.field]: id },
          $top: Math.min(rel.limit ?? RELATED_ROWS_READ, RELATED_ROWS_READ),
        })) as unknown;
        const rows = Array.isArray(res) ? res : ((res as { data?: unknown } | null)?.data ?? []);
        return (Array.isArray(rows) ? rows : []).flatMap((row: Record<string, unknown>) => {
          if (row?.id == null) return [];
          const names = rel.fields ?? Object.keys(row);
          const readings = names
            .map((n) => row[n])
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => readingOf(v.replace(/<[^>]*>/g, ' ')));
          return readings.length > 0 ? [{ object: rel.object, id: String(row.id), parent: `${object}:${id}`, own: false, readings, names: namesOf(row) }] : [];
        });
      } catch {
        // A list the user cannot read holds nothing.
        return [];
      }
    }),
  );
  return [...held, ...lists.flat()];
}

/**
 * The reader's host: provides {@link RecordReaderContext} to the chat below
 * it and draws the drawer.
 */
export function RecordReaderHost({
  children,
  side = 'right',
}: {
  children: React.ReactNode;
  /**
   * The edge the reader opens from: `right` beside a full-page conversation
   * (the `ai:chat` page), `left` where the assistant's drawer already holds
   * the right edge, so the body opens over the page, facing the conversation.
   */
  side?: 'left' | 'right';
}) {
  const { t } = useObjectTranslation();
  const adapter = useAdapter() as unknown as {
    findOne?: (object: string, id: string) => Promise<unknown>;
    find?: (object: string, params: Record<string, unknown>) => Promise<unknown>;
    getObjectSchema?: (object: string) => Promise<unknown>;
  } | null;
  const [target, setTarget] = React.useState<(RecordReaderTarget & { openFull: () => void; seq: number }) | null>(null);
  const [read, setRead] = React.useState<RecordRead | null>(null);
  // The click (`seq`) whose passage could not be found; the notice shows for that click only.
  const [missedSeq, setMissedSeq] = React.useState(-1);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const seqRef = React.useRef(0);
  const resize = useReaderWidth(side);

  // The reader belongs to the page it was opened on: moving to another page
  // (a menu entry, a record link, Back) closes it, so it never lies over a
  // page it was not opened for. The query string is not a move: the chat page
  // writes its own (`?c=`) as a conversation starts.
  const { pathname } = useLocation();
  const openedOn = React.useRef(pathname);
  React.useEffect(() => {
    if (openedOn.current === pathname) return;
    openedOn.current = pathname;
    setTarget(null);
  }, [pathname]);

  // The answers' lookups read records through the adapter of the moment; the
  // api itself stays the same object, so an answer drawn again keeps what it found.
  const adapterRef = React.useRef(adapter);
  React.useLayoutEffect(() => {
    adapterRef.current = adapter;
  }, [adapter]);
  // The texts of the records the answers link to, read once per adapter: each
  // record's body, then the rows its context packs read with it (`related`,
  // an attachment's text), each under the record that holds it.
  const textsRead = React.useRef(new WeakMap<object, Map<string, Promise<HeldText[]>>>());
  const textsOf = React.useCallback((object: string, id: string): Promise<HeldText[]> => {
    const current = adapterRef.current;
    if (!current?.findOne) return Promise.resolve([]);
    let byRecord = textsRead.current.get(current);
    if (!byRecord) {
      byRecord = new Map();
      textsRead.current.set(current, byRecord);
    }
    const cache = byRecord;
    const key = `${object}:${id}`;
    let read = cache.get(key);
    if (!read) {
      read = readHeldTexts(current, object, id).catch(() => {
        cache.delete(key);
        return [];
      });
      cache.set(key, read);
    }
    return read;
  }, []);
  const api = React.useMemo<RecordReaderApi>(
    () => ({
      open(next, openFull) {
        seqRef.current += 1;
        const seq = seqRef.current;
        const reading = next.quote ? readingOf(next.quote.replace(/<[^>]*>/g, ' ')) : '';
        if (!reading) {
          setTarget({ ...next, openFull, seq });
          return;
        }
        // A passage cited to a record whose body does not hold it, but one of
        // the rows its packs read with it does (an attachment), opens that row.
        void textsOf(next.objectName, next.recordId).then((held) => {
          if (seqRef.current !== seq) return;
          const holds = (h: HeldText) => h.readings.some((body) => body.includes(reading));
          const own = held.find((h) => h.own);
          const row = own && !holds(own) ? held.find((h) => !h.own && holds(h)) : undefined;
          setTarget(row ? { ...next, objectName: row.object, recordId: row.id, openFull, seq } : { ...next, openFull, seq });
        });
      },
      async locateQuotes(records, quotes, lines) {
        if (records.length === 0 || quotes.length === 0) return [];
        const texts = await Promise.all(records.map((r) => textsOf(r.object, r.id)));
        // A linked record's own body first, then the rows read with it.
        const ordered = [...texts.map((t) => t.filter((h) => h.own)), ...texts.map((t) => t.filter((h) => !h.own))].flat();
        const holds = (h: HeldText, reading: string) => h.readings.some((body) => body.includes(reading));
        const found: LocatedQuote[] = [];
        quotes.forEach((quote, i) => {
          const reading = readingOf(quote);
          if (!reading) return;
          const holders = ordered.filter((h) => holds(h, reading));
          if (holders.length === 0) return;
          // Two places can hold the same words (a group policy and the
          // subsidiary's copy of it; two forms sharing field labels). The one
          // the answer's line, or the heading above it, names wins; then the
          // one whose text just before the passage reads like the line's own
          // label (the clause number or heading written outside the quote);
          // then the one holding more of the line's quotes. Still tied across
          // two linked records, the passage is not linked: opening the wrong
          // copy is worse than not opening one.
          const context = lines?.[i] ?? '';
          const contextReading = readingOf(context);
          const label = readingOf(context.replace(/[“「『"][^”」』"]*[”」』"]/g, ' ')).slice(-60);
          const lineQuotes = quotes.filter((_q, j) => (lines?.[j] ?? '') === context && context !== '').map(readingOf);
          const labelScore = (h: HeldText): number => {
            if (label.length < 2) return 0;
            let best = 0;
            for (const body of h.readings) {
              const at = body.indexOf(reading);
              if (at < 0) continue;
              const run = sharedRun(label, body.slice(Math.max(0, at - LABEL_WINDOW), at));
              if (run > best) best = run;
            }
            return best >= 2 ? best : 0;
          };
          const score = (h: HeldText) =>
            (h.names.some((n) => namesIn(contextReading, n)) ? 100000 : 0) + labelScore(h) * 100 + lineQuotes.filter((q) => holds(h, q)).length;
          const scored = holders.map((h) => ({ h, s: score(h) }));
          const top = Math.max(...scored.map((x) => x.s));
          const best = scored.filter((x) => x.s === top).map((x) => x.h);
          if (new Set(best.map((h) => h.parent)).size > 1) return;
          // Within one linked record, its own body before its rows.
          const pick = best.find((h) => h.own) ?? best[0];
          found.push({ object: pick.object, id: pick.id, quote });
        });
        return found;
      },
    }),
    [textsOf],
  );

  // Read the record, its schema and the packs whenever another record is opened.
  const recordKey = target ? `${target.objectName}:${target.recordId}` : '';
  React.useEffect(() => {
    if (!target || !adapter?.findOne) return;
    let live = true;
    const key = recordKey;
    (async () => {
      try {
        const [record, schema, packs] = await Promise.all([
          adapter.findOne!(target.objectName, target.recordId),
          adapter.getObjectSchema ? adapter.getObjectSchema(target.objectName).catch(() => null) : Promise.resolve(null),
          readPacks(adapter),
        ]);
        if (live) setRead({ key, state: 'ready', record: (record ?? {}) as Record<string, unknown>, schema, packs });
      } catch {
        if (live) setRead({ key, state: 'failed' });
      }
    })();
    return () => {
      live = false;
    };
    // A new click on the same record keeps the read; the body is picked again below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordKey, adapter]);

  // The body for THIS click: a later citation of the same record may sit in
  // another field. A read of another record is never drawn under this one.
  const loaded = React.useMemo<Loaded>(() => {
    if (!target || !read || read.key !== recordKey) return { state: 'loading' };
    if (read.state === 'failed') return { state: 'failed' };
    const field = pickBodyField(read.schema, read.record, target.quote, declaredBodyFields(read.packs, target.objectName, target.context));
    const objectLabel = (read.schema as { label?: unknown } | null)?.label;
    return {
      state: 'ready',
      title: titleOf(read.schema, read.record),
      ...(typeof objectLabel === 'string' ? { objectLabel } : {}),
      ...(field ? { field, value: read.record[field.name] as string } : {}),
    };
  }, [read, recordKey, target]);

  // Locate the passage once the body is drawn; again on every click.
  const seq = target?.seq ?? 0;
  React.useEffect(() => {
    if (!target || loaded.state !== 'ready' || !loaded.field) return;
    const quote = target.quote;
    const root = bodyRef.current;
    if (!root) return;
    for (const el of Array.from(root.querySelectorAll<HTMLElement>(`[${MARK_ATTR}]`))) {
      el.removeAttribute(MARK_ATTR);
      el.classList.remove(...MARK_CLASSES, ...SIBLING_MARK_CLASSES);
    }
    const siblings = target.siblingQuotes ?? [];
    if (!quote) {
      // Opened as the record (a 出处 link): from its top, with the answer's
      // cited passages of it marked lightly, so they read at a glance.
      root.scrollTop = 0;
      if (siblings.length === 0) return;
    }
    let done = false;
    const tryLocate = (): boolean => {
      if (!quote) {
        let marked = false;
        for (const other of siblings) {
          for (const el of locateQuote(root, other) ?? []) {
            el.setAttribute(MARK_ATTR, 'sibling');
            el.classList.add(...SIBLING_MARK_CLASSES);
            marked = true;
          }
        }
        return marked;
      }
      const hit = locateQuote(root, quote);
      if (!hit) return false;
      // The other passages first, so the clicked one's stronger mark wins where they share a block.
      for (const other of siblings) {
        for (const el of locateQuote(root, other) ?? []) {
          if (hit.includes(el)) continue;
          el.setAttribute(MARK_ATTR, 'sibling');
          el.classList.add(...SIBLING_MARK_CLASSES);
        }
      }
      for (const el of hit) {
        el.setAttribute(MARK_ATTR, 'active');
        el.classList.add(...MARK_CLASSES);
      }
      // Scrolled to, not jumped to, so the reader sees where the passage sits;
      // a reader who asked the system for less motion gets the jump.
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      hit[0].scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      return true;
    };
    if (tryLocate()) return;
    const observer = new MutationObserver(() => {
      if (!done && tryLocate()) {
        done = true;
        observer.disconnect();
      }
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      // Only a clicked passage that cannot be found is said; a record opened whole has nothing to miss.
      if (!done && quote) setMissedSeq(target.seq);
    }, SETTLE_MS);
    return () => {
      done = true;
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [seq, loaded, target]);

  const open = target !== null;
  return (
    <RecordReaderContext.Provider value={api}>
      {children}
      <Sheet open={open} onOpenChange={(next) => (next ? undefined : setTarget(null))} modal={false}>
        <SheetContent
          side={side}
          className="flex w-full flex-col gap-0 p-0 sm:max-w-xl"
          data-testid="record-reader"
          hideOverlay
          onInteractOutside={(e) => e.preventDefault()}
          style={
            resize.width != null && typeof window !== 'undefined' && window.innerWidth >= 640
              ? { width: Math.min(resize.width, maxReaderWidth()), maxWidth: 'none' }
              : undefined
          }
        >
          {/* The inner edge drags the reader wider or narrower; a double click restores its width. */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t('chatbot.recordReader.resize', { defaultValue: 'Drag to resize; double-click to reset' })}
            title={t('chatbot.recordReader.resize', { defaultValue: 'Drag to resize; double-click to reset' })}
            data-testid="record-reader-resize"
            onPointerDown={resize.onPointerDown}
            onDoubleClick={resize.onDoubleClick}
            className={
              'absolute inset-y-0 z-10 hidden w-1.5 cursor-col-resize touch-none transition-colors hover:bg-primary/30 active:bg-primary/40 sm:block '
              + (side === 'right' ? '-left-0.5' : '-right-0.5')
            }
          />
          <SheetHeader className="border-b px-5 py-3 pr-12 text-left">
            <SheetTitle className="flex items-center gap-2 text-base">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{loaded.state === 'ready' ? loaded.title : t('common.loading', { defaultValue: 'Loading…' })}</span>
            </SheetTitle>
            <SheetDescription className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate">
                {loaded.state === 'ready'
                  ? [loaded.objectLabel, loaded.field?.label ?? t('chatbot.recordReader.body', { defaultValue: 'Body' })].filter(Boolean).join(' · ')
                  : ''}
              </span>
              {target ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 shrink-0 gap-1 px-2 text-xs"
                  onClick={() => target.openFull()}
                  data-testid="record-reader-open-full"
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  {t('chatbot.recordReader.openFull', { defaultValue: 'Open full record' })}
                </Button>
              ) : null}
            </SheetDescription>
          </SheetHeader>
          {target && missedSeq === target.seq ? (
            <div className="border-b bg-muted/40 px-5 py-2 text-xs text-muted-foreground" role="status">
              {t('chatbot.recordReader.notLocated', { defaultValue: 'The cited passage was not found in this text.' })}
            </div>
          ) : null}
          <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4" data-testid="record-reader-body">
            {loaded.state === 'loading' ? (
              <p className="text-sm text-muted-foreground">{t('common.loading', { defaultValue: 'Loading…' })}</p>
            ) : loaded.state === 'failed' || !loaded.field || loaded.value === undefined ? (
              <p className="text-sm text-muted-foreground">{t('chatbot.recordReader.noBody', { defaultValue: 'This record has no body text to show.' })}</p>
            ) : loaded.field.type === 'markdown' ? (
              <MarkdownCellRenderer value={loaded.value} field={{ name: loaded.field.name, type: 'markdown' } as never} />
            ) : loaded.field.type === 'textarea' ? (
              <div className="whitespace-pre-wrap text-sm leading-relaxed">
                {loaded.value.split(/\n{2,}/).map((para, i) => (
                  <p key={i} className="mb-3">{para}</p>
                ))}
              </div>
            ) : (
              <HtmlCellRenderer value={loaded.value} field={{ name: loaded.field.name, type: loaded.field.type } as never} />
            )}
          </div>
        </SheetContent>
      </Sheet>
    </RecordReaderContext.Provider>
  );
}
