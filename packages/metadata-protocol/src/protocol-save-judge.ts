// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42515] What the save door would answer for one item, asked without
 * writing it: the question a door that writes several items asks of every
 * one of them before it writes the first.
 *
 * ## The judge is the save door
 *
 * {@link judgeMetaItemSave} runs the body `saveMetaItem` runs
 * (`ProtocolSaveFacet`), on the same protocol, over a repository whose `put`
 * stops the run. Every refusal of that body comes before its `repo.put`, so
 * the verdict is the save's own: same status, code and sentence, and a
 * refusal added to the save later is judged here with no line added.
 * ⛔ Never a list of the save's checks: the restore doors keep one
 * (`refuseRestoredBodyTheSaveDoorRefuses`) for what a restore owes, and it
 * passes the held-name rule, the schema and the package gates, among others.
 *
 * ## What it does not answer
 *
 *  - What `repo.put` itself refuses: a store failure, or a row another writer
 *    stored since. A clean verdict is not a promise, so a caller still
 *    answers for a write that fails after it.
 *  - Whether two items of one request conflict with each other (two default
 *    record pages for one object, two forms on one public address). Each is
 *    judged against what is stored now, and the write of the second one
 *    answers.
 *
 * ## Items that need each other
 *
 * [#44074] A caller that writes several items states the ones it writes
 * BEFORE the judged one (`earlier`), and the judge counts them as there: a
 * view of a field the same file adds is not refused for the field. They reach
 * the save's own reference checks through the seams a package publish hands
 * its batch through (the authoring gate's `pending`, the object and
 * datasource names, the seed's objects). ⛔ Only the earlier ones: an item
 * that names one written after it is refused by its save, and so here, unless
 * the request states it to both (`plannedObjectNames`, `plannedDatasets`).
 *
 * A check that has no such seam and reads only what is live now would refuse
 * an item for a state the earlier items change, so its refusal is not
 * reported: the item is `leftToWrite`, and its write judges it. Those are:
 *  - an extension of an object the request itself writes;
 *  - the one default record page of an object and the one form of a public
 *    address (a request may take the flag or the address from one of its
 *    items and give it to a later one);
 *  - the names a view container expands;
 *  - a permission set the agent ceiling refuses for the accounts that hold it
 *    through a position, when the request writes a position first: it may no
 *    longer name the set;
 *  - a position whose name assignments still carry, when the request first
 *    writes the position that takes them over (`renamedFrom`);
 *  - a permission set whose name must have one holder because an audience
 *    position names it, when the request writes such a position first.
 *
 * ⛔ A refusal added to the save that reads a registry, the store or a service
 * is told the earlier items here, or left to the write. A check that reads
 * only the item, its own row or its package needs neither: a request writes
 * each item once, and into one package.
 *
 * ## What it leaves behind
 *
 * No item: no row in `sys_metadata` or its history, and nothing in the
 * registry. Like any save, the run first makes sure of the table's indexes
 * (`ensureOverlayIndex`), and on a host that has not hydrated that fills the
 * bundle-member column of rows stored before it existed; both run once per
 * protocol, on the protocol itself. A refusal leaves
 * the one `denied` row in the audit trail a refused save leaves
 * (`protocol-refusal-audit.ts`): the attempt was made, and was refused.
 * ⛔ No credential: a type with a write-only credential channel (`flow`) is
 * judged with the channel's reads (which secrets it holds) and never its
 * `store`.
 */

import { isFederatedObject } from '@objectstack/core';
import { AUDIENCE_ANCHOR_POSITIONS } from '@objectstack/spec/identity';
import { canonicalMetaType, type ObjectStackProtocolImplementation } from './protocol.js';
import type { MetadataCredentialChannel } from './protocol-authoring-channel.js';
import { otherPackagesExtensionsOf } from './protocol-authoring-gate.js';
import { FORM_ADDRESS_TAKEN } from './protocol-form-writes.js';
import { protocolHost, type ProtocolHost } from './protocol-host.js';
import { ProtocolSaveFacet } from './protocol-save.js';
import { externalBindingDatasourceDefinition, externalBindingSaveRefusal, objectsBoundExternallyTo } from './protocol-save-door-refusals.js';
import { CLOSURE_CONTEXT_KEY_BY_TYPE, type RuntimePendingDeclarations, type RuntimePendingDrafts } from './runtime-authoring-gate.js';

/** The request the save door takes, item included. */
export type JudgedMetaItemSave = Parameters<ObjectStackProtocolImplementation['saveMetaItem']>[0];

/** [#44074] An item the caller writes before the judged one, in the same request. */
export interface EarlierMetaItem {
    readonly type: string;
    readonly name: string;
    readonly item: unknown;
}

/** What the save door would answer. */
export type MetaItemSaveVerdict =
    | {
        readonly accepted: true;
        /**
         * [#44074] Nothing refused the item, but not everything was judged:
         * a check that reads only what is live now cannot see the items
         * written before this one, so the write itself answers.
         */
        readonly leftToWrite?: true;
    }
    | {
        readonly accepted: false;
        /** What the save threw, unchanged: a refusal, or the failure of a read the judgement needed. */
        readonly error: unknown;
        /**
         * Every object a `permission` item grants on that this environment
         * does not know, in the item's order. The whole list whatever `error`
         * is about, so that an author corrects the item once. Empty for any
         * other type, and when `error` is not a refusal.
         */
        readonly missingGrantObjects: readonly string[];
        /**
         * `error` is the save's refusal of the grants on those objects, and
         * says nothing else. `false` when the save refused the item for
         * another reason, a malformed grant on one of those objects included.
         * Both this and `missingGrantObjects` are for a publish-mode save that
         * names its package. A draft save also counts object drafts as known,
         * and resolves the package it lands in when it names none, so for one
         * the list may differ from what the save refused; this is then `false`.
         */
        readonly missingGrantObjectsAlone: boolean;
    };

/** Thrown by the judge's `put`: the save reached its write, so nothing refused it. */
class SaveReachedItsWrite extends Error {}

const GRANT_PATH = 'objects.';

/** `error` declares a client status, as every refusal of the save door does. */
function isRefusal(error: unknown): boolean {
    const declared = error as { status?: unknown; statusCode?: unknown } | null | undefined;
    const status = typeof declared?.status === 'number' ? declared.status : declared?.statusCode;
    return typeof status === 'number' && status >= 400 && status < 500;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

type EarlierOfType = (type: string) => EarlierMetaItem[];

/** The `extend` contributions an object is served with, by any package: what its own row does not carry. */
function servedExtensionsOf(host: Pick<ProtocolHost, 'engine'>, object: string): Array<{ extend: string; fields?: unknown }> {
    // No package is left out: the pair's own contribution is laid over too.
    return otherPackagesExtensionsOf(host.engine?.registry, object, '')
        .map((contribution) => ({ extend: object, fields: contribution.fields }));
}

/**
 * An earlier `object_extension` as the authoring gate folds it: the gate folds
 * `fields` only, so each field its `fieldPatches` adjusts is stated whole, the
 * served field with the patch on it.
 */
function foldableExtension(host: Pick<ProtocolHost, 'engine'>, item: unknown): unknown {
    if (!isRecord(item) || !isRecord(item.fieldPatches) || typeof item.extend !== 'string') return item;
    const served = (host.engine?.registry as { getObject?(name: string): unknown } | undefined)?.getObject?.(item.extend);
    const fields = isRecord(served) && isRecord(served.fields) ? served.fields : {};
    const patched = Object.entries(item.fieldPatches)
        .filter(([name, patch]) => isRecord(fields[name]) && isRecord(patch))
        .map(([name, patch]) => [name, { ...(fields[name] as object), ...(patch as object) }]);
    return { ...item, fields: { ...Object.fromEntries(patched), ...(isRecord(item.fields) ? item.fields : {}) } };
}

/** An object with the fields of `extensions` on it. */
function withFields(object: unknown, extensions: readonly unknown[]): unknown {
    if (!isRecord(object)) return object;
    const fields = [object, ...extensions].map((part) => (isRecord(part) && isRecord(part.fields) ? part.fields : {}));
    return { ...object, fields: Object.assign({}, ...fields) };
}

/** Every object the earlier items write or extend, with the fields it will have. */
function objectsAsWritten(host: Pick<ProtocolHost, 'engine'>, ofType: EarlierOfType): unknown[] {
    const registry = host.engine?.registry as { getObject?(name: string): unknown } | undefined;
    const written = new Map(ofType('object').map((entry) => [entry.name, entry.item]));
    const extensions = ofType('object_extension');
    return [...new Set([...written.keys(), ...extensions.map((entry) => entry.name)])].map((name) => {
        const added = extensions.filter((entry) => entry.name === name).map((entry) => entry.item);
        return written.has(name)
            ? withFields(written.get(name), [...servedExtensionsOf(host, name), ...added])
            : withFields(registry?.getObject?.(name), added);
    }).filter(isRecord);
}

/** The earlier items as the authoring gate takes a batch's ({@link RuntimePendingDeclarations}). */
function pendingOf(host: Pick<ProtocolHost, 'engine'>, ofType: EarlierOfType): RuntimePendingDeclarations {
    const pending: { [K in keyof RuntimePendingDrafts]?: unknown[] } = {};
    for (const [type, key] of Object.entries(CLOSURE_CONTEXT_KEY_BY_TYPE) as Array<[string, keyof RuntimePendingDrafts]>) {
        const items = ofType(type).map((entry) => (type === 'object_extension' ? foldableExtension(host, entry.item) : entry.item));
        // A pending object takes the served one's place, so the fields other
        // extensions add to it are stated beside it, under the file's own.
        const kept = type === 'object_extension' ? ofType('object').flatMap((entry) => servedExtensionsOf(host, entry.name)) : [];
        if (items.length + kept.length > 0) pending[key] = [...kept, ...items];
    }
    return pending;
}

/** `object`, or an object it reaches over its references, is one an earlier item writes. */
function readsWritten(engine: ProtocolHost['engine'], object: string, written: ReadonlySet<string>): boolean {
    const registry = engine?.registry as { getObject?(name: string): unknown } | undefined;
    const seen = new Set<string>();
    const queue = [object];
    for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
        if (seen.has(name)) continue;
        seen.add(name);
        if (written.has(name)) return true;
        const served = registry?.getObject?.(name);
        for (const field of Object.values(isRecord(served) && isRecord(served.fields) ? served.fields : {})) {
            if (isRecord(field) && typeof field.reference === 'string') queue.push(field.reference);
        }
    }
    return false;
}

/**
 * The engine a row rule is judged on. An object the request writes is not
 * asked about here: the write asks it, on the object as the earlier items left
 * it.
 */
function engineWithoutWritten(engine: ProtocolHost['engine'], written: ReadonlySet<string>): ProtocolHost['engine'] {
    return new Proxy(engine as object, {
        get(target, key) {
            const member = Reflect.get(target, key, target) as unknown;
            if (typeof member !== 'function') return member;
            if (key !== 'judgeFilter') return member.bind(target);
            return (object: string, ...rest: unknown[]) => (readsWritten(engine, object, written)
                ? { ok: true }
                : (member as (...args: unknown[]) => unknown).call(target, object, ...rest));
        },
    }) as ProtocolHost['engine'];
}

/**
 * The save's checks of the rows and names around the item, each told the
 * earlier items: a reference check the way a package publish tells it its
 * batch, the skill text cap through the list it reads. A check with no way to
 * be told answers nothing about a state the earlier items change, and says so
 * through `leave`.
 */
function earlierOverrides(
    protocol: ObjectStackProtocolImplementation,
    host: ProtocolHost,
    ofType: EarlierOfType,
    leave: () => undefined,
): PropertyDescriptorMap {
    const names = (type: string) => new Set(ofType(type).map((entry) => entry.name));
    const objects = names('object');
    const datasources = names('datasource');
    const positions = names('position');
    const pages = names('page');
    const skills = names('skill');
    const written = new Set([...objects, ...names('object_extension')]);
    const pending = pendingOf(host, ofType);
    const gate = written.size === 0
        ? host
        : protocolHost(Object.create(protocol, { engine: { value: engineWithoutWritten(host.engine, written) } }) as ObjectStackProtocolImplementation);
    const asks = <K extends keyof ProtocolHost>(value: ProtocolHost[K]): PropertyDescriptor => ({ value });
    return {
        assertRuntimeAuthoringRules: asks<'assertRuntimeAuthoringRules'>((evt) => gate.assertRuntimeAuthoringRules({
            // [#46730, #48282] What the request states that it writes: each list is the whole step's, and stands in place of the earlier items'.
            ...evt, pending: {
                ...pending,
                ...(evt.pending?.objectNames !== undefined ? { objectNames: evt.pending.objectNames } : {}),
                ...(evt.pending?.datasets !== undefined ? { datasets: evt.pending.datasets } : {}),
            },
        })),
        unknownDatasourceSaveRefusal: asks<'unknownDatasourceSaveRefusal'>((type, item, name, _pending, face) =>
            host.unknownDatasourceSaveRefusal(type, item, name, datasources, face)),
        unknownGrantObjectSaveRefusal: asks<'unknownGrantObjectSaveRefusal'>((type, item, name, _pending, ...rest) =>
            host.unknownGrantObjectSaveRefusal(type, item, name, objects, ...rest)),
        seedExternalIdSaveRefusal: asks<'seedExternalIdSaveRefusal'>((type, item, name, _pending, ...rest) =>
            host.seedExternalIdSaveRefusal(type, item, name, objectsAsWritten(host, ofType), ...rest)),
        summaryReadSaveRefusal: asks<'summaryReadSaveRefusal'>((type, item, name, pending, face) =>
            host.summaryReadSaveRefusal(type, item, name, [...objectsAsWritten(host, ofType), ...(Array.isArray(pending) ? pending : [])], face)),
        // [ADR-0015 §4.2] The binding and the datasource it names, each as the request writes it.
        ...(datasources.size > 0 || objects.size > 0 ? {
            externalBindingSaveRefusal: asks<'externalBindingSaveRefusal'>((...args) => externalBindingSaveRefusal.call({
                externalBindingDatasourceDefinition: async (name) => {
                    const written = ofType('datasource').find((entry) => entry.name === name);
                    return written ? written.item as { schemaMode?: unknown } : externalBindingDatasourceDefinition.call(host, name);
                },
                objectsBoundExternallyTo: async (datasource) => [
                    ...(await objectsBoundExternallyTo.call(host, datasource)).filter((bound) => !objects.has(bound.name)),
                    ...ofType('object').flatMap(({ name, item }) => (isRecord(item) && item.datasource === datasource && isFederatedObject(item)
                        ? [{ name, external: item.external }] : [])),
                ],
            }, ...args)),
        } : {}),
        ...(positions.size > 0 ? {
            runAuthoringGate: asks<'runAuthoringGate'>(async (evt) => {
                try {
                    await host.runAuthoringGate(evt);
                } catch (error) {
                    // The refusal of the holders alone: any other says nothing about a position.
                    if (canonicalMetaType(evt.type) !== 'permission' || (error as { code?: unknown } | null)?.code !== 'VALIDATION_FAILED') throw error;
                    leave();
                }
            }),
            permissionSetNameCollisionRefusal: asks<'permissionSetNameCollisionRefusal'>(async (...args) => {
                const refusal = await host.permissionSetNameCollisionRefusal(...args);
                return refusal && (AUDIENCE_ANCHOR_POSITIONS as readonly string[]).some((name) => positions.has(name)) ? leave() : refusal;
            }),
        } : {}),
        ...(skills.size > 0 ? {
            getMetaItems: asks<'getMetaItems'>(async (request) => {
                const listed = await host.getMetaItems(request);
                if (canonicalMetaType(request.type) !== 'skill') return listed;
                const kept = (listed.items as Array<{ name?: unknown }>).filter((skill) => !skills.has(String(skill?.name)));
                const laid = ofType('skill').map((entry) => ({ ...(entry.item as object), name: entry.name }));
                return { ...listed, items: [...kept, ...laid] };
            }),
        } : {}),
        ...(pages.size > 0 ? {
            defaultRecordPageSaveRefusal: asks<'defaultRecordPageSaveRefusal'>(async (...args) => {
                const refusal = await host.defaultRecordPageSaveRefusal(...args);
                const holders = (refusal as { holders?: ReadonlyArray<{ page: string }> } | undefined)?.holders;
                return holders?.every((holder) => pages.has(holder.page)) ? leave() : refusal;
            }),
        } : {}),
        ...(names('view').size > 0 ? {
            viewContainerNameCollisionRefusal: asks<'viewContainerNameCollisionRefusal'>(async (...args) =>
                ((await host.viewContainerNameCollisionRefusal(...args)) ? leave() : undefined)),
        } : {}),
    };
}

/** `error` is the refusal of a public form address another form holds, and an earlier item of the request writes that form. */
function addressHeldByEarlier(error: unknown, ofType: EarlierOfType): boolean {
    const { code, holder } = error as { code?: unknown; holder?: { name?: unknown } };
    return code === FORM_ADDRESS_TAKEN && [...ofType('form'), ...ofType('view')].some((entry) => entry.name === holder?.name);
}

/** `error` refuses a position for the assignments that carry its name, and an earlier position of the request takes them over. */
function holdersTakenByEarlier(error: unknown, type: string, name: string, ofType: EarlierOfType): boolean {
    return type === 'position' && (error as { code?: unknown } | null)?.code === 'RESOURCE_CONFLICT'
        && ofType('position').some(({ item }) => isRecord(item) && Array.isArray(item.renamedFrom) && item.renamedFrom.includes(name));
}

/** What the run threw, as the verdict of a save that did not reach its write, handed over whole. */
async function verdictOf(
    host: Pick<ProtocolHost, 'unknownGrantObjectSaveRefusal'>,
    type: string,
    request: JudgedMetaItemSave,
    error: unknown,
    earlier: { ofType: EarlierOfType; left: boolean },
): Promise<MetaItemSaveVerdict> {
    if (error instanceof SaveReachedItsWrite) return earlier.left ? { accepted: true, leftToWrite: true } : { accepted: true };
    if (addressHeldByEarlier(error, earlier.ofType) || holdersTakenByEarlier(error, type, request.name, earlier.ofType)) return { accepted: true, leftToWrite: true };
    if (!isRefusal(error) || type !== 'permission') {
        return { accepted: false, error, missingGrantObjects: [], missingGrantObjectsAlone: false };
    }
    const grants = await host.unknownGrantObjectSaveRefusal(
        type, request.item, request.name, undefined, request.writeFace, undefined,
        request.inheritedGrantObjects, request.packageId,
    );
    return {
        accepted: false,
        error,
        missingGrantObjects: (grants?.issues ?? [])
            .filter((issue) => issue.path.startsWith(GRANT_PATH))
            .map((issue) => issue.path.slice(GRANT_PATH.length)),
        // The same gate over the same item: the save threw this refusal, or
        // one of another gate, which may name the same paths.
        missingGrantObjectsAlone: grants !== undefined && (error as { message?: unknown }).message === grants.message,
    };
}

/** The channel with its `store` answering the body as it came: the judge reads which secrets are held, and stores none. */
function withoutStore(channel: MetadataCredentialChannel): MetadataCredentialChannel {
    return {
        store: async ({ body }) => body,
        heldPaths: (args) => channel.heldPaths(args),
        strip: (body) => channel.strip(body),
    };
}

/**
 * The verdict `protocol.saveMetaItem(request)` would answer, with nothing
 * written. `request` is not changed: the save writes into its item, so the
 * judge hands it a copy.
 *
 * [#44074] `earlier`: the items the caller writes before this one in the same
 * request, in any order ("Items that need each other", above). ⛔ Never one
 * it writes after.
 *
 * What a flow's credential channel would refuse to store (no crypto provider)
 * is the write's to answer: the judge stores nothing to find it out.
 */
export async function judgeMetaItemSave(
    protocol: ObjectStackProtocolImplementation,
    request: JudgedMetaItemSave,
    earlier: readonly EarlierMetaItem[] = [],
): Promise<MetaItemSaveVerdict> {
    const host = protocolHost(protocol);
    const type = canonicalMetaType(request.type);
    const ofType: EarlierOfType = (wanted) => earlier.filter((entry) => canonicalMetaType(entry.type) === wanted);
    if (type === 'object_extension' && ofType('object').some((entry) => entry.name === request.name)) {
        return { accepted: true, leftToWrite: true };
    }

    let left = false;
    // The same protocol, its state and its overrides included, with its
    // repository replaced: whatever the save reaches through the instance reads
    // the real repository, and no path from it reaches the real `put`.
    const judging = Object.create(protocol, {
        getOverlayRepo: {
            value: () => {
                const repo = host.getOverlayRepo();
                return new Proxy(repo, {
                    get(target, key) {
                        if (key === 'put') return async () => { throw new SaveReachedItsWrite(); };
                        const member = Reflect.get(target, key, target) as unknown;
                        return typeof member === 'function' ? member.bind(target) : member;
                    },
                });
            },
        },
        // On the real one, so that its run-once state is set there and the
        // next judged item does not repeat it.
        ensureOverlayIndex: { value: () => host.ensureOverlayIndex() },
        credentialChannelFor: {
            value: (of: string) => {
                const channel = host.credentialChannelFor(of);
                return channel && withoutStore(channel);
            },
        },
        ...(earlier.length > 0 ? earlierOverrides(protocol, host, ofType, () => { left = true; return undefined; }) : {}),
    }) as ObjectStackProtocolImplementation;
    const judged = { ...request, item: structuredClone(request.item) };

    try {
        // The facet, never `judging.saveMetaItem`: a `saveMetaItem` replaced
        // on the instance may be bound to the real one, and would write.
        await ProtocolSaveFacet.saveMetaItem(protocolHost(judging), judged);
    } catch (error) {
        return verdictOf(protocolHost(judging), type, request, error, { ofType, left });
    }
    throw new Error(`judgeMetaItemSave: the save of ${type} '${request.name}' ended without reaching the repository's write.`);
}
