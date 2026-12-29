/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The DISPLAY half of the three rich-content field types — `markdown`, `html`
 * and `richtext` — and the single table that says which pipeline each one
 * reads through.
 *
 * ## Why this is its own module (`4bb940b6e`)
 *
 * These two renderers used to live in `../index.tsx`, which meant the only way
 * to reach them was through the barrel — and the barrel is what registers
 * `RichTextField`, so the widget could not import them back without a cycle.
 * The readonly branch of `RichTextField` therefore rendered `{value}` as a
 * React TEXT CHILD and showed a user the markup SOURCE of their own field: a
 * `markdown` field's asterisks and hashes, a `richtext` field's tags. Every
 * OTHER read surface — grid, kanban card, gallery, related list, dashboard
 * record panel, record detail read mode — dispatches through `getCellRenderer`
 * and rendered the same stored bytes FORMATTED, so one field disagreed with
 * itself depending on which surface the user was looking at.
 *
 * Extracting them here is what lets both sides consume the SAME components:
 * `getCellRenderer`'s table spreads {@link RICH_TEXT_CELL_RENDERERS}, and the
 * widget's readonly branch indexes it. There is one dispatch table for these
 * three types, not two that can drift — which matters because drift is exactly
 * how objectui#5452 happened (`richtext` pointing at the markdown pipeline).
 */

import React from 'react';
import { EmptyValue } from '@object-ui/components';
import { coerceToSafeValue } from '../coerceToSafeValue.js';
import { renderSanitizedHtml } from './sanitizedHtml.js';
import type { CellRendererProps } from '../index.js';
import { recoverableLazy } from '../recoverableLazy.js';

const LazyMarkdownContent = recoverableLazy(() => import('./MarkdownContent.js'));

/**
 * The two faces a rich-content value is drawn in, shared by the markdown and
 * the HTML pipeline so a heading in a grid cell is drawn one way whichever
 * pipeline the field type reads through.
 *
 * - `document` — a full-size display (the record page, a readonly form field):
 *   headings keep their heading elements, one step smaller than the
 *   typography scale draws them (objectstack#37801).
 * - `cell` — one cell of a grid column, whose row is one line of the cell's own
 *   text (objectstack#36344, objectstack#36452). A heading is drawn as a bold
 *   line at the cell's text size, not as a heading element, and the body
 *   inherits the cell's font size and line height, so a value that starts with
 *   a heading keeps the row the height of every other row.
 */
export type RichTextFace = 'document' | 'cell';

/** The typography both faces are drawn with. */
const RICH_TEXT_FACE_BASE_CLASS = 'prose prose-sm max-w-none dark:prose-invert break-words';

/**
 * The document face: the typography scale, its top three heading levels one
 * step smaller (objectstack#37801).
 *
 * `prose-sm` sets a body of 14 px under an `h1` of 30 px, an `h2` of 20 px and
 * an `h3` of 18 px: a document's scale, drawn here inside one field of a
 * record page whose own group titles are 14 px. The modifiers set `h1` 18 px,
 * `h2` 16 px and `h3` 14 px (still semibold), so a body's outline still reads
 * in order and no field's heading outshouts the page around it.
 *
 * Only the SIZE moves. The elements stay `h1`–`h6`: a `?section=` link finds a
 * cited section by its heading element (`recordSectionAnchor.ts`), and the cell
 * face below is the one that draws no heading element (objectstack#36344). The
 * markdown and the html / richtext pipelines read this one constant, so the
 * two draw a heading at the same size.
 */
export const RICH_TEXT_DOCUMENT_CLASS = `${RICH_TEXT_FACE_BASE_CLASS} prose-h1:text-lg prose-h2:text-base prose-h3:text-sm`;

/**
 * The cell face: the same typography, at the size and line height of the cell
 * around it. Built on the shared base, not on the document face, so the
 * document face's heading sizes never reach a grid cell.
 */
export const RICH_TEXT_CELL_FACE_CLASS = `${RICH_TEXT_FACE_BASE_CLASS} text-[length:inherit] leading-[inherit]`;

type HeadingTag = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
type CellHeadingComponent = (props: { children?: React.ReactNode }) => React.ReactElement;

/**
 * The element map the cell face draws headings with: every heading level is a
 * `p.font-semibold` carrying `marker`, so the pipeline's own pins can find it.
 * A heading element inside a table cell is drawn at heading size by the
 * typography scale, and it would also add one entry per row to the page's
 * heading outline, so the cell face draws none.
 *
 * Call it once per pipeline at module scope: the returned components are the
 * element types React reconciles against, so a fresh map per render would
 * remount every heading.
 */
