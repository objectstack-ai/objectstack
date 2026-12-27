// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0130 D4 / option B — reading a top-level COLLECTION out of an artifact
 * that may carry it flattened, under `packages[]`, or both.
 *
 * ## The problem this exists for
 *
 * A multi-package artifact serializes every definition TWICE today: once
 * flattened to the artifact's top level, once inside `packages[i].manifest`
 * (`composeStacks(…, { manifest: 'preserve' })` is ADDITIVE — see
 * `assemblePackageBody` in `packages/spec/src/stack.zod.ts`). Option B, ruled on
 * #14512 comment 5528589044 (maintainer 2026-09-03, decision batch #23),
 * removes the flattened copy so `packages[]` carries each definition exactly
 * once — READERS FIRST, emitter last.
 *
 * Every reader that says `artifact.<collection>` and nothing else therefore has
 * a deadline, and its failure mode is SILENT: nothing throws, the collection is
 * simply absent, so the artifact boots clean having lost its declarative
 * actions, its scheduled jobs, its seed data or its default permission set.
 * #15004's acceptance pin (`packages/cli/test/option-b-reader-acceptance.pin.test.ts`)
 * measured 24 such subsystems.
 *
 * ## Why this is ONE function, and why it is PRIVATE to this package
 *
 * The enumeration missed reader sites twice (#14512 comments 5523603341 and
 * 5523741937). N readers each growing their own `packages[]` walk is that same
 * miss with a longer tail: two walks that ordered or de-duplicated differently
 * would disagree about what an artifact CONTAINS, not merely about the order.
 * So `@objectstack/runtime`'s ~12 reader sites resolve through this one
 * function, and it sits on top of `resolveArtifactPackageOrder` because it is
 * built out of it.
 *
 * ⛔ It is NOT exported from this package, and it does not live in
 * `@objectstack/core`. The argument that would put it there — "its readers live
 * in packages that cannot import each other" — is not true of this repository:
 * `@objectstack/cli` already depends on both `@objectstack/runtime` and
 * `@objectstack/plugin-security`, and `@objectstack/runtime` already depends on
 * `@objectstack/plugin-security`; only `plugin-security → runtime` would close a
 * cycle. What actually decides the home is PULL, and today there is exactly one
 * consumer: every call site of this function ships in this package. The two
 * sibling reader cards resolved `packages[]` privately instead (#15006 in
 * `packages/cli/src/utils/stack-collections.ts`, #15007 inside
 * `@objectstack/plugin-security`), so publishing a shared surface here would
 * publish it for nobody. Maintainer decision, 2026-09-04: those two land as they
 * are, and this card publishes nothing.
 *
 * When a second package genuinely needs this resolution, the home question is
 * decided THEN, with the second consumer in hand — and a symbol that was never
 * published can move without a major.
 *
 * ⛔ Ordering is NOT re-derived here. `resolveArtifactPackageOrder` (ADR-0130
 * D4/D5, the platform's one artifact package sorter, reused by
 * `ObjectQLPlugin`'s manifest service and by `MetadataPlugin`'s artifact door)
 * decides both which entries are admissible and what order they register in.
 *
 * ## The merge rule, and why it is top-level-first
 *
 * For each collection key:
 *
 *   1. the artifact's own top-level value is taken FIRST, whole and unchanged;
 *   2. every package body then contributes, in package order, the items the top
 *      level did not already claim.
 *
 * Two properties fall out of that order, and both are load-bearing:
 *
 *   - **On today's additive artifact the result is what the reader sees now.**
 *     The flattened top level carries every definition, so step 2 contributes
 *     nothing and the array is the same array, in the same order, with the same
 *     element references. This is the D7 posture the whole reader program
 *     depends on: the readers change while the artifact does not, so a
 *     regression on the shape the platform emits TODAY is not a risk this
 *     change takes.
 *   - **On an option-B artifact the result is package order**, because the top
 *     level contributes nothing and step 2 is the whole answer.
 *
 * ⛔ A PARTIALLY flattened artifact is not a shape this claims to resolve, and
 * this module deliberately carries no test asserting that it does. #14512's
 * ruling is explicit — "⛔ Not D (a partly flattened artifact is a new permanent
 * shape)" — so the emitter flips whole-artifact and the half-flattened state is
 * ruled out rather than supported. Stating otherwise would have been worse than
 * silence: on such an artifact the top level's NAME claims (below) apply to
 * every package body, so a second package's same-named entry — its own
 * `default_profile` permission set, its own extension of a shared object —
 * reads as already claimed and is dropped. Do not add a claim, a test or a
 * fallback for that shape; if the emitter is ever asked to produce one, that is
 * a new ruling and this rule is re-derived under it.
 *
 * ⚠️ **#18431 is that new ruling, for exactly one key: `docs`.** The maintainer's
 * ruling (batch #147 item 4) sends the docs `os build` reads out of an ADR-0130
 * layout's `src/<pkg>/docs/` to `packages[i].manifest.docs` and ⛔ never to the
 * artifact top level, while a package's INLINE `defineStack({ docs })` still
 * reaches BOTH places, because `composeStacks(…, { manifest: 'preserve' })` is
 * additive. So one artifact's `docs` can carry some items flattened-and-on-a-body
 * and others on a body alone — partially flattened for that key, on the shape the
 * emitter produces TODAY rather than after an option-B flip. Re-derived here, as
 * the paragraph above asks: `docs` is one of `packageOwnedCollectionKeys()` (it is
 * a `concat` key of the assembled body and of the definition), so this function
 * does merge it, and the body-only directory docs are contributed by step 2 —
 * they are NOT lost. What the paragraph above warns about is live for `docs` too:
 * a doc NAME at the top level claims every same-named body doc, so a second
 * package's same-named doc would be dropped here. `os build` refuses that input
 * at authoring time — cross-owner `docs/duplicate-name`, naming both owners — so
 * the shape does not come out of the compiler; a hand-written artifact is not
 * covered by that, and this module still says nothing about it. ⛔ No claim, test
 * or fallback is added here under this ruling: what it changes is the emitter's
 * output, and the remedy it ordered is disclosure, not a reader change.
 *
 * ## What "the top level already claimed it" means
 *
 * Identity is the item's `name` when it has one, and a stable serialization of
 * the item otherwise (`datasourceMapping` rules, `translations` bundles, seed
 * `data` datasets and `requires` entries carry no name). Both spellings are
 * needed and neither alone is enough:
 *
 *   - Structural identity alone breaks on `objects`, the one collection
 *     `composeStacks` MERGES rather than concatenates: a base and an extension
 *     of the same object are one merged entry at the top level and two separate
 *     bodies under `packages[]`, so the two copies do not serialize alike and
 *     the merged top level would be joined by both unmerged halves.
 *   - Name identity alone would drop the second of two same-named entries
 *     under `packages[]` — which is exactly what a base and its extension are
 *     on an option-B artifact, where nothing merged them.
 *
 * The stable serialization leaves out the ADR-0010 registration envelope
 * (`_packageId`, `_provenance`, `_lock`, …, derived from
 * `MetadataProtectionFields`). Boot registration stamps that envelope onto the
 * package body's copy of an item IN PLACE — the `manifest` service registers
 * `packages[]` and never the flattened top level — and `AppPlugin` reads its
 * collections only after that. So by the time this runs, the body's copy of a
 * nameless item and its unstamped top-level copy no longer serialize alike: a
 * seed dataset declared once came back twice, and a `mode: 'insert'` dataset
 * was applied twice per boot. The envelope says who registered an item, not
 * what the author declared, so it is not part of the item's identity.
 *
 * Package bodies deliberately do NOT claim against each other: only the top
 * level claims. Two packages contributing an identical `requires` entry
 * concatenate on the additive shape (`COMPOSE_KEY_DISPOSITIONS`), and they
 * concatenate here too, so the two shapes agree.
 *
 * ## Mixed spellings are REFUSED, never skipped
 *
 * Two collection keys are legitimately writable in more than one shape:
 * `functions` is `z.union([z.record(…), z.array(…)])` and `datasources` is read
 * as either an array or a `name -> definition` record. Both spellings pass
 * `AssembledPackageBodySchema`, so two packages in one artifact can each be
 * valid and disagree. Merging them would have to invent the half the other
 * spelling does not carry (an array entry names itself and may declare
 * `packageId`; a record entry is named by its key), and skipping the losing
 * spelling would lose a whole package's collection in silence — on `functions`
 * that means a handler declared `effect: 'writes'` coming back as a bare
 * callable and defaulting to `'pure'`, which is the exact loss this program
 * exists to close. So the mix is REFUSED with an ADR-0112 envelope, matching
 * what `composeStacks` already does at compose time (`composeFunctions`,
 * `packages/spec/src/stack.zod.ts`) and for the same stated reason.
 *
 * ## The key set is DERIVED
 *
 * `ObjectStackDefinitionSchema` ∩ `AssembledPackageBodySchema` is precisely
 * "the collections a package owns" — the second schema derives its own key set
 * from `COMPOSE_KEY_DISPOSITIONS`, which is total over the stack schema. A
 * transcribed list here would be a third copy of that set and would fail in the
 * silent direction: a collection family added next month would simply never be
 * resolved out of `packages[]`, and the artifact would boot clean without it.
 * (#14877 is to publish this key set as an export; when it lands, this module
 * reads it instead of deriving it and nothing else here changes.)
 */

import { artifactPackageId, resolveArtifactPackageOrder } from '@objectstack/core';
import { AssembledPackageBodySchema, ObjectStackDefinitionSchema } from '@objectstack/spec';
import { MetadataProtectionFields } from '@objectstack/spec/kernel';

/** A Zod object schema, read for its declared key set only. */
type KeyedShape = { shape: Record<string, unknown> };

const shapeKeys = (schema: unknown): string[] => Object.keys((schema as KeyedShape).shape);

let cachedCollectionKeys: readonly string[] | undefined;

/**
 * Every top-level key of an `ObjectStackDefinition` that a PACKAGE can own —
 * i.e. every key an option-B artifact carries under `packages[i].manifest`
 * instead of at its top level.
 *
 * Derived (see the module header), and memoized: the derivation forces both
 * schemas' shapes, and the artifacts that reach it are multi-package ones whose
 * entries `resolveArtifactPackageOrder` has already parsed against
 * `ArtifactPackageSchema` — which embeds `AssembledPackageBodySchema` — so the
 * shapes are built by the time the first call needs them.
 *
 * ⚠️ `export` here is MODULE scope, not package surface: `packages/runtime/src/index.ts`
 * names {@link resolveArtifactCollections} from this module (#32827) and NOT
 * this function, so it is absent from `dist/index.d.ts` and not importable from
 * `@objectstack/runtime`. The keyword is here because
 * `artifact-collections.test.ts` imports it by module path — the derivation is
 * the part of this file that fails silently if it ever stops being a
 * derivation, so it is pinned directly rather than inferred from a merge.
 */
export function packageOwnedCollectionKeys(): readonly string[] {
    if (cachedCollectionKeys !== undefined) return cachedCollectionKeys;
    const owned = new Set(shapeKeys(AssembledPackageBodySchema));
    cachedCollectionKeys = Object.freeze(shapeKeys(ObjectStackDefinitionSchema).filter((k) => owned.has(k)));
    return cachedCollectionKeys;
}

/**
 * Refusals raised by {@link resolveArtifactCollections} itself, as ADR-0112
 * envelopes (`code` + `status`) — the shape this repository's rejection tests
 * assert against, never a bare throw. The refusals it merely PROPAGATES come
 * from `resolveArtifactPackageOrder` and keep that module's codes.
 */
type ArtifactCollectionError = Error & { code: string; status: number };

function refuse(code: string, message: string): ArtifactCollectionError {
    const err = new Error(message) as ArtifactCollectionError;
    err.code = code;
    err.status = 422;
    return err;
}

/**
 * A deterministic serialization of `value`, with object keys sorted so two
 * copies of one definition that differ only in key order still compare equal.
 *
 * Never throws: a cycle serializes as `"[circular]"` rather than raising, and a
 * callable as `"[function]"`. Both matter because this runs on the boot path
 * over a FROM-SOURCE config as well as over parsed artifact JSON, and a throw
 * here would turn "the reader could not tell two copies apart" into "the app
 * does not boot". Callables are compared by reference first (see
 * {@link claimedIdentities}), so collapsing them here costs nothing.
 */
function stableIdentity(value: unknown): string {
    const seen = new WeakSet<object>();
    const encode = (v: unknown): unknown => {
        if (typeof v === 'function') return '[function]';
        if (typeof v === 'bigint') return `${v}n`;
        if (v === null || typeof v !== 'object') return v;
        if (seen.has(v as object)) return '[circular]';
        seen.add(v as object);
        if (Array.isArray(v)) return v.map(encode);
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(v as Record<string, unknown>).sort()) {
            out[key] = encode((v as Record<string, unknown>)[key]);
        }
        return out;
    };
    try {
        return JSON.stringify(encode(value)) ?? 'undefined';
    } catch {
        // Unreachable through `encode` above, which resolves cycles and drops
        // callables — kept because the alternative to a wrong answer here is a
        // boot that dies inside a de-duplication helper.
        return '[unserializable]';
    }
}

