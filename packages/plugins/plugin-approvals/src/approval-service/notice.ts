// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// What an approval notification hands to the messaging service: the closed
// payload ({@link ApprovalNotificationPayload}), the payload and catalog keys
// one notification text builds ({@link approvalNotice}), and what `notify()`
// takes ({@link ApprovalNoticeInput}). A leaf module: it imports
// nothing from `../approval-service.ts`, which imports what it reads from here.

import type {
  ApprovalKeyedText,
  approvalNotificationText,
  ApprovalNotificationText,
  ApprovalSubjectParams,
} from '../approval-notification-text.js';

/**
 * What an approval notification hands to the messaging service: the
 * `EmitInput` payload fields the delivered notification is built from.
 *
 * `body` is the text the recipient reads under the title. Messaging builds the
 * inbox row's `body_md`, and each channel's fallback rendering, from
 * `payload.body` and no other field, so the text is declared here rather than
 * left to a free-form bag: a call site that spells it any other way does not
 * compile. Spelled `message`, it once reached every recipient as an empty body.
 *
 * ⛔ [#24564] No field carries a bearer credential: no ADR-0043 action link and
 * no raw action token, in any spelling. Messaging KEEPS this payload — verbatim
 * on the `sys_notification` event row, and snapshotted onto every
 * `sys_notification_delivery` row it enqueues — so anything in it is in the
 * database for as long as those rows live. ADR-0043's storage axis is that the
 * database holds no usable link (`sys_approval_token` stores digests only),
 * and a raw link here is a usable link at rest. The shape is closed so that a
 * call site handing one over does not compile; {@link ApprovalService.issueActionTokens}
 * says where a raw token may travel instead.
 */
export type ApprovalNotificationPayload = {
  /** The headline. */
  readonly title: string;
  /** The text under the headline. */
  readonly body: string;
  /** Where opening it lands; `notify()` narrows the approvals inbox to the request. */
  readonly actionUrl: string;
  /**
   * [#30509] The same request page as `actionUrl`, prefixed with the
   * deployment's public origin when one resolves (`publicBaseUrl`) and
   * [#34862] the Console's mount (`consolePageLink`), for a
   * channel read outside the Console: the approval e-mail's link
   * (`approval-email-templates.ts`). Set by `notify()` beside the
   * deep-linked `actionUrl` on the notices that go by e-mail
   * (`EMAILED_APPROVAL_TOPICS`); `actionUrl` stays relative because the
   * Console routes on it. It opens the request page for a signed-in reader and decides
   * nothing: not an ADR-0043 action link.
   */
  readonly approvalUrl?: string;
};

/**
 * [#24978] An approval notification's payload and its keys, from the ONE
 * {@link approvalNotificationText} call that builds both: the literal `title` /
 * `body` the payload has always carried, and beside it the catalog keys the
 * messaging service renders per recipient at delivery.
 */
export function approvalNotice(text: ApprovalNotificationText): {
  payload: ApprovalNotificationPayload;
  keyedText: ApprovalKeyedText;
} {
  return {
    payload: { title: text.title, body: text.body, actionUrl: '/system/approvals' },
    keyedText: text.keyedText,
  };
}

/**
 * [#26181] What an approval notification says, as `notify()` takes it:
 *
 *  - a notice that names no record (a person's own words under a keyed
 *    headline) — its {@link approvalNotice} as built;
 *  - a notice about a record — the record (`about`) and the sentence built
 *    around the name each recipient reads for it (`text`). The name is the
 *    recipient's to read (ruling A′): the record's title as they may read it,
 *    else its id ({@link ApprovalService.subjectNamesFor}), so the sentence is
 *    built once per name, never once for everyone.
 */
export type ApprovalNoticeInput =
  | (ReturnType<typeof approvalNotice> & { readonly about?: never; readonly text?: never })
  | {
    readonly about: { readonly object: string; readonly recordId: string };
    readonly text: (subject: ApprovalSubjectParams) => ApprovalNotificationText;
    readonly payload?: never;
    readonly keyedText?: never;
  };
