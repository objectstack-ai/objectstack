// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47696] Step 1c-flows of `POST /api/v1/marketplace/install-local`
 * (`MarketplaceInstallLocalPlugin.handleInstall`), on a managed install (a
 * customization pair's is not one: its items go through the save door): every
 * flow the install would register is judged by the automation engine's own
 * registration (`AutomationEngine.judgePackagedFlow`), and a flow it would
 * refuse refuses the package. Before, the install answered 200 and hot-loaded,
 * the engine refused the flow with one line in the log, and running the flow
 * answered 404. By ruling 8283614237 that stays so for a package that is
 * installed already: this step is the install's alone, never a start's, a
 * rehydrate's or an enable's.
 *
 * ⛔ No rule of its own. A flow that registers and works once an administrator
 * has set something up (a secret, a connector, another package) is not refused,
 * because the registration does not refuse it. Without an automation service,
 * or with one that predates the judge, nothing is judged.
 *
 * WHICH flows is the registration's answer (`registerMetadataCollections`,
 * `@objectstack/objectql`): the `flows` of each package body and of its nested
 * `plugins[]`, and the top-level flows of a multi-package artifact no body
 * declares (`unclaimedTopLevel`). Of two flows of one name in one package the
 * registry holds the last, so the last is judged. Each is judged as the engine
 * is handed it: see {@link asRegistered}. WHICH objects a flow's values are typed with
 * is the answer after the install: see {@link installedObjectFields}.
 *
 * The caller hands in the body CONVERTED forward (ADR-0087 D2), the one that
 * registers. It reads what it is handed and writes nothing.
 */

import { artifactPackageId } from '@objectstack/core';
import { unclaimedTopLevel } from '@objectstack/metadata';
import { applyInjectedSystemColumns } from '@objectstack/metadata-core';
import { extractProtection, stripReadDecorations } from '@objectstack/spec/kernel';
import { applyProtection } from '@objectstack/spec/shared';
import { deliveredObjects, flat, type ExternalScopeInstallRegistry } from './marketplace-install-local-external-scope.js';

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const arrayOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** What this step asks of the `automation` service. */
export interface FlowRegistrationJudge {
    /** `AutomationEngine.judgePackagedFlow`: throws what registering the flow would throw, and registers nothing. */
    judgePackagedFlow?(name: string, definition: unknown, objectFields?: (objectName: string) => unknown): unknown;
}

/** One finding of the flow schema, its `path` from the flow's root. */
export interface FlowInstallIssue {
    readonly path: string;
    readonly message: string;
}

/** One flow the engine would not register. */
export interface FlowInstallRefusal {
    readonly flow: string;
    /** Where it sits in the posted artifact, e.g. `flows[0].nodes.1.config.body.source`, or `flows[0]` where the engine names the place in its message. */
    readonly path: string;
    /** `flow 'NAME' cannot be registered: REASON`, the reason in the engine's words. */
    readonly message: string;
    /** Every finding, when it is the flow schema that refuses. */
    readonly issues?: readonly FlowInstallIssue[];
    /** The package the flow belongs to, on a multi-package artifact only. */
    readonly packageId?: string;
}

interface DeliveredFlow {
    readonly flow: unknown;
    readonly name: string;
    readonly path: string;
    readonly packageId?: string;
}

/** The package a flow registers under: its id, and the version as its body states it. */
interface FlowOwner {
    readonly id: string | undefined;
    readonly version: unknown;
}

/**
 * A flow as the engine is handed it at its registration. Between the package
 * body and the engine three steps change it, and the closed flow schema judges
 * what they leave, so they are taken here too, on a copy:
 *
 *  1. the registry stamps the package's id and version, and turns the
 *     `protection` block into the lock family (`stampPackage`, `registerItem`);
 *  2. the protocol's list read writes the lock family anew, as the lock that
 *     binds states it, and takes it off where none binds (`withItemLockFamily`),
 *     but leaves it on a flow marked `_draft: true`.
 *     A lock another package or a stored row holds on the name is not read;
 *  3. the automation plugin takes off the keys a metadata read adds
 *     (`readMetaItemsFromProtocol`).
 *
 * `install-local-broken-flow-47696.dogfood.test.ts` compares the outcome with
 * what the engine is handed.
 */