/**
 * The ADR-0010 protection envelope (`_packageId`, `_packageVersion`,
 * `_provenance`, `_lock`, …) that registration writes onto an item IN PLACE
 * (`applyProtection`, `@objectstack/spec/shared`).
 *
 * DERIVED from `MetadataProtectionFields`, the declaration the metadata schemas
 * spread, never restated: an envelope key added to the spec is left out of
 * identity the day it lands, with no second list to drift. `flow-clone.ts`
 * derives its own drop set the same way.
 */
const REGISTRATION_ENVELOPE_KEYS: ReadonlySet<string> = new Set(Object.keys(MetadataProtectionFields));

/**
 * `item` without its registration envelope: the part an author wrote.
 *
 * Top-level keys only, because that is the only place `applyProtection` writes.
 * Hands back the argument itself when it carries no envelope key, so the
 * common case allocates nothing.
 */
function withoutRegistrationEnvelope(item: unknown): unknown {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    let authored: Record<string, unknown> | undefined;
    for (const key of Object.keys(item as Record<string, unknown>)) {
        if (!REGISTRATION_ENVELOPE_KEYS.has(key)) continue;
        authored ??= { ...(item as Record<string, unknown>) };
        delete authored[key];
    }
    return authored ?? item;
}

/**
 * How one collection item is recognized as "already present".
 *
 * The VALUE spelling compares what the author wrote, without the registration
 * envelope — see the module header for the stamped copy it would otherwise
 * miss.
 */
