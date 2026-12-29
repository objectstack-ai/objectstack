// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46497] How many approvals a step asks once `excludeUsersInFields` took
 * somebody off it.
 *
 * Whoever may write the field could otherwise write a colleague into it and so
 * take a whole group, or one of two approvals, out of the step. So the number
 * asked is counted before these people are taken off and kept on the request
 * ({@link ApprovalsAsked}), and what they leave open is filled by the step's
 * `onEmptyApprovers` route. A place nobody can fill stays open: the number is
 * never lowered to the people who are left, and one person never counts for
 * two of it.
 *
 * The slate counted is the one that decides with these people on it: the
 * approvers, or where those name nobody the fallback approvers, or where those
 * name nobody the administrators. A second look-up of the positions counts the
 * same way, and so does an escalation that hands the step to a position. A
 * place open among the fallback approvers goes on to the administrators; one
 * open among the administrators, or after an escalation, stays open.
 *
 *  - `quorum` with `minApprovals`: that number, at most the places there were;
 *  - `per_group`: the same for every group somebody was taken out of;
 *  - every step that asks "all" (`unanimous`, a `quorum` without a number), and
 *    `first_response`: nothing is kept, it asks whoever may approve.
 *
 * A request nobody was taken off by that option keeps nothing here and is
 * counted as it always was.
 */

import type { ApproverGroups, SlotSnapshot } from './approver-groups.js';

/** The key of the request's node-config snapshot that keeps {@link ApprovalsAsked}. */
export const APPROVALS_ASKED_SNAPSHOT_KEY = '__approvalsAsked';

/**
 * The key that keeps who is on the slate only in the place of somebody taken
 * off it. No entry of the step names them, so a look-up of its positions
 * leaves them where they are.
 */
export const STAND_INS_SNAPSHOT_KEY = '__standIns';

/** The number of different people a request keeps asking for: in all (`quorum`), or by group (`per_group`). */
export interface ApprovalsAsked {
  readonly total?: number;
  readonly groups?: Readonly<Record<string, number>>;
}

/** The parts of a step's configuration the count is read from. */
export interface CountedStep {
  readonly behavior?: unknown;
  readonly minApprovals?: unknown;
}

const numberOf = (value: unknown): number | undefined => (typeof value === 'number' && value > 0 ? value : undefined);

/** How many of `places` a step's `minApprovals` asks for; `fallback` where it names no number. */
function atMost(minApprovals: unknown, fallback: number, places: number): number {
  return Math.min(Math.max(1, numberOf(minApprovals) ?? fallback), places);
}

/** The people who hold a place, by group: a slot handed to somebody who approved already is no second person. */
function peopleByGroup(snapshot: SlotSnapshot): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [key, groups] of Object.entries(snapshot.__approverGroups ?? {})) {
    const holder = snapshot.__handedSlots?.[key] ?? key;
    for (const group of groups) out.set(group, (out.get(group) ?? new Set()).add(holder));
  }
  return out;
}

/** Everybody who holds a place, each once. */
function people(snapshot: SlotSnapshot): Set<string> {
  return new Set(Object.keys(snapshot.__approverGroups ?? {}).map((key) => snapshot.__handedSlots?.[key] ?? key));
}

/**
 * What a step goes on asking once `takenOff` leave it: `before` are its places
 * with them, `takenOff` the slots of the people the option names, `kept` what
 * the request asks already. `everyGroup` keeps every group of the step, for a
 * step none of whose places names a person.
 */
export function approvalsAskedAfter(
  step: CountedStep, before: Readonly<ApproverGroups>, takenOff: readonly string[],
  options: { kept?: ApprovalsAsked; everyGroup?: boolean } = {},
): ApprovalsAsked | undefined {
  const { kept, everyGroup } = options;
  const gone = takenOff.filter((slot) => before[slot] !== undefined);
  if (!gone.length) return kept;
  if (step.behavior === 'quorum') {
    if (numberOf(step.minApprovals) === undefined) return kept;
    const total = atMost(step.minApprovals, 1, Object.keys(before).length);
    return { ...kept, total: Math.max(total, kept?.total ?? 0) };
  }
  if (step.behavior !== 'per_group') return kept;
  const sizes = peopleByGroup({ __approverGroups: { ...before } });
  const touched = everyGroup ? [...sizes.keys()] : [...new Set(gone.flatMap((slot) => before[slot]!))];
  const groups: Record<string, number> = { ...kept?.groups };
  for (const group of touched) {
    groups[group] = Math.max(atMost(step.minApprovals, 1, sizes.get(group)!.size), groups[group] ?? 0);
  }
  return { ...kept, groups };
}

/** How many different people a `quorum` step needs. */
export function quorumNeed(step: CountedStep & SlotSnapshot, places: number): number {
  return step.__approvalsAsked?.total ?? atMost(step.minApprovals, places, places);
}

/** How many approvals each group of a `per_group` step needs, a group nobody is left in included. */
export function groupNeeds(step: CountedStep & SlotSnapshot, groupsOf: Readonly<ApproverGroups>): Record<string, number> {
  const size: Record<string, number> = {};
  for (const groups of Object.values(groupsOf)) for (const group of groups) size[group] = (size[group] ?? 0) + 1;
  const asked = step.__approvalsAsked?.groups;
  const needs: Record<string, number> = {};
  for (const group of Object.keys(size)) needs[group] = asked?.[group] ?? atMost(step.minApprovals, 1, size[group]!);
  return { ...asked, ...needs };
}

/** The places of a request nobody holds: whether the step as a whole has one, and the groups that have one. */
export interface OpenPlaces {
  readonly total: boolean;
  readonly groups: readonly string[];
}

/**
 * Which places are open on `snapshot`. A place held only by an address that
 * names no person (a position nobody holds) is held, as it always was, unless
 * its whole group names nobody.
 */
export function openPlacesOf(snapshot: SlotSnapshot): OpenPlaces | undefined {
  const asked = snapshot.__approvalsAsked;
  if (!asked) return undefined;
  const total = asked.total !== undefined && people(snapshot).size < asked.total;
  const by = peopleByGroup(snapshot);
  const groups = Object.entries(asked.groups ?? {}).filter(([group, need]) => {
    const held = [...(by.get(group) ?? [])];
    return held.length < need || held.every((slot) => slot.includes(':'));
  }).map(([group]) => group);
  return total || groups.length ? { total, groups } : undefined;
}

/** Give `standIns` the open places of `snapshot`, in place: each of them stands in every group that has one. */
export function fillPlaces(snapshot: SlotSnapshot, open: OpenPlaces, standIns: readonly string[]): void {
  const places = (snapshot.__approverGroups ??= {});
  for (const slot of standIns) places[slot] = [...new Set([...(places[slot] ?? []), ...open.groups])];
}
