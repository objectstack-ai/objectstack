// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#21913] The execution context the emit FAN-OUT's own reads and writes run
 * under: the explicit system opt-in.
 *
 * Carried by `MessagingService.writeEvent` (the `sys_notification` row), the
 * inbox channel's `send` (the `sys_inbox_message` row, the recipient's locale
 * read, and `writeDeliveredReceipt`'s `sys_notification_receipt` row),
 * `PreferenceResolver.loadRows` (`sys_notification_preference`) and
 * `RecipientResolver.resolveEmail` (`sys_user`).
 *
 * [#21908] Also by the rest of the fan-out: `RecipientResolver.resolveRole`
 * (`sys_member`), `resolveTeam` (`sys_team_member`, after the team itself,
 * `sys_team` by id and the emitting organization, projected to `id`) — and,
 * since #32445,
 * `resolveOrganizationMembers` (`sys_member` of the emitting organization,
 * the `org:members` audience), all three through `memberUserIds`, projected
 * to `user_id` — and `resolvePosition` (`sys_user_position` by position and the
 * emitting organization, projected to the holder and the validity window;
 * `sys_member` of that organization, projected to `user_id` and `role`;
 * `sys_user` by id, projected to the ban columns) — and `resolveOwnerOf` (the
 * named record, projected to `id` plus its owner fields and its organization
 * column — maintainer ruling Q2 — read with the emitting organization as its
 * `tenantId` when the emit has one) and `resolveQueueOf` (the same read,
 * projected to `id`, `owner_id` and `queue`), the organization filter every resolved
 * recipient passes (`sys_member` of the emitting organization and the ids,
 * projected to `user_id`, then `sys_user` by id, projected to `id`), the email and SMS channels' recipient reads (`sys_user`: the address or
 * number, and the locale), `NotificationTemplateStore.load`
 * (`sys_notification_template`), and `emit()`'s dedup lookup
 * (`sys_notification` by `dedup_key`).
 *
 * [#24978] And by `NotificationTextRenderer.recipientLocale` (`sys_user`, the
 * locale alone), the read that picks the language a keyed notification text is
 * rendered in, at delivery, for that recipient.
 *
 * [#25194] And by `MessagingService.userRecipients` (`sys_user`, the id alone),
 * the one read per emit that tells which recipients are a user, for the
 * delivery rows' `recipient_user_id`.
 *
 * [#32445] And by the in-app message door's recipient check
 * (`in-app-message-routes.ts`, `sys_member` of the sender's current
 * organization and the picked ids, projected to `user_id`), which tells
 * whether each picked user is a member before anything is sent. The door has
 * decided the sender may send before it reads.
 *
 * And by `RecipientResolver.judgeQueued` (`sys_member` of the organizations a
 * claimed batch names, projected to `user_id` and `organization_id`; `sys_user`
 * by id, projected to `id`; one `sys_member` row, projected to `id`): whether a
 * queued delivery's recipient is still a member. Its answer is a delivery's
 * own status, read by no caller.
 *
 * `emit()` takes no caller context. The door in front of an emitting caller
 * has already decided whether it may notify, and every row these calls read or
 * write belongs to a RECIPIENT, not to the emitter — so no caller's grants
 * could decide them. Without this they reach the data engine with no principal
 * and no system opt-in, which is the principal-less hand-off ADR-0096 D5
 * closes.
 *
 * ⚠️ The reads are made on another principal's behalf. What they return — a
 * user id for an address, a locale, a preference row — is consumed inside the
 * fan-out. `emit()` answers the notification id, counts and per-delivery
 * outcomes; the read-derived values in those are a delivery's recipient id,
 * resolved from an audience the emitter itself named, and — on a dedup hit —
 * the id of the event already written under the dedup key the emitter itself
 * named. No in-repo caller of `emit()` relays the outcomes to a door. Keep it
 * that way. A read under this context whose result reaches the caller would
 * widen what that caller can see.
 */
export const FAN_OUT_SYSTEM_CONTEXT = { isSystem: true } as const;
