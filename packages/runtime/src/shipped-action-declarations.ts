// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The confirmations the enabled packages ship with a flow, beside the action
 * declarations an environment serves (ADR-0109 A9 G-a, ADR-0151 D3 rule 3).
 *
 * A confirmation a package's action declares is a rule of that package, and it
 * travels with the flow the action starts (`flow-start-admission.ts`, rule 2b).
 * A declared customization replaces the action whole, its `type` and `target`
 * included (ADR-0146 D2), so the doors that start a flow by name judge what the
 * packages ship beside what is served. For that reading alone: an action is
 * drawn, listed and run as it is served.
 */

import { isCodeArtifactBody } from '@objectstack/metadata-core';
import { standaloneActionOwnerKey } from '@objectstack/objectql';
import { startsFlowOnConfirmation, type FlowStartActionDeclaration } from './flow-start-admission.js';

interface Contribution { packageId?: string; definition?: { actions?: unknown; _provenance?: unknown } }

/** What is read of a registry. */
interface ShippedActionSource {
    listItems?(type: string): unknown[];
    getPackageOwnActions?(name: string, packageId: string): unknown[];
    getObjectContributors?(name: string): Contribution[];
    isPackageDisabled?(packageId?: string): boolean;
}

/**
 * `rows`, followed by every action that asks a confirmation and starts a flow
 * ({@link startsFlowOnConfirmation}) which an enabled code package ships, as an
 * item of its own or inside an object. The state of the package that ships it
 * decides, and nothing else does: not what is served in its place, nor what it
 * launches into.
 *
 * A registry read that throws travels, so the caller refuses. A host with no
 * registry, or one that holds no such listing, ships nothing this can read:
 * `rows` alone are judged there.
 */
export function withShippedFlowStarters(rows: readonly FlowStartActionDeclaration[], registry: unknown): FlowStartActionDeclaration[] {
    const source = registry as ShippedActionSource | null | undefined;
    const shipped: FlowStartActionDeclaration[] = [];
    // The listing holds a stored row beside the action it stands over, both under the package's id.
    for (const action of source?.listItems?.('action') ?? []) {
        if (!startsFlowOnConfirmation(action) || !isCodeArtifactBody(action)) continue;
        const { name, _packageId } = action as { name: string; _packageId: string };
        if (source?.getPackageOwnActions?.(name, _packageId).includes(action)) shipped.push({ action, objectName: standaloneActionOwnerKey(action) });
    }
    for (const { name } of (source?.listItems?.('object') ?? []) as Array<{ name: string }>) {
        for (const { packageId, definition } of source?.getObjectContributors?.(name) ?? []) {
            if (!Array.isArray(definition?.actions) || source?.isPackageDisabled?.(packageId) === true) continue;
            if (!isCodeArtifactBody({ _packageId: packageId, _provenance: definition._provenance })) continue;
            for (const action of definition.actions) if (startsFlowOnConfirmation(action)) shipped.push({ action, objectName: name });
        }
    }
    return [...rows, ...shipped];
}