function itemIdentity(item: unknown): string {
    if (item !== null && typeof item === 'object') {
        const named = (item as { name?: unknown }).name;
        if (typeof named === 'string' && named.length > 0) return `name:${named}`;
    }
    return `value:${stableIdentity(withoutRegistrationEnvelope(item))}`;
}

/** The identities (and object references) one top-level collection claims. */
function claimedIdentities(items: readonly unknown[]): {
    has: (item: unknown) => boolean;
} {
    const refs = new WeakSet<object>();
    const ids = new Set<string>();
    for (const item of items) {
        if (item !== null && typeof item === 'object') refs.add(item as object);
        ids.add(itemIdentity(item));
    }
    return {
        has: (item: unknown) =>
            (item !== null && typeof item === 'object' && refs.has(item as object)) || ids.has(itemIdentity(item)),
    };
}

/** True for a value that carries collection items as a `name -> entry` record. */
const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** One declared value for one collection key, and where it came from. */
interface Contribution {
    /** How the refusal names this source to the author. */
    readonly label: string;
    readonly value: unknown;
}

/** The three shapes a collection value can take, as this module tells them apart. */
type CollectionShape = 'array' | 'record' | 'other';

const shapeOf = (value: unknown): CollectionShape =>
    Array.isArray(value) ? 'array' : isRecord(value) ? 'record' : 'other';

