/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** One run of a comment's text: plain, or an `@` mention to highlight. */
export interface CommentTextPart {
  text: string;
  mention: boolean;
}

const LABEL_ESCAPE = /[.*+?^${}()|[\]\\]/g;

/**
 * A comment's text cut into plain runs and `@` mentions (objectstack#39085:
 * the list page's comment cards highlight who a comment names).
 *
 * A mention is `@` and a name this surface knows (`labels`: the people it
 * draws, longest first, so 「@Anna Lee」 wins over 「@Anna」), not followed by
 * a letter, digit or `_`; else `@` and the word after it (a trailing `.` or
 * `-` ends the sentence, not the name). An `@` right after a Latin letter, a
 * digit or one of `_.+-` starts no mention, so an address such as `a@b.com`
 * stays text; after anything else it does, so 「(@Anna)」 and 「请@张三 看」 name
 * a person as the write reads them.
 */
export function splitCommentMentions(text: string, labels: readonly string[] = []): CommentTextPart[] {
  if (!text.includes('@')) return text ? [{ text, mention: false }] : [];
  const known = [...new Set(labels.filter((label) => label.trim() !== ''))]
    .sort((a, b) => b.length - a.length)
    .map((label) => label.replace(LABEL_ESCAPE, '\\$&'));
  const word = '[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_.-]*[\\p{L}\\p{N}_])?';
  const name = known.length > 0 ? `(?:${known.join('|')})(?![\\p{L}\\p{N}_])|${word}` : word;
  const re = new RegExp(`(^|[^A-Za-z0-9_.+-])(@(?:${name}))`, 'gu');
  const parts: CommentTextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(re)) {
    const start = (match.index ?? 0) + match[1].length;
    if (start > last) parts.push({ text: text.slice(last, start), mention: false });
    parts.push({ text: match[2], mention: true });
    last = start + match[2].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), mention: false });
  return parts;
}
