// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * action-slot-backfill — the boot-time repair that moves stored SLOT
 * addresses out of `sys_approval_action.actor_id` and into `acted_as`, and
 * clears the machine sentinels earlier writers stored there.
 *
 * ## Why rows need moving
 *
 * `actor_id` is a `sys_user` lookup, and ADR-0118 D1 says such a column holds
 * an id or nothing — never a sentinel, never any other non-id value. Until the
 * slot got its own column, a slot-gated action recorded the SLOT it took in
 * `actor_id`: a `position:<p>` literal for a position nobody held when the
 * request opened, an email for a `user` approver authored as one. On those rows
 * the person who decided is on no record at all — measured on a booted app,
 * not one of the rows a decision writes names them — and every join or report
 * on the lookup silently drops the row.
 *
 * The writers now record the person in `actor_id` and the slot in `acted_as`,
 * and every slot reader (the multi-approver tally, `decision_progress`, the
 * slot half of the already-acted probe) reads `acted_as` with NO fallback to
 * `actor_id`. So rows written before that have to be moved, or those readers
 * would not see them.
 *
 * The same writers used to record the two machine sweeps under reserved
 * sentinels — {@link LEGACY_MACHINE_SENTINELS} — in the same column. A
 * machine has no `sys_user` id, so they now record `null`, and what the sweep
 * did is the row's own kind (`escalate`; a `recall` that names the dead run).
 * Stored sentinels drop out of every join exactly as slot literals do.
 *
 * ## The two passes
 *
 * 1. **Non-ids in `actor_id`, the whole history.** One scan for a value that
 *    contains `:` or `@`, which no user id does, and one write per row:
 *    - a **slot address** — a `type:value` literal or an email — gets
 *      `acted_as := actor_id` and `actor_id := null`. `null` is ADR-0118's own
 *      value for "no person recorded", and it is the honest one: no stored
 *      record names the decider of such a row, and an email maps to a person
 *      only through whichever account carries it TODAY, which is a guess;
 *    - a **machine sentinel** gets `actor_id := null` and nothing else. It was
 *      never a slot — the sweep took none — so `acted_as` stays empty.
 *
 * 2. **Votes still being counted.** An `approve` row at `step_index` 0 of a
 *    request that is still `pending`, with no `acted_as`, gets
 *    `acted_as := actor_id`. This is exact, not a guess: an approval on a
 *    still-pending request can only be a non-finalizing slot vote (an admin
 *    override finalizes the node), and the old writer recorded such a vote
 *    under the slot it took. Without this pass an in-flight `unanimous` /
 *    `quorum` / `per_group` request would drop the approvals it has already
 *    collected, and their slots would reappear pending.
 *
 * Nothing else is stamped. A historical user-id row on a finished request keeps
 * the person it always held in `actor_id` and gets no `acted_as`: which of
 * those rows were slot votes cannot be told apart from an admin override that
 * predates `via_override`, so writing one would be a guess. The already-acted
 * probe reads such rows by their person (`actor_id` = the caller's user id),
 * which is a fact, not a fallback.
 *
 * ## Idempotent, and run at every boot
 *
 * Wired on `kernel:ready` beside the approver-index rebuild, for the same
 * reason that one is: the readers move off `actor_id` in the same release, so
 * a repair that waited for an operator would leave a window in which tallies
 * and visibility are wrong. Pass 1 nulls the column its own predicate reads,
 * and pass 2 fills the column it requires empty, so a second run over an
 * unchanged database writes nothing — `action-slot-backfill.integration.test.ts`
 * asserts exactly that. Pass 1 costs one substring scan of the action table
 * per boot; pass 2 is bounded by the pending queue.
 */

import { keysetWalk } from '@objectstack/types';
import type { SlotLabelSource } from './display-label-backfill.js';
import { ACTED_FOR_THEMSELVES } from './display-labels.js';

/**
 * The engine surface the repair needs — a structural subset of
 * `ApprovalEngine`, so the module can be driven by the real ObjectQL engine in
 * its pin without pulling the service in.
 */
export interface ActionSlotBackfillEngine {
  find(object: string, options?: unknown): Promise<unknown[]>;
  update(object: string, data: unknown, options?: unknown): Promise<unknown>;
}

/**
 * The machine sentinels earlier writers stored in `actor_id` for the SLA sweep
 * and the dead-run sweep. Neither is written any more — a machine records
 * `null` (ADR-0118 D1) — so these are spelled ONLY here, as the stored values
 * pass 1 clears. They contain `:` like a slot literal, and are not slots.
 */
export const LEGACY_MACHINE_SENTINELS: readonly string[] = ['system:sla', 'system:dead-run'];

/** What one run wrote. */
export interface ActionSlotBackfillResult {
  /** Pass 1: rows whose slot literal moved from `actor_id` to `acted_as`. */
  literalsMoved: number;
  /** Pass 1: rows whose machine sentinel in `actor_id` was nulled. */
  sentinelsCleared: number;
  /** Pass 2: still-counted approve votes that got their `acted_as`. */
  votesStamped: number;
}

const SYSTEM_CONTEXT = { isSystem: true, positions: [], permissions: [] };
/**
 * [#23889] The repair's writes keep each row's own `updated_at`: moving a slot
 * between columns, or labelling it, is not an edit of the decision.
 * `preserveAudit` makes the engine's update stamp and the SQL driver keep the
 * value the write passes back (the read row's); a row with none passes none.
 */
const PRESERVING_CONTEXT = { ...SYSTEM_CONTEXT, preserveAudit: true };
const PAGE = 500;

/** The read row's own `updated_at`, to hand back on the write. */
function keptStamp(row: Record<string, unknown>): Record<string, unknown> {
  return row.updated_at !== undefined && row.updated_at !== null ? { updated_at: row.updated_at } : {};
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Is this stored `actor_id` one of the {@link LEGACY_MACHINE_SENTINELS}? */
export function isMachineSentinel(actorId: string): boolean {
  return LEGACY_MACHINE_SENTINELS.includes(actorId);
}

/** Does this stored `actor_id` hold a slot ADDRESS rather than a user id? */
export function isSlotLiteral(actorId: string): boolean {
  if (isMachineSentinel(actorId)) return false;
  return actorId.includes(':') || actorId.includes('@');
}

/**
 * Run both passes. Throws on a failed read or write — the caller logs it, and
 * the next boot retries: every write is keyed by id and fills exactly the
 * column its predicate tests, so a partial run completes on the next one.
 */
export async function backfillActionSlots(
  engine: ActionSlotBackfillEngine,
  options: { pageSize?: number; labels?: Pick<SlotLabelSource, 'slotLabels'> } = {},
): Promise<ActionSlotBackfillResult> {
  const pageSize = options.pageSize ?? PAGE;
  // [#23889] Every `acted_as` this repair writes gets its display label in the
  // same write, so `acted_as_label` is null only where `acted_as` is (or where
  // the name could not be read — the display-label backfill retries that). The
  // labels of a page are read in ONE labeller call, never one per row.
  const pageLabels = async (slots: string[]): Promise<Map<string, string | null>> => {
    const out = new Map<string, string | null>();
    const distinct = [...new Set(slots)];
    if (!options.labels || !distinct.length) return out;
    const answered = await options.labels.slotLabels(distinct);
    distinct.forEach((slot, i) => out.set(slot, answered[i] ?? null));
    return out;
  };
  const labelOf = (named: Map<string, string | null>, slot: string): Record<string, unknown> => {
    const label = named.get(slot);
    return label ? { acted_as_label: label } : {};
  };
  let literalsMoved = 0;
  let sentinelsCleared = 0;
  let votesStamped = 0;

  // Pass 1 — every non-id in `actor_id`, the whole history: slot literals and
  // machine sentinels alike contain `:` or `@`, which no user id does. A seek
  // walk, not an offset walk: every page moves rows OUT of the predicate it
  // pages over.
  const nonIds = keysetWalk<Record<string, unknown>>(
    (q) => engine.find('sys_approval_action', {
      ...q,
      fields: ['id', 'actor_id', 'acted_as', 'updated_at'],
      context: SYSTEM_CONTEXT,
    }) as Promise<Record<string, unknown>[]>,
    {
      where: { $or: [{ actor_id: { $contains: ':' } }, { actor_id: { $contains: '@' } }] },
      pageSize,
    },
  );
  for await (const rows of nonIds.pages()) {
    const named = await pageLabels(rows
      .filter((row) => !nonEmpty(row.acted_as))
      .map((row) => nonEmpty(row.actor_id))
      .filter((v): v is string => v !== null && isSlotLiteral(v)));
    for (const row of rows) {
      const id = nonEmpty(row.id);
      const actorId = nonEmpty(row.actor_id);
      if (!id || !actorId) continue;
      const sentinel = isMachineSentinel(actorId);
      if (!sentinel && !isSlotLiteral(actorId)) continue;
      // Either way the column ends up empty. A slot also moves to `acted_as`;
      // a sentinel does not — the sweep took no slot.
      const patch: Record<string, unknown> = { id, actor_id: null, ...keptStamp(row) };
      if (!sentinel && !nonEmpty(row.acted_as)) Object.assign(patch, { acted_as: actorId }, labelOf(named, actorId));
      await engine.update('sys_approval_action', patch, { context: PRESERVING_CONTEXT });
      if (sentinel) sentinelsCleared++;
      else literalsMoved++;
    }
  }

  // Pass 2 — the votes a pending request's tally still counts.
  const pending = keysetWalk<Record<string, unknown>>(
    (q) => engine.find('sys_approval_request', {
      ...q,
      fields: ['id'],
      context: SYSTEM_CONTEXT,
    }) as Promise<Record<string, unknown>[]>,
    { where: { status: 'pending' }, pageSize },
  );
  for await (const requests of pending.pages()) {
    const ids = requests.map((r) => nonEmpty(r.id)).filter((id): id is string => id !== null);
    if (!ids.length) continue;
    const votes = keysetWalk<Record<string, unknown>>(
      (q) => engine.find('sys_approval_action', {
        ...q,
        fields: ['id', 'actor_id', 'acted_as', 'updated_at'],
        context: SYSTEM_CONTEXT,
      }) as Promise<Record<string, unknown>[]>,
      { where: { request_id: { $in: ids }, action: 'approve', step_index: 0 }, pageSize },
    );
    for await (const rows of votes.pages()) {
      const named = await pageLabels(rows
        .filter((row) => !nonEmpty(row.acted_as))
        .map((row) => nonEmpty(row.actor_id))
        .filter((v): v is string => v !== null && isSlotLiteral(v)));
      for (const row of rows) {
        const id = nonEmpty(row.id);
        const actorId = nonEmpty(row.actor_id);
        if (!id || !actorId || nonEmpty(row.acted_as)) continue;
        // Pass 1 has already emptied every sentinel; a machine took no slot,
        // so one is never stamped as a vote even if a write raced the scan.
        if (isMachineSentinel(actorId)) continue;
        // A person's own vote stood in for nobody. A slot literal here is a
        // write that raced pass 1, and names its slot.
        const label = isSlotLiteral(actorId) ? labelOf(named, actorId) : { acted_as_label: ACTED_FOR_THEMSELVES };
        await engine.update(
          'sys_approval_action',
          { id, acted_as: actorId, ...label, ...keptStamp(row) },
          { context: PRESERVING_CONTEXT },
        );
        votesStamped++;
      }
    }
  }

  return { literalsMoved, sentinelsCleared, votesStamped };
}
