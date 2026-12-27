// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `resolveArtifactCollections` — ADR-0130 D4 / option B (#15005).
 *
 * The acceptance pin for the reader program
 * (`packages/cli/test/option-b-reader-acceptance.pin.test.ts`) measures whether
 * the SUBSYSTEMS see their collections. These tests pin the resolution itself,
 * on the four properties that pin cannot separate because a real boot exercises
 * them together:
 *
 *   1. the additive shape the platform emits TODAY comes back UNCHANGED —
 *      identity, not merely equality — so the reader program cannot have moved
 *      it;
 *   2. an option-B artifact yields the package bodies' collections, in
 *      `resolveArtifactPackageOrder`'s order;
 *   3. a key NO source declares stays ABSENT rather than becoming `[]` —
 *      `createStandaloneStack` omits `objects` on that basis and consumers gate
 *      on the key's presence;
 *   4. two sources spelling one collection differently are REFUSED with an
 *      ADR-0112 envelope rather than one of them being skipped.
 *
 * ⛔ There is deliberately NO test for a partially flattened artifact. #14512
 * ruled "⛔ Not D (a partly flattened artifact is a new permanent shape)", so
 * the emitter flips whole-artifact and that state does not occur; the module
 * header records what it would actually do on one, which is not something to
 * pin as a guarantee.
 */

import { describe, it, expect } from 'vitest';

import { composeStacks, defineStack } from '@objectstack/spec';
import { applyProtection } from '@objectstack/spec/shared';

import { resolveArtifactCollections, resolveNamedArtifactCollections, packageOwnedCollectionKeys } from './artifact-collections';

/** A schema-valid object definition — `ArtifactPackageSchema` parses each body WHOLE. */
const obj = (name: string, fields: Record<string, unknown> = {}): Record<string, unknown> => ({
    name,
    label: name,
    fields: { name: { name: 'name', type: 'text', label: 'Name' }, ...fields },
});

/** Two packages, `orders` depending on `core`, so the order is not the array's. */
const packagesOf = (
    coreCollections: Record<string, unknown> = {},
    ordersCollections: Record<string, unknown> = {},
): unknown[] => [
    {
        manifest: {
            id: 'com.example.orders',
            name: 'Orders',
            version: '1.0.0',
            type: 'module',
            dependencies: { 'com.example.core': '^1.0.0' },
            ...ordersCollections,
        },
    },
    {
        manifest: { id: 'com.example.core', name: 'Core', version: '1.0.0', type: 'app', ...coreCollections },
    },
];

describe('packageOwnedCollectionKeys', () => {
    it('is derived from the schemas — the collections a package owns, never the envelope', () => {
        const keys = packageOwnedCollectionKeys();
        // A positive first, so the exclusions below are a measurement rather
        // than an empty set agreeing with everything.
        expect(keys.length).toBeGreaterThan(30);
        for (const collection of ['objects', 'actions', 'hooks', 'jobs', 'data', 'translations',
            'datasources', 'datasourceMapping', 'permissions', 'positions', 'functions', 'requires']) {
            expect(keys, `${collection} is a package-owned collection`).toContain(collection);
        }
        // The seven envelope keys an option-B artifact still carries at its top
        // level. `packages` most of all: an artifact carries packages, a package
        // inside it does not (ADR-0130 D1).
        for (const envelope of ['manifest', 'packages', 'api', 'server', 'i18n', 'runtimeModule', 'onEnable']) {
            expect(keys, `${envelope} is an envelope key`).not.toContain(envelope);
        }
    });
});

