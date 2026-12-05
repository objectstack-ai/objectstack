/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An answer whose verified record citations (ADR-0160 D9) are its own quoted
 * text: each cited passage the answer already quotes becomes clickable where
 * it stands, and opens its record at that passage through the host's
 * `onOpenRecord`, so the answer does not repeat its quotes in a second list.
 *
 * - **Where a passage is found.** In the drawn answer, by reading: the text of
 *   the answer's blocks (list items, paragraphs, quotes, cells) and the quote
 *   are both read as their letters and digits only, so the answer's quotation
 *   marks, a `第十条：` lead-in or markdown emphasis do not stop a match. The
 *   innermost block holding the quote is the one made clickable; the quote's
 *   own characters are underlined with the CSS Custom Highlight API, so the
 *   drawn answer's DOM is never restructured.
 * - **Excerpts.** The answer usually quotes an excerpt of the cited passage
 *   inside quotation marks; an excerpt of six letters or digits or more that
 *   the passage holds marks the excerpt. An ellipsis, or the `｜` of a table
 *   row the answer quotes, splits an excerpt into pieces that each must be in
 *   the passage. The block quoting the most of a passage is the one marked.
 * - **Passages the turn did not cite.** The model does not always hand over
 *   every passage it quotes. Where the host looks passages up
 *   (`locateQuotes`), the answer's quoted pieces no citation covers are
 *   looked up in the records the answer links to (its 出处), read as the
 *   signed-in user; a piece one of them holds is a citation of that record,
 *   marked like the rest. A record link in the answer opens its record with
 *   every passage of it the answer cites.
 * - **What is left.** A citation the answer does not quote is listed as a
 *   chip under the answer ({@link RecordCitations}), or, where the host draws
 *   no list (`listLeftover: false`), nowhere in the answer: opening its record
 *   in the host's reader still marks it.
 * - **When.** Once the answer has stopped streaming, and again whenever its
 *   drawn text changes.
 *
 * Nothing here verifies the turn's own citations again: the list was
 * verified when the answer was produced.
 */
import * as React from 'react';
import type { RecordCitationParsed } from '@objectstack/spec/ai';
import { RecordCitations, type RecordCitationTarget } from './RecordCitations';
import {
  linkedRecordsOf,
  proseOf,
  quoteReading,
  quotedExcerptsOf,
  quotedPiecesOf,
  readingOf,
  siblingQuotesOf,
} from './citationQuotes';
import type { LocateQuotes } from './chat/types';
import { RecordLinkContext, type RecordLinkTarget } from './recordLink';

const BLOCK_SELECTOR = 'li, p, blockquote, td, th, dd, h1, h2, h3, h4, h5, h6';
const CITED_ATTR = 'data-cited-passage';
const CITED_CLASSES = ['cursor-pointer', 'rounded-sm', 'transition-colors', 'hover:bg-muted/60'];
const HIGHLIGHT_NAME = 'record-cited-passage';
const HIGHLIGHT_STYLE_ID = 'record-cited-passage-style';

/** The one stylesheet rule the highlight needs (a highlight cannot be styled by a class). */
function ensureHighlightStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(HIGHLIGHT_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = HIGHLIGHT_STYLE_ID;
  style.textContent =
    `::highlight(${HIGHLIGHT_NAME}) { text-decoration: underline dotted; text-decoration-color: hsl(var(--primary)); text-underline-offset: 4px; text-decoration-thickness: 1.5px; }`;
  document.head.appendChild(style);
}

/** The highlight registry, where the browser has one. */
function highlights(): { get(n: string): unknown; set(n: string, h: unknown): void; delete(n: string): void } | undefined {
  const css = (globalThis as { CSS?: { highlights?: unknown } }).CSS;
  return (css?.highlights as ReturnType<typeof highlights>) ?? undefined;
}

