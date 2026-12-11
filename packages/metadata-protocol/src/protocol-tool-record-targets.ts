// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0109 amendment, the M2 row's publish half; ruled A′ on
 * objectstack#40552] The packages' targets a `tool` write is judged against:
 * the host read the publish gate hands `validateAiToolRecords` as a side input
 * (`runRuntimeAuthoringRules({ toolRecordReach })`), and the read the G-f
 * listing ({@link toolRecordPublishOpenings}) reads too, so the two verdicts
 * on one write come from one read.
 *
 * ## What is read, and on which write
 *
 * On a `tool` write only: the live `action`, `flow` and `object` collections,
 * each the registry's listing with the stored rows folded on top (the same
 * registry-plus-stored fold every collection of the gate's context is read
 * through), bucketed by the `_packageId` provenance both halves stamp on a
 * package's items. An object's own `actions` count as object-bound actions of
 * the package that holds the action (its own `_packageId`, else the object's).
 * The batch's own `action`, `flow` and `object` drafts belong to the written
 * package and replace its live items of the same name (an action is named by
 * its `objectName` and `name` together), so a record published beside the
 * action it binds resolves its sibling. Every other write type reads none of it.
 *
 * Every package of the read is listed, the written one and its pair's base
 * app always among them when installed, so the rule tells a target in another
 * package (out of reach) from one nobody declares (unknown), as the CLI's
 * per-package pass does with the artifact's other packages. A pair's base app
 * that is not installed is left out, so the rule reads it as unreadable and
 * warns, as it does for an artifact that does not carry the base.
 *
 * ## When nothing is judged
 *
 * A write bound to no package (absent, empty, or the `sys_metadata` overlay
 * sentinel) is not judged here, for the reason the G-f listing gives: the
 * kernel refuses a package-less create, and such a save is as often an update
 * of a packaged row, so a verdict would misreport; the tool-record door
 * refuses such a record at its every call, by name. A host whose registry
 * cannot list judges nothing either, and says so on the verdict
 * ({@link TOOL_RECORD_BINDING_UNJUDGED}): its stored rows alone would read
 * every code package's target as unknown.
 */

import type { InstalledManifestLookup } from '@objectstack/metadata-core';
import { customizationBasePackageId, isCustomizationPackage } from '@objectstack/spec/kernel';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import type { runRuntimeAuthoringRules } from '@objectstack/lint/runtime';

/** The side input `validateAiToolRecords` judges a `tool` write against (`@objectstack/lint`). */
export type ToolRecordReach = NonNullable<Parameters<typeof runRuntimeAuthoringRules>[0]['toolRecordReach']>;
/** One package's targets in {@link ToolRecordReach}. */
export type ToolRecordPackageTargets = ToolRecordReach['packages'][number];

/** The advisory a `tool` write's verdict carries when its host could not read the targets. */
export const TOOL_RECORD_BINDING_UNJUDGED = 'tool-record-binding-unjudged';

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {});
const isRec = (value: unknown): value is Rec => value !== null && typeof value === 'object' && !Array.isArray(value);
const nameOf = (value: unknown): string | undefined => {
    const name = rec(value).name;
    return typeof name === 'string' && name !== '' ? name : undefined;
};

/** A package id a write or an item names, or `undefined` for none (absent, empty, the overlay sentinel). */
export function toolRecordPackageOf(id: unknown): string | undefined {
    return typeof id === 'string' && id !== '' && id !== 'sys_metadata' ? id : undefined;
}

const holderOf = (item: unknown): string | undefined => toolRecordPackageOf(rec(item)._packageId);

/** The key an action is named by: its `objectName` (none for a top-level action) and its `name`. */
const actionKey = (action: Rec): string =>
    `${typeof action.objectName === 'string' ? action.objectName : ''}.${String(action.name)}`;

interface Bucket { actions: Rec[]; flows: Rec[]; objects: Rec[] }

/**
 * The {@link ToolRecordReach} of a `tool` write, or `undefined` when nothing
 * is judged: the write is bound to no package, or `canList` is false (see
 * "When nothing is judged").
 */
