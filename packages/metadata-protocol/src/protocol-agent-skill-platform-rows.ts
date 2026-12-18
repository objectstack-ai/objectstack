// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud#5879] The platform's own skills, read beside the served skill list
 * for the publish door's agent-skill check.
 *
 * The door judges an agent's `skills[]` by the rule its run resolves them
 * with (`resolveAgentSkillName` in `@objectstack/metadata-core`). The run reads
 * the protocol's merged skill list for the package and environment holders
 * and the platform's skills from the runtime's own catalog, separately. The
 * served list cannot stand in for that catalog. It folds a package-less row
 * into the slot of a package that ships an item of the same name
 * (`mergePackageAwareOverlay`), so a platform skill stored package-less
 * disappears when a package ships its name. It is then served under the
 * package's id, or hidden behind the package's own stored row. Measured over
 * the real fold on the review of objectstack#41779.
 *
 * So the door reads the platform's rows directly, unfolded, and hands them to
 * the rule after the served list: the registry's package-less items stamped
 * `_provenance: 'platform'`, and the stored package-less rows carrying that
 * stamp. These are the same holders the run reads from its catalog.
 * ⛔ Nothing here decides a verdict. The rule's holder read
 * (`agentSkillHoldersFromRows`) counts a package-less platform row as the
 * platform's, and a duplicate of one it already holds changes nothing.
 */

import { isMissingTableError } from '@objectstack/metadata/errors';
import { agentSkillPackageOf } from '@objectstack/metadata-core';

const PLATFORM_PROVENANCE = 'platform';

/** The engine whose registry {@link platformSkillHolderRows} reads, read when the rows are. */
export type PlatformSkillRowsEngine = { readonly registry?: { listItems?: (type: string) => Iterable<unknown> } | null } | null | undefined;
/** The environment's stored-row read (`findEnvironmentRows`). */
export type PlatformSkillRowsFind = (table: string, query: { where: Record<string, unknown>; context?: unknown }) => Promise<unknown[] | null | undefined>;
/** The stored body's conversion to its current shape (`convertStoredItem`). */
export type PlatformSkillRowsConvert = (type: string, data: unknown) => unknown;

function isPlatformRow(body: unknown): body is Record<string, unknown> {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return false;
    const r = body as Record<string, unknown>;
    return r._provenance === PLATFORM_PROVENANCE && agentSkillPackageOf(r._packageId) === undefined;
}

/**
 * Every platform skill row the registry and the store hold, unfolded. A read
 * that fails leaves that half out: the door then judges the names against
 * what it could read, as it does for the served list.
 */
export async function platformSkillHolderRows(
    readEngine: () => PlatformSkillRowsEngine,
    findRows: PlatformSkillRowsFind,
    convert: PlatformSkillRowsConvert,
): Promise<unknown[]> {
    const out: unknown[] = [];
    try {
        const registry = readEngine()?.registry;
        if (typeof registry?.listItems === 'function') {
            for (const item of registry.listItems('skill')) if (isPlatformRow(item)) out.push(item);
        }
    } catch {
        // The served list's own registry read fails the same way, and says so there.
    }
    let rows: unknown[];
    try {
        rows = (await findRows('sys_metadata', {
            where: { type: 'skill', state: 'active' },
            context: { isSystem: true },
        })) ?? [];
    } catch (error) {
        if (!isMissingTableError(error, 'sys_metadata')) {
            console.warn(
                `[Protocol] the publish door could not read the platform's stored skills: `
                + `${(error as { message?: string } | null)?.message ?? String(error)}. `
                + `This write is NOT blocked; an agent's skills are judged against the served list `
                + `alone for it, so a platform skill a package's skill of the same name hides there is not seen.`,
            );
        }
        return out;
    }
    // Package-bound rows are dropped here, not in the query: "no package" has
    // three spellings (NULL, '', the `sys_metadata` sentinel) and the platform
    // stamp lives in the JSON body, so neither half pushes down cleanly. This
    // runs on agent writes only.
    for (const row of rows) {
        const r = row as { package_id?: unknown; metadata?: unknown } | null;
        if (r === null || typeof r !== 'object' || agentSkillPackageOf(r.package_id) !== undefined) continue;
        let body: unknown;
        try {
            body = convert('skill', typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata);
        } catch {
            // The served list's fold reads the same row and warns about it there.
            continue;
        }
        if (isPlatformRow(body)) out.push(body);
    }
    return out;
}
