// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47369] The `clearedReferences` served beside an `object` item: the fields
 * of other objects a delete of one of its records empties, filtered for the
 * caller, so a delete confirmation can say what the delete unlinks.
 *
 * ## Why it is added here and not by the protocol
 *
 * `cascadeDeleteObjects` beside it names objects, and the protocol serves it to
 * everyone. This list has to name FIELDS of other objects, and a field name is
 * exactly what an object's ADR-0106 mask withholds. So no protocol method
 * serves it: the engine's whole list is read here
 * ({@link ClearedReferencesSources.resolveClearedReferences}), filtered here,
 * and only then put on an answer. A door that does not run this has nothing to
 * leak.
 *
 * Called by the two places an object item is answered: the item chain
 * (`createMetaItemAnswer`: the uncached read, the app bundle and the runtime
 * dispatcher) and the cached arm of `GET /meta/object/:name`, which folds the
 * filtered list into its ETag. ⛔ What is remembered between requests is a
 * validator keyed by the caller, never this list.
 */

import {
    ObjectSchemaMaskEvaluationError,
    objectFieldVisibilityFingerprint,
    type ObjectSchemaMaskPosture,
} from '@objectstack/metadata-core';
import type { GetMetaItemResponse } from '@objectstack/spec/api';
import { canonicalMetaUrlType } from '@objectstack/spec/shared';
import { logWarn } from './log.js';

/** One reference a delete clears: `field` of `object`. */
export type ClearedReference = NonNullable<GetMetaItemResponse['clearedReferences']>[number];

/** What the filter reads, supplied by the transport. */
export interface ClearedReferencesSources {
    /**
     * The request's data engine's own answer (`IObjectQLEngine.getClearedReferences`),
     * UNFILTERED; `undefined` when no engine answers it. ⛔ Never served as is.
     * Optional: a transport outside this package that supplies none serves no
     * list, which is a composition and not a fault, so nothing is logged.
     */
    resolveClearedReferences?(objectName: string): Promise<readonly ClearedReference[] | undefined>;
    /** This request's object-schema masker, asked about each object that holds a reference. */
    resolveObjectMasker(): Promise<(objectName: string) => Promise<ObjectSchemaMaskPosture>>;
}

/**
 * Which fields of one object this caller may be told about. `undefined` when
 * their field visibility could not be determined, which serves no list at all.
 *
 * A caller exempt from the DEFINITION's mask is still asked for their own
 * field permission ([#22250]): this list says what the caller's delete does to
 * data, a runtime projection beside the schema, not the schema.
 */
async function namesFieldTo(posture: ObjectSchemaMaskPosture): Promise<((field: string) => boolean) | undefined> {
    switch (posture.kind) {
        case 'hidden': return () => false;
        case 'undetermined': return undefined;
        case 'project': return (field) => posture.readable.has(field);
        case 'passthrough': {
            const runtime = await posture.runtime?.();
            return runtime?.kind === 'project' ? (field) => runtime.readable.has(field) : () => true;
        }
    }
}

/**
 * The references a delete of `objectName` clears, as this caller may be told
 * them, or `undefined` to serve no key.
 *
 * A reference held in an object or a field the caller may not read is left
 * out, and nothing says that one was. When one object's visibility cannot be
 * evaluated the whole list is withheld, never served short: a shorter list
 * would read as a complete answer. That is no fault of the object read itself,
 * which goes on without the key.
 */
export async function clearedReferencesForCaller(
    sources: ClearedReferencesSources,
    objectName: string,
): Promise<ClearedReference[] | undefined> {
    if (!sources.resolveClearedReferences) return undefined;
    let references: readonly ClearedReference[] | undefined;
    try {
        references = await sources.resolveClearedReferences(objectName);
    } catch (error) {
        logWarn('[meta] the references a delete clears could not be read; the object is served without them', {
            object: objectName, error: String(error),
        });
        return undefined;
    }
    if (!Array.isArray(references)) return undefined;
    if (references.length === 0) return [];
    const masker = await sources.resolveObjectMasker();
    // One question per object, however many of its fields point here.
    const names = new Map<string, (field: string) => boolean>();
    for (const holder of new Set(references.map((reference) => reference.object))) {
        let named: ((field: string) => boolean) | undefined;
        try {
            named = await namesFieldTo(await masker(holder));
        } catch (error) {
            if (!(error instanceof ObjectSchemaMaskEvaluationError)) throw error;
            named = undefined;
        }
        if (named === undefined) {
            logWarn('[ADR-0106] field visibility undetermined for an object that references this one; the object is served without the references its delete clears', {
                object: objectName, holder,
            });
            return undefined;
        }
        names.set(holder, named);
    }
    return references
        .filter((reference) => names.get(reference.object)!(reference.field))
        .map(({ object, field }) => ({ object, field }));
}

/**
 * The item chain's step: `served` with the list beside it. It is asked only
 * where the store's `envelope` carries `cascadeDeleteObjects`, the delete's
 * other half, so both are served on the same reads (an active `object` read an
 * engine answered) and both are absent on a draft.
 */
export async function withClearedReferences(
    sources: ClearedReferencesSources,
    request: { readonly metaType: string; readonly name: string },
    envelope: Readonly<Record<string, any>> | null | undefined,
    served: unknown,
): Promise<unknown> {
    if (canonicalMetaUrlType(request.metaType) !== 'object' || envelope?.cascadeDeleteObjects === undefined) return served;
    if (!served || typeof served !== 'object') return served;
    const clearedReferences = await clearedReferencesForCaller(sources, request.name);
    return clearedReferences === undefined ? served : { ...served, clearedReferences };
}

/**
 * The list's ETag dimension on the cached arm, hashed as served: two callers
 * served different lists hold different validators, and a relation registered
 * later moves it. Absent folds nothing.
 */
export function clearedReferencesFingerprint(references: readonly ClearedReference[] | undefined): string {
    return references === undefined ? '' : objectFieldVisibilityFingerprint([JSON.stringify(references)]);
}
