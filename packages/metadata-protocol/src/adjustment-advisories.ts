// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What saving a change to an installed app's permission set or position in
 * Setup has to say about the deployment's flows: the approval steps whose
 * person could make the step's write before the change and may not after it
 * (`flow-decider-write-ungranted`). The same finding, in the same shape, as a
 * permission set's own save answers (`SaveMetaItemResponseSchema.advisories`).
 *
 * Two things differ from that save:
 *
 *  - every package's flows are judged. The change is stored in the app's paired
 *    `.custom` package, which holds no flow; the flows it can break are the
 *    app's, the customer's and any other package's;
 *  - the change is judged once it is stored. The rule reads the rights in force
 *    ({@link permissionSetsInForce}, {@link positionsInForce}) twice, over the
 *    registry's changes as they were listed before the write and as they are
 *    listed after it, and only what the second reading adds is answered. What
 *    was broken already is not this change's.
 *
 * Nothing here fails, delays or undoes the write: the change is stored before
 * it is judged, and only the answer waits for the judgement. One that cannot be
 * made answers no finding and logs one warning.
 */

import { APPROVAL_NODE_TYPE } from '@objectstack/spec/automation';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { permissionSetsInForce, positionsInForce, type AdjustmentRegistry } from './adjusted-access-definitions.js';
import type { ProtocolHost } from './protocol-host.js';
import { foldStoredCollection } from './protocol-stored-collection-fold.js';
import { issueOf } from './runtime-authoring-gate.js';

/** A name that can stand as one segment of a finding's path; any other keeps its index, as in lint's `runtime-gate.ts`. */
const PATH_SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The members of the protocol host the judgement reads. */
export type AdjustmentAdvisoryHost = Pick<ProtocolHost,
    'authoringChannel' | 'convertStoredItem' | 'engine' | 'findEnvironmentRows' | 'foldObjectExtendersFromRegistry'>;

/** The stored change being written, and who reads the findings. */
export interface AdjustmentWritten {
    type: 'permission_extension' | 'position_extension';
    name: string;
    /** The caller's language ladder, for each finding's `userMessage`. */
    userTextLocales?: readonly string[];
}

/** A write's findings as an answer carries them: the key only when there is one to report. */
export interface AdjustmentAdvisories {
    advisories?: RuntimeAuthoringIssue[];
}

function registryOf(host: AdjustmentAdvisoryHost): AdjustmentRegistry | undefined {
    const registry = host.engine?.registry as Partial<AdjustmentRegistry> | null | undefined;
    return typeof registry?.listItems === 'function' ? registry as AdjustmentRegistry : undefined;
}

function warnUnjudged(written: AdjustmentWritten, error: unknown): void {
    console.warn(
        `[Protocol] the change of ${written.type === 'permission_extension' ? 'permission set' : 'position'} `
        + `'${written.name}' made in Setup is saved, but the approval flows it may break could not be judged: `
        + `${(error as { message?: string } | null)?.message ?? String(error)}. The answer reports none.`,
    );
}

/** `registry` with its items of `type` replaced by `items`. */
function listingInstead(registry: AdjustmentRegistry, type: string, items: readonly unknown[]): AdjustmentRegistry {
    return {
        listItems: (asked) => (asked === type ? items : registry.listItems(asked)),
        getPackage: (id) => registry.getPackage?.(id),
    };
}

/** Whether a flow can hold a step this rule judges, at any depth: cheap, and never `false` for one that does. */
function mayHoldApproval(flow: unknown): boolean {
    const { runAs, nodes } = (flow ?? {}) as { runAs?: unknown; nodes?: unknown };
    return runAs !== 'system' && JSON.stringify(nodes ?? []).includes(`"${APPROVAL_NODE_TYPE}"`);
}

/** The findings the change adds; `before` is the registry's items of the written type, listed before the write. */
async function addedBy(
    host: AdjustmentAdvisoryHost,
    registry: AdjustmentRegistry,
    written: AdjustmentWritten,
    before: readonly unknown[],
): Promise<RuntimeAuthoringIssue[]> {
    // The registry's items with the stored rows folded on, as the save doors list a collection.
    const list = (singular: string, plural: string): Promise<unknown[]> => {
        const items = [...registry.listItems(singular)];
        return foldStoredCollection.call(host, items.length > 0 ? items : [...registry.listItems(plural)], singular, plural);
    };
    const flows = (await list('flow', 'flows')).filter(mayHoldApproval);
    if (flows.length === 0) return [];
    const [permissions, positions, objects] = await Promise.all([
        list('permission', 'permissions'), list('position', 'positions'), list('object', 'objects'),
    ]);
    // The root entry, lazily: the save path imports lint's `/runtime` entry alone, which does not name this rule.
    const { validateDeciderWriteUngranted } = await import('@objectstack/lint');
    const judge = async (changes: AdjustmentRegistry) => validateDeciderWriteUngranted({
        flows, objects,
        permissions: permissionSetsInForce(changes, permissions),
        positions: await positionsInForce(changes, positions),
    });
    const after = await judge(registry);
    if (after.length === 0) return [];
    // Both readings hold the same flows in the same order, so a finding of one is found in the other by its place and text.
    const key = (finding: { path: string; message: string }): string => JSON.stringify([finding.path, finding.message]);
    const known = new Set((await judge(listingInstead(registry, written.type, before))).map(key));
    const toIssue = issueOf(written.userTextLocales ?? []);
    return after.filter((finding) => !known.has(key(finding))).map((finding) => {
        // A flow is named, not numbered: the caller has never seen the list it is an entry of.
        const [entry, index] = /^flows\[(\d+)\]/.exec(finding.path) ?? [];
        const flow = index === undefined ? undefined : (flows[Number(index)] as { name?: unknown }).name;
        return toIssue(typeof flow === 'string' && PATH_SAFE_NAME.test(flow) ? { ...finding, path: `flows.${flow}${finding.path.slice(entry!.length)}` } : finding);
    });
}

/**
 * Run `write`, the save or the deletion of one stored change, and answer its
 * findings: those the write itself reports, then the flows the change breaks.
 * The package author's channel is not judged, as no save on it is.
 */
export async function withAdjustmentAdvisories(
    host: AdjustmentAdvisoryHost,
    written: AdjustmentWritten,
    write: () => Promise<AdjustmentAdvisories | undefined>,
): Promise<AdjustmentAdvisories> {
    const registry = host.authoringChannel === 'package-author' ? undefined : registryOf(host);
    let before: readonly unknown[] | undefined;
    let unlisted: unknown;
    try {
        before = registry && [...registry.listItems(written.type)];
    } catch (error) {
        unlisted = error;
    }
    const advisories = [...(await write())?.advisories ?? []];
    try {
        if (unlisted !== undefined) throw unlisted;
        if (registry && before) advisories.push(...await addedBy(host, registry, written, before));
    } catch (error) {
        warnUnjudged(written, error);
    }
    return advisories.length > 0 ? { advisories } : {};
}
