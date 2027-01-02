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
 *   1. The record of landed seed rows (`sys_seed_landed_key`) has the id of the
 *      row a load CREATED for a key. The key's recorded id is another row's: not
 *      a sample, because the seed's own row is that one. Where the audit log's
 *      entry of this row's creation names nobody it is `unclear`: a load that
 *      keeps no record (a seed publish), or whose write of it failed, leaves
 *      such a row.
 *   2. The audit log's newest entry of this row's creation. It names an actor:
 *      not a sample, since a load writes as nobody. That holds also for a row
 *      with the recorded id, because the create door and the import keep an id
 *      the caller sends, so a person's row can carry a deleted sample's.
 *   3. This row's id is the recorded one, and the entry names nobody: a sample,
 *      however much it was edited since. With no entry (no audit log, or its
 *      retention passed) the row's own `created_at` answers: the load records a
 *      key right after it created the row, so a row that is no younger than its
 *      key is the one the key was recorded for. A younger one is `unclear`.
 *   4. No id is recorded, from before the id was kept, or from a load that only
 *      found the row. The entry names nobody, and the values it kept are the
 *      seed record's ({@link isSeedRecordAsCreated}): a sample.
 *   5. Everything else is `unclear`: an audit log that could not be read, no
 *      entry, other values (an automation that writes as nobody, or a package
 *      version that shipped other ones), or a seed record with nothing to
 *      compare but its key.
 *
 * ⛔ An `unclear` row is never deleted: a sample too many can be deleted by
 * hand, a record somebody entered cannot be brought back. What a door says
 * about one is its own; that it is unclear is decided here and nowhere else.
 */

import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { isSeedRecordAsCreated, SEED_LANDED_KEY_OBJECT, seedLandedKey } from '@objectstack/metadata-protocol';
import { StorageNameMapping } from '@objectstack/spec/system';
import { isMissingTableError } from '@objectstack/types';

/** The seed created it, somebody else did, or neither can be shown. */
export type SampleOrigin = 'sample' | 'not-sample' | 'unclear';

/** One row to judge. */
export interface SampleCandidate {
    id: string;
    /**
     * The seed records whose key the row carries (one per dataset that names the
     * key, e.g. per language). Without them, for a caller that holds ids only, a
     * row is judged by its recorded id and the audit log: one with no recorded
     * id and nobody named as its creator is `unclear`. That includes samples
     * that were loaded before the id was kept, by a seed publish, in a database
     * with no organization, or by a load that could not write the id.
     */
    seeds?: Array<{
        record: Record<string, unknown>;
        keyFields: string[];
        /** The key's values as the row stores them: a reference by its target's id. */
        keyValues: string[];
    }>;
}

export type SampleOriginEngine = Pick<IObjectQLEngine, 'find'> & Partial<Pick<IObjectQLEngine, 'registry'>>;

const AUDIT_LOG_OBJECT = 'sys_audit_log';

const READ_CONTEXT = { isSystem: true } as const;

/** How many rows one read asks about by id: inside every driver's bind limit. */
const ID_BATCH = 500;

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

/** A stored time in milliseconds; `NaN` when there is none, which compares false with every time. */
function timeOf(value: unknown): number {
    return value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(String(value ?? ''));
}

/** What the audit log kept of a row's creation. */
interface Creation {
    /** A person, or a named service. */
    byActor: boolean;
    at: number;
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
        at: timeOf(entry.created_at),
        values: values !== null && typeof values === 'object' && !Array.isArray(values) ? values as Record<string, unknown> : undefined,
    };
}

/**
 * The origin of each of `candidates`, all rows of `object`, by row id. Reads
 * only, as the system. `unread` says which record could not be read: the rows
 * it would have judged are `unclear`. `auditLogUnread` is set when that record
 * is the audit log, or this runtime keeps none.
 *
 * ⛔ Delete a row on `sample` only. Under an organization wall, pass the
 * organization whose rows these are. `references` and `referencedId` serve the
 * comparison with {@link SampleCandidate.seeds}. Without both, a seed record
 * that names another record compares unequal: its row, with no recorded id and
 * nobody named as its creator, is `unclear`. With `references` alone, a
 * reference is left out of the comparison.
 */