describe('resolveArtifactCollections', () => {
    it('returns the ARGUMENT ITSELF for a non-object and for an ABSENT `packages`', () => {
        // The D7 branch: every single-package artifact and every `defineStack()`
        // config the platform has ever booted takes it, and identity is the only
        // way to say "this cannot have moved" rather than to hope so.
        const single = { manifest: { id: 'com.example.a', name: 'A' }, objects: [obj('o')] };
        expect(resolveArtifactCollections(single)).toBe(single);
        expect(resolveArtifactCollections(null)).toBe(null);
        expect(resolveArtifactCollections(undefined)).toBe(undefined);
        expect(resolveArtifactCollections('not an object')).toBe('not an object');
        // An explicit `undefined` reads as absent too. `null` does NOT: the
        // schema's `.optional()` admits `undefined` only, so `null` is a present
        // non-array `packages` and is refused below (#19926, ruling A).
        const explicitUndefined = { packages: undefined, objects: [obj('o')] };
        expect(resolveArtifactCollections(explicitUndefined)).toBe(explicitUndefined);
    });

    // A `packages` that is present but is not an array is MALFORMED, not absent
    // (the rule beside `AssembledPackageBodySchema`). This reader used to hand
    // such an artifact back by identity, answering about its top level while
    // the loader refused the same bytes. `null` is one of these rows: it was
    // handed back by identity until #19926 aligned this guard to the schema.
    it.each([
        ['null', null],
        ['{}', {}],
        ['0', 0],
        ["'x'", 'x'],
    ])('refuses `packages: %s` with the resolver\'s INVALID_ARTIFACT_PACKAGES envelope', (_label, packages) => {
        let raised: any;
        try {
            resolveArtifactCollections({ manifest: { id: 'com.example.a', name: 'A' }, objects: [obj('o')], packages });
        } catch (err) {
            raised = err;
        }
        expect(raised?.code).toBe('INVALID_ARTIFACT_PACKAGES');
        expect(raised?.status).toBe(422);
    });

    it('lit controls for the refusal above: a well-formed `packages[]` resolves, and an absent key takes the single-package branch', () => {
        // Without these two, an instrument that always threw would pin the
        // three rows above just as green.
        const wellFormed = resolveArtifactCollections({
            packages: packagesOf({ objects: [obj('account')] }, { objects: [obj('order')] }),
        }) as Record<string, any>;
        expect(wellFormed.objects.map((o: any) => o.name)).toEqual(['account', 'order']);

        const absent = { manifest: { id: 'com.example.a', name: 'A' }, objects: [obj('o')] };
        expect(resolveArtifactCollections(absent)).toBe(absent);
    });

    it('returns the ARGUMENT ITSELF for an EMPTY `packages: []` too', () => {
        // The second of the three identity controls, and the one the branch
        // above does NOT cover: `[]` IS an array, so this artifact walks the
        // whole resolution — `resolveArtifactPackageOrder` over zero entries,
        // then every package-owned key merged against no contributions — and
        // still has to come back as the same object. If any key came back a
        // fresh copy, `{ ...artifact }` would fire and every reader downstream
        // would be handed a different object than the one it was given.
        const objects = [obj('account')];
        const empty = { manifest: { id: 'com.example.a', name: 'A' }, objects, packages: [] as unknown[] };
        const resolved = resolveArtifactCollections(empty);
        expect(resolved).toBe(empty);
        expect(resolved.objects).toBe(objects);
        // …and with no collections at all, so the identity is not an artifact of
        // the one key that happened to be present.
        const bare = { packages: [] as unknown[] };
        expect(resolveArtifactCollections(bare)).toBe(bare);
    });

    it('leaves TODAY\'s additive artifact untouched — same arrays, same order, same references', () => {
        const coreObject = obj('account');
        const ordersObject = obj('order');
        const objects = [coreObject, ordersObject];
        const rules = [{ datasource: 'primary', default: true }];
        const additive = {
            manifest: { id: 'com.example.core', name: 'Core' },
            objects,
            datasourceMapping: rules,
            packages: packagesOf({ objects: [coreObject], datasourceMapping: rules }, { objects: [ordersObject] }),
        };
        const resolved = resolveArtifactCollections(additive) as typeof additive;
        expect(resolved.objects).toBe(objects);
        expect(resolved.datasourceMapping).toBe(rules);
        expect(resolved).toBe(additive);
    });

    it('claims a top-level copy STRUCTURALLY, so a JSON round-trip does not double it', () => {
        // The compiled path: `packages[]` and the top level carry equal values
        // that are no longer the same objects. Reference de-duplication alone
        // would register every collection twice on every multi-package artifact
        // the platform ships today.
        const additive = {
            translations: [{ en: { objects: { account: { label: 'Account' } } } }],
            requires: ['platform'],
            packages: packagesOf({
                translations: [{ en: { objects: { account: { label: 'Account' } } } }],
                requires: ['platform'],
            }),
        };
        const roundTripped = JSON.parse(JSON.stringify(additive));
        const resolved = resolveArtifactCollections(roundTripped) as typeof additive;
        expect(resolved.translations).toHaveLength(1);
        expect(resolved.requires).toEqual(['platform']);
    });

    it('claims a nameless item whose package-body copy registration has already STAMPED', () => {
        // Boot registration (`registerApp` -> `registerItem` -> `applyProtection`)
        // writes `_packageId` / `_provenance` onto the package body's copy IN
        // PLACE and never touches the flattened top level, and `AppPlugin`
        // resolves its collections after that. A nameless item is claimed by
        // value, so the stamps alone used to turn one definition into two.
        const additive = JSON.parse(JSON.stringify({
            data: [{ object: 'account', mode: 'ignore', records: [{ name: 'once' }] }],
            datasourceMapping: [{ datasource: 'primary', default: true }],
            packages: packagesOf({
                data: [{ object: 'account', mode: 'ignore', records: [{ name: 'once' }] }],
                datasourceMapping: [{ datasource: 'primary', default: true }],
            }),
        }));
        // `data` is the kind boot registration really stamps; `datasourceMapping`
        // is a second nameless kind, so the claim is shown to be the identity
        // rule's and not a special case for seeds.
        const core = additive.packages[1].manifest;
        for (const key of ['data', 'datasourceMapping']) {
            applyProtection(core[key][0], { packageId: 'com.example.core', packageVersion: '1.0.0' });
        }
        // The precondition, measured on the fixture rather than assumed: the two
        // copies really do differ now, and only by the envelope.
        expect(core.data[0]).toMatchObject({ _packageId: 'com.example.core', _provenance: 'package' });
        expect(additive.data[0]._packageId).toBeUndefined();

        const resolved = resolveArtifactCollections(additive) as typeof additive;
        expect(resolved.data).toHaveLength(1);
        expect(resolved.datasourceMapping).toHaveLength(1);
        // The top level is taken whole, so the copy handed on is the unstamped one.
        expect(resolved.data).toBe(additive.data);
    });

    it('still contributes a body item that differs in what the AUTHOR wrote, stamped or not', () => {
        // The control for the case above: only the registration envelope is left
        // out of identity. A dataset whose records differ is a second
        // definition, and it still arrives.
        const additive = JSON.parse(JSON.stringify({
            data: [{ object: 'account', mode: 'ignore', records: [{ name: 'top' }] }],
            packages: packagesOf({ data: [{ object: 'account', mode: 'ignore', records: [{ name: 'body' }] }] }),
        }));
        applyProtection(additive.packages[1].manifest.data[0], { packageId: 'com.example.core' });

        const resolved = resolveArtifactCollections(additive) as typeof additive;
        expect(resolved.data.map((d: any) => d.records[0].name)).toEqual(['top', 'body']);
    });

    it('claims by NAME too, so a merged top-level object is not joined by its unmerged halves', () => {
        // `objects` is the one collection `composeStacks` MERGES rather than
        // concatenates, so the top-level entry and the two package bodies that
        // produced it do not serialize alike. Deduplicating structurally alone
        // would hand the reader three `account` objects.
        const merged = obj('account', { a: { name: 'a', type: 'text', label: 'A' }, b: { name: 'b', type: 'text', label: 'B' } });
        const additive = {
            objects: [merged],
            packages: packagesOf(
                { objects: [obj('account', { a: { name: 'a', type: 'text', label: 'A' } })] },
                { objects: [obj('account', { b: { name: 'b', type: 'text', label: 'B' } })] },
            ),
        };
        const resolved = resolveArtifactCollections(additive) as typeof additive;
        expect(resolved.objects).toEqual([merged]);
    });

    it('reads an option-B artifact out of `packages[]`, in package order', () => {
        const optionB = {
            manifest: { id: 'com.example.core', name: 'Core' },
            packages: packagesOf(
                { objects: [obj('account')], permissions: [{ name: 'default_profile', label: 'Default', isDefault: true, objects: {} }] },
                { objects: [obj('order')], actions: [{ name: 'ship', label: 'Ship', type: 'script', body: { language: 'js', source: 'return 1;' } }] },
            ),
        };
        const resolved = resolveArtifactCollections(optionB) as Record<string, any>;
        // `core` first — `resolveArtifactPackageOrder` sorts topologically, and
        // `orders` DEPENDS on it, so this is not the array's own order. ⛔ The
        // order is that function's; nothing here re-derives it.
        expect(resolved.objects.map((o: any) => o.name)).toEqual(['account', 'order']);
        expect(resolved.actions.map((a: any) => a.name)).toEqual(['ship']);
        expect(resolved.permissions).toEqual([{ name: 'default_profile', label: 'Default', isDefault: true, objects: {} }]);
        // Envelope keys are the caller's own references, untouched.
        expect(resolved.manifest).toBe(optionB.manifest);
        expect(resolved.packages).toBe(optionB.packages);
    });

    it('keeps BOTH same-named package bodies when nothing merged them', () => {
        // The other half of the name rule: on an option-B artifact a base and
        // its extension are two entries of one name and no top level claimed
        // either. Deduplicating by name here would drop the extension.
        const optionB = {
            packages: packagesOf(
                { objects: [obj('account', { a: { name: 'a', type: 'text', label: 'A' } })] },
                { objects: [obj('account', { b: { name: 'b', type: 'text', label: 'B' } })] },
            ),
        };
        const resolved = resolveArtifactCollections(optionB) as Record<string, any>;
        expect(resolved.objects).toEqual([
            obj('account', { a: { name: 'a', type: 'text', label: 'A' } }),
            obj('account', { b: { name: 'b', type: 'text', label: 'B' } }),
        ]);
    });

    it('merges the RECORD spelling of a collection, top level winning', () => {
        // `functions` is a map, and `datasources` is legitimately either shape.
        const artifact = {
            functions: { fromTop: () => 'top' },
            packages: packagesOf({ functions: { fromCore: 'coreRef' } }, { functions: { fromTop: 'shadowed' } }),
        };
        const resolved = resolveArtifactCollections(artifact) as Record<string, any>;
        expect(Object.keys(resolved.functions).sort()).toEqual(['fromCore', 'fromTop']);
        expect(typeof resolved.functions.fromTop).toBe('function');
    });

    it('leaves a key NO source declares ABSENT, never `[]`', () => {
        const optionB = { packages: packagesOf({ objects: [obj('account')] }) };
        const resolved = resolveArtifactCollections(optionB) as Record<string, unknown>;
        expect('objects' in resolved).toBe(true);
        expect('permissions' in resolved).toBe(false);
        expect('jobs' in resolved).toBe(false);
    });

    it('REFUSES a collection spelled both ways, in BOTH orders — never skips one', () => {
        // `functions` is `z.union([z.record(…), z.array(…)])` in
        // `packages/spec/src/stack.zod.ts`, so BOTH spellings pass
        // `AssembledPackageBodySchema` and two packages in one artifact can each
        // be valid and disagree. Skipping the losing spelling drops a whole
        // package's collection with nothing thrown — on `functions` that is a
        // handler declared `effect: 'writes'` coming back bare and defaulting to
        // `'pure'`, the sharpest loss the whole reader program exists to close.
        //
        // Both directions are driven because the defect was order-dependent:
        // whichever spelling came first decided the shape and the other was
        // dropped, so a single-direction test passes over half the defect.
        const recordForm = { syncBilling: { handler: 'syncBilling', effect: 'writes' } };
        const arrayForm = [{ name: 'sendMail', handler: 'sendMail', effect: 'writes' }];

        // `core` sorts FIRST (`orders` depends on it), so this is record-then-array.
        let raised: any;
        try {
            resolveArtifactCollections({
                packages: packagesOf({ functions: recordForm }, { functions: arrayForm }),
            });
        } catch (err) {
            raised = err;
        }
        expect(raised?.code).toBe('MIXED_ARTIFACT_COLLECTION_SHAPE');
        expect(raised?.status).toBe(422);
        expect(raised?.message).toContain('`functions`');

        // …and array-then-record, which the pre-refusal code lost in the other
        // direction (it dropped `syncBilling` instead of `sendMail`).
        let reversed: any;
        try {
            resolveArtifactCollections({
                packages: packagesOf({ functions: arrayForm }, { functions: recordForm }),
            });
        } catch (err) {
            reversed = err;
        }
        expect(reversed?.code).toBe('MIXED_ARTIFACT_COLLECTION_SHAPE');
        expect(reversed?.status).toBe(422);
    });

    it('refuses a mix against the flattened TOP LEVEL too, and names both sources', () => {
        let raised: any;
        try {
            resolveArtifactCollections({
                functions: { syncBilling: { handler: 'syncBilling', effect: 'writes' } },
                packages: packagesOf({ functions: [{ name: 'sendMail', handler: 'sendMail' }] }),
            });
        } catch (err) {
            raised = err;
        }
        expect(raised?.code).toBe('MIXED_ARTIFACT_COLLECTION_SHAPE');
        expect(raised?.status).toBe(422);
        // The message has to say WHICH two sources disagree, or the author has
        // no way to act on it: an artifact carries N packages and the refusal
        // names one collection key.
        expect(raised?.message).toContain("the artifact's flattened top level");
        expect(raised?.message).toContain('com.example.core');
    });

    it('leaves a collection spelled ONE way alone — the refusal is not a shape check on each source', () => {
        // The anti-vacuity control for the two tests above: the same record
        // spelling in both bodies resolves, so the refusal discriminates a MIX
        // rather than firing on `functions` at all.
        const resolved = resolveArtifactCollections({
            packages: packagesOf(
                { functions: { syncBilling: { handler: 'syncBilling', effect: 'writes' } } },
                { functions: { sendMail: { handler: 'sendMail' } } },
            ),
        }) as Record<string, any>;
        expect(Object.keys(resolved.functions).sort()).toEqual(['sendMail', 'syncBilling']);
        expect(resolved.functions.syncBilling.effect).toBe('writes');
    });

    it('#14512 — the EMITTER never hands this reader a reconciled object it would have to claim', () => {
        // The case above is a hand-built artifact: it proves the reader claims
        // by NAME when the merged copy is present. This one asks the question
        // that pairs with it — does the producer ever hand this reader an
        // artifact where there is nothing to claim WITH?
        //
        // Two packages declaring one object under `manifest: 'preserve'` would
        // each keep it in their own body, which the boot refuses whatever the
        // flattened half carries, so `composeStacks` refuses the pair under
        // every `objectConflict` strategy (STACK_COMPOSE_OBJECT_CONFLICT) and
        // the reconciled-halves artifact is never emitted.
        //
        // ⚠️ `composeStacks` resolves from `@objectstack/spec`'s BUILD, so a
        // stale `dist/` measures the previous emitter. Build spec first.
        const pkg = (id: string, field: string) => ({
            manifest: { id, name: id, version: '1.0.0', type: 'module' as const, namespace: 'probe' },
            objects: [{ name: 'probe_account', label: 'Account', fields: { [field]: { type: 'text' as const, label: field } } }],
        });
        // Each input through `defineStack` — `composeStacks` refuses any other
        // (#20367 ruling B); `strict: false` keeps the input as authored.
        let refused: any;
        try {
            composeStacks(
                [
                    defineStack(pkg('com.example.a', 'from_a') as never, { strict: false }),
                    defineStack(pkg('com.example.b', 'from_b') as never, { strict: false }),
                ],
                { manifest: 'preserve', objectConflict: 'merge' } as never,
            );
        } catch (e) {
            refused = e;
        }
        expect([refused?.code, refused?.status]).toEqual(['STACK_COMPOSE_OBJECT_CONFLICT', 422]);

        // Anti-vacuity: the same two packages with DISJOINT objects are emitted
        // with no flattened copy at all, and this reader still answers both —
        // so the refusal above is about the shared name, not about the emitter
        // refusing every preserve composition.
        const disjoint = composeStacks(
            [
                defineStack({ manifest: { id: 'com.example.a', name: 'a', version: '1.0.0', type: 'module' as const, namespace: 'probe' }, objects: [{ name: 'probe_a', label: 'A', fields: {} }] } as never, { strict: false }),
                defineStack({ manifest: { id: 'com.example.b', name: 'b', version: '1.0.0', type: 'module' as const, namespace: 'probe' }, objects: [{ name: 'probe_b', label: 'B', fields: {} }] } as never, { strict: false }),
            ],
            { manifest: 'preserve' } as never,
        ) as Record<string, any>;
        expect(disjoint.objects).toBeUndefined();
        expect((resolveArtifactCollections(disjoint) as Record<string, any>).objects.map((o: any) => o.name))
            .toEqual(['probe_a', 'probe_b']);
    });

    it('raises the load path\'s OWN refusal for a malformed `packages[]`', () => {
        // ADR-0112 envelope, from `resolveArtifactPackageOrder` — the same
        // refusal `ObjectQLPlugin`'s `manifest` service raises on these bytes.
        // Resolving collections out of an artifact the loader would refuse is
        // not a quieter outcome, it is a different answer to what it contains.
        let raised: any;
        try {
            resolveArtifactCollections({ packages: [{ id: 'inlined-not-wrapped' }] });
        } catch (err) {
            raised = err;
        }
        expect(raised?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
        expect(raised?.status).toBe(422);
    });
});

describe('[#46223] resolveNamedArtifactCollections', () => {
    const body = (id: string, own: Record<string, unknown>) => ({
        manifest: { id, version: '1.0.0', name: id, type: 'app', namespace: `pkg_${id.split('.').pop()}`, ...own },
    });
    const artifact = {
        objects: [obj('a_one')],
        packages: [
            body('com.example.a', { objects: [obj('a_one'), obj('a_two')], requires: ['ai'] }),
            body('com.example.b', { objects: [obj('b_one')], requires: ['audit'] }),
        ],
    };

    it('answers the keys it was asked for as the whole read does', () => {
        const whole = resolveArtifactCollections(artifact) as Record<string, unknown>;
        const named = resolveNamedArtifactCollections(artifact, ['objects', 'requires']) as Record<string, unknown>;
        expect(named).toEqual(whole);
        expect((named.objects as Array<{ name: string }>).map((o) => o.name)).toEqual(['a_one', 'a_two', 'b_one']);
    });

    it('leaves every other collection as the artifact carries it', () => {
        const named = resolveNamedArtifactCollections(artifact, ['objects']) as Record<string, unknown>;
        expect(named.objects).toHaveLength(3);
        expect(named).not.toHaveProperty('requires');
    });
});
