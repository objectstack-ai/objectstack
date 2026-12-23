/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import type { FeedItem } from '@object-ui/types';
import { splitCommentMentions } from './commentMentions';

/*
 * The one reading of a comment's text (objectstack#43734): the marks the
 * comment box's toolbar writes (`**bold**`, `*italic*`, `` `code` ``, a fenced
 * block, `- ` list lines) and its `@` mentions. The box's preview and every
 * place that prints a sent comment draw through it, so they cannot differ.
 *
 * Any user writes comments, so nothing here builds HTML: a piece of text
 * reaches the page as a React text child, and a comment that holds a tag or a
 * script shows it as text. A mark that opens and never closes stays text too.
 * Links and images are not read: a comment cannot make a reader's browser
 * load an address.
 */

/** A piece of a comment's running text. */
type InlineNode =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold'; children: InlineNode[] }
  | { kind: 'italic'; children: InlineNode[] };

/** A block of a comment, top to bottom. */
type CommentBlock =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'list'; items: string[] };

const FENCE = '```';
const LIST_LINE = /^- (.+)$/;

const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/.test(ch);

function pushText(blocks: CommentBlock[], text: string): void {
  let lines: string[] = [];
  let items: string[] = [];
  const endText = () => {
    if (lines.length > 0) blocks.push({ kind: 'text', text: lines.join('\n') });
    lines = [];
  };
  const endList = () => {
    if (items.length > 0) blocks.push({ kind: 'list', items });
    items = [];
  };
  for (const line of text.split('\n')) {
    const item = LIST_LINE.exec(line);
    if (item) {
      endText();
      items.push(item[1]);
    } else {
      endList();
      lines.push(line);
    }
  }
  endText();
  endList();
}

/** The comment cut into its fenced blocks, its lists, and the text between them. */
function readBlocks(source: string): CommentBlock[] {
  const text = source.replace(/\r\n?/g, '\n');
  const blocks: CommentBlock[] = [];
  let at = 0;
  for (;;) {
    const open = text.indexOf(FENCE, at);
    const close = open < 0 ? -1 : text.indexOf(FENCE, open + FENCE.length);
    if (close < 0) break;
    // A block starts and ends its own line, so the line breaks that touch it
    // are the fence's, not blank lines to draw.
    if (open > at) pushText(blocks, text.slice(at, open).replace(/\n$/, ''));
    blocks.push({ kind: 'code', text: text.slice(open + FENCE.length, close).replace(/^\n|\n$/g, '') });
    at = close + FENCE.length;
    if (text[at] === '\n') at += 1;
  }
  if (at < text.length) pushText(blocks, text.slice(at));
  return blocks;
}

/**
 * Where a mark of `size` stars opened before `from` closes on its line, or -1.
 * Stars inside a code span are the code's. A single star closes only right
 * after a character (`2 * 3 * 4` is no mark), and never as half of a `**`.
 */
function closingStars(text: string, from: number, size: 1 | 2, lastTick: number): number {
  for (let i = from; i < text.length && text[i] !== '\n'; i++) {
    if (text[i] === '`' && i < lastTick) {
      i = text.indexOf('`', i + 1);
      continue;
    }
    if (text[i] !== '*') continue;
    let end = i;
    while (text[end] === '*') end += 1;
    const run = end - i;
    if (size === 2 ? run >= 2 : run !== 2 && !isSpace(text[i - 1])) {
      // `***both***`: the outer mark takes the run's last stars.
      const close = end - size;
      if (text.slice(from, close).trim() !== '') return close;
    }
    i = end - 1;
  }
  return -1;
}

