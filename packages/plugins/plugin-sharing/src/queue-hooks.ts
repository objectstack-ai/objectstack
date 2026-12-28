// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0142 D1/D2/D7] The hooks the authored queue tables carry.
 *
 * ## The name guard — one namespace
 *
 * A queue is referenced everywhere by its machine name, declared or authored,
 * resolved registry-first. So a `sys_queue` row may not take a declared
 * queue's name — it would be a second queue under a name that already answers
 * — and a name must be snake_case, because the `queue` column, an assignment
 * rule's target, an approver's value and a sharing recipient's value all carry
 * it verbatim. Authoring a queue in Setup is a plain data insert, so the guard
 * is a hook on the table rather than a check inside a service method nobody
 * calls.
 *
 * The SHAPE of a `sys_queue` name is not judged here: `sys_queue` declares it
 * as its `queue_name_shape` format rule (`objects/sys-queue.object.ts`), which
 * the engine evaluates on every insert and update after the `beforeInsert` /
 * `beforeUpdate` hooks and words in the caller's locale from the bundle's
 * `_validations` entry. A hook refusal here would answer first, in English,
 * so this guard steps aside for a string the rule will refuse, and for an
 * absent name, which `required` refuses the same way. What only the runtime
 * knows stays here: a declared queue's name, and a value that is not text at
 * all. A declaration that arrives OVER an existing row (a package installed
 * after the organization authored the name) is not a write this guard sees: it
 * is reported at boot by {@link reportShadowedAuthoredQueues}, loudly, and the
 * declared queue answers for the name.
 *
 * ## The queue-recipient recompute
 *
 * A sharing rule whose recipient is a queue materialises its grants per member
 * (ADR-0142 D7), so a write that changes who is in the queue must move them.
 * These write paths can:
 *
 * | written table                       | module                                |
 * |-------------------------------------|---------------------------------------|
 * | `sys_queue_member`, `sys_queue`     | this one — the queue's own rows       |
 * | `sys_user_position`, `sys_member`, `sys_team_member` | `recipient-membership-recompute.ts`, which looks through queues naming the written position or team |
 * | `sys_metadata_activation`, a `position` row | `position-switch-recompute.ts`, for a queue with the position among its members |
 * | `sys_business_unit(_member)`        | `bu-tree-recompute.ts`, for a queue with a business-unit member |
 *
 * A member row names a SET of people, not one user, so this module recomputes
 * the way the business-unit module does: the revocation half synchronously
 * (`revokeRuleGrantsForRetiredRecipients`) and the re-grant half on the shared
 * re-grant queue, coalesced per rule, and recorded as owed so the next boot
 * runs one lost to a stop (`rule-pass-progress.ts`). Inside a transaction the
 * mark commits with the write, the re-grant is queued after the commit, and the
 * revocation runs once more there, over the rules listed again
 * (`after-commit-repeat.ts`). ⛔ The recipient never confers
 * sitting-record access — that is the access path's (`SharingService`), read
 * per request, and needs no recompute at all.
 */

import type { SharingRuleRow } from '@objectstack/spec/contracts';
import type { FieldErrorCode } from '@objectstack/spec/api';
import { awaitsCommit, repeatAfterCommit, reportError } from './after-commit-repeat.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { RULE_PASS_REMEDY, RULE_PASSES_REMEDY, RulePassUnconfirmedError } from './rule-pass-second-reading.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import type { RuleSelection } from './sharing-rule-service.js';
import { METADATA_ACTIVATION_TABLE, storedHookRow } from '@objectstack/core';
import { QUEUE_NAME_PATTERN } from './objects/sys-queue.object.js';
import {
  QUEUE_ACTIVATION_TYPE,
  QUEUE_MEMBER_OBJECT,
  QUEUE_OBJECT,
  type OwnershipQueueService,
  type FailedLedgerReadAnswer,
} from './ownership-queue-service.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** Package id of the name / row guards. */
export const QUEUE_GUARD_PACKAGE = 'plugin-sharing:queue-guard';
/** Package id of the queue-recipient recompute hooks. */
export const QUEUE_RECIPIENT_RECOMPUTE_PACKAGE = 'plugin-sharing:queue-recipient-recompute';

