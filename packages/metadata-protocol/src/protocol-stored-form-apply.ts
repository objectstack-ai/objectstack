// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The stored-form ceremony, its write half (ADR-0159 D7, card ⑤a)
 *
 * `--apply` of the ceremony whose read-only half is
 * `protocol-stored-form-migration.ts`: the move, the fold and the removal of
 * every stored old-shape form row, as the census plans them. ⛔ Reached only
 * from the major's upgrade command (the sequencing ruling, record
 * `7142585849` on #36868: convert first, then switch): the standalone
 * `os migrate stored-forms` stays read-only, so no administrator moves rows
 * on a deployment that then stays on its pre-upgrade release.
 *
 * ## All or nothing with the switch
 *
 * The plan is computed whole first ({@link listStoredForms}). Where the
 * precheck still counts a row (`canSwitch` false: a pair that cannot be
 * ensured, a body the projection cannot read, a contested slot, a row served
 * apart), {@link applyStoredForms} writes nothing: no row is moved, no
 * internal record form is removed, no pair is ensured, every stored row stays
 * byte-equal, and both public doors answer as before. A deployment that does
 * not switch holds every stored row as it was (ruled question 4: no withdrawn
 * public form may re-open), so a switch-off is never left in a `form` row the
 * pre-upgrade release does not read.
 *
 * ## The writes
 *
 *  1. The pairs the moves land in are ensured through the ensure door, the
 *     only creation path (ADR-0146 D3), before anything else is written.
 *  2. Each destination row is written: a `form` row with the served body as
 *     written (D7-a, D7-b), the withdrawal a folded row carries switched off
 *     on it (D7-d), and, at a base, the declared override of the base
 *     (`overrides: { package, basedOn }`); the pair's own `form` item
 *     (`pair_form`, maintainer ruling `7250977204`) declares none. A stored
 *     `form` row already at its destination that takes a carried withdrawal
 *     is written again with its switch off.
 *  3. Every written row is read back at its address, and must be the row the
 *     write put there; one copy per address of a row read at several.
 *  4. Only then are the old-shape rows taken away: a row whose every form
 *     goes (moved, folded or removed) and that holds no list is deleted; a
 *     container that also holds lists, or a form the ceremony leaves as
 *     stored, is re-saved without the members that go, the rest byte-equal
 *     (`oldShapeFormRowRemovals`, the `form` write door's own removal).
 *
 * Writes go through the repository beneath the doors: a move is not a save.
 * ⛔ The `form` save door's address-clash refusal is not asked (ADR-0159 D7:
 * a retired form and its successor on one address are both moved as written,
 * and what the doors serve does not change). Steps 2 to 4 are one
 * transaction, so a failure leaves every row as it was. The pairs of step 1
 * are ensured before it and stay after a rollback: an empty pair changes no
 * door's answer, and the next run reuses it. On an engine that cannot roll
 * back, a run that would write or take a row is refused before anything is
 * written (the pairs included), naming the driver: a run cut short there
 * could leave a deployment that does not switch without a row it reads. A
 * second run finds nothing to move (idempotent): every moved row is then a
 * stored `form` row at its destination (`keep`).
 *
 * `sys_metadata_history` rows are never rewritten: each write appends its own.
 * The registry follows the store after the commit, as the doors heal it.
 */

import { engineCanRollBack } from '@objectstack/core';
import { isAggregatedViewContainer, PROJECTED_FORM_SOURCE_KEY } from '@objectstack/spec/ui';
import { retireOverlayCacheOnRollback } from './meta-overlay-cache.js';
import { oldShapeFormRowRemovals } from './protocol-form-writes.js';
import { storedFormPlaces, storedViewRowHoldings, type StoredFormPlace } from './protocol-form-reads.js';
import { protocolHost, type ProtocolHost } from './protocol-host.js';
import {
    listStoredForms,
    type StoredFormAddressPlan,
    type StoredFormCensus,
    type StoredFormCensusHost,
    type StoredFormDestination,
    type StoredFormRowRef,
} from './protocol-stored-form-migration.js';
import type { ObjectStackProtocolImplementation } from './protocol.js';