/** Running text cut into plain, code, bold and italic pieces, in time linear in a line's length. */
function readInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  const lastTick = text.lastIndexOf('`');
  let plain = 0;
  // The line end up to which a mark of 1 or 2 stars is known not to close.
  const openUntil = { 1: -1, 2: -1 };
  const take = (upTo: number, node: InlineNode, next: number) => {
    if (upTo > plain) nodes.push({ kind: 'text', text: text.slice(plain, upTo) });
    nodes.push(node);
    plain = next;
  };
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`' && i < lastTick) {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        take(i, { kind: 'code', text: text.slice(i + 1, close) }, close + 1);
        i = close + 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (text[i] !== '*') {
      i += 1;
      continue;
    }
    let run = 1;
    while (text[i + run] === '*') run += 1;
    const size = run >= 2 ? 2 : 1;
    const from = i + size;
    if (i > openUntil[size] && (size === 2 || !isSpace(text[from]))) {
      const close = closingStars(text, from, size, lastTick);
      if (close >= 0) {
        take(i, { kind: size === 2 ? 'bold' : 'italic', children: readInline(text.slice(from, close)) }, close + size);
        i = close + size;
        continue;
      }
      const lineEnd = text.indexOf('\n', from);
      openUntil[size] = lineEnd < 0 ? text.length : lineEnd;
    }
    i += run;
  }
  if (plain < text.length) nodes.push({ kind: 'text', text: text.slice(plain) });
  return nodes;
}

const NO_LABELS: readonly string[] = [];

/**
 * The names a comment here may mention, whole (「@Grace Hopper」): the surface
 * that prints comments hands down the people it knows, and every
 * {@link CommentText} under it draws their mentions as chips.
 */
export const CommentMentionLabelsContext = React.createContext<readonly string[]>(NO_LABELS);

/** The names of the people a surface knows: its mention list, and whom it draws and they name, each once. */
export function knownMentionLabels(
  suggestions: readonly { label: string }[] | undefined,
  items: readonly Pick<FeedItem, 'actor' | 'mentions'>[],
): string[] {
  const people = items.flatMap((item) => [item.actor, ...(item.mentions ?? []).map((mention) => mention.name)]);
  return [...new Set([...(suggestions ?? []).map((s) => s.label), ...people])].filter(Boolean);
}

/** The look of a picked mention, in a comment and in the composer's chip row. */
export const MENTION_CHIP_CLASS =
  'inline-flex items-center rounded-full bg-primary/10 px-1.5 text-primary font-medium';

const INLINE_CODE_CLASS = 'rounded bg-muted px-1 py-0.5 font-mono text-xs';

function drawText(text: string, labels: readonly string[], key: React.Key): React.ReactNode {
  return (
    <React.Fragment key={key}>
      {splitCommentMentions(text, labels).map((part, index) => {
        if (!part.mention) return part.text;
        const known = labels.includes(part.text.slice(1));
        return (
          <span
            key={index}
            className={known ? MENTION_CHIP_CLASS : 'font-medium text-primary'}
            data-comment-mention=""
            data-mention-chip={known ? '' : undefined}
          >
            {part.text}
          </span>
        );
      })}
    </React.Fragment>
  );
}

function drawInline(nodes: readonly InlineNode[], labels: readonly string[]): React.ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case 'code':
        return (
          <code key={index} className={INLINE_CODE_CLASS}>
            {node.text}
          </code>
        );
      case 'bold':
        return <strong key={index}>{drawInline(node.children, labels)}</strong>;
      case 'italic':
        return <em key={index}>{drawInline(node.children, labels)}</em>;
      default:
        return drawText(node.text, labels, index);
    }
  });
}

export interface CommentTextProps {
  /** The comment as it is stored. */
  text: string;
  /** The names to draw as chips; absent, the surface's ({@link CommentMentionLabelsContext}). */
  mentionLabels?: readonly string[];
  /**
   * The text sits where only running text may (inside a button, on a card cut
   * to a few lines): a list draws as `•` lines and a fenced block as code in
   * the line.
   */
  inline?: boolean;
}

/**
 * A comment's text as its reader sees it. The element around it keeps the
 * line breaks (`whitespace-pre-wrap`); unless `inline`, it must admit a list
 * and a `pre`, so not a `p`.
 */
export const CommentText: React.FC<CommentTextProps> = ({ text, mentionLabels, inline = false }) => {
  const fromSurface = React.useContext(CommentMentionLabelsContext);
  const labels = mentionLabels ?? fromSurface;
  const blocks = React.useMemo(() => readBlocks(text), [text]);
  return (
    <>
      {blocks.map((block, index) => {
        const lineBreak = inline && index > 0 ? '\n' : null;
        if (block.kind === 'code') {
          return inline ? (
            <React.Fragment key={index}>
              {lineBreak}
              <code className={INLINE_CODE_CLASS}>{block.text}</code>
            </React.Fragment>
          ) : (
            <pre key={index} className="my-1 overflow-x-auto rounded bg-muted p-2 font-mono text-xs">
              {block.text}
            </pre>
          );
        }
        if (block.kind === 'list') {
          return inline ? (
            <React.Fragment key={index}>
              {lineBreak}
              {block.items.map((item, at) => (
                <React.Fragment key={at}>
                  {at > 0 ? '\n• ' : '• '}
                  {drawInline(readInline(item), labels)}
                </React.Fragment>
              ))}
            </React.Fragment>
          ) : (
            <ul key={index} className="my-1">
              {block.items.map((item, at) => (
                <li key={at} className="ml-4 list-disc">
                  {drawInline(readInline(item), labels)}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <React.Fragment key={index}>
            {lineBreak}
            {drawInline(readInline(block.text), labels)}
          </React.Fragment>
        );
      })}
    </>
  );
};

function inlineWords(nodes: readonly InlineNode[]): string {
  return nodes
    .map((node) => (node.kind === 'bold' || node.kind === 'italic' ? inlineWords(node.children) : node.text))
    .join('');
}

/** A comment's words on one line, without its marks: a one-line row and its title. */
export function commentLine(text: string): string {
  return readBlocks(text)
    .map((block) => {
      if (block.kind === 'code') return block.text;
      if (block.kind === 'list') return block.items.map((item) => `• ${inlineWords(readInline(item))}`).join(' ');
      return inlineWords(readInline(block.text));
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}