const QUEUE_NAME_RE = new RegExp(QUEUE_NAME_PATTERN);

interface MinimalEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => any | Promise<any>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
  /** `ObjectQL.runAwaitedAfterOpenUnitsCommit`; absent, no unit of work is waited for. */
  runAwaitedAfterOpenUnitsCommit?(body: () => Promise<void>): Promise<void>;
  find?(object: string, options?: any): Promise<any[]>;
}

/**
 * Field-level refusal for a queue row, on the data-API path. The same shape
 * `SharingCriteriaValidationError` uses (`code: 'VALIDATION_FAILED'`, a
 * `fields[]` entry), so REST answers it as a validation failure naming the
 * field. The entry's code is a member of the closed field-level catalog
 * (`FieldErrorCode`).
 */
export class QueueValidationError extends Error {
  readonly code = 'VALIDATION_FAILED';
  readonly fields: Array<{ field: string; code: FieldErrorCode; message: string }>;
  constructor(issue: { field: string; code: FieldErrorCode; message: string }) {
    super(issue.message);
    this.name = 'ValidationError';
    this.fields = [issue];
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function present(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v);
  return s === '' ? null : s;
}

/** Bind the `sys_queue` name guard and the `sys_queue_member` queue-name guard. */
export function bindQueueGuards(engine: MinimalEngine, queues: Pick<OwnershipQueueService, 'isDeclaredQueueName'>): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') engine.unregisterHooksByPackage(QUEUE_GUARD_PACKAGE);

  const queueRowGuard = (insert: boolean) => (ctx: any) => {
    const data = ctx?.input?.data;
    if (!isRecord(data)) return;
    if (!insert && !Object.prototype.hasOwnProperty.call(data, 'name')) return;
    const name = data.name;
    // Absent: `required` refuses it. A string of the wrong shape: the declared
    // `queue_name_shape` rule refuses it. Both answer after this hook, in the
    // caller's locale.
    if (name === undefined || name === null || name === '') return;
    if (typeof name !== 'string') {
      throw new QueueValidationError({
        field: 'name',
        code: 'invalid_format',
        message: `A queue name is a machine name — lowercase letters, digits and underscores, starting with a letter (got ${JSON.stringify(name)}). Records, assignment rules, approvals and sharing rules refer to the queue by it.`,
      });
    }
    if (!QUEUE_NAME_RE.test(name)) return;
    if (queues.isDeclaredQueueName(name)) {
      throw new QueueValidationError({
        field: 'name',
        code: 'invalid_value',
        message:
          `'${name}' is the name of a queue an installed app declares, and one name means one queue. ` +
          `To staff that queue, add members to it under its name; for a queue of your own, choose another name.`,
      });
    }
  };

  const memberRowGuard = (insert: boolean) => (ctx: any) => {
    const data = ctx?.input?.data;
    if (!isRecord(data)) return;
    if (!insert && !Object.prototype.hasOwnProperty.call(data, 'queue')) return;
    const queue = data.queue;
    if (typeof queue !== 'string' || !QUEUE_NAME_RE.test(queue)) {
      throw new QueueValidationError({
        field: 'queue',
        code: 'invalid_format',
        message: `Name the queue by its machine name — lowercase letters, digits and underscores (got ${JSON.stringify(queue)}).`,
      });
    }
  };

  const opts = (object: string) => ({ object, packageId: QUEUE_GUARD_PACKAGE, priority: 100 });
  engine.registerHook('beforeInsert', queueRowGuard(true), opts(QUEUE_OBJECT));
  engine.registerHook('beforeUpdate', queueRowGuard(false), opts(QUEUE_OBJECT));
  engine.registerHook('beforeInsert', memberRowGuard(true), opts(QUEUE_MEMBER_OBJECT));
  engine.registerHook('beforeUpdate', memberRowGuard(false), opts(QUEUE_MEMBER_OBJECT));
}