const SHAPE_LABELS: Readonly<Record<CollectionShape, string>> = {
    array: 'the ARRAY form',
    record: 'the RECORD form (`name -> entry`)',
    other: 'neither the array nor the record form',
};

/**
 * Merge one collection key across the artifact's top level and its package
 * bodies, per the module header's rule.
 *
 * @returns The merged value, or `undefined` when NO source declares the key —
 *   in which case the caller leaves the key ABSENT rather than writing an empty
 *   one. That distinction is read downstream: `createStandaloneStack` omits
 *   `objects` entirely when the artifact declares none, and consumers of that
 *   result gate on the key's presence.
 * @throws `MIXED_ARTIFACT_COLLECTION_SHAPE` (ADR-0112, 422) when two sources
 *   declare this key in different shapes — see the module header.
 */
function mergeCollection(key: string, top: unknown, fromBodies: readonly Contribution[]): unknown {
    const contributions = [{ label: "the artifact's flattened top level", value: top }, ...fromBodies]
        .filter((c) => c.value !== undefined && c.value !== null);
    if (contributions.length === 0) return undefined;

    // Every source must agree on the shape before anything is merged. ⛔ Not
    // "the first one wins and the rest of that kind join it": that reading
    // drops a whole package's collection with nothing thrown, which is the one
    // outcome this program forbids. See the module header for why refusing is
    // the same answer `composeStacks` gives the same mix.
    const shape = shapeOf(contributions[0].value);
    const divergent = contributions.find((c) => shapeOf(c.value) !== shape);
    if (divergent !== undefined) {
        throw refuse(
            'MIXED_ARTIFACT_COLLECTION_SHAPE',
            `Release artifact collection \`${key}\` is declared in ${SHAPE_LABELS[shape]} by `
            + `${contributions[0].label} and in ${SHAPE_LABELS[shapeOf(divergent.value)]} by `
            + `${divergent.label}. Both spellings can be schema-valid — \`functions\` is declared as `
            + '`z.union([z.record(…), z.array(…)])` and `datasources` is read in either shape — so '
            + 'neither side is a mistake this can correct, and merging them would have to invent the '
            + 'half the other spelling does not carry (an array entry names itself and may declare '
            + '`packageId`; a record entry is named by its key). Taking one and skipping the other '
            + `would lose the whole of one package's \`${key}\` with nothing thrown. \`composeStacks\` `
            + 'refuses the same mix at compose time for the same reason (`composeFunctions`, '
            + '`packages/spec/src/stack.zod.ts`), so an artifact carrying it was not produced by one '
            + `\`composeStacks\` run. Fix: author \`${key}\` in the same shape in every package of one `
            + 'artifact — the record form is preferred for `functions`.',
        );
    }

    if (shape === 'array') {
        const base = Array.isArray(top) ? top : [];
        const claimed = claimedIdentities(base);
        const out = [...base];
        for (const contribution of fromBodies) {
            if (!Array.isArray(contribution.value)) continue;
            for (const item of contribution.value) {
                if (claimed.has(item)) continue;
                out.push(item);
            }
        }
        // Identity when nothing was added: the caller keeps the artifact's own
        // array, references included, so `{ ...artifact }` stays a cheap
        // reference copy on every additive artifact.
        return out.length === base.length && Array.isArray(top) ? top : out;
    }

    if (shape === 'record') {
        const out: Record<string, unknown> = {};
        for (const contribution of contributions) {
            for (const [entryKey, value] of Object.entries(contribution.value as Record<string, unknown>)) {
                if (!(entryKey in out)) out[entryKey] = value;
            }
        }
        return isRecord(top) && Object.keys(out).length === Object.keys(top).length ? top : out;
    }

    // A scalar collection value is not a shape any collection key declares, and
    // the agreement check above has already established that it is the ONLY
    // shape present — so there is nothing to merge it with. Hand back what the
    // artifact carried rather than inventing a merge.
    return top !== undefined && top !== null ? top : contributions[0].value;
}