export function toolRecordReachOf(args: {
    packageId: string | null | undefined;
    /** Whether the host's registry can list at all. */
    canList: boolean;
    objects: readonly unknown[];
    actions: readonly unknown[];
    flows: readonly unknown[];
    /** The batch's own drafts, all of the written package. */
    pending?: { objects?: readonly unknown[]; actions?: readonly unknown[]; flows?: readonly unknown[] };
    installed: InstalledManifestLookup;
}): ToolRecordReach | undefined {
    const packageId = toolRecordPackageOf(args.packageId);
    if (packageId === undefined || !args.canList) return undefined;
    const buckets = new Map<string, Bucket>();
    const bucket = (id: string): Bucket => {
        let found = buckets.get(id);
        if (!found) buckets.set(id, (found = { actions: [], flows: [], objects: [] }));
        return found;
    };

    // The batch's drafts replace the written package's live items of the same name.
    const pendingObjects = (args.pending?.objects ?? []).filter(isRec);
    const pendingActions = (args.pending?.actions ?? []).filter(isRec);
    const pendingFlows = (args.pending?.flows ?? []).filter(isRec);
    const redrafted = (holder: string | undefined, names: ReadonlySet<string>, key: string | undefined): boolean =>
        holder === packageId && key !== undefined && names.has(key);
    const redraftedObjects = new Set(pendingObjects.map(nameOf).filter((n): n is string => n !== undefined));
    const redraftedFlows = new Set(pendingFlows.map(nameOf).filter((n): n is string => n !== undefined));
    const redraftedActions = new Set(pendingActions.filter((a) => nameOf(a) !== undefined).map(actionKey));

    const addObject = (object: Rec, holder: string | undefined) => {
        const objectName = nameOf(object);
        if (objectName === undefined) return;
        if (holder !== undefined) bucket(holder).objects.push({ name: objectName, fields: object.fields });
        for (const action of Array.isArray(object.actions) ? object.actions : []) {
            if (!isRec(action) || nameOf(action) === undefined) continue;
            const actionHolder = holderOf(action) ?? holder;
            if (actionHolder === undefined) continue;
            const bound = typeof action.objectName === 'string' && action.objectName !== '' ? action : { ...action, objectName };
            bucket(actionHolder).actions.push(bound);
        }
    };
    for (const object of args.objects) {
        if (!isRec(object)) continue;
        const holder = holderOf(object);
        if (redrafted(holder, redraftedObjects, nameOf(object))) continue;
        addObject(object, holder);
    }
    for (const object of pendingObjects) addObject(object, packageId);

    for (const action of args.actions) {
        if (!isRec(action) || nameOf(action) === undefined) continue;
        const holder = holderOf(action);
        if (holder === undefined || redrafted(holder, redraftedActions, actionKey(action))) continue;
        bucket(holder).actions.push(action);
    }
    for (const action of pendingActions) if (nameOf(action) !== undefined) bucket(packageId).actions.push(action);

    for (const flow of args.flows) {
        if (!isRec(flow)) continue;
        const holder = holderOf(flow);
        if (holder === undefined || redrafted(holder, redraftedFlows, nameOf(flow))) continue;
        bucket(holder).flows.push(flow);
    }
    for (const flow of pendingFlows) bucket(packageId).flows.push(flow);

    // The written package is always read; a pair's base app is read when installed.
    bucket(packageId);
    const baseId = isCustomizationPackage(packageId) ? customizationBasePackageId(packageId) : null;
    if (baseId !== null && args.installed(baseId) !== undefined) bucket(baseId);

    const packages: ToolRecordPackageTargets[] = [];
    for (const [id, found] of buckets) {
        const manifest = args.installed(id);
        packages.push({
            id,
            ...(manifest !== undefined ? { manifest: manifest as Readonly<Record<string, unknown>> } : {}),
            actions: found.actions,
            flows: found.flows,
            objects: found.objects,
        });
    }
    return { packageId, packages };
}

/**
 * The advisory of a `tool` write whose host could not read the targets: the
 * binding was not judged, so a clean verdict proves nothing about it.
 * Empty for a write bound to no package (see "When nothing is judged").
 */
export function toolRecordUnjudged(name: string, packageId: string | null | undefined): RuntimeAuthoringIssue[] {
    if (toolRecordPackageOf(packageId) === undefined) return [];
    return [{
        severity: 'warning',
        rule: TOOL_RECORD_BINDING_UNJUDGED,
        where: `tool "${name}"`,
        path: 'binding',
        message:
            `The binding of tool record '${name}' was not checked against its target: this server cannot list the `
            + 'installed actions and flows, so a binding naming an action or flow that does not exist publishes here '
            + 'and is refused only when the assistant calls the tool.',
        hint: 'Run os validate on the package that holds the record, which checks the binding against its target.',
    }];
}