/**
 * Report, at boot, every `sys_queue` row whose name a package now declares.
 * The declared queue answers for the name (registry-first), so the row is
 * shadowed: its members still join the declared queue, its label does not.
 * Logged at `error`, naming the row's organization, because an administrator
 * has to act — rename the row — and nothing else will say so.
 */
export async function reportShadowedAuthoredQueues(
  engine: MinimalEngine,
  queues: Pick<OwnershipQueueService, 'isDeclaredQueueName'>,
  logger?: {
    warn: (msg: string, meta?: Record<string, any>) => void;
    error?: (msg: string, meta?: Record<string, any>) => void;
  },
): Promise<void> {
  if (typeof engine.find !== 'function') return;
  let rows: any[] = [];
  try {
    rows = await engine.find(QUEUE_OBJECT, { fields: ['name', 'organization_id'], limit: 10000, context: SYSTEM_CTX });
  } catch {
    return; // no table yet — nothing authored to shadow
  }
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = present(row?.name);
    if (!name || !queues.isDeclaredQueueName(name)) continue;
    const msg =
      `[queue] an organization's queue '${name}' is shadowed by a queue an installed app declares under the same ` +
      'name — the declared queue answers for it. Rename the organization\'s queue to keep it.';
    const meta = { queue: name, organization: present(row?.organization_id) };
    if (logger?.error) logger.error(msg, meta);
    else logger?.warn(msg, meta);
  }
}

/** The slice of `SharingRuleService` the recompute drives. */
export interface QueueRecipientRuleService {
  listEveryRule(filter: RuleSelection, context: any): Promise<SharingRuleRow[]>;
  revokeRuleGrantsForRetiredRecipients(
    rule: SharingRuleRow,
    options?: { onFailedLedgerRead?: FailedLedgerReadAnswer },
  ): Promise<number>;
  evaluateRule(idOrName: string, context: any, options?: { onFailedLedgerRead?: FailedLedgerReadAnswer }): Promise<unknown>;
  oweWholePass?(ruleIds: readonly string[]): Promise<void>;
}

/**
 * Rules with a re-grant queued by {@link recomputeRuleRecipients} and not yet
 * started, with what that pass answers for an unreadable ledger. Coalescing
 * keeps the stricter answer: one caller's `'refuse'` holds for the shared pass,
 * and so does one caller's failed withdrawal, for what its failure is said to be.
 */
const pendingQueueRegrants = new Map<string, { onFailedLedgerRead?: FailedLedgerReadAnswer; withdrawalFailed: boolean }>();

/** Test seam: are any coalesced queue re-grants outstanding? */
export function pendingQueueRecipientRegrants(): number {
  return pendingQueueRegrants.size;
}

/** Where a recompute stands with respect to the transaction of the write it follows. Neither set: there is none. */
export interface RecomputeTiming {
  /** The transaction is still open: revoke now, and leave the re-grant to the run after its commit. */
  readonly beforeCommit?: boolean;
  /**
   * The write has committed: the run after its commit, or the one run of a write with no
   * transaction. A revocation that fails is reported at `error`, for no write is left to
   * fail. A caller whose write fails with it sets neither.
   */
  readonly committed?: boolean;
}

/**
 * Recompute the queue-recipient rules naming `queueNames`: revoke from the
 * members a rule no longer reaches now, queue the re-grant. Exported for the
 * two other recompute modules' look-through.
 */
export async function recomputeQueueRecipientRules(
  service: QueueRecipientRuleService,
  queueNames: ReadonlySet<string>,
  logger: OptionalSharingLogger | undefined,
  source: { object: string; event: string },
  timing: RecomputeTiming = {},
): Promise<void> {
  if (queueNames.size === 0) return;
  const affected = await service.listEveryRule({ activeOnly: true, recipientType: 'queue', recipientIds: queueNames }, SYSTEM_CTX as any);
  await recomputeRuleRecipients(service, affected, logger, { cause: 'queue membership changed', ...source }, timing);
}