export function cellFaceHeadings(
  marker: 'data-markdown-heading' | 'data-html-heading',
): Record<HeadingTag, CellHeadingComponent> {
  const CellHeading: CellHeadingComponent = ({ children }) => (
    <p className="font-semibold" {...{ [marker]: '' }}>
      {children}
    </p>
  );
  return { h1: CellHeading, h2: CellHeading, h3: CellHeading, h4: CellHeading, h5: CellHeading, h6: CellHeading };
}

/**
 * The box a document-face table is drawn in, by both pipelines
 * (objectstack#38702 for markdown, objectstack#38717 for html / richtext).
 *
 * A table sitting straight in the prose box has nowhere to go when it is
 * wider than the text column: the typography scale gives it `width: 100%`, so
 * the table layout first squeezes every column down to its min-content width
 * (a CJK cell can break between any two characters, so 「考核内容」 is drawn
 * one character per line), and a table whose min-content is still wider than
 * the column overflows the prose box and scrolls the whole record page
 * sideways, its header and tab bar with it.
 *
 * - `max-w-full overflow-x-auto` makes the box its own horizontal scroller,
 *   bounded by the text column, so a wide table scrolls inside it and never
 *   past it.
 * - `min-w-[6em]` on every `th` / `td` is the floor a column is squeezed to:
 *   four CJK characters after the cell padding, so a short phrase stays on one
 *   line and a table with many columns becomes wider than the column, which is
 *   what lets the box scroll instead of the cells breaking. A longer cell
 *   still wraps at its own words; ordinary paragraphs keep `break-words`.
 *
 * The cell face draws no such box: a grid cell is one line of its own text.
 * `@object-ui/plugin-markdown` (`MarkdownImpl.tsx`) draws the same box; the
 * two packages do not depend on each other, so change the two together.
 */
export const DOCUMENT_TABLE_SCROLL_CLASS = 'max-w-full overflow-x-auto [&_td]:min-w-[6em] [&_th]:min-w-[6em]';

type DocumentTableComponent = (
  props: React.ComponentPropsWithoutRef<'table'> & { node?: unknown },
) => React.ReactElement;

/**
 * The element map the document face draws tables with: every `table` inside
 * its own {@link DOCUMENT_TABLE_SCROLL_CLASS} box, the box carrying `marker`
 * so the pipeline's own pins can find it. The markdown pipeline hands it to
 * react-markdown; the HTML pipeline hands it to {@link renderSanitizedHtml},
 * which applies it after the sanitiser has run, so the box changes how a kept
 * table is drawn and never what is kept.
 *
 * Call it once per pipeline at module scope, for the reason
 * {@link cellFaceHeadings} gives.
 */
export function documentFaceTables(
  marker: 'data-markdown-table-scroll' | 'data-html-table-scroll',
): { table: DocumentTableComponent } {
  // react-markdown passes the hast `node`; it is not a DOM attribute.
  const DocumentTable: DocumentTableComponent = ({ node: _node, ...rest }) => (
    <div className={DOCUMENT_TABLE_SCROLL_CLASS} {...{ [marker]: '' }}>
      <table {...rest} />
    </div>
  );
  return { table: DocumentTable };
}

/** The HTML pipeline's cell-face headings. */
const HTML_CELL_HEADINGS = cellFaceHeadings('data-html-heading');

/** The HTML pipeline's document-face tables, each in its own scroll box. */
const HTML_DOCUMENT_TABLES = documentFaceTables('data-html-table-scroll');

