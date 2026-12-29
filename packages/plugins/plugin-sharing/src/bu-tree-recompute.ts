// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#7729] Recompute sharing-rule grants when the BUSINESS-UNIT GRAPH moves.
 *
 * ## The defect
 *
 * `bindRuleHooks` registers its recompute hooks scoped to each rule's own
 * `object_name`, and nothing anywhere registered one on `sys_business_unit` or
 * `sys_business_unit_member`. So the materialised `sys_record_share` grants of
 * a rule whose recipient resolves through the BU tree only moved when the
 * SHARED RECORD was next written — a re-parent or a membership edit moved
 * nothing at all.
 *
 * The measured matrix on the QA run this was extracted from:
 * `inSubtree=1`, `reparentedOut(no touch)=1`, `reparentedOut(touched)=0`,
 * `restored(no touch)=0`, `restored(touched)=1`. Read the second column: after
 * a business unit is moved OUT of a shared subtree its members KEEP read
 * access, and keep it until someone happens to write the shared record. That
 * is a revocation with no bound in time, which is the security half of this
 * issue; the grant direction (`restored(no touch)=0`) is the availability half
 * and moves the same way here.
 *
 * ## Which recipient kinds this covers, measured rather than assumed
 *
 * `SharingRuleService.expandRecipient` is the one switch that decides, and it
 * reads the BU tree for TWO of the seven kinds:
 *
 * | recipient_type          | resolver                                    | reads the BU tree |
 * |-------------------------|---------------------------------------------|---|
 * | `user`                  | the literal id                              | no |
 * | `team`                  | `TeamGraphService` (`sys_team_member`, `sys_member`, `sys_user`) | no |
 * | `business_unit`         | `BusinessUnitGraphService.expandUnitMembers` | YES |
 * | `position`              | `PositionGraphService` (`sys_user_position`, `sys_member`) | only a rule that shares within the record's company (below) |
 * | `unit_and_subordinates` | `BusinessUnitGraphService.expandUsers`      | YES |
 * | `queue`                 | the ownership-queue service's expansion of the queue's member specifications (ADR-0142 D2) | only when the queue has a `business_unit` or `unit_and_subordinates` member |
 * | `field`                 | the matched record's own user column, per record (#15072; `expandRecipientForRecord`, never rule-wide) | no |
 * | `field` with `expandAs` | the matched record's own business-unit column; the grant is one row that names the unit (ADR-0172), matched to its members at read time, so a move in the tree rewrites none | no, here |
 *
 * `business_unit` stays in that set after #7807 narrowed it to exactly one
 * unit's members. The divergence this file originally noted — `expandRecipient`
 * routing it through the SAME subtree `expandUsers` call as
 * `unit_and_subordinates`, against a spec declaring it as "exactly one business
 * unit's members (no subtree)" — was resolved in favour of the declaration, and
 * membership here was correct under either reading for the reason that fix
 * confirmed: a unit-only expansion still reads `sys_business_unit` for its own
 * `active` flag and tenant scope, and `sys_business_unit_member` for its
 * members. What changed is the blast radius, not the coverage — a re-parent no
 * longer moves a `business_unit` rule's recipients (its anchor's own membership
 * is what moves them), while a deactivation or a membership edit still does.
 *
 * [ADR-0117 D6] A `position` rule that shares only within the record's company
 * asks which companies a post covers (`position-company-holders.ts`), so the tree
 * moves it too: a unit that changes its parent, its kind or is switched off, a
 * second company that comes or goes. It is withdrawn and re-granted as the
 * unit kinds are; its withdrawal also reads the company of each record its
 * grants stand on, so it grows with the rule's grants. A new unit that is no
 * company takes nobody's access away, so it only re-grants. A membership moves
 * only the person it names, for a post without a unit, so there that person alone is
 * reconciled. A `position` rule without the option is untouched.
 *
 * Everything else is deliberately NOT recomputed. That exclusion is a
 * requirement, not an optimisation: a fix that recomputed every rule on every
 * BU write would close the security hole and replace it with a load problem —
 * see {@link BU_TREE_RECIPIENT_TYPES}. The `position` and `team` kinds are
 * recomputed by writes to THEIR membership tables instead, per affected user —
 * `recipient-membership-recompute.ts`.
 *
 * ## The design: synchronous revoke, asynchronous re-grant
 *
 * This is the #4779 ruling applied on a different axis, deliberately reusing
 * its seam rather than inventing a second one — the safety half runs to
 * completion before the write returns, the expensive restoration half is
 * queued on the shared {@link ruleRegrantQueue}:
 *
 *  - **Revoke (synchronous, complete).**
 *    `revokeRuleGrantsForRetiredRecipients` re-expands the rule's recipients
 *    and deletes the grants of everyone who dropped out, set-based. Cost is
 *    one grant query + one subtree walk + one member query + a chunked delete
 *    PER AFFECTED RULE — no record scan, so it does not grow with how many
 *    records the rule matches. A BU moved out of a shared subtree has lost its
 *    access by the time the re-parent returns: no window.
 *  - **Re-grant (asynchronous, coalesced).** A BU moved INTO a shared subtree
 *    needs new grants for up to (matched records × new members) pairs, which
 *    is exactly the fan-out that must not sit on a write path. It is queued as
 *    a full `evaluateRule` pass, serialized behind every other queued
 *    re-grant. Under-granting for the length of that queue is the wobble the
 *    ruling already accepts, and the next boot runs one lost to a crash: the
 *    rule is recorded as owed it before it is queued (`rule-pass-progress.ts`).
 *
 * ## What this costs on a bulk BU write, stated rather than hidden
 *
 * A predicate write over the BU tree dispatches these hooks once per matched
 * row, and the synchronous half runs on EVERY dispatch — it is not memoised
 * per write, and must not be. Memoising it would mean judging the whole batch
 * from the tree as it looked at the first row, which re-opens the hole for
 * rows 2..N (their units would still read as in-subtree). The revoke is
 * idempotent and converges, so the repeats are wasted work rather than wrong
 * work, and each repeat is bounded by the per-rule cost above with no record
 * scan in it. The `granted.size === 0` short-circuit inside the service
 * absorbs the common case (nothing granted yet → nothing to walk). The
 * asynchronous half IS coalesced per rule, so a thousand-row import collapses
 * into one re-grant pass per rule instead of a thousand.
 *
 * ## Inside a transaction
 *
 * The re-grant is queued once the transaction the write is part of has
 * committed, so it reads the committed tree. An update or a delete can end
 * access, so its revoke half runs once more there too, over the rules listed
 * again (`after-commit-repeat.ts`). Both are shared by every row of one write:
 * unlike the revoke inside the write, they read the tree as the whole write
 * left it.
 */

