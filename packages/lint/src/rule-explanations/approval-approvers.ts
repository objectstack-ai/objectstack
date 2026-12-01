// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Approval approvers (`validate-approval-approvers.ts`) ───────────────────

/**
 * How an operator populates `sys_user.manager_id` — the `manager` arm's
 * remedy, which its `fix:` line printed whole until it became one line. The
 * measurement behind each graded route is the docblock above `MANAGER_ONLY_FIX`
 * in `validate-approval-approvers.ts`; this is the one printed copy.
 */
const MANAGER_ONLY_REMEDY =
  'sys_user.manager_id is not a profile column — the data API\'s managed-update whitelist is ' +
  '{name, image, locale} and the column is readonly on the user form, so it is never populated by ' +
  'editing the user in the Console. It has a dedicated admin operation instead: a platform admin ' +
  'uses Set Manager (Setup → Users, from the user\'s row menu or record header) or POSTs ' +
  '{ userId, managerId } to /api/v1/auth/admin/set-user-manager, with managerId set to null ' +
  'to clear the link.';

/** The routes an operator can actually take, GRADED — the paragraph after {@link MANAGER_ONLY_REMEDY}. */
const MANAGER_ONLY_ROUTES =
  'That endpoint is the route this platform gives you, and it refuses a link that would make a ' +
  'user their own manager, close a cycle, run past the chain depth cap, or point across an ' +
  'organization boundary. For many users at once, the admin bulk import ' +
  '(POST /api/v1/auth/admin/import-users) reads a manager_id column holding the manager\'s ' +
  'email address, or phone number where phone sign-in is enabled — someone in the same file or ' +
  'an existing user — and links each row once every row in the file exists, through those same ' +
  'refusals; a link it cannot make is reported on that row\'s manager result and never fails the ' +
  'user it imported. The column is also written by a seed, or by any other system-context ' +
  'write, which bypasses the managed-update whitelist. SCIM provisioning populates it too, for an ' +
  'active user a SCIM directory holds and only from the connection that provisioned that user\'s ' +
  'profile: the Enterprise User \'manager\' attribute, whose value is the manager\'s SCIM resource ' +
  'id, is written onto the column on a SCIM create, replace or patch that names the attribute, ' +
  'through those same refusals. A write that does not name it leaves the column as it is, and an ' +
  'id that names no existing user the connection provisioned is served and leaves the column unchanged. ' +
  'Where a SCIM directory holds an identity, the admin operation refuses it, the import\'s ' +
  'manager_id column included, leaving that directory the one surface that authors its manager. Any other directory sync ' +
  'populates it only through a provisioning path your own deployment supplies. An identity that ' +
  'only signs in through SSO, with no SCIM directory behind it, is set through the admin ' +
  'operation like any other. Or declare onEmptyApprovers: \'fallback\' on the node, with a ' +
  'fallbackApprovers list: an empty manager rung then opens the request on those people instead ' +
  'of on the organization\'s administrators, which needs no write to the column at all.';

export const APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY_EXPLANATION: RuleExplanation = {
  rule: 'approval-approvers-may-resolve-empty',
  covers: 'why an all-group or all-manager slate can stall',
  paragraphs: [
    'An approval node opens its request on the people its approvers expand to at runtime. When ' +
      'EVERY approver on the node routes to a group whose membership is runtime data — a ' +
      '`position`, a `team`, a `department` or a `queue` — and none is staffed, no person the node names can ' +
      'act. Under the default `onEmptyApprovers: \'admin_rescue\'` the request then opens on the ' +
      "organization's administrators (the people holding its organization-admin capability) " +
      'instead, and under the default `lockRecord: true` the record stays locked until one of them ' +
      'decides. Declare `onEmptyApprovers: \'fallback\'` with a `fallbackApprovers` list to name who ' +
      'decides instead; only an organization with no administrator leaves the request on an empty ' +
      '`pending_approvers` slate, for a platform administrator\'s override. An approver of any ' +
      'other type on the node is a non-group route, so a mixed slate is not judged.',
    'The `manager` arm reaches the same empty slate with a cause the flow cannot repair. ' +
      '`{ type: \'manager\' }` resolves from `sys_user.manager_id` of the user the record names ' +
      '(the field `value` names, else the owner), and returns nobody where that column is unset; a ' +
      'static check cannot read that column, so this does not assert the slate IS empty — it reports ' +
      'that nothing else on the node can approve if it is. The arm fires only when the whole slate ' +
      'is `manager` rungs, so no node draws both arms, and a slate mixing groups and `manager` is ' +
      'silent.',
    'One fact in the stack silences the `manager` arm: a seed row of `sys_user` carrying a ' +
      'non-empty `manager_id`, which shows the stack populates the column. Declaring ' +
      '`onEmptyApprovers: \'fallback\'` does not silence it, because a `fallbackApprovers` list can ' +
      'itself resolve to nobody, which a static check cannot see either. The runtime publish gate ' +
      'carries no seeds, so a Studio publish of a manager-only flow draws the advisory however the ' +
      'users are wired.',
    'Both arms are `info`: staffing and the manager column are runtime data a linter cannot see, so ' +
      'the rule flags the SHAPE, and an `info` finding never blocks a build or a publish.',
    'For the group arm: make sure at least one target is always staffed, or add a guaranteed-staffed ' +
      'approver entry, e.g. { type: \'org_membership_level\', value: \'owner\' }, or declare ' +
      'onEmptyApprovers: \'fallback\' with a fallbackApprovers list to name who decides when the ' +
      'groups come back empty.',
    MANAGER_ONLY_REMEDY,
    MANAGER_ONLY_ROUTES,
    'For either arm, a slate that still names no one opens on the organization\'s administrators under ' +
      'the default `onEmptyApprovers: \'admin_rescue\'` (the first paragraph), and declaring ' +
      '`onEmptyApprovers: \'fallback\'` with a `fallbackApprovers` list names who decides instead.',
  ],
};