/** The range of `block`'s text that spells `quote`'s reading, or `undefined`. */
function rangeOf(block: HTMLElement, reading: string): Range | undefined {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const map: Array<{ node: Text; offset: number }> = [];
  let joined = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text;
    const data = text.data;
    for (let i = 0; i < data.length; ) {
      const cp = data.codePointAt(i)!;
      const ch = String.fromCodePoint(cp);
      const r = readingOf(ch);
      for (const c of r) {
        joined += c;
        map.push({ node: text, offset: i });
      }
      i += ch.length;
    }
  }
  const at = joined.indexOf(reading);
  if (at < 0) return undefined;
  const start = map[at];
  const last = map[at + reading.length - 1];
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  const endChar = String.fromCodePoint(last.node.data.codePointAt(last.offset)!);
  range.setEnd(last.node, last.offset + endChar.length);
  return range;
}

/** At most this many of an answer's linked records are read to find its quoted passages in. */
const MAX_LINKED_RECORDS = 6;

const NO_CITATIONS: readonly RecordCitationParsed[] = [];

/** The passages found so far, per host lookup and answer: an answer drawn again is not looked up again. */
const locatedByHost = new WeakMap<LocateQuotes, Map<string, Promise<RecordCitationParsed[]>>>();
const LOCATED_KEPT = 200;

/**
 * The quoted passages of `text` that no citation in `given` covers, found in
 * the records `text` links to through the host's `locate`, as citations.
 */
function useLocatedQuotes(
  text: string | undefined,
  given: readonly RecordCitationParsed[],
  locate: LocateQuotes | undefined,
  active: boolean,
): readonly RecordCitationParsed[] {
  const request = React.useMemo(() => {
    if (!active || !locate || !text) return undefined;
    const records = linkedRecordsOf(text).slice(0, MAX_LINKED_RECORDS);
    if (records.length === 0) return undefined;
    const covered = given.map((c) => quoteReading(c.quote));
    const seen = new Set<string>();
    const quotes: string[] = [];
    const lines: string[] = [];
    // Each quote travels with its line and the heading above it (the nearest
    // line that is not a list item): an answer often names the record once,
    // over the list quoting it.
    let heading = '';
    for (const line of proseOf(text).split('\n')) {
      if (!line.trim()) continue;
      const listItem = /^\s*(?:[-*+]|\d+[.)])\s/.test(line);
      for (const piece of quotedPiecesOf(line)) {
        const r = readingOf(piece);
        if (seen.has(r) || covered.some((c) => c.includes(r))) continue;
        seen.add(r);
        quotes.push(piece);
        lines.push(listItem && heading ? `${heading}\n${line}` : line);
      }
      if (!listItem) heading = line;
    }
    return quotes.length > 0 ? { records, quotes, lines, key: JSON.stringify([records, quotes, lines]) } : undefined;
  }, [active, locate, text, given]);
  const [located, setLocated] = React.useState<{ key: string; list: readonly RecordCitationParsed[] }>();
  React.useEffect(() => {
    if (!request || !locate) return;
    let live = true;
    let byKey = locatedByHost.get(locate);
    if (!byKey) {
      byKey = new Map();
      locatedByHost.set(locate, byKey);
    }
    let found = byKey.get(request.key);
    if (!found) {
      const cache = byKey;
      found = locate(request.records, request.quotes, request.lines).catch(() => {
        // A failed read is not remembered: the answer drawn again looks again.
        cache.delete(request.key);
        return [];
      });
      byKey.set(request.key, found);
      if (byKey.size > LOCATED_KEPT) byKey.delete(byKey.keys().next().value as string);
    }
    void found.then((list) => {
      if (live) setLocated({ key: request.key, list });
    });
    return () => {
      live = false;
    };
  }, [request, locate]);
  return request && located?.key === request.key ? located.list : NO_CITATIONS;
}

export interface CitedAnswerProps {
  citations: readonly RecordCitationParsed[];
  onOpenRecord?: (target: RecordCitationTarget) => void;
  /** The answer is still streaming: nothing is linked until it ends. */
  streaming?: boolean;
  /** List the citations the answer does not quote as chips under it (the default); `false` draws them nowhere. */
  listLeftover?: boolean;
  /** The answer's markdown: the records it links to and the passages it quotes, for `locateQuotes`. */
  text?: string;
  /**
   * The host's lookup of quoted passages in the records the answer links to
   * (`ChatbotEnhancedProps.locateQuotes`): a passage the answer quotes that no
   * citation covers, found in a linked record, is drawn as a citation of it.
   */
  locateQuotes?: LocateQuotes;
  children: React.ReactNode;
}

