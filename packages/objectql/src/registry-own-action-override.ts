// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The declared customization of an action an object carries itself
 * (ADR-0146 D2/D9, ADR-0150 D4)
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
 * loosening (`actionOverrideWidening`, ADR-0066 D4). They differ only when the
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