export const APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER_EXPLANATION: RuleExplanation = {
  rule: 'approval-approver-not-membership-tier',
  covers: 'what an org_membership_level approver resolves against',
  paragraphs: [
    '`org_membership_level` — and `role`, its deprecated spelling — resolves against the ' +
      'better-auth org-membership tier a member holds (`sys_member.role`), never against positions. ' +
      'The vocabulary is closed and framework-owned (ADR-0108): the tiers the verdict lists are ' +
      'read from `@objectstack/spec`\'s `BUILTIN_MEMBERSHIP_ROLES`, and a value is compared ' +
      'case-insensitively.',
    'After ADR-0090 D3 renamed `sys_role` to `sys_position`, an approver authored as ' +
      '`{ type: \'role\', value: \'sales_manager\' }` finds no member row: the expansion falls back ' +
      'to the `role:sales_manager` literal, a slot no one can act on. A slate that names no one ' +
      'else is decided by the node\'s `onEmptyApprovers`, as any empty slate is. A business role is ' +
      'always a position, resolved through `sys_user_position`.',
    'A warning, not an error: the runtime keeps its literal fallback rather than refusing the node. ' +
      'When the value is not a tier, this finding is reported instead of ' +
      '`approval-approver-type-deprecated` on the same approver: the bad value is the more serious ' +
      'defect, and its fix (`position`) differs from the deprecation\'s (`org_membership_level`).',
  ],
};

export const APPROVAL_EXPRESSION_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'approval-expression-invalid',
  covers: 'what an expression approver may read',
  paragraphs: [
    // The three roots are held to the spec's `APPROVER_EXPRESSION_ROOTS` by the rule's test.
    'An `expression` approver resolves its people from runtime data: its `value` is bare CEL, with ' +
      'no `{…}` template braces, evaluated at node entry over three roots. `current.*` is the ' +
      'record\'s live state at node entry; `trigger.*` is the submit-time snapshot; `vars.*` holds the ' +
      'flow\'s variables, an upstream node\'s output included (for example ' +
      '`vars.get_reviewers.record.owner_id` or `vars.approval_lead.picked_departments`). The result — ' +
      'a user id, a comma-separated list or an array, or ids re-expanded per `resolveAs` — is the ' +
      'approver slate.',
    'The runtime rejects an expression that is empty, does not parse, or reads any other root, and ' +
      'fails the node at entry: the CEL environment would resolve an unknown root as `dyn`, so it ' +
      'would evaluate to null and leave a silently empty slate, and the pre-check fails the node ' +
      'loudly instead. So each is an error here, on the CLI and at the runtime publish gate alike.',
    '`record` and `previous` are deliberately not bound at an approval node. Everywhere else on the ' +
      'platform (flow conditions, hooks) `record` means the record at event time, and reusing it here ' +
      'would silently alias one of two times. Write `current.FIELD` for the live value at node entry ' +
      'or `trigger.FIELD` for the submit-time snapshot; `vars.previous` carries the pre-update row.',
    '`resolveAs` means something only on an `expression` approver: it says how the resolved values ' +
      'become people (`user`, the default, or `department`, `position` or `team`, expanded through the ' +
      'same lookups those approver types use). On any other type it does nothing, so it is reported ' +
      'as dead config at `info`: remove it, or make the approver an expression.',
  ],
};

export const APPROVAL_EXPRESSION_NO_EMPTY_POLICY_EXPLANATION: RuleExplanation = {
  rule: 'approval-expression-no-empty-policy',
  covers: 'what each empty-slate policy does',
  paragraphs: [
    'A node with an `expression` approver resolves people from runtime data, so an empty result is ' +
      'far likelier than for a static approver type: a field nobody has written yet mid-flow, or an ' +
      'upstream output that came back empty. The rule asks the node to SAY what an empty slate should ' +
      'do rather than inherit the default silently.',
    // The four policies are held to the spec's `onEmptyApprovers` enum by the rule's test.
    'The policies, in `onEmptyApprovers`: `admin_rescue`, the default — the request opens on the ' +
      'organization\'s administrators, and only a privileged admin can act; `fail` — the node fails ' +
      '(its fault edge, or the run), for a slate that can only be empty through a configuration bug; ' +
      '`auto_approve` — the request is skipped and the run continues down the `approve` edge with ' +
      '`output.autoApproved = true`, which waves the record through; `fallback` — the request opens on ' +
      'the people a sibling `fallbackApprovers` list names instead, and a fallback that itself resolves ' +
      'to nobody degrades to `admin_rescue`.',
    'Advisory (`info`): declaring the default explicitly silences it, and an `info` finding never ' +
      'blocks a build or a publish.',
  ],
};
