// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24978] The approval notifications' sentences — the catalog entries the
 * messaging service renders, per recipient and at delivery, in that
 * recipient's language (`EmitInput.keyedText`).
 *
 * HAND-AUTHORED, in the shape `@objectstack/plugin-audit`'s `messages.ts` gives
 * its notification titles: this bundle's `messages` face, loaded into the
 * `i18n` service with the rest of `ApprovalsTranslations` (ADR-0029 D8), and
 * read by `t('messages.<id>', locale, params)`.
 *
 * ## Keeping the copy honest
 *
 * - Ids are single-segment: both `II18nService` implementations resolve a key
 *   by walking NESTED objects, so an id holding a dot would never resolve.
 * - `en` IS the literal text. `approval-notification-text.ts` builds the
 *   `payload.title` / `payload.body` every emit still carries — the fallback a
 *   recipient reads whenever a key cannot be rendered — by interpolating these
 *   `en` entries, so the English a recipient reads is one string whichever
 *   path delivered it, and it is the sentence each notification carried before
 *   it was keyed.
 * - Every locale carries every id with the same `{{holes}}`:
 *   `approval-notification-text.test.ts` pins both.
 *
 * ## The holes
 *
 *  - `{{object}} {{record}}` — the record the notification is about, named by
 *    its object's label and its display title as the recipient may read it,
 *    else its id (`Deal Acme renewal`, `Deal D_123`; #26181 ruling A′).
 *    `object` is itself rendered in the recipient's language from
 *    `objects.<object>.label` when the app's language pack holds it, else the
 *    schema label;
 *  - `{{person}}` — a display name; `{{action}}` — the escalation action's
 *    configured token; `{{limit}}` — the revision limit; `{{comment}}` — the
 *    decider's comment, as they wrote it.
 *
 * ## The administrators' routing note
 *
 * [#25576] `approvalAdminRescue*` are not notifications: they are the system
 * note an `admin_rescue` request writes on its own timeline, rendered by the
 * approvals door in the READER's language (`admin-rescue-note.ts`). The note
 * is `approvalAdminRescueNote` around `{{reason}}`, and the reason is one
 * clause per approver entry that resolved to no one (`{{type}}` is the
 * approver type's machine token, `{{value}}` its configured value), joined by
 * `approvalAdminRescueReasonSeparator`. The `en` note, rendered, is the
 * `comment` the row stores. `approvalAdminRescueSubmitterExcluded` is the
 * clause for a slate that named only the submitter of a node that sets
 * `excludeSubmitter`.
 *
 * ## The submitter exclusion note
 *
 * [#25573] `approvalSubmitterExcluded*` are the system note a request writes
 * when an approval node's `excludeSubmitter: true` took the submitter off a
 * slate: one whole sentence per route the request then took
 * (`submitter-exclusion-note.ts`), with no holes. Rendered the same way as the
 * administrators' note.
 *
 * ## The no-approver note
 *
 * `approvalNoApprover*` are the system note a request writes when it opens on
 * the slate that names no one, naming the remedy (`no-approver-note.ts`);
 * `{{who}}` is the slate's literals, one `approvalNoApproverSlot` each, joined
 * by `approvalNoApproverSlotSeparator`. A slot's `{{type}}` is its approver
 * type's word (`approvalApproverType*`) where the catalog holds one, else the
 * type's machine token, and its `{{value}}` is a position's label where one is
 * known, else the configured value. The `en` words ARE the machine tokens, so
 * the English the row stores reads as it always did. The decision door's
 * refusal of the submitter ends with the same `en` sentence, and the
 * submitter's notice carries it under `approvalNoApproverTitle`: for a slate
 * of one slot as `approvalNoApproverHoldingSlot`, the same sentence with the
 * slot spelled inline, because a notice is rendered per recipient at delivery,
 * where a hole is filled by one text or one hole-free key and never by a
 * composed sentence. [#36463] A slate of several slots rides the derived
 * `approvalNoApproverHoldingSlots<n>` (`slotListSentences` below), each slot
 * spelled inline the same way.
 *
 * `approvalDecideRefused*` are the decision door's refusal of a submitter's
 * own approval, as the end user reads it (the thrown error's `userMessage`):
 * `SubmitterExcluded` when the step sets `excludeSubmitter`, `OverrideOwnRequest`
 * when the administrator override would approve the actor's own request. Their
 * `{{remedy}}` is the no-approver sentence above when no one else is on the
 * slate (after the override, inside `OverrideWithdraw`), else
 * `AnotherApprover` / `OverrideAnotherApprover`. The error's `message` keeps
 * its English for the developer and the log.
 *
 * ## The record-deleted cancellation
 *
 * [#37531] `approvalAutoCancelledRecordDeleted` is the system note a pending
 * request writes when the record it is about is deleted
 * (`record-deleted-cancel-note.ts`): `{{object}}` is the object (its label in
 * the reader's language when the pack holds one, else its name) and
 * `{{record}}` the record's id. The `en` sentence, with the object's name, is
 * the `comment` the row stores. Rendered the same way as the administrators'
 * note, from the request's own `cancel_reason`, `object_name` and `record_id`.
 *
 * ## The record's activity entry
 *
 * [#35723] `approvalActivity*` are the one line an approval step writes on the
 * record's activity stream (`approval-activity-feed.ts`): one sentence per step
 * kind, and for a decision taken at a step (`Approved`, `Rejected`, `Sent back
 * for revision`) a `…Step` twin whose `{{step}}` is the step's label. The `en`
 * sentence, rendered, is the `summary` the row stores; a reader with a locale
 * is served it re-composed in that locale on read, the step label included.
 *
 * `approvalPlatformAdminSlotLabel` is not a sentence: it is the display label
 * of the platform administrators' slot (`platform_admin:*`), which names no
 * person to label it by.
 */

import type { TranslationData } from '@objectstack/spec/system';

type Messages = NonNullable<TranslationData['messages']>;

/** The authored ids, as `en` spells them — every other locale carries exactly these. */
const enSentences = {
  approvalRequestedTitle: 'Approval requested',
  approvalRequestedBody: 'A decision on {{object}} {{record}} is waiting on you.',
  approvalReminderTitle: 'Approval reminder',
  approvalReminderBody: 'A decision on {{object}} {{record}} is still waiting on you.',
  approvalSlaBreachedTitle: 'Approval SLA breached',
  approvalSlaBreachedBody: 'A decision on {{object}} {{record}} is overdue.',
  approvalStatusMirrorRefusedTitle: 'Approval status not written',
  approvalStatusMirrorRefusedBody: 'The approval status of {{object}} {{record}} was refused by a rule or hook of the app: {{reason}} Change that rule or hook so the status can be written.',
  approvalSlaBreachedSubmitterTitle: 'Your approval request breached its SLA',
  approvalSlaBreachedSubmitterBody: "{{object}} {{record}}: escalation action '{{action}}' was taken.",
  approvalApprovedTitle: 'Request approved',
  approvalApprovedBody: 'Your {{object}} {{record}} was approved.',
  approvalApprovedWithCommentBody: 'Your {{object}} {{record}} was approved.\n\n{{comment}}',
  approvalRejectedTitle: 'Request rejected',
  approvalRejectedBody: 'Your {{object}} {{record}} was rejected.',
  approvalRejectedWithCommentBody: 'Your {{object}} {{record}} was rejected.\n\n{{comment}}',
  approvalOooSubstitutedTitle: 'Approval routed to you (out-of-office cover)',
  approvalOooSubstitutedBody: 'You are covering an approval on {{object}} {{record}} while {{person}} is out of office.',
  approvalOooSkippedTitle: 'Approval routed to your delegate',
  approvalOooSkippedBody: 'An approval on {{object}} {{record}} was routed to {{person}} while you are out of office.',
  approvalEscalatedTitle: 'Approval escalated to you',
  approvalEscalatedBody: 'An overdue approval on {{object}} {{record}} was escalated to you.',
  approvalReassignedTitle: 'Approval handed to you',
  approvalReassignedBody: 'You are now an approver on {{object}} {{record}}.',
  approvalAutoRejectedTitle: 'Approval auto-rejected',
  approvalAutoRejectedBody: 'Your {{object}} {{record}} exceeded the revision limit ({{limit}}) and was rejected.',
  approvalReturnedTitle: 'Sent back for revision',
  approvalReturnedBody: 'Your {{object}} {{record}} needs rework before it can be approved.',
  approvalRequestInfoTitle: 'More information requested',
  approvalCommentTitle: 'New comment on an approval',
  approvalAdminRescueNote: "Routed to this organization's administrators because the approver slate named no one: {{reason}}.",
  approvalAdminRescuePositionUnheld: "position '{{value}}' has no holder",
  approvalAdminRescueSlotUnresolved: "{{type}} '{{value}}' resolved to no one",
  approvalAdminRescueNoApprover: 'no approver on the node resolved to a person',
  approvalAdminRescueFallbackUnresolved: 'the declared fallbackApprovers resolved to no one either',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers is 'fallback' but no fallbackApprovers are declared",
  approvalAdminRescueReasonSeparator: '; ',
  approvalAdminRescueSubmitterExcluded: "the only approver it resolved to was the request's submitter, whom excludeSubmitter removes",
  approvalSubmitterExcludedRemaining: "The request's submitter was removed from its approvers because this step sets excludeSubmitter; the remaining approvers decide it.",
  approvalSubmitterExcludedFallback: "The request's submitter was removed from its approvers because this step sets excludeSubmitter; the declared fallbackApprovers decide it.",
  approvalSubmitterExcludedAdministrators: "The request's submitter was removed from its approvers because this step sets excludeSubmitter; this organization's administrators decide it.",
  approvalSubmitterExcludedNoOne: "The request's submitter was removed from its approvers because this step sets excludeSubmitter, and no one else could take it.",
  approvalAutoCancelledRecordDeleted: "Auto-cancelled: the {{object}} record '{{record}}' this request is about was deleted",
  approvalNoApprover: 'No one else can approve this request yet. An organization administrator must add a member who can approve it, then reassign the request to them.',
  approvalNoApproverHolding: 'No one else can approve this request yet. An organization administrator must add a member who holds {{who}}; that member can then decide it.',
  approvalNoApproverTitle: 'No one can approve your {{object}} {{record}} yet',
  approvalApproverTypePosition: 'position',
  approvalApproverTypeTeam: 'team',
  approvalApproverTypeDepartment: 'department',
  approvalApproverTypeOrgMembershipLevel: 'org_membership_level',
  approvalNoApproverSlot: "{{type}} '{{value}}'",
  approvalNoApproverSlotSeparator: ', ',
  approvalNoApproverHoldingSlot: "No one else can approve this request yet. An organization administrator must add a member who holds {{type}} '{{value}}'; that member can then decide it.",
  approvalDecideRefusedSubmitterExcluded: 'You submitted this request, and its approval step keeps its submitter from approving it, so you cannot approve it. {{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: 'You submitted this request and hold no slot on it, so you cannot approve it through the administrator override. {{remedy}}',
  approvalDecideRefusedAnotherApprover: 'Another approver on the step decides it; if you hold the only slot, reassign it to someone else.',
  approvalDecideRefusedOverrideAnotherApprover: 'An approver on the step decides it. To move it, reassign it to someone else, reject it, or recall it and send the record for approval again.',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}} To withdraw it instead, reject it or recall it.',
  approvalPlatformAdminSlotLabel: 'Platform administrators',
  approvalActivitySubmitted: 'Submitted for approval',
  approvalActivityApproved: 'Approved',
  approvalActivityApprovedStep: 'Approved · {{step}}',
  approvalActivityRejected: 'Rejected',
  approvalActivityRejectedStep: 'Rejected · {{step}}',
  approvalActivityRecalled: 'Recalled the approval request',
  approvalActivitySentBack: 'Sent back for revision',
  approvalActivitySentBackStep: 'Sent back for revision · {{step}}',
  approvalActivityResubmitted: 'Resubmitted for approval',
  approvalActivityCancelled: 'Approval request cancelled',
} as const satisfies Messages;

/** An authored sentence's id: one every pack below spells by hand. */
type AuthoredMessageId = keyof typeof enSentences;

type ApprovalMessages = Readonly<Record<AuthoredMessageId, string>>;

/**
 * [#36463] The most slots the submitter's notice names one by one in the
 * reader's language. A notice is rendered per recipient at delivery, where a
 * hole takes one text or one hole-free key, so a list of slot clauses cannot
 * ride as one param: a slate of `n` slots is spelled inline instead, in
 * `approvalNoApproverHoldingSlots<n>`, whose `{{type<i>}}` / `{{value<i>}}`
 * holes are each one such param. A slate of more slots than this names them
 * in English inside the reader's sentence (`noApproverNotice`).
 */
export const NO_APPROVER_NOTICE_MAX_SLOTS = 8;

/** The derived id of the notice sentence for a slate of `n` slots, 2 to {@link NO_APPROVER_NOTICE_MAX_SLOTS}. */
export type NoApproverHoldingSlotsId = `approvalNoApproverHoldingSlots${2 | 3 | 4 | 5 | 6 | 7 | 8}`;

/** The derived id for a slate of `n` slots, or `undefined` outside 2 to {@link NO_APPROVER_NOTICE_MAX_SLOTS}. */
export function noApproverHoldingSlotsId(n: number): NoApproverHoldingSlotsId | undefined {
  return Number.isInteger(n) && n >= 2 && n <= NO_APPROVER_NOTICE_MAX_SLOTS
    ? `approvalNoApproverHoldingSlots${n}` as NoApproverHoldingSlotsId
    : undefined;
}

/**
 * [#36463] A pack's notice sentences for a slate of 2 to
 * {@link NO_APPROVER_NOTICE_MAX_SLOTS} slots, derived from the three entries
 * the timeline note composes the same sentence from: `approvalNoApproverHolding`
 * with its `{{who}}` spelled as `n` `approvalNoApproverSlot` clauses (holes
 * numbered from 1) joined by `approvalNoApproverSlotSeparator`. Derived, never
 * hand-spelled, so the notice reads exactly what the timeline reads for the same
 * slate and no translation is written twice.
 */
function slotListSentences(
  pack: Pick<ApprovalMessages, 'approvalNoApproverHolding' | 'approvalNoApproverSlot' | 'approvalNoApproverSlotSeparator'>,
): Record<NoApproverHoldingSlotsId, string> {
  const out = {} as Record<NoApproverHoldingSlotsId, string>;
  for (let n = 2; n <= NO_APPROVER_NOTICE_MAX_SLOTS; n++) {
    const clauses = Array.from({ length: n }, (_, i) => pack.approvalNoApproverSlot
      .replace('{{type}}', () => `{{type${i + 1}}}`)
      .replace('{{value}}', () => `{{value${i + 1}}}`));
    const who = clauses.join(pack.approvalNoApproverSlotSeparator);
    out[noApproverHoldingSlotsId(n)!] = pack.approvalNoApproverHolding.replace('{{who}}', () => who);
  }
  return out;
}

/** A pack with its derived notice sentences. */
function withSlotLists<T extends ApprovalMessages>(pack: T): T & Record<NoApproverHoldingSlotsId, string> {
  return { ...pack, ...slotListSentences(pack) };
}

/** The ids, as `en` spells them — every other locale carries exactly these. */
export const enMessages = withSlotLists(enSentences);

/** One approval notification sentence's id. */
export type ApprovalMessageId = keyof typeof enMessages;

/** A shipped locale's sentences: the authored ones and the derived ones. */
type ShippedMessages = Readonly<Record<ApprovalMessageId, string>>;

export const zhCNMessages: ApprovalMessages = {
  approvalRequestedTitle: '新的审批请求',
  approvalRequestedBody: '{{object}} {{record}} 正在等待您的审批决定。',
  approvalReminderTitle: '审批提醒',
  approvalReminderBody: '{{object}} {{record}} 仍在等待您的审批决定。',
  approvalSlaBreachedTitle: '审批已超出时限',
  approvalSlaBreachedBody: '{{object}} {{record}} 的审批决定已逾期。',
  approvalStatusMirrorRefusedTitle: '审批状态未能写入',
  approvalStatusMirrorRefusedBody: '{{object}} {{record}} 的审批状态被应用自己的规则或钩子拒绝：{{reason}} 请修改该规则或钩子，使状态可以写入。',
  approvalSlaBreachedSubmitterTitle: '您的审批请求已超出时限',
  approvalSlaBreachedSubmitterBody: '{{object}} {{record}}：已执行升级操作「{{action}}」。',
  approvalApprovedTitle: '请求已批准',
  approvalApprovedBody: '您的{{object}} {{record}} 已获批准。',
  approvalApprovedWithCommentBody: '您的{{object}} {{record}} 已获批准。\n\n{{comment}}',
  approvalRejectedTitle: '请求已驳回',
  approvalRejectedBody: '您的{{object}} {{record}} 已被驳回。',
  approvalRejectedWithCommentBody: '您的{{object}} {{record}} 已被驳回。\n\n{{comment}}',
  approvalOooSubstitutedTitle: '审批已转交给您（外出代理）',
  approvalOooSubstitutedBody: '{{person}} 外出期间，由您代为处理 {{object}} {{record}} 的审批。',
  approvalOooSkippedTitle: '审批已转交给您的代理人',
  approvalOooSkippedBody: '您外出期间，{{object}} {{record}} 的审批已转交给 {{person}}。',
  approvalEscalatedTitle: '审批已升级给您',
  approvalEscalatedBody: '{{object}} {{record}} 的一项逾期审批已升级给您。',
  approvalReassignedTitle: '审批已移交给您',
  approvalReassignedBody: '您现在是 {{object}} {{record}} 的审批人。',
  approvalAutoRejectedTitle: '审批已自动驳回',
  approvalAutoRejectedBody: '您的{{object}} {{record}} 已超过退回修改次数上限（{{limit}}），已被驳回。',
  approvalReturnedTitle: '已退回修改',
  approvalReturnedBody: '您的{{object}} {{record}} 需要修改后才能获批。',
  approvalRequestInfoTitle: '需要补充信息',
  approvalCommentTitle: '审批有新评论',
  approvalAdminRescueNote: '审批人名单未指向任何人，因此已转交本组织管理员处理：{{reason}}。',
  approvalAdminRescuePositionUnheld: '岗位「{{value}}」无人任职',
  approvalAdminRescueSlotUnresolved: '{{type}}「{{value}}」未解析到任何人',
  approvalAdminRescueNoApprover: '节点上没有任何审批人解析到具体人员',
  approvalAdminRescueFallbackUnresolved: '声明的 fallbackApprovers 也未解析到任何人',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers 为 'fallback'，但未声明 fallbackApprovers",
  approvalAdminRescueReasonSeparator: '；',
  approvalAdminRescueSubmitterExcluded: '唯一解析到的审批人是本请求的提交人，而 excludeSubmitter 会将其排除',
  approvalSubmitterExcludedRemaining: '本步骤设置了 excludeSubmitter，提交人已从审批人中移除；由其余审批人决定。',
  approvalSubmitterExcludedFallback: '本步骤设置了 excludeSubmitter，提交人已从审批人中移除；由声明的 fallbackApprovers 决定。',
  approvalSubmitterExcludedAdministrators: '本步骤设置了 excludeSubmitter，提交人已从审批人中移除；由本组织管理员决定。',
  approvalSubmitterExcludedNoOne: '本步骤设置了 excludeSubmitter，提交人已从审批人中移除，且没有其他人可以处理。',
  approvalAutoCancelledRecordDeleted: '已自动取消：本申请所针对的{{object}}记录「{{record}}」已被删除',
  approvalNoApprover: '目前还没有其他人能审批此请求。组织管理员需要添加一名可以审批的成员，然后将请求转交给该成员。',
  approvalNoApproverHolding: '目前还没有其他人能审批此请求。组织管理员需要添加一名担任{{who}}的成员，之后由该成员决定。',
  approvalNoApproverTitle: '您的{{object}} {{record}} 暂时无人可以审批',
  approvalApproverTypePosition: '岗位',
  approvalApproverTypeTeam: '团队',
  approvalApproverTypeDepartment: '部门',
  approvalApproverTypeOrgMembershipLevel: '组织成员级别',
  approvalNoApproverSlot: '{{type}}「{{value}}」',
  approvalNoApproverSlotSeparator: '、',
  approvalNoApproverHoldingSlot: '目前还没有其他人能审批此请求。组织管理员需要添加一名担任{{type}}「{{value}}」的成员，之后由该成员决定。',
  approvalDecideRefusedSubmitterExcluded: '此请求由您提交，而其审批步骤不允许提交人批准自己的请求，因此您不能批准它。{{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: '此请求由您提交，且您不在其审批人之列，因此不能以管理员身份代为批准它。{{remedy}}',
  approvalDecideRefusedAnotherApprover: '由该步骤的其他审批人决定；如果只有您持有审批席位，请将其转交给其他人。',
  approvalDecideRefusedOverrideAnotherApprover: '由该步骤的审批人决定。如需改由他人处理，可将其转交给其他人、驳回它，或撤回后重新提交审批。',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}}如需撤销，请驳回或撤回该请求。',
  approvalPlatformAdminSlotLabel: '平台管理员',
  approvalActivitySubmitted: '已提交审批',
  approvalActivityApproved: '已批准',
  approvalActivityApprovedStep: '已批准 · {{step}}',
  approvalActivityRejected: '已驳回',
  approvalActivityRejectedStep: '已驳回 · {{step}}',
  approvalActivityRecalled: '已撤回审批请求',
  approvalActivitySentBack: '已退回修改',
  approvalActivitySentBackStep: '已退回修改 · {{step}}',
  approvalActivityResubmitted: '已重新提交审批',
  approvalActivityCancelled: '审批请求已取消',
};

export const jaJPMessages: ApprovalMessages = {
  approvalRequestedTitle: '承認依頼',
  approvalRequestedBody: '{{object}} {{record}} について、あなたの承認判断が必要です。',
  approvalReminderTitle: '承認のリマインダー',
  approvalReminderBody: '{{object}} {{record}} について、引き続きあなたの承認判断をお待ちしています。',
  approvalSlaBreachedTitle: '承認の期限超過',
  approvalSlaBreachedBody: '{{object}} {{record}} の承認判断が期限を過ぎています。',
  approvalStatusMirrorRefusedTitle: '承認ステータスを書き込めませんでした',
  approvalStatusMirrorRefusedBody: '{{object}} {{record}} の承認ステータスは、アプリのルールまたはフックに拒否されました：{{reason}} ステータスを書き込めるよう、そのルールまたはフックを変更してください。',
  approvalSlaBreachedSubmitterTitle: 'あなたの承認申請が期限を超過しました',
  approvalSlaBreachedSubmitterBody: '{{object}} {{record}}：エスカレーション操作「{{action}}」が実行されました。',
  approvalApprovedTitle: '申請が承認されました',
  approvalApprovedBody: 'あなたの{{object}} {{record}} は承認されました。',
  approvalApprovedWithCommentBody: 'あなたの{{object}} {{record}} は承認されました。\n\n{{comment}}',
  approvalRejectedTitle: '申請が却下されました',
  approvalRejectedBody: 'あなたの{{object}} {{record}} は却下されました。',
  approvalRejectedWithCommentBody: 'あなたの{{object}} {{record}} は却下されました。\n\n{{comment}}',
  approvalOooSubstitutedTitle: '承認が割り当てられました（不在時の代理）',
  approvalOooSubstitutedBody: '{{person}} さんの不在中、{{object}} {{record}} の承認をあなたが代理で担当します。',
  approvalOooSkippedTitle: '承認が代理人に回されました',
  approvalOooSkippedBody: 'あなたの不在中、{{object}} {{record}} の承認は {{person}} さんに回されました。',
  approvalEscalatedTitle: '承認がエスカレーションされました',
  approvalEscalatedBody: '期限を過ぎた {{object}} {{record}} の承認があなたにエスカレーションされました。',
  approvalReassignedTitle: '承認が引き継がれました',
  approvalReassignedBody: 'あなたは {{object}} {{record}} の承認者になりました。',
  approvalAutoRejectedTitle: '承認が自動的に却下されました',
  approvalAutoRejectedBody: 'あなたの{{object}} {{record}} は差し戻し回数の上限（{{limit}}）を超えたため却下されました。',
  approvalReturnedTitle: '修正のため差し戻されました',
  approvalReturnedBody: 'あなたの{{object}} {{record}} は、承認を受ける前に修正が必要です。',
  approvalRequestInfoTitle: '追加情報が求められています',
  approvalCommentTitle: '承認に新しいコメントがあります',
  approvalAdminRescueNote: '承認者リストが誰も指していなかったため、この組織の管理者に回されました：{{reason}}。',
  approvalAdminRescuePositionUnheld: '役職「{{value}}」に就いている人がいません',
  approvalAdminRescueSlotUnresolved: '{{type}}「{{value}}」は誰にも解決されませんでした',
  approvalAdminRescueNoApprover: 'ノード上のどの承認者も個人に解決されませんでした',
  approvalAdminRescueFallbackUnresolved: '宣言された fallbackApprovers も誰にも解決されませんでした',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers は 'fallback' ですが、fallbackApprovers が宣言されていません",
  approvalAdminRescueReasonSeparator: '；',
  approvalAdminRescueSubmitterExcluded: '解決された唯一の承認者はこの申請の申請者で、excludeSubmitter により除外されます',
  approvalSubmitterExcludedRemaining: 'このステップは excludeSubmitter を設定しているため、申請者は承認者から除外されました。他の承認者が判断します。',
  approvalSubmitterExcludedFallback: 'このステップは excludeSubmitter を設定しているため、申請者は承認者から除外されました。宣言された fallbackApprovers が判断します。',
  approvalSubmitterExcludedAdministrators: 'このステップは excludeSubmitter を設定しているため、申請者は承認者から除外されました。この組織の管理者が判断します。',
  approvalSubmitterExcludedNoOne: 'このステップは excludeSubmitter を設定しているため、申請者は承認者から除外されました。他に引き受けられる人はいません。',
  approvalAutoCancelledRecordDeleted: '自動取消：この申請の対象である{{object}}レコード「{{record}}」が削除されました',
  approvalNoApprover: 'このリクエストを承認できる人はまだ他にいません。組織の管理者が承認できるメンバーを追加し、リクエストをそのメンバーに再割り当てする必要があります。',
  approvalNoApproverHolding: 'このリクエストを承認できる人はまだ他にいません。組織の管理者が{{who}}を担うメンバーを追加する必要があります。追加されたメンバーが判断できます。',
  approvalNoApproverTitle: 'あなたの{{object}} {{record}} を承認できる人がまだいません',
  approvalApproverTypePosition: '役職',
  approvalApproverTypeTeam: 'チーム',
  approvalApproverTypeDepartment: '部署',
  approvalApproverTypeOrgMembershipLevel: '組織メンバーレベル',
  approvalNoApproverSlot: '{{type}}「{{value}}」',
  approvalNoApproverSlotSeparator: '、',
  approvalNoApproverHoldingSlot: 'このリクエストを承認できる人はまだ他にいません。組織の管理者が{{type}}「{{value}}」を担うメンバーを追加する必要があります。追加されたメンバーが判断できます。',
  approvalDecideRefusedSubmitterExcluded: 'このリクエストはあなたが申請したもので、その承認ステップでは申請者が自分のリクエストを承認できないため、あなたは承認できません。{{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: 'このリクエストはあなたが申請したもので、あなたはその承認者に含まれていないため、管理者権限で代わりに承認することはできません。{{remedy}}',
  approvalDecideRefusedAnotherApprover: 'このステップの他の承認者が判断します。承認枠を持つのがあなただけの場合は、他の人に再割り当てしてください。',
  approvalDecideRefusedOverrideAnotherApprover: 'このステップの承認者が判断します。担当を変えるには、他の人に再割り当てするか、却下するか、取り下げてからレコードを再度承認に回してください。',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}}代わりに取りやめるには、却下するか取り下げてください。',
  approvalPlatformAdminSlotLabel: 'プラットフォーム管理者',
  approvalActivitySubmitted: '承認を申請しました',
  approvalActivityApproved: '承認しました',
  approvalActivityApprovedStep: '承認しました · {{step}}',
  approvalActivityRejected: '却下しました',
  approvalActivityRejectedStep: '却下しました · {{step}}',
  approvalActivityRecalled: '承認申請を取り消しました',
  approvalActivitySentBack: '修正のため差し戻しました',
  approvalActivitySentBackStep: '修正のため差し戻しました · {{step}}',
  approvalActivityResubmitted: '承認を再申請しました',
  approvalActivityCancelled: '承認申請がキャンセルされました',
};

export const esESMessages: ApprovalMessages = {
  approvalRequestedTitle: 'Aprobación solicitada',
  approvalRequestedBody: 'Una decisión sobre {{object}} {{record}} está pendiente de usted.',
  approvalReminderTitle: 'Recordatorio de aprobación',
  approvalReminderBody: 'Una decisión sobre {{object}} {{record}} sigue pendiente de usted.',
  approvalSlaBreachedTitle: 'Plazo de aprobación incumplido',
  approvalSlaBreachedBody: 'La decisión sobre {{object}} {{record}} está vencida.',
  approvalStatusMirrorRefusedTitle: 'No se escribió el estado de aprobación',
  approvalStatusMirrorRefusedBody: 'Una regla o un hook de la aplicación rechazó el estado de aprobación de {{object}} {{record}}: {{reason}} Cambie esa regla o ese hook para que el estado pueda escribirse.',
  approvalSlaBreachedSubmitterTitle: 'Su solicitud de aprobación ha superado su plazo',
  approvalSlaBreachedSubmitterBody: "{{object}} {{record}}: se ha ejecutado la acción de escalado '{{action}}'.",
  approvalApprovedTitle: 'Solicitud aprobada',
  approvalApprovedBody: 'Se ha aprobado su {{object}} {{record}}.',
  approvalApprovedWithCommentBody: 'Se ha aprobado su {{object}} {{record}}.\n\n{{comment}}',
  approvalRejectedTitle: 'Solicitud rechazada',
  approvalRejectedBody: 'Se ha rechazado su {{object}} {{record}}.',
  approvalRejectedWithCommentBody: 'Se ha rechazado su {{object}} {{record}}.\n\n{{comment}}',
  approvalOooSubstitutedTitle: 'Aprobación asignada a usted (suplencia por ausencia)',
  approvalOooSubstitutedBody: 'Está cubriendo una aprobación de {{object}} {{record}} mientras {{person}} está ausente.',
  approvalOooSkippedTitle: 'Aprobación derivada a su suplente',
  approvalOooSkippedBody: 'Una aprobación de {{object}} {{record}} se ha derivado a {{person}} mientras usted está ausente.',
  approvalEscalatedTitle: 'Aprobación escalada a usted',
  approvalEscalatedBody: 'Se le ha escalado una aprobación vencida de {{object}} {{record}}.',
  approvalReassignedTitle: 'Aprobación transferida a usted',
  approvalReassignedBody: 'Ahora es aprobador de {{object}} {{record}}.',
  approvalAutoRejectedTitle: 'Aprobación rechazada automáticamente',
  approvalAutoRejectedBody: 'Su {{object}} {{record}} superó el límite de revisiones ({{limit}}) y se ha rechazado.',
  approvalReturnedTitle: 'Devuelto para revisión',
  approvalReturnedBody: 'Su {{object}} {{record}} necesita cambios antes de poder aprobarse.',
  approvalRequestInfoTitle: 'Se solicita más información',
  approvalCommentTitle: 'Nuevo comentario en una aprobación',
  approvalAdminRescueNote: 'Asignada a los administradores de esta organización porque la lista de aprobadores no nombraba a nadie: {{reason}}.',
  approvalAdminRescuePositionUnheld: "el puesto '{{value}}' no tiene titular",
  approvalAdminRescueSlotUnresolved: "{{type}} '{{value}}' no se resolvió a nadie",
  approvalAdminRescueNoApprover: 'ningún aprobador del nodo se resolvió a una persona',
  approvalAdminRescueFallbackUnresolved: 'los fallbackApprovers declarados tampoco se resolvieron a nadie',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers es 'fallback' pero no se han declarado fallbackApprovers",
  approvalAdminRescueReasonSeparator: '; ',
  approvalAdminRescueSubmitterExcluded: 'el único aprobador resuelto era el solicitante, a quien excludeSubmitter excluye',
  approvalSubmitterExcludedRemaining: 'El solicitante se quitó de los aprobadores de este paso porque el paso define excludeSubmitter; la deciden los demás aprobadores.',
  approvalSubmitterExcludedFallback: 'El solicitante se quitó de los aprobadores de este paso porque el paso define excludeSubmitter; la deciden los fallbackApprovers declarados.',
  approvalSubmitterExcludedAdministrators: 'El solicitante se quitó de los aprobadores de este paso porque el paso define excludeSubmitter; la deciden los administradores de esta organización.',
  approvalSubmitterExcludedNoOne: 'El solicitante se quitó de los aprobadores de este paso porque el paso define excludeSubmitter, y nadie más puede tomarla.',
  approvalAutoCancelledRecordDeleted: "Cancelada automáticamente: se eliminó el registro de {{object}} '{{record}}' al que se refiere esta solicitud",
  approvalNoApprover: 'Nadie más puede aprobar esta solicitud todavía. Un administrador de la organización debe añadir un miembro que pueda aprobarla y luego reasignarle la solicitud.',
  approvalNoApproverHolding: 'Nadie más puede aprobar esta solicitud todavía. Un administrador de la organización debe añadir un miembro que ocupe {{who}}; ese miembro podrá entonces decidirla.',
  approvalNoApproverTitle: 'Nadie puede aprobar todavía su {{object}} {{record}}',
  approvalApproverTypePosition: 'el puesto',
  approvalApproverTypeTeam: 'el equipo',
  approvalApproverTypeDepartment: 'el departamento',
  approvalApproverTypeOrgMembershipLevel: 'el nivel de membresía de la organización',
  approvalNoApproverSlot: "{{type}} '{{value}}'",
  approvalNoApproverSlotSeparator: ', ',
  approvalNoApproverHoldingSlot: "Nadie más puede aprobar esta solicitud todavía. Un administrador de la organización debe añadir un miembro que ocupe {{type}} '{{value}}'; ese miembro podrá entonces decidirla.",
  approvalDecideRefusedSubmitterExcluded: 'Usted envió esta solicitud y su paso de aprobación no permite que quien la envía la apruebe, así que no puede aprobarla. {{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: 'Usted envió esta solicitud y no ocupa ningún puesto de aprobación en ella, así que no puede aprobarla mediante la anulación de administrador. {{remedy}}',
  approvalDecideRefusedAnotherApprover: 'La decide otro aprobador del paso; si usted ocupa el único puesto, reasígnela a otra persona.',
  approvalDecideRefusedOverrideAnotherApprover: 'La decide un aprobador del paso. Para moverla, reasígnela a otra persona, recházela o retírela y vuelva a enviar el registro a aprobación.',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}} Para retirarla en su lugar, recházela o retírela.',
  approvalPlatformAdminSlotLabel: 'Administradores de la plataforma',
  approvalActivitySubmitted: 'Enviado para aprobación',
  approvalActivityApproved: 'Aprobado',
  approvalActivityApprovedStep: 'Aprobado · {{step}}',
  approvalActivityRejected: 'Rechazado',
  approvalActivityRejectedStep: 'Rechazado · {{step}}',
  approvalActivityRecalled: 'Solicitud de aprobación retirada',
  approvalActivitySentBack: 'Devuelto para revisión',
  approvalActivitySentBackStep: 'Devuelto para revisión · {{step}}',
  approvalActivityResubmitted: 'Reenviado para aprobación',
  approvalActivityCancelled: 'Solicitud de aprobación cancelada',
};

export const zhHantMessages: ApprovalMessages = {
  approvalRequestedTitle: '已要求核准',
  approvalRequestedBody: '{{object}} {{record}} 正在等待你的核准決定。',
  approvalReminderTitle: '核准提醒',
  approvalReminderBody: '{{object}} {{record}} 仍在等待你的核准決定。',
  approvalSlaBreachedTitle: '核准已逾時',
  approvalSlaBreachedBody: '{{object}} {{record}} 的核准決定已逾期。',
  approvalStatusMirrorRefusedTitle: '核准狀態未能寫入',
  approvalStatusMirrorRefusedBody: '{{object}} {{record}} 的核准狀態被應用程式自己的規則或掛鉤拒絕：{{reason}} 請修改該規則或掛鉤，讓狀態可以寫入。',
  approvalSlaBreachedSubmitterTitle: '你的核准請求已逾時',
  approvalSlaBreachedSubmitterBody: '{{object}} {{record}}：已執行升級動作「{{action}}」。',
  approvalApprovedTitle: '請求已核准',
  approvalApprovedBody: '你的{{object}} {{record}} 已獲核准。',
  approvalApprovedWithCommentBody: '你的{{object}} {{record}} 已獲核准。\n\n{{comment}}',
  approvalRejectedTitle: '請求已駁回',
  approvalRejectedBody: '你的{{object}} {{record}} 已被駁回。',
  approvalRejectedWithCommentBody: '你的{{object}} {{record}} 已被駁回。\n\n{{comment}}',
  approvalOooSubstitutedTitle: '核准已轉給你（外出代理）',
  approvalOooSubstitutedBody: '{{person}} 外出期間，由你代為處理 {{object}} {{record}} 的核准。',
  approvalOooSkippedTitle: '核准已轉給你的代理人',
  approvalOooSkippedBody: '你外出期間，{{object}} {{record}} 的核准已轉給 {{person}}。',
  approvalEscalatedTitle: '核准已升級給你',
  approvalEscalatedBody: '{{object}} {{record}} 的一項逾期核准已升級給你。',
  approvalReassignedTitle: '核准已移交給你',
  approvalReassignedBody: '你現在是 {{object}} {{record}} 的核准人。',
  approvalAutoRejectedTitle: '核准已自動駁回',
  approvalAutoRejectedBody: '你的{{object}} {{record}} 已超過退回修改次數上限（{{limit}}），因此被駁回。',
  approvalReturnedTitle: '已退回修改',
  approvalReturnedBody: '你的{{object}} {{record}} 需要修改後才能獲得核准。',
  approvalRequestInfoTitle: '需要補充資訊',
  approvalCommentTitle: '核准有新留言',
  approvalAdminRescueNote: '核准人名單未指向任何人，因此已轉給本組織的管理員：{{reason}}。',
  approvalAdminRescuePositionUnheld: '職位「{{value}}」無人擔任',
  approvalAdminRescueSlotUnresolved: '{{type}}「{{value}}」未解析到任何人',
  approvalAdminRescueNoApprover: '節點上沒有任何核准人解析到具體人員',
  approvalAdminRescueFallbackUnresolved: '宣告的 fallbackApprovers 也未解析到任何人',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers 為 'fallback'，但未宣告 fallbackApprovers",
  approvalAdminRescueReasonSeparator: '；',
  approvalAdminRescueSubmitterExcluded: '唯一解析到的核准人是此請求的提交人，而 excludeSubmitter 會將其排除',
  approvalSubmitterExcludedRemaining: '本步驟設定了 excludeSubmitter，因此提交人已從核准人中移除；由其餘核准人決定。',
  approvalSubmitterExcludedFallback: '本步驟設定了 excludeSubmitter，因此提交人已從核准人中移除；由宣告的 fallbackApprovers 決定。',
  approvalSubmitterExcludedAdministrators: '本步驟設定了 excludeSubmitter，因此提交人已從核准人中移除；由本組織的管理員決定。',
  approvalSubmitterExcludedNoOne: '本步驟設定了 excludeSubmitter，因此提交人已從核准人中移除，且沒有其他人能接手。',
  approvalAutoCancelledRecordDeleted: '已自動取消：本申請所針對的{{object}}記錄「{{record}}」已被刪除',
  approvalNoApprover: '目前還沒有其他人能核准此請求。組織管理員需要新增一名可以核准的成員，再將請求轉交給該成員。',
  approvalNoApproverHolding: '目前還沒有其他人能核准此請求。組織管理員需要新增一名擔任{{who}}的成員，之後由該成員決定。',
  approvalNoApproverTitle: '你的{{object}} {{record}} 暫時無人可以核准',
  approvalApproverTypePosition: '職位',
  approvalApproverTypeTeam: '團隊',
  approvalApproverTypeDepartment: '部門',
  approvalApproverTypeOrgMembershipLevel: '組織成員層級',
  approvalNoApproverSlot: '{{type}}「{{value}}」',
  approvalNoApproverSlotSeparator: '、',
  approvalNoApproverHoldingSlot: '目前還沒有其他人能核准此請求。組織管理員需要新增一名擔任{{type}}「{{value}}」的成員，之後由該成員決定。',
  approvalDecideRefusedSubmitterExcluded: '此請求由你提交，而其核准步驟不允許提交人核准自己的請求，因此你不能核准它。{{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: '此請求由你提交，且你不在其核准人之列，因此不能以管理員身分代為核准它。{{remedy}}',
  approvalDecideRefusedAnotherApprover: '由該步驟的其他核准人決定；如果只有你持有核准席位，請將其轉交給其他人。',
  approvalDecideRefusedOverrideAnotherApprover: '由該步驟的核准人決定。如需改由他人處理，可將其轉交給其他人、駁回它，或撤回後重新送出核准。',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}}如需撤銷，請駁回或撤回該請求。',
  approvalPlatformAdminSlotLabel: '平台管理員',
  approvalActivitySubmitted: '已提交審批',
  approvalActivityApproved: '已核准',
  approvalActivityApprovedStep: '已核准 · {{step}}',
  approvalActivityRejected: '已駁回',
  approvalActivityRejectedStep: '已駁回 · {{step}}',
  approvalActivityRecalled: '已撤回審批請求',
  approvalActivitySentBack: '已退回修改',
  approvalActivitySentBackStep: '已退回修改 · {{step}}',
  approvalActivityResubmitted: '已重新提交審批',
  approvalActivityCancelled: '審批請求已取消',
};