/** A stored row the ceremony wrote, re-saved or deleted, by its key. */
export interface StoredFormRowKey {
    readonly type: string;
    readonly name: string;
    readonly packageId?: string;
}

/** One `form` row the ceremony wrote (a move, or a carried withdrawal on a row already in place). */
export interface StoredFormWritten {
    readonly form: string;
    readonly row: StoredFormRowKey;
    readonly destination: StoredFormDestination;
    /** The stored row whose body it holds. */
    readonly from: StoredFormRowRef;
    /** The slug switched off on it, carried from a folded row (D7-d). */
    readonly switchedOff?: string;
}

/** One internal record form the ceremony removed (ruling record `7142585849`, item 3). */
export interface StoredFormRemoved {
    readonly form: string;
    readonly row: StoredFormRowRef;
    readonly object?: string;
    /** Whether the object declares field groups: New and Edit of it follow them from now on. */
    readonly objectHasFieldGroups: boolean;
    /** The removed form's body, as it was stored. */
    readonly body: Record<string, unknown>;
}

/** What {@link applyStoredForms} did. */
export interface StoredFormApplyResult {
    /** `false` when the precheck held the upgrade: nothing was written. */
    readonly applied: boolean;
    /** The census the run computed before any write. */
    readonly census: StoredFormCensus;
    /** The pairs the ensure door created for the moves. */
    readonly pairsEnsured: readonly string[];
    readonly written: readonly StoredFormWritten[];
    readonly removed: readonly StoredFormRemoved[];
    /** The old-shape rows taken away: deleted, or re-saved without the members that went. */
    readonly rowsChanged: readonly (StoredFormRowKey & { readonly change: 'deleted' | 'resaved' })[];
}

/** The host members the write half reads, beside the census's. */
export type StoredFormApplyHost = StoredFormCensusHost
    & Pick<ProtocolHost, 'getOverlayRepo' | 'isArtifactBacked' | 'applyRegistryWriteThrough' | 'restoreArtifactRegistryView'>
    & {
        /** The ensure door ({@link ObjectStackProtocolImplementation.ensureCustomizationPackage}). */
        readonly ensurePair: (base: string) => Promise<void>;
    };

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

const rowKeyOf = (type: string, name: string, packageId: string | undefined): string => `${type}\u0000${name}\u0000${packageId ?? ''}`;

/** The stored row a reference names, among the places the census read. */
function placeOf(places: readonly StoredFormPlace[], ref: StoredFormRowRef): StoredFormPlace {
    const place = places.find((p) => p.entry.type === ref.type && p.entry.name === ref.name
        && p.packageId === ref.packageId && p.grain === ref.grain && p.holds.has(ref.form));
    if (place === undefined) {
        throw new Error(`The stored ${ref.type} row '${ref.name}' the plan for '${ref.form}' names was not found again; nothing was written.`);
    }
    return place;
}

/**
 * The form body a row holds at `form`, as the read serves it, cleaned of the
 * read's envelope: the projection's source marker, and the provenance a
 * container's expansion wears from the package that ships the container
 * (`_packageId`, `_packageVersion`, `_provenance`). The destination row's
 * package is its own provenance; a base's stamp written into a pair's or a
 * package-less row would read as that base's shipped code.
 */
function formBodyOf(place: StoredFormPlace, form: string): Record<string, unknown> {
    const holding = place.holds.get(form);
    if (holding?.kind !== 'form') throw new Error(`The stored ${place.entry.type} row '${place.entry.name}' holds no form at '${form}'.`);
    const {
        _packageId: _pkg, _packageVersion: _version, _provenance: _prov,
        [PROJECTED_FORM_SOURCE_KEY]: _source, ...body
    } = holding.item as Record<string, unknown>;
    return { ...body, name: form };
}