export async function readSampleOrigins(input: {
    engine: SampleOriginEngine;
    object: string;
    candidates: readonly SampleCandidate[];
    /** The fields of `object` that reference a record, by name. */
    references?: ReadonlySet<string>;
    /** The id of the row a reference names by its natural key, when this package seeds the target. */
    referencedId?: (field: string, naturalKey: string) => string | undefined;
    organizationId?: string;
}): Promise<{ origins: Map<string, SampleOrigin>; unread?: string; auditLogUnread?: boolean }> {
    const { engine, object, candidates, references = new Set<string>(), referencedId = () => undefined, organizationId } = input;
    const origins = new Map<string, SampleOrigin>(candidates.map(({ id }) => [id, 'unclear']));
    if (candidates.length === 0) return { origins };

    /** The id of each row a load created, with the time its key was recorded. */
    const recordedAt = new Map<string, number>();
    const keysWithId = new Set<string>();
    try {
        const where = { object_name: object, ...(organizationId ? { organization_id: organizationId } : {}) };
        for (const row of await rowsOf(engine, SEED_LANDED_KEY_OBJECT, { where, fields: ['seed_key', 'record_id', 'created_at'] }) ?? []) {
            if (typeof row.record_id !== 'string' || row.record_id === '') continue;
            recordedAt.set(row.record_id, timeOf(row.created_at));
            keysWithId.add(String(row.seed_key));
        }
    } catch (err: any) {
        return { origins, unread: `the record of loaded sample rows could not be read: ${err?.message ?? err}` };
    }

    const undecided: SampleCandidate[] = [];
    /** The rows whose key has another row's id recorded. */
    const replaced: SampleCandidate[] = [];
    for (const candidate of candidates) {
        const named = ({ keyFields, keyValues }: NonNullable<SampleCandidate['seeds']>[number]) =>
            keysWithId.has(seedLandedKey(Object.fromEntries(keyFields.map((field, i) => [field, keyValues[i]])), keyFields));
        if (!recordedAt.has(candidate.id) && candidate.seeds?.some(named)) replaced.push(candidate);
        else undecided.push(candidate);
    }

    for (const { id } of replaced) origins.set(id, 'not-sample');

    /** `asked`'s rows of `of`, in batches; `undefined` when this runtime does not have `of`. */
    const rowsAbout = async (of: string, field: string, asked: readonly SampleCandidate[], where: Record<string, unknown> = {}, fields?: string[]) => {
        const found: Array<Record<string, any>> = [];
        for (let start = 0; start < asked.length; start += ID_BATCH) {
            const ids = asked.slice(start, start + ID_BATCH).map(({ id }) => id);
            const rows = await rowsOf(engine, of, { where: { ...where, [field]: { $in: ids } }, ...(fields ? { fields } : {}) });
            if (rows === undefined) return undefined;
            found.push(...rows);
        }
        return found;
    };

    const definition = engine.registry?.getObject?.(object);
    const creations = new Map<string, Creation>();
    let unread: string | undefined;
    let auditLogUnread = false;
    try {
        // The log names an object by its storage name, as the engine hands it to every hook.
        const logged = { object_name: StorageNameMapping.resolveTableName({ name: definition?.name ?? object }), action: 'create' };
        const entries = await rowsAbout(AUDIT_LOG_OBJECT, 'record_id', [...undecided, ...replaced], logged,
            ['record_id', 'user_id', 'actor', 'new_value', 'created_at']);
        if (entries === undefined) {
            unread = 'this runtime keeps no audit log';
            auditLogUnread = true;
        }
        for (const entry of entries ?? []) {
            const id = String(entry.record_id);
            const creation = creationOf(entry);
            const other = creations.get(id);
            // An id can be created again after a delete: the newest entry is this
            // row's. Where the times do not tell, an actor named by either settles it.
            if (!other || creation.at > other.at || (!(creation.at < other.at) && creation.byActor)) creations.set(id, creation);
        }
    } catch (err: any) {
        return { origins, unread: `the audit log could not be read: ${err?.message ?? err}`, auditLogUnread: true };
    }

    const unlogged = undecided.filter(({ id }) => recordedAt.has(id) && !creations.has(id));
    try {
        for (const row of await rowsAbout(object, 'id', unlogged) ?? []) {
            const id = String(row.id);
            if (timeOf(row.created_at) <= recordedAt.get(id)!) origins.set(id, 'sample');
        }
    } catch (err: any) {
        unread = `when its rows were created could not be read: ${err?.message ?? err}`;
    }

    for (const { id } of replaced) {
        if (creations.get(id)?.byActor === false) origins.set(id, 'unclear');
    }
    for (const { id, seeds } of undecided) {
        const creation = creations.get(id);
        if (!creation) continue;
        if (creation.byActor) {
            origins.set(id, 'not-sample');
        } else if (recordedAt.has(id)) {
            origins.set(id, 'sample');
        } else if (creation.values && seeds?.some(({ record, keyFields }) =>
            isSeedRecordAsCreated({ record, created: creation.values!, definition, keyFields, references, referencedId }))) {
            origins.set(id, 'sample');
        }
    }
    return { origins, unread, ...(auditLogUnread ? { auditLogUnread } : {}) };
}
