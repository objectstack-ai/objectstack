// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45379] What an unmanaged import does once for all the items it saves.
 *
 * `importUnmanagedPackage` saves every item of a package through the save
 * door, one after another, so whatever it asks of the database per item is
 * asked as many times as the package has items. On a hosted environment each
 * is a round trip a person waits for. Three things need asking once:
 *
 *  - **The audit rows of its saves** ({@link asOneAuditBatch}): held together
 *    for a moment, instead of an insert or two after every write.
 *  - **The rows its objects were stored as** ({@link readImportedObjects}):
 *    one read of the new base, for the judgement of the objects as one unit.
 *  - **The tables of its objects** ({@link ImportedObjectStorage}): each save
 *    brings the object's own table to its definition, so the pass over all of
 *    them at the end is left with the tables that save could not finish.
 *
 * All of it lives in one import and ends with it. ⛔ Nothing here outlives the
 * import: another person may change any of these items a moment later.
 */

import { deepEqualAuthored } from '@objectstack/spec/shared';
import { storedRowDocument } from './item-lock.js';
import type { ProtocolHost } from './protocol-host.js';
import { OBJECT_EXTENSION_TYPE } from './protocol-object-extension-item.js';
import {
    OBJECT_COLUMN_CHANGES_NOT_APPLIED,
    OBJECT_REGISTRY_REFUSED,
    OBJECT_STORAGE_SYNC_REFUSED,
} from './protocol-registry-hydration.js';

/**
 * The engine's slot for "run this as one batch of audit rows", assigned by the
 * audit plugin (`installAuditUnitHooks`, plugin-audit), which declares the same
 * key. A wiring seam, as `CONTEXT_TIMEZONE_SLOT` (objectql) is: ⛔ not a member
 * of `ObjectQL`, and ⛔ not re-exported by the package. An empty slot (no audit
 * plugin) leaves every write as it is.
 */
export const AUDIT_BATCH_SLOT: unique symbol = Symbol.for('objectstack.audit.batchScope');

/** Run `writes` with the audit rows of every write in it held together, where `engine` can. */
export async function asOneAuditBatch(engine: unknown, writes: () => Promise<void>): Promise<void> {
    const hold = (engine as Record<symbol, unknown> | undefined)?.[AUDIT_BATCH_SLOT];
    return typeof hold === 'function' ? (hold as (writes: () => Promise<void>) => Promise<void>)(writes) : writes();
}

const addressOf = (type: string, name: string): string => `${type}/${name}`;

/**
 * The bodies the store holds for the active objects and object extensions of
 * `packageId`, by {@link addressOf}: `readActiveBatchRow` for all of them, in
 * one read.
 */
export async function readImportedObjects(
    host: Pick<ProtocolHost, 'findEnvironmentRows'>,
    packageId: string,
): Promise<{ bodyOf(type: string, name: string): unknown }> {
    // [#21911] The explicit system opt-in, as `readActiveBatchRow` reads it.
    const rows = (await host.findEnvironmentRows('sys_metadata', {
        where: { type: { $in: ['object', OBJECT_EXTENSION_TYPE] }, state: 'active', package_id: packageId },
        context: { isSystem: true },
    })) as Array<Record<string, unknown>>;
    const bodies = new Map(rows.map((row) => [addressOf(String(row.type), String(row.name)), storedRowDocument(row)]));
    return { bodyOf: (type, name) => bodies.get(addressOf(type, name)) };
}

/** The engine members {@link ImportedObjectStorage} asks; a partial double may lack either. */
interface StorageEngine {
    registry?: { getStorageObject?(name: string): unknown };
    getDriverForObject?(name: string): unknown;
}

/**
 * The finding of a save whose object is not registered, or whose table is not
 * as its definition says. ⛔ No module-level set of the three rules: their
 * module is in an import cycle with this one, and they are unset when this
 * one is evaluated.
 */
const leavesStorageUnfinished = ({ rule }: { rule?: string }): boolean =>
    rule === OBJECT_REGISTRY_REFUSED || rule === OBJECT_STORAGE_SYNC_REFUSED || rule === OBJECT_COLUMN_CHANGES_NOT_APPLIED;

/**
 * Which tables the import's own saves have already brought to their object's
 * definition, so the pass over every object at the end need not ask the
 * database again.
 *
 * A table counts only while all of this holds; anything else is synced:
 *
 *  - the save that wrote the object reported neither a refused registration
 *    nor a refused storage step. An object that waits for a later sibling (a
 *    roll-up declared before the child amount it reads) registers only at the
 *    end, so it has no table before the pass;
 *  - the object's storage definition is EQUAL to the one that was synced. An
 *    extension the registry took later adds its columns by this rule;
 *  - it resolves to the SAME driver.
 *
 * The boot's `SchemaSyncCoverage` (objectql) answers the same question for the
 * tables a plugin provisions, by the same two comparisons.
 */
export class ImportedObjectStorage {
    private readonly synced = new Map<string, { driver: unknown; definition: unknown }>();

    constructor(private readonly engine: unknown) {}

    /** An object, or an extension of it (named by its target), was saved with `advisories`. */
    recordSave(name: string, advisories: ReadonlyArray<{ rule?: string }> = []): void {
        const now = this.storageOf(name);
        if (!now || advisories.some(leavesStorageUnfinished)) this.synced.delete(name);
        else this.synced.set(name, now);
    }

    /** Sync the table of `name` whatever its own save reported. */
    forget(name: string): void {
        this.synced.delete(name);
    }

    /** Whether the table of `name` is still as its own save left it. */
    isCurrent(name: string): boolean {
        const then = this.synced.get(name);
        const now = then && this.storageOf(name);
        return then !== undefined && now !== undefined
            && now.driver === then.driver && deepEqualAuthored(now.definition, then.definition);
    }

    private storageOf(name: string): { driver: unknown; definition: unknown } | undefined {
        const engine = this.engine as StorageEngine | undefined;
        try {
            const definition = engine?.registry?.getStorageObject?.(name);
            const driver = engine?.getDriverForObject?.(name);
            return definition && driver ? { driver, definition } : undefined;
        } catch {
            // A datasource that cannot be resolved: the sync says so itself.
            return undefined;
        }
    }
}