/**
 * Read `artifact` with every package-owned collection resolved across BOTH
 * artifact shapes — the flattened top level and `packages[]` (ADR-0130 D4).
 *
 * ## Public reader (`@objectstack/runtime`, #32827)
 *
 * This is the ONE reader of "every collection of a composed suite", exported
 * from the package entry so an app's own tooling (a test view of the whole
 * suite, a lint pass, a generator) reads a multi-package artifact the way the
 * boot does instead of re-implementing the merge:
 *
 * ```ts
 * import { composeStacks } from '@objectstack/spec';
 * import { resolveArtifactCollections } from '@objectstack/runtime';
 *
 * // Each package keeps its own id and its own app; the suite's collections
 * // (objects, apps, flows, translations, hooks, …) are read across every body.
 * const suite = resolveArtifactCollections(composeStacks(packageStacks, { manifest: 'preserve' }));
 * suite.objects; // every input's objects
 * suite.apps;    // every input's apps, each still owned by its own package
 * ```
 *
 * A `manifest: 'preserve'` composition carries each collection once, in its
 * package's body, and no flattened copy — so reading `artifact.objects`
 * directly sees none of it. A FLAT composition (the default `manifest: 'last'`)
 * is not the way to get one view: it puts every input's apps under one package
 * id, which `composeStacks` refuses for a suite (`STACK_SINGLE_APP_VIOLATION`,
 * ADR-0019 D3 as amended). Merge order is the top level first, then each body
 * in `resolveArtifactPackageOrder`'s registration order, as at boot.
 *
 * The returned value is a shallow copy whose envelope keys (`manifest`, `api`,
 * `server`, `i18n`, `runtimeModule`, `onEnable`, `packages`) are the caller's
 * own references, so it is a drop-in for the artifact at any read site.
 *
 * ⚠️ Returns the ARGUMENT ITSELF, unchanged, for a non-object and for an
 * artifact whose `packages` is ABSENT. That covers every single-package
 * artifact and every `defineStack()` config the platform has ever booted. The
 * branch is an identity function on purpose: it is the only way to say "this
 * change cannot have moved the shape that ships today" rather than to hope so.
 * A `packages` that is present but is not an array is not absent, so it does
 * NOT take that branch. It is malformed, and it reaches the refusal below.
 * `null` is such a value: ABSENT means `undefined` only, because the key's
 * `.optional()` admits `undefined` and not `null`. The rule is stated once,
 * beside `AssembledPackageBodySchema` (`packages/spec/src/stack.zod.ts`).
 *
 * @throws The ADR-0112 refusal `resolveArtifactPackageOrder` raises for a
 *   `packages` that is not an array, `null` included (`INVALID_ARTIFACT_PACKAGES`), a malformed
 *   `packages[]` entry, a package with no usable id, a duplicate package, or
 *   packages inside one artifact that depend on each other in a cycle
 *   (`CYCLIC_ARTIFACT_PACKAGES`, with `details.cycle`). It is the same
 *   refusal `ObjectQLPlugin`'s `manifest` service already raises on the same
 *   artifact during boot. Resolving collections out of an
 *   artifact the loader would refuse is not a quieter outcome, it is a
 *   different answer to what the artifact contains.
 * @throws `MIXED_ARTIFACT_COLLECTION_SHAPE` (ADR-0112, 422) — this module's own
 *   refusal — when one collection key is declared in the array form by one
 *   source and in the record form by another.
 */