/**
 * The text a rich-content cell formats, or `undefined` when the record holds
 * nothing to format (objectui#8580).
 *
 * `@objectstack/spec` types all three rich-content fields as a plain string
 * (`STRING_VALUE_TYPES`; the write seam is `z.string()`), the same value
 * class as `text` / `textarea` / `code`. Both renderers below used to test the
 * RAW value (`value == null || value === ''`) and then `String()` it, which is
 * how the two off-contract shapes the census measured came out:
 *
 *   - `[]` passed the guard and `String([])` is `''`: the markdown pipeline
 *     drew a childless `prose` DIV (its Suspense fallback a childless SPAN),
 *     the HTML pipeline a childless `prose` DIV. Nothing drawn and no
 *     accessible name, where every other text-like type already answered
 *     with the shared `EmptyValue` — the objectui#8481 class, one family over.
 *   - `{}` passed and `String({})` is `[object Object]`: a coercion artefact
 *     no sibling prints (`text` prints `[Object]`).
 *
 * Two shapes, two rulings, one mechanism: test the COERCED text, exactly as
 * `TextCellRenderer` does. `[]` coerces to `''` and holds no string, so the
 * cell has no value and says so. `{}` is NOT swept into the affordance — the
 * record is storing something, so "No value" would be false — and is not
 * `String()`'d either: it takes the string class's existing answer for an
 * object (`coerceToSafeValue`: the display name when the object carries one,
 * `[Object]` otherwise), and that text is then formatted like any other. A
 * populated string is returned verbatim by `coerceToSafeValue`, so the
 * populated branch of each renderer below — and the HTML sanitiser it runs
 * through — sees the same bytes it always did.
 */
function richTextSource(value: unknown): string | undefined {
  const safe = coerceToSafeValue(value);
  if (safe == null || safe === '') return undefined;
  return String(safe);
}

/**
 * Renders `markdown` values as formatted GFM markdown (lazy-loaded, sanitized)
 * instead of the raw markup string.
 *
 * Markdown ONLY. `MarkdownContent` runs react-markdown with no `rehype-raw`, so
 * raw HTML in the string is not parsed and never reaches the DOM — that is this
 * renderer's trust boundary, not an oversight, and it must stay that way
 * (objectui#5452). `richtext` used to be routed here too and rendered as a
 * COMPLETELY EMPTY cell, because a richtext value is entirely HTML and this
 * pipeline drops all of it; see {@link HtmlCellRenderer}, which is where that
 * type belongs. Loosening this pipeline to pass raw HTML through would have
 * "fixed" one type by moving every `markdown` cell's trust boundary.
 *
 * What the cell holds is decided by {@link richTextSource} (objectui#8580):
 * `[]` is the No-value affordance, never a childless container, and an
 * object is the text the string class prints for it, never `[object Object]`.
 *
 * In a grid column (`inGridColumn`) the value is drawn in the `cell` face
 * (objectstack#36344): a heading is a bold line at the cell's own text size,
 * so a value that starts with `# Heading` does not grow its row. Every other
 * caller — the record page, a readonly form field — keeps the `document`
 * face and its heading elements, at the face's sizes (objectstack#37801).
 */
export function MarkdownCellRenderer({ value, inGridColumn }: CellRendererProps): React.ReactElement {
  const text = richTextSource(value);
  if (text === undefined) return <EmptyValue />;
  return (
    <React.Suspense fallback={<span className="text-sm text-muted-foreground">{text.slice(0, 80)}</span>}>
      <LazyMarkdownContent value={text} face={inGridColumn ? 'cell' : 'document'} />
    </React.Suspense>
  );
}

/**
 * Renders an `html` value as sanitized, formatted HTML instead of raw markup.
 *
 * Also the renderer for `richtext` (objectui#5452). Both types store an HTML
 * string: the spec's `Field.richtext` is documented as "Formatted content with
 * HTML/WYSIWYG", the showcase seed's own specimen is
 * `<p>Rich <strong>text</strong></p>`, and this repo's designer bridge already
 * maps `richtext` onto its `html` type. The value is parsed, sanitized
 * against an allow-list and rendered as React elements by
 * {@link renderSanitizedHtml} (`./sanitizedHtml.tsx`, the package's one
 * sanitizer, shared with the markdown pipeline). The allow-list keeps what a
 * rich-text document is made of — headings, paragraphs, emphasis, lists,
 * links, quotes, tables, images — so routing `richtext` here restores the
 * content rather than trading a blank cell for a mangled one.
 *
 * What the cell holds is decided by {@link richTextSource} (objectui#8580):
 * `[]` is the No-value affordance, never a childless `prose` container, and
 * an object is the text the string class prints for it. A stored string comes
 * back from `richTextSource` verbatim, so the bytes that reach the sanitiser
 * are the stored bytes — its output pinned byte-for-byte in
 * `__tests__/cellRenderers.childlessContainer-8580.test.tsx`.
 *
 * In a grid column (`inGridColumn`) the value is drawn in the `cell` face
 * (objectstack#36452), the same face the markdown cell draws: every heading
 * level is a bold line at the cell's own text size, so a stored `<h1>` does
 * not grow its row. The face changes only which elements the SANITIZED tree
 * is drawn with; what the sanitiser keeps and drops is the same in both
 * faces. Every other caller — the record page, a readonly form field — keeps
 * the `document` face and its heading elements, at the face's sizes
 * (objectstack#37801), and draws each stored table in its own horizontal
 * scroll box ({@link documentFaceTables}, objectstack#38717), the box the
 * markdown document face draws too.
 *
 * The parse is memoised on the text and the face for cost only (a grid
 * renders many cells); nothing depends on the identity of the memoised value.
 */
