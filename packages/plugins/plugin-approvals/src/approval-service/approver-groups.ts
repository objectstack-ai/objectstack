// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The snapshot a request's approvals are counted against: each slot of the
 * step, and the groups it counts for.
 *
 * It is written when the request opens (`__approverGroups` in the node-config
 * snapshot) and holds every slot, approved or not. An approval counts for the
 * slot it took, and the slate is written back as the snapshot's slots minus
 * the approved ones. A slot that leaves the slate without leaving the snapshot
 * therefore comes back at the next approval.
 */
export type ApproverGroups = Record<string, string[]>;

/**
 * Move what the slots in `moved` count for to the slot `to`, in place. Answers
 * whether the snapshot changed.
 *
 * `to` becomes ONE slot holding the groups of every slot it replaced, as a
 * person named twice when a step opens holds one slot in both groups. So its
 * one approval stands for all of them, and the thresholds, which are clamped
 * to the slots there are, still ask for a second person wherever another slot
 * is left. A `to` that is in the snapshot already, because it approved
 * earlier, keeps its own groups beside them and still counts once.
 *
 * A slot the snapshot does not know moves nothing. An empty snapshot (the
 * step opened on no one) takes `to` as its only slot, in no group.
 */
export function moveApproverGroups(groups: ApproverGroups, moved: readonly string[], to: string): boolean {
  const known = moved.filter((slot) => slot !== to && groups[slot] !== undefined);
  if (!known.length && Object.keys(groups).length) return false;
  const held = new Set([to, ...known].flatMap((slot) => groups[slot] ?? []));
  for (const slot of known) delete groups[slot];
  groups[to] = [...held];
  return true;
}