import { storedHookRow } from '@objectstack/core';
import type { SharingRuleRow, SharingRuleRecipientType } from '@objectstack/spec/contracts';
import { canHaveChanged } from './stored-change.js';
import { sharesWithinRecordCompany } from './position-company-holders.js';
import { ruleReadsRowsOf } from './recipient-membership-recompute.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { awaitsCommit, repeatAfterCommit, reportError } from './after-commit-repeat.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { RULE_PASS_REMEDY, RULE_PASSES_REMEDY, RulePassUnconfirmedError } from './rule-pass-second-reading.js';
import type { RuleSelection } from './sharing-rule-service.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/**
 * Package id for the BU-graph recompute hooks.
 *
 * Distinct from `SHARING_RULE_HOOK_PACKAGE` for the same reason
 * `RULE_REBIND_TRIGGER_PACKAGE` is: `unbindAllRuleHooks` runs on every rule
 * rebind, and these hooks must survive it. They carry no rule snapshot to go
 * stale — the handler reads the rules live — so there is nothing for a
 * rebind to refresh here.
 */
export const BU_TREE_RECOMPUTE_PACKAGE = 'plugin-sharing:bu-tree-recompute';

/**
 * The recipient kinds whose expansion reads the business-unit graph.
 *
 * This set is the non-regression guarantee. A rule recipient that never reads
 * the BU tree (`user` / `team` / `field`, and a `position` rule that does not
 * share only within the record's company) is not recomputed by a BU write at all — not more cheaply, not at all — so a deployment whose rules
 * are all `user`-recipient pays one `sys_sharing_rule` read per BU write and
 * nothing else. A `queue` recipient is decided per rule, by its queue's
 * members ({@link QueueReadsBusinessUnits}), so it is not in this set.
 */