function asRegistered(flow: Rec, name: unknown, { id, version }: FlowOwner): Rec {
    const stamped: Rec = applyProtection({ ...flow, name }, { packageId: id, packageVersion: version as string | undefined });
    if (stamped._draft === true) return stripReadDecorations(stamped) as Rec;
    const { _lock, _lockReason, _lockDocsUrl, _lockSource, ...rest } = stamped;
    const { lock, lockReason, lockDocsUrl, lockSource } = extractProtection({ _lock, _lockReason, _lockDocsUrl, _lockSource });
    return stripReadDecorations(lock === 'none' ? rest : {
        ...rest,
        _lock: lock,
        ...(lockReason !== undefined ? { _lockReason: lockReason } : {}),
        ...(lockDocsUrl !== undefined ? { _lockDocsUrl: lockDocsUrl } : {}),
        ...(lockSource !== undefined ? { _lockSource: lockSource } : {}),
    }) as Rec;
}

/** Every flow the install would register, in the order the registration reads them. */
function deliveredFlows(artifact: Rec): DeliveredFlow[] {
    const flows = new Map<string, DeliveredFlow>();
    const push = (flow: unknown, path: string, packageId: string | undefined, owner: FlowOwner): void => {
        // `name`, else `id`: the name the registration takes. Without either it registers nothing.
        const name = isRec(flow) ? flow.name || flow.id : undefined;
        if (!name) return;
        const slot = JSON.stringify([packageId, String(name)]);
        flows.delete(slot);
        flows.set(slot, {
            flow: asRegistered(flow as Rec, name, owner), name: String(name), path,
            ...(packageId !== undefined ? { packageId } : {}),
        });
    };
    const walkBody = (body: Rec, prefixOf: (key: string) => string, packageId: string | undefined): void => {
        const owner: FlowOwner = { id: artifactPackageId(body), version: body.version };
        arrayOf(body.flows).forEach((flow, i) => push(flow, `${prefixOf('flows')}flows[${i}]`, packageId, owner));
        arrayOf(body.plugins).forEach((plugin, p) => {
            if (!isRec(plugin)) return;
            arrayOf(plugin.flows).forEach((flow, i) => push(flow, `${prefixOf('plugins')}plugins[${p}].flows[${i}]`, packageId, owner));
        });
    };

    if (!Array.isArray(artifact.packages)) {
        walkBody(flat(artifact), (key) => (artifact[key] === undefined && isRec(artifact.manifest) ? 'manifest.' : ''), undefined);
        return [...flows.values()];
    }
    artifact.packages.forEach((entry: unknown, n: number) => {
        if (!isRec(entry) || !isRec(entry.manifest)) return;
        const body = flat(entry.manifest);
        walkBody(body, () => `packages[${n}].manifest.`, artifactPackageId(body));
    });
    // An artifact the residual rule cannot read is refused by the registration.
    let residual: ReturnType<typeof unclaimedTopLevel>;
    try { residual = unclaimedTopLevel(artifact); } catch { residual = undefined; }
    for (const { type, index, item } of residual?.items ?? []) {
        if (type === 'flow') push(item, `flows[${index}]`, residual!.ownerId, { id: residual!.ownerId, version: residual!.ownerVersion });
    }
    return [...flows.values()];
}

/** An object's `fields`, a map or a list of named fields, as a map. */
function fieldMap(fields: unknown): Rec {
    if (Array.isArray(fields)) {
        return Object.fromEntries(fields.flatMap((f) => (isRec(f) && typeof f.name === 'string' ? [[f.name, f]] : [])));
    }
    return isRec(fields) ? fields : {};
}

/**
 * The `fields` each object will have once the install is done, as
 * `judgePackagedFlow` asks for them: `undefined` for an object the install does
 * not touch, `null` for one it takes away.
 *
 * Read as the registry folds an object: the environment's own body of it, else
 * the delivered one, else the installed one, with the fields of its enabled
 * extensions on top. The delivered version of a package replaces the installed
 * one whole, so a field it drops or retypes is read so. The delivered
 * extensions are folded after the installed ones, whatever their `priority`.
 * The columns the platform adds to a base layer are folded in as its
 * registration adds them (`created_at` and `updated_at` are date-times), and a
 * field the object declares wins over one of them.
 */
