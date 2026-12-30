// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Re-evaluate position- and team-recipient sharing rules when the MEMBERSHIP
 * behind the recipient changes.
 *
 * ## The invariant this module holds
 *
 * A sharing rule's grants are materialised per user (`sys_record_share`,
 * `recipient_type: 'user'`), so "who the rule reaches" is decided when the rule
 * is evaluated, not when a record is read. For a rule whose recipient is a
 * POSITION or a TEAM, who the rule reaches changes whenever a row in the table
 * that says who holds that recipient is written:
 *
 * | recipient_type | membership table    | recipient column | read by                                   |
 * |----------------|---------------------|------------------|-------------------------------------------|
 * | `position`     | `sys_user_position` | `position`       | `PositionGraphService` (source of truth, ADR-0057 D4) |
 * | `position`     | `sys_member`        | `role`           | `PositionGraphService`, through `TeamGraphService.expandRoleUsers` (ADR-0057 D4's transition source) |
 * | `team`         | `sys_team_member`   | `team_id`        | `TeamGraphService.expandUsers`            |
 *
 * So when one of those rows is inserted, deleted, or updated in a column the
 * expansion reads, every rule whose recipient it names is re-evaluated FOR THE
 * USER the row names, in the same write path: a new holder gains the rule's
 * grants and a former holder loses them before the write returns. Nobody has to
 * re-evaluate the rule by hand, and nothing waits for the shared record's next
 * write.
 *
 * `bindRuleHooks` binds only on each rule's own `object_name`, and
 * `bu-tree-recompute.ts` covers the two recipient kinds that read the
 * business-unit graph; this module covers the kinds whose expansion reads a
 * membership table instead. `user` (a literal id) and `field` (per record,
 * re-derived by the record's own write) have no membership table to watch. A
 * `field` with `expandAs` gives one row that names a business unit (ADR-0172):
 * who is in it is read with each request, so a membership write moves nothing here.
 *
 * [ADR-0142 D2/D7] A `queue` recipient expands through its member
 * specifications, so a position or team write moves it too: the rule
 * selection LOOKS THROUGH QUEUES — the queues whose specifications name the
 * written position or team ({@link QueueLookThrough}) — and reconciles the
 * queue-recipient rules naming them for the written user, exactly as it does a
 * position or team rule. A write to the queue's own rows (`sys_queue_member`)
 * names a set, not a user, and is recomputed by `queue-hooks.ts`.
 *
 * The two position tables are a UNION, for the expansion and for the holder
 * check alike: a user who loses the position in one of them and still holds it
 * in the other keeps the rule's grants.
 *
 * A position also stops or starts conferring access with no membership row
 * written, when the activation ledger switches it: `position-switch-recompute.ts`,
 * and when an assignment's `valid_from` or `valid_until` passes:
 * `passed-date-recompute.ts`.
 *
 * ## Cost: scoped to one user and to the rules that name the recipient
 *
 * The BU module refuses to recompute every rule on every graph write, and
 * queues its grant half, because a BU write can move MANY recipients and the
 * re-grant fans out to (matched records × moved members). That reason is
 * honoured here by scoping, not by deferral. A membership row moves exactly the
 * user it names, so each write:
 *
 *  1. returns at once when it cannot have changed who holds what — an update
 *     that surely left each of the source's expansion columns as it was stored
 *     ({@link writeCanChangeHolders});
 *  2. otherwise reads only the rules whose recipient is
 *     the position or team the row names (before or after the write), and —
 *     for an organization-scoped source — whose organization the row's
 *     organization can affect ({@link ruleReadsRowsOf}). A rule naming any
 *     other recipient is never touched;
 *  3. reconciles each kept rule for the named user alone
 *     (`SharingRuleService.reconcileRuleForUser`): an indexed holder check, that
 *     user's grants, and — only when the rule reaches the user — the rule's
 *     criteria read and the grants the user lacks.
 *
 * Nothing in that grows with how many OTHER users hold the recipient. A bulk
 * import of N rows dispatches these hooks once per row (the engine's per-row
 * contract, ADR-0058) and costs N user-scoped passes — work proportional to the
 * grants the import must produce anyway — never N whole-rule passes.
 *
 * Nothing is memoised across the rows of one write, deliberately, for the
 * reason `bu-tree-recompute.ts` gives: each row's verdict is read from the
 * state its own dispatch sees.
 *
 * ## Loops and ordering
 *
 * The handler writes only `sys_record_share`, and nothing that runs on a
 * `sys_record_share` write writes a membership table, so it cannot re-trigger
 * itself. `after`, not `before`: the verdict needs the membership as the write
 * leaves it. The rows it reads are the write's stored ones (`storedHookRow`) —
 * the inserted row (`result`), the pre-image (`previous`, on update and delete)
 * and the post-image, whatever an app's hook answered — never re-read, so a
 * delete still knows whose membership it removed.
 *
 * ## Inside a transaction
 *
 * An update or a delete can end access, so the same re-evaluation runs once
 * more after the commit of the transaction the write is part of
 * (`after-commit-repeat.ts`), for the users the write named. The rows of one
 * write that name the same recipients share one repeat, so a bulk removal from
 * one position lists its rules once. An insert ends nobody's access and has
 * none.
 *
 * System writes are NOT skipped. The realistic producers of these rows are an
 * HRIS or directory sync, a seed, and — for organization and team membership —
 * better-auth's own adapter, which writes through the engine as a system context. Skipping them would leave the
 * invariant false on the paths most likely to exercise it. The rule-hook
 * materialisation reached the same conclusion (`rule-hooks.ts`, the retired
 * `isSystem` skip).
 */

import { storedHookRow, type StoredHookRow } from '@objectstack/core';
import type { SharingRuleRow, SharingRuleRecipientType } from '@objectstack/spec/contracts';
import { canHaveChanged } from './stored-change.js';
import { sharesWithinRecordCompany } from './position-company-holders.js';
import { awaitsCommit, repeatAfterCommit, reportError } from './after-commit-repeat.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import type { RuleSelection, SharingRuleReconcilePassResult, UserPassOptions } from './sharing-rule-service.js';
import { RULE_PASS_REMEDY, RULE_PASSES_REMEDY, RulePassUnconfirmedError } from './rule-pass-second-reading.js';
import { membershipRolesOf } from './team-graph.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/**
 * Package id for these hooks.
 *
 * Distinct from `SHARING_RULE_HOOK_PACKAGE` for the reason
 * `BU_TREE_RECOMPUTE_PACKAGE` is: `unbindAllRuleHooks` runs on every rule
 * rebind, and these hooks must survive it. They carry no rule snapshot — the
 * handler lists the rules live on every write — so a rule authored at runtime
 * is covered without a rebind.
 */
export const RECIPIENT_MEMBERSHIP_RECOMPUTE_PACKAGE = 'plugin-sharing:recipient-membership-recompute';

/** One membership table whose rows say who holds a rule recipient. */
export interface RecipientMembershipSource {
  /** The membership table. */
  readonly object: string;
  /** The rule recipient kind its rows feed. */
  readonly recipientType: SharingRuleRecipientType;
  /** The column naming the recipient: a position name, a team id. */
  readonly recipientColumn: string;
  /**
   * The recipients one value of that column names. Absent, the value is one
   * recipient. `sys_member.role` holds a list of tiers.
   */
  readonly recipientsIn?: (value: unknown) => readonly string[];
  /**
   * Whether the recipient expansion scopes these rows by `organization_id`:
   * an organization rule counts only rows of its own organization, a
   * platform-global rule counts every row. `false` = the expansion reads the
   * rows whatever their organization.
   */
  readonly organizationScoped: boolean;
  /**
   * The columns the expansion reads. An update that changed none of them
   * cannot change who holds what, and is skipped.
   */
  readonly expansionColumns: readonly string[];
  /**
   * [ADR-0117 D6] The columns that say where a holding is held. They change
   * nobody's holding, so an update that moved only these re-evaluates the rules
   * that share only within the record's company, and no other rule.
   */
  readonly placeColumns?: readonly string[];
}

/**
 * The membership tables watched, measured against the expansions
 * `SharingRuleService.expandRecipient` runs (see the module table):
 *
 *  - `sys_user_position` — `PositionGraphService` filters on `position` and,
 *    for an organization rule, `organization_id`; it projects `user_id` and
 *    drops a holder outside `valid_from` / `valid_until` (ADR-0091 D2), so a
 *    change to the window moves the holding as surely as a change of user. The
 *    unit an assignment is held at decides the reach of the rules that share only
 *    within the record's company, and of those alone.
 *  - `sys_member` — the same service unions the members whose `role` names the
 *    position among its comma-separated tiers, under the same organization
 *    scope; the row has no validity window. A tier matches as it is stored
 *    (`admin`), not by its built-in identity name (`org_admin`).
 *  - `sys_team_member` — `TeamGraphService.expandUsers` filters on `team_id`
 *    alone, with no organization scope.
 */
export const RECIPIENT_MEMBERSHIP_SOURCES: readonly RecipientMembershipSource[] = Object.freeze([
  {
    object: 'sys_user_position',
    recipientType: 'position',
    recipientColumn: 'position',
    organizationScoped: true,
    expansionColumns: ['user_id', 'position', 'organization_id', 'valid_from', 'valid_until'],
    placeColumns: ['business_unit_id'],
  },
  {
    object: 'sys_member',
    recipientType: 'position',
    recipientColumn: 'role',
    recipientsIn: membershipRolesOf,
    organizationScoped: true,
    expansionColumns: ['user_id', 'role', 'organization_id'],
  },
  {
    object: 'sys_team_member',
    recipientType: 'team',
    recipientColumn: 'team_id',
    organizationScoped: false,
    expansionColumns: ['user_id', 'team_id'],
  },
]);

const MEMBERSHIP_EVENTS = ['afterInsert', 'afterUpdate', 'afterDelete'] as const;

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
 * [ADR-0142 D2] The ownership-queue service's look-through: the queues in an
 * organization whose member specifications name one of `values` under `kind`.
 * `onFailedRead: 'refuse'` rejects when the member rows cannot be read.
 */
export interface QueueLookThrough {
  queuesNaming(
    kind: string,
    values: ReadonlySet<string>,
    organizationId: string | null,
    options?: { onFailedRead?: 'nobody' | 'refuse' },
  ): Promise<string[]>;
}

/** The slice of `SharingRuleService` this module drives. */
export interface RecipientMembershipRuleService {
  listEveryRule(filter: RuleSelection, context: any): Promise<SharingRuleRow[]>;
  reconcileRuleForUser(rule: SharingRuleRow, userId: string, options?: UserPassOptions): Promise<SharingRuleReconcilePassResult>;
}

/**
 * Could this write have changed who holds a recipient?
 *
 * Inserts and deletes always could. An update is judged on its stored row
 * before and after ({@link canHaveChanged}); anything unreadable answers
 * `true` — "cannot tell" must never collapse into "nothing changed", which is
 * the direction that would leave a former holder's grants in place.
 */
export function writeCanChangeHolders(
  source: RecipientMembershipSource,
  event: string,
  hookCtx: any,
  stored: StoredHookRow = storedHookRow(hookCtx),
): boolean {
  return event !== 'afterUpdate' || canHaveChanged(stored, hookCtx?.input?.data, source.expansionColumns);
}

/**
 * Does `rule`'s expansion read membership rows of the given organizations?
 *
 * Mirrors the expansion's own scope: for an organization-scoped source, an
 * organization rule counts only rows stamped with its organization, while a
 * platform-global rule (`organization_id` null) counts every row. `orgs` is
 * `null` when a row's organization could not be read, which affects every rule
 * — again "cannot tell" never reads as "not affected".
 */
export function ruleReadsRowsOf(
  source: Pick<RecipientMembershipSource, 'organizationScoped'>,
  rule: Pick<SharingRuleRow, 'organization_id'>,
  orgs: ReadonlySet<string | null> | null,
): boolean {
  if (!source.organizationScoped || orgs === null) return true;
  if (rule.organization_id == null || rule.organization_id === '') return true;
  return orgs.has(String(rule.organization_id));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function present(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v);
  return s === '' ? null : s;
}

/**
 * The membership row(s) of a write, as stored: the inserted row, the pre-image
 * and post-image of an update, the pre-image of a delete. The engine keeps all
 * three (`result` on insert and update, `previous` on update and delete);
 * `missing` reports a write that lacks one, so the caller can say so instead of
 * silently reconciling half a move.
 */
function membershipRowsOf(event: string, stored: StoredHookRow): { rows: Record<string, unknown>[]; missing: boolean } {
  const previous = isRecord(stored.previous) ? stored.previous : null;
  const result = isRecord(stored.result) ? stored.result : null;
  if (event === 'afterInsert') return { rows: result ? [result] : [], missing: !result };
  if (event === 'afterDelete') return { rows: previous ? [previous] : [], missing: !previous };
  // afterUpdate — the post-image is the pre-image overlaid with the result,
  // so a result carrying only the written columns still names the user.
  const rows: Record<string, unknown>[] = [];
  if (previous) rows.push(previous);
  if (result) rows.push(previous ? { ...previous, ...result } : result);
  return { rows, missing: !previous || !result };
}

/**
 * Bind the recipient-membership recompute hooks: `afterInsert` /
 * `afterUpdate` / `afterDelete` on each of {@link RECIPIENT_MEMBERSHIP_SOURCES}.
 */
export function bindRecipientMembershipRecompute(
  engine: MinimalEngine,
  service: RecipientMembershipRuleService,
  logger?: OptionalSharingLogger,
  queues?: QueueLookThrough,
): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(RECIPIENT_MEMBERSHIP_RECOMPUTE_PACKAGE);
  }

  /** Whom one membership write moved: the recipients its rows name, and their organizations (`null`: unreadable). */
  interface MovedHolding {
    readonly recipients: ReadonlySet<string>;
    readonly orgs: ReadonlySet<string | null> | null;
    /** Only where the holding is held moved ({@link RecipientMembershipSource.placeColumns}). */
    readonly placeOnly: boolean;
    /** The rules the write was judged by, by id and organization. */
    readonly judged: Map<string, SharingRuleRow>;
    /** Is it judged again after its commit? */
    readonly repeated: boolean;
  }

  /** Reconcile the rules naming the written recipients for `users`; `committed`: the repeat after the write's commit. */
  const reconcileHolders = async (
    source: RecipientMembershipSource,
    event: string,
    { recipients, orgs, placeOnly, judged, repeated }: MovedHolding,
    users: Iterable<string>,
    committed: boolean,
  ): Promise<void> => {
    const queueRules = queues && !placeOnly ? await service.listEveryRule({ recipientType: 'queue' }, SYSTEM_CTX) : [];
    // [ADR-0142 D2] The queues naming the written recipient, in the row's
    // organization(s) — or everywhere when the organization is unreadable.
    // After the commit a failed read is no answer: every queue rule is then
    // attempted, and each reads its own queue.
    let queueNames: Set<string> | null = new Set<string>();
    if (queues && queueRules.length > 0) {
      try {
        for (const org of orgs ?? [null]) {
          const naming = await queues.queuesNaming(
            source.recipientType, recipients, org, ...(committed ? [{ onFailedRead: 'refuse' as const }] : []),
          );
          for (const name of naming) queueNames.add(name);
        }
      } catch (err) {
        if (!committed) throw err;
        queueNames = null;
      }
    }
    const affected = [
      ...await service.listEveryRule({ recipientType: source.recipientType, recipientIds: recipients }, SYSTEM_CTX),
      ...queueRules.filter((rule) => queueNames === null || queueNames.has(String(rule.recipient_id))),
    ].filter((rule) => ruleReadsRowsOf(source, rule, orgs) && (!placeOnly || sharesWithinRecordCompany(rule)));
    const keyOf = (rule: SharingRuleRow) => JSON.stringify([rule.id, String(rule.organization_id)]);
    if (!committed) for (const rule of affected) judged.set(keyOf(rule), rule);
    // One the write was judged by may name somebody else by now, and give this user its rows still.
    const named = new Set(affected.map(keyOf));
    const changed = committed ? [...judged].filter(([key]) => !named.has(key)).map(([, rule]) => rule) : [];
    for (const rule of [...affected, ...changed]) {
      for (const userId of users) {
        // One rule failing for one user must not stop the rest: the next pair
        // may be the withdrawal this write exists to deliver.
        try {
          const pass = await service.reconcileRuleForUser(rule, userId, { repeated: !committed && repeated, changedSince: changed.includes(rule) });
          if (pass.grantsCreated > 0 || pass.grantsUpdated > 0 || pass.grantsRevoked > 0) {
            logger?.info?.('[sharing-rule] recipient membership changed — re-evaluated the rule for the user', {
              rule: rule.name ?? rule.id,
              object: source.object,
              event,
              user: userId,
              grantsCreated: pass.grantsCreated,
              grantsUpdated: pass.grantsUpdated,
              grantsRevoked: pass.grantsRevoked,
            });
          }
        } catch (err: any) {
          if (err instanceof RulePassUnconfirmedError) continue; // already reported, naming the rule and the remedy
          const meta = { rule: rule.name ?? rule.id, object: source.object, event, user: userId, error: err?.message };
          if (committed) {
            reportError(
              logger,
              `[sharing-rule] a membership write committed, and re-evaluating sharing rule '${String(rule.name ?? rule.id)}' ` +
                `for its user failed, so the user\'s grants may not match the rule until a pass confirms them. Remedy: ${RULE_PASS_REMEDY}.`,
              meta,
            );
            continue;
          }
          logger?.warn?.(
            '[sharing-rule] recipient membership re-evaluation failed — this user\'s grants of the rule may not '
              + 'match their membership until the rule is re-evaluated (any write to the rule, or a restart)',
            meta,
          );
        }
      }
    }
  };

  const onMembershipWrite = (source: RecipientMembershipSource, event: string) => async (hookCtx: any): Promise<void> => {
    try {
      const stored = storedHookRow(hookCtx);
      const placeOnly = !writeCanChangeHolders(source, event, hookCtx, stored);
      if (placeOnly && !(source.placeColumns && canHaveChanged(stored, hookCtx?.input?.data, source.placeColumns))) return;
      const { rows, missing } = membershipRowsOf(event, stored);
      if (missing) {
        logger?.warn?.(
          '[sharing-rule] a membership write reached the recompute without the row it changed — the rules naming '
            + 'its recipient are re-evaluated only for the user that could be read; re-evaluate them to converge',
          { object: source.object, event },
        );
      }
      const users = [...new Set(rows.map((r) => present(r.user_id)).filter((v): v is string => v !== null))];
      const recipientsIn = source.recipientsIn ?? ((value: unknown) => {
        const recipient = present(value);
        return recipient === null ? [] : [recipient];
      });
      const recipients = new Set(rows.flatMap((r) => recipientsIn(r[source.recipientColumn])));
      if (users.length === 0 || recipients.size === 0) return;
      const orgs: Set<string | null> | null = rows.every((r) => Object.prototype.hasOwnProperty.call(r, 'organization_id'))
        ? new Set(rows.map((r) => present(r.organization_id)))
        : null;

      const moved: MovedHolding = {
        recipients, orgs, placeOnly, judged: new Map(), repeated: event !== 'afterInsert' && awaitsCommit(engine),
      };
      if (event !== 'afterInsert') {
        const key = `membership:${source.object}:${placeOnly ? 'place:' : ''}${JSON.stringify([[...recipients].sort(), orgs && [...orgs].sort()])}`;
        await repeatAfterCommit(engine, hookCtx, key, users, async (everyUser) => {
          try {
            await reconcileHolders(source, event, moved, everyUser, true);
          } catch (err: any) {
            reportError(
              logger,
              `[sharing-rule] a write to '${source.object}' committed, and the sharing rules naming its recipient could ` +
                `not be re-evaluated, so their grants may not match them until a pass confirms them. Remedy: ${RULE_PASSES_REMEDY}.`,
              { object: source.object, event, recipients: [...recipients], error: err?.message },
            );
          }
        });
      }
      await reconcileHolders(source, event, moved, users, false);
    } catch (err: any) {
      // A hook must not fail an operator's write.
      logger?.warn?.('[sharing-rule] recipient membership recompute failed', {
        object: source.object,
        event,
        error: err?.message,
      });
    }
  };

  for (const source of RECIPIENT_MEMBERSHIP_SOURCES) {
    for (const event of MEMBERSHIP_EVENTS) {
      engine.registerHook(event, onMembershipWrite(source, event), {
        object: source.object,
        packageId: RECIPIENT_MEMBERSHIP_RECOMPUTE_PACKAGE,
        // Behind the rule recompute's own 180, beside the BU recompute's 190.
        priority: 190,
      });
    }
  }

  logger?.info?.('[sharing-rule] recipient membership recompute hooks bound', {
    objects: RECIPIENT_MEMBERSHIP_SOURCES.map((s) => s.object),
  });
}

export function unbindRecipientMembershipRecompute(engine: MinimalEngine): number {
  if (typeof engine.unregisterHooksByPackage !== 'function') return 0;
  return engine.unregisterHooksByPackage(RECIPIENT_MEMBERSHIP_RECOMPUTE_PACKAGE);
}