export const arMessages: ApprovalMessages = {
  approvalRequestedTitle: 'مطلوب موافقتك',
  approvalRequestedBody: 'قرار بشأن {{object}} {{record}} بانتظارك.',
  approvalReminderTitle: 'تذكير بالموافقة',
  approvalReminderBody: 'قرار بشأن {{object}} {{record}} لا يزال بانتظارك.',
  approvalSlaBreachedTitle: 'تجاوزت الموافقة مهلتها',
  approvalSlaBreachedBody: 'القرار بشأن {{object}} {{record}} متأخر.',
  approvalStatusMirrorRefusedTitle: 'لم تُكتب حالة الموافقة',
  approvalStatusMirrorRefusedBody: 'رفضت قاعدة أو خطّاف في التطبيق حالة الموافقة على {{object}} {{record}}: {{reason}} غيّر تلك القاعدة أو ذلك الخطّاف لكي تُكتب الحالة.',
  approvalSlaBreachedSubmitterTitle: 'تجاوز طلب الموافقة الخاص بك مهلته',
  approvalSlaBreachedSubmitterBody: '{{object}} {{record}}: نُفِّذ إجراء التصعيد «{{action}}».',
  approvalApprovedTitle: 'تمت الموافقة على الطلب',
  approvalApprovedBody: 'تمت الموافقة على طلبك بشأن {{object}} {{record}}.',
  approvalApprovedWithCommentBody: 'تمت الموافقة على طلبك بشأن {{object}} {{record}}.\n\n{{comment}}',
  approvalRejectedTitle: 'رُفض الطلب',
  approvalRejectedBody: 'رُفض طلبك بشأن {{object}} {{record}}.',
  approvalRejectedWithCommentBody: 'رُفض طلبك بشأن {{object}} {{record}}.\n\n{{comment}}',
  approvalOooSubstitutedTitle: 'وُجِّهت إليك موافقة (نيابةً عن غائب)',
  approvalOooSubstitutedBody: 'أنت تنوب في موافقة على {{object}} {{record}} أثناء غياب {{person}}.',
  approvalOooSkippedTitle: 'وُجِّهت الموافقة إلى مفوَّضك',
  approvalOooSkippedBody: 'وُجِّهت موافقة على {{object}} {{record}} إلى {{person}} أثناء غيابك.',
  approvalEscalatedTitle: 'صُعِّدت إليك موافقة',
  approvalEscalatedBody: 'صُعِّدت إليك موافقة متأخرة على {{object}} {{record}}.',
  approvalReassignedTitle: 'سُلِّمت إليك موافقة',
  approvalReassignedBody: 'أصبحت الآن موافِقًا على {{object}} {{record}}.',
  approvalAutoRejectedTitle: 'رُفضت الموافقة تلقائيًا',
  approvalAutoRejectedBody: 'تجاوز طلبك بشأن {{object}} {{record}} حد المراجعات ({{limit}}) فرُفض.',
  approvalReturnedTitle: 'أُعيد للمراجعة',
  approvalReturnedBody: 'يحتاج طلبك بشأن {{object}} {{record}} إلى تعديل قبل أن تمكن الموافقة عليه.',
  approvalRequestInfoTitle: 'مطلوب مزيد من المعلومات',
  approvalCommentTitle: 'تعليق جديد على موافقة',
  approvalAdminRescueNote: 'وُجِّه إلى مسؤولي هذه المؤسسة لأن قائمة الموافِقين لم تسمِّ أحدًا: {{reason}}.',
  approvalAdminRescuePositionUnheld: 'المنصب «{{value}}» لا يشغله أحد',
  approvalAdminRescueSlotUnresolved: '{{type}} «{{value}}» لم يُحَلّ إلى أحد',
  approvalAdminRescueNoApprover: 'لم يُحَلّ أي موافِق في العقدة إلى شخص',
  approvalAdminRescueFallbackUnresolved: 'ولم تُحَلّ fallbackApprovers المعلنة إلى أحد أيضًا',
  approvalAdminRescueFallbackUndeclared: "قيمة onEmptyApprovers هي 'fallback' لكن لم تُعلَن أي fallbackApprovers",
  approvalAdminRescueReasonSeparator: '؛ ',
  approvalAdminRescueSubmitterExcluded: 'الموافِق الوحيد الذي حُلّ إليه هو مقدِّم الطلب، والذي يستبعده excludeSubmitter',
  approvalSubmitterExcludedRemaining: 'أُزيل مقدِّم الطلب من الموافِقين لأن هذه الخطوة تضبط excludeSubmitter؛ ويبتّ فيه الموافِقون الباقون.',
  approvalSubmitterExcludedFallback: 'أُزيل مقدِّم الطلب من الموافِقين لأن هذه الخطوة تضبط excludeSubmitter؛ ويبتّ فيه fallbackApprovers المعلنون.',
  approvalSubmitterExcludedAdministrators: 'أُزيل مقدِّم الطلب من الموافِقين لأن هذه الخطوة تضبط excludeSubmitter؛ ويبتّ فيه مسؤولو هذه المؤسسة.',
  approvalSubmitterExcludedNoOne: 'أُزيل مقدِّم الطلب من الموافِقين لأن هذه الخطوة تضبط excludeSubmitter، ولا أحد غيره يمكنه تولّيه.',
  approvalAutoCancelledRecordDeleted: 'أُلغي تلقائيًا: حُذف سجل {{object}} «{{record}}» الذي يخصّه هذا الطلب',
  approvalNoApprover: 'لا يمكن لأحد آخر الموافقة على هذا الطلب بعد. يجب على مسؤول المؤسسة إضافة عضو يمكنه الموافقة عليه، ثم إعادة تعيين الطلب إليه.',
  approvalNoApproverHolding: 'لا يمكن لأحد آخر الموافقة على هذا الطلب بعد. يجب على مسؤول المؤسسة إضافة عضو يشغل {{who}}؛ وعندها يمكن لهذا العضو البتّ فيه.',
  approvalNoApproverTitle: 'لا يمكن لأحد الموافقة على طلبك بشأن {{object}} {{record}} بعد',
  approvalApproverTypePosition: 'المنصب',
  approvalApproverTypeTeam: 'الفريق',
  approvalApproverTypeDepartment: 'القسم',
  approvalApproverTypeOrgMembershipLevel: 'مستوى العضوية في المؤسسة',
  approvalNoApproverSlot: '{{type}} «{{value}}»',
  approvalNoApproverSlotSeparator: '، ',
  approvalNoApproverHoldingSlot: 'لا يمكن لأحد آخر الموافقة على هذا الطلب بعد. يجب على مسؤول المؤسسة إضافة عضو يشغل {{type}} «{{value}}»؛ وعندها يمكن لهذا العضو البتّ فيه.',
  approvalDecideRefusedSubmitterExcluded: 'لقد قدّمت هذا الطلب، وخطوة الموافقة فيه لا تسمح لمقدّمه بالموافقة عليه، لذا لا يمكنك الموافقة عليه. {{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: 'لقد قدّمت هذا الطلب ولا تشغل أي مقعد موافقة فيه، لذا لا يمكنك الموافقة عليه عبر صلاحية تجاوز المسؤول. {{remedy}}',
  approvalDecideRefusedAnotherApprover: 'يبتّ فيه موافِق آخر في الخطوة؛ وإن كنت تشغل المقعد الوحيد، فأعد تعيينه إلى شخص آخر.',
  approvalDecideRefusedOverrideAnotherApprover: 'يبتّ فيه موافِق في الخطوة. لنقله، أعد تعيينه إلى شخص آخر أو ارفضه أو استرجعه ثم أرسل السجل للموافقة مجددًا.',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}} لسحبه بدلًا من ذلك، ارفضه أو استرجعه.',
  approvalPlatformAdminSlotLabel: 'مسؤولو المنصة',
  approvalActivitySubmitted: 'أُرسل للموافقة',
  approvalActivityApproved: 'تمت الموافقة',
  approvalActivityApprovedStep: 'تمت الموافقة · {{step}}',
  approvalActivityRejected: 'رُفض',
  approvalActivityRejectedStep: 'رُفض · {{step}}',
  approvalActivityRecalled: 'سُحب طلب الموافقة',
  approvalActivitySentBack: 'أُعيد للمراجعة',
  approvalActivitySentBackStep: 'أُعيد للمراجعة · {{step}}',
  approvalActivityResubmitted: 'أُعيد إرساله للموافقة',
  approvalActivityCancelled: 'أُلغي طلب الموافقة',
};