export const BU_TREE_RECIPIENT_TYPES: ReadonlySet<SharingRuleRecipientType> = new Set<SharingRuleRecipientType>([
  'business_unit',
  'unit_and_subordinates',
]);

/** Both tables' rows count for a rule of their own organization, or a rule of none. */
const ORGANIZATION_SCOPED = { organizationScoped: true } as const;

/** The two tables whose writes can move a BU-tree recipient expansion. */
export const BU_GRAPH_OBJECTS = ['sys_business_unit', 'sys_business_unit_member'] as const;

/**
 * Columns of `sys_business_unit` that `BusinessUnitGraphService.expandUsers`
 * actually reads: `parent_business_unit_id` (the descent), `active` (a hard
 * filter that stops descent and blanks an inactive seed) and
 * `organization_id` (the tenant scope every BU query is predicated on).
 *
 * An update that changed none of them — a rename, a new `manager_user_id`, an icon —
 * cannot change who the rule expands to, so it is skipped. Anything this
 * cannot read confidently is treated as "might have" and recomputed.
 */
const BU_EXPANSION_FIELDS = ['parent_business_unit_id', 'active', 'organization_id'] as const;

/** [ADR-0117 D6] The column that, beside those, decides which companies there are and which of them a post covers. */
const COMPANY_FIELDS = ['kind'] as const;

/**
 * Columns of `sys_business_unit_member` the same expansion reads:
 * `organization_id` because a rule stamped with an organization counts only
 * that organization's member rows (`memberScope`), and `effective_from` /
 * `effective_to` because a membership counts within its dates, so setting a
 * date that has passed withdraws in the same write. A date that passes later,
 * with no write, is `passed-date-recompute.ts`'s. `is_primary`
 * is deliberately absent: it drives the `sys_user.primary_business_unit_id`
 * projection (`primary-bu-projection.ts`, ADR-0057 D12), which no sharing-rule
 * recipient expansion consults.
 */
const MEMBER_EXPANSION_FIELDS = [
  'business_unit_id', 'user_id', 'organization_id', 'effective_from', 'effective_to',
] as const;

interface MinimalEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => any | Promise<any>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
  /** `ObjectQL.runAwaitedAfterOpenUnitsCommit`; absent, no unit of work is waited for. */
  runAwaitedAfterOpenUnitsCommit?(body: () => Promise<void>): Promise<void>;
}

/**
 * [ADR-0142 D2] Does the queue a `queue`-recipient rule names read the
 * business-unit graph — has it a `business_unit` or `unit_and_subordinates`
 * member? Answered by the ownership-queue service; absent, no queue rule is
 * recomputed by a BU write.
 */
export type QueueReadsBusinessUnits = (rule: SharingRuleRow) => Promise<boolean>;

