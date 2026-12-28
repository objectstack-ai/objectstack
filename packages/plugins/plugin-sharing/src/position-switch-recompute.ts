// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Re-evaluate the sharing rules a POSITION SWITCH moves: a position switched
 * off confers no access, so a rule naming it reaches nobody, and one switched
 * on again reaches its holders (`SharingRuleService.positionConfersAccess`).
 *
 * The switch is a write to the activation ledger (`sys_metadata_activation`,
 * ADR-0126 §3 regime C), not to a membership table
 * (`recipient-membership-recompute.ts`). This module watches the ledger's
 * `position` rows and recomputes, in the write that flips the switch,
 * every active rule the position feeds:
 *
 *  - a rule whose recipient is the position;
 *  - [ADR-0142 D2] a rule whose recipient is a queue with the position among
 *    its members ({@link QueueLookThrough}).
 *
 * The ledger carries no organization, so the switch covers the rules of every
 * organization.
 *
 * ## The two halves
 *
 * A switch moves every holder at once, not the one user a membership row
 * names, so this recomputes the way `queue-hooks.ts` does for a queue's switch
 * ({@link recomputeRuleRecipients}): grants the rule no longer reaches are
 * withdrawn before the write returns, and grants it now owes are written by a
 * pass on the shared re-grant queue. Only grants the rule itself made are
 * touched; a share a person gave is not.
 *
 * ## Failures
 *
 * Every affected rule is attempted. A withdrawal that failed is then the
 * switch's own failure, as it is for a declared sharing rule's switch
 * (`bindSharingRuleActivationReconcile`): the activation door never answers
 * success over a switched-off position whose grants still stand. A read the
 * withdrawal rests on counts as part of it:
 *
 *  - when the queues naming the position cannot be read, every active queue
 *    rule is attempted, and each re-reads its own queue;
 *  - when the ledger cannot be read, the rule's withdrawal fails
 *    (`onFailedLedgerRead: 'refuse'`), where every other recompute reads "on".
 *    The queued pass reads it the same way, and grants nothing on a failure.
 *
 * ## Inside a transaction
 *
 * The pass that writes owed grants is queued after the commit, and the
 * withdrawal runs once more there over the rules listed again, reading the
 * ledger the same way (`after-commit-repeat.ts`). A failure there can no longer
 * fail the switch, so it is logged at `error`, naming the rule and the remedy.
 */

import { METADATA_ACTIVATION_TABLE, storedHookRow } from '@objectstack/core';
import { canHaveChanged } from './stored-change.js';
import { awaitsCommit, repeatAfterCommit, reportError } from './after-commit-repeat.js';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { recomputeRuleRecipients, type QueueRecipientRuleService, type RecomputeTiming } from './queue-hooks.js';
import type { QueueLookThrough } from './recipient-membership-recompute.js';
import { RULE_PASSES_REMEDY } from './rule-pass-second-reading.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The ledger's `metadata_type` for a position. */
const POSITION_ACTIVATION_TYPE = 'position';

/** Package id of these hooks: a rule rebind must not remove them. */
export const POSITION_SWITCH_RECOMPUTE_PACKAGE = 'plugin-sharing:position-switch-recompute';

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

/** The queues with `position` among their members, or `null` when that could not be read: any queue may be one. */
async function queuesNamingPosition(
  queues: QueueLookThrough,
  position: string,
  logger: OptionalSharingLogger | undefined,
): Promise<Set<string> | null> {
  try {
    return new Set(await queues.queuesNaming('position', new Set([position]), null, { onFailedRead: 'refuse' }));
  } catch (err: any) {
    logger?.warn?.(
      '[sharing-rule] position switched: the queues naming it could not be read — re-evaluating every active queue rule',
      { position, error: err?.message },
    );
    return null;
  }
}

/** Bind the recompute on the activation ledger's `position` rows. */
export function bindPositionSwitchRecompute(
  engine: MinimalEngine,
  service: QueueRecipientRuleService,
  logger?: OptionalSharingLogger,
  queues?: QueueLookThrough,
): void {
  if (typeof engine.registerHook !== 'function') return;
  if (typeof engine.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(POSITION_SWITCH_RECOMPUTE_PACKAGE);
  }

  const onLedgerWrite = (event: string) => async (hookCtx: any): Promise<void> => {
    // The ledger row as stored; the payload names only what no stored side does.
    const stored = storedHookRow(hookCtx);
    const row = { ...hookCtx?.input?.data, ...(stored.previous as object | null), ...(stored.result as object | null) };
    if (row.metadata_type !== POSITION_ACTIVATION_TYPE || typeof row.name !== 'string' || !row.name) return;
    // An update that leaves the switch alone (a package binding) moves nobody.
    if (event === 'afterUpdate' && !canHaveChanged(stored, hookCtx?.input?.data, ['active'])) return;
    const position = row.name;
    const beforeCommit = awaitsCommit(engine);
    if (beforeCommit) {
      await repeatAfterCommit(engine, hookCtx, 'position-switch', [position], async (positions) => {
        for (const switched of positions) {
          try {
            await recompute(switched, event, { committed: true });
          } catch (err: any) {
            reportError(
              logger,
              `[sharing-rule] position '${switched}' was switched, and the sharing rules it feeds could not be recomputed ` +
                `after the commit, so their grants may not match them until a pass confirms them. Remedy: ${RULE_PASSES_REMEDY}.`,
              { position: switched, object: METADATA_ACTIVATION_TABLE, event, error: err?.message },
            );
          }
        }
      });
    }
    const failures = await recompute(position, event, { beforeCommit });
    if (failures.length > 0) throw failures[0];
  };

  /** Recompute every active rule `position` feeds. Answers the withdrawals that failed. */
  const recompute = async (position: string, event: string, timing: RecomputeTiming): Promise<unknown[]> => {
    // Selected by recipient and read to completion: the switch covers every
    // organization's rules, and answers success over none it did not attempt.
    const queueRules = queues ? await service.listEveryRule({ activeOnly: true, recipientType: 'queue' }, SYSTEM_CTX) : [];
    const queueNames = queues && queueRules.length > 0
      ? await queuesNamingPosition(queues, position, logger)
      : new Set<string>();
    const affected = [
      ...await service.listEveryRule({ activeOnly: true, recipientType: 'position', recipientIds: new Set([position]) }, SYSTEM_CTX),
      ...queueRules.filter((r) => queueNames === null || queueNames.has(String(r.recipient_id))),
    ];
    return recomputeRuleRecipients(service, affected, logger, {
      cause: 'position switched',
      object: METADATA_ACTIVATION_TABLE,
      event,
    }, { onFailedLedgerRead: 'refuse', ...timing });
  };

  for (const event of ['afterInsert', 'afterUpdate', 'afterDelete']) {
    engine.registerHook(event, onLedgerWrite(event), {
      object: METADATA_ACTIVATION_TABLE,
      packageId: POSITION_SWITCH_RECOMPUTE_PACKAGE,
      // Beside the other recipient recomputes.
      priority: 190,
    });
  }
}
