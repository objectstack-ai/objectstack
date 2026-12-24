// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The text of a comment a notice carries: the inbox row's body and the
 * e-mail's, for a mention and for a reply (`audit-writers.ts`,
 * `writeCommentMentions` / `writeCommentReplyNotices`).
 *
 * A comment is stored with the marks its author typed (`**bold**`, `- item`,
 * `` `code` ``), and a notice is drawn as text, so it carries the words. They
 * are read by the one markdown reading the platform has
 * (`markdownToPlainText`, `@objectstack/spec/data`); ⛔ no second one here.
 *
 * That reading answers for a `markdown` FIELD, whose read face draws no raw
 * HTML and no link reference definition, so it drops both. A comment's read
 * face (`CommentText` in `@object-ui/plugin-detail`) reads neither: a typed
 * `<b>` and a line `[Urgent]: call them` show there as text. So the character
 * each starts with is handed over as a stand-in the reading takes for a plain
 * character, and put back after. A backslash or an entity would not do: inside
 * a code span both stay in the text.
 */

import { markdownToPlainText } from '@objectstack/spec/data';

/** The longest notice text, in UTF-16 units. */
export const COMMENT_NOTICE_PREVIEW_LENGTH = 240;

/** Unicode noncharacters: never valid in exchanged text, so no comment types one. */
const STAND_IN_FOR_LESS_THAN = '\uFDD0';
const STAND_IN_FOR_OPEN_BRACKET = '\uFDD1';

/** The `[` of a line that reads as a link reference definition (`[label]: …`). */
const DEFINITION_BRACKET = /^(\s{0,3})\[(?=[^\]\n]+\]:)/gm;

/** A comment's words without its marks, cut to {@link COMMENT_NOTICE_PREVIEW_LENGTH} between two characters. */
export function commentNoticePreview(body: unknown): string {
  const fed = String(body ?? '')
    .replace(/</g, STAND_IN_FOR_LESS_THAN)
    .replace(DEFINITION_BRACKET, `$1${STAND_IN_FOR_OPEN_BRACKET}`);
  const words = markdownToPlainText(fed)
    .split(STAND_IN_FOR_LESS_THAN).join('<')
    .split(STAND_IN_FOR_OPEN_BRACKET).join('[');
  const cut = words.slice(0, COMMENT_NOTICE_PREVIEW_LENGTH);
  // A cut inside a surrogate pair would leave its first half, which no reader can draw.
  return cut.length < words.length && /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}