export const frMessages: ApprovalMessages = {
  approvalRequestedTitle: 'Approbation demandée',
  approvalRequestedBody: 'Une décision sur {{object}} {{record}} vous attend.',
  approvalReminderTitle: 'Rappel d’approbation',
  approvalReminderBody: 'Une décision sur {{object}} {{record}} vous attend toujours.',
  approvalSlaBreachedTitle: 'Délai d’approbation dépassé',
  approvalSlaBreachedBody: 'La décision sur {{object}} {{record}} est en retard.',
  approvalStatusMirrorRefusedTitle: 'Statut d’approbation non écrit',
  approvalStatusMirrorRefusedBody: 'Une règle ou un hook de l’application a refusé le statut d’approbation de {{object}} {{record}} : {{reason}} Modifiez cette règle ou ce hook pour que le statut puisse être écrit.',
  approvalSlaBreachedSubmitterTitle: 'Votre demande d’approbation a dépassé son délai',
  approvalSlaBreachedSubmitterBody: '{{object}} {{record}} : l’action d’escalade « {{action}} » a été exécutée.',
  approvalApprovedTitle: 'Demande approuvée',
  approvalApprovedBody: 'Votre demande sur {{object}} {{record}} a été approuvée.',
  approvalApprovedWithCommentBody: 'Votre demande sur {{object}} {{record}} a été approuvée.\n\n{{comment}}',
  approvalRejectedTitle: 'Demande rejetée',
  approvalRejectedBody: 'Votre demande sur {{object}} {{record}} a été rejetée.',
  approvalRejectedWithCommentBody: 'Votre demande sur {{object}} {{record}} a été rejetée.\n\n{{comment}}',
  approvalOooSubstitutedTitle: 'Approbation qui vous est confiée (remplacement d’absence)',
  approvalOooSubstitutedBody: 'Vous remplacez {{person}}, absent, pour une approbation sur {{object}} {{record}}.',
  approvalOooSkippedTitle: 'Approbation confiée à votre délégué',
  approvalOooSkippedBody: 'Une approbation sur {{object}} {{record}} a été confiée à {{person}} pendant votre absence.',
  approvalEscalatedTitle: 'Approbation escaladée vers vous',
  approvalEscalatedBody: 'Une approbation en retard sur {{object}} {{record}} vous a été escaladée.',
  approvalReassignedTitle: 'Approbation qui vous est transmise',
  approvalReassignedBody: 'Vous êtes désormais approbateur de {{object}} {{record}}.',
  approvalAutoRejectedTitle: 'Approbation rejetée automatiquement',
  approvalAutoRejectedBody: 'Votre demande sur {{object}} {{record}} a dépassé la limite de révisions ({{limit}}) et a été rejetée.',
  approvalReturnedTitle: 'Renvoyé pour révision',
  approvalReturnedBody: 'Votre demande sur {{object}} {{record}} doit être retravaillée avant de pouvoir être approuvée.',
  approvalRequestInfoTitle: 'Informations complémentaires demandées',
  approvalCommentTitle: 'Nouveau commentaire sur une approbation',
  approvalAdminRescueNote: 'Confiée aux administrateurs de cette organisation, car la liste d’approbateurs ne désignait personne : {{reason}}.',
  approvalAdminRescuePositionUnheld: 'le poste « {{value}} » n’a pas de titulaire',
  approvalAdminRescueSlotUnresolved: '{{type}} « {{value}} » ne correspondait à personne',
  approvalAdminRescueNoApprover: 'aucun approbateur du nœud ne correspondait à une personne',
  approvalAdminRescueFallbackUnresolved: 'les fallbackApprovers déclarés ne correspondaient à personne non plus',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers vaut 'fallback' mais aucun fallbackApprovers n’est déclaré",
  approvalAdminRescueReasonSeparator: ' ; ',
  approvalAdminRescueSubmitterExcluded: 'le seul approbateur trouvé était le demandeur, qu’excludeSubmitter retire',
  approvalSubmitterExcludedRemaining: 'Le demandeur a été retiré des approbateurs, car cette étape définit excludeSubmitter ; les autres approbateurs décident.',
  approvalSubmitterExcludedFallback: 'Le demandeur a été retiré des approbateurs, car cette étape définit excludeSubmitter ; les fallbackApprovers déclarés décident.',
  approvalSubmitterExcludedAdministrators: 'Le demandeur a été retiré des approbateurs, car cette étape définit excludeSubmitter ; les administrateurs de cette organisation décident.',
  approvalSubmitterExcludedNoOne: 'Le demandeur a été retiré des approbateurs, car cette étape définit excludeSubmitter, et personne d’autre ne peut la prendre.',
  approvalAutoCancelledRecordDeleted: 'Annulée automatiquement : l’enregistrement {{object}} « {{record}} » concerné par cette demande a été supprimé',
  approvalNoApprover: 'Personne d’autre ne peut encore approuver cette demande. Un administrateur de l’organisation doit ajouter un membre qui peut l’approuver, puis lui réattribuer la demande.',
  approvalNoApproverHolding: 'Personne d’autre ne peut encore approuver cette demande. Un administrateur de l’organisation doit ajouter un membre qui occupe {{who}} ; ce membre pourra alors la décider.',
  approvalNoApproverTitle: 'Personne ne peut encore approuver votre demande sur {{object}} {{record}}',
  approvalApproverTypePosition: 'le poste',
  approvalApproverTypeTeam: 'l’équipe',
  approvalApproverTypeDepartment: 'le département',
  approvalApproverTypeOrgMembershipLevel: 'le niveau d’adhésion à l’organisation',
  approvalNoApproverSlot: '{{type}} « {{value}} »',
  approvalNoApproverSlotSeparator: ', ',
  approvalNoApproverHoldingSlot: 'Personne d’autre ne peut encore approuver cette demande. Un administrateur de l’organisation doit ajouter un membre qui occupe {{type}} « {{value}} » ; ce membre pourra alors la décider.',
  approvalDecideRefusedSubmitterExcluded: 'Vous avez soumis cette demande, et son étape d’approbation interdit à son demandeur de l’approuver ; vous ne pouvez donc pas l’approuver. {{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: 'Vous avez soumis cette demande et n’y occupez aucun poste d’approbation ; vous ne pouvez donc pas l’approuver par la dérogation administrateur. {{remedy}}',
  approvalDecideRefusedAnotherApprover: 'Un autre approbateur de l’étape la décide ; si vous occupez le seul poste, réattribuez-la à quelqu’un d’autre.',
  approvalDecideRefusedOverrideAnotherApprover: 'Un approbateur de l’étape la décide. Pour la déplacer, réattribuez-la à quelqu’un d’autre, rejetez-la, ou rappelez-la et renvoyez l’enregistrement en approbation.',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}} Pour la retirer plutôt, rejetez-la ou rappelez-la.',
  approvalPlatformAdminSlotLabel: 'Administrateurs de la plateforme',
  approvalActivitySubmitted: 'Soumis pour approbation',
  approvalActivityApproved: 'Approuvé',
  approvalActivityApprovedStep: 'Approuvé · {{step}}',
  approvalActivityRejected: 'Rejeté',
  approvalActivityRejectedStep: 'Rejeté · {{step}}',
  approvalActivityRecalled: 'Demande d’approbation retirée',
  approvalActivitySentBack: 'Renvoyé pour révision',
  approvalActivitySentBackStep: 'Renvoyé pour révision · {{step}}',
  approvalActivityResubmitted: 'Soumis à nouveau pour approbation',
  approvalActivityCancelled: 'Demande d’approbation annulée',
};