/** The row a destination is, and the body written there. */
function destinationRow(
    destination: StoredFormDestination,
    form: string,
    body: Record<string, unknown>,
): { key: StoredFormRowKey; packageId: string | null; body: Record<string, unknown> } {
    const { overrides: _declared, ...undeclared } = body;
    switch (destination.kind) {
        case 'pair_override':
            return {
                key: { type: 'form', name: form, packageId: destination.pair },
                packageId: destination.pair,
                body: { ...undeclared, overrides: { package: destination.base, basedOn: destination.basedOn } },
            };
        case 'pair_form':
            // [maintainer ruling 7250977204] The pair's own item: no `overrides`.
            return { key: { type: 'form', name: form, packageId: destination.pair }, packageId: destination.pair, body: undeclared };
        case 'package_form':
            return { key: { type: 'form', name: form, packageId: destination.packageId }, packageId: destination.packageId, body: undeclared };
        case 'environment_form':
            return { key: { type: 'form', name: form }, packageId: null, body: undeclared };
    }
}

/** The body with its `sharing` switched off, its link kept (the carried withdrawal, D7-d). */
function switchedOff(body: Record<string, unknown>): Record<string, unknown> {
    return { ...body, sharing: { ...(isRecord(body.sharing) ? body.sharing : {}), enabled: false } };
}

/**
 * [ADR-0159 D7; rulings 7142585849 (items 2 and 3), 7250977204, 7249158572,
 * 7265816895] The ceremony's write half. See the module header.
 *
 * @param request.actor recorded on every write (`null` for the upgrade command, which has no human actor).
 */
