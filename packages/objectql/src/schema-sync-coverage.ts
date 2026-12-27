// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the boot's schema sync already covered, so a plugin that provisions its
 * own system tables at `kernel:ready` asks the database nothing it was just
 * told.
 *
 * `plugin-audit` and `service-messaging` create their tables through
 * `syncObjectSchema`, one object at a time. By then `ObjectQLPlugin.start()`
 * has synced the same tables, in one batch where the driver takes one. On a
 * remote driver each repeat is three sequential round trips (does the table
 * exist, its columns, the index names), and the first visitor to an idle
 * hosted environment waits for every one of them.
 *
 * ## What "covered" means
 *
 * All of these, or the answer is no and the caller provisions as it always did:
 *
 *  - this plugin's last sync of the object SUCCEEDED. A refused one is asked
 *    again, and reported again, by the plugin that owns the table;
 *  - the driver performed its DDL. One that holds DDL back (`os migrate plan`,
 *    `os migrate apply` before its confirmation: `schemaDdlDeferred`) created
 *    nothing yet;
 *  - the object still resolves to the SAME driver instance, so a datasource
 *    connected after the sync that takes the object over is provisioned;
 *  - the object's storage definition is EQUAL to the one that was synced, so a
 *    field an extension registered after the sync still gets its column. Equal
 *    by value, not by identity: registering any action or picklist drops every
 *    cached fold in the registry, and the next read builds an equal body.
 *
 * An object registered after the sync has no entry, so it is not covered.
 *
 * The question is a boot's. It reads no table, so it cannot know that one was
 * dropped since; `syncObjectSchema` itself consults none of this, because it is
 * also how a runtime publish gives an object its table.
 */

import type { ServiceObject } from '@objectstack/spec/data';
import { equalByValue } from './engine-registration.js';

/**
 * The engine-instance property `ObjectQLPlugin.init()` publishes
 * {@link SchemaSyncCoverage.covers} under, as `(objectName) => boolean`.
 *
 * Undeclared on purpose, like the `skipSchemaSync` value published beside it:
 * it adds no name to `ObjectQL` or to the `IDataEngine` contract. A reader
 * probes it, and an engine nothing published it on (a test double, a foreign
 * engine) reads as "nothing is covered". Both readers pin the spelling against
 * this producer by booting the real plugin in their own tests.
 */
export const SCHEMA_SYNC_COVERS_ENGINE_KEY = 'schemaSyncCovers';

/** The engine reads {@link SchemaSyncCoverage.covers} makes, of `ObjectQL`. */
export interface SchemaSyncCoverageEngine {
  readonly registry: { getStorageObject(name: string): ServiceObject | undefined };
  getDriverForObject(name: string): unknown;
}

export class SchemaSyncCoverage {
  private readonly synced = new Map<string, { driver: unknown; definition: ServiceObject }>();

  /** The driver synced `definition` without a refusal. */
  recordSynced(driver: unknown, definition: ServiceObject): void {
    if ((driver as { schemaDdlDeferred?: unknown }).schemaDdlDeferred === true) {
      this.synced.delete(definition.name);
      return;
    }
    this.synced.set(definition.name, { driver, definition });
  }

  /** The driver refused `objectName`: an earlier pass's success no longer answers for it. */
  recordFailed(objectName: string): void {
    this.synced.delete(objectName);
  }

  /** Whether `objectName`'s storage is as the last sync left it (the module header says when). */
  covers(engine: SchemaSyncCoverageEngine, objectName: string): boolean {
    const last = this.synced.get(objectName);
    if (!last) return false;
    if (engine.getDriverForObject(objectName) !== last.driver) return false;
    return equalByValue(engine.registry.getStorageObject(objectName), last.definition);
  }
}
