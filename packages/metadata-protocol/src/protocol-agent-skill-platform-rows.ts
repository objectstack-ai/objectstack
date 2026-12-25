// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud#5879] The platform's own skills, read beside the served skill list
 * for the publish door's agent-skill check, and [#41812] listed for Studio's
 * skill picker, which judges the same names by the same rule.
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
 *
 * ## The list of the platform's own skills ([#41812])
 *
 * The skill picker reads over HTTP, so it could only read the folded list, and
 * it disagreed with the door on a name a package's row hides. No other read
 * answers the platform's row there: the by-name reads serve the package's row,
 * and the layered read's code layer answers whichever copy the metadata
 * service holds for the bare name, the package's after a restart. So the
 * skill list scoped to {@link PLATFORM_SKILLS_ADDRESS}
 * (`GET /meta/skill?package=_platform`) answers {@link platformSkillHolderRows}
 * itself: the door's reader, ⛔ never a second one. It is the list door both
 * transports serve, so its caller, its `instructions` mask and its cache
 * validator are that list's own. The unscoped list and a list scoped to a
 * package are unchanged. A server without this answer reads the address as a
 * package that holds nothing and answers an empty list.
 */

import { isMissingTableError } from '@objectstack/metadata/errors';
import { agentSkillPackageOf } from '@objectstack/metadata-core';
import type { FormReadHost } from './protocol-form-reads.js';
import type { ProtocolHost } from './protocol-host.js';
import { decorateMetadataItem } from './metadata-diagnostics.js';
import { getMetaItems } from './protocol-meta-list-reads.js';
import { canonicalizeMetaRequestType } from './protocol-meta-type-schema.js';

/**
 * [#41812] The `packageId` that scopes the `skill` list to the platform's own
 * skills. No package can hold it: a package id is a dotted, lower-case id with
 * no underscore (`isManifestPackageId`), as `_env` is no namespace (ADR-0150 D5).
 * On every other type it is what it was: a package that holds nothing.
 */
const PLATFORM_SKILLS_ADDRESS = '_platform';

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

/** The publish door's report of a store it could not read: the write is judged without it. */
function warnDoorReadWithoutStore(error: unknown): void {
    console.warn(
        `[Protocol] the publish door could not read the platform's stored skills: `
        + `${(error as { message?: string } | null)?.message ?? String(error)}. `
        + `This write is NOT blocked; an agent's skills are judged against the served list `
        + `alone for it, so a platform skill a package's skill of the same name hides there is not seen.`,
    );
}

/**
 * Every platform skill row the registry and the store hold, unfolded. A read
 * that fails leaves that half out: the door then judges the names against
 * what it could read, as it does for the served list. `onStoreFault` hears a
 * store that could not be read (a missing table is no fault: nothing is stored);
 * the list ([#41812]) throws there, as the served list does.
 */
export async function platformSkillHolderRows(
    readEngine: () => PlatformSkillRowsEngine,
    findRows: PlatformSkillRowsFind,
    convert: PlatformSkillRowsConvert,
    onStoreFault: (error: unknown) => void = warnDoorReadWithoutStore,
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
        if (!isMissingTableError(error, 'sys_metadata')) onStoreFault(error);
        return out;
    }
    // Package-bound rows are dropped here, not in the query: "no package" has
    // three spellings (NULL, '', the `sys_metadata` sentinel) and the platform
    // stamp lives in the JSON body, so neither half pushes down cleanly. This
    // runs on agent writes and when Studio's skill picker opens only.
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

/**
 * The body of `ObjectStackProtocolImplementation#getMetaItems`: the served list
 * ({@link getMetaItems}), or, for the `skill` list scoped to
 * {@link PLATFORM_SKILLS_ADDRESS}, the platform's own skills: every row
 * {@link platformSkillHolderRows} answers, narrowed by `names` and decorated as
 * the served list decorates an item. A name the registry and the store both hold
 * is listed twice, as the door is handed it: the rule's holder read picks one.
 */
export async function getMetaItemsOrPlatformSkills(
    host: FormReadHost & Pick<ProtocolHost, 'convertStoredItem' | 'findEnvironmentRows'>,
    request: Parameters<typeof getMetaItems>[1],
    options?: Parameters<typeof getMetaItems>[2],
): ReturnType<typeof getMetaItems> {
    const { type, packageId, names } = canonicalizeMetaRequestType(request);
    if (type !== 'skill' || packageId !== PLATFORM_SKILLS_ADDRESS) return getMetaItems(host, request, options);
    const rows = await platformSkillHolderRows(
        () => host.engine, (...a) => host.findEnvironmentRows(...a), (...a) => host.convertStoredItem(...a),
        (error) => host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata'));
    const named = names === undefined ? rows : rows.filter((row) => names.includes(String((row as { name?: unknown }).name)));
    return { type, items: named.map((row) => decorateMetadataItem(type, row)) };
}