export async function applyStoredForms(host: StoredFormApplyHost, request: { actor: string | null }): Promise<StoredFormApplyResult> {
    const census = await listStoredForms(host);
    const nothing = { census, pairsEnsured: [], written: [], removed: [], rowsChanged: [] };
    // All or nothing: a row that holds the upgrade holds every write.
    if (!census.precheck.canSwitch) return { applied: false, ...nothing };

    const places = await storedFormPlaces(host);
    const writes = new Map<string, { write: StoredFormWritten; packageId: string | null; body: Record<string, unknown> }>();
    /** The forms that go from each stored row, by the row's key. */
    const goes = new Map<string, { place: StoredFormPlace; forms: Set<string> }>();
    const removed: StoredFormRemoved[] = [];
    const take = (ref: StoredFormRowRef): void => {
        const place = placeOf(places, ref);
        const key = rowKeyOf(place.entry.type, place.entry.name, place.packageId);
        const entry = goes.get(key) ?? { place, forms: new Set<string>() };
        entry.forms.add(ref.form);
        goes.set(key, entry);
    };
    const write = (plan: StoredFormAddressPlan & { outcome: 'keep' | 'move' }, body: Record<string, unknown>): void => {
        const carried = plan.carries !== undefined ? switchedOff(body) : body;
        const row = destinationRow(plan.destination, plan.form, carried);
        const key = rowKeyOf(row.key.type, row.key.name, row.key.packageId);
        if (writes.has(key)) {
            // The planner holds a slot more than one plan claims; reaching here is a planner defect, never a guess.
            throw new Error(`Two plans write the ${row.key.type} row '${row.key.name}' in '${row.key.packageId ?? 'the environment'}'; nothing was written.`);
        }
        writes.set(key, {
            write: {
                form: plan.form, row: row.key, destination: plan.destination, from: plan.served,
                ...(plan.carries !== undefined ? { switchedOff: plan.carries.slug } : {}),
            },
            packageId: row.packageId,
            body: row.body,
        });
    };

    for (const plan of census.forms) {
        if (plan.outcome === 'move') {
            write(plan, formBodyOf(placeOf(places, plan.served), plan.form));
            take(plan.served);
            for (const row of plan.behind) take(row);
        } else if (plan.outcome === 'keep') {
            // Already a stored `form` row at its destination: written again only to carry a withdrawal.
            if (plan.carries !== undefined) {
                const place = placeOf(places, plan.served);
                const { _packageId: _pkg, ...stored } = place.entry.data as Record<string, unknown>;
                write(plan, stored);
            }
            for (const row of plan.behind) take(row);
        } else if (plan.outcome === 'remove') {
            const body = formBodyOf(placeOf(places, plan.served), plan.form);
            removed.push({
                form: plan.form, row: plan.served,
                ...(plan.object !== undefined ? { object: plan.object } : {}),
                objectHasFieldGroups: plan.objectHasFieldGroups, body,
            });
            take(plan.served);
            for (const row of plan.behind) take(row);
        }
        // `left_in_place` writes nothing; `hold` cannot be here (`canSwitch`).
    }

    // A row a plan writes to is never one another plan takes away.
    for (const key of writes.keys()) {
        if (goes.has(key)) throw new Error(`A plan writes the row another plan takes away (${key.split('\u0000').join(' ')}); nothing was written.`);
    }

    // All or nothing needs a database that can roll back: on one that cannot,
    // a run cut short after an old row went would leave a deployment that
    // does not switch without it. Refused before anything is written.
    const engine = host.engine as unknown as { transaction?: (fn: () => Promise<void>) => Promise<void>; getDefaultDriverName?: () => string | undefined };
    if ((writes.size > 0 || goes.size > 0) && !engineCanRollBack(engine)) {
        const driver = engine.getDefaultDriverName?.();
        throw new Error(
            `The stored-form upgrade refuses --apply here: the default driver${driver !== undefined ? ` '${driver}'` : ''} cannot roll back a transaction, and the upgrade moves stored forms all or nothing. Nothing was written. `
            + 'Run the upgrade against a database whose driver supports transactions, or stay on the current release; `os migrate stored-forms` still reports what the upgrade would move.',
        );
    }

    // Step 1: the pairs, through the ensure door, before any row is written.
    const registry = (host.engine as { registry?: { getPackage?: (id: string) => unknown } } | undefined)?.registry;
    const pairsEnsured: string[] = [];
    for (const { write: w } of writes.values()) {
        const d = w.destination;
        if (d.kind !== 'pair_override' && d.kind !== 'pair_form') continue;
        if (pairsEnsured.includes(d.pair) || registry?.getPackage?.(d.pair)) continue;
        await host.ensurePair(d.base);
        pairsEnsured.push(d.pair);
    }

    type Changed = Awaited<ReturnType<typeof takeStoredFormRows>>;
    let changed: Changed = [];
    const run = async (): Promise<void> => {
        // Steps 2 and 3: the destination rows, each read back; step 4: the old rows, once every copy reads back.
        await writeStoredFormCopies(host, [...writes.values()], request.actor);
        changed = await takeStoredFormRows(host, [...goes.values()], request.actor);
    };
    // Without a rollback nothing is written or taken here (refused above).
    if (engineCanRollBack(engine)) await retireOverlayCacheOnRollback(engine, () => engine.transaction!(run));
    else await run();
    const rowsChanged = changed;

    // The registry follows the store, after the commit.
    await healStoredFormRows(host, [
        ...[...writes.values()].map(({ write: w, packageId, body }) => ({ type: 'form', name: w.row.name, packageId, item: body })),
        ...rowsChanged.flatMap((row) => (row.change === 'resaved' ? [{ type: row.type, name: row.name, packageId: row.packageId ?? null, item: row.body! }] : [])),
    ], rowsChanged.filter((row) => row.change === 'deleted').map((row) => ({ type: row.type, name: row.name, packageId: row.packageId ?? null })));

    return {
        applied: true,
        census,
        pairsEnsured,
        written: [...writes.values()].map(({ write: w }) => w),
        removed,
        rowsChanged: rowsChanged.map(({ body: _body, ...row }) => row),
    };
}