/**
 * Recompute `affected` after a write that moved a SET of recipients: per rule,
 * revoke from the recipients it no longer reaches now, then queue one
 * whole-rule pass on the shared re-grant queue for those it reaches anew. A
 * rule whose revocation fails does not stop the next; the errors are logged
 * and answered, for a caller whose write must fail with them, which is also the
 * caller that passes `onFailedLedgerRead: 'refuse'`. That answer holds for both
 * halves: a queued pass that read an unreadable ledger as "on" would write back
 * what the revocation just withdrew. {@link RecomputeTiming} says where the
 * write's transaction stands.
 */
export async function recomputeRuleRecipients(
  service: QueueRecipientRuleService,
  affected: readonly SharingRuleRow[],
  logger: OptionalSharingLogger | undefined,
  source: { cause: string; object: string; event: string },
  { beforeCommit, committed, ...options }: RecomputeTiming & { onFailedLedgerRead?: FailedLedgerReadAnswer } = {},
): Promise<unknown[]> {
  const failures: unknown[] = [];
  const { cause, ...meta } = source;
  // Recorded before anything is withdrawn or queued, and with the write when its
  // transaction is open, so a process that stops before the queued pass ran
  // leaves the next boot the work. ⛔ Also when a pass is queued already:
  // another pass of the rule may be running (`bu-tree-recompute.ts`).
  if (affected.length > 0) await service.oweWholePass?.(affected.map((rule) => String(rule.id)));
  for (const rule of affected) {
    let withdrawalFailed = false;
    try {
      const retired = await service.revokeRuleGrantsForRetiredRecipients(rule, options);
      if (retired > 0) {
        logger?.info?.(`[sharing-rule] ${cause} — withdrew grants from recipients the rule no longer reaches`, {
          rule: rule.name ?? rule.id, ...meta, recipientsRetired: retired,
        });
      }
    } catch (err: any) {
      failures.push(err);
      withdrawalFailed = true;
      const at = { rule: rule.name ?? rule.id, ...meta, error: err?.message };
      if (committed) {
        reportError(
          logger,
          `[sharing-rule] ${cause} and committed, and withdrawing the grants sharing rule '${String(rule.name ?? rule.id)}' ` +
            `no longer gives failed, so its grants may not match the rule until a pass confirms them. Remedy: ${RULE_PASS_REMEDY}.`,
          at,
        );
      } else {
        logger?.warn?.(
          `[sharing-rule] ${cause}: the revocation failed — this rule may still grant access to former recipients ` +
            'until the next reconcile',
          at,
        );
      }
    }
    if (beforeCommit) continue;
    const ruleId = String(rule.id);
    const waiting = pendingQueueRegrants.get(ruleId);
    if (waiting) {
      if (waiting.onFailedLedgerRead !== 'refuse') waiting.onFailedLedgerRead = options.onFailedLedgerRead ?? waiting.onFailedLedgerRead;
      waiting.withdrawalFailed ||= withdrawalFailed;
      continue;
    }
    const pass = { onFailedLedgerRead: options.onFailedLedgerRead, withdrawalFailed };
    pendingQueueRegrants.set(ruleId, pass);
    ruleRegrantQueue.enqueue(
      async () => {
        const { onFailedLedgerRead } = pass;
        pendingQueueRegrants.delete(ruleId);
        await service.evaluateRule(ruleId, SYSTEM_CTX as any, ...(onFailedLedgerRead ? [{ onFailedLedgerRead }] : []));
      },
      (err: any) => {
        pendingQueueRegrants.delete(ruleId);
        if (err instanceof RulePassUnconfirmedError) return; // already reported, naming the rule and the remedy
        if (pass.withdrawalFailed) {
          reportError(
            logger,
            `[sharing-rule] ${cause}: the grants sharing rule '${String(rule.name ?? ruleId)}' no longer gives could not be withdrawn, ` +
              'and its pass in the background failed too, so people it no longer reaches may keep them ' +
              `until a pass confirms them. Remedy: ${RULE_PASS_REMEDY}.`,
            { rule: rule.name ?? ruleId, error: err?.message },
          );
          return;
        }
        logger?.warn?.(
          `[sharing-rule] ${cause}: the re-grant failed — new recipients stay without the rule's access until the ` +
            'next reconcile (any sharing-rule write, or a restart)',
          { rule: rule.name ?? ruleId, error: err?.message },
        );
      },
    );
  }
  return failures;
}

