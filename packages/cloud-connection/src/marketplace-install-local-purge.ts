// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The purge half of install-local sample data: find the rows an installed
 * package's seed datasets put in the database, and delete them THROUGH THE
 * ENGINE.
 *
 * ## What a seed row is — the loader's identity, not a second one
 *
 * `SeedLoaderService` upserts each seed record by its dataset's `externalId`
 * (one field, or a composite list), and the spec declares the default when a
 * dataset names none (`SeedSchema.shape.externalId`). Seed records carry no
 * `id` as a rule: the CRM example's 28 records key by `name`, `email` and
 * `subject` and declare no id at all, so an id-keyed purge matched nothing.
 * This module keys the database rows the way the loader keys them for an
 * upsert. A row whose key no seed record declares is never read as a seed row.
 *
 * The key finds the row, and does not yet say the seed created it: a person can
 * enter the same key after deleting the sample, or before an upgrade ships it.
 * {@link readSampleOrigins} (`marketplace-install-local-sample-origin.ts`) tells
 * them apart. A row somebody else created is not a seed row: it is not deleted,
 * not counted, and is no sample data in the listing. A row neither can be shown
 * for is left in place and answered under `kept`, as `unclear`.
 *
 * Reference fields in a key (the composite key of a join table, framework#3434)
 * are stored as the PARENT ROW'S id, so the authored natural key is translated
 * through the rows this purge matched for the parent dataset — the same
 * in-memory resolution the loader uses for targets seeded in the same load.
 *
 * The identification is its own pass, {@link matchSeedRows}, and it only reads.
 * The purge deletes what it identifies, less the rows it must keep (next); the
 * install-local listing asks it whether the caller's scope holds ANY seed row,
 * and answers that as the entry's `withSampleData` (#21775); the sample-data
 * count door asks both, through {@link countSeedRows}. So "is this package's
 * sample data here?", "how much of it is left?" and "what would a purge
 * delete?" are read one way.
 *
 * ## What is no sample: a dataset that says so
 *
 * A dataset with `sample: false` ([#48059], `isNeededSeed`) holds rows the app
 * needs, so none of its rows is a sample row: the matcher finds them, because a
 * sample's key can name one as its parent, and hands them on apart, as
 * `needed`. To everything below they are records like a person's: a sample row
 * one of them requires stays.
 *
 * ## What stays: a record the seed did not create is never deleted
 *
 * The engine's delete cascades, so deleting a sample row can take along a
 * record a person added under it. Such a row stays, with the sample rows a
 * record that stays requires. {@link seedRowsToKeep}
 * (`marketplace-install-local-purge-guard.ts`) decides which; the purge and the
 * count both ask it, and both answer the rows as `kept`. Kept is neither
 * `skipped` nor an `error`: nothing went wrong, and a later purge deletes the
 * row once nothing hangs under it any more.
 *
 * ## Scope — the install's own
 *
 * `organizationId` is the scope the install and the reseed wrote under, chosen
 * by the caller from the same two primitives (`organizationWallActive`,
 * `resolveActiveOrgId`): under an organization wall it is the caller's active
 * organization and every read below is filtered to it, exactly as
 * `loadExistingRecords` filters an org-pinned upsert; without a wall the
 * deployment is one logical tenant and the loader's upsert match is table-wide,
 * so this one is too.
 *
 * ## What it refuses to guess
 *
 * A seed record whose row cannot be identified is counted in `errors` with its
 * reason logged — never in `skipped`, which means only "no row in scope carries
 * this key" (deleted already, or never landed):
 *   - the record has no value for a key field, or the value is not a literal;
 *   - a key field references an object this package does not seed;
 *   - MORE THAN ONE row in scope carries the key — the seed's row and a
 *     user-authored one are then indistinguishable, so neither is deleted;
 *   - what its delete would take along could not be read;
 *   - the engine refuses the delete (a hook, a record lock).
 *
 * ## Order and context
 *
 * Deletes run child before parent: the REVERSE of the loader's own topological
 * insert order (`buildDependencyGraph`), never a hand-written per-object order.
 * Each delete is `engine.delete(object, { where: { id } })` under
 * `SEED_WRITE_EXECUTION_CONTEXT` — the posture the seed was written with:
 * record-change automation suppressed, lifecycle hooks (audit, sharing,
 * storage, the package's own) still run.
 */

import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { isNeededSeed, seedLandedKey } from '@objectstack/metadata-protocol';
import { SeedSchema, type ObjectDependencyGraphParsed } from '@objectstack/spec/data';
import { SEED_WRITE_EXECUTION_CONTEXT } from '@objectstack/spec/kernel';
import { readSampleOrigins, type SampleCandidate, type SampleOriginEngine } from './marketplace-install-local-sample-origin.js';
import {
    asRegistered,
    recordsDeletedWith,
    rowKey,
    seedRowsToKeep,
    type RowRef,
    type SeedRowGuardEngine,
    type SeedRowKeepReason,
} from './marketplace-install-local-purge-guard.js';

/** A seed dataset as the install ledger holds it (the artifact's `data[]` entry). */
export interface PurgeSeedDataset {
    object: string;
    externalId?: unknown;
    /** `false`: the app needs these rows, they are no sample data (`SeedSchema`). */
    sample?: unknown;
    records: ReadonlyArray<Record<string, unknown>>;
}

/**
 * [#30808] One stored `seed` item of an unmanaged copy's seed receipt, as the
 * dataset it declares: the members `SeedSchema` declares, and no other — the
 * served envelope (`_packageId`, `_diagnostics`, …) never reaches the loader
 * or the matcher. `undefined` for a body that names no object or no records.
 */
export function seedDatasetOfReceiptItem(body: unknown): PurgeSeedDataset | undefined {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
    const dataset = Object.fromEntries(Object.entries(body).filter(([key]) => key in SeedSchema.shape));
    return typeof dataset.object === 'string' && Array.isArray(dataset.records)
        ? dataset as unknown as PurgeSeedDataset
        : undefined;
}

/**
 * The rows a purge leaves in place so that no record the seed did not create is
 * deleted, counted by reason. `count` is their sum.
 */
export interface KeptSampleRows {
    count: number;
    /** Deleting these would delete a record somebody added under them, at any depth. */
    holdingRecords: number;
    /** These hold none, and a record that stays requires them. */
    needed: number;
    /** These carry a sample's key, and nothing shows whether the seed or somebody else created them. Absent when none does. */
    unclear?: number;
    /** The audit log could not be read, or this runtime keeps none: why `unclear` ones are. Absent otherwise. */
    auditLogUnread?: true;
}

/** The per-record outcome counts the purge route answers with. */
export interface SamplePurgeOutcome {
    /** [#48059] The rows it left because their dataset is no sample data, by key. {@link purgeSeedRows} answers it alone. */
    needed?: SeedRowMatch['needed'];
    /** [#48059] The keys of those datasets whose row was gone before the purge. */
    neededGone?: SeedRowMatch['neededGone'];
    deleted: number;
    skipped: number;
    errors: number;
    /** The rows that stay ({@link KeptSampleRows}); absent when none does. */
    kept?: KeptSampleRows;
}

export interface SamplePurgeInput {
    engine: Pick<IObjectQLEngine, 'find' | 'delete'> & SeedRowGuardEngine;
    datasets: ReadonlyArray<PurgeSeedDataset>;
    /** The loader's dependency graph over the datasets' objects. */
    graph: Pick<ObjectDependencyGraphParsed, 'nodes' | 'insertOrder'>;
    /** The install's scope: set under an organization wall, absent otherwise. */
    organizationId?: string;
    /** Where a record that could not be purged is reported, with its reason. */
    warn: (message: string) => void;
}

/** A read under the posture the loader's upsert match reads with. */
const READ_CONTEXT = { isSystem: true } as const;

/** One row the matcher identified as a seed record's. */
export interface MatchedSeedRow {
    object: string;
    id: string;
}

/**
 * Why seed records could not be matched to a row, reported as data so each
 * caller words it for its own door:
 *   - `externalId`: the dataset's `externalId` does not parse (every record of it);
 *   - `read`: the dataset's rows in scope could not be read (every record of it);
 *   - `unidentifiable`: the record names no usable key (`detail` says why);
 *   - `ambiguous`: `rows` rows in scope carry the key `detail`;
 *   - `unclear`: a row was found for each record, and who created it cannot be
 *     shown (`detail` says what could not be read). Not counted in `unidentified`.
 */
export interface SeedMatchProblem {
    object: string;
    kind: 'externalId' | 'read' | 'unidentifiable' | 'ambiguous' | 'unclear';
    /** The seed records the problem covers. */
    records: number;
    detail: string;
    /** `ambiguous` only: how many rows in scope carry the key. */
    rows?: number;
}

/** What {@link matchSeedRows} found. */
export interface SeedRowMatch {
    /** The rows the seed created, each once, in the loader's insert order (parents first). */
    rows: MatchedSeedRow[];
    /** The rows that carry a seed record's key and may be the seed's or somebody's: never to be deleted. */
    unclear: MatchedSeedRow[];
    /** Some of `unclear` are so because the audit log could not be read, or this runtime keeps none. */
    auditLogUnread?: boolean;
    /**
     * Seed records no row in scope carries, naming a row an earlier record
     * already matched, or whose key only a row somebody else created carries.
     */
    absent: number;
    /** Seed records no row could be identified for, each reported through `report`. */
    unidentified: number;
    /** [#48059] The rows of the datasets that are no sample data, by their key as the load records it: in none of the above. */
    needed: Array<{ object: string; seedKey: string }>;
    /** [#48059] The keys of those datasets that no row in scope carries. */
    neededGone: Array<{ object: string; seedKey: string }>;
}

export interface SeedRowMatchInput {
    engine: SampleOriginEngine;
    datasets: ReadonlyArray<PurgeSeedDataset>;
    /** The loader's dependency graph over the datasets' objects. */
    graph: Pick<ObjectDependencyGraphParsed, 'nodes' | 'insertOrder'>;
    /** The scope: set under an organization wall, absent otherwise. */
    organizationId?: string;
    /** Where a record that could not be matched is reported. */
    report: (problem: SeedMatchProblem) => void;
    /**
     * Stop at the first object that holds one: for a caller asking only whether
     * ANY seed row is in scope. The counts are then partial; `rows` and
     * `unclear` are both empty exactly when no seed row is in scope (or none
     * could be identified).
     */
    firstOnly?: boolean;
}

/** `string | number | boolean` — the only key values a row can be matched on. */
function isLiteral(v: unknown): v is string | number | boolean {
    return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

/** A collision-free map key for a list of key parts (no control byte involved). */
function keyOf(parts: readonly string[]): string {
    return JSON.stringify(parts);
}

/**
 * Identify, READ-ONLY, the rows in scope that `datasets` seeded: the identity
 * rules in this module's header, and nothing deleted. The purge deletes what
 * this returns; the install-local listing asks it whether the caller's scope
 * holds any seed row at all (`firstOnly`).
 *
 * Never throws for a per-record or per-object failure — each is counted into
 * `unidentified` and reported through `report`.
 */
export async function matchSeedRows(input: SeedRowMatchInput): Promise<SeedRowMatch> {
    const { engine, datasets, graph, organizationId, report, firstOnly } = input;
    const match: SeedRowMatch = { rows: [], unclear: [], absent: 0, unidentified: 0, needed: [], neededGone: [] };

    // Datasets per object, in the loader's insert order (parents first); an
    // object the graph did not order keeps its dataset order, after the rest.
    const byObject = new Map<string, PurgeSeedDataset[]>();
    for (const ds of datasets) {
        const list = byObject.get(ds.object) ?? [];
        list.push(ds);
        byObject.set(ds.object, list);
    }
    const order = [
        ...graph.insertOrder.filter((o) => byObject.has(o)),
        ...[...byObject.keys()].filter((o) => !graph.insertOrder.includes(o)),
    ];
    const referenceTargets = new Map<string, Map<string, string>>(); // object → field → target object
    for (const node of graph.nodes) {
        referenceTargets.set(node.object, new Map(node.references.map((r) => [r.field, r.targetObject])));
    }

    // Authored single-field key value → matched row id, per object: how a
    // reference inside a CHILD's key is translated to the id it stores.
    const matchedIdByKey = new Map<string, Map<string, string>>();

    for (const object of order) {
        const refs = referenceTargets.get(object) ?? new Map<string, string>();
        const matched = new Map<string, string>();
        matchedIdByKey.set(object, matched);
        // The rows that carry a seed record's key, and the records that name it.
        const candidates = new Map<string, Required<SampleCandidate>>();
        const neededIds = new Set<string>();

        for (const ds of byObject.get(object)!) {
            // [#48059] Matched for its keys alone: nothing of it is a sample, found or not.
            const isNeeded = isNeededSeed(ds);
            const unidentified = (problem: SeedMatchProblem) => {
                if (isNeeded) return;
                match.unidentified += problem.records;
                report(problem);
            };
            const absent = () => { if (!isNeeded) match.absent++; };
            let keyFields: string[];
            try {
                const declared = SeedSchema.shape.externalId.parse(ds.externalId);
                keyFields = Array.isArray(declared) ? declared : [declared];
            } catch (err: any) {
                unidentified({ object, kind: 'externalId', records: ds.records.length, detail: String(err?.message ?? err) });
                continue;
            }

            // The rows in scope, keyed exactly as the loader keys them.
            let rowsByKey: Map<string, string[]>;
            try {
                const rows = await engine.find(object, {
                    ...(organizationId ? { where: { organization_id: organizationId } } : {}),
                    fields: ['id', ...keyFields],
                    context: READ_CONTEXT,
                });
                rowsByKey = new Map();
                for (const row of rows) {
                    const parts: string[] = [];
                    for (const f of keyFields) {
                        const v = row?.[f];
                        if (v === undefined || v === null || v === '') break;
                        parts.push(String(v));
                    }
                    if (parts.length !== keyFields.length) continue;
                    const k = keyOf(parts);
                    rowsByKey.set(k, [...(rowsByKey.get(k) ?? []), String(row.id)]);
                }
            } catch (err: any) {
                unidentified({ object, kind: 'read', records: ds.records.length, detail: String(err?.message ?? err) });
                continue;
            }

            for (const rec of ds.records) {
                const parts: string[] = [];
                let unidentifiable: string | undefined;
                let parentAbsent = false;
                for (const f of keyFields) {
                    const v = rec?.[f];
                    if (v === undefined || v === null || v === '') {
                        unidentifiable = `the seed record has no value for its key field '${f}'`;
                        break;
                    }
                    if (!isLiteral(v)) {
                        unidentifiable = `key field '${f}' is not a literal value`;
                        break;
                    }
                    const target = refs.get(f);
                    if (target === undefined) {
                        parts.push(String(v));
                        continue;
                    }
                    const targetMatches = matchedIdByKey.get(target);
                    if (!targetMatches) {
                        unidentifiable = `key field '${f}' references '${target}', which this package does not seed`;
                        break;
                    }
                    const parentId = targetMatches.get(String(v));
                    if (parentId === undefined) { parentAbsent = true; break; }
                    parts.push(parentId);
                }
                if (unidentifiable) {
                    unidentified({ object, kind: 'unidentifiable', records: 1, detail: unidentifiable });
                    continue;
                }
                // The parent seed row is gone, so no row in scope can carry a
                // key built from its id.
                if (parentAbsent) { absent(); continue; }

                const ids = rowsByKey.get(keyOf(parts)) ?? [];
                const seedKey = () => seedLandedKey(Object.fromEntries(keyFields.map((f, i) => [f, parts[i]])), keyFields);
                if (ids.length === 0) {
                    absent();
                    if (isNeeded) match.neededGone.push({ object, seedKey: seedKey() });
                    continue;
                }
                if (ids.length > 1) {
                    unidentified({ object, kind: 'ambiguous', records: 1, detail: keyOf(parts), rows: ids.length });
                    continue;
                }
                const id = ids[0];
                if (keyFields.length === 1) matched.set(parts[0], id);
                if (isNeeded) {
                    neededIds.add(id);
                    match.needed.push({ object, seedKey: seedKey() });
                    continue;
                }
                // Two seed records naming the same key resolve to one row.
                const candidate = candidates.get(id);
                if (candidate) match.absent++;
                else candidates.set(id, { id, seeds: [] });
                candidates.get(id)!.seeds.push({ record: rec, keyFields, keyValues: parts });
            }
        }

        // A row a sample dataset names too is needed all the same.
        for (const id of neededIds) if (candidates.delete(id)) match.absent++;

        const { origins, unread, auditLogUnread } = await readSampleOrigins({
            engine,
            object,
            candidates: [...candidates.values()],
            references: new Set(refs.keys()),
            referencedId: (field, naturalKey) => matchedIdByKey.get(refs.get(field) ?? '')?.get(naturalKey),
            organizationId,
        });
        let unclear = 0;
        for (const [id, origin] of origins) {
            if (origin === 'sample') match.rows.push({ object, id });
            else if (origin === 'not-sample') match.absent++;
            else { match.unclear.push({ object, id }); unclear++; }
        }
        if (unclear > 0) {
            if (auditLogUnread) match.auditLogUnread = true;
            report({ object, kind: 'unclear', records: unclear, detail: unread ?? 'neither the record of loaded sample rows nor the audit log shows it' });
        }
        if (firstOnly && origins.size > 0 && match.rows.length + match.unclear.length > 0) return match;
    }
    return match;
}

/** The rows kept for `reasons`, as the doors answer them; `undefined` when none is. */
function keptSampleRows(reasons: Iterable<SeedRowKeepReason>): KeptSampleRows | undefined {
    const kept: KeptSampleRows = { count: 0, holdingRecords: 0, needed: 0 };
    for (const reason of reasons) {
        kept.count++;
        if (reason === 'holds-record') kept.holdingRecords++;
        else kept.needed++;
    }
    return kept.count > 0 ? kept : undefined;
}

/** `kept` with the rows nobody's creation could be shown for. */
function withUnclear(kept: KeptSampleRows | undefined, match: SeedRowMatch): KeptSampleRows | undefined {
    const unclear = match.unclear.length;
    if (unclear === 0) return kept;
    const { count, holdingRecords, needed } = kept ?? { count: 0, holdingRecords: 0, needed: 0 };
    return { count: count + unclear, holdingRecords, needed, unclear, ...(match.auditLogUnread ? { auditLogUnread: true } : {}) };
}

/**
 * [#47863] Record that this organization purged `packageId`'s samples, through
 * the loader that keeps the record of landed rows: no later load adds a row of
 * that package until somebody loads its samples again. An older runtime's
 * loader keeps no such record, nor does a database without an organization:
 * `false`. Throws when it could not be written.
 */
export async function recordSamplePurge(loader: unknown, packageId: string, organizationId?: string): Promise<boolean> {
    const keeper = loader as { recordSamplePurge?: (id: string, organization?: string) => Promise<boolean> };
    return typeof keeper.recordSamplePurge === 'function' && await keeper.recordSamplePurge(packageId, organizationId);
}

/**
 * [#48059] Tell that loader which rows of `sample: false` datasets the purge
 * did not delete: those it left, so that one a person deletes later stays away,
 * and those a person had deleted before it.
 */
export async function confirmNeededRows(loader: unknown, needed: SeedRowMatch['needed'], organizationId?: string): Promise<void> {
    const keeper = loader as { confirmLandedSeedRows?: (rows: SeedRowMatch['needed'], organization?: string) => Promise<void> };
    if (typeof keeper.confirmLandedSeedRows === 'function') await keeper.confirmLandedSeedRows(needed, organizationId);
}

/** What {@link countSeedRows} answers: the purge's own reading, before it deletes. */
export interface SampleDataCount {
    /**
     * The rows a purge run now would delete: the seed rows identified in
     * scope, each once, less the `kept` ones. A row somebody else created is
     * not one, also under a seed record's key, and neither is a seed row whose
     * key field was edited (its key is no longer a seed record's).
     */
    count: number;
    /**
     * Seed records the purge would report in its `errors` and leave in place:
     * no row could be identified for them (no usable key, a key two rows carry,
     * an object whose rows could not be read), or what deleting their row would
     * take along could not be read.
     */
    unidentified: number;
    /** The rows a purge run now would leave in place, by reason; absent when it would leave none. */
    kept?: KeptSampleRows;
}

export type SampleDataCountInput = Omit<SeedRowMatchInput, 'firstOnly' | 'engine'> & {
    engine: SeedRowGuardEngine;
    /** Where a row whose delete could not be judged is reported. */
    warn?: (message: string) => void;
};

/**
 * Count, READ-ONLY, the rows a purge would delete right now: the full
 * {@link matchSeedRows} pass and the {@link seedRowsToKeep} judgement
 * {@link purgeSeedRows} runs, with nothing deleted. One matcher and one guard,
 * so the count cannot disagree with the purge that follows it (save rows the
 * engine then refuses, which the purge reports as `errors`).
 */
export async function countSeedRows(input: SampleDataCountInput): Promise<SampleDataCount> {
    const { engine, datasets, graph, organizationId, report, warn } = input;
    const match = await matchSeedRows({ engine, datasets, graph, organizationId, report });
    const { keep, unread } = await seedRowsToKeep({ engine, rows: asRegistered(engine, match.rows), report: warn });
    for (const [row, why] of unread) warn?.(`${row}: what its delete would take along could not be read (${why})`);
    const kept = withUnclear(keptSampleRows(keep.values()), match);
    return {
        count: match.rows.length - keep.size - unread.size,
        unidentified: match.unidentified + unread.size,
        ...(kept ? { kept } : {}),
    };
}

/** A matcher problem in the purge's own words (its log lines predate the matcher). */
function describePurgeProblem(p: SeedMatchProblem): string {
    switch (p.kind) {
        case 'externalId':
            return `purge ${p.object}: the dataset's externalId does not parse (${p.detail}) — ${p.records} seed record(s) not purged`;
        case 'read':
            return `purge ${p.object}: reading its rows failed (${p.detail}) — ${p.records} seed record(s) not purged`;
        case 'unidentifiable':
            return `purge ${p.object}: ${p.detail}, so no row is identifiable as its — not purged`;
        case 'ambiguous':
            return `purge ${p.object}: ${p.rows} rows in scope carry the seed key ${p.detail}; the seed's row cannot be told from a user-authored one, so none is deleted`;
        case 'unclear':
            return `purge ${p.object}: ${p.records} row(s) carry a seed key, and whether the seed or somebody else created them cannot be shown (${p.detail}) — left in place`;
    }
}

/**
 * Delete the rows `datasets` seeded, in scope, through `engine`: the rows
 * {@link matchSeedRows} identifies, handed to {@link deleteSampleRows}.
 *
 * Never throws for a per-record or per-object failure — each is counted into
 * `errors` and reported through `warn`, so one refused row does not strand the
 * rest of the purge.
 */
export async function purgeSeedRows(input: SamplePurgeInput): Promise<SamplePurgeOutcome> {
    const { engine, datasets, graph, organizationId, warn } = input;
    const match = await matchSeedRows({
        engine,
        datasets,
        graph,
        organizationId,
        report: (problem) => warn(describePurgeProblem(problem)),
    });
    const outcome = await deleteSampleRows({ engine, rows: match.rows, warn });
    const kept = withUnclear(outcome.kept, match);
    return {
        ...outcome,
        skipped: outcome.skipped + match.absent,
        errors: outcome.errors + match.unidentified,
        ...(kept ? { kept } : {}),
        ...(match.needed.length > 0 ? { needed: match.needed } : {}),
        ...(match.neededGone.length > 0 ? { neededGone: match.neededGone } : {}),
    };
}

export interface DeleteSampleRowsInput {
    engine: Pick<IObjectQLEngine, 'find' | 'delete'> & SeedRowGuardEngine;
    /**
     * The package's sample rows, parents first. ALL of them: a row left out is
     * read as somebody's record, and keeps the sample rows above it.
     */
    rows: readonly RowRef[];
    /** Where a row that could not be deleted is reported, with its reason. */
    warn: (message: string) => void;
}

/**
 * Delete `rows`, a package's sample rows already identified, child before
 * parent, less the ones {@link seedRowsToKeep} keeps: no record outside `rows`
 * is deleted, save the platform's own bookkeeping.
 *
 * The one delete loop of a sample-data purge. The install-local purge finds its
 * rows by the seed's key ({@link purgeSeedRows}); a host whose purge already
 * holds the ids (the control plane's, from a stored manifest) calls this.
 *
 * A row that no longer exists is `skipped`. Never throws for one row: a refused
 * or unjudgeable one is counted into `errors` and reported through `warn`.
 */
export async function deleteSampleRows(input: DeleteSampleRowsInput): Promise<SamplePurgeOutcome> {
    const { engine, warn } = input;
    const rows = asRegistered(engine, input.rows);
    const outcome: SamplePurgeOutcome = { deleted: 0, skipped: 0, errors: 0 };
    const { keep, unread } = await seedRowsToKeep({ engine, rows, report: (message) => warn(`purge ${message}`) });
    const leaving = new Set(rows.map(rowKey).filter((key) => !keep.has(key) && !unread.has(key)));
    const cannotJudge = ({ object, id }: RowRef, why: string) => {
        outcome.errors++;
        warn(`purge ${object}#${id}: what its delete would take along could not be read (${why}), so it is left in place`);
    };

    // Child before parent: the reverse of the loader's insert order.
    for (const row of [...rows].reverse()) {
        const { object, id } = row;
        const key = rowKey(row);
        if (keep.has(key)) continue;
        if (unread.has(key)) {
            cannotJudge(row, unread.get(key)!);
            continue;
        }
        // Asked again here, against the rows as they are now: the reading above
        // is as old as the whole purge so far, and a record a person added
        // under this row meanwhile must keep it.
        try {
            if ((await recordsDeletedWith(engine, row, leaving)).length > 0) {
                keep.set(key, 'holds-record');
                leaving.delete(key);
                continue;
            }
        } catch (err: any) {
            cannotJudge(row, String(err?.message ?? err));
            continue;
        }
        try {
            const result = await engine.delete(object, { where: { id }, context: SEED_WRITE_EXECUTION_CONTEXT });
            if (result === false || result === 0) outcome.skipped++;
            else outcome.deleted++;
        } catch (err: any) {
            if (err?.code === 'RECORD_NOT_FOUND') {
                outcome.skipped++;
                continue;
            }
            outcome.errors++;
            warn(`purge ${object}#${id}: the engine refused the delete — ${err?.message ?? err}`);
        }
    }
    const kept = keptSampleRows(keep.values());
    return kept ? { ...outcome, kept } : outcome;
}