const WRITE_SOURCE = 'stored-forms --apply';
const WRITE_MESSAGE = 'Stored old-shape form moved, folded or removed by the upgrade (ADR-0159 D7)';

/** The store's judgement of a write: an edit of a shipped item, or a runtime write. */
function intentOf(host: StoredFormApplyHost, type: string, name: string): 'override-artifact' | 'runtime-only' {
    return host.isArtifactBacked(type, name) ? 'override-artifact' : 'runtime-only';
}

/**
 * Steps 2 and 3: write each destination `form` row, and read it back at its
 * own address. Called INSIDE {@link applyStoredForms}'s transaction; the
 * caller heals the registry after the commit ({@link healStoredFormRows}).
 * Throws on a row that does not read back as written.
 */
async function writeStoredFormCopies(
    host: StoredFormApplyHost,
    writes: ReadonlyArray<{ write: StoredFormWritten; packageId: string | null; body: Record<string, unknown> }>,
    actor: string | null,
): Promise<void> {
    const repo = host.getOverlayRepo();
    for (const { write: w, packageId, body } of writes) {
        const ref = { type: 'form', name: w.row.name, org: 'env' } as Parameters<typeof repo.put>[0];
        const { head } = await repo.headAt(ref, { state: 'active', packageId });
        const put = await repo.put(ref, body, {
            parentVersion: head?.hash ?? null, actor, source: WRITE_SOURCE, message: WRITE_MESSAGE,
            // [ADR-0146 D2] A declared override writes the pair's own row and edits no
            // managed item: the store judges it a runtime write, as the save door does.
            intent: body.overrides !== undefined ? 'runtime-only' : intentOf(host, 'form', w.row.name), state: 'active', packageId,
        } as Parameters<typeof repo.put>[2]);
        const back = await repo.headAt(ref, { state: 'active', packageId });
        if (back.head === null || back.head.hash !== put.version || (back.packageId ?? null) !== packageId) {
            throw new Error(`The form row '${w.row.name}' written into '${packageId ?? 'the environment'}' does not read back as written; nothing was moved.`);
        }
    }
}

/**
 * Step 4: delete or re-save each old-shape row the plans take ({@link remaining}),
 * locked against the checksum it is stored at. Called INSIDE
 * {@link applyStoredForms}'s transaction, after every copy reads back; returns
 * the rows it changed, which the caller heals after the commit
 * ({@link healStoredFormRows}).
 */
async function takeStoredFormRows(
    host: StoredFormApplyHost,
    goes: ReadonlyArray<{ place: StoredFormPlace; forms: ReadonlySet<string> }>,
    actor: string | null,
): Promise<Array<StoredFormRowKey & { change: 'deleted' | 'resaved'; body?: Record<string, unknown> }>> {
    const repo = host.getOverlayRepo();
    const changed: Array<StoredFormRowKey & { change: 'deleted' | 'resaved'; body?: Record<string, unknown> }> = [];
    const stored = await rawActiveRows(host);
    for (const { place, forms } of goes) {
        const raw = stored.get(rowKeyOf(place.entry.type, place.entry.name, place.packageId));
        const ref = { type: place.entry.type, name: place.entry.name, org: 'env' } as Parameters<typeof repo.put>[0];
        const options = {
            parentVersion: typeof raw?.checksum === 'string' ? raw.checksum : null,
            actor, source: WRITE_SOURCE, message: WRITE_MESSAGE,
            intent: intentOf(host, place.entry.type, place.entry.name), state: 'active' as const,
            packageId: place.packageId ?? null,
        };
        const key = { type: place.entry.type, name: place.entry.name, ...(place.packageId !== undefined ? { packageId: place.packageId } : {}) };
        const next = remaining(host, place, forms);
        if (next === undefined) {
            await repo.delete(ref, options as Parameters<typeof repo.delete>[1]);
            changed.push({ ...key, change: 'deleted' });
        } else {
            await repo.put(ref, next, options as Parameters<typeof repo.put>[2]);
            changed.push({ ...key, change: 'resaved', body: next });
        }
    }
    return changed;
}

