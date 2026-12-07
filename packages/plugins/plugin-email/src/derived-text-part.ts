// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { NormalizedEmailMessage } from '@objectstack/spec/contracts';
import { htmlToText } from './template-engine.js';

/**
 * A message sent with an HTML body and no plain-text body gets its plain-text
 * part derived from the HTML (maintainer ruling 7480619614, Q3 = A).
 *
 * ## Why the mail service does it
 *
 * A caller that hands `send()` only `html` — an organization's html
 * notification template, a built-in notice rendered as html — used to send a
 * message with no `text/plain` part on SMTP and Postmark (Resend derives one
 * itself). A text-only client then showed nothing, and spam scoring reads a
 * missing text part as a signal. The template path already derived one
 * (`sendTemplate`, `htmlToText` on the rendered html); this applies the same
 * rule to every send, in one place, so no caller has to remember it.
 *
 * ## The rule
 *
 * - `html` present and `text` absent (or empty): `text` is `htmlToText(html)`
 *   — tags stripped, block ends kept as line breaks, entities decoded. When
 *   that leaves nothing (an html body that is only an image), no text part
 *   is added.
 * - `text` present: it passes through untouched, whatever the html says.
 * - No opt-out: the ruling took none.
 *
 * ## Where it runs, and why there
 *
 * At normalisation, before the `sys_email` row is written, so the row's
 * `body_text` stores the derived text. A queued or crash-recovered delivery
 * rebuilds the message from that row (`rowToNormalized`) and therefore sends
 * the same text the inline send would have, without deriving again.
 */
export function withDerivedTextPart(message: NormalizedEmailMessage): NormalizedEmailMessage {
  if (typeof message.text === 'string' && message.text !== '') return message;
  if (typeof message.html !== 'string' || message.html === '') return message;
  const text = htmlToText(message.html);
  return text === '' ? message : { ...message, text };
}
