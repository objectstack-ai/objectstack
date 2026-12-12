// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D7.4] `IObjectQLEngine.compilesReadableIdsLeafFor`: whether the
 * driver that stores an object compiles a composed `ReadableIds` leaf.
 *
 * The first reading of `DriverCapabilities.readableIdsLeaf` made for a
 * producer outside the engine. The sharing layer's primary-record arm
 * (`@objectstack/plugin-sharing`, for `sys_task` and `sys_note`) WIDENS a read
 * scope, so on a driver that compiles no leaf it writes no arm and the object
 * stays private there; a refusal would fail every read of tasks on that
 * deployment. It asks here, up front, from the driver's declaration — ⛔
 * never by catching the driver's refusal — and the engine stays the one
 * reader of the bit (`driverCompilesReadableIdsLeaf`, `relation-semi-join.ts`).
 * The 2026-11-17 lift ("one bit and the engine's own readers of it, and
 * nothing else") is extended to this reading and to no other.
 */

import type { ObjectQL } from './engine.js';
import { driverCompilesReadableIdsLeaf } from './relation-semi-join.js';

/** The `ObjectQL` member {@link compilesReadableIdsLeafFor} reads. */
export interface ReadableIdsLeafCapabilityHost {
  getDriverForObject: ObjectQL['getDriverForObject'];
}

/**
 * The body of `ObjectQL#compilesReadableIdsLeafFor`. `true` exactly when the
 * driver `objectName` routes to declares the bit; `false` for a driver that
 * declares nothing, for an object that routes to no driver, and when the
 * routing itself throws — each is "no driver here compiles the leaf". Reads
 * the declaration only: no driver call, nothing logged.
 */
export function compilesReadableIdsLeafFor(engine: ReadableIdsLeafCapabilityHost, objectName: string): boolean {
  let driver: ReturnType<ObjectQL['getDriverForObject']>;
  try {
    driver = engine.getDriverForObject(objectName);
  } catch {
    return false;
  }
  return driverCompilesReadableIdsLeaf(driver);
}
