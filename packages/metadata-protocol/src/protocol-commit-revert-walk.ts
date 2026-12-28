// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0067 D3] The walk of a commit revert: which item is taken back when,
 * and when a refused restore is asked again.
 *
 * Each restored body is judged against what the environment serves at that
 * moment, so a restore can be refused only because another item of the same
 * commit has not been taken back yet: a view that names a field again, before
 * the object that holds the field. No fixed order of types answers every
 * commit (an object is judged against its package's flows and hooks, a view
 * against its object), so the walk asks again instead. Nothing is judged more
 * loosely: a restore that is still refused once the others stand stays refused.
 */

import type { CommitPlanItem } from './protocol-bundle-members.js';

/** An item's entry in the revert answer's `failed[]`. */
export type RevertFailure = { type: string; name: string; error: string; code?: string };

/** A judge's refusal, given before anything was written, that another item of the commit may lift. */
export interface LiftableRefusal {
    /** The entry in `failed[]`, withdrawn when the item is walked again. */
    readonly entry: RevertFailure;
    /** How many rows the revert had changed when the item was refused. */
    readonly rowsChanged: number;
    /** The log line owed if the refusal still stands after the walk. */
    readonly warning?: string;
}

/**
 * The commit's items in `order` (`revertWalkOrder`), then every item of `liftable`
 * again, as long as the revert has changed a row since that item was refused.
 *
 * The caller records a refusal in `liftable` (and its entry in `failed`) while
 * it handles an item; the walk takes both back before it hands the item out
 * again. It ends: each round needs a row that no earlier round changed, and
 * there are never more rounds than items.
 */
export function* revertWalk(
    order: readonly CommitPlanItem[],
    failed: RevertFailure[],
    liftable: Map<CommitPlanItem, LiftableRefusal>,
    rowsChanged: () => number,
): Generator<CommitPlanItem, void, undefined> {
    yield* order;
    for (let round = 0; round < order.length; round += 1) {
        const again = order.filter((item) => {
            const refusal = liftable.get(item);
            return refusal !== undefined && refusal.rowsChanged < rowsChanged();
        });
        if (again.length === 0) return;
        for (const item of again) {
            failed.splice(failed.indexOf(liftable.get(item)!.entry), 1);
            liftable.delete(item);
            yield item;
        }
    }
}
