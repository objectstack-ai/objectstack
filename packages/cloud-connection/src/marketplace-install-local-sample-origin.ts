// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who created a row that carries a seed record's key: the seed, or somebody
 * else (#47862).
 *
 * A key alone does not tell. A person who deletes a sample and enters the same
 * name again has a row the seed's key names, and so has the person whose row
 * was there before an upgrade shipped a sample of that name.
 *
 * ## The one verdict, read in this order
 *
 *   1. The record of landed seed rows (`sys_seed_landed_key`) names the row a
 *      load CREATED for a key. This row's id is one of them: a sample, however
 *      much it was edited since. The key's recorded id is another row's: not a
 *      sample, because the seed's own row is that one.
 *   2. A key recorded without an id, or not recorded, comes from before the id
 *      was kept, or from a load that only found the row. The audit log's entry
 *      of the row's creation answers then. It names an actor: not a sample,
 *      since a load writes as nobody. It names none, and the values it kept are
 *      the seed record's ({@link isSeedRecordAsCreated}): a sample.
 *   3. Everything else is `unclear`: no entry, no audit log, other values (an
 *      automation that writes as nobody, or a package version that shipped
 *      other ones), or a seed record with nothing to compare but its key.
 *
 * ⛔ An `unclear` row is never deleted: a sample too many can be deleted by
 * hand, a record somebody entered cannot be brought back. What a door says
 * about one is its own; that it is unclear is decided here and nowhere else.
 */

import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { isSeedRecordAsCreated, SEED_LANDED_KEY_OBJECT, seedLandedKey } from '@objectstack/metadata-protocol';
import { isMissingTableError } from '@objectstack/types';

/** The seed created it, somebody else did, or neither can be shown. */
export type SampleOrigin = 'sample' | 'not-sample' | 'unclear';

/** One row that carries the key of these seed records (one per dataset that names the key, e.g. per language). */
export interface SampleCandidate {
    id: string;
    seeds: Array<{
        record: Record<string, unknown>;
        keyFields: string[];
        /** The key's values as the row stores them: a reference by its target's id. */
        keyValues: string[];
    }>;
}

export type SampleOriginEngine = Pick<IObjectQLEngine, 'find'> & Partial<Pick<IObjectQLEngine, 'registry'>>;

const AUDIT_LOG_OBJECT = 'sys_audit_log';

const READ_CONTEXT = { isSystem: true } as const;

/** How many rows one read of the audit log asks about: inside every driver's bind limit. */
const AUDIT_BATCH = 500;

/** The rows of `object`, or none when this runtime does not have it. Throws when they could not be read. */
async function rowsOf(engine: SampleOriginEngine, object: string, query: Record<string, unknown>): Promise<Array<Record<string, any>> | undefined> {
    if (engine.registry?.getObject && !engine.registry.getObject(object)) return undefined;
    try {
        return await engine.find(object, { ...query, context: READ_CONTEXT });
    } catch (err) {
        if (isMissingTableError(err, object)) return undefined;
        throw err;
    }
}

/** What the audit log kept of a row's creation. */
interface Creation {
    /** A person, or a named service. */
    byActor: boolean;
    values: Record<string, unknown> | undefined;
}

function creationOf(entry: Record<string, any>): Creation {
    let values: unknown = entry.new_value;
    try {
        if (typeof values === 'string') values = JSON.parse(values);
    } catch {
        values = undefined;
    }
    return {
        byActor: Boolean(entry.user_id || entry.actor),
        values: values !== null && typeof values === 'object' && !Array.isArray(values) ? values as Record<string, unknown> : undefined,
    };
}

/**
 * The origin of each of `candidates`, all rows of `object`, by row id. Reads
 * only, as the system. `unread` says which record could not be read: the rows
 * it would have judged are `unclear`.
 */
export async function readSampleOrigins(input: {
    engine: SampleOriginEngine;
    object: string;
    candidates: readonly SampleCandidate[];
    /** The fields of `object` that reference a record, by name. */
    references: ReadonlySet<string>;
    /** The id of the row a reference names by its natural key, when this package seeds the target. */
    referencedId: (field: string, naturalKey: string) => string | undefined;
    organizationId?: string;
}): Promise<{ origins: Map<string, SampleOrigin>; unread?: string }> {
    const { engine, object, candidates, references, referencedId, organizationId } = input;
    const origins = new Map<string, SampleOrigin>(candidates.map(({ id }) => [id, 'unclear']));
    if (candidates.length === 0) return { origins };

    const createdIds = new Set<string>();
    const keysWithId = new Set<string>();
    try {
        const where = { object_name: object, ...(organizationId ? { organization_id: organizationId } : {}) };
        for (const row of await rowsOf(engine, SEED_LANDED_KEY_OBJECT, { where, fields: ['seed_key', 'record_id'] }) ?? []) {
            if (typeof row.record_id !== 'string' || row.record_id === '') continue;
            createdIds.add(row.record_id);
            keysWithId.add(String(row.seed_key));
        }
    } catch (err: any) {
        return { origins, unread: `the record of loaded sample rows could not be read: ${err?.message ?? err}` };
    }

    const undecided: SampleCandidate[] = [];
    for (const candidate of candidates) {
        const named = ({ keyFields, keyValues }: SampleCandidate['seeds'][number]) =>
            keysWithId.has(seedLandedKey(Object.fromEntries(keyFields.map((field, i) => [field, keyValues[i]])), keyFields));
        if (createdIds.has(candidate.id)) origins.set(candidate.id, 'sample');
        else if (candidate.seeds.some(named)) origins.set(candidate.id, 'not-sample');
        else undecided.push(candidate);
    }
    if (undecided.length === 0) return { origins };

    const creations = new Map<string, Creation>();
    try {
        for (let start = 0; start < undecided.length; start += AUDIT_BATCH) {
            const ids = undecided.slice(start, start + AUDIT_BATCH).map(({ id }) => id);
            const entries = await rowsOf(engine, AUDIT_LOG_OBJECT, {
                where: { object_name: object, action: 'create', record_id: { $in: ids } },
            });
            if (entries === undefined) return { origins, unread: 'this runtime keeps no audit log' };
            for (const entry of entries) {
                const id = String(entry.record_id);
                const creation = creationOf(entry);
                // Two entries for one id: an actor named by either settles it.
                if (!creations.has(id) || creation.byActor) creations.set(id, creation);
            }
        }
    } catch (err: any) {
        return { origins, unread: `the audit log could not be read: ${err?.message ?? err}` };
    }

    const definition = engine.registry?.getObject?.(object);
    for (const { id, seeds } of undecided) {
        const creation = creations.get(id);
        if (!creation) continue;
        if (creation.byActor) {
            origins.set(id, 'not-sample');
        } else if (creation.values && seeds.some(({ record, keyFields }) =>
            isSeedRecordAsCreated({ record, created: creation.values!, definition, keyFields, references, referencedId }))) {
            origins.set(id, 'sample');
        }
    }
    return { origins };
}
