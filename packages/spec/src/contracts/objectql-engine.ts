// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `IObjectQLEngine` — the contract of the `objectql` service slot: the FULL
 * engine, where the `data` slot is the same instance seen as `IDataEngine`.
 *
 * ## Why this exists (#4251, closing the #4127-batch-4 record)
 *
 * ObjectQL registers ONE instance under two names — `data` ("ObjectQL
 * implements IDataEngine", its registration comment) and `objectql`. The slot
 * ledger mapped both to `IDataEngine`, and the standing record on
 * `DomainHandlerContext.getObjectQL` explained the remainder honestly: ObjectQL
 * is genuinely wider than `IDataEngine`, nobody had written a contract for the
 * wider part, and typing the whole thing `IDataEngine` would be "the more
 * comfortable-looking lie" — so that accessor stayed `any`, and every consumer
 * of the wider surface declared its own local slice (`AppEngineSurface`,
 * `EngineRegistrySurface`, `EngineExtensionSurface`, `SecurityEngineSurface`,
 * `FreshDatastoreEngine`, …).
 *
 * Seven such local surfaces later, the problem inverted: each was an honest
 * but UNCHECKED claim — `getService<EngineRegistrySurface>('objectql')` is an
 * assertion, and nothing tied any of them to the class, so an engine rename
 * would break every consumer at runtime with zero compile errors. This file is
 * those surfaces merged, deduplicated, and made checkable: `ObjectQL` declares
 * `implements IObjectQLEngine`, so every member here is verified against the
 * implementation on every build, and consumers import ONE declaration instead
 * of maintaining seven.
 *
 * ## The evidence bar (unchanged from the ledger)
 *
 * A member is declared here only where a CROSS-PACKAGE consumer already calls
 * it through the service slot — this is the union of what the deleted local
 * surfaces declared plus the dispatcher's recorded needs (`registry`,
 * `executeAction`), not a transcription of the class. Engine members without
 * such a consumer (e.g. `triggerHooks`, used cross-package only by tests that
 * can import the class) stay OFF the contract until one appears. Widening this
 * is for whoever needs more, with the call site to prove it.
 *
 * ## Types are deliberately loose at the edges
 *
 * Where the real parameter/return types are `packages/objectql`-local
 * (`HookContext`, `InstalledPackage`), the contract says `unknown`/`any`
 * rather than importing them — spec must not depend on the engine package.
 * Consumers that need the shape narrow at the call site, as they always
 * have. ⚠️ That rationale is a live predicate, not a blanket: a type that
 * MOVES into spec loses the excuse. `ServiceObject` was on the original
 * list, migrated to `data/object.zod.ts` (`z.input<typeof
 * ObjectSchemaBase>`), and left `getObject` returning an `unknown` that
 * three consumer packages were re-narrowing through private structural
 * re-declarations — repaired by commit 8425c17cc (the #11833 ruling's fork 3): the
 * member now returns the spec's own registered-object type.
 */

import type { IDataEngine } from './data-engine';
import type { IDataDriver } from './data-driver';
import type { FlowFunctionEffect, FlowFunctionEntry } from '../automation/flow-function.zod';
import type { ServiceObject } from '../data/object.zod';
import type { Hook, HookContext } from '../data/hook.zod';
import type { BaseEngineOptions, EngineQueryOptions } from '../data/data-engine.zod';
import type { FixedReadLeaf } from '../data/fixed-read-leaf';

/**
 * The engine's schema-registry view — the members reached through the
 * `objectql` slot from outside the engine package.
 *
 * ObjectQL exposes the registry as a public `registry` getter over a private
 * `_registry` field. Every consumer belongs on the GETTER: the `/me/apps`
 * handler reaching `_registry` through `as any` while its sibling handler read
 * the public getter (B2), and plugin-security's declared-metadata readers doing
 * the same, are the reaches this view retires.
 *
 * The package-lifecycle block below was missing from the original eight (#4404)
 * and added by #4311's runtime slice. `SchemaRegistry` has always implemented
 * all six; three packages outside the engine have always called them — the
 * `/packages` domain handler in `runtime` (the REST owner of the whole family),
 * `metadata-protocol`'s install/update primitives, and `service-package`'s
 * hydration. Nothing caught the omission because `runtime` had no `typecheck`
 * script, which is #4311's thesis in one line: the narrowing compiled only
 * because no `tsc` ever read the caller.
 */
export interface EngineSchemaRegistryView {
    /**
     * The registered object schema, or `undefined`.
     *
     * [commit 8425c17cc] Returns the spec's own registered-object type (the #11833
     * ruling's fork 3, "anything but leave as is"): `SchemaRegistry.getObject`
     * has always answered `ServiceObject | undefined`, and while this view
     * said `unknown`, registry-view consumers (`plugin-pinyin-search`'s
     * companion projection, `plugin-sharing`'s share cascade) re-narrowed
     * through `any`. Authored state (`z.input`, ADR-0122) deliberately: the
     * registry stores what was registered.
     */
    getObject(name: string): ServiceObject | undefined;
    /** Every registered object schema, optionally scoped to one package. */
    getAllObjects(packageId?: string): unknown[];
    /** Every registered app, nav contributions merged — the `/me/apps` authority. */
    getAllApps(): unknown[];
    /** A registered metadata item by type + name (package-scoped resolution). */
    getItem<T>(type: string, name: string, currentPackageId?: string): T | undefined;
    /** Every registered metadata item of a type, optionally scoped to one package. */
    listItems<T>(type: string, packageId?: string): T[];
    /** Every installed package manifest. */
    getAllPackages(): unknown[];
    /** Remove one registered metadata item (plugin-security's projection cleanup). */
    unregisterItem(type: string, name: string): void;
    /** Seed the persisted disabled-package set before artifact load (AppPlugin boot). */
    setInitialDisabledPackageIds(ids: Iterable<string>): void;

    // ── Package lifecycle (the in-memory half of `/packages`) ────────────
    // The durable half lives in `sys_packages` and is the protocol service's;
    // these six are the registry side the REST handlers fall back to and the
    // protocol service writes through.
    /** One installed package by id, or `undefined` — the duplicate-install guard's reader. */
    getPackage(id: string): unknown;
    /**
     * Register a package manifest in the in-memory registry. `source` is the
     * caller's statement of where the package came from, stamped on the row; a
     * value outside the closed set is refused. The union is
     * `InstalledPackageSource` (`kernel/package-registry.zod`), spelled here
     * rather than imported so this contract module does not pull the manifest
     * schema graph into its importers; `objectql-engine.test.ts`
     * holds the two equal.
     */
    installPackage(manifest: unknown, source: 'code' | 'marketplace' | 'authored', settings?: Record<string, unknown>): unknown;
    /** Drop a package from the registry; `false` when no package had that id. */
    uninstallPackage(id: string): boolean;
    /** Flip a package to enabled; `undefined` when no package had that id. */
    enablePackage(id: string): unknown;
    /** Flip a package to disabled; `undefined` when no package had that id. */
    disablePackage(id: string): unknown;
    /** Merge the human-editable manifest fields (name / description / version / dependencies) and the `syncable` mark — a metadata edit, not a reinstall. */
    updatePackageManifest(
        id: string,
        patch: { name?: string; description?: string; version?: string; dependencies?: Record<string, string>; syncable?: boolean },
    ): unknown;
}

/**
 * Options for {@link IObjectQLEngine.transaction} (#5696 — the tightening half
 * of #4619, revising ADR-0119 D1).
 *
 * One member today, deliberately: the surface grows when a consumer proves it
 * needs more, the same evidence bar this file's header sets for members.
 */
export interface EngineTransactionOptions {
    /**
     * Fail CLOSED when the datasource cannot give a real transaction.
     *
     * Default (`undefined` / `false`) keeps ADR-0119 D1's declared degrade: a
     * driver without `beginTransaction` runs the callback with no transaction
     * and no rollback, warning once. That degrade is right for callers who can
     * live without atomicity (test doubles; the in-memory driver is not one of
     * these drivers: it implements `beginTransaction`) and wrong for
     * callers whose whole reason to open a transaction is the rollback.
     *
     * With `require: true` the engine THROWS instead of degrading, before the
     * callback runs — so a caller that cannot tolerate losing atomicity states
     * it once, at the call site, instead of re-deriving `batchData`'s probe.
     * That probe is the precedent being generalized here (ADR-0119 D4, cited in
     * older text as ADR-0118 D4 — see that ADR's renumbering note): an `atomic`
     * request refuses rather than silently running best-effort.
     */
    require?: boolean;
}

/**
 * What {@link IObjectQLEngine.transaction} tells its callback about the
 * transaction the callback is running in (#5696).
 */
export interface EngineTransactionInfo {
    /**
     * `true` when THIS call opened the transaction and therefore owns its
     * commit/rollback; `false` when it JOINED an already-open ambient one
     * (ADR-0067 D2) and some outer caller owns the outcome.
     *
     * The join is correct and stays — a nested `begin` would take a second
     * connection (deadlocking a single-connection SQLite pool) and would not be
     * covered by the outer rollback. What was missing is that the callback
     * could not TELL: a joined callback's `throw` unwinds work the outer owner
     * may still commit or roll back on its own terms, and guarantees phrased
     * as "this whole unit rolls back together" (`batchData`'s rollback
     * response, ADR-0119 D4) hold only for the owner. A callback that must not
     * promise what it does not control reads `owned` and says so.
     */
    owned: boolean;
}

/**
 * The slice of a read {@link QueryEvaluationGate.assertNoInternalFieldEvaluated}
 * judges. Every member is optional and is read as the generic data door hands
 * it over: `where` (or its `filter` alias), `orderBy`, `groupBy`,
 * `aggregations` and the `expand` tree.
 */
export interface InternalFieldEvaluationQuery {
    where?: unknown;
    filter?: unknown;
    orderBy?: unknown;
    groupBy?: unknown;
    aggregations?: unknown;
    expand?: unknown;
}

/**
 * Options for {@link QueryEvaluationGate.assertNoInternalFieldEvaluated}.
 */
export interface InternalFieldEvaluationOptions {
    /**
     * Called at every nested-relation condition the walk reaches, with the
     * related object and the condition's position, BEFORE anything of the
     * related object is judged. A door uses it to ask its own question of
     * that hop first (the data door asks the related object's API exposure),
     * so the first refusal a caller meets is the same whichever door it used.
     * Whatever it throws propagates.
     */
    beforeRelationTarget?: (target: string, param: string) => void;
}

/**
 * The engine's refusal to EVALUATE a field declared `internal: true`.
 *
 * Such a field is withheld from every generic data exit: the engine omits it
 * from every row. A filter, sort, group key, aggregation operand or
 * per-aggregation filter on it would still reveal the stored value by
 * evaluating it, so the engine refuses those positions before any driver is
 * asked: ADR-0112 `INVALID_FIELD` / 400, located at the object, the field and
 * the position (`filter`, `sort`, `groupBy`, `aggregations[i].field`,
 * `aggregations[i].filter`, `expand['REL'].filter`, `expand['REL'].sort`, a
 * nested-relation condition at `filter.LOOKUP`).
 *
 * The engine applies it on its own read path (`find`, `findOne`, `count`,
 * `aggregate`) for every caller but a system context, so a host that
 * registers no `protocol` service, or a protocol other than the shipped one,
 * still refuses. This member is the same judgement asked directly, for every
 * caller, by a door that wants to answer before the engine runs (the data
 * door, and a data path a system context can reach). It is ONE definition:
 * a door asks it and never restates it.
 */
export interface QueryEvaluationGate {
    /** Throw the refusal described on {@link QueryEvaluationGate}, or return. */
    assertNoInternalFieldEvaluated(
        object: string,
        query: InternalFieldEvaluationQuery,
        options?: InternalFieldEvaluationOptions,
    ): void;
}

/**
 * Options for {@link IObjectQLEngine.judgeFilter} (#20157).
 */
export interface EngineFilterJudgementOptions {
    /**
     * The verb the caller will run the filter under. The engine's filter
     * refusals name the verb they were raised on (`aggregate('deal'): …`), so
     * the judge needs it to return the exact message that verb's execution
     * would raise. Every verb admits `where` through the same doors in the
     * same order, so this changes the message prefix only, never the verdict.
     * Defaults to `'find'`.
     */
    operation?: 'find' | 'findOne' | 'count' | 'aggregate' | 'update' | 'delete';
    /**
     * The execution context the filter would run with. Filter placeholders
     * (`{current_user_id}`, `{current_org_id}`, date macros) are resolved
     * against it exactly as execution resolves them. A placeholder whose value
     * this context does not carry is REFUSED (`FILTER_TOKEN_UNRESOLVED`), the
     * answer execution gives the same context; the judge never resolves a
     * placeholder to `null`.
     */
    context?: BaseEngineOptions['context'];
    /**
     * Object definitions to judge with in place of the registry's of the same
     * name: what those objects will be once a write that has not landed yet
     * lands. The metadata publish gate states the objects a write creates or
     * changes, so a row rule is judged against the field map it will run on,
     * not the one being replaced (or against none, for a new object).
     *
     * Each is taken as the caller states it; the engine adds only the system
     * columns a registration injects and a `tree` field's reference to its own
     * object. A published extension of the object is NOT laid over it here: the
     * caller states the fields the object will be served with. The judged object
     * and every object a relation condition reaches are looked up here first and
     * in the registry after, so an object not stated is judged exactly as
     * without this option. Nothing is registered. An entry that carries no name
     * is ignored. The driver verdict is not judged for a stated object the
     * registry does not know or holds on another datasource: where it will be
     * routed is not known yet.
     */
    objects?: readonly ServiceObject[];
}

/**
 * The verdict of {@link IObjectQLEngine.judgeFilter} (#20157).
 *
 * `ok: false` carries the diagnostic execution would raise for the same filter
 * on the same object: the same `code`, `status` and `message`. The message is
 * the refusing door's own text, so it names fields, operators and comparands.
 */
export type EngineFilterJudgement =
    | { ok: true }
    | { ok: false; code: string; status: number; message: string };

/**
 * The answer of {@link IObjectQLEngine.fixedReadLeafClassOf} (ADR-0155 D4):
 * which of the two classes a fixed-read leaf falls in on this engine, and what
 * names it. `@objectstack/objectql`'s `FixedReadLeafClass`, the seam's own
 * answer, restated here because spec does not depend on the engine package.
 * `ObjectQL implements IObjectQLEngine` checks one direction only, on every
 * build: the seam's answer must be assignable to this type. A member this type
 * adds, or a member the seam drops, is caught; a member the seam adds is not.
 */
export type EngineFixedReadLeafClass =
    | {
          readonly class: 'other-datasource';
          readonly object: string;
          readonly table: string;
          readonly objectDatasource: string | undefined;
          readonly tableDatasource: string | undefined;
      }
    | { readonly class: 'registration-by-name'; readonly table: string; readonly registration: string };

/**
 * The full ObjectQL engine, as the `objectql` slot's consumers use it.
 *
 * Members beyond {@link IDataEngine} are REQUIRED, not optional: `ObjectQL`
 * implements every one (checked by `implements`), and this contract describes
 * THAT engine — the slot's actual occupant — not a hypothetical minimal one.
 * Callers that tolerate test doubles or foreign engines keep their runtime
 * probes (`typeof ql.registerHook === 'function'`), which is defence the type
 * system does not replace; marking members optional here would only turn every
 * guarded call into a `possibly undefined` error and push code back toward the
 * `any` this contract exists to remove.
 *
 * Five members are optional by ruling, not by this default: {@link judgeFilter}
 * (#19995 ruling C), {@link getDisabledActions} (#27842 ruling letter B,
 * the `getFlowRegistration?` shape), {@link getCascadeDeleteObjects}
 * (#28001, that shape again), {@link deferSummaryRecompute} (#33795,
 * ruling 6922040858) and {@link fixedReadLeafClassOf} (#35946, ruling
 * 7051956587). Their callers must work with an engine that lacks them, so the
 * optional mark states that requirement in the type. Two more,
 * {@link canRequireTransaction} (#44854) and {@link rowsSavedTogether}
 * (#32500), are optional for the same reason.
 */
export interface IObjectQLEngine extends IDataEngine, QueryEvaluationGate {
    // ── Schema access ────────────────────────────────────────────────────
    /**
     * The registered schema for an object, or `undefined` — the write
     * guards' `managedBy` source.
     *
     * [#12481] Typed as the spec's registered-object type — the #11833
     * ruling's fork 3 as executed by commit 8425c17cc, one member over, applied by
     * inheritance: `ObjectQL.getSchema` has always answered
     * `ServiceObject | undefined` ({@link getObject} is literally its
     * alias, `return this.getSchema(name)`), and `ServiceObject` lives in
     * spec (`data/object.zod.ts`), so the header's "engine-local type"
     * rationale for `unknown` no longer applied here either. While it said
     * `unknown`, consumers re-narrowed through casts or `any`
     * (`plugin-security`'s engine-owned write guard casting to its
     * `EngineOwnedSchemaLike` slice, `runtime`'s route-action resolver,
     * `metadata-core`'s structural field-presence probes,
     * `service-messaging`'s outbox header-redaction read) — the #4251
     * drift shape this contract exists to end. Authored state (`z.input`,
     * ADR-0122), matching {@link getObject}: the registry stores what was
     * registered.
     */
    getSchema(objectName: string): ServiceObject | undefined;
    /**
     * Engine-level alias of {@link EngineSchemaRegistryView.getObject} (the
     * migration-flag reader's shape).
     *
     * [commit 8425c17cc] Typed as the spec's registered-object type — the #11833
     * ruling's fork 3. `ObjectQL.getObject` has always returned
     * `ServiceObject | undefined` (it aliases `getSchema`), and `ServiceObject`
     * lives in spec (`data/object.zod.ts`), so the header's "engine-local
     * type" rationale for `unknown` no longer applied here. While it said
     * `unknown`, at least three consumer packages re-invented the return
     * structurally to read `fields` / `external` off it (`service-analytics`'s
     * `DataEngineLike.getObject?`, `service-storage`'s `FileReferenceEngine`,
     * the registry-view readers above) — the #4251 drift shape this contract
     * exists to end.
     */
    getObject(name: string): ServiceObject | undefined;
    /** The schema registry — see {@link EngineSchemaRegistryView}. */
    readonly registry: EngineSchemaRegistryView;

    // ── Filter admission (judge-only, #20157) ─────────────────────────────
    /**
     * Judge whether `where` can run against `objectName`, without running it.
     *
     * The engine answers the way execution would answer. The engine's own
     * `where` admission runs: every door the verbs run, in their order, through
     * the same functions. It calls no driver. The one admission verdict that
     * depends on the object's driver (a nested-relation condition on a read
     * verb, refused up front on a driver that does not declare
     * `DriverCapabilities.readableIdsLeaf`) is judged from that driver's
     * DECLARED capabilities; an engine that routes the object to no driver
     * (the authoring-time judge) does not judge it.
     * `{ ok: true }` means execution would admit the filter at the same point.
     * `{ ok: false, … }` carries the `code`, `status` and `message` execution
     * would have raised.
     *
     * - **Nothing executes.** No driver call, no hook, no middleware, no read. The
     *   member is synchronous, so a door that needs I/O cannot join it
     *   without a contract change.
     * - **What it judges is the engine's own admission.** Refusals that sit
     *   below it are not judged: a driver's own refusals, hooks, and the predicates
     *   middleware composes after admission (RLS, sharing, tenant scope).
     *   The judge sees the object's declared field map: the one the caller
     *   states in {@link EngineFilterJudgementOptions.objects}, else the
     *   registry's. For an object neither knows, the field-map doors answer
     *   nothing and the schema-free doors still judge. Execution refuses such
     *   an object before admission (`OBJECT_NOT_FOUND`, 404): that answer is
     *   about the object, not the filter, and is not this member's verdict.
     * - **The verdict is not redacted.** `message` is the refusing door's own
     *   text. A caller judging a filter whose content it must not disclose
     *   (a read-scope policy, the #5367 ruling) withholds the message itself.
     *
     * Why it exists (#19995 ruling C): a caller that composes a policy scope
     * into a query must learn whether the scope can run before it composes.
     * Otherwise the engine refuses the composed query, and its diagnostic
     * hands the policy's fields and comparands to whoever sent the query. The
     * engine is the single judge of that question, so the caller asks the
     * engine rather than copying its doors. The same member serves
     * authoring-time admission (ADR-0058 D2).
     *
     * OPTIONAL by that ruling: a caller holding an engine without it keeps
     * its existing behaviour, so it probes before calling
     * (`typeof ql.judgeFilter === 'function'`).
     */
    judgeFilter?(
        objectName: string,
        where: EngineQueryOptions['where'],
        options?: EngineFilterJudgementOptions,
    ): EngineFilterJudgement;

    // ── Actions ──────────────────────────────────────────────────────────
    registerAction(objectName: string, actionName: string, handler: (ctx: any) => Promise<any> | any, packageName?: string): void;
    removeActionsByPackage(packageName: string): void;
    /** The dispatcher's action path — one of the two members `getObjectQL` was recorded as needing. */
    executeAction(objectName: string, actionName: string, ctx: any): Promise<any>;
    /**
     * The packaged actions this engine's activation ledger switches off, by
     * declarative name (ADR-0126 §8 item 2) — the same projection the dispatch
     * doors consult before they refuse a call 409 `ACTION_DISABLED` — or
     * `undefined` when no activation ledger is attached to this engine.
     *
     * [#27842] Declared for the metadata read, which serves it beside an
     * object as `disabledActions` (`GetMetaItemResponseSchema`,
     * `api/protocol.zod.ts`) so a client can stop offering an action the
     * doors will refuse. The metadata protocol reads this member through the
     * kernel's service table by name (`objectql`), per call, as it reads
     * `IAutomationService.getFlowRegistration`: it never imports the engine.
     *
     * The two answers are deliberately apart. `undefined` is "no ledger
     * answered" (a composition that registers no `sys_metadata_activation`,
     * or one whose ledger table failed its probe, so no store was attached):
     * the read then serves no key, never an empty list. `[]` is an attached
     * ledger that switches nothing off — what the doors then dispatch by. The engine's own operability read, `listDisabledActions()`,
     * answers `[]` for both and stays off this contract.
     *
     * Optional: an engine that keeps no activation projection does not
     * declare it, and the read then serves no key rather than a guess.
     */
    getDisabledActions?(): string[] | undefined;

    /**
     * The objects a delete of a record of `objectName` can cascade into, by
     * name: every object holding a relation into it whose resolved delete
     * behaviour is `cascade` (a `master_detail` by default, a `lookup`, `tree`
     * or `user` field that declares `deleteBehavior: 'cascade'`), and
     * transitively the objects that cascade into those, each once, in the
     * order the delete's own walk first reaches them. `objectName` itself is named only when a
     * cascading relation leads back to it. A `restrict` or `set_null`
     * relation removes nothing and is not named. `undefined` when the engine
     * does not hold `objectName`.
     *
     * [#28001] Declared for the metadata read, which serves it beside an
     * object as `cascadeDeleteObjects` (`GetMetaItemResponseSchema`,
     * `api/protocol.zod.ts`) so a delete confirmation can name what the
     * delete also removes. Read from the rule the delete runs, never from a
     * copy of it, and object-level: it reads no row, so it never says which
     * records or how many. The metadata protocol reads it through the
     * kernel's service table by name (`objectql`), as it reads
     * {@link getDisabledActions}.
     *
     * Optional, as {@link getDisabledActions} is: the read serves no key
     * where the engine does not declare it.
     */
    getCascadeDeleteObjects?(objectName: string): string[] | undefined;

    /**
     * [#47369] The references a delete of a record of `objectName` clears, one
     * `{ object, field }` per relation: every field that points at it and whose
     * resolved delete behaviour is `set_null` (a `lookup` or `tree` by
     * default). A required single-value field is not named: the delete is
     * refused while a row holds the record. A required MULTI-value one is: the
     * delete takes the record out of the set, and refuses only a row that would
     * empty. Not named either: a `cascade` or `restrict` relation, a relation
     * into a record the delete cascades into, and, for an organization, its
     * rows' own tenant column and the references kept as history. `[]`
     * when it clears nothing; `undefined` when the engine does not hold
     * `objectName`.
     *
     * Read from the rule the delete runs, as {@link getCascadeDeleteObjects}
     * is, and it reads no row. ⛔ It names fields of OTHER objects, so a door
     * that serves it filters it by its caller's field permissions first, as
     * the object read does for its `clearedReferences`.
     *
     * Optional: the read serves no key where the engine does not declare it.
     */
    getClearedReferences?(objectName: string): Array<{ object: string; field: string }> | undefined;

    // ── Hook / middleware seams ──────────────────────────────────────────
    /**
     * Register a code-path hook.
     *
     * `object` is an ALLOW list (absent = global, `'*'` = every object);
     * `excludeObjects` subtracts from whatever that admits, so the scope a
     * registration expresses is
     * `matches(entry, X) = allowMatches(entry, X) && !excludeMatches(entry, X)`.
     *
     * The subtraction half exists because an allow list cannot express "global,
     * except these" over an OPEN universe (#5928): `/meta` PUT registers new
     * objects into a live engine, so a registrant that enumerated the complement
     * of its skip list would silently stop covering every object created after
     * boot — the compliance-relevant direction of that failure is what ruled the
     * enumerate-the-complement option out. Declared here rather than left to a
     * predicate callback so the scope stays static, printable in the
     * registration log, and introspectable.
     *
     * NOT mirrored onto the authorable `HookSchema` (`data/hook.zod.ts`): the
     * consumer is plugin code, and no metadata author needs "global minus a
     * list" today.
     */
    registerHook(
        event: string,
        handler: (context: any) => Promise<void> | void,
        options?: {
            object?: string | string[];
            /** Object name(s) subtracted from `object`'s admitted set (#5928). */
            excludeObjects?: string | string[];
            priority?: number;
            packageId?: string;
            /**
             * What this hook's effect on who may read or write a record
             * depends on (#44353): every filter and field name of the written
             * row it decides by, a filter as it is written. Answer `undefined`
             * when it cannot be told, or when it also depends on something
             * else, such as another record or the date; answer `[]` when the
             * hook changes no one's access. A hook on named objects that
             * grants or withdraws access (a sharing rule's) gives it so that
             * a batch does not have to run the hook after every line.
             *
             * Asked inside {@link deferSummaryRecompute} with `readsCurrent`,
             * at most once per scope and again after a sharing rule is
             * written or a raw command is run, outside the scope and in its
             * transaction. Absent, when it throws, or when the answer is not a
             * list: the hook counts as deciding by everything. So does every
             * hook in a scope opened outside a transaction, whatever it would
             * answer; none is asked there. A hook on every object is neither
             * asked nor counted.
             * Give it on every registration whose handler sets a field such a
             * filter reads, `beforeUpdate` included.
             *
             * NOT mirrored onto the authorable `HookSchema`, for the reason
             * `excludeObjects` is not.
             */
            accessReads?: () => readonly unknown[] | undefined | Promise<readonly unknown[] | undefined>;
            /**
             * `true`: this hook needs no run for each recompute of a roll-up on
             * the record it is registered for; one run, on the total that
             * stands, does the same (#46908). It is about `beforeUpdate` and
             * `afterUpdate`.
             *
             * An app's hook that changes ten lines of an order in a loop then
             * stores the order's total once. An order with an update hook that
             * does NOT say this keeps one recompute, and one run of that hook,
             * for each line. So a hook that leaves it out is never skipped.
             *
             * Say it only when the hook does nothing on a write that stores
             * roll-ups, or nothing that a later run would not do again. Do not
             * say it for a hook that may refuse such a write, counts its runs,
             * or acts on a total that stands for a moment only. Nor for one on
             * every object that reads a roll-up of another record: for the
             * line it runs for, it may read a total that holds that line
             * already. The engine does not check any of this.
             *
             * NOT mirrored onto the authorable `HookSchema`: an app's hook
             * always counts.
             */
            settledRollUps?: boolean;
            /**
             * Run the write and this hook in one transaction (#44854, ADR-0170
             * D5). The row and what the hook writes through `ctx.api` are
             * committed together, another connection sees neither before that
             * (on a SQL database; the in-memory driver isolates nothing), and
             * a hook that throws leaves the row unwritten. Valid on
             * `beforeInsert` / `afterInsert` / `beforeUpdate` / `afterUpdate` /
             * `beforeDelete` / `afterDelete`; refused on any other event.
             *
             * It covers every insert, update and delete of an object the hook
             * is registered for: one record, a list of records, and a write by
             * condition. A write inside a transaction that is already open
             * joins it, and rolls back with it (`'savepoint'`, below, asks for
             * more). A write to an object the hook
             * is not registered for opens none. A hook without `object` is
             * registered for every object, and so refuses every write no
             * transaction can cover.
             *
             * A transaction covers the default datasource alone. Where none can
             * cover the write, the write is REFUSED with
             * `ERR_TRANSACTION_UNSUPPORTED` before anything is written, so ask
             * {@link canRequireTransaction} first.
             *
             * In a transaction opened for this option every hook of the write
             * runs in a savepoint, those that did not ask included. A hook that
             * catches a statement PostgreSQL refused therefore does not lose
             * the write; what that hook itself wrote before is undone.
             *
             * An `async` hook runs after the commit, as it does everywhere.
             *
             * **`'savepoint'`** (ADR-0172 D2) asks for the same transaction,
             * and says what happens inside one that is already open: the write
             * and all its hooks run in ONE savepoint of it. If the write fails,
             * by a hook that throws or in any other way, it is undone alone,
             * also when the caller catches the error and commits. What it left
             * for the commit is dropped with it: an `async` hook, a flow, a
             * signal to a dispatcher. A list of updates in one call
             * (`updateEach`) runs in one savepoint as a whole.
             * The savepoint is around the write and its hooks, not around the
             * middlewares: one that throws after `next()` fails the call, and
             * the write stays in the open transaction.
             *
             * A transaction whose handle takes no savepoint (the in-memory
             * driver's, MongoDB's) refuses such a write with
             * `ERR_TRANSACTION_UNSUPPORTED`, before anything is written.
             * {@link canRequireTransaction} does not tell: it answers for a
             * write that opens its own transaction.
             *
             * One hook that asks with `'savepoint'` decides for every write of
             * its verb to the object. Every other hook of that write is then
             * undone with it as well.
             *
             * NOT mirrored onto the authorable `HookSchema`: the consumer is
             * plugin code, and a metadata hook that can stop the write already
             * runs in its transaction.
             */
            requireTransaction?: boolean | 'savepoint';
            /**
             * For which updates {@link requireTransaction} asks (ADR-0172 D2):
             * those whose data carries one of these fields, whatever its
             * value, one entry of an `updateEach` list included. Any other
             * update opens nothing for this hook, and the hook runs on it all
             * the same. Inside a transaction that only the update's context
             * names, and that is not the one the engine has open, every update
             * asks: a hook has nowhere to leave work for after its commit.
             * Without this member every update asks. Valid on `beforeUpdate`
             * and `afterUpdate`, beside `requireTransaction: 'savepoint'`;
             * refused elsewhere, beside `true` too.
             *
             * The engine decides before any hook runs. For a field that is
             * added after that:
             *
             * - Where the object has a `beforeUpdate` hook from metadata, the
             *   update is covered: such a hook has it in a transaction
             *   already, and inside an open one the update asks as if it
             *   carried the field.
             * - Otherwise an update without a transaction of its own whose
             *   data carries the field when the driver is about to get it is
             *   refused with `ERR_TRANSACTION_UNSUPPORTED`, and the record is
             *   unchanged. A `beforeUpdate` hook registered in code, or a
             *   middleware, added it: a hook on the object that asks with
             *   `requireTransaction: 'savepoint'` for every update prevents it.
             *   (Where a middleware opened a transaction around an update that
             *   the engine would have given its own, the engine decides again
             *   as the write starts: a field added before that is covered.)
             * - A field with a stored `expression` is computed after the hooks,
             *   so it is refused in the same way. Do not name such a field:
             *   leave this member out.
             */
            transactionFields?: readonly string[];
        },
    ): void;
    /**
     * Can a write to `objectName` run in a transaction the engine opens, so that
     * a hook on it may ask for `requireTransaction`? `false` for an object off
     * the default datasource, for a driver without transactions, and for an
     * object no driver serves. The answer is the engine's as it stands: ask when
     * the datasources are connected.
     *
     * Optional (#44854): an engine without it ignores `requireTransaction`
     * without a word, so an absent member means no.
     */
    canRequireTransaction?(objectName: string): boolean;
    unregisterHooksByPackage(packageId: string): number;
    /**
     * The third parameter is the owning `packageId`, or a record that also
     * carries what the function DECLARES about itself (#4396) — today its data
     * `effect`, which a `script` node reads back to report its run honestly.
     */
    registerFunction(
        name: string,
        handler: (context: any) => Promise<void> | void,
        packageIdOrOptions?: string | { packageId?: string; effect?: FlowFunctionEffect },
    ): void;
    registerMiddleware(
        fn: (opCtx: any, next: () => Promise<void>) => Promise<void>,
        options?: {
            /** The object the middleware runs for; absent or `'*'` = every object. */
            object?: string;
            /**
             * [ADR-0148 D2] The middleware is a gate of `delete`: it refuses a
             * delete, or narrows its rows, before it calls `next()`, and until
             * then it only reads. The engine may run it with a `next()` that
             * does nothing, to ask whether the rows of a cascade may go before
             * the first of them does. Never set it on a middleware that writes,
             * counts or publishes for a delete, before `next()` or after it. An
             * engine without the seam ignores it.
             */
            judgesDelete?: true;
        },
    ): void;
    /**
     * Whether a middleware is registered FOR `objectName` — a
     * `registerMiddleware(fn, { object: objectName })` — read off what the
     * engine already holds (#21080). Read-only: it runs nothing and registers
     * nothing.
     *
     * A global registration (no `object`, or `'*'`) matches every object at
     * dispatch but is keyed to none, so it is not counted: the answer is about
     * the gates an object carries by name, such as a per-object read gate.
     *
     * The consumer is a read path that runs no engine operation, so no engine
     * middleware runs on it: the analytics native-SQL strategy declines an
     * object this answers `true` for, and the engine serves it instead.
     *
     * OPTIONAL: an engine without it cannot answer, and that consumer treats
     * the absence as "cannot say" and declines, so the probe is
     * `typeof ql.hasObjectMiddleware === 'function'`.
     */
    hasObjectMiddleware?(objectName: string): boolean;
    /**
     * [ADR-0155 D4, plan step 5] Which of D4's two classes the fixed-read leaf
     * `leaf` (`isFixedReadLeaf`) falls in on this engine, or `null` when
     * neither applies: the engine seam's own recognition
     * (`fixedReadLeafClassOfEngine`), the one the executor boundary runs.
     *
     * - `'other-datasource'`: the object the leaf names is bound to another
     *   datasource than the table its fixed inner read reads.
     * - `'registration-by-name'`: an object-scoped middleware, or a
     *   `beforeFind` / `afterFind` hook, is registered for that table by name.
     *
     * Read-only: it reads the engine's datasource bindings, middlewares and
     * hooks, and calls no driver and logs nothing. It throws `TypeError` when
     * `leaf` is not a fixed-read leaf (`fixedInnerReadOf`).
     *
     * The consumer is a read path that compiles the leaf itself instead of
     * handing it to the engine: the analytics native-SQL strategy (ADR-0155 Q2
     * as ruled) asks this before it compiles, compiles only on `null`, and
     * declines the query to the engine on a class, where the seam answers it,
     * and on a throw. It restates neither class (D4: recognised once, in the
     * seam).
     *
     * OPTIONAL by ruling 7051956587. "Neither" is `null`, never `undefined`, so
     * `ql.fixedReadLeafClassOf?.(leaf)` is the consumer's whole three-state
     * answer: a class, `null` (compile), or `undefined` from an engine without
     * the member, which cannot say, and the consumer declines.
     */
    fixedReadLeafClassOf?(leaf: FixedReadLeaf): EngineFixedReadLeafClass | null;
    /**
     * [ADR-0139 D7.4] Whether the driver that stores `objectName` compiles a
     * composed `ReadableIds` leaf: its `DriverCapabilities.readableIdsLeaf`
     * declaration, `true` exactly. `false` for a driver that declares
     * nothing and for an object that routes to no driver.
     *
     * Read-only: it reads the driver's declaration, calls no driver and logs
     * nothing. The engine stays the one reader of the bit; this member is
     * that reading made for one producer outside the engine.
     *
     * The consumer is a producer whose leaf WIDENS a read scope: the sharing
     * layer's primary-record arm for `sys_task` and `sys_note`. Where this
     * answers `false` it writes no arm, so the object is read as it was
     * without the arm (by creator, assignee and share); it decides that up
     * front, never by catching the driver's refusal. A producer whose leaf
     * narrows a read does not ask: without the leaf it has no true answer,
     * and the driver's refusal is the read's.
     *
     * OPTIONAL: an engine without the member cannot say, and the consumer
     * then writes no arm, so the probe is
     * `ql.compilesReadableIdsLeafFor?.(objectName) === true`.
     */
    compilesReadableIdsLeafFor?(objectName: string): boolean;
    /** Bind declarative Hook metadata — AppPlugin's app-bundle path. */
    bindHooks(
        hooks: unknown[] | undefined,
        opts?: {
            packageId?: string;
            /** Handlers, or declaration records stating each function's effect (#4396). */
            functions?: Record<string, FlowFunctionEntry>;
            bodyRunner?: unknown;
            strict?: boolean;
            warnLegacyHandler?: boolean;
            metrics?: unknown;
            /**
             * Wraps each handler the hook runs IN-PROCESS: an inline `handler`
             * function, and the function a string `handler` names (resolved from
             * `functions` or the package's registered functions). Never applied to
             * the handler `bodyRunner` builds from a `body`. Called once per hook,
             * at bind; what it returns is what the engine calls. The engine awaits
             * a handler and discards its return value. The runtime passes the
             * wrap that hands an in-process handler `ctx.title(field?)` (#24289).
             * Absent: every handler binds exactly as resolved.
             */
            wrapHandler?: (
                handler: (context: HookContext) => unknown,
                hook: Hook,
            ) => (context: HookContext) => unknown;
        },
    ): void;

    // ── Default runners & hook metrics (first-wins setters, #4251) ───────
    setDefaultBodyRunner(runner: any): boolean;
    getDefaultBodyRunner(): any;
    /**
     * `binding.overrideOf` names the package whose action the definition
     * replaces, where the binder judged it a declared override: a body that
     * customizes an app's action still reads that app's settings.
     */
    setDefaultActionRunner(runner: (actionDef: any, binding?: { overrideOf?: string }) => ((ctx: any) => Promise<unknown>) | undefined): boolean;
    getDefaultActionRunner(): ((actionDef: any, binding?: { overrideOf?: string }) => ((ctx: any) => Promise<unknown>) | undefined) | undefined;
    setHookMetricsRecorder(recorder: unknown): void;
    getHookMetricsRecorder(): any;

    // ── Boot-time wiring (AppPlugin / metadata-protocol) ─────────────────
    /** Register a driver; the optional second argument makes it the default. */
    registerDriver(driver: IDataDriver, isDefault?: boolean): void;
    /**
     * Evict a driver from the registry — `registerDriver`'s removal counterpart
     * (#13578). Returns `true` when an entry was removed.
     *
     * Declared here because its ABSENCE was the defect: the registry had a
     * registration door and no eviction door, so a datasource deleted through
     * the admin API left its driver instance registered and the readiness probe
     * (`checkDriversHealth`) kept reporting it until the process restarted.
     *
     * Evicting only stops this engine routing to the driver. It does NOT
     * disconnect the pool — teardown belongs to whoever owns the pool, which
     * for an adopted host-owned instance is not this engine (ADR-0062 D5).
     */
    unregisterDriver(name: string): boolean;
    /** Install the stack's datasource-mapping rules. Rule shape is engine-local; see `setDatasourceMapping` on the class. */
    setDatasourceMapping(rules: unknown[]): void;
    /** Register an app/plugin manifest (objects, apps, metadata items) — MetadataProtocolPlugin's table-provisioning path. */
    registerApp(manifest: any): void;

    // ── Operations ───────────────────────────────────────────────────────
    /** Per-driver health probe — the readiness gate's source. A driver with no probe reports healthy. */
    checkDriversHealth(opts?: { timeoutMs?: number }): Promise<Array<{ driverName: string; healthy: boolean }>>;
    /** True when this boot created the datastore from empty — platform-objects' fresh-datastore attestation. */
    wasDatastoreCreatedFromEmpty(): boolean;
    /** Drop the memoized migration-flag reads (the attestation may race a fast boot's first read). */
    invalidateDataMigrationFlags(): void;

    // ── Transactions (ADR-0119 D1, revised by #5696/#5351) ───────────────
    /**
     * Run `callback` inside ONE driver transaction — the ADR-0034 ambient
     * transaction. The callback receives a context carrying the handle, which
     * callers thread to downstream engine calls as `{ context: trxCtx }`;
     * operations issued during the callback ALSO bind to it ambiently
     * (`AsyncLocalStorage`), so hook bodies, validation predicates and internal
     * reference reads reuse the transaction's connection without threading it
     * by hand. Commit on resolve, rollback and re-throw on reject. A nested
     * call JOINS the open transaction rather than opening a second one, leaving
     * the outermost caller the sole owner of commit/rollback (ADR-0067 D2).
     *
     * Declared here under this file's evidence bar — three cross-package
     * consumers already call it through the slot, each having reached around
     * the type system to do so: the metadata protocol's atomic publish
     * (`publishPackageDrafts`) and its `transactionalBatch` discovery probe,
     * and the sys-metadata repository's `withTxn`. REQUIRED per this file's
     * header; callers that tolerate test doubles keep their runtime
     * `typeof === 'function'` probes, which types do not replace.
     *
     * ## The transaction still covers ONE datasource — but no longer silently
     *
     * A transaction is opened on the DEFAULT driver and covers only that
     * driver's connection; cross-driver atomicity is NOT provided (no
     * two-phase commit — deliberately out of scope, #4619). What changes with
     * #5696/#5351 is what happens to a write inside the transaction that
     * routes somewhere else. Until v17 the engine handed the OTHER driver the
     * default driver's transaction handle unconditionally, so the statement
     * executed on the wrong connection — the text here used to say such writes
     * ran "outside" the transaction, which measurement disproved (#5351: on a
     * real SQL driver the write reached a database that has no such table, and
     * the row was lost with only a log line behind it). The engine now compares
     * the resolved driver against the transaction's OWNER (by instance
     * identity) and takes one of two paths:
     *
     * - **Business writes are REFUSED**, loudly and by name, instead of
     *   silently partially committing. The caller chooses explicitly: keep the
     *   objects of one transaction on one datasource, or split the work into
     *   per-datasource units and reconcile them. Refusing is the point — a
     *   caller who asked for atomicity must not be handed best-effort without
     *   being told (the same posture as `batchData`'s atomic gate).
     * - **System writes carved out (#5351)**: objects whose `lifecycle.class`
     *   is `audit` / `telemetry` / `event` — the append-only ledgers ADR-0057
     *   §3.6 routes to a dedicated datasource — are executed OUTSIDE the
     *   ambient transaction, on their own connection, with NO handle from
     *   another driver. They therefore SURVIVE a rollback of the business
     *   transaction ("orphan rows"): an audit row may describe a write that was
     *   rolled back. That is the deliberate direction of error for an
     *   append-only compliance ledger — an extra reconcilable row beats a
     *   missing row for a write that DID commit — and it is what lets a hook
     *   author write an ordinary `afterInsert` audit hook without knowing
     *   datasource routing exists. Recorded in the ADR-0067/ADR-0119 revision.
     *
     * ## The degrade is now a caller's choice, not a fixed caveat
     *
     * When the default driver has no `beginTransaction`, the callback still
     * runs with NO transaction and NO rollback (warning once) — unchanged, and
     * still declared. `opts.require: true` turns that degrade into a THROW for
     * callers who cannot tolerate it; see {@link EngineTransactionOptions}.
     *
     * ## The callback is told whether it owns the transaction
     *
     * The second callback argument carries `owned` — `true` when this call
     * opened the transaction, `false` when it joined an outer one (ADR-0067
     * D2). See {@link EngineTransactionInfo}. Existing one-argument callbacks
     * are unaffected.
     *
     * `trxCtx`/`baseContext` are the engine-local execution-context shape, left
     * loose here per this file's edge-typing rule; consumers narrow at the call
     * site.
     */
    transaction<T>(
        callback: (trxCtx: any, info: EngineTransactionInfo) => Promise<T>,
        baseContext?: any,
        opts?: EngineTransactionOptions,
    ): Promise<T>;

    // ── Batch scope (#33795, ruling 6922040858) ──────────────────────────
    /**
     * Run `callback` as ONE batch for roll-up summaries: the `summary`
     * recompute every write inside it would run after itself is recorded
     * instead, and runs once, over every recorded row, when the callback
     * settles, where a per-row loop pays a recompute per row. (How few
     * statements that takes is the implementation's, not this contract's.)
     *
     * Shape, as the ruling settled it: a callback, entered and left by the
     * engine as {@link transaction} is, with no begin and end pair; a nested
     * call joins the open scope and the outermost call runs the recompute.
     *
     * It defers the roll-up recompute ONLY. Each write's hooks, validation,
     * audit and realtime run where they run outside a scope. A summary field a
     * rule reads is not deferred (ruling 6928862195). A validation rule of any
     * object reading it one hop through a reference, a detail object's
     * `requiredWhen` / `readonlyWhen` (or the `visibleWhen` of a `required`
     * field, which decides whether it is required) reading it on `parent`, a rule of the
     * summary's own object reading it on its own row, a declared bound
     * (`min`, `max`, `precision`, `unique`, …) or unique index on the summary,
     * or a stored computed field of that object calculated from it, whose value
     * the recompute's write judges (three kinds excepted, below), each counts,
     * whether it reads the
     * summary directly, through a formula or stored computed field calculated
     * from it, or up a chain of summaries; so does a stored computed field of
     * any object that reads it one hop, since it stores what it read. Any of
     * them makes the recompute of every roll-up of the child object written
     * run after each row, so a rule's answer, and a stored value, during the
     * batch is what one-by-one writes give.
     *
     * [#44307] A stored computed field of the summary's own object does not
     * count when no value it takes on the way can be refused. It declares no
     * constraint (a column that is NOT NULL, `storage.notNull`, is one), no
     * unique index names it, its expression reads only its own row and calls
     * nothing that depends on when or for whom it runs, and:
     *
     * - it is a `boolean` whose every result is a comparison, a logical
     *   operation, a literal or null; or
     * - it is a `number` or `currency` whose every result is null, a literal,
     *   or `double(round(…))` (`floor`, `ceil`), which literals of 1 or more
     *   may divide; or
     * - it is such an amount in the currency its record names, with or without
     *   a `homeAmount`. The conversion can be refused (a missing rate), so it
     *   counts until a write of that row in this scope has converted it, and
     *   again after the scope writes the row, an exchange rate or a setting,
     *   or runs a raw `execute`.
     *
     * Accepted limit: an amount too large for its database column (about 1e35
     * on PostgreSQL and MySQL), or a home amount above about 1.8e308, is
     * refused only when it is the value the batch ends on.
     *
     * A hook or flow step that reads a
     * parent's summary during the batch reads the value from before the
     * batch, as it does during a multi-row insert, unless the scope was opened
     * with `readsCurrent` (below). A row permission or a sharing rule that
     * reads it does too. Where the parent holds an amount that is converted
     * (above), each reads it as of the last recompute of the batch.
     * The scope is ambient: it covers every write made while the callback
     * runs under the transaction the scope was opened in (or under none, when
     * it was opened outside one), including writes a hook issues on another
     * object (a hook's own insert, update or delete), whose roll-ups are
     * deferred to the end too. A write under another transaction opened
     * within the scope (a hook's own `ctx.api.transaction`, an atomic batch
     * reached from inside a non-atomic one) recomputes at once, inside that
     * transaction, as outside any scope: it may commit before the scope ends.
     * A summary over a summary still recomputes in dependency order.
     *
     * Every way out of the callback recomputes. Resolved: the callback's
     * result, or — when a parent cannot be recomputed after retries — the
     * engine's stale-roll-up refusal (`ERR_SUMMARY_RECOMPUTE`) whose `written`
     * is that result: the writes are stored, only the named summaries are
     * stale. Rejected: the recompute runs for the writes that landed, and the
     * callback's own error is rethrown. Opened inside a {@link transaction},
     * the scope's recompute runs before the commit, so a caller that lets the
     * refusal escape rolls the batch back.
     *
     * `options.readsCurrent` (default `false`) is for a caller that writes a
     * parent and its children in one batch, where the pre-batch value above
     * would reach a hook, a filter, or the row an operation answers with. In
     * such a scope the recorded recomputes run early, before:
     *
     * - an update of a row holding one of those roll-ups;
     * - a read of one, by a hook, a permission check or the caller: a read
     *   that filters, sorts, groups or aggregates by it, or that returns it
     *   (a read whose `fields` name neither a roll-up nor a computed field
     *   does not count), and a raw `execute`;
     * - a read of the record shares, or one a sharing scope narrows (the
     *   caller's own, or that of a `controlled_by_parent` detail's master),
     *   when the recompute could move them: when an `afterUpdate` hook
     *   registered in code for the roll-up's object does not say what it
     *   decides access by (`accessReads` of {@link registerHook}), or names
     *   something the recompute writes: a roll-up, a computed field, a home
     *   amount or its rate, `updated_at`, `updated_by` or the search companion
     *   column. A `beforeUpdate` hook that does not say counts too, beside one
     *   that decides by some field. So the children of an object whose sharing
     *   rules read none of these still recompute once;
     * - a write whose declared `after*` hook could read one, or whose row has
     *   a formula reading one through a reference.
     *
     * Each of them reads what one-by-one writes would have it read. A child
     * a hook writes is not recorded: what is pending runs, and its own
     * recompute follows at once. One reader can tell the difference: an
     * `after*` hook registered in code, reading a total while earlier rows
     * are pending, finds its own row in it.
     * Several children written in a row with none of these between them still
     * recompute once. What an early recompute could not do is reported when
     * the scope ends, in the same refusal. The outermost call's option is the
     * scope's.
     *
     * In every scope, deleting a row that holds roll-ups, permanently too,
     * first runs what is recorded, and the rows its cascade deletes recompute
     * at once: at the end of the scope their parent would be gone. A hook
     * that runs later in the scope then reads the roll-ups as of that delete.
     *
     * OPTIONAL by ruling: a caller probes
     * `typeof engine.deferSummaryRecompute === 'function'`, and without it
     * keeps the per-row recompute — the same values, more statements.
     */
    deferSummaryRecompute?<T>(callback: () => Promise<T>, options?: { readsCurrent?: boolean }): Promise<T>;
    /**
     * May the rows of `object` that one save creates one after the other be
     * stored with one multi-row `insert` instead, with nothing but the number of
     * statements to tell the two apart?
     *
     * `undefined`: no, store them one by one. Otherwise the fields whose value
     * must be the same in all the rows of one such insert (the parents they
     * belong to, often one field); rows that differ in one go in another insert.
     *
     * The answer is about a save that is stored whole or not at all. One of the
     * rows can be refused for a reason that names no row, so a caller rolls a
     * refused save back and runs it again one by one: that says which row, and
     * the hooks run a second time. `beside` names what else the save writes, so
     * that a hook whose second run would be seen (it sends mail, or runs in
     * process) keeps the rows one by one.
     *
     * Ask before the save opens its transaction. Inside an open one the answer
     * is `undefined`: the caller could not take a refused save back by itself.
     *
     * OPTIONAL: an engine without it stores them one by one.
     */
    rowsSavedTogether?(object: string, beside?: readonly { object: string; action: 'create' | 'update' | 'delete' }[]): readonly string[] | undefined;
}
