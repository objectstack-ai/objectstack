// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40481] The metadata READ paths fold a `/meta` type segment by OWN key.
 *
 * `PLURAL_TO_SINGULAR` / `SINGULAR_TO_PLURAL` are plain objects, so indexing
 * them with a segment spelled like an inherited object property
 * (`constructor`, `toString`, `__proto__`) answers a function, not
 * `undefined`. The read paths handed that function to the store as a `type`
 * filter value; the engine refuses a function comparand
 * (`normalizeFilterComparandTypes`, `@objectstack/spec/data`), and the read
 * answered 503 SERVICE_UNAVAILABLE where an unknown word (`fieldz`) answers
 * an empty list or no refusal.
 *
 * Every case reads what `fieldz` answers at the same entry point first, then
 * reads the inherited name against it.
 *
 *   entry point                                     | `fieldz`        | inherited, before | inherited, after
 *   ----------------------------------------------- | --------------- | ----------------- | ----------------
 *   `packagelessLayeredReadRefusal` (layered 1c)    | no refusal      | 503               | no refusal
 *   `getMetaItems` (`previewDrafts`)                | `items: []`     | 503               | `items: []`
 *   `getMetaItemsPerPackage` (`previewDrafts`)      | `items: []`     | 503               | `items: []`
 *   `getMetaItemsForExecution` (`previewDrafts`)    | `items: []`     | 503               | `items: []`
 *   `getMetaItemLayered` (`GET /meta/:type/:name/layers`) | same answer | 503               | same answer
 *
 * The layered door reaches the overlay lock layer
 * (`protocol-stored-row-bindings.ts`, `overlayLockLayerAt`), whose
 * other-spelling read folds by own key too.
 *
 * Harness: the real protocol over a read-only fake engine whose `find` and
 * `findOne` run the real engine's comparand verdict on `where` first, so a
 * filter the real store refuses is refused here too. It has no write verb.
 * The `constructor` and `toString` rows go red with the fix reverted. The
 * `__proto__` rows stay green there: its raw index answers `Object.prototype`,
 * an object the comparand verdict reads as an operator map, so this harness
 * cannot tell it apart; the real engine over SQLite answered 503 for it at
 * each entry point above before the fix.
 */
// `@objectstack/lint` is reached through a dynamic `import()` on the read
// paths; paid here, at collection, so no case's `testTimeout` window pays that
// first load (`scripts/check-test-source-alias.mjs`, "The source reach").
import '@objectstack/lint';
import { describe, expect, it } from 'vitest';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { normalizeFilterComparandTypes } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation } from './protocol.js';

/** The control: a word in no spelling map, no registry and no store. */
const CONTROL = 'fieldz';
/** Names every plain object inherits, the card's class. */
const INHERITED = ['constructor', 'toString', '__proto__'];
const NAME = 'probe_item';

function makeProtocol() {
    const engine: any = {
        async find(objectName: string, opts?: { where?: Record<string, unknown> }) {
            // The real engine's verdict on a filter comparand, run before any row is read.
            normalizeFilterComparandTypes(opts?.where ?? {}, `find('${objectName}')`);
            return [];
        },
        async findOne(objectName: string, opts?: { where?: Record<string, unknown> }) {
            assertEngineFindOnePredicate(objectName, opts);
            normalizeFilterComparandTypes(opts?.where ?? {}, `findOne('${objectName}')`);
            return null;
        },
        async count() { return 0; },
        async getObjectSchema() { return undefined; },
        registry: {
            listItems: () => [],
            getItem: () => undefined,
            getArtifactItem: () => undefined,
            getPackage: () => undefined,
        },
    };
    return new ObjectStackProtocolImplementation(engine, () => new Map(), undefined) as any;
}

/** What an entry point answers: its value, or the refusal's ADR-0112 `code` and `status`. */
async function answerOf(read: () => Promise<unknown>): Promise<{ value?: unknown; code?: unknown; status?: unknown }> {
    try {
        return { value: await read() };
    } catch (error) {
        return { code: (error as { code?: unknown }).code, status: (error as { status?: unknown }).status };
    }
}

describe('[#40481] the read paths answer an inherited type name as they answer `fieldz`', () => {
    it.each(INHERITED)('packagelessLayeredReadRefusal({ type: %s }) refuses nothing, as for `fieldz`', async (type) => {
        const protocol = makeProtocol();
        const control = await answerOf(() => protocol.packagelessLayeredReadRefusal({ type: CONTROL, name: NAME }));
        expect(control).toEqual({ value: undefined });

        expect(await answerOf(() => protocol.packagelessLayeredReadRefusal({ type, name: NAME }))).toEqual(control);
    });

    it.each(INHERITED)('getMetaItemLayered({ type: %s }) answers what it answers for `fieldz`', async (type) => {
        const protocol = makeProtocol();
        const control = await answerOf(() => protocol.getMetaItemLayered({ type: CONTROL, name: NAME }));
        expect(control.code).toBeUndefined();
        expect((control.value as { type?: unknown }).type).toBe(CONTROL);

        // The answer echoes the request's `type`; every other field is the control's.
        const answer = await answerOf(() => protocol.getMetaItemLayered({ type, name: NAME }));
        expect(answer.code).toBeUndefined();
        expect(answer.value).toEqual({ ...(control.value as object), type });
    });

    for (const method of ['getMetaItems', 'getMetaItemsPerPackage', 'getMetaItemsForExecution'] as const) {
        it.each(INHERITED)(`${method}({ type: %s, previewDrafts }) lists nothing, as for \`fieldz\``, async (type) => {
            const protocol = makeProtocol();
            const control = await answerOf(() => protocol[method]({ type: CONTROL, previewDrafts: true }));
            expect(control.code).toBeUndefined();
            expect((control.value as { items?: unknown[] }).items).toEqual([]);

            const answer = await answerOf(() => protocol[method]({ type, previewDrafts: true }));
            expect(answer.code).toBeUndefined();
            expect((answer.value as { items?: unknown[] }).items).toEqual([]);
        });
    }
});
