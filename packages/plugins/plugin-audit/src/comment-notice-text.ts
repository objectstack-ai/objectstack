// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The text of a comment a notice carries: the inbox row's body and the
 * e-mail's, for a mention and for a reply (`audit-writers.ts`,
 * `writeCommentMentions` / `writeCommentReplyNotices`).
 *
 * A comment is stored with the marks its author typed (`**bold**`, `- item`,
 * `` `code` ``), and a notice is drawn as text, so it carries the words the
 * comment shows. They are read by the comment's own reading
 * (`commentPlainText`, `@objectstack/spec/data`), the one the Console draws a
 * comment from; ⛔ no second one here, and not a `markdown` field's
 * (`markdownToPlainText`), which takes more for marks than a comment does.
 */

import { commentPlainText } from '@objectstack/spec/data';

/** The longest notice text, in UTF-16 units. */
export const COMMENT_NOTICE_PREVIEW_LENGTH = 240;

/**
 * How much of a stored comment a notice reads, in UTF-16 units: a notice bounds
 * its input before it reads it. A mark that closes only after this point reads
 * as one that never closes, so it stays as typed.
 */
export const COMMENT_NOTICE_SOURCE_LENGTH = 4000;

/** The first `length` units of `text`, never ending on the first half of a surrogate pair, which no reader can draw. */
function cutBetweenCharacters(text: string, length: number): string {
  const cut = text.slice(0, length);
  return cut.length < text.length && /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/**
 * A comment's words without its marks, cut to {@link COMMENT_NOTICE_PREVIEW_LENGTH}.
 * A comment that holds no words, such as an empty code block, stays as typed:
 * a notice is never empty.
 */
export function commentNoticePreview(body: unknown): string {
  const source = cutBetweenCharacters(String(body ?? ''), COMMENT_NOTICE_SOURCE_LENGTH);
  const words = commentPlainText(source);
  return cutBetweenCharacters(words.trim() === '' ? source : words, COMMENT_NOTICE_PREVIEW_LENGTH);
}
