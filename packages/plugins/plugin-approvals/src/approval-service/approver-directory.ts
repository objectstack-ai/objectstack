// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The approver directory's bounds, refusals and approver-type sets: the page
// sizes of the directory holder reads, the refusal a failed directory read
// raises ({@link ApproverDirectoryUnreadableError}), which approver types name
// a group and which a person, the organization-administrator rung, and the
// roots an `expression` approver may read. A leaf module: it imports nothing
// from `../approval-service.ts`, which re-exports every name here it exported
// before.

import { holdsPlatformPermissionSet } from '@objectstack/core';
import type { HeldPermissionSets } from '@objectstack/core';
import { ORGANIZATION_ADMIN_GRANTS } from '@objectstack/spec/identity';
import { packageScopedRefusalOf, refusalRemedy } from './package-scoped-refusal.js';

/**
 * Max hops when following an OOO delegation chain (#1322 M1): A out → B, B out
 * → C, … Bounds the walk so a mis-configured chain can't loop or resolve
 * unboundedly; a cycle or self-reference also stops it early.
 */
export const OOO_MAX_CHAIN = 8;

/**
 * Row cap on the single `sys_member` read that screens an approver slate to the
 * current members of its organization (`peopleOutsideOrganization`,
 * `current-members.ts`).
 *
 * Sized above the page a holder expansion reads ({@link HOLDER_PAGE_ROWS}),
 * because the screen reads MEMBERSHIP rows and a person may hold several. A
 * result that comes back at the cap is treated as no evidence at all; the cap
 * is therefore a fail-open threshold, never a silent trim of the slate.
 */
export const MEMBER_SCREEN_READ_LIMIT = 50000;

/**
 * [#29362, #29503] Rows per page of the directory holder reads
 * (`ApproverHolders.readHoldersToCompletion`: the membership tier, the
 * position assignments, the team members, the business-unit members) — the bound each read always
 * carried, so a group held by fewer people issues the one read it always did,
 * and one held by more is read in further pages rather than cut.
 */
export const HOLDER_PAGE_ROWS = 10000;

/**
 * [#29655] Rows per page of the business-unit descent's child-unit read — the
 * bound that read always carried, so a parent with fewer children issues the
 * one read it always did, and one with more is read in further pages.
 */
export const CHILD_UNIT_PAGE_ROWS = 1000;

/**
 * [#29362, #29655] Why a directory read refused: what could not be read, the
 * driver's reason, and why the answer is a refusal rather than nobody. The
 * driver's error rides along as `cause`.
 */
export function holderReadRefusal(scope: string, err: unknown): Error {
  return Object.assign(new Error(
    `[approvals] ${scope} could not be read: ${err instanceof Error ? err.message : String(err)}. `
    + 'Routing to a shortened slate would leave holders unasked, so the expansion refuses instead.',
  ), { cause: err });
}

/**
 * [ADR-0142 D6 as amended; ruling record 6599731698 on #29604, letter B] The
 * approver types whose failed directory read refuses the approval node. A
 * `queue`, `team` or `position` approver names a SET of people read from the
 * directory at node entry; when that read fails, the slate it would build is
 * missing people nobody can name, and every `onEmptyApprovers` policy would act
 * on that wrong slate — open on the rest of it, open on the administrators or on
 * a fallback, or approve. So the node opens on none of them.
 *
 * An `expression` approver's `resolveAs: 'team' | 'position'` values are read
 * through the same expanders, and refuse the same way
 * (`ApproverResolver.resolveExpressionApprovers`). The other graph kinds
 * (`department` and its dialects, `org_membership_level`) are not named by the
 * ruling and keep their literal slot.
 */
export const DIRECTORY_REFUSING_APPROVER_TYPES: ReadonlySet<string> = new Set(['queue', 'team', 'position']);

/**
 * [#29604] The read a failed ADR-0105 D9 cross-organization read filter names:
 * that filter's, not the directory's. One wording for the static resolver and
 * the `expression` one, so a refusal from either says the same thing.
 */
export function crossOrgFilterReadFailure(directoryOrg: unknown, organizationId: unknown, err: unknown): string {
  return `the cross-organization read filter (who among the people of organization '${directoryOrg}' can read `
    + `this request of organization '${organizationId}') could not be read: `
    + `${err instanceof Error ? err.message : String(err)}.`;
}

