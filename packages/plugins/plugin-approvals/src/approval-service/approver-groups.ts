// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { approvalsAskedAfter, openPlacesOf, type ApprovalsAsked, type CountedStep } from './excluded-places.js';
import { parseJson } from './parse-json.js';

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
  /** [#46497] How many different people the step goes on asking, where `excludeUsersInFields` took somebody off it. */
  __approvalsAsked?: ApprovalsAsked;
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

/** Open a slot for `holder` beside the entry they approved: they are asked to decide it. */
function openHandedSlot(snapshot: SlotSnapshot, groups: ApproverGroups, holder: string, held: readonly string[]): void {
  let n = 1;
  while (groups[`handed:${n}`] !== undefined) n++;
  groups[`handed:${n}`] = [...held];
  (snapshot.__handedSlots ??= {})[`handed:${n}`] = holder;
}

/**
 * Put the slots of a slate looked up again in the place of the slots of
 * `replaced`, in place. `fresh` is each new slot's holder with the groups it
 * counts for. Someone who approved already decides the new slot beside the one
 * they approved.
 */
export function replaceSlots(
  snapshot: SlotSnapshot, replaced: readonly string[], fresh: Readonly<ApproverGroups>, approved: ReadonlySet<string>,
): void {
  const groups = snapshot.__approverGroups;
  if (!groups) return;
  takeOut(snapshot, replaced.flatMap((holder) => openEntriesOf(snapshot, holder)).filter((key) => !approved.has(key)));
  for (const [holder, held] of Object.entries(fresh)) {
    if (approved.has(holder)) openHandedSlot(snapshot, groups, holder, held);
    else groups[holder] = [...new Set([...(groups[holder] ?? []), ...held])];
  }
}

/**
 * Move the slots of everyone in `leavers` to the people in `to`, in place.
 * Answers whether the snapshot changed.
 *
 * Someone in `to` the step does not know yet becomes ONE entry holding the
 * groups of every slot replaced, as a person named twice when a step opens
 * holds one slot in both groups. Their one approval stands for all of them.
 * Someone who has an entry already approved earlier: each slot is kept open
 * for them.
 *
 * Several people (the holders of the position an escalation hands the step to)
 * each get a slot, as each holder of a `position` approver does when a step
 * opens (`expandApprovers`): the step's `behavior` says how many of them it
 * waits for. A leaver who is in `to` as well starts over among them.
 *
 * A leaver the snapshot does not know moves nothing. An empty snapshot (the
 * step opened on no one) takes the people in `to` as its only slots, in no
 * group.
 *
 * [#46497] `withOpenPlaces`: the hand-over is of the whole request, so the
 * places nobody holds (`excluded-places.ts`) go to the people in `to` as well.
 * Somebody who hands on their own slot hands on nothing else.
 */
function handOnSlots(
  snapshot: SlotSnapshot, leavers: readonly string[], to: readonly string[], withOpenPlaces: boolean,
): boolean {
  const groups = snapshot.__approverGroups;
  if (!groups) return false;
  const keys = [...new Set(leavers.flatMap((leaver) => openEntriesOf(snapshot, leaver)))];
  const open = withOpenPlaces ? openPlacesOf(snapshot) : undefined;
  if (!keys.length && !open && Object.keys(groups).length) return false;
  const replaced = keys.map((key) => takeOut(snapshot, [key]));
  if (open) replaced.push([...open.groups]);
  for (const holder of new Set(to)) {
    if (groups[holder] === undefined) {
      groups[holder] = [...new Set(replaced.flat())];
      continue;
    }
    for (const held of replaced) openHandedSlot(snapshot, groups, holder, held);
  }
  return true;
}

/** Leave the places `holder` is asked to decide to nobody, in place: a place is then held by the others in its group, or open. */
export function giveUpPlaces(snapshot: SlotSnapshot, holder: string): void {
  takeOut(snapshot, openEntriesOf(snapshot, holder));
}

/**
 * What a hand-over writes on the request beside its new slate: the stored
 * node-config snapshot with the slots of `leavers` moved to `to`
 * ({@link handOnSlots}), or nothing where no slot moves. A snapshot that does
 * not parse is left as it is.
 *
 * [#46497] `leftOff` are people the hand-over named beside `to` and the step
 * does not let approve: what the step asks is counted with them.
 */
export function handedOnSnapshot(
  nodeConfigJson: unknown, leavers: readonly string[], to: readonly string[],
  { withOpenPlaces = false, leftOff = [] }: { withOpenPlaces?: boolean; leftOff?: readonly string[] } = {},
): { node_config_json?: string } {
  const snapshot = parseJson<(SlotSnapshot & CountedStep) | null>(nodeConfigJson, null);
  const before = leftOff.length ? structuredClone(snapshot) : null;
  if (!snapshot || !handOnSlots(snapshot, leavers, to, withOpenPlaces)) return {};
  if (before && handOnSlots(before, leavers, [...to, ...leftOff], withOpenPlaces)) {
    const asked = approvalsAskedAfter(snapshot, before.__approverGroups!, leftOff, { kept: snapshot.__approvalsAsked });
    if (asked) snapshot.__approvalsAsked = asked;
  }
  return { node_config_json: JSON.stringify(snapshot) };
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
