// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0109 amendment A9 G-f] What publishing a tool record opens to AI, said
 * in the publish verdict.
 *
 * A record in an app's `.custom` pair may bind what the base app declares,
 * including an action the base app did not expose (A9). The tool-record door
 * (`@objectstack/runtime`'s `dispatchToolRecord`) runs such a record behind the
 * asking person's confirmation (G-b), but the publish is the moment a person
 * decides to open it, so G-f has the verdict list what the publish opens: the
 * base app's actions the base keeps off the AI surface, and the base app's
 * flows (a flow declares no AI opt-in, so a base flow is never exposed). Each
 * is an advisory (`warning`): it blocks nothing, it says what changes.
 *
 * A record bound to no package is NOT judged here: the kernel refuses a
 * package-less create (ADR-0070 D1), and a save that states no `packageId`
 * is as often an update of a packaged row as a package-less one, so a finding
 * here would misreport. The door reports it at call time, by name (403,
 * "bound to no package"), on the live row.
 *
 * Read from the packages' targets the publish gate reads on a `tool` write
 * ({@link toolRecordReachOf}: registry and stored rows folded, the batch's
 * own drafts on top), the same read `validateAiToolRecords` judges the binding
 * against (ruled A′ on objectstack#40552), never from the per-write snapshot.
 * A host that cannot list reads nothing, so nothing is named here: the door
 * still judges every call at dispatch, on the live declaration, and fails
 * closed.
 */

import { isPairOf, type InstalledManifestLookup } from '@objectstack/metadata-core';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { isCustomizationPackage } from '@objectstack/spec/kernel';
import type { ToolRecordReach } from './protocol-tool-record-targets.js';

/** The advisory naming a base app's action or flow a pair's tool record opens to AI. */
export const TOOL_RECORD_OPENS_BASE_TARGET = 'tool-record-opens-base-target';

const OPENING_HINT =
    'Nothing to fix if opening it is intended. To keep it closed, unpublish the tool record or bind it to an executable of the .custom package itself.';

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {});


/**
 * The publish verdict's G-f findings for a `tool` write: what it opens of the
 * base app. Empty for every other case: a write stating no package, a record of the app's own package opens its own executables, which is
 * the author's declaration (A1), and a binding this pass cannot read is the
 * schema's to refuse.
 */
export function toolRecordPublishOpenings(args: {
    name: string;
    body: unknown;
    packageId: string | null | undefined;
    /** The packages' targets the gate read for this write; `undefined` reads nothing. */
    reach: ToolRecordReach | undefined;
    installed: InstalledManifestLookup;
}): RuntimeAuthoringIssue[] {
    const { name, body, packageId, reach, installed } = args;
    const where = `tool "${name}"`;
    if (typeof packageId !== 'string' || packageId === '' || packageId === 'sys_metadata') return [];
    if (!isCustomizationPackage(packageId)) return [];
    const binding = rec(rec(body).binding);
    const target = binding.name;
    if (typeof target !== 'string' || target === '') return [];
    const baseHolder = (holder: string | undefined): holder is string =>
        holder !== undefined && holder !== packageId && isPairOf(packageId, holder, installed);

    const packages = reach?.packages ?? [];
    if (binding.type === 'action') {
        const objectName = typeof binding.objectName === 'string' ? binding.objectName : undefined;
        const declarations: Array<{ action: Rec; holder: string }> = [];
        for (const pkg of packages) {
            for (const action of pkg.actions) {
                const a = rec(action);
                const bound = typeof a.objectName === 'string' && a.objectName !== '' ? a.objectName : undefined;
                if (a.name === target && bound === objectName) declarations.push({ action: a, holder: pkg.id });
            }
        }
        const opened = declarations.find((d) => baseHolder(d.holder) && rec(d.action.ai).exposed !== true);
        if (!opened) return [];
        const label = objectName !== undefined ? `action '${target}' on '${objectName}'` : `top-level action '${target}'`;
        return [{
            severity: 'warning',
            rule: TOOL_RECORD_OPENS_BASE_TARGET,
            where,
            path: 'binding',
            message:
                `Publishing tool record '${name}' opens the base app's ${label} (package '${opened.holder}') to the in-product assistant; `
                + 'the base app does not expose it to AI, so every call waits for the asking person\'s confirmation and an AI service account cannot use it.',
            hint: OPENING_HINT,
        }];
    }
    if (binding.type === 'flow') {
        const holder = packages
            .filter((pkg) => pkg.flows.some((flow) => rec(flow).name === target))
            .map((pkg) => pkg.id)
            .find(baseHolder);
        if (holder === undefined) return [];
        return [{
            severity: 'warning',
            rule: TOOL_RECORD_OPENS_BASE_TARGET,
            where,
            path: 'binding',
            message:
                `Publishing tool record '${name}' opens the base app's flow '${target}' (package '${holder}') to the in-product assistant; `
                + 'every call waits for the asking person\'s confirmation and an AI service account cannot use it.',
            hint: OPENING_HINT,
        }];
    }
    return [];
}