export const ptBRMessages: ApprovalMessages = {
  approvalRequestedTitle: 'Aprovação solicitada',
  approvalRequestedBody: 'Uma decisão sobre {{object}} {{record}} está aguardando você.',
  approvalReminderTitle: 'Lembrete de aprovação',
  approvalReminderBody: 'Uma decisão sobre {{object}} {{record}} ainda está aguardando você.',
  approvalSlaBreachedTitle: 'Prazo de aprovação estourado',
  approvalSlaBreachedBody: 'A decisão sobre {{object}} {{record}} está atrasada.',
  approvalStatusMirrorRefusedTitle: 'Status de aprovação não gravado',
  approvalStatusMirrorRefusedBody: 'Uma regra ou um hook do aplicativo recusou o status de aprovação de {{object}} {{record}}: {{reason}} Altere essa regra ou esse hook para que o status possa ser gravado.',
  approvalSlaBreachedSubmitterTitle: 'Sua solicitação de aprovação estourou o prazo',
  approvalSlaBreachedSubmitterBody: '{{object}} {{record}}: a ação de escalonamento "{{action}}" foi executada.',
  approvalApprovedTitle: 'Solicitação aprovada',
  approvalApprovedBody: 'Sua solicitação sobre {{object}} {{record}} foi aprovada.',
  approvalApprovedWithCommentBody: 'Sua solicitação sobre {{object}} {{record}} foi aprovada.\n\n{{comment}}',
  approvalRejectedTitle: 'Solicitação rejeitada',
  approvalRejectedBody: 'Sua solicitação sobre {{object}} {{record}} foi rejeitada.',
  approvalRejectedWithCommentBody: 'Sua solicitação sobre {{object}} {{record}} foi rejeitada.\n\n{{comment}}',
  approvalOooSubstitutedTitle: 'Aprovação encaminhada a você (substituição por ausência)',
  approvalOooSubstitutedBody: 'Você está cobrindo uma aprovação de {{object}} {{record}} enquanto {{person}} está ausente.',
  approvalOooSkippedTitle: 'Aprovação encaminhada ao seu delegado',
  approvalOooSkippedBody: 'Uma aprovação de {{object}} {{record}} foi encaminhada a {{person}} enquanto você está ausente.',
  approvalEscalatedTitle: 'Aprovação escalonada para você',
  approvalEscalatedBody: 'Uma aprovação atrasada de {{object}} {{record}} foi escalonada para você.',
  approvalReassignedTitle: 'Aprovação repassada a você',
  approvalReassignedBody: 'Agora você é aprovador de {{object}} {{record}}.',
  approvalAutoRejectedTitle: 'Aprovação rejeitada automaticamente',
  approvalAutoRejectedBody: 'Sua solicitação sobre {{object}} {{record}} excedeu o limite de revisões ({{limit}}) e foi rejeitada.',
  approvalReturnedTitle: 'Devolvido para revisão',
  approvalReturnedBody: 'Sua solicitação sobre {{object}} {{record}} precisa de ajustes antes de poder ser aprovada.',
  approvalRequestInfoTitle: 'Mais informações solicitadas',
  approvalCommentTitle: 'Novo comentário em uma aprovação',
  approvalAdminRescueNote: 'Encaminhada aos administradores desta organização porque a lista de aprovadores não indicava ninguém: {{reason}}.',
  approvalAdminRescuePositionUnheld: 'o cargo "{{value}}" não tem ocupante',
  approvalAdminRescueSlotUnresolved: '{{type}} "{{value}}" não correspondeu a ninguém',
  approvalAdminRescueNoApprover: 'nenhum aprovador do nó correspondeu a uma pessoa',
  approvalAdminRescueFallbackUnresolved: 'tampouco os fallbackApprovers declarados corresponderam a ninguém',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers é 'fallback', mas nenhum fallbackApprovers foi declarado",
  approvalAdminRescueReasonSeparator: '; ',
  approvalAdminRescueSubmitterExcluded: 'o único aprovador encontrado foi o solicitante, que excludeSubmitter remove',
  approvalSubmitterExcludedRemaining: 'O solicitante foi removido dos aprovadores porque esta etapa define excludeSubmitter; os demais aprovadores decidem.',
  approvalSubmitterExcludedFallback: 'O solicitante foi removido dos aprovadores porque esta etapa define excludeSubmitter; os fallbackApprovers declarados decidem.',
  approvalSubmitterExcludedAdministrators: 'O solicitante foi removido dos aprovadores porque esta etapa define excludeSubmitter; os administradores desta organização decidem.',
  approvalSubmitterExcludedNoOne: 'O solicitante foi removido dos aprovadores porque esta etapa define excludeSubmitter, e ninguém mais pode assumi-la.',
  approvalAutoCancelledRecordDeleted: "Cancelada automaticamente: o registro de {{object}} '{{record}}' a que esta solicitação se refere foi excluído",
  approvalNoApprover: 'Ninguém mais pode aprovar esta solicitação ainda. Um administrador da organização precisa adicionar um membro que possa aprová-la e depois reatribuir a solicitação a ele.',
  approvalNoApproverHolding: 'Ninguém mais pode aprovar esta solicitação ainda. Um administrador da organização precisa adicionar um membro que ocupe {{who}}; esse membro poderá então decidi-la.',
  approvalNoApproverTitle: 'Ninguém pode aprovar ainda sua solicitação sobre {{object}} {{record}}',
  approvalApproverTypePosition: 'o cargo',
  approvalApproverTypeTeam: 'a equipe',
  approvalApproverTypeDepartment: 'o departamento',
  approvalApproverTypeOrgMembershipLevel: 'o nível de associação à organização',
  approvalNoApproverSlot: '{{type}} "{{value}}"',
  approvalNoApproverSlotSeparator: ', ',
  approvalNoApproverHoldingSlot: 'Ninguém mais pode aprovar esta solicitação ainda. Um administrador da organização precisa adicionar um membro que ocupe {{type}} "{{value}}"; esse membro poderá então decidi-la.',
  approvalDecideRefusedSubmitterExcluded: 'Você enviou esta solicitação, e a etapa de aprovação dela não permite que quem a enviou a aprove, então você não pode aprová-la. {{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: 'Você enviou esta solicitação e não ocupa nenhuma vaga de aprovação nela, então não pode aprová-la pela substituição de administrador. {{remedy}}',
  approvalDecideRefusedAnotherApprover: 'Outro aprovador da etapa a decide; se você ocupa a única vaga, reatribua-a a outra pessoa.',
  approvalDecideRefusedOverrideAnotherApprover: 'Um aprovador da etapa a decide. Para movê-la, reatribua-a a outra pessoa, rejeite-a ou recolha-a e envie o registro para aprovação novamente.',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}} Para retirá-la em vez disso, rejeite-a ou recolha-a.',
  approvalPlatformAdminSlotLabel: 'Administradores da plataforma',
  approvalActivitySubmitted: 'Enviado para aprovação',
  approvalActivityApproved: 'Aprovado',
  approvalActivityApprovedStep: 'Aprovado · {{step}}',
  approvalActivityRejected: 'Rejeitado',
  approvalActivityRejectedStep: 'Rejeitado · {{step}}',
  approvalActivityRecalled: 'Solicitação de aprovação retirada',
  approvalActivitySentBack: 'Devolvido para revisão',
  approvalActivitySentBackStep: 'Devolvido para revisão · {{step}}',
  approvalActivityResubmitted: 'Reenviado para aprovação',
  approvalActivityCancelled: 'Solicitação de aprovação cancelada',
};

