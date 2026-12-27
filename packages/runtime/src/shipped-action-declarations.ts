// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The actions the enabled packages ship, beside the ones an environment serves
 * (ADR-0109 A9 G-a, ADR-0151 D3 rule 3).
 *
 * A confirmation a package's action declares is a rule of that package, and it
 * travels with the flow the action starts (`flow-start-admission.ts`, rule 2b).
 * A declared customization replaces the action whole, its `type` and `target`
 * included (ADR-0146 D2), so the doors that start a flow by name judge what the
 * packages ship beside what is served. For that reading alone: an action is
 * drawn, listed and run as it is served.
 */

import { standaloneActionOwnerKey } from '@objectstack/objectql';
import type { FlowStartActionDeclaration } from './flow-start-admission.js';

/** What is read of a registry: every action and object it holds for the enabled packages, and each as its package shipped it. */
interface ShippedActionSource {
    listItems?(type: string): unknown[];
    getPackageOwnActions?(name: string, packageId: string): unknown[];
    getArtifactItem?(type: string, name: string): unknown;
    isActionWithheldByDisabledPackage?(action: unknown): boolean;
}

interface Named { name?: unknown; _packageId?: unknown; actions?: unknown }

/**
 * `rows`, followed by every action an enabled package ships, as a standalone
 * item or inside an object. One that launches into a disabled package is left
 * out, as a served one is.
 *
 * A registry read that throws travels, so the caller refuses. A host with no
 * registry, or one that holds no such listing, ships nothing this can read:
 * `rows` alone are judged there.
 */
export function withShippedActions(rows: readonly FlowStartActionDeclaration[], registry: unknown): FlowStartActionDeclaration[] {
    const source = registry as ShippedActionSource | null | undefined;
    const shipped: FlowStartActionDeclaration[] = [];
    const add = (action: unknown, objectName: string): void => {
        if (source?.isActionWithheldByDisabledPackage?.(action) !== true) shipped.push({ action, objectName });
    };
    const read = new Set<string>();
    for (const { name, _packageId: packageId } of (source?.listItems?.('action') ?? []) as Named[]) {
        const key = `${String(packageId)}\u0000${String(name)}`;
        if (typeof name !== 'string' || typeof packageId !== 'string' || read.has(key)) continue;
        read.add(key);
        for (const own of source?.getPackageOwnActions?.(name, packageId) ?? []) add(own, standaloneActionOwnerKey(own));
    }
    for (const { name } of (source?.listItems?.('object') ?? []) as Named[]) {
        if (typeof name !== 'string') continue;
        const actions = (source?.getArtifactItem?.('object', name) as Named | null | undefined)?.actions;
        for (const own of Array.isArray(actions) ? actions : []) add(own, name);
    }
    return [...rows, ...shipped];
}
