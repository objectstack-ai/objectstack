// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Approval-node approver authoring lint (ADR-0090 D3 fallout).
 *
 * `org_membership_level` (and `role`, its deprecated spelling) resolves against
 * better-auth's org-membership tier (`sys_member.role`: owner / admin / member)
 * — it is NOT a position. After ADR-0090 D3 renamed `sys_role` → `sys_position`,
 * downstream apps that authored `{ type: 'role', value: 'sales_manager' }`
 * silently route the approval to nobody: the expansion finds no member row,
 * falls back to the `role:sales_manager` literal, a slot no one can act on,
 * and a slate that names no one else lands on the node's `onEmptyApprovers`
 * instead of the people the author meant. These rules move that failure from
 * runtime to a located fix-it at author time.
 *
 * Rules:
 *
 * | Rule                                       | Severity | Origin                     |
 * |--------------------------------------------|----------|----------------------------|
 * | approval-approver-not-membership-tier      | warning  | ADR-0090 D3 (hotcrm class) |
 * | approval-approver-type-deprecated          | warning  | ADR-0090 D3 (#3133)        |
 * | approval-approver-type-unknown             | warning  | contract-first (PD #12)    |
 * | approval-escalation-reassign-no-target     | warning  | silent notify degradation  |
 * | approval-escalation-calendar-without-working-time | error | ADR-0157 D9 (static only) |
 * | approval-approvers-may-resolve-empty       | info     | empty-position dead-end (#3424) |
 * | approval-approvers-may-resolve-empty       | info     | unset-manager dead-end (#16748) |
 * | approval-expression-invalid                | error/info | #3447 P2 closed-root expressions |
 * | approval-expression-no-empty-policy        | info     | #3447 P2 empty-slate policy |
 * | approval-decision-outputs-reserved         | error    | #3447 P2 resume envelope   |
 * | approval-approver-platform-admin-authored  | error    | save door only (see below) |
 * | approval-detail-editable-while-pending     | warning  | detail-row lock follows master_detail only |
 * | approval-detail-editable-while-pending     | info     | the same, acknowledged by `detailEditableWhilePendingReason` on the placing field group (#48061) |
 * | approval-exclude-field-unknown             | error    | excludeUsersInFields names no stored field (#46497) |
 * | approval-exclude-field-not-a-user          | warning  | excludeUsersInFields names a field that holds no user (#46497) |
 *
 * The first two are mutually exclusive by construction — a bad *value* wins,
 * because its fix (`position`) differs from the deprecation's fix
 * (`org_membership_level`), and prescribing the latter for a position name
 * would be wrong advice.
 *
 * Warnings (not errors): a custom better-auth membership tier is legal, and
 * the runtime keeps its literal fallback — but both shapes are near-certainly
 * authoring mistakes, so say it out loud.
 *
 * Pure `(stack) => Finding[]`; accepts the NORMALIZED stack input.
 */

import {
  ApproverType,
  APPROVAL_NODE_TYPE,
  DEPRECATED_APPROVER_TYPES,
  APPROVER_VALUE_BINDINGS,
  canonicalApproverType,
  normalizeDecisionOutputs,
} from '@objectstack/spec/automation';
import { BUILTIN_MEMBERSHIP_ROLES } from '@objectstack/spec';
import { fieldGroupsPlaceRelationship, isBodyTableRelationship } from '@objectstack/spec/data';
import { collectCelRootIdentifiers } from '@objectstack/formula';
import { flowDisplayLabel, flowNodeLabel, walkFlowNodes } from './flow-walk.js';
import { indexServedObjectGraph, recordsOf, servedFieldGroupsByObject, suggestName } from './object-graph.js';
import { unprovisionedAnchorFix, unprovisionedAnchorVerdict, unprovisionedInjectedColumnsFor } from './system-fields.js';
import type { UserTextParams } from './finding-user-text.js';

export const APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER = 'approval-approver-not-membership-tier';
export const APPROVAL_APPROVER_TYPE_DEPRECATED = 'approval-approver-type-deprecated';
export const APPROVAL_APPROVER_TYPE_UNKNOWN = 'approval-approver-type-unknown';
export const APPROVAL_APPROVER_TYPE_UNSUPPORTED = 'approval-approver-type-unsupported';
export const APPROVAL_ESCALATION_REASSIGN_NO_TARGET = 'approval-escalation-reassign-no-target';
export const APPROVAL_ESCALATION_CALENDAR_WITHOUT_WORKING_TIME = 'approval-escalation-calendar-without-working-time';
export const APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY = 'approval-approvers-may-resolve-empty';
export const APPROVAL_EXPRESSION_INVALID = 'approval-expression-invalid';
export const APPROVAL_EXPRESSION_NO_EMPTY_POLICY = 'approval-expression-no-empty-policy';
export const APPROVAL_DECISION_OUTPUTS_RESERVED = 'approval-decision-outputs-reserved';
export const APPROVAL_APPROVER_PLATFORM_ADMIN_AUTHORED = 'approval-approver-platform-admin-authored';
/** [#46497] `excludeUsersInFields` names a field the record does not have: the approval node would refuse to open. */
export const APPROVAL_EXCLUDE_FIELD_UNKNOWN = 'approval-exclude-field-unknown';
/** [#46497] `excludeUsersInFields` names a field that holds something other than users, so it keeps nobody out. */
export const APPROVAL_EXCLUDE_FIELD_NOT_A_USER = 'approval-exclude-field-not-a-user';

/**
 * The rule id of an approval whose record shows a detail table the approval
 * lock does not cover (see {@link unlockedDetailTablesOf}).
 */
const APPROVAL_DETAIL_EDITABLE_WHILE_PENDING = 'approval-detail-editable-while-pending';

/** The object a flow's runs carry as `record`: its start node's `config.objectName`. */
function flowStartObjectName(flow: AnyRec): string | undefined {
  const nodes = Array.isArray(flow.nodes) ? (flow.nodes as AnyRec[]) : [];
  const start = nodes.find((n) => n && typeof n === 'object' && n.type === 'start');
  const config = start && typeof start.config === 'object' && start.config !== null ? (start.config as AnyRec) : {};
  return typeof config.objectName === 'string' && config.objectName.trim() !== '' ? config.objectName : undefined;
}

/**
 * The `lookup` children a record page of `parent` draws as a table in its own
 * body — its detail rows — which a pending approval of a `parent` record does
 * NOT lock.
 *
 * A locking approval (`lockRecord`, default `true`) refuses edits of the record
 * (`bindRecordLockHook`) and of the rows of every `master_detail` child under
 * it (`bindDetailRowLockHook`, whose `masterEdgesOf` reads `master_detail`
 * fields only, `plugins/plugin-approvals/src/lifecycle-hooks.ts`). A child
 * linked by a `lookup` is outside that lock, yet when it is a body table
 * (a field group of the parent places it, #41413 —
 * `isBodyTableRelationship`) the approver reads its rows as part of the record
 * under approval while anyone may still change them. A `lookup` child that is
 * not a body table is a related record, not the record's detail, and is not
 * reported; nor is a multi-value lookup, which a body table never draws.
 * [#41714] `groups` are the parent's SERVED field groups
 * ({@link servedFieldGroupsByObject}): a group an extension places, or the
 * `.custom` arrangement, draws the table as the parent's own group does.
 */
function unlockedDetailTablesOf(
  objects: readonly AnyRec[],
  parent: AnyRec,
  groups: unknown,
): Array<{ child: string; field: string }> {
  const out: Array<{ child: string; field: string }> = [];
  const parentName = parent.name;
  if (typeof parentName !== 'string') return out;
  for (const child of objects) {
    if (typeof child.name !== 'string') continue;
    for (const field of recordsOf(child.fields)) {
      if (field.type !== 'lookup' || field.multiple === true || field.reference !== parentName) continue;
      const name = typeof field.name === 'string' ? field.name : '';
      if (!name) continue;
      const placedByGroup = fieldGroupsPlaceRelationship(groups, child.name, name);
      if (isBodyTableRelationship(field, { placedByGroup })) out.push({ child: child.name, field: name });
    }
  }
  return out;
}

/**
 * [#48061] The served group that places `child` through `field` and says why
 * its rows may stay editable while the record waits for approval
 * (`detailEditableWhilePendingReason`), or `undefined`. Where two groups name
 * the relationship, the record page and the forms draw the table in the FIRST,
 * so only that one's reason counts. A group naming the bare child answers for
 * each of its lookups it places. Read before the parse that refuses a blank
 * reason, so a blank one acknowledges nothing here.
 */
function acknowledgingGroupOf(
  groups: unknown,
  child: string,
  field: string,
): { group: AnyRec; reason: string } | undefined {
  const group = recordsOf(groups).find((g) => fieldGroupsPlaceRelationship([g], child, field));
  const reason = group?.detailEditableWhilePendingReason;
  if (!group || typeof reason !== 'string' || reason.trim() === '') return undefined;
  return { group, reason: reason.trim() };
}

/**
 * Where the acknowledgement is written, when it is on one of the object's own
 * groups; a group an extension brings has no path in the object.
 */
function ownReasonPath(stack: AnyRec, parent: AnyRec, group: AnyRec): string | undefined {
  const oi = Array.isArray(stack.objects) ? stack.objects.indexOf(parent) : -1;
  const gi = Array.isArray(parent.fieldGroups) ? parent.fieldGroups.indexOf(group) : -1;
  return oi < 0 || gi < 0 ? undefined : `objects[${oi}].fieldGroups[${gi}].detailEditableWhilePendingReason`;
}

/** What {@link validateApprovalApprovers} needs to know about the door that runs it. */
export interface ValidateApprovalApproversOptions {
  /**
   * True at the runtime publish gate, the save door every flow authored in a
   * deployment passes (Studio, REST `/meta`, an MCP author). A flow saved there
   * is never a package's own code, so a `platform_admin` approver in it is
   * refused at that door ({@link APPROVAL_APPROVER_PLATFORM_ADMIN_AUTHORED}).
   * Absent on the CLI commands: they read a package's source tree and cannot
   * know which door will register it, so they know the type and refuse
   * nothing. The approval node's refusal at entry is the gate that holds.
   */
  atSaveDoor?: boolean;
}

/**
 * The CLOSED root set an `expression` approver may reference (#3447 P2) —
 * `current` (live record at node entry), `trigger` (submit-time snapshot),
 * `vars` (flow variables). Mirrors APPROVER_EXPRESSION_ROOTS in
 * plugin-approvals; both sides extract roots via the same
 * {@link collectCelRootIdentifiers}, so what lints clean is what runs.
 */
const EXPRESSION_ROOTS = new Set(['current', 'trigger', 'vars']);

/** Resume-envelope keys a decision output may never use (#3447 P2). */
const RESERVED_OUTPUT_KEYS = new Set(['decision', 'requestId']);

/**
 * Approver types that route to a GROUP whose membership is runtime data and can
 * be empty (an unstaffed position, an empty team/department). When EVERY
 * approver on a node is one of these, the node can resolve to an empty slate at
 * runtime — the framework#3424 dead-end. Individually-routed types
 * (`user`/`field`/`manager`) and the guaranteed-staffed `org_membership_level`
 * tiers are deliberately excluded: any of them present signals the author has
 * a non-group route, so the node isn't purely group-gated.
 *
 * `queue` is IN (ADR-0142 D6): a queue's members are runtime data — its
 * positions' holders, or an organization's `sys_queue_member` rows — and an
 * empty queue adds no slot, so a queue-only node reaches the same empty slate a
 * position-only one does.
 *
 * ⛔ `manager` stays OUT of this set and is judged by its own arm below
 * ({@link MANAGER_ONLY_FIX}), for two reasons that are not interchangeable:
 * the group message ("routes to a group (position/team/department/queue)") would be
 * false about it, and the REMEDY differs — an unstaffed position is staffed
 * in-product, an unset `sys_user.manager_id` is not (#16748). Folding `manager`
 * in here would also change a `position` verdict this package pins: a
 * `[position, manager]` node is silent today, and that pin is the existing
 * arm's contract, not an oversight to sweep up.
 */
const GROUP_ROUTED_TYPES = new Set(['position', 'team', 'department', 'queue']);

/**
 * [#22161] The closing clause both empty-slate verdicts share under the
 * default `lockRecord: true` — one wording, so the two arms cannot drift. What
 * recovers such a record is the `approval-approvers-may-resolve-empty`
 * explanation's text (`os explain`), not the verdict's.
 */
const STAYS_LOCKED = ', and (lockRecord) the record stays locked';

/**
 * How an operator actually populates `sys_user.manager_id` (#16748 / #16678).
 *
 * [#22161] The graded routes below are printed by
 * `os explain approval-approvers-may-resolve-empty`: their text is the
 * `MANAGER_ONLY_REMEDY` and `MANAGER_ONLY_ROUTES` paragraphs of that id's entry
 * in `rule-explanations.ts`, the one copy, and this block stays the
 * measurement behind each grade. The `manager` arm's `fix:` line
 * ({@link MANAGER_ONLY_FIX}) names the first route and the escape in one line.
 *
 * ⚠️ STILL NOT "edit the user in the Console". The column is `readonly: true`
 * and stays out of ADR-0092's Tier 1, so `getManagedUpdateWhitelist('sys_user')`
 * is still exactly `{name, image, locale}` and the standard edit form still
 * renders no editable field for it. What changed in #16678 is that the column
 * gained a DEDICATED admin operation of its own, which is a different thing
 * from becoming an editable profile column — and the distinction is the design,
 * not a nicety: ADR-0092 D5's amendment made Tier-1 membership imply
 * SELF-editability, so a `manager_id` that reached the form would hand every
 * member their own first-rung approver.
 *
 * ⛔ AND a remedy naming a route that does not exist is worse than no remedy —
 * an exact diagnosis whose prescription cannot be carried out (#17037). So the
 * routes are GRADED here rather than listed, and each grade is a measurement
 * against this tree with a discriminating control beside it. Re-taken on the
 * change that landed the write surface:
 *
 *   - The admin endpoint — AVAILABLE HERE, and now the route to name first.
 *     `POST /api/v1/auth/admin/set-user-manager`, body `{ userId, managerId }`
 *     with `managerId: null` as the clear, platform-admin gated (ADR-0068) and
 *     ledgered as an ObjectStack mount in plugin-auth's `auth-route-ledger.ts`.
 *     It reaches the column under a SYSTEM context — by context, ⛔ not by a
 *     whitelist entry — which is why the whitelist reading above is unchanged.
 *     It refuses self-assignment, a link that closes a cycle, a chain past its
 *     depth cap, a manager provably outside the user's organizations, and an
 *     identity a SCIM directory holds (`sys_user.source` `idp_provisioned` AND
 *     a `sys_scim_subject` row). An `idp_provisioned` identity with no SCIM
 *     subject — a person who only signs in through SSO — is set like any other
 *     (maintainer ruling record 6895645364).
 *   - Seed, or any other system-context write — AVAILABLE HERE, unchanged.
 *     Both write guards gate on `isUserContextWrite`, spelled identically in
 *     each: `Boolean(userId) && isSystem !== true` (plugin-security
 *     `system-write-guard.ts`, plugin-auth `identity-write-guard.ts`). A
 *     system-context write therefore bypasses the managed-update whitelist by
 *     construction.
 *   - SCIM — AVAILABLE HERE, and the grade this block used to give it ("NOT
 *     here, 0 projection sites") went stale when the projection landed.
 *     plugin-auth `scim-manager-projection.ts` carries the Enterprise User
 *     `manager.value` — the manager's SCIM resource id among the Users the
 *     same connection provisioned (RFC 7643 §4.3) — onto the column, inside
 *     the SCIM transaction, through the endpoint's own refusals
 *     (`screenUserManagerLink`: self-assignment, cycle, depth cap,
 *     cross-organization, each a SCIM 400 `invalidValue`). It runs only for
 *     an ACTIVE user whose manager the directory owns (the one predicate the
 *     endpoint's directory refusal reads), only from the connection that
 *     holds that user's profile source, and only on a create, replace or
 *     patch that NAMES the attribute: a write that does not name it leaves
 *     the column as it is, and an explicit remove (or a replace without it)
 *     clears it. A reference naming no User is served with the column left
 *     unchanged and a bounded operator warn (maintainer ruling record
 *     6909383114). Measured by `scim-manager-projection.test.ts`, end to end
 *     through the vendor.
 *   - Admin bulk import — AVAILABLE HERE, and the grade this block used to
 *     give it ("NOT here") went stale when the import tier admitted the column.
 *     `POST /api/v1/auth/admin/import-users` (`admin-import-users.ts`) reads a
 *     `manager_id` column (`MANAGER_COLUMN`) whose cell holds the MANAGER'S
 *     identity key — an email, or a phone number where the phone plugin is
 *     wired — strips it from the row before the identity write, and links it in
 *     a SECOND pass once every row of the batch exists, through
 *     `applyUserManagerLink`, the derivation `set-user-manager` itself runs.
 *     So it carries the endpoint's refusals (self-assignment, cycle, depth cap,
 *     cross-organization, directory-owned identity); a link it cannot make is
 *     reported on that row's `manager` result and never fails the user it
 *     imported. `SYS_USER_IMPORT_UPDATE_FIELDS` is unchanged — the column rides
 *     the second pass, ⛔ not the upsert patch. Measured by
 *     `admin-import-users-manager-pass.test.ts`: a link to a manager created by
 *     a LATER row lands, with a control where the manager does not exist yet.
 *     It is the route to name for a whole file; a remedy that said otherwise
 *     sent the author away from a supported path.
 *
 * ⇒ SCIM is NAMED as a route this repo gives, with PRECEDENCE over the
 * endpoint rather than beside it: on an identity a SCIM directory holds the
 * endpoint refuses, so the directory's `manager` attribute is the one
 * authoring surface for those rows. Any other directory sync stays named as
 * something the operator's own provisioning supplies, ⛔ never as something
 * this repo gives them.
 *
 * ⛔ WHAT DID NOT CHANGE — and why this rule is not deleted. The dead end the
 * finding reports SURVIVES the write surface: a static check still cannot read
 * the column, so a slate that is entirely `manager` rungs can still resolve to
 * nobody. Only its CAUSE became recoverable — "nobody can populate it" became
 * "an operator can". So the finding stays, `stackWiresManagerChain` stays the
 * silencer, and the remedy is what was rewritten (#16678).
 *
 * ⛔ THE SAME READING APPLIES to the node-level `onEmptyApprovers: 'fallback'`
 * policy this remedy now names. A fallback does not make `manager` resolve; it
 * makes the failure SURVIVABLE, and the two are independent. So it is added to
 * the remedy as one more route the author can take — ⛔ never as a second
 * silencer beside `stackWiresManagerChain`. Silencing on it would be a
 * different claim from the one this rule is allowed to make: the rule reads
 * SHAPE, and a declared `fallbackApprovers` list can itself resolve to nobody
 * at runtime, which a static check cannot see either.
 *
 * ⛔ DEPENDENCY — the other two carriers of this assertion are now correct and
 * must stay that way: `ApproverType`'s `.describe()` in
 * `packages/spec/src/automation/approval.zod.ts` (rendered verbatim into the
 * generated `content/docs/references/automation/approval.mdx`, once per shape
 * that reuses the approver entry — so a stale copy there multiplies) and the
 * `manager` callout in `content/docs/automation/approvals.mdx`. Neither
 * RESTATES the remedy — both point back at this rule, which is why there is
 * still exactly one copy to edit: since #22161 that copy is the explanation's
 * two paragraphs, which the finding reaches through its `rule:` line's
 * `os explain` pointer rather than on its `fix:` line.
 */
// ⛔ The tracker ids stay in the comments above and never in the strings below
// or in the explanation: `check:doc-authoring` Rule 3 — a runtime string reaches
// authors, operators and generated surfaces, none of whom can resolve `#NNNN`.
// The reader who can resolve it is reading this source.
/**
 * [#22161] The `manager` arm's `fix:` line: the first route the docblock above
 * grades (the admin operation, or its bulk import) and the escape that needs
 * no write to the column, in one line. Every route, graded, is the
 * explanation's (see above).
 */
const MANAGER_ONLY_FIX =
  "Set every submitter's sys_user.manager_id (Setup → Users → Set Manager, or the admin user import), or add " +
  "an approver that cannot resolve empty, e.g. { type: 'org_membership_level', value: 'owner' }";

/**
 * [#22161] The group arm's `fix:` line: its three routes in one line, the
 * third in #22824's words — `fallback` NAMES who decides, rather than leave a
 * slate that names no one to the organization's administrators (the verdict's
 * own outcome). What happens when even that names no one is the explanation's.
 */
const GROUP_ONLY_FIX =
  "Staff at least one target, add an approver that cannot resolve empty (e.g. { type: 'org_membership_level', " +
  "value: 'owner' }), or name who decides in fallbackApprovers with onEmptyApprovers: 'fallback'";

/**
 * [#27101] The clause both single-slot verdicts end on — one wording, so the
 * two arms cannot drift. It states the SLOT, never the request's fate, the
 * runtime's own rule for its expansion warnings (`resolveApproverSpec` in
 * plugin-approvals): one approver cannot see the rest of the slate, and what an
 * empty slate does is the node's `onEmptyApprovers`, whose default can move.
 * ⛔ Never name an outcome or the default here: "the request stalls" was such
 * a restated outcome, and it went false when the default became `admin_rescue`.
 */
const EMPTY_SLATE_DECIDES = 'onEmptyApprovers decides an empty slate';

/**
 * [#27101] The routes the unsupported-type hint offers: the group-routed types
 * whose binding the runtime implements, derived so the hint can never offer a
 * type that is itself `unsupported` (it offered `queue` while `queue` was the
 * one unsupported type, ADR-0142 D6).
 */
const EXPANDABLE_GROUP_TYPES = [...GROUP_ROUTED_TYPES].filter(
  (t) => (APPROVER_VALUE_BINDINGS as Record<string, { source: string }>)[t]?.source !== 'unsupported',
);

export type ApprovalApproverSeverity = 'error' | 'warning' | 'info';

export interface ApprovalApproverFinding {
  severity: ApprovalApproverSeverity;
  /** Diagnostic rule id (`approval-*`). */
  rule: string;
  /** Human-readable location, e.g. `flow "expense_approval" · node "step1"`. */
  where: string;
  /** Config path, e.g. `flows[0].nodes[2].config.approvers[0]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /**
   * The names this finding's user sentence interpolates, on the advisory push
   * sites only (``validate-approval-approvers.user-text.ts`` sibling catalog); see `AuthoringFinding.userTextParams`.
   */
  userTextParams?: UserTextParams;
}

type AnyRec = Record<string, unknown>;

/**
 * The org-membership tiers `sys_member.role` actually stores — DERIVED, not
 * transcribed (ADR-0108 / #3723).
 *
 * The vocabulary is closed and framework-owned, so the one source in
 * `@objectstack/spec` is also the only correct list here. A hand-kept copy is
 * how this list came to carry `guest`, which the `sys_member.role` select has
 * never offered: an approver naming it resolved to nobody, and the lint that
 * exists to catch exactly that stayed silent.
 *
 * Anything outside this set authored as `{ type: 'org_membership_level' }` (or
 * its deprecated `role` spelling) is almost certainly a position name.
 */
const MEMBERSHIP_TIERS: ReadonlySet<string> = new Set<string>(BUILTIN_MEMBERSHIP_ROLES);

/** The same list, rendered for diagnostics — so no message can contradict it. */
const MEMBERSHIP_TIER_LIST = BUILTIN_MEMBERSHIP_ROLES.join('/');

/** Off-spec dialect spellings we can name a canonical fix for. */
const TYPE_FIX: Record<string, string> = {
  business_unit: 'department',
  bu: 'department',
};

/**
 * Does this stack itself show that it wires `sys_user.manager_id`?
 *
 * The ONLY manager-chain evidence a stack can carry is its own seed rows
 * (`stack.data` — `SeedSchema[]`, `{ object, records, … }`), so this is the
 * whole of what a static check may read on the question. It reads it and says
 * no more than it read: a stack that seeds a `sys_user` row carrying a
 * non-empty `manager_id` demonstrably knows about the column and populates it,
 * so the advisory below would be noise there. A stack that seeds none has given
 * the linter nothing, which is not the same as the column being unset at
 * runtime — hence the advisory's wording, which flags the SHAPE and is
 * conditional ("where … is unset"): it does not assert the slate is empty, and
 * its `os explain` entry says why.
 *
 * ⛔ This is deliberately NOT "every seeded user has a manager": the top of any
 * real reporting chain legitimately has none, so an all-rows test would fire on
 * a correctly-seeded stack forever. Nor does a seeded chain prove anything
 * about users who arrive later by sign-up or SCIM — which is exactly why the
 * finding it suppresses is `info`, not an error.
 *
 * ⚠️ SURFACE ASYMMETRY, so nobody reads a correct suppressor as broken: this
 * silences the advisory on the CLI only. The runtime publish gate hands rules a
 * `RuntimeStackContext`, whose collections are fixed by
 * `CONTEXT_STACK_KEY_ORDER` in `runtime-gate.ts` — `objects`, `permissions`,
 * `books`, `datasets`, `pages`, and NO `data`. So a Studio publish of a
 * manager-only flow carries no seeds to read, `stack.data` is absent, and the
 * advisory is drawn no matter how the tenant's users are wired. That is
 * acceptable rather than a bug: an `info` finding never blocks a publish, it
 * rides the 2xx `advisories`. ⛔ Do not "fix" it by weakening the arm — the
 * repair, if one is ever wanted, is a context collection the gate does not
 * carry today, which is a runtime-gate decision and not this rule's.
 */
function stackWiresManagerChain(stack: AnyRec): boolean {
  const seeds = Array.isArray(stack.data) ? (stack.data as AnyRec[]) : [];
  for (const seed of seeds) {
    if (!seed || typeof seed !== 'object') continue;
    if (seed.object !== 'sys_user') continue;
    const rows = Array.isArray(seed.records) ? (seed.records as unknown[]) : [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const managerId = (row as AnyRec).manager_id;
      if (typeof managerId === 'string' && managerId.trim() !== '') return true;
      if (typeof managerId === 'number') return true;
    }
  }
  return false;
}

/**
 * Validate the approvers of every Approval node in the stack's flows.
 * Returns findings (empty = clean).
 */
export function validateApprovalApprovers(
  stack: AnyRec,
  options: ValidateApprovalApproversOptions = {},
): ApprovalApproverFinding[] {
  const findings: ApprovalApproverFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const flows = recordsOf(stack.flows);
  const validTypes = new Set<string>(ApproverType.options);
  // Stack-level, so it is read once and every node is judged on the same
  // evidence — a per-node re-read would let two identical nodes disagree.
  const managerChainWired = stackWiresManagerChain(stack);
  const objects = recordsOf(stack.objects);
  // [#46497] The fields the served objects have, read once and only where a step names some of them.
  let servedFields: ReturnType<typeof indexServedObjectGraph> | undefined;

  for (let fi = 0; fi < flows.length; fi++) {
    const flow = flows[fi];
    if (!flow || typeof flow !== 'object') continue;
    const flowName = typeof flow.name === 'string' ? flow.name : `(flow ${fi})`;
    // The user sentences name the flow and its nodes by the labels the builder
    // sees in Studio; `where`, `message` and `path` keep the machine names.
    const flowLabel = flowDisplayLabel(flow as AnyRec, fi);
    // Every node, INCLUDING those nested in try_catch / loop / parallel regions
    // — an approval inside a loop body is still an approval (#4380).
    const walked = walkFlowNodes(flow, `flows[${fi}]`);
    // The detail-table advisory is the flow's, not each node's: said once, at
    // the first approval step that locks the record.
    let detailTablesReported = false;

    for (let ni = 0; ni < walked.length; ni++) {
      const { node, path: nodePath } = walked[ni];
      if (!node || node.type !== APPROVAL_NODE_TYPE) continue;
      const nodeId = typeof node.id === 'string' ? node.id : `(node ${ni})`;
      const nodeLabel = flowNodeLabel(node as AnyRec, ni);
      const cfg = (node.config ?? {}) as AnyRec;
      const approvers = Array.isArray(cfg.approvers) ? (cfg.approvers as AnyRec[]) : [];
      const where = `flow "${flowName}" · node "${nodeId}"`;

      // A locking approval whose record shows a lookup child as its own detail
      // table: those rows stay editable while the record waits for approval.
      if (!detailTablesReported && cfg.lockRecord !== false) {
        const objectName = flowStartObjectName(flow as AnyRec);
        const parent = objectName ? objects.find((o) => o.name === objectName) : undefined;
        if (parent) {
          detailTablesReported = true;
          const groups = servedFieldGroupsByObject(stack).get(objectName as string);
          for (const { child, field } of unlockedDetailTablesOf(objects, parent, groups)) {
            const message =
              `locks a ${objectName} record while it waits for approval, but the ${child} rows its record page ` +
              `shows as a table through the lookup "${child}.${field}" stay editable: the lock covers only ` +
              `master_detail children`;
            const path = `${nodePath}.config.lockRecord`;
            const acknowledged = acknowledgingGroupOf(groups, child, field);
            if (acknowledged) {
              const { group, reason } = acknowledged;
              findings.push({
                severity: 'info',
                rule: APPROVAL_DETAIL_EDITABLE_WHILE_PENDING,
                where,
                path: ownReasonPath(stack, parent, group) ?? path,
                message: `${message}. Acknowledged on the field group "${String(group.key)}": ${JSON.stringify(reason)}`,
                hint:
                  `Nothing to change while the reason holds. If the ${child} rows should lock with the ${objectName} ` +
                  `record after all, remove detailEditableWhilePendingReason and the warning returns with its remedy.`,
              });
              continue;
            }
            findings.push({
              severity: 'warning',
              rule: APPROVAL_DETAIL_EDITABLE_WHILE_PENDING,
              where,
              path,
              message,
              hint:
                `Make ${child}.${field} a master_detail field so its rows lock with the ${objectName} record, or ` +
                `take the ${child} table out of the ${objectName} record body if its rows may change during approval. ` +
                `If the table is meant to stay, write why in detailEditableWhilePendingReason on the field group of ` +
                `${objectName} that places it: this finding is then an info note.`,
            });
          }
        }
      }

      // [#46497] The fields that name whom the step keeps from approving. An
      // object the stack does not hold is not judged: its fields are not here.
      const excludeFields = Array.isArray(cfg.excludeUsersInFields) ? (cfg.excludeUsersInFields as unknown[]) : [];
      if (excludeFields.length) {
        const objectName = flowStartObjectName(flow as AnyRec);
        const served = objectName ? (servedFields ??= indexServedObjectGraph(stack)).get(objectName) : undefined;
        const unprovisioned = served
          ? unprovisionedInjectedColumnsFor(objects.find((o) => o.name === objectName))
          : new Set<string>();
        for (let xi = 0; served && xi < excludeFields.length; xi++) {
          const field = excludeFields[xi];
          if (typeof field !== 'string' || field === '') continue; // the schema's own refusal
          const path = `${nodePath}.config.excludeUsersInFields[${xi}]`;
          const def = served.fields.get(field) ?? served.injected.get(field);
          if (!def || unprovisioned.has(field)) {
            findings.push({
              severity: 'error',
              rule: APPROVAL_EXCLUDE_FIELD_UNKNOWN,
              where,
              path,
              message: def
                ? `excludeUsersInFields names '${field}', and ${unprovisionedAnchorVerdict(objectName!, field)}, so it ` +
                  `never holds anybody and keeps nobody from approving`
                : `excludeUsersInFields names '${field}', which is not a field of '${objectName}', so the approval node ` +
                  `refuses to open: who it keeps from approving is not known.` +
                  suggestName(field, [...served.names, ...served.injected.keys()]),
              hint: def
                ? unprovisionedAnchorFix(objectName!, field)
                : `Name a user field of '${objectName}' itself; a path into a related record is not read`,
            });
          } else if (def.type !== undefined && def.reference !== 'sys_user') {
            findings.push({
              severity: 'warning',
              rule: APPROVAL_EXCLUDE_FIELD_NOT_A_USER,
              where,
              path,
              message:
                `excludeUsersInFields names '${objectName}.${field}', a ${def.type} field that does not point at users: ` +
                `a value that is no user's id or email keeps nobody from approving`,
              hint: `Name a field of type 'user', or a lookup to sys_user such as created_by`,
              userTextParams: { flow: flowLabel, node: nodeLabel, field },
            });
          }
        }
      }

      for (let ai = 0; ai < approvers.length; ai++) {
        const a = approvers[ai];
        if (!a || typeof a !== 'object') continue;
        const type = typeof a.type === 'string' ? a.type : '';
        const value = typeof a.value === 'string' ? a.value : '';
        const path = `${nodePath}.config.approvers[${ai}]`;

        if (type && !validTypes.has(type)) {
          const fix = TYPE_FIX[type];
          findings.push({
            severity: 'warning',
            rule: APPROVAL_APPROVER_TYPE_UNKNOWN,
            where,
            path: `${path}.type`,
            message:
              `approver type '${type}' is not an ApproverType (${ApproverType.options.join(' | ')}).`,
            hint: fix
              ? `Use the spec value: { type: '${fix}', value: '${value}' }.`
              : `Pick one of the spec values; unmapped types degrade to an inert '${type}:${value}' literal at runtime.`,
            userTextParams: { flow: flowLabel, node: nodeLabel, type, suggested: fix ?? '' },
          });
          continue;
        }

        const canonical = canonicalApproverType(type);

        // The platform administrators, named in a flow saved at the runtime
        // door: that flow is authored in this deployment, and only a flow a
        // package registered in code ships may address them. Early feedback;
        // the approval node refuses to open on it whatever door it came in by.
        if (options.atSaveDoor === true && canonical === 'platform_admin') {
          findings.push({
            severity: 'error',
            rule: APPROVAL_APPROVER_PLATFORM_ADMIN_AUTHORED,
            where,
            path: `${path}.type`,
            message:
              "approver type 'platform_admin' addresses the deployment's platform administrators, and a flow " +
              'saved here is authored in this deployment: only a flow shipped by a package the deployment ' +
              'registers in code may name them. The approval node would refuse to open on it.',
            hint:
              'Route the step to people of the organization (a position, a team, a department or a person), ' +
              'or ship the flow in a package the deployment registers in code.',
          });
          continue;
        }

        // Expression approvers (#3447 P2): the runtime REJECTS an expression
        // that doesn't parse or references a root outside `current`/`trigger`/
        // `vars` (the CEL env would resolve an unknown root as dyn → null → a
        // silently-empty slate, so the pre-check fails the node loudly). Catch
        // both at author time — `error`, because the node cannot run.
        if (canonical === 'expression') {
          const source = value.trim();
          if (!source) {
            findings.push({
              severity: 'error',
              rule: APPROVAL_EXPRESSION_INVALID,
              where,
              path: `${path}.value`,
              message: `expression approver has an empty expression — the node fails at entry.`,
              // [#22161] One remedy line; what each root holds is
              // `os explain approval-expression-invalid`.
              hint: `Write a CEL expression over current.*, trigger.* or vars.*, e.g. current.approvers_dynamic`,
            });
          } else {
            const parsed = collectCelRootIdentifiers(source);
            if (!parsed.ok) {
              findings.push({
                severity: 'error',
                rule: APPROVAL_EXPRESSION_INVALID,
                where,
                path: `${path}.value`,
                message: `expression approver does not parse as CEL: ${parsed.error}.`,
                hint:
                  `Approver expressions are bare CEL (no {…} template braces), e.g. ` +
                  `current.approvers_dynamic or vars.get_reviewers.record.owner_id.`,
              });
            } else {
              const illegal = parsed.roots.filter((r) => !EXPRESSION_ROOTS.has(r));
              if (illegal.length) {
                const wantsRecord = illegal.includes('record') || illegal.includes('previous');
                findings.push({
                  severity: 'error',
                  rule: APPROVAL_EXPRESSION_INVALID,
                  where,
                  path: `${path}.value`,
                  message:
                    `expression approver references \`${illegal.join('`, `')}\` — only current.*, ` +
                    `trigger.* and vars.* are available, and the node fails at entry on any other root.`,
                  // [#22161] One remedy line per arm; why `record` and
                  // `previous` are unbound at an approval node is
                  // `os explain approval-expression-invalid`.
                  hint: wantsRecord
                    ? `Write current.<field> for the live value at node entry or trigger.<field> for the ` +
                      `submit-time snapshot; vars.previous carries the pre-update row`
                    : `Did you mean current.<field> (live record), trigger.<field> (submit snapshot), ` +
                      `or vars.<name> (flow variable)?`,
                });
              }
            }
          }
        } else if (a.resolveAs != null) {
          // resolveAs only means something on an expression approver; on any
          // other type it silently does nothing — surface the dead config.
          findings.push({
            severity: 'info',
            rule: APPROVAL_EXPRESSION_INVALID,
            where,
            path: `${path}.resolveAs`,
            message: `resolveAs has no effect on a '${type}' approver — it only applies to type 'expression'.`,
            hint: `Remove it, or switch this approver to { type: 'expression', value: '<CEL>', resolveAs: '${String(a.resolveAs)}' }.`,
            userTextParams: { flow: flowLabel, node: nodeLabel, type },
          });
        }

        // Exactly one of the two below fires. Order matters: a bad VALUE is
        // the more serious (and differently-fixed) defect, so it wins. Telling
        // an author to rewrite { type: 'role', value: 'sales_manager' } as
        // `org_membership_level` would be actively wrong advice — the fix is
        // `position`, and the deprecation is beside the point.
        if (canonical === 'org_membership_level' && value && !MEMBERSHIP_TIERS.has(value.toLowerCase())) {
          findings.push({
            severity: 'warning',
            rule: APPROVAL_APPROVER_NOT_MEMBERSHIP_TIER,
            where,
            path: `${path}.value`,
            // [#22161] One verdict; what the type resolves against and why a
            // business role is a position is `os explain` text.
            message:
              `approver { type: '${type}', value: '${value}' } names no membership tier ` +
              `(${MEMBERSHIP_TIER_LIST}), so it matches nobody; ${EMPTY_SLATE_DECIDES}`,
            // [#22161] One remedy line: the verdict already lists the tiers,
            // and why a business role is always a position (the closed
            // ADR-0108 vocabulary, `sys_user_position`) is the explanation's.
            hint:
              `If it is an org position, author { type: 'position', value: '${value}' }; keep ` +
              `'org_membership_level' for the tiers the verdict lists`,
            userTextParams: { flow: flowLabel, node: nodeLabel, value },
          });
        } else if (type in DEPRECATED_APPROVER_TYPES) {
          const fix = canonicalApproverType(type);
          findings.push({
            severity: 'warning',
            rule: APPROVAL_APPROVER_TYPE_DEPRECATED,
            where,
            path: `${path}.type`,
            message:
              `approver type '${type}' is the deprecated spelling of '${fix}' (ADR-0090 D3) and ` +
              `is removed in the next major.`,
            hint: `Author { type: '${fix}', value: '${value}' }. It resolves identically today.`,
            userTextParams: { flow: flowLabel, node: nodeLabel, type, replacement: fix },
          });
        } else if (
          (APPROVER_VALUE_BINDINGS as Record<string, { source: string }>)[canonical]?.source === 'unsupported'
        ) {
          // Declared-but-unenforced (#3508): the runtime has no resolution for
          // this type — the slot degrades to an inert `type:value` literal that
          // names no one, and a slate left naming no one takes the node's
          // `onEmptyApprovers` route. Say it at authoring time instead of
          // letting the slot fail silently (Prime Directive #10). No binding is
          // `unsupported` today (ADR-0142 D6 implemented the last, `queue`);
          // the arm stays as the guard for the next one.
          findings.push({
            severity: 'warning',
            rule: APPROVAL_APPROVER_TYPE_UNSUPPORTED,
            where,
            path: `${path}.type`,
            message:
              `approver type '${type}' is declared but not implemented by the runtime: it was deprecated ` +
              `rather than built, and is no longer offered for authoring — the slot resolves to nobody, and ` +
              `${EMPTY_SLATE_DECIDES}.`,
            hint:
              `Route to people the engine can expand: ` +
              `{ type: ${EXPANDABLE_GROUP_TYPES.map((t) => `'${t}'`).join(' | ')}, ... }.`,
            userTextParams: { flow: flowLabel, node: nodeLabel, type, routes: EXPANDABLE_GROUP_TYPES.join(', ') },
          });
        }
      }

      // The same save-door refusal for the node's fallback slate, which the
      // approval node opens on through the same expansion.
      if (options.atSaveDoor === true && Array.isArray(cfg.fallbackApprovers)) {
        const fallback = cfg.fallbackApprovers as unknown[];
        for (let ai = 0; ai < fallback.length; ai++) {
          const a = fallback[ai] as AnyRec | null;
          if (!a || typeof a !== 'object' || typeof a.type !== 'string') continue;
          if (canonicalApproverType(a.type) !== 'platform_admin') continue;
          findings.push({
            severity: 'error',
            rule: APPROVAL_APPROVER_PLATFORM_ADMIN_AUTHORED,
            where,
            path: `${nodePath}.config.fallbackApprovers[${ai}].type`,
            message:
              "fallback approver type 'platform_admin' addresses the deployment's platform administrators, and " +
              'a flow saved here is authored in this deployment: only a flow shipped by a package the ' +
              'deployment registers in code may name them. The approval node would refuse to open on it.',
            hint:
              'Name people of the organization as the fallback, or ship the flow in a package the deployment ' +
              'registers in code.',
          });
        }
      }

      // Empty-slate dead-end (#3424): when EVERY approver on the node routes to
      // a group whose membership can be empty (an unstaffed position, an empty
      // team/department), no person the node names can act at runtime, and
      // under the default `admin_rescue` the request opens on the
      // organization's administrators instead (#22824), the record locked
      // under `lockRecord` until one of them decides.
      // Advisory (`info`): staffing is runtime data a linter can't see, so this
      // flags the risky SHAPE and prescribes a guaranteed-staffed fallback.
      const routable = approvers.filter(
        (a) => a && typeof a === 'object' && typeof (a as AnyRec).type === 'string',
      );
      if (
        routable.length > 0 &&
        routable.every((a) => GROUP_ROUTED_TYPES.has(canonicalApproverType(String((a as AnyRec).type))))
      ) {
        const locks = (cfg as AnyRec).lockRecord !== false; // default true
        findings.push({
          severity: 'info',
          rule: APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
          where,
          path: `${nodePath}.config.approvers`,
          // [#22161] One verdict sentence; why staffing is unreadable here and
          // who decides an empty slate is `os explain` text.
          message:
            `every approver on this node routes to a group (position/team/department/queue), so if ` +
            `none is staffed the request opens on the organization's administrators` +
            (locks ? STAYS_LOCKED : ''),
          hint: GROUP_ONLY_FIX,
          userTextParams: { flow: flowLabel, node: nodeLabel, slate: 'group', locked: locks ? 'yes' : 'no' },
        });
      }

      // Unset-manager dead-end (#16748) — the empty-slate rule's other half.
      //
      // `{ type: 'manager' }` resolves through `lookupManager`: it reads
      // `sys_user.manager_id` of `record[value] ?? record.owner_id` and returns
      // NULL when the column is unset, so the approver contributes nobody. When
      // the whole slate is manager rungs that is the same empty-slate dead-end
      // the #3424 arm above flags for positions — with a strictly WORSE cause.
      // An unstaffed position is an operator's to fix in-product; an unset
      // `manager_id` is not (see {@link MANAGER_ONLY_FIX}). So the rule that
      // exists for the recoverable rung was, until this arm, silent on the
      // unrecoverable one — and `manager` is the canonical first rung of a
      // tiered ladder, so the silent case was also the common one.
      //
      // ⛔ Scoped to slates that are ENTIRELY manager rungs, which keeps it
      // disjoint from the arm above by construction (`manager` is not in
      // GROUP_ROUTED_TYPES, so that arm's `every` is false whenever this one's
      // is true — no node can draw both findings) and leaves every `position`
      // verdict, mixed slates included, exactly as it was.
      //
      // Advisory (`info`), the same tier as its sibling: this reads the SHAPE.
      // It does not read row data, so the message is conditional rather than
      // asserting a slate is empty — a lint rule must not claim a runtime fact
      // it did not read (the explanation states that limit in full). `stackWiresManagerChain` is the one manager-chain fact
      // a stack CAN put in front of it, and it silences the advisory.
      if (
        !managerChainWired &&
        routable.length > 0 &&
        routable.every((a) => canonicalApproverType(String((a as AnyRec).type)) === 'manager')
      ) {
        const locks = (cfg as AnyRec).lockRecord !== false; // default true
        findings.push({
          severity: 'info',
          rule: APPROVAL_APPROVERS_MAY_RESOLVE_EMPTY,
          where,
          path: `${nodePath}.config.approvers`,
          // [#22161] Conditional on purpose — the rule cannot read the column,
          // so the verdict says what happens WHERE it is unset and asserts no
          // runtime fact; that reasoning is `os explain` text.
          message:
            `every approver on this node is { type: 'manager' }, so where sys_user.manager_id ` +
            `is unset the request opens on the organization's administrators` +
            (locks ? STAYS_LOCKED : ''),
          hint: MANAGER_ONLY_FIX,
          userTextParams: { flow: flowLabel, node: nodeLabel, slate: 'manager', locked: locks ? 'yes' : 'no' },
        });
      }

      // #3447 P2: a node with an `expression` approver resolves people from
      // runtime data — an empty result is far likelier than for static types
      // (a mid-flow field nobody wrote yet, an upstream output that came back
      // empty). Nudge the author to SAY what an empty slate should do rather
      // than inherit the default silently.
      const hasExpression = approvers.some(
        (a) => a && typeof a === 'object' && canonicalApproverType(String((a as AnyRec).type ?? '')) === 'expression',
      );
      if (hasExpression && (cfg as AnyRec).onEmptyApprovers == null) {
        findings.push({
          severity: 'info',
          rule: APPROVAL_EXPRESSION_NO_EMPTY_POLICY,
          where,
          path: `${nodePath}.config`,
          message:
            `this node resolves approvers from an expression but declares no onEmptyApprovers — ` +
            `an empty result falls back to the default ('admin_rescue': request opens, only a ` +
            `privileged admin can act).`,
          // [#22161] One remedy line naming the closed vocabulary (held to the
          // spec's enum by the rule's test); what each policy does is
          // `os explain approval-expression-no-empty-policy`.
          hint:
            `Declare onEmptyApprovers on the node: 'admin_rescue', 'fail', 'auto_approve', or 'fallback' ` +
            `with a fallbackApprovers list`,
          userTextParams: { flow: flowLabel, node: nodeLabel },
        });
      }

      // #3447 P2: `decision`/`requestId` ride the resume envelope; a declared
      // decision output with either name is rejected at runtime on every
      // decide — the node can never accept the output it declares.
      // Bare keys and typed { key, … } declarations whitelist identically —
      // the spec normalizer is the one reader of the union shape.
      const declaredOutputs = normalizeDecisionOutputs((cfg as AnyRec).decisionOutputs).map((d) => d.key);
      const reserved = declaredOutputs.filter((k) => RESERVED_OUTPUT_KEYS.has(k));
      if (reserved.length) {
        findings.push({
          severity: 'error',
          rule: APPROVAL_DECISION_OUTPUTS_RESERVED,
          where,
          path: `${nodePath}.config.decisionOutputs`,
          message:
            `decisionOutputs declares reserved key(s) \`${reserved.join('`, `')}\` — the resume ` +
            `envelope owns them, so every decide carrying them is rejected.`,
          hint: `Rename the output key(s); any name other than 'decision'/'requestId' works.`,
        });
      }

      // escalation.action 'reassign' with no escalateTo silently degrades to a
      // plain SLA-breach notification at runtime — the hand-off the author
      // asked for never happens.
      const escalation = (cfg.escalation ?? null) as AnyRec | null;
      if (escalation && typeof escalation === 'object' && escalation.action === 'reassign') {
        const target = typeof escalation.escalateTo === 'string' ? escalation.escalateTo.trim() : '';
        if (!target) {
          findings.push({
            severity: 'warning',
            rule: APPROVAL_ESCALATION_REASSIGN_NO_TARGET,
            where,
            path: `${nodePath}.config.escalation.escalateTo`,
            message:
              `escalation.action is 'reassign' but escalateTo is empty — at runtime the ` +
              `escalation degrades to a notify and the request stays with the original approvers.`,
            hint:
              `Set escalateTo to a position machine name (expanded via sys_user_position, ` +
              `ADR-0090 D3) or a specific user id, or change action to 'notify'.`,
            userTextParams: { flow: flowLabel, node: nodeLabel },
          });
        }
      }

      // ADR-0157 D9, the static half of the working-time clock: a calendar
      // code beside the wall clock (written, or the default) names a calendar
      // nothing reads — the hours count on the wall clock, while the author
      // who named a calendar meant working time. Whether the named calendar
      // EXISTS is per-organization runtime data and is never judged here.
      const calendar = escalation && typeof escalation === 'object' && typeof escalation.calendar === 'string'
        ? escalation.calendar.trim()
        : '';
      if (calendar && escalation!.clock !== 'working_time') {
        findings.push({
          severity: 'error',
          rule: APPROVAL_ESCALATION_CALENDAR_WITHOUT_WORKING_TIME,
          where,
          path: `${nodePath}.config.escalation.calendar`,
          message:
            `escalation.calendar '${calendar}' is set but escalation.clock is not 'working_time' — the ` +
            `wall clock counts the timeout and nothing reads the calendar.`,
          hint: `Set escalation.clock to 'working_time' to count working hours on that calendar, or remove escalation.calendar.`,
        });
      }
    }
  }

  return findings;
}