export const ruMessages: ApprovalMessages = {
  approvalRequestedTitle: 'Требуется согласование',
  approvalRequestedBody: 'Решение по {{object}} {{record}} ждёт вас.',
  approvalReminderTitle: 'Напоминание о согласовании',
  approvalReminderBody: 'Решение по {{object}} {{record}} всё ещё ждёт вас.',
  approvalSlaBreachedTitle: 'Срок согласования нарушен',
  approvalSlaBreachedBody: 'Решение по {{object}} {{record}} просрочено.',
  approvalStatusMirrorRefusedTitle: 'Статус согласования не записан',
  approvalStatusMirrorRefusedBody: 'Правило или хук приложения отклонили статус согласования для {{object}} {{record}}: {{reason}} Измените это правило или хук, чтобы статус можно было записать.',
  approvalSlaBreachedSubmitterTitle: 'Ваш запрос на согласование нарушил срок',
  approvalSlaBreachedSubmitterBody: '{{object}} {{record}}: выполнено действие эскалации «{{action}}».',
  approvalApprovedTitle: 'Запрос одобрен',
  approvalApprovedBody: 'Ваш запрос по {{object}} {{record}} одобрен.',
  approvalApprovedWithCommentBody: 'Ваш запрос по {{object}} {{record}} одобрен.\n\n{{comment}}',
  approvalRejectedTitle: 'Запрос отклонён',
  approvalRejectedBody: 'Ваш запрос по {{object}} {{record}} отклонён.',
  approvalRejectedWithCommentBody: 'Ваш запрос по {{object}} {{record}} отклонён.\n\n{{comment}}',
  approvalOooSubstitutedTitle: 'Согласование передано вам (замена на время отсутствия)',
  approvalOooSubstitutedBody: 'Вы замещаете {{person}} в согласовании по {{object}} {{record}} на время отсутствия.',
  approvalOooSkippedTitle: 'Согласование передано вашему заместителю',
  approvalOooSkippedBody: 'Согласование по {{object}} {{record}} передано {{person}} на время вашего отсутствия.',
  approvalEscalatedTitle: 'Согласование эскалировано вам',
  approvalEscalatedBody: 'Вам эскалировано просроченное согласование по {{object}} {{record}}.',
  approvalReassignedTitle: 'Согласование передано вам',
  approvalReassignedBody: 'Теперь вы согласующий по {{object}} {{record}}.',
  approvalAutoRejectedTitle: 'Согласование отклонено автоматически',
  approvalAutoRejectedBody: 'Ваш запрос по {{object}} {{record}} превысил лимит доработок ({{limit}}) и был отклонён.',
  approvalReturnedTitle: 'Возвращено на доработку',
  approvalReturnedBody: 'Ваш запрос по {{object}} {{record}} нужно доработать, прежде чем его можно будет одобрить.',
  approvalRequestInfoTitle: 'Запрошены дополнительные сведения',
  approvalCommentTitle: 'Новый комментарий к согласованию',
  approvalAdminRescueNote: 'Передано администраторам этой организации, так как список согласующих никого не указал: {{reason}}.',
  approvalAdminRescuePositionUnheld: 'должность «{{value}}» никто не занимает',
  approvalAdminRescueSlotUnresolved: '{{type}} «{{value}}» не указал ни на кого',
  approvalAdminRescueNoApprover: 'ни один согласующий узла не указал на человека',
  approvalAdminRescueFallbackUnresolved: 'объявленные fallbackApprovers тоже ни на кого не указали',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers равен 'fallback', но fallbackApprovers не объявлены",
  approvalAdminRescueReasonSeparator: '; ',
  approvalAdminRescueSubmitterExcluded: 'единственным найденным согласующим оказался отправитель запроса, которого исключает excludeSubmitter',
  approvalSubmitterExcludedRemaining: 'Отправитель запроса исключён из согласующих, так как на этом этапе задан excludeSubmitter; решают остальные согласующие.',
  approvalSubmitterExcludedFallback: 'Отправитель запроса исключён из согласующих, так как на этом этапе задан excludeSubmitter; решают объявленные fallbackApprovers.',
  approvalSubmitterExcludedAdministrators: 'Отправитель запроса исключён из согласующих, так как на этом этапе задан excludeSubmitter; решают администраторы этой организации.',
  approvalSubmitterExcludedNoOne: 'Отправитель запроса исключён из согласующих, так как на этом этапе задан excludeSubmitter, и больше никто не может его взять.',
  approvalAutoCancelledRecordDeleted: 'Отменён автоматически: запись {{object}} «{{record}}», к которой относится этот запрос, удалена',
  approvalNoApprover: 'Пока больше никто не может согласовать этот запрос. Администратор организации должен добавить участника, который может его согласовать, и переназначить запрос на него.',
  approvalNoApproverHolding: 'Пока больше никто не может согласовать этот запрос. Администратор организации должен добавить участника, занимающего {{who}}; затем этот участник сможет принять решение.',
  approvalNoApproverTitle: 'Ваш запрос по {{object}} {{record}} пока некому согласовать',
  approvalApproverTypePosition: 'должность',
  approvalApproverTypeTeam: 'команду',
  approvalApproverTypeDepartment: 'подразделение',
  approvalApproverTypeOrgMembershipLevel: 'уровень членства в организации',
  approvalNoApproverSlot: '{{type}} «{{value}}»',
  approvalNoApproverSlotSeparator: ', ',
  approvalNoApproverHoldingSlot: 'Пока больше никто не может согласовать этот запрос. Администратор организации должен добавить участника, занимающего {{type}} «{{value}}»; затем этот участник сможет принять решение.',
  approvalDecideRefusedSubmitterExcluded: 'Вы отправили этот запрос, а его шаг согласования не позволяет отправителю согласовать его, поэтому вы не можете его согласовать. {{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: 'Вы отправили этот запрос и не занимаете в нём места согласующего, поэтому не можете согласовать его через права администратора. {{remedy}}',
  approvalDecideRefusedAnotherApprover: 'Решение принимает другой согласующий шага; если единственное место занимаете вы, переназначьте его на кого-то другого.',
  approvalDecideRefusedOverrideAnotherApprover: 'Решение принимает согласующий шага. Чтобы передать запрос, переназначьте его на кого-то другого, отклоните его или отзовите и отправьте запись на согласование заново.',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}} Чтобы вместо этого отозвать его, отклоните или отзовите запрос.',
  approvalPlatformAdminSlotLabel: 'Администраторы платформы',
  approvalActivitySubmitted: 'Отправлено на согласование',
  approvalActivityApproved: 'Одобрено',
  approvalActivityApprovedStep: 'Одобрено · {{step}}',
  approvalActivityRejected: 'Отклонено',
  approvalActivityRejectedStep: 'Отклонено · {{step}}',
  approvalActivityRecalled: 'Запрос на согласование отозван',
  approvalActivitySentBack: 'Возвращено на доработку',
  approvalActivitySentBackStep: 'Возвращено на доработку · {{step}}',
  approvalActivityResubmitted: 'Повторно отправлено на согласование',
  approvalActivityCancelled: 'Запрос на согласование отменён',
};