export function HtmlCellRenderer({ value, inGridColumn }: CellRendererProps): React.ReactElement {
  const text = richTextSource(value);
  const face: RichTextFace = inGridColumn ? 'cell' : 'document';
  const content = React.useMemo(
    () =>
      text === undefined
        ? undefined
        : renderSanitizedHtml(text, face === 'cell' ? HTML_CELL_HEADINGS : HTML_DOCUMENT_TABLES),
    [text, face],
  );
  if (text === undefined) return <EmptyValue />;
  return (
    <div
      className={face === 'cell' ? RICH_TEXT_CELL_FACE_CLASS : RICH_TEXT_DOCUMENT_CLASS}
      data-html-face={face}
    >
      {content}
    </div>
  );
}

/**
 * Field type → display pipeline, for the three types `RichTextField` serves.
 *
 * THE table, singular. `getCellRenderer`'s standard map spreads it (so the
 * grid, kanban, gallery, related list, dashboard panel and detail read mode
 * resolve through these entries) and `RichTextField`'s readonly branch indexes
 * it (so a readonly form field renders through the very same component). A
 * change here moves every read surface at once; there is no second copy left
 * to forget.
 *
 * `richtext` reads through the HTML renderer — NOT the markdown one, which
 * drops raw HTML and therefore rendered every populated richtext value as a
 * blank cell (objectui#5452).
 */
export const RICH_TEXT_CELL_RENDERERS = {
  markdown: MarkdownCellRenderer,
  html: HtmlCellRenderer,
  richtext: HtmlCellRenderer,
} as const satisfies Record<string, React.FC<CellRendererProps>>;

/** The rich-content field types, i.e. the keys of {@link RICH_TEXT_CELL_RENDERERS}. */
export type RichTextFieldType = keyof typeof RICH_TEXT_CELL_RENDERERS;

/**
 * The same three types as a RUNTIME list, DERIVED from THE table rather than
 * spelled a second time — the type-level {@link RichTextFieldType} cannot be
 * enumerated at runtime, and a hand-written array beside it would be exactly
 * the shape this export exists to retire.
 *
 * ## Why this export exists
 *
 * objectui#4831 asked, in its own body, whether the hand-written type lists
 * that keep omitting the third of this widget's three registry keys should
 * become "every type that resolves to the long-text widget". It was answered
 * by adding one literal, and the omission recurred (objectui#4250,
 * objectui#8438). This is that question answered in the other direction: a
 * consumer that spreads this list cannot omit a key, because it never names
 * one. Adding a fourth key to {@link RICH_TEXT_CELL_RENDERERS} extends every
 * such consumer in the same commit that adds the key.
 *
 * ⚠️ It is NOT a general "long text" list and must not be used as one:
 * `textarea` renders a `<Textarea>` too and is deliberately absent, because it
 * is a different widget with its own registry key and its own metadata face.
 * The invariant this list states is narrower and exact — *these are the keys
 * `RichTextField` serves*.
 */
export const RICH_TEXT_FIELD_TYPES: readonly RichTextFieldType[] = Object.keys(
  RICH_TEXT_CELL_RENDERERS,
) as RichTextFieldType[];

/**
 * The display pipeline a field type reads through, or `undefined` when the
 * type is not one of the three rich-content types.
 *
 * The lookup is a function rather than a raw index so the "not a rich-content
 * type" answer is in the RETURN TYPE. Indexing {@link RICH_TEXT_CELL_RENDERERS}
 * directly hands back a non-optional component for any key the caller casts,
 * so the miss becomes a runtime `undefined` the compiler has been told cannot
 * happen — and a caller that checks for it reads as dead code.
 */
export function richTextCellRenderer(
  fieldType: string,
): React.FC<CellRendererProps> | undefined {
  return (RICH_TEXT_CELL_RENDERERS as Record<string, React.FC<CellRendererProps>>)[fieldType];
}
