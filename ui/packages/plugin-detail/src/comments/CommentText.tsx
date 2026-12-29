/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import type { FeedItem } from '@object-ui/types';
import { readCommentBlocks, readCommentInline, type CommentInlineNode } from '@objectstack/spec/browser-safe';
import { splitCommentMentions } from './commentMentions';

// A one-line row's words, from the same reading.
export { commentLine } from '@objectstack/spec/browser-safe';

/*
 * The one drawing of a comment's text (objectstack#43734): its marks and its
 * `@` mentions. The marks are read by `@objectstack/spec`'s
 * `data/comment-text.ts`, where a notice's words come from too
 * (objectstack#44020). The box's preview and every place that prints a sent
 * comment draw through this, so they cannot differ.
 *
 * Any user writes comments, so nothing here builds HTML: a piece of text
 * reaches the page as a React text child, and a comment that holds a tag or a
 * script shows it as text. A mark that opens and never closes stays text too.
 * Links and images are not read: a comment cannot make a reader's browser
 * load an address.
 */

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

function drawInline(nodes: readonly CommentInlineNode[], labels: readonly string[]): React.ReactNode[] {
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
  const blocks = React.useMemo(() => readCommentBlocks(text), [text]);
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
            <pre key={index} dir="ltr" className="my-1 overflow-x-auto rounded bg-muted p-2 font-mono text-xs">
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
                  {drawInline(readCommentInline(item), labels)}
                </React.Fragment>
              ))}
            </React.Fragment>
          ) : (
            <ul key={index} className="my-1">
              {block.items.map((item, at) => (
                <li key={at} className="ms-4 list-disc">
                  {drawInline(readCommentInline(item), labels)}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <React.Fragment key={index}>
            {lineBreak}
            {drawInline(readCommentInline(block.text), labels)}
          </React.Fragment>
        );
      })}
    </>
  );
};