export const deMessages: ApprovalMessages = {
  approvalRequestedTitle: 'Genehmigung angefordert',
  approvalRequestedBody: 'Eine Entscheidung zu {{object}} {{record}} wartet auf Sie.',
  approvalReminderTitle: 'Genehmigungserinnerung',
  approvalReminderBody: 'Eine Entscheidung zu {{object}} {{record}} wartet noch auf Sie.',
  approvalSlaBreachedTitle: 'Genehmigungsfrist überschritten',
  approvalSlaBreachedBody: 'Die Entscheidung zu {{object}} {{record}} ist überfällig.',
  approvalStatusMirrorRefusedTitle: 'Genehmigungsstatus nicht geschrieben',
  approvalStatusMirrorRefusedBody: 'Eine Regel oder ein Hook der App hat den Genehmigungsstatus von {{object}} {{record}} abgelehnt: {{reason}} Ändern Sie diese Regel oder diesen Hook, damit der Status geschrieben werden kann.',
  approvalSlaBreachedSubmitterTitle: 'Ihre Genehmigungsanfrage hat ihre Frist überschritten',
  approvalSlaBreachedSubmitterBody: '{{object}} {{record}}: Die Eskalationsaktion „{{action}}“ wurde ausgeführt.',
  approvalApprovedTitle: 'Anfrage genehmigt',
  approvalApprovedBody: 'Ihre Anfrage zu {{object}} {{record}} wurde genehmigt.',
  approvalApprovedWithCommentBody: 'Ihre Anfrage zu {{object}} {{record}} wurde genehmigt.\n\n{{comment}}',
  approvalRejectedTitle: 'Anfrage abgelehnt',
  approvalRejectedBody: 'Ihre Anfrage zu {{object}} {{record}} wurde abgelehnt.',
  approvalRejectedWithCommentBody: 'Ihre Anfrage zu {{object}} {{record}} wurde abgelehnt.\n\n{{comment}}',
  approvalOooSubstitutedTitle: 'Genehmigung an Sie weitergeleitet (Abwesenheitsvertretung)',
  approvalOooSubstitutedBody: 'Sie vertreten {{person}} während der Abwesenheit bei einer Genehmigung zu {{object}} {{record}}.',
  approvalOooSkippedTitle: 'Genehmigung an Ihre Vertretung weitergeleitet',
  approvalOooSkippedBody: 'Eine Genehmigung zu {{object}} {{record}} wurde während Ihrer Abwesenheit an {{person}} weitergeleitet.',
  approvalEscalatedTitle: 'Genehmigung an Sie eskaliert',
  approvalEscalatedBody: 'Eine überfällige Genehmigung zu {{object}} {{record}} wurde an Sie eskaliert.',
  approvalReassignedTitle: 'Genehmigung an Sie übergeben',
  approvalReassignedBody: 'Sie sind jetzt Genehmiger für {{object}} {{record}}.',
  approvalAutoRejectedTitle: 'Genehmigung automatisch abgelehnt',
  approvalAutoRejectedBody: 'Ihre Anfrage zu {{object}} {{record}} hat das Überarbeitungslimit ({{limit}}) überschritten und wurde abgelehnt.',
  approvalReturnedTitle: 'Zur Überarbeitung zurückgesendet',
  approvalReturnedBody: 'Ihre Anfrage zu {{object}} {{record}} muss überarbeitet werden, bevor sie genehmigt werden kann.',
  approvalRequestInfoTitle: 'Weitere Informationen angefordert',
  approvalCommentTitle: 'Neuer Kommentar zu einer Genehmigung',
  approvalAdminRescueNote: 'An die Administratoren dieser Organisation weitergeleitet, weil die Genehmigerliste niemanden nannte: {{reason}}.',
  approvalAdminRescuePositionUnheld: 'die Position „{{value}}“ hat keinen Inhaber',
  approvalAdminRescueSlotUnresolved: '{{type}} „{{value}}“ ergab niemanden',
  approvalAdminRescueNoApprover: 'kein Genehmiger des Knotens ergab eine Person',
  approvalAdminRescueFallbackUnresolved: 'auch die deklarierten fallbackApprovers ergaben niemanden',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers ist 'fallback', aber es sind keine fallbackApprovers deklariert",
  approvalAdminRescueReasonSeparator: '; ',
  approvalAdminRescueSubmitterExcluded: 'der einzige ermittelte Genehmiger war der Einreicher, den excludeSubmitter entfernt',
  approvalSubmitterExcludedRemaining: 'Der Einreicher wurde aus den Genehmigern entfernt, weil dieser Schritt excludeSubmitter setzt; die übrigen Genehmiger entscheiden.',
  approvalSubmitterExcludedFallback: 'Der Einreicher wurde aus den Genehmigern entfernt, weil dieser Schritt excludeSubmitter setzt; die deklarierten fallbackApprovers entscheiden.',
  approvalSubmitterExcludedAdministrators: 'Der Einreicher wurde aus den Genehmigern entfernt, weil dieser Schritt excludeSubmitter setzt; die Administratoren dieser Organisation entscheiden.',
  approvalSubmitterExcludedNoOne: 'Der Einreicher wurde aus den Genehmigern entfernt, weil dieser Schritt excludeSubmitter setzt, und niemand sonst kann sie übernehmen.',
  approvalAutoCancelledRecordDeleted: 'Automatisch abgebrochen: Der {{object}}-Datensatz „{{record}}“, auf den sich diese Anfrage bezieht, wurde gelöscht',
  approvalNoApprover: 'Noch kann niemand sonst diese Anfrage genehmigen. Ein Administrator der Organisation muss ein Mitglied hinzufügen, das sie genehmigen kann, und ihm die Anfrage dann neu zuweisen.',
  approvalNoApproverHolding: 'Noch kann niemand sonst diese Anfrage genehmigen. Ein Administrator der Organisation muss ein Mitglied hinzufügen, das {{who}} innehat; dieses Mitglied kann dann darüber entscheiden.',
  approvalNoApproverTitle: 'Noch kann niemand Ihre Anfrage zu {{object}} {{record}} genehmigen',
  approvalApproverTypePosition: 'die Position',
  approvalApproverTypeTeam: 'das Team',
  approvalApproverTypeDepartment: 'die Abteilung',
  approvalApproverTypeOrgMembershipLevel: 'die Mitgliedschaftsstufe in der Organisation',
  approvalNoApproverSlot: '{{type}} „{{value}}“',
  approvalNoApproverSlotSeparator: ', ',
  approvalNoApproverHoldingSlot: 'Noch kann niemand sonst diese Anfrage genehmigen. Ein Administrator der Organisation muss ein Mitglied hinzufügen, das {{type}} „{{value}}“ innehat; dieses Mitglied kann dann darüber entscheiden.',
  approvalDecideRefusedSubmitterExcluded: 'Sie haben diese Anfrage eingereicht, und ihr Genehmigungsschritt lässt den Einreicher sie nicht genehmigen, daher können Sie sie nicht genehmigen. {{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: 'Sie haben diese Anfrage eingereicht und haben keinen Platz darin inne, daher können Sie sie nicht über die Administratorüberschreibung genehmigen. {{remedy}}',
  approvalDecideRefusedAnotherApprover: 'Ein anderer Genehmiger des Schritts entscheidet darüber; wenn Sie den einzigen Platz innehaben, weisen Sie ihn jemand anderem zu.',
  approvalDecideRefusedOverrideAnotherApprover: 'Ein Genehmiger des Schritts entscheidet darüber. Um sie zu verschieben, weisen Sie sie jemand anderem zu, lehnen Sie sie ab, oder rufen Sie sie zurück und reichen Sie den Datensatz erneut zur Genehmigung ein.',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}} Um sie stattdessen zurückzuziehen, lehnen Sie sie ab oder rufen Sie sie zurück.',
  approvalPlatformAdminSlotLabel: 'Plattformadministratoren',
  approvalActivitySubmitted: 'Zur Genehmigung eingereicht',
  approvalActivityApproved: 'Genehmigt',
  approvalActivityApprovedStep: 'Genehmigt · {{step}}',
  approvalActivityRejected: 'Abgelehnt',
  approvalActivityRejectedStep: 'Abgelehnt · {{step}}',
  approvalActivityRecalled: 'Genehmigungsanfrage zurückgezogen',
  approvalActivitySentBack: 'Zur Überarbeitung zurückgesendet',
  approvalActivitySentBackStep: 'Zur Überarbeitung zurückgesendet · {{step}}',
  approvalActivityResubmitted: 'Erneut zur Genehmigung eingereicht',
  approvalActivityCancelled: 'Genehmigungsanfrage storniert',
};

