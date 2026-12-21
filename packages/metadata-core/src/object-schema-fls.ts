// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0106] Metadata-plane field-level security — the **one** projection every
 * object-schema exit runs before it answers (objectstack#3682, from #3661 ③).
 *
 * ## What this closes
 *
 * The data plane enforces FLS everywhere it matters: list reads mask values,
 * exports project columns (#3547), and the write path 403s forbidden fields.
 * The metadata plane did not — `GET /meta/object/:name`, `GET /meta/object` and
 * the runtime `/metadata` catch-all shipped the **full** object schema to any
 * authenticated caller. That is not merely field names: a field carries its
 * label, type, picklist option values, `formula` expression, `visibleWhen`
 * predicate, `defaultValue`, and — via ADR-0066 D3 — the `requiredPermissions`
 * capability names guarding it. ADR-0106 D1 removes an unreadable field
 * **whole**; partial redaction still leaks existence and invites clients to
 * render ghost columns.
 *
 * ## Why the shared normalizer lives here
 *
 * Same criterion as {@link applyAuditFieldGovernance} (#4513) and the two
 * engine dispatch predicates (#5619): the exits are spread across
 * `@objectstack/rest` (three) and `@objectstack/runtime` (four), and a
 * per-route copy of the projection is the drift this repo keeps paying for —
 * ADR-0106 D5 says so in as many words ("every schema-serving outlet, or the
 * mask is decoration"). `@objectstack/metadata-core` depends on
 * `{ @objectstack/spec, zod }` only, so both dispatch packages can import it
 * with no new edge and no cycle.
 *
 * ## The shape of one exit
 *
 * ```ts
 * const posture = await resolveObjectSchemaMaskPosture({ objectName, context, security, enabled });
 * const masked  = applyObjectSchemaMask(document, await relateObjectSchemaMaskPosture(posture, document));
 * //             fetch → relate → mask → send
 * ```
 *
 * The relate step (#21884) asks the same caller's question about the OTHER
 * objects the fetched document's action params read through `objectOverride` —
 * only the document names them, so it runs after the fetch. It is a no-op for
 * every posture but `project` and every document without such a read.
 *
 * `resolveObjectSchemaMaskPosture` is where ADR-0106 D6's three-tier failure
 * posture is decided, ONCE, so no exit can invent a fourth answer:
 *
 * | Condition | Posture | Wire effect |
 * |---|---|---|
 * | masking disabled (D8 escape hatch) / no `security` service / exempt caller (D4) | `passthrough` | serve unmasked, byte-identical to pre-ADR |
 * | `getReadableFields` → `undefined` (field universe unresolvable) | `undetermined` | serve unmasked + structured warn + metric + `Cache-Control: private, no-store`, **no shared ETag** |
 * | `getReadableFields` throws | throws {@link ObjectSchemaMaskEvaluationError} | the exit answers 5xx — never the unmasked body, never an empty-fields 200 |
 * | otherwise | `project` | fields ∉ readable are deleted whole, references included; a `_withheldFields` entry the caller may not read is dropped; a `_validationRuleProvenance` entry follows the `validations` served (#39738) |
 * | `canReadObject` → not `true` (ruling record 6787890900) | `hidden` | left out of every list; a read answers as for a name that names no object |
 * | `canReadObject` → not `true`, the field posture is determined, and the object's declared `schemaReadDelegate` answers `true` (decision 6840464379) | the field posture | served as to a reader of the object: listed, and projected by the caller's own field security |
 * | the declared `schemaReadDelegate` throws (or its lookup does) | throws {@link ObjectSchemaMaskEvaluationError} | the exit answers 5xx — never a false "no such object" |
 * | `canReadObject` throws | throws {@link ObjectSchemaMaskEvaluationError} | the exit answers 5xx — never an empty list, never a false "no such object" |
 *
 * ## D4 exempts the definition, not the runtime projections (#22250)
 *
 * An exempt caller is served the schema whole because authoring (Studio,
 * Setup) needs the full definition. Their field permission still binds the
 * data route, so the projections a runtime client builds affordances from —
 * the `sortability` key served beside the schema — are derived from
 * {@link resolveObjectSchemaRuntimeView}: the served document for every other
 * caller, and for an exempt one the fields their own permission reads.
 *
 * ## D3 — mask AFTER the cache, fingerprint the ETag
 *
 * The shared metadata cache keeps storing ONE full schema per
 * (type, name, locale, environment) — no caller dimension in the key, so cache
 * storage stays O(objects) rather than O(users × objects). What varies per
 * caller is the **validator**: {@link objectFieldVisibilityFingerprint} hashes
 * the caller's *denied* set and {@link foldVisibilityFingerprintIntoEtag} folds
 * it into the ETag. An unrestricted caller denies nothing, so the fingerprint
 * is the empty string and the ETag is byte-identical to today's; callers in one
 * permission cohort share 304s; a permission change moves the fingerprint and
 * self-invalidates the stale 304.
 *
 * ## A disabled package's withheld fields (#34901)
 *
 * A served object read names, in its `_withheldFields` read decoration, the
 * fields a disabled package's `extend` contribution adds and the served fold
 * leaves out. Those names are not in `fields`, so the readable projection
 * never sees them: D1's "a field the caller cannot read does not exist for
 * that caller" is kept by asking the security service's
 * `getMetadataReadableWithheldFields` once per `project` posture, which judges
 * each name against the field's STORAGE definition, and dropping every entry
 * it does not admit. An absent member, an `undefined` answer and a throw all
 * drop every entry (fail closed: the decoration is a client hint, never a
 * field anyone needs). Each dropped entry folds `withheld:NAME` into the
 * fingerprint, which no field name (snake_case) or `objectOverride` read
 * (`object.field`) can collide with. A `passthrough` posture (D4-exempt
 * caller, D8, no security service) and an `undetermined` one (D6 tier 2,
 * served unmasked under `private, no-store`) keep the decoration as served.
 *
 * ## The validation-rule provenance decoration (#39738)
 *
 * A served object read that some package extends names, in its
 * `_validationRuleProvenance` read decoration, each served validation rule
 * with its package (`active`) and each `.custom` copy the fold holds (`held`).
 * For a `project` posture that removes anything, the decoration follows the
 * body it rides on: an `active` entry stays only while its rule is still in
 * the projected `validations`, and a `held` entry goes whenever a field is
 * denied (its body is never served, so which fields it reads cannot be
 * judged; fail closed). It is never read by the reference scrub as an
 * unclassified key, which would remove it whole for a denied field called
 * `name` or `state`. Each dropped entry folds `provenance:NAME` (`active`) or
 * `provenance-held:NAME` into the fingerprint. A caller from whom the mask
 * removes nothing is served it unchanged, as is every `passthrough` and
 * `undetermined` posture.
 */

import type { MetadataReadDecoration } from '@objectstack/spec/kernel';
import { maskDeniedFieldReferences, objectOverrideReads, UNATTRIBUTED_READ } from './object-schema-fls-references.js';

/**
 * [#6603 / ADR-0066 D1] The capabilities that let a caller **write** an object
 * schema — the authoritative set, from which the D4 read exemption below is
 * derived.
 *
 * The gate itself is spelled at eight sites (`packages/rest/src/rest-server.ts`
 * ×4, `packages/runtime/src/domains/meta.ts` ×2, and the two `/packages` write
 * transports); this constant is the same key named ONCE so the read side can
 * reference it instead of re-spelling it. Changing the write gate's key without
 * changing this constant is the drift #7020 measured — see below.
 */
export const OBJECT_SCHEMA_WRITE_CAPABILITIES: readonly string[] = ['manage_metadata'];

/**
 * [ADR-0106 D4] Capabilities that exempt a caller from the mask **without**
 * granting them schema writes — the named read-only exemptions.
 *
 * These are exactly the two the `app` filter treats as "builder" — Studio and
 * Setup authoring cannot work against a projected schema, and draft/preview
 * reads are admin-gated upstream already.
 *
 * Kept as an explicit list rather than derived, because the #7020 measurement
 * found real principals here that hold no write capability and are meant not to:
 * `organization_admin` / `organization_admin_no_bypass` (`setup.access`, with
 * `manage_metadata` withheld in as many words at
 * `plugin-security/src/objects/default-permission-sets.ts:139-142`) and the
 * showcase `showcase_ops` operations persona. Whether those stay exempt is the
 * follow-up ruling #7020 leaves open; until it lands, nobody's current read
 * access is narrowed.
 *
 * This is ALSO the `/packages` read cohort (#7033 / #7023) — `package-routes.ts`
 * and `domains/packages.ts` import it by this name. That gate was ruled
 * separately and is deliberately NOT the union below.
 */
export const OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES: readonly string[] = ['studio.access', 'setup.access'];

/**
 * The `systemPermissions` capabilities that exempt a caller from the mask
 * (ADR-0106 D4) — **derived**, never hand-kept.
 *
 * #7020 measured the two sets this platform actually had: the #6603 write gate
 * (`manage_metadata`) and this exemption list (`studio.access` / `setup.access`)
 * were disjoint apart from `admin_full_access` carrying all three, so
 * #6603's stated rationale — *"whoever can write a schema is whoever can see
 * the full schema"* — held only by that coincidence. A `manage_metadata`-only
 * caller passed every write gate and still read a PROJECTED schema, which is
 * precisely the GET → edit → PUT round trip that deletes the fields the caller
 * could not see.
 *
 * The maintainer's 2026-08-10 ruling makes the write gate authoritative and this
 * list a derivation of it, so the invariant holds **by construction**: the union
 * cannot drift from the write gate, because it is not written down twice.
 *
 * The derivation is one-directional on purpose — can-write implies can-see-all;
 * it does not imply can-see-all requires can-write. The read-only exemptions
 * above are preserved verbatim pending their follow-up ruling.
 *
 * The exemption is a **caller** property, not a route property: an exempt caller
 * hitting the public route gets the full schema, and a non-exempt caller gets
 * the projection on every route.
 */
export const OBJECT_SCHEMA_MASK_EXEMPT_CAPABILITIES: readonly string[] = [
    ...OBJECT_SCHEMA_WRITE_CAPABILITIES,
    ...OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES,
];

/**
 * Environment escape hatch for ADR-0106 D8 — a deployment that explicitly wants
 * an unmasked metadata plane.
 *
 * Named per AGENTS.md Prime Directive #9's "escape hatch / dangerous override"
 * shape (`OS_ALLOW_{X}`): deliberately ungrouped and scary-looking, because
 * turning it on re-opens a disclosure hole on purpose.
 */
export const OBJECT_SCHEMA_MASK_DISABLE_ENV = 'OS_ALLOW_UNMASKED_OBJECT_METADATA';

/** Why an exit is serving the document unprojected. */
export type ObjectSchemaMaskPassthroughReason =
    /** ADR-0106 D8 — the deployment opted out. */
    | 'disabled'
    /** ADR-0106 D6 tier 1 — no `security` service at all; the deployment has no FLS posture. */
    | 'no-service'
    /**
     * ADR-0106 D4 — `isSystem` or a platform-admin caller: the DEFINITION is
     * served whole, for authoring. [#22250] The runtime projections beside it
     * are not exempt — see {@link resolveObjectSchemaRuntimeView}.
     */
    | 'exempt'
    /** Not an object schema (no `fields` map to project). */
    | 'not-applicable';

/**
 * [#22250] What a D4-exempt caller's OWN field permission says about one
 * object — the answer the RUNTIME projections served beside the schema read
 * (the `sortability` envelope key), never the schema itself.
 *
 *  - `project` — the caller's readable fields: a runtime projection offers
 *    none outside them, because the data route refuses each one to this caller
 *    (a filter or sort on it answers `403`);
 *  - `undetermined` — the security service could not answer (`undefined`) or
 *    threw. The runtime projections are derived from the served document as it
 *    is, which D4 already serves whole to this caller; said once, at `warn`.
 */
export type ObjectSchemaRuntimeFieldPosture =
    | { kind: 'project'; readable: ReadonlySet<string> }
    | { kind: 'undetermined' };

/**
 * The FIELD half of {@link ObjectSchemaMaskPosture}: how one object's schema is
 * projected for a caller, the object-level verdict aside.
 */
export type ObjectSchemaFieldPosture =
    | {
        kind: 'passthrough';
        reason: ObjectSchemaMaskPassthroughReason;
        /**
         * [#22250] Set on an `exempt` posture only, for a caller exempt by
         * CAPABILITY ({@link OBJECT_SCHEMA_MASK_EXEMPT_CAPABILITIES}; never
         * `isSystem`, whom field-level security does not restrict at all) in a
         * deployment with a `security` service: asks that caller's own field
         * permission, for the runtime projections beside the schema. LAZY and
         * asked at most once, so an exit that serves no such projection (the
         * list read, the layered view) never pays for it, and it NEVER
         * rejects: D4's "a sick security service cannot fault an exempt caller"
         * holds. Read through {@link resolveObjectSchemaRuntimeView}.
         */
        runtime?: () => Promise<ObjectSchemaRuntimeFieldPosture>;
    }
    /** ADR-0106 D6 tier 2 — `getReadableFields` could not answer. */
    | { kind: 'undetermined' }
    | {
        kind: 'project';
        readable: ReadonlySet<string>;
        /**
         * [#21884] The same caller's readable fields on each OTHER object the
         * document's action params read through `objectOverride` — filled AFTER
         * the fetch by {@link relateObjectSchemaMaskPosture}, because only the
         * document says which objects those are. `undefined` for an object
         * whose set could not be determined. An object missing from the map
         * (or no map at all) reads the same way: a param reading it drops its
         * action — fail closed, never served on a guess.
         */
        related?: ReadonlyMap<string, ReadonlySet<string> | undefined>;
        /**
         * [#21884] This posture's own question — same caller, same service —
         * asked about another object: its readable fields, or `undefined` when
         * they cannot be determined. Set by
         * {@link resolveObjectSchemaMaskPosture}; read by
         * {@link relateObjectSchemaMaskPosture}. A posture without it relates
         * nothing.
         */
        relate?: (objectName: string) => Promise<ReadonlySet<string> | undefined>;
        /**
         * [#34901] The names of the document's `_withheldFields` read
         * decoration this caller may be told about — the security service's
         * `getMetadataReadableWithheldFields` answer, asked by
         * {@link resolveObjectSchemaMaskPosture}. An entry not in it is
         * dropped by {@link applyObjectSchemaMask}; absent (a posture built
         * anywhere else, or a service that could not answer) drops every
         * entry, which fails closed.
         */
        withheldReadable?: ReadonlySet<string>;
    };

/**
 * The decision {@link resolveObjectSchemaMaskPosture} reaches for one caller ×
 * one object, BEFORE the document is fetched.
 *
 * [ADR-0106, amended by ruling record 6787890900] `hidden` — the caller may
 * not read the object at all. Every schema-serving outlet leaves it out of its
 * lists and answers a read of it exactly as it answers a name that names no
 * object. `fields` is the field posture the same caller has on it, for the
 * doors that judge an ACTION against its object's projection
 * ({@link objectSchemaFieldPosture}) — ⛔ never for a door that serves the
 * object's schema.
 */
export type ObjectSchemaMaskPosture =
    | ObjectSchemaFieldPosture
    | { kind: 'hidden'; fields: ObjectSchemaFieldPosture };

/**
 * The field half of a posture: the posture itself, or the field posture a
 * `hidden` one carries. Asked by the doors that judge an action against its
 * object's projection, whose verdicts the object-level rule does not move;
 * ⛔ never by a door that serves the object's schema.
 */
export function objectSchemaFieldPosture(posture: ObjectSchemaMaskPosture): ObjectSchemaFieldPosture {
    return posture.kind === 'hidden' ? posture.fields : posture;
}

/** A posture that serves the document unchanged and needs no fingerprint. */
export const OBJECT_SCHEMA_MASK_NOT_APPLICABLE: ObjectSchemaMaskPosture =
    { kind: 'passthrough', reason: 'not-applicable' };

/**
 * ADR-0106 D6 tier 3 — the security service **threw** while evaluating the
 * caller's readable set.
 *
 * An unhealthy security service must not auto-open a disclosure hole, and the
 * only safe closed form is an error: visible, retryable, never cached. Exits
 * translate this to 5xx. They must never fall back to the unmasked body (D3's
 * fetch → mask → send ordering is what makes that impossible) and never answer
 * an empty-fields 200, which is both a silently wrong UI and cacheable poison.
 */
export class ObjectSchemaMaskEvaluationError extends Error {
    readonly objectName: string;
    /** The error the security service threw, kept for the operator-side log. */
    readonly evaluationError: unknown;

    constructor(objectName: string, evaluationError?: unknown) {
        super(
            `[ADR-0106] Field visibility for object '${objectName}' could not be evaluated; `
            + 'refusing to serve the object schema rather than disclose unmasked fields.',
        );
        this.name = 'ObjectSchemaMaskEvaluationError';
        this.objectName = objectName;
        this.evaluationError = evaluationError;
    }
}

/**
 * Is per-caller object-schema masking on for this deployment (ADR-0106 D8)?
 *
 * Default **on** — masking is the platform default and ships with the current
 * major. `configured === false` (the REST layer's `metadata.maskObjectFields`)
 * or {@link OBJECT_SCHEMA_MASK_DISABLE_ENV} opts out.
 *
 * @param configured Per-server config value, when the exit has one.
 * @param env Environment bag; defaults to `process.env` where one exists.
 */
export function isObjectSchemaMaskingEnabled(
    configured?: boolean,
    env?: Record<string, string | undefined>,
): boolean {
    if (configured === false) return false;
    const bag = env ?? (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    const raw = bag?.[OBJECT_SCHEMA_MASK_DISABLE_ENV];
    if (typeof raw === 'string' && raw.trim() !== '' && raw.trim() !== '0' && raw.trim().toLowerCase() !== 'false') {
        return false;
    }
    return true;
}

/**
 * Is this caller exempt from the mask (ADR-0106 D4)?
 *
 * `isSystem` (which `getReadableFields` already bypasses) plus any caller in
 * {@link OBJECT_SCHEMA_MASK_EXEMPT_CAPABILITIES} — i.e. anyone the #6603 write
 * gate admits ({@link OBJECT_SCHEMA_WRITE_CAPABILITIES}) OR one of the named
 * read-only exemptions ({@link OBJECT_SCHEMA_READ_ONLY_EXEMPT_CAPABILITIES}),
 * judged by the same `systemPermissions` reading the `app` filter uses.
 *
 * The write half is what makes "whoever can write a schema can see all of it"
 * true by construction rather than by two lists staying coincidentally equal
 * (#7020's ruling); it is also what keeps a masked read from being PUT back
 * verbatim and silently deleting the invisible fields.
 */
export function isObjectSchemaMaskExempt(context: unknown): boolean {
    if (!context || typeof context !== 'object') return false;
    const ctx = context as { isSystem?: unknown; systemPermissions?: unknown };
    if (ctx.isSystem === true) return true;
    return holdsObjectSchemaMaskExemptCapability(ctx);
}

/**
 * The capability half of {@link isObjectSchemaMaskExempt} — the one reading of
 * `systemPermissions` against {@link OBJECT_SCHEMA_MASK_EXEMPT_CAPABILITIES}.
 * [#22250] {@link resolveObjectSchemaMaskPosture} asks it alone to decide
 * whether an exempt caller's field permission is worth asking: a caller exempt
 * only as `isSystem` is one field-level security never restricts.
 */
function holdsObjectSchemaMaskExemptCapability(context: { systemPermissions?: unknown }): boolean {
    if (!Array.isArray(context.systemPermissions)) return false;
    return context.systemPermissions.some(
        (p) => typeof p === 'string' && OBJECT_SCHEMA_MASK_EXEMPT_CAPABILITIES.includes(p),
    );
}

/**
 * The `security` service surface this projection consumes.
 *
 * Deliberately structural and all-optional: the service is absent in
 * deployments without `plugin-security`, and a partial implementation must
 * degrade rather than lie (the contract's own feature-detection rule).
 */
export interface ObjectSchemaMaskSecuritySurface {
    /** #3547 — the authoritative readable-column set; `undefined` = no answer. */
    getReadableFields?(object: string, context?: unknown): Promise<string[] | undefined> | string[] | undefined;
    /**
     * [ADR-0106 D7] The metadata-plane variant: identical to
     * {@link getReadableFields} except that a caller resolving to **zero**
     * permission sets goes through the same fallback-set resolution
     * `/auth/me/permissions` uses, instead of falling open to the full field
     * set. Preferred when present; exits fall back to `getReadableFields`.
     */
    getMetadataReadableFields?(object: string, context?: unknown): Promise<string[] | undefined> | string[] | undefined;
    /**
     * [ADR-0106 D1, #34901] Which of the fields a disabled package withholds
     * from `object` (its served read's `_withheldFields` decoration) may be
     * disclosed to the caller, judged against the STORAGE definition. Asked
     * once per `project` posture. Absent, `undefined` or a throw: no entry is
     * disclosed (fail closed).
     */
    getMetadataReadableWithheldFields?(object: string, context?: unknown): Promise<string[] | undefined> | string[] | undefined;
    /**
     * [ADR-0106, amended by ruling record 6787890900] The object-level read
     * admission — the data plane's own answer to "may this caller read this
     * object at all". Only `true` admits; a throw is an evaluation failure.
     */
    canReadObject?(object: string, context?: unknown): Promise<boolean> | boolean;
}

/**
 * [ADR-0106 amendment, exception by maintainer decision 6840464379] The kernel
 * service an object's `schemaReadDelegate` names: the authority on which
 * callers, refused by the object read check, are still served the object's
 * DEFINITION — the callers the service's own door serves the object's rows to.
 *
 * Asked only after `canReadObject` has refused the caller, with the caller's
 * own context. Only `true` admits, and what it admits is the definition,
 * projected by the caller's field posture exactly as for a reader of the
 * object: the data door's answer about the rows does not move. A delegate
 * answers for the objects it owns and `false` for any other name, since any
 * object may name it. A throw is an evaluation fault (5xx), never "absent".
 */
export interface ObjectSchemaReadDelegate {
    authorizeSchemaRead(objectName: string, context: unknown): Promise<boolean> | boolean;
}

/**
 * Where {@link resolveObjectSchemaMaskPosture} finds an object's declared
 * schema-read delegate (decision 6840464379): the name its live registered
 * definition declares in `schemaReadDelegate`, and the kernel service
 * registered under that name, both for the request's environment. Each
 * schema-serving transport builds ONE with {@link objectSchemaReadDelegateSource}
 * and hands it to every posture it resolves, so no outlet can disagree about
 * the exception. An outlet that hands none applies no exception: the object
 * stays absent for the caller the read check refuses, which fails closed.
 */
export interface ObjectSchemaReadDelegateSource {
    /** The service the object's registered definition names in `schemaReadDelegate`, or `undefined`. */
    declaredDelegate(objectName: string): Promise<string | undefined> | string | undefined;
    /** The kernel service registered under `name` in the request's environment, or `undefined`. */
    service(name: string): Promise<unknown> | unknown;
}

/**
 * Build a transport's {@link ObjectSchemaReadDelegateSource} from its two
 * lookups: the data engine (whose `getSchema` answers the registry as it is at
 * the call — never a set collected at boot, which a later registration or a
 * removed declaration would contradict) and the kernel service lookup. The
 * engine is resolved once, on the first object that needs it; the name is read
 * on every call.
 */
export function objectSchemaReadDelegateSource(lookups: {
    /** The request's environment's data engine (`objectql`), or `undefined`. */
    engine: () => Promise<unknown> | unknown;
    /** The kernel service registered under `name` in the request's environment, or `undefined`. */
    service: (name: string) => Promise<unknown> | unknown;
}): ObjectSchemaReadDelegateSource {
    let engine: Promise<unknown> | undefined;
    return {
        async declaredDelegate(objectName) {
            engine ??= Promise.resolve().then(lookups.engine);
            const registry = (await engine) as { getSchema?: (name: string) => unknown } | null | undefined;
            const definition = typeof registry?.getSchema === 'function'
                ? registry.getSchema(objectName) as { schemaReadDelegate?: unknown } | null | undefined
                : undefined;
            const declared = definition?.schemaReadDelegate;
            return typeof declared === 'string' && declared !== '' ? declared : undefined;
        },
        service: (name) => lookups.service(name),
    };
}

/** Structured-degradation sink for ADR-0106 D6's middle tier. */
export interface ObjectSchemaMaskTelemetry {
    /** A `warn`-level structured record (functional degradation, not durability loss). */
    warn?(message: string, meta: Record<string, unknown>): void;
    /** A monotonic counter increment. */
    counter?(name: string, labels: Record<string, string>): void;
}

/** Metric name for the D6 middle tier — a deployment living here is an operational condition. */
export const OBJECT_SCHEMA_MASK_UNDETERMINED_METRIC = 'objectstack_meta_field_visibility_undetermined_total';

/**
 * Decide the masking posture for one caller × one object, BEFORE the document
 * is fetched (ADR-0106 D2/D4/D6/D7/D8).
 *
 * Resolving first is what lets an exit keep today's exact cached-read code path
 * when the answer is `passthrough` — the byte-identical guarantee D3 promises
 * unrestricted callers is a property of the code path, not just of the body.
 *
 * [ruling record 6787890900] For a caller the mask applies to, it also decides
 * whether the object exists for them at all: `hidden` when the security
 * service's object-level read admission (`canReadObject`) does not admit
 * them. The D4 exemptions and the D8 switch precede it unchanged. [decision
 * 6840464379] The one exception: an object whose owner declares a
 * `schemaReadDelegate` is served, field-projected, to the caller that delegate
 * admits ({@link admittedBySchemaReadDelegate}); `schemaReadDelegates` is where
 * the declaration is found.
 *
 * @throws {ObjectSchemaMaskEvaluationError} when the security service throws
 *   evaluating either the caller's readable fields or their object read, or a
 *   declared schema-read delegate throws.
 */
export async function resolveObjectSchemaMaskPosture(input: {
    /** Object machine name (`req.params.name`). */
    objectName: string;
    /** The caller's execution context, or `undefined` when it could not be resolved. */
    context: unknown;
    /** The registered `security` service, or `undefined` when none is. */
    security: ObjectSchemaMaskSecuritySurface | undefined;
    /** {@link isObjectSchemaMaskingEnabled} for this deployment. */
    enabled: boolean;
    /** Optional sink for the D6 middle tier. */
    telemetry?: ObjectSchemaMaskTelemetry;
    /**
     * [decision 6840464379] Where an object's declared `schemaReadDelegate` is
     * found; absent, no delegate is asked and a refused object stays absent.
     */
    schemaReadDelegates?: ObjectSchemaReadDelegateSource;
}): Promise<ObjectSchemaMaskPosture> {
    const { objectName, context, security, enabled, telemetry, schemaReadDelegates } = input;
    if (!enabled) return { kind: 'passthrough', reason: 'disabled' };

    const ask = typeof security?.getMetadataReadableFields === 'function'
        ? security.getMetadataReadableFields.bind(security)
        : (typeof security?.getReadableFields === 'function' ? security.getReadableFields.bind(security) : undefined);

    // D4 — a caller property. Checked before the service call so an exempt
    // caller costs nothing and cannot be turned into an error by a sick
    // security service.
    if (isObjectSchemaMaskExempt(context)) {
        // [#22250] The exemption is the DEFINITION's (Studio/Setup authoring
        // needs the whole schema, and a projected one PUT back deletes what it
        // withheld). It is not the runtime projections': they keep this
        // caller's own field permission, asked lazily — see `runtime`.
        return ask && holdsObjectSchemaMaskExemptCapability(context as { systemPermissions?: unknown })
            ? { kind: 'passthrough', reason: 'exempt', runtime: runtimeFieldPostureAsker(objectName, context, ask, telemetry) }
            : { kind: 'passthrough', reason: 'exempt' };
    }
    const canRead = typeof security?.canReadObject === 'function'
        ? security.canReadObject.bind(security)
        : undefined;
    const askWithheld = typeof security?.getMetadataReadableWithheldFields === 'function'
        ? security.getMetadataReadableWithheldFields.bind(security)
        : undefined;
    const fields = await resolveFieldPosture(objectName, context, ask, telemetry, askWithheld);

    // [ruling record 6787890900] An object the caller may not read does not
    // exist for them on any schema-serving outlet. Decided HERE, once, so no
    // two outlets can disagree. Asked after the field posture on purpose: a
    // security service that cannot evaluate this caller fails there first, as
    // the D6 tier-3 fault, rather than reaching an object verdict at all.
    let posture: ObjectSchemaMaskPosture = fields;
    if (canRead) {
        let admitted: unknown;
        try {
            admitted = await canRead(objectName, context);
        } catch (error) {
            // D6 — an admission that throws is the 5xx fault, never "unknown".
            // (One that folds its own fault into `false` is answered as that
            // `false`: the object is absent, which fails closed.)
            throw new ObjectSchemaMaskEvaluationError(objectName, error);
        }
        // [decision 6840464379] The one exception, declared by the object's
        // owner: its `schemaReadDelegate` may serve the definition — and only
        // the definition, projected by this caller's field posture — to the
        // callers its own door serves the rows to. Asked only after the read
        // check refused, so it can widen nothing a reader is not already
        // served; and never on an undetermined field posture, which would
        // serve the definition unmasked (D6 tier 2): it stays absent then.
        if (admitted !== true) {
            const delegated = fields.kind !== 'undetermined'
                && await admittedBySchemaReadDelegate(objectName, context, schemaReadDelegates, telemetry);
            if (!delegated) posture = { kind: 'hidden', fields };
        }
    } else if (ask) {
        // A security service with a field posture and no object-level read
        // admission: object visibility is not narrowed in this deployment —
        // said once, at warn, naming the member it lacks.
        warnNoObjectReadAdmissionOnce(security as object, telemetry);
    }
    if (fields.kind === 'undetermined') reportUndeterminedFields(objectName, posture.kind === 'hidden', telemetry);
    return posture;
}

/** The security services {@link warnNoObjectReadAdmissionOnce} has already named. */
const noObjectReadAdmissionWarned = new WeakSet<object>();

/**
 * [ruling record 6787890900] The once-per-service notice for a security service
 * that answers field visibility but offers no `canReadObject`: every object
 * the field posture admits is served, as before the amendment. Keyed on the
 * service instance — a kernel's service lives as long as the kernel — so it is
 * said once, not once per request.
 */
function warnNoObjectReadAdmissionOnce(security: object, telemetry: ObjectSchemaMaskTelemetry | undefined): void {
    if (noObjectReadAdmissionWarned.has(security) || typeof telemetry?.warn !== 'function') return;
    noObjectReadAdmissionWarned.add(security);
    telemetry.warn(
        '[ADR-0106] the security service offers no object-level read admission (`canReadObject`) — '
        + 'object schemas are served to every caller the field mask serves; object visibility is not narrowed '
        + 'until the service implements it',
        { decision: 'object-visibility-not-narrowed' },
    );
}

/** The declared delegates {@link admittedBySchemaReadDelegate} has already named as unusable, per object. */
const unusableSchemaReadDelegateWarned = new Set<string>();

/**
 * [decision 6840464379] Does the object's declared `schemaReadDelegate` serve
 * its definition to this caller, whom the object read check refused?
 *
 * `false` — the object stays absent — when no source is handed, when the
 * object declares no delegate, and when the declared service is not registered
 * or does not implement `authorizeSchemaRead` (fails closed, said once per
 * object at warn, naming the service). Only a literal `true` admits. A lookup
 * or a verdict that throws is the D6 tier-3 fault, as a throwing
 * `canReadObject` is: an outlet answers 5xx, never a false "no such object".
 */
async function admittedBySchemaReadDelegate(
    objectName: string,
    context: unknown,
    source: ObjectSchemaReadDelegateSource | undefined,
    telemetry: ObjectSchemaMaskTelemetry | undefined,
): Promise<boolean> {
    if (!source) return false;
    try {
        const name = await source.declaredDelegate(objectName);
        if (typeof name !== 'string' || name === '') return false;
        const delegate = (await source.service(name)) as Partial<ObjectSchemaReadDelegate> | null | undefined;
        if (typeof delegate?.authorizeSchemaRead !== 'function') {
            const key = `${objectName}\u0000${name}`;
            if (!unusableSchemaReadDelegateWarned.has(key)) {
                unusableSchemaReadDelegateWarned.add(key);
                telemetry?.warn?.(
                    `[ADR-0106] object '${objectName}' names '${name}' as its schemaReadDelegate, but no registered `
                    + 'service by that name implements `authorizeSchemaRead` — the object stays absent for every caller '
                    + 'who may not read it. Register the service, or remove the declaration.',
                    { object: objectName, delegate: name, decision: 'answer-absent' },
                );
            }
            return false;
        }
        return (await delegate.authorizeSchemaRead(objectName, context)) === true;
    } catch (error) {
        throw new ObjectSchemaMaskEvaluationError(objectName, error);
    }
}

/**
 * D6 tier 2's structured notice and metric, said once the object verdict is
 * known, so the line names what the caller is actually answered: the schema
 * unmasked, or — for an object they may not read — nothing at all.
 */
function reportUndeterminedFields(objectName: string, hidden: boolean, telemetry: ObjectSchemaMaskTelemetry | undefined): void {
    telemetry?.warn?.(
        hidden
            ? '[ADR-0106] object-schema field visibility undetermined — the caller may not read the object, '
                + 'so it is answered as absent and nothing of its schema is served'
            : '[ADR-0106] object-schema field visibility undetermined — serving the UNMASKED schema; '
                + 'response downgraded to `private, no-store` and no shared ETag is emitted',
        { object: objectName, decision: hidden ? 'answer-absent' : 'serve-unmasked' },
    );
    telemetry?.counter?.(OBJECT_SCHEMA_MASK_UNDETERMINED_METRIC, { object: objectName });
}

/** The field half of {@link resolveObjectSchemaMaskPosture}, for a caller the mask applies to. */
async function resolveFieldPosture(
    objectName: string,
    context: unknown,
    ask: ((object: string, context?: unknown) => Promise<string[] | undefined> | string[] | undefined) | undefined,
    telemetry: ObjectSchemaMaskTelemetry | undefined,
    askWithheld?: (object: string, context?: unknown) => Promise<string[] | undefined> | string[] | undefined,
): Promise<ObjectSchemaFieldPosture> {
    // D6 tier 1 — no FLS posture in this deployment at all. The data plane does
    // not mask either, so tightening the metadata plane alone would be theater.
    if (!ask) return { kind: 'passthrough', reason: 'no-service' };

    let readable: string[] | undefined;
    try {
        readable = await ask(objectName, context);
    } catch (error) {
        // D6 tier 3 — an unhealthy security service must not auto-open.
        throw new ObjectSchemaMaskEvaluationError(objectName, error);
    }

    if (!Array.isArray(readable)) {
        // D6 tier 2 — the field universe is unresolvable (registry hydration).
        // Fail OPEN, loudly: failing closed here bricks every render of the
        // object for every user and risks a bootstrap deadlock, because
        // permission sets are themselves metadata. The notice and the metric
        // are said by the caller once the object verdict is known
        // ({@link reportUndeterminedFields}).
        return { kind: 'undetermined' };
    }

    // [#21884] The same question about another object, for the action params
    // that read one through `objectOverride`. Unlike this object's own D6
    // tiers, an answer it cannot get WITHHOLDS what depends on it — the
    // actions reading that object — rather than opening the document or
    // refusing it: nothing about the other object is served on a guess, and
    // the rest of this document does not depend on it. Said once per object.
    const relate = async (related: string): Promise<ReadonlySet<string> | undefined> => {
        let answer: string[] | undefined;
        try {
            answer = await ask(related, context);
        } catch (error) {
            telemetry?.warn?.(
                '[ADR-0106] field visibility on a related object could not be evaluated — '
                + 'the actions whose params read it through `objectOverride` are withheld',
                { object: objectName, related, decision: 'withhold-actions', error: String(error) },
            );
            return undefined;
        }
        if (!Array.isArray(answer)) {
            telemetry?.warn?.(
                '[ADR-0106] field visibility on a related object undetermined — '
                + 'the actions whose params read it through `objectOverride` are withheld',
                { object: objectName, related, decision: 'withhold-actions' },
            );
            telemetry?.counter?.(OBJECT_SCHEMA_MASK_UNDETERMINED_METRIC, { object: related });
            return undefined;
        }
        return new Set(answer);
    };

    const withheldReadable = await resolveWithheldReadable(objectName, context, askWithheld, telemetry);
    return { kind: 'project', readable: new Set(readable), relate, withheldReadable };
}

/**
 * [#34901] The `_withheldFields` entries a `project` caller may be told about:
 * the security service's `getMetadataReadableWithheldFields` answer for this
 * object. A service without the member, an answer that is not a list, and a
 * throw all answer the empty set, so {@link applyObjectSchemaMask} drops every
 * entry — fail closed, because the decoration is a client hint and serving it
 * on a guess discloses a field's existence (ADR-0106 D1). Unlike the field
 * question's D6 tiers, a fault here neither opens the document nor fails the
 * request: nothing the caller needs depends on it. A throw is said at warn.
 */
async function resolveWithheldReadable(
    objectName: string,
    context: unknown,
    askWithheld: ((object: string, context?: unknown) => Promise<string[] | undefined> | string[] | undefined) | undefined,
    telemetry: ObjectSchemaMaskTelemetry | undefined,
): Promise<ReadonlySet<string>> {
    if (!askWithheld) return NO_WITHHELD_READABLE;
    let answer: string[] | undefined;
    try {
        answer = await askWithheld(objectName, context);
    } catch (error) {
        telemetry?.warn?.(
            '[ADR-0106] the fields a disabled package withholds could not be judged for this caller — '
            + 'every `_withheldFields` entry is dropped from the served object',
            { object: objectName, decision: 'drop-withheld-fields', error: String(error) },
        );
        return NO_WITHHELD_READABLE;
    }
    return Array.isArray(answer) ? new Set(answer.filter((name): name is string => typeof name === 'string')) : NO_WITHHELD_READABLE;
}

/** The empty `withheldReadable` answer: no `_withheldFields` entry is disclosed. */
const NO_WITHHELD_READABLE: ReadonlySet<string> = new Set<string>();

/** [#34901] The read decoration naming a disabled package's withheld fields, as `packages/spec` declares it. */
const WITHHELD_FIELDS_DECORATION = '_withheldFields' satisfies MetadataReadDecoration;

/**
 * Qualifies a dropped `_withheldFields` entry in the D3 fingerprint. `:` occurs
 * in no field or object machine name, so the entry can never hash equal to a
 * field the mask removed (a bare name), an `objectOverride` read
 * (`object.field`) or a runtime-view entry (`@runtime:NAME`).
 */
const WITHHELD_FINGERPRINT_QUALIFIER = 'withheld:';

/**
 * [#34901] The `_withheldFields` entries of `rec` the posture does not admit,
 * sorted. Empty when the document carries no such decoration (the one shape
 * `packages/spec` declares is a record keyed by field name).
 */
function droppedWithheldFields(rec: Record<string, unknown>, withheldReadable: ReadonlySet<string> | undefined): string[] {
    const withheld = rec[WITHHELD_FIELDS_DECORATION];
    if (!withheld || typeof withheld !== 'object' || Array.isArray(withheld)) return [];
    return Object.keys(withheld).filter((name) => !withheldReadable?.has(name)).sort();
}

/**
 * [#34901] `projected` with the `_withheldFields` entries in `dropped` removed,
 * and the decoration removed entirely when none is left (a served read carries
 * it only when something is withheld). Mutates `projected`, which is always a
 * fresh copy of the served document.
 */
function dropWithheldFields(projected: Record<string, unknown>, dropped: readonly string[]): void {
    if (dropped.length === 0) return;
    const withheld = projected[WITHHELD_FIELDS_DECORATION] as Record<string, unknown>;
    const drop = new Set(dropped);
    const kept = Object.fromEntries(Object.entries(withheld).filter(([name]) => !drop.has(name)));
    if (Object.keys(kept).length === 0) delete projected[WITHHELD_FIELDS_DECORATION];
    else projected[WITHHELD_FIELDS_DECORATION] = kept;
}

/** [#39738] The read decoration naming each served validation rule's package, as `packages/spec` declares it. */
const VALIDATION_RULE_PROVENANCE_DECORATION = '_validationRuleProvenance' satisfies MetadataReadDecoration;

/**
 * Qualify a dropped `_validationRuleProvenance` entry in the D3 fingerprint:
 * an `active` entry as `provenance:NAME`, a `held` one as
 * `provenance-held:NAME` (a held copy shares its name with the packaged rule
 * that runs, so the two must not hash equal). `:` occurs in no field or
 * object machine name, and both differ from `withheld:` and `@runtime:`.
 */
const PROVENANCE_FINGERPRINT_QUALIFIER = 'provenance:';
const HELD_PROVENANCE_FINGERPRINT_QUALIFIER = 'provenance-held:';

/** The `name` of each entry of a `validations` array, in order; nothing for any other shape. */
function validationRuleNames(validations: unknown): Set<string> {
    const names = new Set<string>();
    if (!Array.isArray(validations)) return names;
    for (const rule of validations) {
        const name = rule && typeof rule === 'object' ? (rule as { name?: unknown }).name : undefined;
        if (typeof name === 'string') names.add(name);
    }
    return names;
}

/**
 * [#39738] The `_validationRuleProvenance` decoration of `source` reconciled
 * with the `validations` a `project` caller is served (`projectedValidations`):
 *
 * - an `active` entry stays only while its rule is still in the projected
 *   `validations` — a rule the mask dropped (it reads a denied field) is not
 *   named beside the body that no longer carries it;
 * - every `held` entry goes when the caller is denied any field: it names a
 *   `.custom` copy whose body the served document never carried, so the mask
 *   cannot judge which fields it reads (fail closed);
 * - an entry of any other shape goes.
 *
 * The decoration is judged here, never by the reference scrub: read as an
 * unclassified key there, a denied field called `name`, `state` or `active`
 * would remove it whole, and its absence says "no package extends the object".
 * `kept` is `undefined` when the source carries no decoration (nothing to
 * serve) or when no entry is left — every rule this caller is served is then
 * covered by no entry, which is what absence states. `dropped` is each removed
 * entry, qualified for the fingerprint, sorted.
 */
function reconcileValidationRuleProvenance(
    source: Record<string, unknown>,
    projectedValidations: unknown,
    deniesAnyField: boolean,
): { present: boolean; kept: unknown[] | undefined; dropped: string[] } {
    if (!Object.prototype.hasOwnProperty.call(source, VALIDATION_RULE_PROVENANCE_DECORATION)) {
        return { present: false, kept: undefined, dropped: [] };
    }
    const entries = source[VALIDATION_RULE_PROVENANCE_DECORATION];
    if (!Array.isArray(entries)) return { present: true, kept: undefined, dropped: [] };
    const served = validationRuleNames(projectedValidations);
    const kept: unknown[] = [];
    const dropped: string[] = [];
    for (const entry of entries) {
        const e = entry && typeof entry === 'object' ? entry as { name?: unknown; state?: unknown } : undefined;
        const name = typeof e?.name === 'string' ? e.name : undefined;
        if (name !== undefined && e?.state === 'active' && served.has(name)) {
            kept.push(entry);
        } else if (name !== undefined && e?.state === 'held' && !deniesAnyField) {
            kept.push(entry);
        } else if (name !== undefined) {
            dropped.push(`${e?.state === 'held' ? HELD_PROVENANCE_FINGERPRINT_QUALIFIER : PROVENANCE_FINGERPRINT_QUALIFIER}${name}`);
        }
    }
    dropped.sort();
    return { present: true, kept: kept.length === 0 ? undefined : kept, dropped };
}

/**
 * `projected` with the `_validationRuleProvenance` decoration set to `kept`
 * (removed when `undefined`), at the position the source document had it, so
 * a masked body differs from the full one only where something was removed.
 */
function placeValidationRuleProvenance(
    source: Record<string, unknown>,
    projected: Record<string, unknown>,
    kept: unknown[] | undefined,
): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
        if (key === VALIDATION_RULE_PROVENANCE_DECORATION) {
            if (kept !== undefined) out[key] = kept;
        } else if (Object.prototype.hasOwnProperty.call(projected, key)) {
            out[key] = projected[key];
        }
    }
    for (const key of Object.keys(projected)) {
        if (!Object.prototype.hasOwnProperty.call(out, key) && key !== VALIDATION_RULE_PROVENANCE_DECORATION) out[key] = projected[key];
    }
    return out;
}

/**
 * [#21884] Complete a `project` posture for the document it is about to mask:
 * resolve the caller's readable fields on every OTHER object the document's
 * action params read through `objectOverride` (ADR-0106 D1 judges such a param
 * against the object it names, not this one).
 *
 * Called by every exit AFTER its fetch and BEFORE {@link applyObjectSchemaMask}
 * — only the document says which objects those are, so this half cannot ride
 * the posture resolved before the fetch (D3). Any posture but `project`, and a
 * document with no such read, comes back as given (same reference). Objects
 * already related are not asked again, so one posture related over several
 * documents (a layered read's layers) asks each object once. Never throws: an
 * object it cannot resolve is related as `undefined`, which withholds the
 * actions that read it.
 */
export async function relateObjectSchemaMaskPosture(
    posture: ObjectSchemaMaskPosture,
    ...documents: unknown[]
): Promise<ObjectSchemaMaskPosture> {
    if (posture.kind !== 'project') return posture;
    const targets = new Set<string>();
    for (const document of documents) {
        for (const read of objectOverrideReads(document)) {
            // [#41415] Never asked: no caller is related on it, so it stays unreadable (fail closed).
            if (read.object === UNATTRIBUTED_READ.object) continue;
            if (!posture.related?.has(read.object)) targets.add(read.object);
        }
    }
    if (targets.size === 0) return posture;
    const related = new Map(posture.related ?? []);
    for (const object of targets) {
        related.set(object, posture.relate ? await posture.relate(object) : undefined);
    }
    return { ...posture, related };
}

/**
 * [#22250] The lazy, memoised question an `exempt` posture's `runtime` asks:
 * the same `ask` the mask asks a non-exempt caller (so one field permission
 * yields one runtime answer whatever the caller's class), settled into
 * {@link ObjectSchemaRuntimeFieldPosture}. It never rejects — an `undefined`
 * answer and a throw both settle `undetermined`, warned once — because the
 * exempt caller's DEFINITION read must not become a fault (D4).
 */
function runtimeFieldPostureAsker(
    objectName: string,
    context: unknown,
    ask: (object: string, context?: unknown) => Promise<string[] | undefined> | string[] | undefined,
    telemetry: ObjectSchemaMaskTelemetry | undefined,
): () => Promise<ObjectSchemaRuntimeFieldPosture> {
    let settled: Promise<ObjectSchemaRuntimeFieldPosture> | undefined;
    const settle = async (): Promise<ObjectSchemaRuntimeFieldPosture> => {
        let readable: string[] | undefined;
        try {
            readable = await ask(objectName, context);
        } catch (error) {
            telemetry?.warn?.(
                '[ADR-0106] field visibility for a D4-exempt caller could not be evaluated — the schema is '
                + 'served whole as D4 rules, and the runtime projections beside it are derived from it unprojected',
                { object: objectName, decision: 'runtime-projections-unprojected', error: String(error) },
            );
            return { kind: 'undetermined' };
        }
        if (!Array.isArray(readable)) {
            telemetry?.warn?.(
                '[ADR-0106] field visibility for a D4-exempt caller undetermined — the schema is served whole '
                + 'as D4 rules, and the runtime projections beside it are derived from it unprojected',
                { object: objectName, decision: 'runtime-projections-unprojected' },
            );
            telemetry?.counter?.(OBJECT_SCHEMA_MASK_UNDETERMINED_METRIC, { object: objectName });
            return { kind: 'undetermined' };
        }
        return { kind: 'project', readable: new Set(readable) };
    };
    return () => (settled ??= settle());
}

/**
 * Qualifies a field withheld from the runtime view ONLY in
 * {@link ObjectSchemaRuntimeView.fingerprint}. `@` occurs in no field or object
 * machine name, so the entry can never hash equal to a field the DEFINITION
 * mask withheld (a bare name) or an `objectOverride` read (`object.field`):
 * an exempt caller and a projected caller denied the same field are served
 * different bodies, and so must never share a validator.
 */
const RUNTIME_VIEW_FINGERPRINT_QUALIFIER = '@runtime:';

/** The view {@link resolveObjectSchemaRuntimeView} answers. */
export interface ObjectSchemaRuntimeView<T> {
    /**
     * The document the runtime projections derive from — the served one itself
     * (same reference) unless this caller is D4-exempt and their own field
     * permission withholds some of its fields, then a copy without those
     * `fields` entries. ⛔ Never a served body: only `fields` is narrowed.
     */
    document: T;
    /** The fields withheld from the runtime view only, sorted. Empty for every caller the definition mask projects. */
    withheld: readonly string[];
    /**
     * {@link objectFieldVisibilityFingerprint} over {@link withheld}, each entry
     * qualified so it cannot collide with the definition mask's own; `''` when
     * nothing is withheld. An exit that validates the served body folds it into
     * the ETag beside the definition's ({@link foldVisibilityFingerprintIntoEtag}),
     * because the runtime projections are part of that body.
     */
    fingerprint: string;
}

/**
 * [#22250] The view of a served object schema that the RUNTIME projections
 * beside it — today the `sortability` envelope key — are derived from.
 *
 * For every caller the definition mask projects, and for every posture that
 * serves the schema unmasked for a DEPLOYMENT reason (D6 tiers 1–2, D8), that
 * view is the served document itself: what the caller is served IS what their
 * field permission admits, or the deployment has no answer to give.
 *
 * A D4-exempt caller is served the definition whole, for authoring — and that
 * is all D4 exempts. Their field permission still binds the data route (a
 * filter or sort on an unreadable field answers `403`), so a projection a
 * runtime client builds affordances from must not offer what that route
 * refuses them. For such a caller this asks the posture's `runtime` and keeps
 * only the `fields` their permission reads, exactly the field set a non-exempt
 * caller holding the same permission is served — one field permission, one
 * runtime projection, whatever the caller's class.
 *
 * Asks the security service only for an exempt posture carrying `runtime` and a
 * document that has a `fields` record; never rejects.
 */
export async function resolveObjectSchemaRuntimeView<T>(
    document: T,
    posture: ObjectSchemaMaskPosture,
): Promise<ObjectSchemaRuntimeView<T>> {
    const unchanged: ObjectSchemaRuntimeView<T> = { document, withheld: [], fingerprint: '' };
    if (posture.kind !== 'passthrough' || !posture.runtime) return unchanged;
    if (!document || typeof document !== 'object' || Array.isArray(document)) return unchanged;
    const rec = document as unknown as Record<string, unknown>;
    const fields = rec.fields;
    // The one `fields` shape `packages/spec` declares — the same reading as
    // {@link applyObjectSchemaMask}, and nothing to ask about without it.
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return unchanged;

    const runtime = await posture.runtime();
    if (runtime.kind !== 'project') return unchanged;

    const kept: Record<string, unknown> = {};
    const withheld: string[] = [];
    for (const [name, def] of Object.entries(fields as Record<string, unknown>)) {
        if (runtime.readable.has(name)) kept[name] = def;
        else withheld.push(name);
    }
    if (withheld.length === 0) return unchanged;
    withheld.sort();
    return {
        document: { ...rec, fields: kept } as unknown as T,
        withheld,
        fingerprint: objectFieldVisibilityFingerprint(
            withheld.map((name) => `${RUNTIME_VIEW_FINGERPRINT_QUALIFIER}${name}`),
        ),
    };
}

/** The result of projecting one document. */
export interface ObjectSchemaMaskResult<T> {
    /** The document to serve. Same reference when nothing was removed. */
    document: T;
    /** Field names removed, sorted. Empty for an unrestricted caller. */
    denied: readonly string[];
    /**
     * {@link objectFieldVisibilityFingerprint} over {@link denied}, the
     * `objectOverride` reads withheld (as `object.field`, #21884), the
     * `_withheldFields` entries dropped (as `withheld:NAME`, #34901) and the
     * `_validationRuleProvenance` entries dropped (as `provenance:NAME` /
     * `provenance-held:NAME`, #39738); `''` when nothing was removed.
     */
    fingerprint: string;
    /**
     * True when the projection would have left the schema with **no** fields at
     * all while the source declared some.
     *
     * `getReadableFields` answers `[]` only where its own posture read failed
     * closed (#3545), so this is a degraded answer wearing a valid shape — and
     * ADR-0106 D6 rules an empty-fields `200` out in as many words ("the worst
     * option — silently wrong UI **and** cacheable poison"). Exits answer 5xx.
     */
    emptied: boolean;
    /**
     * [ruling record 6787890900] True when the posture is `hidden`: the caller
     * may not read the object, so the exit answers as for a name that names no
     * object (a list leaves it out). The document handed back is then an empty
     * record and `emptied` is true as well, so an exit that never asks this
     * refuses the read rather than serving any of the schema.
     */
    hidden: boolean;
}

/**
 * Project a metadata document's `fields` onto the caller's readable set
 * (ADR-0106 D1) — remove an unreadable field **whole**: its `fields` entry AND
 * every reference to it elsewhere in the document (object-level rules, role
 * pointers, name lists, expressions, and the definitions of the fields that
 * stay), per {@link maskDeniedFieldReferences}.
 *
 * Pure and total, with the same tolerance contract as
 * {@link applyAuditFieldGovernance}: any input may be handed to it, including a
 * bare record that has never been through Zod. A document with no `fields`
 * record is returned by reference (a non-object type reaching an object exit,
 * or an object schema that declares none), and so is a document from which
 * nothing was removed — so an unrestricted caller pays one pass and no copy.
 */
export function applyObjectSchemaMask<T>(document: T, posture: ObjectSchemaMaskPosture): ObjectSchemaMaskResult<T> {
    if (posture.kind === 'hidden') {
        return { document: {} as T, denied: [], fingerprint: '', emptied: true, hidden: true };
    }
    const unchanged: ObjectSchemaMaskResult<T> = { document, denied: [], fingerprint: '', emptied: false, hidden: false };
    if (posture.kind !== 'project') return unchanged;
    if (!document || typeof document !== 'object' || Array.isArray(document)) return unchanged;

    const rec = document as unknown as Record<string, unknown>;
    const fields = rec.fields;
    // `fields` is a record keyed by machine name — the one shape `packages/spec`
    // declares. Anything else is not an object schema and is left alone rather
    // than tolerated as a second dialect (Prime Directive #12).
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return unchanged;

    const declared = fields as Record<string, unknown>;
    const denied: string[] = [];
    for (const name of Object.keys(declared)) {
        if (!posture.readable.has(name)) denied.push(name);
    }
    // [#21884] The `objectOverride` reads this caller cannot make — each one
    // withholds its action, so the served body varies with them as surely as
    // with `denied`, and the fingerprint must too (D3: a cohort shares 304s
    // only when it shares the body). Qualified `object.field`, which no field
    // name can collide with.
    const relatedDenied = [...new Set(objectOverrideReads(rec)
        .filter((read) => !posture.related?.get(read.object)?.has(read.field))
        .map((read) => `${read.object}.${read.field}`))];
    // [#34901] The disabled-package fields the served read names and this
    // caller may not be told about: not in `fields`, so judged apart (see the
    // module header), and each one changes the served body as surely as a
    // denied field does.
    const withheldDropped = droppedWithheldFields(rec, posture.withheldReadable);
    if (denied.length === 0 && relatedDenied.length === 0 && withheldDropped.length === 0) return unchanged;
    denied.sort();

    const kept: Record<string, unknown> = {};
    for (const [name, def] of Object.entries(declared)) {
        if (posture.readable.has(name)) kept[name] = def;
    }

    // D1's "whole" covers the field's references too: a validation rule over it,
    // a role pointer naming it, a readable field's formula reading it, … — see
    // `object-schema-fls-references.ts` for every position and its disposition.
    // [#39738] The rule provenance decoration is left out of that scrub and
    // reconciled with the `validations` it leaves (see
    // `reconcileValidationRuleProvenance`).
    const { [VALIDATION_RULE_PROVENANCE_DECORATION]: _provenance, ...scrubbable } = rec;
    let projected: Record<string, unknown> = denied.length === 0 && relatedDenied.length === 0
        ? { ...scrubbable }
        : maskDeniedFieldReferences(
            { ...scrubbable, fields: kept },
            new Set(denied),
            posture.related ?? new Map(),
        );
    const provenance = reconcileValidationRuleProvenance(rec, projected.validations, denied.length > 0);
    if (provenance.present) projected = placeValidationRuleProvenance(rec, projected, provenance.kept);
    dropWithheldFields(projected, withheldDropped);

    return {
        document: projected as unknown as T,
        denied,
        fingerprint: objectFieldVisibilityFingerprint([
            ...denied,
            ...relatedDenied,
            ...withheldDropped.map((name) => `${WITHHELD_FINGERPRINT_QUALIFIER}${name}`),
            ...provenance.dropped,
        ]),
        // A copy made only to drop `_withheldFields` entries removed no field,
        // so it cannot have emptied the schema, whatever `fields` holds.
        emptied: (denied.length > 0 || relatedDenied.length > 0) && Object.keys(kept).length === 0,
        hidden: false,
    };
}

/**
 * [ADR-0106 D1] The objects an action entry's params name through
 * `objectOverride` — every object other than `ownerName` — once each, in
 * declaration order. These are the objects {@link actionServedWithoutOwnObject}
 * judges against.
 */
export function actionObjectOverrideTargets(action: unknown, ownerName?: string): string[] {
    const document = ownerName === undefined ? { actions: [action] } : { name: ownerName, actions: [action] };
    return [...new Set(objectOverrideReads(document).map((read) => read.object))];
}

/**
 * [ADR-0106 D1] Does the `/meta` object door's projection keep this action,
 * for an action with no own-object definition to project: an object-less
 * (`global`) action, or one whose `objectName` names no object?
 *
 * Such an action carries no field of its own object, so nothing of it is
 * denied there; each param bound through `objectOverride` is judged on the
 * object it names, against `related` (the caller's readable fields on that
 * object; a missing or `undefined` entry withholds the action, fail closed).
 * It is the object door's own rule — {@link maskDeniedFieldReferences} on the
 * action as a document's only `actions` entry — not a second one.
 */
export function actionServedWithoutOwnObject(
    action: unknown,
    ownerName: string | undefined,
    related: ReadonlyMap<string, ReadonlySet<string> | undefined>,
): boolean {
    const document = ownerName === undefined ? { actions: [action] } : { name: ownerName, actions: [action] };
    const served = maskDeniedFieldReferences(document, new Set(), related);
    return Array.isArray(served.actions) && served.actions.length === 1;
}

/**
 * A stable hash of the caller's **denied** field set for one object (ADR-0106
 * D3) — the ETag dimension that keeps `304` semantics correct per permission
 * cohort without putting a caller dimension in the cache key.
 *
 * Empty denied set → empty string, which is what makes an unrestricted caller's
 * ETag byte-identical to the pre-ADR one (see
 * {@link foldVisibilityFingerprintIntoEtag}). {@link applyObjectSchemaMask}
 * hands it the `objectOverride` reads it withheld too, qualified as
 * `object.field` (#21884), since those also change the served body.
 *
 * FNV-1a/32, hex, order-independent (the input is sorted first): two callers in
 * the same cohort must hash equal whatever order their sets were computed in.
 */
export function objectFieldVisibilityFingerprint(denied: readonly string[]): string {
    if (denied.length === 0) return '';
    const joined = [...denied].sort().join('\u0000');
    let hash = 0x811c9dc5;
    for (let i = 0; i < joined.length; i++) {
        hash ^= joined.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/** Separator between the shared validator and the per-cohort fingerprint. */
const FINGERPRINT_SEPARATOR = '~';

/**
 * Fold a caller's visibility fingerprint into a shared ETag value (ADR-0106 D3).
 *
 * An empty fingerprint returns the ETag **unchanged** — the zero-regression
 * property the ADR promises unrestricted callers, and the reason this is a fold
 * rather than a rewrite.
 */
export function foldVisibilityFingerprintIntoEtag(etag: string, fingerprint: string): string {
    return fingerprint === '' ? etag : `${etag}${FINGERPRINT_SEPARATOR}${fingerprint}`;
}

/**
 * Normalize an `If-None-Match` header value to the bare validator string —
 * strips `W/` and the surrounding quotes, the same normalization
 * `getMetaItemCached` applies before comparing.
 */
export function normalizeIfNoneMatch(header: unknown): string | undefined {
    if (typeof header !== 'string') return undefined;
    const trimmed = header.trim();
    if (trimmed === '') return undefined;
    return trimmed.replace(/^W\/"(.*)"$/, '$1').replace(/^"(.*)"$/, '$1');
}