/**
 * [ADR-0142 D6 as amended; ruling record 6599731698 on #29604, letter B] The
 * approval node refuses to open because a directory read behind one of its
 * approvers failed ({@link DIRECTORY_REFUSING_APPROVER_TYPES}).
 *
 * Its own class, and never `NO_APPROVERS` or "expanded to nobody": the slate
 * was not found empty, it could not be read. The message names the approver
 * and the read that failed, and starts with `APPROVER_DIRECTORY_UNREADABLE:` in
 * the message-prefix family this service's refusals use. Retryable: nothing is
 * written before it is thrown, so the run can be started again once the
 * directory reads. No parked or auto-retry state is part of it.
 */
export class ApproverDirectoryUnreadableError extends Error {
  override readonly name = 'ApproverDirectoryUnreadableError';
  /**
   * The run can be re-triggered once the directory reads again. `false` when
   * the cause is an ADR-0150 D3 refusal of the name: a re-run is refused the
   * same way until the remedy the message names is applied.
   */
  readonly retryable: boolean;
  /** The approver whose directory read failed: its type and value as authored. */
  readonly approverType: string;
  readonly approverValue: string;
  /** What could not be read, as the read reported it. */
  readonly failedRead: string;

  constructor(input: {
    type: string;
    value: unknown;
    organizationId: string | null | undefined;
    failedRead: string;
    /** The CEL source, when the approver is an `expression` resolved as `type`. */
    expression?: string;
    cause?: unknown;
  }) {
    const approver = input.expression === undefined
      ? `approver '${input.type}:${input.value}'`
      : `approver 'expression' (resolveAs '${input.type}', value '${input.value}')`;
    const inOrg = input.organizationId ? ` in organization '${input.organizationId}'` : '';
    const read = input.failedRead.trim();
    const refusal = packageScopedRefusalOf(input.cause);
    const notOpened = 'The approval node does not open: ';
    const routedPast = ' would be routed past, so the request is not opened on the rest of the slate, on the '
      + 'declared fallbackApprovers or on the organization\'s administrators, and is not auto-approved, whatever '
      + 'the node\'s onEmptyApprovers says.';
    super(
      refusal
        // [ADR-0150 D3] A refused name is not a failed read: running the flow
        // again reads the same holders and is refused again. Its remedy is
        // the refusal's own.
        ? `APPROVER_DIRECTORY_UNREADABLE: ${approver} could not be expanded${inOrg}, because its name was refused `
          + `(ADR-0150 D3, ${refusal.reason}): ${refusal.message} ${notOpened}the people of whichever queue was `
          + `meant${routedPast} ${refusalRemedy(refusal)}`
        : `APPROVER_DIRECTORY_UNREADABLE: ${approver} could not be expanded${inOrg}, because a read behind it failed: `
          + `${read}${/[.!?]$/.test(read) ? '' : '.'} ${notOpened}the people who could not be read${routedPast} `
          + `Run the flow again once the directory can be read.`,
    );
    this.retryable = refusal === undefined;
    if (input.cause !== undefined) Object.assign(this, { cause: input.cause });
    this.approverType = input.type;
    this.approverValue = String(input.value);
    this.failedRead = input.failedRead;
  }
}

/**
 * Approver types resolved by QUERYING a graph rather than by taking `value`
 * literally (#3807). Each can legitimately come back empty — an unstaffed
 * position, an emptied team, a mis-pointed unit — and the caller then falls
 * back to a `type:value` literal that no user can act on. They are listed here
 * so that dead end gets one warning instead of passing in silence.
 *
 * `field` is deliberately absent: it resolves to the ids the record holds
 * without a lookup, so there is no "expanded to nobody" state to report.
 * `user` is absent from the SET but not from the warning (#27397): its id is
 * checked against the directory, and one that names no one takes this same
 * warning — then adds no slot, as a person type does.
 * `manager` is absent too: it names a PERSON, so an empty lookup adds no slot at
 * all ({@link PERSON_APPROVER_TYPES}) and has its own warning.
 * `business_unit` / `bu` are the accepted dialects of `department`.
 */
export const GRAPH_APPROVER_TYPES: ReadonlySet<string> = new Set([
  'team', 'department', 'business_unit', 'bu', 'position', 'org_membership_level',
]);

