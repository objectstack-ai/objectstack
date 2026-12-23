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
 *  - Whether items of one request agree with each other. Each is judged
 *    against what is stored now.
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
 */

import { canonicalMetaType, type ObjectStackProtocolImplementation } from './protocol.js';
import { protocolHost, type ProtocolHost } from './protocol-host.js';
import { ProtocolSaveFacet } from './protocol-save.js';

/** The request the save door takes, item included. */
export type JudgedMetaItemSave = Parameters<ObjectStackProtocolImplementation['saveMetaItem']>[0];

/** What the save door would answer. */
export type MetaItemSaveVerdict =
    | { readonly accepted: true }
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

/** What the run threw, as the verdict: the judge's own stop is the acceptance, and anything else is handed over whole. */
async function verdictOf(
    host: Pick<ProtocolHost, 'unknownGrantObjectSaveRefusal'>,
    type: string,
    request: JudgedMetaItemSave,
    error: unknown,
): Promise<MetaItemSaveVerdict> {
    if (error instanceof SaveReachedItsWrite) return { accepted: true };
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

/**
 * The verdict `protocol.saveMetaItem(request)` would answer, with nothing
 * written. `request` is not changed: the save writes into its item, so the
 * judge hands it a copy.
 *
 * ⚠️ A type with a credential channel (`flow`) is not judged here: that
 * channel stores the item's credentials before the write. Asking for one is
 * a caller's mistake and throws.
 */
export async function judgeMetaItemSave(
    protocol: ObjectStackProtocolImplementation,
    request: JudgedMetaItemSave,
): Promise<MetaItemSaveVerdict> {
    const host = protocolHost(protocol);
    const type = canonicalMetaType(request.type);
    if (host.credentialChannelFor(type) !== undefined) {
        throw new Error(`judgeMetaItemSave: '${type}' has a credential channel, whose store runs before the write, so a save of it `
            + 'cannot be judged without writing.');
    }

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
    }) as ObjectStackProtocolImplementation;
    const judged = { ...request, item: structuredClone(request.item) };

    try {
        // The facet, never `judging.saveMetaItem`: a `saveMetaItem` replaced
        // on the instance may be bound to the real one, and would write.
        await ProtocolSaveFacet.saveMetaItem(protocolHost(judging), judged);
    } catch (error) {
        return verdictOf(host, type, request, error);
    }
    throw new Error(`judgeMetaItemSave: the save of ${type} '${request.name}' ended without reaching the repository's write.`);
}