/**
 * The registry follows the store, after {@link applyStoredForms} commits: each
 * live row it wrote is written through (`type` is the literal `'form'` for a
 * copy, and the stored row's own type for a re-saved container), and each row
 * it deleted is healed from what the store then serves.
 */
async function healStoredFormRows(
    host: StoredFormApplyHost,
    live: ReadonlyArray<{ type: string; name: string; packageId: string | null; item: Record<string, unknown> }>,
    deleted: ReadonlyArray<{ type: string; name: string; packageId: string | null }>,
): Promise<void> {
    for (const row of live) {
        await host.applyRegistryWriteThrough({ type: row.type, name: row.name, item: row.item, packageId: row.packageId, organizationId: null } as never);
    }
    for (const row of deleted) await host.restoreArtifactRegistryView(row.type, row.name, null, row.packageId);
}

/** The active stored rows of both types, raw, by key: the checksum each write locks against. */
async function rawActiveRows(host: StoredFormApplyHost): Promise<Map<string, Record<string, unknown>>> {
    const out = new Map<string, Record<string, unknown>>();
    for (const type of ['form', 'view']) {
        for (const row of await host.readActiveOverlayRows({ type })) {
            const entry = host.storedOverlayEntries({ type }, [row])[0];
            if (entry === undefined) continue;
            out.set(rowKeyOf(entry.type, entry.name, entry.packageId), row as Record<string, unknown>);
        }
    }
    return out;
}

/**
 * The body a stored row keeps once `forms` go from it, or `undefined` when
 * nothing of it stays (the row is deleted). A `form` row and an item-shaped
 * `view` row hold one form: it goes, and the row with it. A container is
 * re-saved without each member that goes, through the `form` write door's own
 * removal ({@link oldShapeFormRowRemovals}): its lists, and any form the
 * ceremony leaves as stored, byte-equal.
 */
function remaining(host: StoredFormApplyHost, place: StoredFormPlace, forms: ReadonlySet<string>): Record<string, unknown> | undefined {
    if (place.type === 'form' || place.grain === 'item') return undefined;
    let body = place.entry.data as Record<string, unknown>;
    const holdingsOf = (entry: { data: unknown; packageId: string | undefined }) => storedViewRowHoldings(host, entry);
    for (const form of forms) {
        const [removal] = oldShapeFormRowRemovals([{ name: place.entry.name, data: body, packageId: place.packageId }], form, place.packageId ?? null, holdingsOf);
        if (removal === undefined) {
            throw new Error(`The member of the stored view '${place.entry.name}' that carries '${form}' could not be named; nothing was written.`);
        }
        if (removal.kind === 'delete') return undefined;
        body = removal.body;
    }
    // A container every member of which went is no container any more: the
    // re-saved remnant (`{ name, object }`) would read as an unreadable row
    // that holds the next run's switch. It goes, as a row that holds nothing.
    if (!isAggregatedViewContainer(body)) return undefined;
    return storedViewRowHoldings(host, { data: body, packageId: place.packageId }).size === 0 ? undefined : body;
}

/**
 * [ADR-0159 D7, card ⑤a] {@link applyStoredForms} over a live protocol
 * instance. ⛔ Called by the major's upgrade command only: the standalone
 * `os migrate stored-forms` is read-only.
 */
export function applyStoredFormsOf(protocol: ObjectStackProtocolImplementation, request: { actor: string | null }): Promise<StoredFormApplyResult> {
    // The host's own members, read at call time, and the ensure door beside them.
    const host = Object.create(protocolHost(protocol), {
        ensurePair: { value: async (base: string) => { await protocol.ensureCustomizationPackage({ basePackageId: base }); } },
    }) as StoredFormApplyHost;
    return applyStoredForms(host, request);
}