/**
 * Approver types that name ONE PERSON (or the persons a record field holds),
 * resolved from the record — `manager` (the subject user's
 * `sys_user.manager_id`) and `field` (the user ids in `record[value]`). When
 * one resolves to nobody it contributes NO slot to the slate (#22558).
 *
 * The `type:value` literal the group types fall back to would be a slot nobody
 * can ever take for these two: the acting path admits a caller only under
 * their user id, their own account's email, or the `position:<p>` address of a
 * position they hold (`approver-address.ts`), so `manager:<value>` — printed
 * `manager:undefined` when the author omits `value`, as `manager` always does —
 * and `field:<name>` are held by no one, today or later. A slot that reads as
 * real and matches nobody is worse than no slot: the documented contract is
 * that an entry which resolves to nobody contributes nothing, and the node's
 * `onEmptyApprovers` policy decides a slate left with no approver
 * (`content/docs/automation/approvals.mdx`). In a multi-approver slate the
 * other entries carry the request — the "second entry that cannot resolve
 * empty" escape that page names for an unset manager.
 *
 * `user` needs no entry: its `value` IS the slot when it names an account,
 * and it never falls back to a literal — one that names no account adds no
 * slot and warns as the graph types do (#27397).
 * `position` keeps its literal because the literal is an acting address — a
 * holder staffed into the position later decides it, on a slate that also
 * names a person. A slate of literals alone names no one, and under the
 * default `admin_rescue` it opens on the organization's administrators
 * instead (`ApprovalService.openNodeRequest`).
 */
export const PERSON_APPROVER_TYPES: ReadonlySet<string> = new Set(['manager', 'field']);

/**
 * [ADR-0095 D3] Does a resolved permission list hold the `TENANT_ADMIN` rung?
 *
 * The ONE spelling of "is an organization administrator" in this file. The
 * rung is derived from the {@link ORGANIZATION_ADMIN_GRANTS} capability grants
 * and from nothing else (`derivePosture` in `@objectstack/core`), so the two
 * readers here ask exactly this:
 *   - the tenant arm of `ApprovalActors.isOverrideActor`, over the
 *     acting caller's resolved envelope;
 *   - the administrators' slate an empty `admin_rescue` request opens on
 *     (`ApproverHolders.organizationAdministrators`), over each
 *     candidate's grants as `resolveUserAuthzGrants` resolves them in the
 *     request's organization.
 * One predicate, so the people a rescue request is routed to and the people
 * the override admits as tenant administrators cannot drift apart.
 */
export function holdsTenantAdminRung(engine: unknown, held: HeldPermissionSets): boolean {
  // [ADR-0150 D3] The PLATFORM's organization-administrator set: another
  // package's set of that name confers no rung (`holdsPlatformPermissionSet`).
  return ORGANIZATION_ADMIN_GRANTS.some((n) => holdsPlatformPermissionSet(engine, held, n));
}

/**
 * The one synthetic group every administrator on a rescue slate shares, so a
 * `per_group` node reads "the organization's administrators" as ONE group
 * (any `minApprovals` of them, default one) rather than one group per person,
 * and the display drops the key as it drops every unnamed `#N` group.
 */
export const ADMIN_RESCUE_GROUP = '#0';

/** One OOO delegation hop applied while resolving an approver (#1322 M1/M4). */
export interface OooSubstitution {
  /** The approver who was skipped (out of office). */
  from: string;
  /** The delegate the slot was routed to. */
  to: string;
  /** The delegator's declared reason, if any. */
  reason: string | null;
}

/**
 * The CLOSED set of namespace roots an `expression` approver may reference
 * (#3447 P2). Three explicit times/sources, no `record`, no bare field names:
 * `record` means "the record at event time" everywhere else on the platform
 * (flow conditions: trigger snapshot; hooks: the write payload), so binding it
 * here — to either time — would silently alias one meaning to the other. The
 * runtime CEL env treats unknown roots as `dyn` (→ `null` → an empty slate),
 * so out-of-contract roots MUST be rejected before evaluation; both this
 * pre-check and the lint rule read the roots via
 * {@link collectCelRootIdentifiers} so they can never drift.
 */
export const APPROVER_EXPRESSION_ROOTS = new Set(['current', 'trigger', 'vars']);

/**
 * Evaluation context an approval node hands to `expression` approvers
 * (#3447 P2). `current` (the live record) is supplied by openNodeRequest's
 * re-read; `trigger` and `vars` carry the other roots, and `timezone` the
 * calendar the expression reads.
 */
export interface ApproverExpressionContext {
  /** Submit-time snapshot (the flow's `$record`) — bound as `trigger.*`. */
  trigger?: Record<string, unknown> | null;
  /** Flow variables at node entry (nested by dotted key) — bound as `vars.*`. */
  vars?: Record<string, unknown> | null;
  /**
   * The IANA time zone whose calendar `today()`, `daysFromNow()` and
   * `daysAgo()` read: the run's (`AutomationContext.timezone`), so an approver
   * and a condition of one run name one day. Absent is UTC (ADR-0053 D-D1
   * item 16).
   */
  timezone?: string;
}