/** The queue names a `sys_queue` / `sys_queue_member` write touches, before and after: as stored, and as it was sent. */
function queueNamesOf(object: string, hookCtx: any): Set<string> {
  const column = object === QUEUE_OBJECT ? 'name' : 'queue';
  const out = new Set<string>();
  const { previous, result } = storedHookRow(hookCtx);
  for (const row of [previous, result, hookCtx?.input?.data]) {
    if (!isRecord(row)) continue;
    const name = present(row[column]);
    if (name) out.add(name);
  }
  return out;
}

/** Bind the recompute on the queue's own tables and on the activation ledger's `queue` rows. */
export function bindQueueRecipientRecompute(
  engine: MinimalEngine,
  service: QueueRecipientRuleService,
  logger?: OptionalSharingLogger,
): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(QUEUE_RECIPIENT_RECOMPUTE_PACKAGE);
  }
  /** A recompute that could not start, after its write has committed: which rules it owes is not known. */
  const reportNotRecomputed = (source: { object: string; event: string }, names: Iterable<string>, err: any): void => reportError(
    logger,
    `[sharing-rule] a write to '${source.object}' committed, and the sharing rules naming the queue could not be ` +
      `recomputed, so their grants may not match them until a pass confirms them. Remedy: ${RULE_PASSES_REMEDY}.`,
    { ...source, queues: [...names], error: err?.message },
  );
  /** Recompute the rules naming `names` in the write, and once more after its commit when a transaction is open. */
  const recompute = async (hookCtx: any, names: ReadonlySet<string>, source: { object: string; event: string }): Promise<void> => {
    if (names.size === 0) return;
    const beforeCommit = awaitsCommit(engine);
    if (beforeCommit) {
      await repeatAfterCommit(engine, hookCtx, `queue:${source.object}`, names, async (every) => {
        try {
          await recomputeQueueRecipientRules(service, every, logger, source, { committed: true });
        } catch (err: any) {
          reportNotRecomputed(source, every, err);
        }
      });
    }
    await recomputeQueueRecipientRules(service, names, logger, source, { beforeCommit, committed: !beforeCommit });
  };
  for (const object of [QUEUE_OBJECT, QUEUE_MEMBER_OBJECT]) {
    for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
      engine.registerHook(
        event,
        async (hookCtx: any) => {
          let names = new Set<string>();
          try {
            names = queueNamesOf(object, hookCtx);
            await recompute(hookCtx, names, { object, event });
          } catch (err: any) {
            // A hook must not fail an operator's write.
            if (!awaitsCommit(engine)) {
              reportNotRecomputed({ object, event }, names, err);
              return;
            }
            logger?.warn?.('[sharing-rule] queue-recipient recompute failed', { object, event, error: err?.message });
          }
        },
        { object, packageId: QUEUE_RECIPIENT_RECOMPUTE_PACKAGE, priority: 190 },
      );
    }
  }
  // A declared queue switched on or off in the activation ledger changes whom
  // it reaches (off: nobody), so the queue-recipient rules naming it are
  // recomputed on the ledger write. Not caught here: as the declared-sharing-
  // rule switch's reconcile, a failure is the write's, so the activation door
  // never answers 200 over a switched-off queue's grants still standing.
  for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
    engine.registerHook(
      event,
      async (hookCtx: any) => {
        // The update patch carries `{ id, active, … }`; type and name come from
        // the pre-image, an insert's from the row itself. Both as stored.
        const { previous, result } = storedHookRow(hookCtx) as { previous: any; result: any };
        const row = { ...(previous ?? {}), ...(result ?? hookCtx?.input?.data ?? {}) };
        if (row.metadata_type !== QUEUE_ACTIVATION_TYPE) return;
        const name = present(row.name);
        if (!name) return;
        await recompute(hookCtx, new Set([name]), { object: METADATA_ACTIVATION_TABLE, event });
      },
      { object: METADATA_ACTIVATION_TABLE, packageId: QUEUE_RECIPIENT_RECOMPUTE_PACKAGE, priority: 190 },
    );
  }
}