export function installedObjectFields(
    artifact: Rec,
    registry: ExternalScopeInstallRegistry | undefined,
): (objectName: string) => Rec | null | undefined {
    const delivered = deliveredObjects(artifact);
    return (objectName) => {
        const contributors = registry?.getObjectContributors?.(objectName) ?? [];
        const replaced = (packageId: string | undefined): boolean => packageId !== undefined && delivered.packageIds.has(packageId);
        const [own] = delivered.objects.filter(({ name }) => name === objectName).slice(-1);
        const extensions = delivered.extensions.filter(({ entry }) => entry.extend === objectName);
        if (own === undefined && extensions.length === 0 && !contributors.some((c) => replaced(c.packageId))) return undefined;

        const held = contributors.find((c) => c.ownership === 'overlay')
            ?? contributors.find((c) => c.ownership === 'own' && !replaced(c.packageId));
        const base = held !== undefined ? held.definition : own?.object;
        if (!isRec(base)) return null;
        const fields: Rec = { ...applyInjectedSystemColumns<Rec>({ ...base, name: objectName, fields: fieldMap(base.fields) }).fields as Rec };
        for (const { packageId, ownership, definition } of contributors) {
            if (ownership !== 'extend' || replaced(packageId) || registry?.isPackageDisabled?.(packageId)) continue;
            if (isRec(definition)) Object.assign(fields, fieldMap(definition.fields));
        }
        // Of several entries of one package for one object, the registry holds the last.
        const last = new Map(extensions.map(({ entry, packageId, residual }) => [packageId, { entry, residual }]));
        for (const [packageId, { entry, residual }] of last) {
            if (packageId !== undefined && registry?.isPackageDisabled?.(packageId, !residual)) continue;
            Object.assign(fields, fieldMap(entry.fields));
        }
        return fields;
    };
}

/** What the flow schema found, when it is what `thrown` carries. */
function schemaIssues(thrown: unknown): FlowInstallIssue[] {
    const issues = isRec(thrown) || thrown instanceof Error ? (thrown as { issues?: unknown }).issues : undefined;
    return arrayOf(issues).flatMap((issue) => (isRec(issue)
        ? [{ path: arrayOf(issue.path).map(String).join('.'), message: String(issue.message) }]
        : []));
}

/** Every flow of `artifact`, the CONVERTED artifact, that `automation` would not register. */
export function flowInstallRefusals(
    artifact: Rec,
    automation: FlowRegistrationJudge | undefined,
    registry: ExternalScopeInstallRegistry | undefined,
): FlowInstallRefusal[] {
    if (typeof automation?.judgePackagedFlow !== 'function') return [];
    const objectFields = installedObjectFields(artifact, registry);
    const refusals: FlowInstallRefusal[] = [];
    for (const { flow, name, path, packageId } of deliveredFlows(artifact)) {
        try {
            automation.judgePackagedFlow(name, flow, objectFields);
        } catch (err) {
            const issues = schemaIssues(err);
            const reason = issues.length > 0
                ? issues.slice(0, 3).map((i) => `${i.path || '<root>'}: ${i.message}`).join('; ')
                    + (issues.length > 3 ? ` (+${issues.length - 3} more)` : '')
                : err instanceof Error ? err.message : String(err);
            refusals.push({
                ...(packageId !== undefined ? { packageId } : {}),
                flow: name,
                path: issues[0]?.path ? `${path}.${issues[0].path}` : path,
                message: `flow '${name}' cannot be registered: ${reason}`,
                ...(issues.length > 0 ? { issues } : {}),
            });
        }
    }
    return refusals;
}

/** The `error` of the door's answer, status 422: the first refusal named, the others counted, or `undefined` for none. */
export function flowInstallRefusalError(manifestId: string, refusals: readonly FlowInstallRefusal[]) {
    const [first] = refusals;
    if (first === undefined) return undefined;
    const more = refusals.length - 1;
    return {
        code: 'INVALID_METADATA',
        message: `Package '${manifestId}' cannot be installed: ${first.message}${/[.!?]$/.test(first.message) ? '' : '.'}`
            + `${more > 0 ? ` (${more} more in \`details.refusals\`.)` : ''} Nothing was installed or written.`,
        details: {
            failedItem: { type: 'flow', name: first.flow },
            path: first.path,
            ...(first.packageId !== undefined ? { packageId: first.packageId } : {}),
            refusals,
        },
    };
}
