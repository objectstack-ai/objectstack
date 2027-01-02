// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two readings the install confirm and the install result need from the
 * install-local door (objectstack#39681), kept out of the door's own file.
 *
 * ## Where the sample rows went, per object
 *
 * The loader's totals (`inserted`, `updated`, `skipped`) add up every dataset
 * the package ships, including datasets on objects the package does not
 * define: a platform object such as `sys_activity`, whose rows a package seeds
 * as timeline pointers. Those rows are not the package's records. The
 * sample-data count and the purge do not read them as such, so an install note
 * built from the totals claimed more "sample records" than the clear then
 * offered to remove. A `skipped` row was explained as "already there, or
 * deleted after an earlier load" even on an empty database, where neither can
 * be true.
 *
 * {@link tallySeedObjects} splits the run by object, from the loader's own
 * per-dataset results, and says which objects are the package's and why each
 * skipped row was not written:
 *
 *   - `existing`: its key matched a row that was already there, left as it is
 *     (an `ignore` dataset, or a replay that changed nothing). The loader
 *     records the row it matched in `landedIds`, so these are the skipped rows
 *     that landed somewhere.
 *   - `withdrawn`: the landed-key record keeps it out. It landed here on an
 *     earlier load and a person removed it.
 *   - `heldBack`: [#48121] the organization removed this package's sample
 *     data, so no load adds a sample row until somebody loads the samples
 *     again. The row may never have landed: no earlier load is claimed.
 *   - `noRowToUpdate`: an `update` dataset's key found no row. Such a dataset
 *     only ever writes onto a row that exists, so nothing was written.
 *
 * The last three land on no row. The dataset's `mode` tells `noRowToUpdate`, and
 * the loader tells `heldBack` (`isHeldBackResult`).
 *
 * ## The language the samples will load in, asked before the install
 *
 * {@link resolveSeedLocaleForPreview} asks `resolveSeedLocaleForLoad`, the
 * function the install's own seed asks, for the caller and the caller's active
 * organization. The confirm can then name the language before the install
 * runs. The rungs are the runtime's, never repeated here.
 */

/** One object's share of a seed run. */
export interface SeedObjectTally {
    object: string;
    /** The installing package defines this object. `false`: a platform object, or another package's. */
    inPackage: boolean;
    inserted: number;
    updated: number;
    /** Skipped rows whose key matched a row already there, left as it is. */
    existing: number;
    /** Skipped rows the landed-key record keeps out: a person removed them after an earlier load. */
    withdrawn: number;
    /** [#48121] Skipped rows not loaded because the organization removed the package's sample data. A row may never have been here. */
    heldBack: number;
    /** Skipped rows of an `update` dataset whose key found no row. */
    noRowToUpdate: number;
    errors: number;
    /** [#48059] `false`: these rows are of datasets that declare `sample: false`, no sample data. Absent for sample rows. */
    sample?: false;
}

/** [#48059] The rows of a run that are no sample data: what a count of sample rows leaves out. */
export function neededRowsOf(tallies: readonly SeedObjectTally[] | undefined): { inserted: number; updated: number; skipped: number } {
    const rows = { inserted: 0, updated: 0, skipped: 0 };
    for (const t of tallies ?? []) {
        if (t.sample !== false) continue;
        rows.inserted += t.inserted;
        rows.updated += t.updated;
        rows.skipped += t.existing + t.withdrawn + t.heldBack + t.noRowToUpdate;
    }
    return rows;
}

interface LoaderDatasetResult {
    object?: unknown;
    mode?: unknown;
    inserted?: unknown;
    updated?: unknown;
    skipped?: unknown;
    errored?: unknown;
    landedIds?: unknown;
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

/**
 * The object names a package body defines: every `objects` entry's `name`,
 * through the collection reader the door uses (`resolveStackCollection`).
 */
export function packageObjectNames(objects: readonly unknown[]): Set<string> {
    const names = new Set<string>();
    for (const o of objects) {
        const name = (o as { name?: unknown } | null)?.name;
        if (typeof name === 'string' && name.length > 0) names.add(name);
    }
    return names;
}

/**
 * The run split by object, in the order the loader wrote them. `results` is
 * the loader's `results` (one entry per dataset). `packageObjects` absent:
 * every object reads as the package's. [#48059] `isNeeded` says which results
 * are of datasets that are no sample data: an object seeded both ways has one
 * entry for each. [#48121] `isHeldBack` says which results are of datasets a
 * purge of the samples held back.
 */
export function tallySeedObjects(
    results: unknown,
    packageObjects?: ReadonlySet<string>,
    isNeeded: (result: unknown) => boolean = () => false,
    isHeldBack: (result: unknown) => boolean = () => false,
): SeedObjectTally[] {
    const byObject = new Map<string, SeedObjectTally>();
    for (const raw of Array.isArray(results) ? results : []) {
        const r = (raw ?? {}) as LoaderDatasetResult;
        if (typeof r.object !== 'string' || r.object.length === 0) continue;
        const inserted = count(r.inserted);
        const updated = count(r.updated);
        const skipped = count(r.skipped);
        const landed = Array.isArray(r.landedIds) ? r.landedIds.length : 0;
        // A skipped row that matched a row is recorded as landed on it; the
        // inserted and updated rows are the rest of `landedIds`.
        const existing = Math.min(skipped, Math.max(0, landed - inserted - updated));
        const unmatched = skipped - existing;
        const needed = isNeeded(raw);
        const slot = JSON.stringify([r.object, needed]);
        let tally = byObject.get(slot);
        if (!tally) {
            tally = {
                object: r.object,
                inPackage: packageObjects ? packageObjects.has(r.object) : true,
                inserted: 0,
                updated: 0,
                existing: 0,
                withdrawn: 0,
                heldBack: 0,
                noRowToUpdate: 0,
                errors: 0,
                ...(needed ? { sample: false as const } : {}),
            };
            byObject.set(slot, tally);
        }
        tally.inserted += inserted;
        tally.updated += updated;
        tally.existing += existing;
        if (r.mode === 'update') tally.noRowToUpdate += unmatched;
        else if (isHeldBack(raw)) tally.heldBack += unmatched;
        else tally.withdrawn += unmatched;
        tally.errors += count(r.errored);
    }
    return [...byObject.values()];
}

/** One line for the door's log: the objects outside the package, and the skipped rows by reason. */
export function describeSeedTally(tallies: readonly SeedObjectTally[]): string {
    const outside = tallies.filter((t) => !t.inPackage && t.inserted + t.updated > 0);
    const parts: string[] = [];
    if (outside.length > 0) {
        parts.push(`outside the package: ${outside.map((t) => `${t.object}=${t.inserted + t.updated}`).join(', ')}`);
    }
    for (const [reason, pick] of [
        ['already there', (t: SeedObjectTally) => t.existing],
        ['removed after an earlier load', (t: SeedObjectTally) => t.withdrawn],
        ['not loaded, because the sample data was removed; loading it again brings them', (t: SeedObjectTally) => t.heldBack],
        ['no row to update', (t: SeedObjectTally) => t.noRowToUpdate],
    ] as const) {
        const hit = tallies.filter((t) => pick(t) > 0);
        if (hit.length > 0) parts.push(`skipped (${reason}): ${hit.map((t) => `${t.object}=${pick(t)}`).join(', ')}`);
    }
    return parts.join('; ');
}

/** The closed query-parameter set of `GET …/install-local/seed-locale` (AGENTS.md, route rule 5). */
export const SEED_LOCALE_QUERY_PARAMS: readonly string[] = Object.freeze(['appDefaultLocale']);

/** What `GET …/install-local/seed-locale` answers: the locale an install now would load, and which rung chose it. */
export interface SeedLocalePreview {
    /** `null`: no rung answers, so every dataset loads (the loader's unrestricted spelling). */
    locale: string | null;
    source: 'organization-setting' | 'user' | 'app-default' | null;
}

/**
 * The seed locale an install run now, by this caller, in this organization,
 * would pick: `resolveSeedLocaleForLoad` with the same three inputs the
 * install's seed hands it. `appDefaultLocale` is the package's declared
 * `i18n.defaultLocale`, which the confirm reads off the body it is about to
 * install. A settings or user read that throws reaches the caller, as it does
 * for the install.
 */
export async function resolveSeedLocaleForPreview(
    host: unknown,
    question: { organizationId?: string; userId?: string; appDefaultLocale?: string },
): Promise<SeedLocalePreview> {
    const { resolveSeedLocaleForLoad } = await import('@objectstack/runtime');
    const resolved = await resolveSeedLocaleForLoad(host, {
        organizationId: question.organizationId,
        userId: question.userId,
        appDefaultLocale: question.appDefaultLocale,
    });
    return resolved ? { locale: resolved.locale, source: resolved.source } : { locale: null, source: null };
}