export function resolveArtifactCollections<T>(artifact: T): T {
    return resolveNamedArtifactCollections(artifact, packageOwnedCollectionKeys);
}

/**
 * [#46223] {@link resolveArtifactCollections} for a reader of `keys` alone: every other
 * collection is left as the artifact carries it, so it must not be read off the answer.
 *
 * The whole read recognizes an item with no `name` by its serialization, which on an app
 * of some size is mostly its translations. A reader of the jobs or the hooks paid that
 * on each of its reads, several at every start.
 *
 * ⚠️ MODULE scope, like {@link packageOwnedCollectionKeys}: not package surface.
 */
export function resolveNamedArtifactCollections<T>(artifact: T, keys: readonly string[] | (() => readonly string[])): T {
    if (artifact === null || typeof artifact !== 'object') return artifact;
    // ABSENT only, and absent is `undefined` only. A present non-array
    // `packages` — `null` included — falls to the refusal in
    // `resolveArtifactPackageOrder` below; see the docblock for where the rule
    // lives. This guard is spelled exactly as the resolver's own absent branch,
    // so the two cannot disagree about which artifacts they answer for.
    const declared = (artifact as { packages?: unknown }).packages;
    if (declared === undefined) return artifact;

    // [#39282] A loaded artifact: read at rest (`ArtifactPackageReadOptions`).
    const bodies = resolveArtifactPackageOrder(artifact, { posture: 'at-rest' }) as Array<Record<string, unknown> | null | undefined>;
    // `resolveArtifactPackageOrder` has already refused any entry whose manifest
    // carries no usable id, so every body can be named in a refusal message.
    const labels = bodies.map((body) => `package "${artifactPackageId(body) ?? '<unnamed>'}"`);
    const source = artifact as unknown as Record<string, unknown>;
    let resolved: Record<string, unknown> | undefined;

    for (const key of typeof keys === 'function' ? keys() : keys) {
        const merged = mergeCollection(
            key,
            source[key],
            bodies.map((body, index) => ({
                label: labels[index],
                value: body !== null && typeof body === 'object' ? body[key] : undefined,
            })),
        );
        if (merged === source[key]) continue;
        if (merged === undefined) continue;
        resolved ??= { ...source };
        resolved[key] = merged;
    }

    return (resolved ?? artifact) as T;
}

