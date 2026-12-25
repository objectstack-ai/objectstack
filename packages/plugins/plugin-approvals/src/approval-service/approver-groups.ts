// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The snapshot a request's approvals are counted against: each slot of the
 * step, and the groups it counts for.
 *
 * It is written when the request opens (`__approverGroups` in the node-config
 * snapshot) and holds every slot, approved or not. An approval counts for the
 * slot it took, and the slate is written back as the holders of the slots not
 * approved yet. A slot that leaves the slate without leaving the snapshot
 * therefore comes back at the next approval.
 *
 * A slot is keyed by its holder's address, so one person has one entry, and an
 * approval is counted by that address. Someone who approved already and is
 * then handed another slot has not decided that one: it stays an entry of its
 * own, under a key that is no one's address, and `__handedSlots` names its
 * holder. Their next approval takes it into their entry
 * ({@link settleHandedSlots}).
 */
export type ApproverGroups = Record<string, string[]>;

/** The parts of a request's node-config snapshot read and written here. */
export interface SlotSnapshot {
  __approverGroups?: ApproverGroups;
  /** Entry key in `__approverGroups` → the address that holds the slot. */
  __handedSlots?: Record<string, string>;
}

const handedTo = (snapshot: SlotSnapshot, holder: string): string[] => {
  const handed = snapshot.__handedSlots ?? {};
  return Object.keys(handed).filter((key) => handed[key] === holder);
};

/** The entries `holder` is asked to decide: the slots handed to them after they approved, else their own. */
function openEntriesOf(snapshot: SlotSnapshot, holder: string): string[] {
  const handed = handedTo(snapshot, holder);
  if (handed.length) return handed;
  return snapshot.__approverGroups?.[holder] !== undefined ? [holder] : [];
}

/** The groups `holder`, who is on the slate, is asked to decide for. */
export function openGroupsOf(snapshot: SlotSnapshot, holder: string): string[] {
  return [...new Set(openEntriesOf(snapshot, holder).flatMap((key) => snapshot.__approverGroups?.[key] ?? []))];
}

/** Who the entries in `slots` that are not in `approved` wait on, each once. */
export function holdersStillAsked(snapshot: SlotSnapshot, slots: readonly string[], approved: ReadonlySet<string>): string[] {
  return [...new Set(slots.filter((key) => !approved.has(key)).map((key) => snapshot.__handedSlots?.[key] ?? key))];
}

/** Take `keys` out of the snapshot; answers the groups they held, each once. */
function takeOut(snapshot: SlotSnapshot, keys: readonly string[]): string[] {
  const groups = snapshot.__approverGroups ?? {};
  const held = new Set(keys.flatMap((key) => groups[key] ?? []));
  for (const key of keys) {
    delete groups[key];
    if (snapshot.__handedSlots) delete snapshot.__handedSlots[key];
  }
  return [...held];
}

/**
 * Move the slots of everyone in `leavers` to `to`, in place. Answers whether
 * the snapshot changed.
 *
 * A `to` the step does not know yet becomes ONE entry holding the groups of
 * every slot it replaced, as a person named twice when a step opens holds one
 * slot in both groups. Its one approval stands for all of them. A `to` that
 * has an entry already approved earlier: each slot is kept open for them.
 *
 * A leaver the snapshot does not know moves nothing. An empty snapshot (the
 * step opened on no one) takes `to` as its only slot, in no group.
 */
export function handOnSlots(snapshot: SlotSnapshot, leavers: readonly string[], to: string): boolean {
  const groups = snapshot.__approverGroups;
  if (!groups) return false;
  const keys = leavers.flatMap((leaver) => openEntriesOf(snapshot, leaver));
  if (!keys.length && Object.keys(groups).length) return false;
  if (groups[to] === undefined) {
    groups[to] = takeOut(snapshot, keys);
    return true;
  }
  for (const key of keys) {
    const held = takeOut(snapshot, [key]);
    let n = 1;
    while (groups[`handed:${n}`] !== undefined) n++;
    groups[`handed:${n}`] = held;
    (snapshot.__handedSlots ??= {})[`handed:${n}`] = to;
  }
  return true;
}

/**
 * `holder` approves: the slots handed to them after an earlier approval join
 * their entry, in place, and they count once for all of it. Answers whether
 * the snapshot changed.
 */
export function settleHandedSlots(snapshot: SlotSnapshot, holder: string): boolean {
  const handed = handedTo(snapshot, holder);
  const groups = snapshot.__approverGroups;
  if (!handed.length || !groups) return false;
  groups[holder] = [...new Set([...(groups[holder] ?? []), ...takeOut(snapshot, handed)])];
  return true;
}
