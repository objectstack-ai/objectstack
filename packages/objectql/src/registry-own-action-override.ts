// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The declared customization of an action an object carries itself
 * (ADR-0146 D2/D9)
 *
 * `defineStack()` copies an action bound to an object of its own stack into the
 * object's `actions`, so the object carries the action as its package shipped
 * it, beside the standalone item. A declared override replaces the base's
 * action whole: {@link inForceOwnAction} is where that also holds for the
 * object's own entry, so the action served on an object, the declaration the
 * run doors judge and the body they run are one item's. Its one caller is the
 * step every served object ends in (`attachBoundActions`): no door merges a
 * second time.
 */

import { standaloneActionOwnerKey } from './action-governance.js';
import { declaredOverrideBase } from './registry.js';

type ActionEntry = Record<string, unknown>;

const isRecord = (value: unknown): value is ActionEntry =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const capabilitiesOf = (action: ActionEntry): string[] =>
  Array.isArray(action.requiredPermissions)
    ? action.requiredPermissions.filter((c): c is string => typeof c === 'string')
    : [];

/**
 * `override` with every gate of `base` it lacks: the three keys that decide WHO
 * may run an action, the ones the save door refuses a customization for
 * loosening (`actionOverrideWidening`, ADR-0109 A9 G-a). They differ only when the
 * base's package was upgraded under a stored customization: the gate the new
 * version declares stays asked. `override` itself, by reference, when it lacks
 * none.
 */
export function withBaseActionGates(base: unknown, override: ActionEntry): ActionEntry {
  if (!isRecord(base)) return override;
  const asked = capabilitiesOf(override);
  const missing = capabilitiesOf(base).filter((c) => !asked.includes(c));
  const baseAi = isRecord(base.ai) ? base.ai : {};
  const ai = isRecord(override.ai) ? override.ai : {};
  const exposes = baseAi.exposed !== true && ai.exposed === true;
  const unconfirmed = baseAi.requiresConfirmation === true && ai.requiresConfirmation !== true;
  if (missing.length === 0 && !exposes && !unconfirmed) return override;
  return {
    ...override,
    ...(missing.length > 0 ? { requiredPermissions: [...asked, ...missing] } : {}),
    ...(exposes || unconfirmed
      ? { ai: { ...ai, ...(exposes ? { exposed: false } : {}), ...(unconfirmed ? { requiresConfirmation: true } : {}) } }
      : {}),
  };
}

/**
 * The action in force where `entry` stands in the `actions` of the object
 * `objectName`, owned by `objectPackage`: the declared override of that very
 * entry among `served` (the same object, name and base package), with the
 * gates of its base ({@link withBaseActionGates}); else `entry`.
 *
 * An entry that is itself a declared override is a copy taken from an earlier
 * served read (the metadata service's bridged object). It names no base of its
 * own, so what is served now stands in its place: the override as it reads
 * today, or the shipped action once the override is gone. Its base is then
 * read from `shipped`, never from the copy, so a gate the customization no
 * longer declares does not outlive it.
 */
export function inForceOwnAction(
  entry: unknown,
  objectName: string,
  objectPackage: unknown,
  served: readonly any[],
  shipped: () => readonly any[],
): unknown {
  if (!isRecord(entry)) return entry;
  const packageId = entry._packageId ?? objectPackage;
  if (typeof packageId !== 'string' || packageId === '') return entry;
  const isThisAction = (action: any): boolean => action.name === entry.name && action._packageId === packageId
    && standaloneActionOwnerKey(action) === objectName;
  const copied = declaredOverrideBase(entry) === packageId;
  const inForce = served.find((action) => isThisAction(action) && (copied || declaredOverrideBase(action) === packageId));
  if (inForce === undefined) return entry;
  if (declaredOverrideBase(inForce) !== packageId) return inForce;
  return withBaseActionGates(copied ? shipped().find(isThisAction) : entry, inForce);
}

/**
 * `action`, bound to an object that does not carry it itself, with the gates of
 * the action it is the declared override of ({@link withBaseActionGates}), read
 * from `shipped`; else `action`.
 */
export function withShippedActionGates(action: any, shipped: () => readonly any[]): any {
  const packageId = action?._packageId;
  if (typeof packageId !== 'string' || declaredOverrideBase(action) !== packageId) return action;
  const owner = standaloneActionOwnerKey(action);
  return withBaseActionGates(
    shipped().find((each) => each.name === action.name && each._packageId === packageId && standaloneActionOwnerKey(each) === owner),
    action,
  );
}

/**
 * `attached` with each customized action in the place its package ships it in
 * (#47976): after the action its package ships before it. A stored
 * customization takes its slot in the registry when its row is read, after the
 * package's other actions once the package is installed again, so in slot order
 * a button moved behind its neighbours of equal `order` for having been
 * customized. Every other action keeps its place. `shipped` is the packages'
 * own actions in the order they registered. `attached` by reference when no
 * action in it is customized.
 */
export function inShippedPlaces(attached: any[], shipped: () => readonly any[]): any[] {
  if (!attached.some((action) => declaredOverrideBase(action) !== undefined)) return attached;
  const code = shipped();
  const placeOf = (action: any): number => code.findIndex((each) => each.name === action.name
    && each._packageId === action._packageId && standaloneActionOwnerKey(each) === standaloneActionOwnerKey(action));
  const placed = attached.map((action) => ({ action, place: placeOf(action) }));
  const moves = ({ action, place }: { action: any; place: number }): boolean => place >= 0 && declaredOverrideBase(action) !== undefined;
  const out = placed.filter((entry) => !moves(entry));
  for (const entry of placed.filter(moves).sort((a, b) => a.place - b.place)) {
    const first = out.findIndex(({ place }) => place >= 0);
    let at = first >= 0 ? first : out.length;
    out.forEach(({ place }, i) => { if (place >= 0 && place < entry.place) at = i + 1; });
    out.splice(at, 0, entry);
  }
  return out.map(({ action }) => action);
}