/**
 * [#42071] The ADR-0010 registration envelope each item of the artifact's
 * flattened top-level `key` collection would carry had registration seen it:
 * the envelope of the package body's copy of that item, matched by what the
 * author wrote ({@link withoutRegistrationEnvelope}), or `undefined` for an
 * item no body carries a copy of, or whose copy carries no `_packageId`.
 *
 * An additive multi-package artifact carries every definition twice: at the
 * top level and in its package's body. Registration (the `manifest` service)
 * registers `packages[]` alone and stamps `_packageId` onto the body's copy in
 * place, so the flattened top-level copy stays bare. A reader that takes the
 * top-level copy (the seed list does: `resolveArtifactCollections` keeps it
 * and drops the body copy it claims) loses the package the item came from.
 * This hands it back.
 *
 * Matched by value, not by `name`: seed `data` datasets carry none. Each body
 * item answers at most one top-level item, so two packages that declare the
 * same dataset each keep their own (in `resolveArtifactPackageOrder`'s order).
 * A top-level item that IS a body item (a from-source composition shares the
 * reference) answers its own envelope.
 *
 * Returns one entry per item of `items`, in order; all `undefined` when the
 * artifact carries no `packages[]` (a single-package artifact's datasets are
 * stamped where they stand).
 *
 * ⚠️ `export` here is MODULE scope, not package surface: `index.ts` does not
 * name it, so it is not importable from `@objectstack/runtime`; the keyword is
 * for `app-plugin.ts` and its test.
 */
export function flattenedCopyEnvelopes(
    artifact: unknown,
    key: string,
    items: readonly unknown[],
): Array<Readonly<Record<string, unknown>> | undefined> {
    const none = items.map(() => undefined);
    if (artifact === null || typeof artifact !== 'object') return none;
    if ((artifact as { packages?: unknown }).packages === undefined) return none;
    const bodies = resolveArtifactPackageOrder(artifact, { posture: 'at-rest' }) as Array<Record<string, unknown> | null | undefined>;
    const envelopeOf = (item: unknown): Readonly<Record<string, unknown>> | undefined => {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined;
        const stamp = (item as { _packageId?: unknown })._packageId;
        if (typeof stamp !== 'string' || stamp === '') return undefined;
        const envelope: Record<string, unknown> = {};
        for (const [field, value] of Object.entries(item as Record<string, unknown>)) {
            if (REGISTRATION_ENVELOPE_KEYS.has(field)) envelope[field] = value;
        }
        return envelope;
    };
    // Every body item, by what the author wrote, in registration order.
    const unmatched = new Map<string, unknown[]>();
    const bodyItems = new Set<unknown>();
    for (const body of bodies) {
        const list = body !== null && typeof body === 'object' ? body[key] : undefined;
        if (!Array.isArray(list)) continue;
        for (const item of list) {
            bodyItems.add(item);
            const identity = stableIdentity(withoutRegistrationEnvelope(item));
            unmatched.set(identity, [...(unmatched.get(identity) ?? []), item]);
        }
    }
    // A body item listed in `items` itself answers its own envelope, so no
    // top-level copy may claim it: take those off the pool first.
    for (const item of items) {
        if (!bodyItems.has(item)) continue;
        const pool = unmatched.get(stableIdentity(withoutRegistrationEnvelope(item)));
        const at = pool?.indexOf(item) ?? -1;
        if (pool && at >= 0) pool.splice(at, 1);
    }
    return items.map((item) => {
        if (bodyItems.has(item)) return envelopeOf(item);
        const copy = unmatched.get(stableIdentity(withoutRegistrationEnvelope(item)))?.shift();
        return copy === undefined ? undefined : envelopeOf(copy);
    });
}