export const koMessages: ApprovalMessages = {
  approvalRequestedTitle: '승인 요청',
  approvalRequestedBody: '{{object}} {{record}}에 대한 결정이 회원님을 기다리고 있습니다.',
  approvalReminderTitle: '승인 알림',
  approvalReminderBody: '{{object}} {{record}}에 대한 결정이 아직 회원님을 기다리고 있습니다.',
  approvalSlaBreachedTitle: '승인 기한 초과',
  approvalSlaBreachedBody: '{{object}} {{record}}에 대한 결정이 기한을 넘겼습니다.',
  approvalStatusMirrorRefusedTitle: '승인 상태를 기록하지 못했습니다',
  approvalStatusMirrorRefusedBody: '앱의 규칙 또는 훅이 {{object}} {{record}}의 승인 상태를 거부했습니다: {{reason}} 상태를 기록할 수 있도록 해당 규칙 또는 훅을 변경하세요.',
  approvalSlaBreachedSubmitterTitle: '승인 요청이 기한을 넘겼습니다',
  approvalSlaBreachedSubmitterBody: "{{object}} {{record}}: 에스컬레이션 작업 '{{action}}'이(가) 실행되었습니다.",
  approvalApprovedTitle: '요청 승인됨',
  approvalApprovedBody: '{{object}} {{record}}이(가) 승인되었습니다.',
  approvalApprovedWithCommentBody: '{{object}} {{record}}이(가) 승인되었습니다.\n\n{{comment}}',
  approvalRejectedTitle: '요청 반려됨',
  approvalRejectedBody: '{{object}} {{record}}이(가) 반려되었습니다.',
  approvalRejectedWithCommentBody: '{{object}} {{record}}이(가) 반려되었습니다.\n\n{{comment}}',
  approvalOooSubstitutedTitle: '승인이 회원님께 넘어왔습니다(부재 대리)',
  approvalOooSubstitutedBody: '{{person}} 님이 부재 중이라 {{object}} {{record}}의 승인을 대신 처리합니다.',
  approvalOooSkippedTitle: '승인이 대리인에게 넘어갔습니다',
  approvalOooSkippedBody: '부재 중이라 {{object}} {{record}}의 승인이 {{person}} 님에게 넘어갔습니다.',
  approvalEscalatedTitle: '승인이 회원님께 에스컬레이션되었습니다',
  approvalEscalatedBody: '{{object}} {{record}}의 기한이 지난 승인이 회원님께 에스컬레이션되었습니다.',
  approvalReassignedTitle: '승인이 회원님께 넘어왔습니다',
  approvalReassignedBody: '이제 {{object}} {{record}}의 승인자입니다.',
  approvalAutoRejectedTitle: '승인이 자동 반려되었습니다',
  approvalAutoRejectedBody: '{{object}} {{record}}이(가) 수정 횟수 한도({{limit}})를 넘어 반려되었습니다.',
  approvalReturnedTitle: '수정 요청됨',
  approvalReturnedBody: '{{object}} {{record}}을(를) 승인받으려면 먼저 수정해야 합니다.',
  approvalRequestInfoTitle: '추가 정보 요청',
  approvalCommentTitle: '승인에 새 댓글이 있습니다',
  approvalAdminRescueNote: '승인자 명단이 아무도 가리키지 않아 이 조직의 관리자에게 넘겼습니다: {{reason}}.',
  approvalAdminRescuePositionUnheld: "직위 '{{value}}'을(를) 맡은 사람이 없음",
  approvalAdminRescueSlotUnresolved: "{{type}} '{{value}}'이(가) 아무에게도 해석되지 않음",
  approvalAdminRescueNoApprover: '노드의 어떤 승인자도 특정 인물로 해석되지 않음',
  approvalAdminRescueFallbackUnresolved: '선언된 fallbackApprovers도 아무에게도 해석되지 않음',
  approvalAdminRescueFallbackUndeclared: "onEmptyApprovers가 'fallback'이지만 fallbackApprovers가 선언되지 않음",
  approvalAdminRescueReasonSeparator: '; ',
  approvalAdminRescueSubmitterExcluded: '해석된 유일한 승인자가 이 요청의 제출자였고, excludeSubmitter가 제출자를 제외함',
  approvalSubmitterExcludedRemaining: '이 단계에 excludeSubmitter가 설정되어 있어 제출자가 승인자에서 제외되었습니다. 나머지 승인자가 결정합니다.',
  approvalSubmitterExcludedFallback: '이 단계에 excludeSubmitter가 설정되어 있어 제출자가 승인자에서 제외되었습니다. 선언된 fallbackApprovers가 결정합니다.',
  approvalSubmitterExcludedAdministrators: '이 단계에 excludeSubmitter가 설정되어 있어 제출자가 승인자에서 제외되었습니다. 이 조직의 관리자가 결정합니다.',
  approvalSubmitterExcludedNoOne: '이 단계에 excludeSubmitter가 설정되어 있어 제출자가 승인자에서 제외되었으며, 다른 누구도 맡을 수 없습니다.',
  approvalAutoCancelledRecordDeleted: '자동 취소됨: 이 요청의 대상인 {{object}} 레코드 \'{{record}}\'이(가) 삭제되었습니다',
  approvalNoApprover: '아직 다른 누구도 이 요청을 승인할 수 없습니다. 조직 관리자가 승인할 수 있는 구성원을 추가한 뒤 요청을 그 구성원에게 재할당해야 합니다.',
  approvalNoApproverHolding: '아직 다른 누구도 이 요청을 승인할 수 없습니다. 조직 관리자가 {{who}}을(를) 맡은 구성원을 추가해야 하며, 그러면 그 구성원이 결정할 수 있습니다.',
  approvalNoApproverTitle: '아직 {{object}} {{record}}을(를) 승인할 수 있는 사람이 없습니다',
  approvalApproverTypePosition: '직위',
  approvalApproverTypeTeam: '팀',
  approvalApproverTypeDepartment: '부서',
  approvalApproverTypeOrgMembershipLevel: '조직 구성원 등급',
  approvalNoApproverSlot: "{{type}} '{{value}}'",
  approvalNoApproverSlotSeparator: ', ',
  approvalNoApproverHoldingSlot: "아직 다른 누구도 이 요청을 승인할 수 없습니다. 조직 관리자가 {{type}} '{{value}}'을(를) 맡은 구성원을 추가해야 하며, 그러면 그 구성원이 결정할 수 있습니다.",
  approvalDecideRefusedSubmitterExcluded: '이 요청은 회원님이 제출한 것이며, 해당 승인 단계는 제출자가 자신의 요청을 승인하지 못하게 하므로 회원님은 승인할 수 없습니다. {{remedy}}',
  approvalDecideRefusedOverrideOwnRequest: '이 요청은 회원님이 제출한 것이며 회원님은 이 요청의 승인자가 아니므로, 관리자 재정의로 승인할 수 없습니다. {{remedy}}',
  approvalDecideRefusedAnotherApprover: '이 단계의 다른 승인자가 결정합니다. 회원님만 승인 자리를 맡고 있다면 다른 사람에게 재할당하세요.',
  approvalDecideRefusedOverrideAnotherApprover: '이 단계의 승인자가 결정합니다. 옮기려면 다른 사람에게 재할당하거나, 반려하거나, 회수한 뒤 레코드를 다시 승인 요청하세요.',
  approvalDecideRefusedOverrideWithdraw: '{{remedy}} 대신 철회하려면 반려하거나 회수하세요.',
  approvalPlatformAdminSlotLabel: '플랫폼 관리자',
  approvalActivitySubmitted: '승인 요청됨',
  approvalActivityApproved: '승인됨',
  approvalActivityApprovedStep: '승인됨 · {{step}}',
  approvalActivityRejected: '반려됨',
  approvalActivityRejectedStep: '반려됨 · {{step}}',
  approvalActivityRecalled: '승인 요청 회수됨',
  approvalActivitySentBack: '수정 요청됨',
  approvalActivitySentBackStep: '수정 요청됨 · {{step}}',
  approvalActivityResubmitted: '승인 재요청됨',
  approvalActivityCancelled: '승인 요청 취소됨',
};

/** The shipped locales, keyed as the bundle beside this file keys them. */
export const approvalMessages: Readonly<Record<'en' | 'zh-CN' | 'ja-JP' | 'es-ES' | 'zh-Hant' | 'ar' | 'fr' | 'pt-BR' | 'ru' | 'de' | 'ko', ShippedMessages>> = {
  en: enMessages,
  'zh-CN': withSlotLists(zhCNMessages),
  'ja-JP': withSlotLists(jaJPMessages),
  'es-ES': withSlotLists(esESMessages),
  'zh-Hant': withSlotLists(zhHantMessages),
  ar: withSlotLists(arMessages),
  fr: withSlotLists(frMessages),
  'pt-BR': withSlotLists(ptBRMessages),
  ru: withSlotLists(ruMessages),
  de: withSlotLists(deMessages),
  ko: withSlotLists(koMessages),
};