/** The answer, with its quoted cited passages clickable, and the rest of its citations as chips. */
export function CitedAnswer({
  citations: givenCitations,
  onOpenRecord,
  streaming,
  listLeftover = true,
  text,
  locateQuotes,
  children,
}: CitedAnswerProps) {
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  // A message's citations are parsed again on every update of the conversation
  // (a streamed token of a later answer included): link again only when the
  // list itself changed, not when its identity did.
  const signature = JSON.stringify(givenCitations);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const given = React.useMemo(() => givenCitations, [signature]);
  // The answer's own citations first, then the quoted passages found in the
  // records it links to (only once it has stopped streaming).
  const located = useLocatedQuotes(text, given, locateQuotes, !streaming && Boolean(onOpenRecord));
  const citations = React.useMemo(() => (located.length > 0 ? [...given, ...located] : given), [given, located]);
  const [linked, setLinked] = React.useState<ReadonlySet<number>>(() => new Set());
  const openRef = React.useRef(onOpenRecord);
  React.useLayoutEffect(() => {
    openRef.current = onOpenRecord;
  }, [onOpenRecord]);
  const canOpen = Boolean(onOpenRecord);
  const [version, setVersion] = React.useState(0);

  // Re-link when the drawn answer changes (a lazily drawn block, a fold opened).
  React.useEffect(() => {
    const root = rootRef.current;
    if (!root || streaming) return;
    let timer: number | undefined;
    const observer = new MutationObserver((records) => {
      if (records.every((r) => r.type === 'attributes')) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setVersion((v) => v + 1), 150);
    });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [streaming]);

  // Linked before the browser paints, so the passages the answer quotes are
  // never drawn as chips for a frame first.
  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || streaming || !canOpen) return;
    ensureHighlightStyle();
    const blocks = Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)).filter(
      (el, _i, all) => !all.some((o) => o !== el && el.contains(o)),
    );
    const ranges: Range[] = [];
    const found = new Set<number>();
    const cleanups: Array<() => void> = [];
    // Each block holds the citations it quotes, with the range each one spans.
    const perBlock = new Map<HTMLElement, Array<{ index: number; range?: Range }>>();
    citations.forEach((citation, index) => {
      const reading = quoteReading(citation.quote);
      if (!reading) return;
      // The answer quotes the passage, or (more often) an excerpt of it,
      // inside quotation marks: the blocks quoting the longest excerpt of six
      // letters or digits or more that the cited passage holds are the ones
      // it marks (an answer's 依据 quotes at length what its prose names in a
      // few words; where two blocks quote it alike, both), and the excerpt is
      // what it marks. A passage the answer never quotes marks the first
      // block that spells it whole.
      const hits: Array<{ block: HTMLElement; marked: string }> = [];
      let longest = 0;
      for (const b of blocks) {
        let best = '';
        for (const excerpt of quotedExcerptsOf(b.textContent ?? '')) {
          if (excerpt.length > best.length && reading.includes(excerpt)) best = excerpt;
        }
        if (!best || best.length < longest) continue;
        if (best.length > longest) {
          hits.length = 0;
          longest = best.length;
        }
        hits.push({ block: b, marked: best });
      }
      if (hits.length === 0) {
        const whole = blocks.find((b) => readingOf(b.textContent ?? '').includes(reading));
        if (whole) hits.push({ block: whole, marked: reading });
      }
      if (hits.length === 0) return;
      found.add(index);
      for (const { block, marked } of hits) {
        const range = rangeOf(block, marked);
        if (range) ranges.push(range);
        const list = perBlock.get(block) ?? [];
        list.push({ index, range });
        perBlock.set(block, list);
      }
    });
    const openCitation = (index: number) => {
      const citation = citations[index];
      openRef.current?.({
        objectName: citation.object,
        recordId: citation.id,
        ...(citation.anchor ? { anchor: citation.anchor } : {}),
        ...(citation.context ? { context: citation.context } : {}),
        quote: citation.quote,
        siblingQuotes: siblingQuotesOf(citations, citation),
      });
    };
    for (const [block, list] of perBlock) {
      block.setAttribute(CITED_ATTR, list.map((c) => c.index).join(' '));
      block.classList.add(...CITED_CLASSES);
      // Focusable, but no `role`: a list item, cell or paragraph keeps its own
      // meaning for a screen reader; Enter or Space on it opens its passage.
      block.setAttribute('tabindex', '0');
      // The citation under the pointer, else the nearest one before it, else the first.
      const pick = (e: MouseEvent): number => {
        const doc = document as Document & {
          caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
          caretRangeFromPoint?: (x: number, y: number) => Range | null;
        };
        const pos = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
        const caret = pos ? { node: pos.offsetNode, offset: pos.offset } : (() => {
          const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY);
          return r ? { node: r.startContainer, offset: r.startContainer === r.endContainer ? r.startOffset : r.startOffset } : undefined;
        })();
        if (caret) {
          let best = list[0].index;
          for (const c of list) {
            if (!c.range) continue;
            try {
              if (c.range.isPointInRange(caret.node, caret.offset)) return c.index;
              if (c.range.comparePoint(caret.node, caret.offset) >= 0) best = c.index;
            } catch {
              // A caret outside the block reads as no point.
            }
          }
          return best;
        }
        return list[0].index;
      };
      const onClick = (e: MouseEvent) => {
        // A link or button inside the block keeps its own click.
        if ((e.target as HTMLElement | null)?.closest('a, button')) return;
        // Text being selected (to copy a quote) is not a click on the passage.
        const selection = window.getSelection?.();
        if (selection && !selection.isCollapsed && block.contains(selection.anchorNode)) return;
        openCitation(pick(e));
      };
      const onKey = (e: KeyboardEvent) => {
        // Only the block's own key: Enter on a link inside it is the link's.
        if (e.target !== block) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openCitation(list[0].index);
        }
      };
      block.addEventListener('click', onClick);
      block.addEventListener('keydown', onKey);
      cleanups.push(() => {
        block.removeEventListener('click', onClick);
        block.removeEventListener('keydown', onKey);
        block.removeAttribute(CITED_ATTR);
        block.removeAttribute('tabindex');
        block.classList.remove(...CITED_CLASSES);
      });
    }
    const registry = highlights();
    const HighlightCtor = (globalThis as { Highlight?: new (...r: Range[]) => { add(r: Range): void } }).Highlight;
    let ours: { add(r: Range): void } | undefined;
    if (registry && HighlightCtor && ranges.length > 0) {
      const existing = registry.get(HIGHLIGHT_NAME) as { add(r: Range): void; delete(r: Range): void } | undefined;
      if (existing) {
        for (const r of ranges) existing.add(r);
      } else {
        ours = new HighlightCtor(...ranges);
        registry.set(HIGHLIGHT_NAME, ours);
      }
    }
    setLinked((prev) => (prev.size === found.size && [...found].every((i) => prev.has(i)) ? prev : found));
    return () => {
      for (const c of cleanups) c();
      const existing = registry?.get(HIGHLIGHT_NAME) as { delete(r: Range): void } | undefined;
      if (existing) for (const r of ranges) existing.delete(r);
    };
  }, [citations, canOpen, streaming, version]);

  // A citation the answer does not quote is listed as a chip under it, unless
  // the host draws no list: its reader still marks it, lightly, when its
  // record is opened (every cited passage of a record rides each open as
  // `siblingQuotes`).
  const rest = React.useMemo(
    () => (streaming || !listLeftover ? [] : given.filter((_c, i) => !linked.has(i))),
    [given, linked, streaming, listLeftover],
  );
  // A record link in the answer (its 出处) opens the record with every
  // passage of it the answer cites, so the body reader marks them all.
  const openLinkedRecord = React.useMemo(
    () =>
      onOpenRecord
        ? (target: RecordLinkTarget) =>
            onOpenRecord({
              ...target,
              siblingQuotes: citations
                .filter((c) => c.object === target.objectName && c.id === target.recordId)
                .map((c) => c.quote),
            })
        : null,
    [onOpenRecord, citations],
  );
  return (
    <>
      <RecordLinkContext.Provider value={openLinkedRecord}>
        <div ref={rootRef}>{children}</div>
      </RecordLinkContext.Provider>
      {rest.length > 0 ? <RecordCitations citations={rest} allCitations={citations} onOpenRecord={onOpenRecord} /> : null}
    </>
  );
}
