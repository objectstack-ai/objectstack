import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import { MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS } from './markdownHeadings.js';
import {
  RICH_TEXT_CELL_FACE_CLASS,
  RICH_TEXT_DOCUMENT_CLASS,
  cellFaceHeadings,
  type RichTextFace,
} from './richTextDisplay.js';

/**
 * The two faces a markdown value is drawn in — the rich-content faces of
 * `./richTextDisplay.tsx`, shared with the `html` / `richtext` pipeline
 * (objectstack#36344, objectstack#36452).
 */
export type MarkdownFace = RichTextFace;

/**
 * The plugin lists this face draws with, and the reader of the headings it
 * draws, which runs the same lists (objectstack#37562). They live in
 * `./markdownHeadings.ts` and are answered from here, so the one module the
 * package loads on demand for markdown is this one: a module both loaded on
 * demand and imported statically would not leave the eager chunk.
 */
export { MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS, drawnMarkdownHeadings } from './markdownHeadings.js';

/** In the cell face no heading element is drawn (see `cellFaceHeadings`). */
const CELL_COMPONENTS: Components = cellFaceHeadings('data-markdown-heading');

/**
 * The box a document-face GFM table is drawn in (objectstack#38702).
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
const DOCUMENT_TABLE_SCROLL_CLASS = 'max-w-full overflow-x-auto [&_td]:min-w-[6em] [&_th]:min-w-[6em]';

const DOCUMENT_COMPONENTS: Components = {
  table({ node: _node, ...rest }) {
    return (
      <div className={DOCUMENT_TABLE_SCROLL_CLASS} data-markdown-table-scroll="">
        <table {...rest} />
      </div>
    );
  },
};

/**
 * Heavy markdown renderer, split into its own module so it can be lazy-loaded
 * by the cell/detail renderers (react-markdown pulls in ~100-200 KB). GitHub
 * Flavored Markdown + sanitization (defense against XSS in stored content),
 * against the same schema the `html` / `richtext` pipeline uses.
 */
export default function MarkdownContent({ value, face = 'document' }: { value: string; face?: MarkdownFace }) {
  const cell = face === 'cell';
  return (
    <div className={cell ? RICH_TEXT_CELL_FACE_CLASS : RICH_TEXT_DOCUMENT_CLASS} data-markdown-face={face}>
      <ReactMarkdown
        remarkPlugins={MARKDOWN_REMARK_PLUGINS}
        rehypePlugins={MARKDOWN_REHYPE_PLUGINS}
        components={cell ? CELL_COMPONENTS : DOCUMENT_COMPONENTS}
      >
        {value}
      </ReactMarkdown>
    </div>
  );
}