/** The slice of {@link SharingRuleService} this module drives. */
export interface BuTreeRecomputeRuleService {
  listEveryRule(filter: RuleSelection, context: any): Promise<SharingRuleRow[]>;
  revokeRuleGrantsForRetiredRecipients(rule: SharingRuleRow): Promise<number>;
  oweWholePass?(ruleIds: readonly string[]): Promise<void>;
  /** Does `rule` store rows that name its unit? Absent, none does. */
  storesUnitRows?(rule: SharingRuleRow): boolean;
  evaluateRule(idOrName: string, context: any): Promise<unknown>;
  /** One rule for one person; absent, a membership write recomputes a rule within the record's company whole. */
  reconcileRuleForUser?(rule: SharingRuleRow, userId: string): Promise<unknown>;
}

/**
 * Rules with a re-grant queued and not yet started.
 *
 * Module-scoped for the reason {@link ruleRegrantQueue} is: the binding can be
 * torn down and re-established, and a per-binding set would let that orphan
 * the coalescing of re-grants still in flight. The entry is released BEFORE
 * the pass runs, so a BU write that lands while a re-grant is executing queues
 * a fresh pass rather than being swallowed by the one that is already past
 * reading the tree.
 */
const pendingRegrants = new Map<string, { withdrawalFailed: boolean }>();

/** Test seam: are any coalesced re-grants outstanding? */
export function pendingBuTreeRegrants(): number {
  return pendingRegrants.size;
}

/**
 * Could this write have changed a BU-tree recipient expansion?
 *
 * Inserts and deletes always could. An update is judged on its stored row
 * before and after ({@link canHaveChanged}), whatever an app's hook answered,
 * and anything unreadable answers `true` — "we cannot tell" must never collapse
 * into "nothing changed", which is the direction that silently skips the
 * revocation.
 */
export function writeCanChangeExpansion(objectName: string, event: string, hookCtx: any): boolean {
  if (event !== 'afterUpdate') return true;
  const fields = objectName === 'sys_business_unit' ? BU_EXPANSION_FIELDS : MEMBER_EXPANSION_FIELDS;
  return canHaveChanged(storedHookRow(hookCtx), hookCtx?.input?.data, fields);
}

/** What one write, or every row of one predicate write, moved. */
interface GraphMove {
  /** Can the recipients of a rule for a unit have changed? */
  tree: boolean;
  /** Can a rule within the record's company have lost somebody? Only a new unit that is no company answers no. */
  narrows: boolean;
  /** The people a membership write names; empty: not one person's write, or the row could not be read. */
  users: string[];
  /** The organizations of the rows; `null`: not readable, so every rule's. */
  organizations: (string | null)[] | null;
}

/** What the write in `hookCtx` moved; `null` when it can have changed no rule's reach. */
function graphMoveOf(objectName: string, event: string, hookCtx: any): GraphMove | null {
  const stored = storedHookRow(hookCtx);
  const tree = writeCanChangeExpansion(objectName, event, hookCtx);
  if (!tree && (objectName !== 'sys_business_unit' || !canHaveChanged(stored, hookCtx?.input?.data, COMPANY_FIELDS))) return null;
  const rows = [stored.previous, stored.result].filter((row): row is Record<string, unknown> => row !== null && typeof row === 'object');
  const text = (value: unknown): string | null => (value == null || value === '' ? null : String(value));
  const readable = rows.length > 0 && rows.every((row) => Object.prototype.hasOwnProperty.call(row, 'organization_id'));
  return {
    tree,
    narrows: event !== 'afterInsert' || rows.length === 0 || rows.some((row) => row.kind === undefined || row.kind === 'company'),
    users: objectName === 'sys_business_unit_member'
      ? [...new Set(rows.map((row) => text(row.user_id)).filter((user): user is string => user !== null))]
      : [],
    organizations: readable ? [...new Set(rows.map((row) => text(row.organization_id)))] : null,
  };
}

/** The moves of a write's rows, each as the text {@link repeatAfterCommit} gathers, as one. */
function together(moves: Iterable<string>): GraphMove {
  const all = [...moves].map((move) => JSON.parse(move) as GraphMove);
  return {
    tree: all.some((move) => move.tree),
    narrows: all.some((move) => move.narrows),
    users: [...new Set(all.flatMap((move) => move.users))],
    organizations: all.some((move) => move.organizations === null)
      ? null
      : [...new Set(all.flatMap((move) => move.organizations!))],
  };
}

