// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [Ruling record 8013726162, an exception to 6787890900] An app's own code may
 * insert into the app's own append-only object.
 *
 * A row of an append-only object records what happened, and its owner writes
 * it. For the platform's ledgers the owner is a platform service. For a ledger
 * an app declares, the owner is that app, and the body that posts to it is the
 * app's. One rule by owner, the same for an action, a hook, a flow and a job.
 *
 * Both owners are the server's own facts, never a value the body passes:
 *
 *  - the object's from the live registry (`getObjectOwner`, which answers the
 *    package that owns the table and never one that extends it), with the
 *    provenance it was registered under: shipped by the package, or stored in
 *    this environment;
 *  - the body's from the stamp the server put on the context as the body
 *    started (`app-automation-owner.ts`, `@objectstack/core`): the body that
 *    writes, not the one that set it off.
 *
 * Outside the exception: an owner that is not established on either side, and
 * every platform object, whoever declares it.
 *
 * The one reader of the rule. The deprecation notice asks it, and a refusal of
 * the inserts it does not cover asks it too: ⛔ never a second spelling.
 */

import { appAutomationOwnerOf, sameAppAutomationOwner, shippedByPackage, storedInEnvironment, type AppAutomationOwner } from '@objectstack/core';
import { isTenantAuthored, platformReservedMarkerRefusal } from '@objectstack/metadata-core';
import { isPlatformObjectSchema } from '@objectstack/spec/data';

/** What the rule reads of the engine's registry. */
export interface ObjectOwnerRegistry {
  getObjectOwner(object: string): { packageId?: string; definition?: unknown } | undefined;
  getPackage?(packageId: string): unknown;
}

/** The owner id that names no package: what an object is registered under when nothing says whose it is. */
const UNATTRIBUTED_OWNER = 'metadata-service';

/** Whose object `object` is, or `undefined` where the registry does not say. */
function objectOwnerOf(object: string, registry: ObjectOwnerRegistry): AppAutomationOwner | undefined {
  const owner = registry.getObjectOwner(object);
  if (!owner?.packageId || owner.packageId === UNATTRIBUTED_OWNER) return undefined;
  return isTenantAuthored(owner.definition) ? storedInEnvironment(owner.packageId) : shippedByPackage(owner.packageId);
}

/**
 * Is `object` the platform's: marked or named as one, or shipped by one of the
 * platform's own packages? What is stored in this environment is not the
 * platform's, whatever package it is stored in.
 */
function isPlatformObject(schema: unknown, owner: AppAutomationOwner, registry: ObjectOwnerRegistry): boolean {
  if (isPlatformObjectSchema(schema)) return true;
  if (owner.stored || owner.packageId === null) return false;
  const { manifest } = (registry.getPackage?.(owner.packageId) ?? {}) as { manifest?: unknown };
  return platformReservedMarkerRefusal({ ...(manifest as object | undefined), id: owner.packageId }) !== undefined;
}

/** An engine double whose registry cannot be asked establishes no owner. */
function canAnswerOwners(registry: Partial<ObjectOwnerRegistry> | undefined): registry is ObjectOwnerRegistry {
  return typeof registry?.getObjectOwner === 'function';
}

/**
 * Does the body `context` runs own `object`, so that it may insert into it
 * though the object is append-only? `false` wherever that is not established.
 */
export function isOwnLedgerInsert(
  context: unknown,
  object: string,
  schema: unknown,
  registry: Partial<ObjectOwnerRegistry> | undefined,
): boolean {
  const body = appAutomationOwnerOf(context);
  if (!body || !canAnswerOwners(registry)) return false;
  const owner = objectOwnerOf(object, registry);
  return owner !== undefined && sameAppAutomationOwner(body, owner) && !isPlatformObject(schema, owner, registry);
}
