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
 * success over a switched-off position whose grants still stand.
 */

import { METADATA_ACTIVATION_TABLE } from '@objectstack/core';
import type { OptionalSharingLogger } from './logger-shapes.js';
import { recomputeRuleRecipients, type QueueRecipientRuleService } from './queue-hooks.js';
import type { QueueLookThrough } from './recipient-membership-recompute.js';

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
    // The update patch carries `{ id, active, … }`; type and name come from the
    // pre-image, an insert's from the row itself.
    const row = { ...(hookCtx?.previous ?? {}), ...(hookCtx?.result ?? hookCtx?.input?.data ?? {}) };
    if (row.metadata_type !== POSITION_ACTIVATION_TYPE || typeof row.name !== 'string' || !row.name) return;
    const position = row.name;

    const rules = (await service.listRules({ activeOnly: true }, SYSTEM_CTX as any)) ?? [];
    const queueNames = new Set(
      queues && rules.some((r) => r.recipient_type === 'queue')
        ? await queues.queuesNaming('position', new Set([position]), null)
        : [],
    );
    const affected = rules.filter(
      (r) => (r.recipient_type === 'position' && String(r.recipient_id) === position)
        || (r.recipient_type === 'queue' && queueNames.has(String(r.recipient_id))),
    );
    const failures = await recomputeRuleRecipients(service, affected, logger, {
      cause: 'position switched',
      object: METADATA_ACTIVATION_TABLE,
      event,
    });
    if (failures.length > 0) throw failures[0];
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