/**
 * Bind the BU-graph recompute hooks.
 *
 * Six hooks: `afterInsert` / `afterUpdate` / `afterDelete` on each of
 * {@link BU_GRAPH_OBJECTS}.
 *
 * **`after`, not `before`** — unlike the row-set stash in `bulk-recompute.ts`,
 * nothing here needs the pre-write state. What the revoke needs is the tree as
 * it is NOW, and the write is what makes that true.
 *
 * **System writes are NOT skipped**, and this file's hooks never carried an
 * `isSystem` branch to skip them with. `bindRuleHooks` no longer skips them
 * either: its `afterInsert` / `afterUpdate` materialisation skips, and the
 * `before*` stash skip that fed them, were removed by the 2026-08-31 ruling on
 * #13533, so a system write there materialises grants exactly as a user write
 * does — the one skip it keeps is `afterDelete` revocation, which
 * `record-share-cascade.ts` delivers instead. Here the payload is REVOCATION,
 * and the realistic production trigger for a re-parent is an HRIS or directory
 * sync — a system write. Skipping those would leave the hole open on the very
 * path most likely to open it. `primary-bu-projection.ts` reached the same
 * conclusion for the same table.
 */
export function bindBusinessUnitTreeRecompute(
  engine: MinimalEngine,
  service: BuTreeRecomputeRuleService,
  logger?: OptionalSharingLogger,
  queueReadsBusinessUnits?: QueueReadsBusinessUnits,
): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(BU_TREE_RECOMPUTE_PACKAGE);
  }

  /**
   * Queue the re-grant half for one rule, at most one pass outstanding.
   *
   * Never awaited by the caller: this is the half whose cost scales with
   * (matched records × recipients), and a write path must not carry it. Inside
   * a transaction it is called after the commit.
   */
  const queueRegrant = (rule: SharingRuleRow, withdrawalFailed: boolean): void => {
    const ruleId = String(rule.id);
    const waiting = pendingRegrants.get(ruleId);
    if (waiting) {
      waiting.withdrawalFailed ||= withdrawalFailed;
      return;
    }
    const pass = { withdrawalFailed };
    pendingRegrants.set(ruleId, pass);
    ruleRegrantQueue.enqueue(
      async () => {
        // Released first: a BU write landing during this pass must be able to
        // queue its own, since this one may already have read the tree.
        pendingRegrants.delete(ruleId);
        await service.evaluateRule(ruleId, SYSTEM_CTX as any);
      },
      (err: any) => {
        pendingRegrants.delete(ruleId);
        if (err instanceof RulePassUnconfirmedError) return; // already reported, naming the rule and the remedy
        if (pass.withdrawalFailed) {
          reportError(
            logger,
            `[sharing-rule] the grants sharing rule '${String(rule.name ?? ruleId)}' no longer gives after a business-unit write could not ` +
              'be withdrawn, and its pass in the background failed too, so people it no longer reaches may keep them ' +
              `until a pass confirms them. Remedy: ${RULE_PASS_REMEDY}.`,
            { rule: rule.name ?? ruleId, error: err?.message },
          );
          return;
        }
        logger?.warn?.(
          '[sharing-rule] business-unit re-grant failed — recipients who moved INTO a shared subtree stay '
            + 'without access until the next reconcile (any sharing-rule write, or a restart); grants that '
            + 'were withdrawn stay withdrawn',
          { rule: rule.name ?? ruleId, error: err?.message },
        );
      },
    );
  };

  /**
   * Withdraw one rule's grants from the recipients it no longer reaches;
   * `false` when that failed. Never throws: one rule failing must not stop the next, or the remaining
   * rules' stale grants would stay in place, which is the direction this whole
   * module exists to prevent.
   */
  const withdrawRetired = async (
    rule: SharingRuleRow,
    objectName: string,
    event: string,
    committed: boolean,
  ): Promise<boolean> => {
    try {
      const retired = await service.revokeRuleGrantsForRetiredRecipients(rule);
      if (retired > 0) {
        logger?.info?.(
          '[sharing-rule] business-unit graph changed — withdrew grants from recipients the rule no '
            + 'longer reaches',
          { rule: rule.name ?? rule.id, object: objectName, event, recipientsRetired: retired },
        );
      }
      return true;
    } catch (err: any) {
      if (committed) {
        reportError(
          logger,
          `[sharing-rule] a business-unit write committed, and withdrawing the grants sharing rule '${String(rule.name ?? rule.id)}' ` +
            `no longer gives failed, so its grants may not match the rule until a pass confirms them. Remedy: ${RULE_PASS_REMEDY}.`,
          { rule: rule.name ?? rule.id, object: objectName, event, error: err?.message },
        );
        return false;
      }
      logger?.warn?.(
        '[sharing-rule] business-unit revocation failed inside a transaction — this rule may still grant access to '
          + 'recipients it no longer reaches until the run after the commit, or the next reconcile',
        { rule: rule.name ?? rule.id, object: objectName, error: err?.message },
      );
      return false;
    }
  };

  /**
   * Which halves one recompute runs, and whether the write it follows has already
   * committed: in the run after a commit, and in the one run of a write with no transaction.
   */
  interface Halves { readonly revoke: boolean; readonly regrant: boolean; readonly committed: boolean }

  /** Reconcile one rule within the record's company for the people a membership write names. Never throws. */
  const reconcilePeople = async (rule: SharingRuleRow, users: readonly string[], event: string, committed: boolean): Promise<void> => {
    for (const user of users) {
      try {
        await service.reconcileRuleForUser!(rule, user);
      } catch (err: any) {
        if (err instanceof RulePassUnconfirmedError) continue; // already reported, naming the rule and the remedy
        const meta = { rule: rule.name ?? rule.id, object: 'sys_business_unit_member', event, user, error: err?.message };
        if (committed) {
          reportError(
            logger,
            `[sharing-rule] a unit membership write committed, and re-evaluating sharing rule '${String(rule.name ?? rule.id)}' ` +
              `for its user failed, so the user's grants may not match the rule until a pass confirms them. Remedy: ${RULE_PASS_REMEDY}.`,
            meta,
          );
          continue;
        }
        logger?.warn?.(
          '[sharing-rule] a unit membership changed and the person\'s grants of a rule could not be re-evaluated inside the '
            + 'transaction — they may not match the rule until the run after the commit, or the next reconcile',
          meta,
        );
      }
    }
  };

  const recompute = async (objectName: string, event: string, halves: Halves, moved: GraphMove): Promise<void> => {
    const rules = await service.listEveryRule({ activeOnly: true }, SYSTEM_CTX as any);
    // [ADR-0117 D6] The rules that ask which companies a post covers, in the organizations the write touched.
    const organizations = moved.organizations && new Set(moved.organizations);
    let within = (rules ?? []).filter((r) => sharesWithinRecordCompany(r) && ruleReadsRowsOf(ORGANIZATION_SCOPED, r, organizations));
    if (within.length > 0 && moved.users.length > 0 && service.reconcileRuleForUser) {
      // A new membership takes nobody's access away, and its pass confirms its own grants after the commit.
      if (halves.revoke) for (const rule of within) await reconcilePeople(rule, moved.users, event, halves.committed);
      within = [];
    }
    // [ADR-0170 D5] A row that names the unit is right wherever the unit is and whoever is in it.
    const affected = !moved.tree ? [] : (rules ?? []).filter((r) => BU_TREE_RECIPIENT_TYPES.has(r.recipient_type) && !service.storesUnitRows?.(r));
    // [ADR-0142 D2] A queue recipient reads the BU tree exactly when its
    // queue has a business-unit member; asked per queue rule, never assumed.
    if (moved.tree && queueReadsBusinessUnits) {
      for (const r of rules ?? []) {
        if (r.recipient_type === 'queue' && (await queueReadsBusinessUnits(r).catch(() => true))) affected.push(r);
      }
    }
    affected.push(...within);
    if (affected.length === 0) return;
    // Recorded before anything is withdrawn or queued, and inside a transaction
    // with it, so a process that stops before the queued pass ran leaves the
    // next boot the work. ⛔ Whether or not this run queues, and also when a
    // pass is queued already: ANOTHER pass of the rule may be running, which
    // read the unit before this write and would leave its place, or a finished
    // row, to the next boot.
    await service.oweWholePass?.(affected.map((rule) => String(rule.id)));
    for (const rule of affected) {
      // Safety half — synchronous and complete.
      // A second company takes access away from people of the first, also as a new unit whose write has committed.
      const revoke = sharesWithinRecordCompany(rule) ? moved.narrows : halves.revoke;
      const withdrawn = !revoke || await withdrawRetired(rule, objectName, event, halves.committed);
      // Restoration half — queued, coalesced, never awaited.
      if (halves.regrant) queueRegrant(rule, !withdrawn);
    }
  };

  /** A recompute that could not start, after its write has committed: which rules it owes is not known. */
  const reportNotRecomputed = (objectName: string, event: string, err: any): void => reportError(
    logger,
    `[sharing-rule] a write to '${objectName}' committed, and the sharing rules reading the business-unit tree ` +
      `could not be recomputed, so their grants may not match them until a pass confirms them. Remedy: ${RULE_PASSES_REMEDY}.`,
    { object: objectName, event, error: err?.message },
  );

  const onGraphWrite = (objectName: string, event: string) => async (hookCtx: any): Promise<void> => {
    const open = awaitsCommit(engine);
    try {
      const moved = graphMoveOf(objectName, event, hookCtx);
      if (!moved) return;
      if (open) {
        await repeatAfterCommit(engine, hookCtx, `bu-tree:${objectName}`, [JSON.stringify(moved)], async (moves) => {
          try {
            await recompute(objectName, event, { revoke: event !== 'afterInsert', regrant: true, committed: true }, together(moves));
          } catch (err: any) {
            reportNotRecomputed(objectName, event, err);
          }
        });
      }
      await recompute(objectName, event, { revoke: true, regrant: !open, committed: !open }, moved);
    } catch (err: any) {
      // A hook must not fail an operator's write.
      if (!open) {
        reportNotRecomputed(objectName, event, err);
        return;
      }
      logger?.warn?.('[sharing-rule] business-unit recompute failed', {
        object: objectName,
        event,
        error: err?.message,
      });
    }
  };

  for (const objectName of BU_GRAPH_OBJECTS) {
    for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
      engine.registerHook(event, onGraphWrite(objectName, event), {
        object: objectName,
        packageId: BU_TREE_RECOMPUTE_PACKAGE,
        // Behind the primary-BU projection (150) so the denormalised
        // `sys_user.primary_business_unit_id` is already in step, and behind
        // the rule recompute's own 180 for the same reason it sits there.
        priority: 190,
      });
    }
  }

  logger?.info?.('[sharing-rule] business-unit graph recompute hooks bound', {
    objects: [...BU_GRAPH_OBJECTS],
    recipientTypes: [...BU_TREE_RECIPIENT_TYPES],
  });
}

export function unbindBusinessUnitTreeRecompute(engine: MinimalEngine): number {
  if (typeof engine.unregisterHooksByPackage !== 'function') return 0;
  return engine.unregisterHooksByPackage(BU_TREE_RECOMPUTE_PACKAGE);
}
