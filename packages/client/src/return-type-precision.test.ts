// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#8140] The SDK boundary must not erase the spec types it already depends on.
 *
 * ## What can and cannot pin a return-type narrowing
 *
 * These pins are **type-level on purpose**, and the distinction is load-bearing
 * rather than stylistic. A runtime test — call the method against a stubbed
 * transport, assert on the value — stays GREEN against a client that still
 * declares `Promise<any>`, because the value is identical either way. Only the
 * DECLARED type changed, so only a compile-time assertion can observe it.
 *
 * They are compiled: `packages/client/tsconfig.test.json` includes `src/**\/*`
 * and `package.json`'s `typecheck` script names it through
 * `check:test-typecheck`. A pin in a file no tsc program reads is a phantom
 * check (AGENTS.md, "Build & Test") — this one is read by the same gate that
 * holds every other file in this package at zero errors.
 *
 * ## Two independent failure modes, both red without the change
 *
 * 1. `expectTypeOf(...).toEqualTypeOf<X>()` — `any` is not equal to `X` under
 *    vitest's branded equality, so each of these errors while the method still
 *    returns `any`.
 * 2. `@ts-expect-error` on an assignment to a deliberately WRONG shape — `any`
 *    is assignable to everything, so the suppression goes unused and tsc
 *    reports TS2578 ("Unused '@ts-expect-error' directive"). This is the
 *    direction that catches a "narrowing" to something still permissive.
 *
 * The one guard below that is green in BOTH states is labelled as such; it
 * pins a near-miss trap in the spec rather than this package's annotations.
 */

// Pays the source's first dynamic load at collection, never inside a clocked case.
import '@objectstack/spec/api';
import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { ObjectStackClient, ScopedEnvironmentClient } from './index';
import type { CloneDataResult } from './index';
import type {
    OAuthApplication,
    OAuthApplicationPublic,
    OAuthApplicationRegistration,
    OAuthConsentResult,
} from './index';
import type {
    AuthEmailVerificationResult,
    AuthPasswordChangeResult,
    AuthSetInitialPasswordResult,
    AuthStatusReceipt,
    AuthTwoFactorVerificationResult,
    AuthWireUser,
} from './index';
import type {
    OrganizationCreateResult,
    OrganizationEchoWire,
    OrganizationFullWire,
    OrganizationInvitationAcceptResult,
    OrganizationInvitationRejectResult,
    OrganizationInvitationWire,
    OrganizationMembersPage,
    OrganizationMemberWire,
    OrganizationMemberWithUserWire,
    OrganizationRemoveMemberResult,
    OrganizationTeamMemberRemovedReceipt,
    OrganizationTeamMemberWire,
    OrganizationTeamRemovedReceipt,
    OrganizationTeamWire,
    OrganizationWire,
} from './index';
import type { SearchAllResponse } from '@objectstack/spec/api';
// [#17536] The two READ doors' declared element, and the branch of it that made
// the client's authoring-stage declaration wrong. Both are imported as TYPES:
// the pins below are the only thing that can observe a return-type move.
// Published from `@objectstack/spec/api-assembled` since the #18576 split: the
// declarations that embed the assembled package body left `/api`.
import type {
    AssembledInstalledPackage,
    InstalledPackageAtEitherStage,
} from '@objectstack/spec/api-assembled';
import type {
    AnalyticsMetadataResponse,
    AnalyticsSqlResponse,
    TriggerFlowResponse,
} from '@objectstack/spec/api';
import type {
    AnalyticsResult,
    AutomationResult,
    DelegableScope,
    CompanyCoverageAnswer,
    EffectiveAccess,
    FlowRuntimeState,
    FlowUnboundCause,
    ImportObjectResult,
    RecordShare,
    RemoteTable,
    SearchResult,
    ShareLink,
    SharingRuleRow,
    ScheduledWorkState,
} from '@objectstack/spec/contracts';
import type { ActionDescriptor, ExecutionLog, FlowParsed } from '@objectstack/spec/automation';
import type { ExplainDecision } from '@objectstack/spec/security';
import type { InstalledPackage } from '@objectstack/spec/kernel';
import type {
    DeleteMetaItemResponse,
    DeleteDataResponse,
    ListDraftsResponse,
    GetMetaDiagnosticsResponse,
    FindReferencesToMetaResponse,
    AuditMetaItemResponse,
    RollbackMetaItemResponse,
    DiffMetaItemResponse,
    HistoryMetaItemResponse,
    PackagePublishResult,
    DiscardPackageDraftsResponse,
    ListPackageCommitsResponse,
    RevertPackageCommitResponse,
    RollbackToPackageCommitResponse,
    PackageExportManifest,
    MoveIntoPackageResponse,
    DuplicatePackageResponse,
    EnsureCustomizationPackageResponse,
    EnsureOrganizationCustomizationPackageResponse,
} from '@objectstack/spec/api';
import type { ResolvedBook } from '@objectstack/spec/system';
// [#16325] `Environment` — the camelCase row type that used to be the
// obvious-looking (and false) binding for `client.environments.*` — is no
// longer a name `@objectstack/spec` offers from ANY entry: the cloud control
// plane's row contracts left with the `./cloud` subpath and live in the cloud
// repo beside their producer. The near-miss is therefore pinned at the import
// rather than at a member read (regression guard 2 below): the day a row type
// called `Environment` reappears on the package-format subpath, this line
// stops erroring and the unused directive goes red.
// @ts-expect-error `Environment` is not exported by `@objectstack/spec/marketplace` (#16325)
import type { Environment as _RetiredSpecEnvironmentRow } from '@objectstack/spec/marketplace';

declare const client: ObjectStackClient;
declare const scoped: ScopedEnvironmentClient;

/**
 * Compiled, never invoked. Every statement is an assertion tsc evaluates; none
 * of them may perform a request, which is why this is not an `it()` body.
 */
export async function returnTypePrecisionPins(): Promise<void> {
    // ── shape class 1: the contract type, served bare ────────────────────
    // `res.json(await svc.describeDelegableScope(context))` — no envelope.
    expectTypeOf(await client.security.describeDelegableScope()).toEqualTypeOf<DelegableScope>();
    // `res.json(await svc.describeEffectiveAccess(id, context))` — no envelope.
    expectTypeOf(await client.security.describeEffectiveAccess('u1')).toEqualTypeOf<EffectiveAccess>();
    // `res.json(await svc.describeCompanyCoverage(body, context))` — no envelope.
    expectTypeOf(await client.security.describeCompanyCoverage({ unitIds: ['bu_1'] })).toEqualTypeOf<CompanyCoverageAnswer>();

    // ── shape class 2: contract type inside a route-built ENVELOPE ───────
    // The census's highest-risk band: `sendOk(res, { tables })` means the
    // caller holds `{ tables: RemoteTable[] }`, NOT `RemoteTable[]`. Binding
    // the obvious-but-wrong `RemoteTable[]` would typecheck against `any` and
    // ship a false declaration — this pin is what makes that a compile error.
    expectTypeOf(await client.datasources.external.listTables('ds')).toEqualTypeOf<{
        tables: RemoteTable[];
    }>();
    expectTypeOf(await client.datasources.external.import('ds', 'people')).toEqualTypeOf<{
        object: ImportObjectResult;
    }>();

    // ── shape class 3: array ELEMENT typed through the client's own unwrap ─
    // These routes answer `{ data: rows }` with no `success` flag, so
    // `unwrapResponse` passes it through and the method folds it to an array.
    expectTypeOf(await client.shares.list('lead', 'rec_1')).toEqualTypeOf<RecordShare[]>();
    expectTypeOf(await client.shares.rules.list()).toEqualTypeOf<SharingRuleRow[]>();
    expectTypeOf(await client.shareLinks.list()).toEqualTypeOf<ShareLink[]>();

    // ── shape class 4: PARTIAL erasure — precise envelope, `any[]` member ──
    expectTypeOf(await client.automation.listActions()).toEqualTypeOf<{
        actions: ActionDescriptor[];
        total: number;
    }>();
    expectTypeOf(await client.automation.runs.list('flow_a')).toEqualTypeOf<{
        runs: ExecutionLog[];
        hasMore: boolean;
    }>();

    // ── shape class 5: the `<T = …>` DEFAULT on a fixed-shape method ───────
    // Called with no type argument, so the default is what is under test. The
    // caller-supplied `data.*` and `actions.*` generics are deliberately NOT
    // here — see this card's report for why they stay `T = any`.
    expectTypeOf(await client.automation.getFlow('flow_a')).toEqualTypeOf<FlowParsed>();
    expectTypeOf(await client.automation.execute('flow_a')).toEqualTypeOf<AutomationResult>();
    expectTypeOf(await client.automation.getRun('flow_a', 'run_1')).toEqualTypeOf<ExecutionLog>();

    // [#12206, Option A] The write door answers the canonicalized parsed
    // flow — the single true return type the read door already binds. (Its
    // create sibling was retired by #38174, Q-g C.)
    expectTypeOf(await client.automation.update('flow_a', {})).toEqualTypeOf<FlowParsed>();

    // Explicit type arguments still work for a LEGITIMATE narrowing — the
    // parameter was kept, its default moved off `any`, and a constraint was
    // added. This is the compatibility half of the narrowing.
    expectTypeOf(
        await client.automation.getFlow<FlowParsed & { name: 'onboarding' }>('flow_a'),
    ).toEqualTypeOf<FlowParsed & { name: 'onboarding' }>();

    // …and an UNRELATED type is now refused. Without the constraint TypeScript
    // infers `T` from the contextual type and this compiles — which is how the
    // `<T = FlowParsed>` spelling was measured to be only half a fix.
    // @ts-expect-error ExecutionLog does not satisfy `T extends FlowParsed`
    await client.automation.getFlow<ExecutionLog>('flow_a');

    // ── shape class 6: the ScopedEnvironmentClient MIRROR carries the same types ─
    expectTypeOf(await scoped.automation.getFlow('flow_a')).toEqualTypeOf<FlowParsed>();
    expectTypeOf(await scoped.automation.getRun('flow_a', 'run_1')).toEqualTypeOf<ExecutionLog>();
    // ⚠️ [#17536] The ELEMENT moved off `InstalledPackage` (the authoring stage)
    // onto the union the door is declared at. The envelope #8140 pinned here is
    // untouched; see `installedPackageEitherStagePins17536` below for the door
    // reading and the two directions that measure it.
    expectTypeOf(await scoped.packages.list()).toEqualTypeOf<{
        packages: InstalledPackageAtEitherStage[];
        total: number;
    }>();

    // ── [#11924] the two contracts #8140 had to leave missing ─────────────
    // `search` and `data.clone` were deliberate `Promise<any>` holes: their
    // shapes were declared inline on the implementation, reachable from no
    // spec export. #11924 authored `SearchAllResponseSchema` /
    // `CloneDataResponseSchema` in `@objectstack/spec/api` (with conformance
    // coverage on producer and mount — #3877), so the bindings now exist to
    // pin. `search` binds the WHOLE body (the route answers bare);
    // `data.clone` follows its `data.*` siblings' caller-supplied generic.
    expectTypeOf(await client.search('acme')).toEqualTypeOf<SearchAllResponse>();
    expectTypeOf(await client.data.clone('lead', 'rec_1')).toEqualTypeOf<CloneDataResult<any>>();

    // ── shape class 7: z.input vs z.infer, decided by the CONTRACT ─────────
    // `ISecurityService.explain` declares `Promise<ExplainDecision>` (the
    // `z.input` form) and the route relays it with `res.json(decision)` — no
    // parse step anywhere on the path. Binding the post-parse
    // `ExplainDecisionParsed` would assert more than the contract guarantees.
    expectTypeOf(await client.security.explain({ object: 'lead' })).toEqualTypeOf<ExplainDecision>();

    // ── direction 2: a WRONG shape must now be rejected ───────────────────
    // Each suppression below is unused — and therefore a TS2578 error — while
    // the method still returns `any`.

    // @ts-expect-error a DelegableScope is not a string
    const wrongScope: string = await client.security.describeDelegableScope();

    // @ts-expect-error an EffectiveAccess is not a bare list of permission sets
    const wrongAccess: EffectiveAccess['permissionSets'] = await client.security.describeEffectiveAccess('u1');

    // @ts-expect-error the route answers `{ tables }`, not a bare array
    const wrongTables: RemoteTable[] = await client.datasources.external.listTables('ds');

    // @ts-expect-error a flow definition is not an execution log
    const wrongFlow: ExecutionLog = await client.automation.getFlow('flow_a');

    // [#11924] The near-miss trap, now pinned at the BINDING too: the global
    // search body must not satisfy the per-object `SearchResult` contract.
    // Before the binding this suppression was unused (`any` satisfied it).
    // @ts-expect-error the global-search hits carry object/title/snippet/record, not score/document
    const wrongSearch: SearchResult = await client.search('acme');

    // [#11924] And the family distinction: a create's body is NOT a clone's —
    // `CreateDataResult` lacks `sourceId`, so reading a clone through the
    // create type would compile only against an erased return.
    // @ts-expect-error a create result carries no `sourceId`
    const wrongClone: CloneDataResult = await client.data.create('lead', {});

    void wrongScope;
    void wrongAccess;
    void wrongTables;
    void wrongFlow;
    void wrongSearch;
    void wrongClone;
}

/**
 * ⚠️ GREEN IN BOTH STATES, and recorded as such rather than padded into the
 * red list above. This pins a trap in `@objectstack/spec`, not an annotation
 * in this file: `SearchResult` sits one import away from `client.search` and
 * is the WRONG type for it — it contracts the per-object
 * `ISearchService.search`, whose hits carry `score` / `document`, while the
 * cross-object route answers hits of `object` / `id` / `title` / `snippet` /
 * `record`. Binding it would compile and be false. [#11924] `client.search`
 * is now bound to the RIGHT contract (`SearchAllResponse`,
 * `@objectstack/spec/api` — authored with conformance coverage), but the trap
 * itself is unchanged: both exports still exist one import apart, so this
 * guard stays exactly as #8140 left it, and the binding-side twin above
 * (`wrongSearch`) pins the same mismatch in the direction the new declaration
 * makes expressible.
 */
type GlobalSearchHit = {
    object: string;
    id: string;
    title: string;
    snippet?: string;
    record: unknown;
};
declare const searchHit: SearchResult['hits'][number];

export function searchResultIsNotTheGlobalSearchShape(): void {
    // @ts-expect-error `SearchHit` (score/document) is not the global-search hit
    const mismatched: GlobalSearchHit = searchHit;
    void mismatched;
}

/**
 * [#11925] The FIFTH erasure spelling: methods with no return annotation at
 * all, whose published type was inferred from `unwrapResponse< …any… >`.
 *
 * Re-measured at `origin/main` the population is **39**, not the 38 the card
 * recorded — its own single-line reproducer cannot see `environments.get`, whose
 * type argument spans several lines. Of the 39, exactly **three** had a
 * verifiable published type to bind to; the other 36 are recorded on the
 * methods themselves and filed (#12034, #12036, #12038). The bar was not "a
 * plausible type exists" but "the route this method calls demonstrably sends
 * this shape", which is what disqualified most of the population.
 *
 * These pins are type-level for the reason the header of this file gives: a
 * runtime test cannot observe a return-type narrowing at all.
 */
export async function returnTypePrecisionPins11925(): Promise<void> {
    // ── bound 1/3: both surfaces agree on this envelope ──────────────────
    // `runtime`'s `/packages` domain and `rest`'s `GET {base}/packages` both
    // send `{ packages, total: packages.length }`. (The REST twin's
    // `source: 'registry' | 'database' | 'both'` stamp left with its routes in
    // #14503; the `source` the rows carry now is the declared origin, #23972.)
    // ⚠️ [#17536] The ELEMENT moved, the envelope did not — this pin is still
    // #11925's statement that both mounted surfaces agree on
    // `{ packages, total }`, and that half is unchanged.
    expectTypeOf(await client.packages.list()).toEqualTypeOf<{
        packages: InstalledPackageAtEitherStage[];
        total: number;
    }>();

    // ── bound 2/3: the BARE row, no envelope ─────────────────────────────
    // `PATCH /packages/:id` is dispatcher-only and answers `success(pkg)`.
    // This method declared no envelope before the binding either, so only the
    // erased `any` moved.
    expectTypeOf(await client.packages.update('com.acme.crm', { name: 'Acme' }))
        .toEqualTypeOf<InstalledPackage>();

    // ── bound 3/3: the asymmetry named on the card, closed ───────────────
    // `scoped.packages.list` was bound by #8140 because it happened to carry
    // an annotation; its neighbour `get` was not, purely because it lacked
    // one. Same object literal, same route family.
    //
    // ⚠️ [#12034] The SHAPE moved after this pin was written; the fact that
    // the method is BOUND — all #11925 claimed here — did not. What stood in
    // these lines was "the scoped mount is served ONLY by the REST registrar,
    // so unlike the global `client.packages.get` there is one surface and one
    // shape", and #16628 deleted that registrar's `GET /packages/:id`: the
    // mount named there still exists but serves no read, so the sentence was
    // reasoning from a surface that was gone. The dispatcher serves this path
    // — via the `@objectstack/hono` catch-all, which strips the
    // `/environments/:environmentId` prefix before the `/packages` domain
    // sees it — and answers the bare row. ⇒ "one surface and one shape" is
    // still true; the shape is the ROW, and #12034 moved the declaration to
    // match it.
    //
    // ⚠️ [#17536] And the ROW's own declaration moved once more, at the stage
    // axis rather than the envelope axis: `GetInstalledPackageResponseSchema`
    // has read `data: InstalledPackageAtEitherStageSchema` since PR #17517. "One
    // surface and one shape" is STILL true — the shape is the row at whichever
    // manifest stage it was installed at.
    expectTypeOf(await scoped.packages.get('com.acme.crm'))
        .toEqualTypeOf<InstalledPackageAtEitherStage>();

    // ── direction 2: a WRONG shape must now be rejected ───────────────────
    // ⚠️ Only ONE of the two below was red before #11925's change, and the
    // split is stated here rather than glossed, because a suppression that was
    // already used is a regression guard and not evidence the binding was
    // needed. Ablation (revert `index.ts` to `origin/main`, keep this file)
    // measured it: the ablated run reports TS2578 at `wrongUpdate` ONLY.
    //
    // `packages.update` was bare `any` before, and `any` IS assignable to
    // `string`, so its suppression went unused → TS2578. `packages.list` was
    // never bare: it declared a real envelope (`{ packages: any[]; total }`)
    // whose MEMBER was the erased part, and an envelope is not assignable to a
    // bare array in either state. Its suppression is used before AND after — a
    // regression guard against a future "narrowing" that flattens the envelope
    // away.
    //
    // ⚠️ [#12034] A THIRD line stood here and is gone rather than reworded:
    //
    //     // @ts-expect-error the scoped detail route answers `{ package }`, not the bare row
    //     const wrongScopedGet: InstalledPackage = await scoped.packages.get('com.acme.crm');
    //
    // labelled, correctly for its time, GREEN IN BOTH STATES. Both halves of
    // it died with #16628: the claim is false (the route answers the bare row,
    // so the assignment is legal and the suppression would be UNUSED — TS2578,
    // a red gate), and the label cannot be restored by flipping the claim,
    // because a line that is red before #12034 is not green in both states of
    // #11925 and this paragraph is the record of #11925's ablation, not a
    // description of today's tree. ⇒ The scoped `get`'s direction-2 evidence
    // moved, in the same PR, to `returnTypePrecisionPins12034` below, where it
    // sits beside the three siblings that fail the identical way and where its
    // red-before measurement belongs.

    // GREEN IN BOTH STATES — regression guard, not red-before evidence.
    // @ts-expect-error the route answers `{ packages, total }`, not a bare array
    const wrongList: InstalledPackage[] = await client.packages.list();

    // RED BEFORE: `any` is assignable to `string`, so this suppression is
    // unused (TS2578) until `packages.update` is bound.
    // @ts-expect-error `packages.update` answers the row, not a string
    const wrongUpdate: string = await client.packages.update('com.acme.crm', { name: 'Acme' });

    void wrongList;
    void wrongUpdate;
}

/**
 * [#12038] The 16 bindings of the recorded five-part ruling (1C · 2C · 3A ·
 * 4A · 5A): the meta.* history/diagnostics family and the packages.*
 * lifecycle family, each bound to the describe-only transcription of its
 * producer's declared return (`@objectstack/spec/api`), schema → ledger row →
 * annotation, in that order. Type-level for the reason this file's header
 * gives; each `toEqualTypeOf` is red while the method still returns `any`.
 */
export async function returnTypePrecisionPins12038(): Promise<void> {
    // ── the meta.* eight ──────────────────────────────────────────────────
    expectTypeOf(await client.meta.listDrafts()).toEqualTypeOf<ListDraftsResponse>();
    expectTypeOf(await client.meta.getDiagnostics()).toEqualTypeOf<GetMetaDiagnosticsResponse>();
    expectTypeOf(await client.meta.getReferences('view', 'account_list')).toEqualTypeOf<FindReferencesToMetaResponse>();
    expectTypeOf(await client.meta.getBookTree('handbook')).toEqualTypeOf<ResolvedBook>();
    expectTypeOf(await client.meta.getAudit('view', 'account_list')).toEqualTypeOf<AuditMetaItemResponse>();
    expectTypeOf(await client.meta.rollbackItem('view', 'account_list', 3)).toEqualTypeOf<RollbackMetaItemResponse>();
    expectTypeOf(await client.meta.diffItem('view', 'account_list')).toEqualTypeOf<DiffMetaItemResponse>();
    // [#13523] The ninth door of this family — declared after the ruling's
    // bindings were written (#12005, PR #13521), so it kept a
    // pre-declaration spelling on BOTH of its exits until now. See
    // `returnTypePrecisionPins13523` below for the scoped exit and for the
    // wrong-shape direction; the two are pinned TOGETHER on purpose.
    expectTypeOf(await client.meta.getHistory('view', 'account_list')).toEqualTypeOf<HistoryMetaItemResponse>();
    // Ruling 1C: `getPublished` is bound to `unknown` BY RULING — an
    // arbitrary metadata item body, never a union frozen against the type
    // registry. `unknown` (not `any`) is the binding: callers must narrow.
    expectTypeOf(await client.meta.getPublished('view', 'account_list')).toEqualTypeOf<unknown>();
    // Ruling 2C: `migrateStored` is the one method that STAYS unbound — its
    // report's only named type lives in `@objectstack/metadata-protocol`,
    // which this package does not depend on. Pinned so a well-meaning sweep
    // does not "fix" it against the ruling.
    expectTypeOf(await client.meta.migrateStored()).toBeAny();
    // `migrateRecordCurrencyCodes` is unbound for the same reason (its report
    // type lives in `@objectstack/objectql`), but answers `unknown`, not `any`:
    // the caller narrows, and `exported-any-returns.json` stays shrink-only.
    expectTypeOf(await client.meta.migrateRecordCurrencyCodes({ object: 'deal', field: 'amount', code: 'USD' })).toEqualTypeOf<unknown>();

    // ── the packages.* eight ──────────────────────────────────────────────
    expectTypeOf(await client.packages.publish('com.acme.crm')).toEqualTypeOf<PackagePublishResult>();
    expectTypeOf(await client.packages.discardDrafts('com.acme.crm')).toEqualTypeOf<DiscardPackageDraftsResponse>();
    expectTypeOf(await client.packages.listCommits('com.acme.crm')).toEqualTypeOf<ListPackageCommitsResponse>();
    expectTypeOf(await client.packages.revertCommit('com.acme.crm', 'cmt_1')).toEqualTypeOf<RevertPackageCommitResponse>();
    expectTypeOf(await client.packages.rollback('com.acme.crm', 'cmt_1')).toEqualTypeOf<RollbackToPackageCommitResponse>();
    expectTypeOf(await client.packages.export('com.acme.crm')).toEqualTypeOf<PackageExportManifest>();
    expectTypeOf(await client.packages.moveIn('com.acme.crm', { items: [{ type: 'flow', name: 'f' }] })).toEqualTypeOf<MoveIntoPackageResponse>();
    expectTypeOf(await client.packages.duplicate('com.acme.crm', 'com.acme.copy')).toEqualTypeOf<DuplicatePackageResponse>();
    expectTypeOf(await client.packages.ensureCustomization('com.acme.crm')).toEqualTypeOf<EnsureCustomizationPackageResponse>();
    expectTypeOf(await client.packages.ensureOrganizationCustomization()).toEqualTypeOf<EnsureOrganizationCustomizationPackageResponse>();

    // ── direction 2: a WRONG shape must now be rejected ───────────────────
    // Each suppression is unused — a TS2578 error — while the method still
    // returns `any`.

    // @ts-expect-error the timeline is enveloped in `{ commits }` (the handler's wrapper), not a bare array
    const wrongCommits: ListPackageCommitsResponse['commits'] = await client.packages.listCommits('com.acme.crm');

    // The 3A distinction, pinned at the binding: the COMMIT rollback answers
    // `revertedCommits`/`failed`, never the retired version-rollback shape.
    // @ts-expect-error the COMMIT-rollback payload carries no `restoredVersion`
    void (await client.packages.rollback('com.acme.crm', 'cmt_1')).restoredVersion;

    // @ts-expect-error a diagnostics sweep is not its entries array
    const wrongDiagnostics: GetMetaDiagnosticsResponse['entries'] = await client.meta.getDiagnostics();

    // Ruling 1C's other half: `unknown` is not `any` — an unnarrowed
    // published body must not be treated as an arbitrary record.
    // @ts-expect-error the published body is `unknown` and must be narrowed before member access
    void (await client.meta.getPublished('view', 'account_list')).columns;

    void wrongCommits;
    void wrongDiagnostics;
}

/**
 * [#13523] The history door — the #12038 family's ninth member, and the one
 * whose declaration landed AFTER the ruling's bindings were written.
 *
 * ## Why this door needed its own block: it has TWO exits, and they disagreed
 *
 * `getHistory` exists twice in `./index.ts` — once on `ObjectStackClient` and
 * once on `ScopedEnvironmentClient` — and the two are not independent doors.
 * They are the SAME mount replayed against `/environments/:environmentId`
 * (`registerForBase` in `rest-server.ts`), so they answer a byte-identical
 * body. Their DECLARATIONS were nevertheless in two different pre-declaration
 * states:
 *
 *   - the unscoped exit declared a hand-written inline shape;
 *   - the scoped exit declared NOTHING — no return annotation, and `_unwrap`
 *     called with no type argument, so `T` had no inference site and the
 *     published method resolved to `Promise< unknown >`.
 *
 * Binding one and leaving the other would have RELOCATED that divergence
 * rather than removed it, which is why the equality pin below is the first
 * assertion in this block: it is red both when neither exit is bound and when
 * only one is.
 *
 * ## The rebind is a NARROWING, not a rename
 *
 * The inline shape and `HistoryMetaItemResponse` are not field-for-field
 * equivalent, so this is a real move of a published face. Every difference is
 * pinned below, in the direction that is red before the change.
 */
export async function returnTypePrecisionPins13523(): Promise<void> {
    // ── the two exits are ONE door ────────────────────────────────────────
    // RED BEFORE in both of the ways it can be: the inline shape is not
    // `unknown` (neither exit bound), and neither is equal to the published
    // type (one exit bound). This is the assertion that refuses a half-fix.
    type UnscopedHistory = Awaited<ReturnType<ObjectStackClient['meta']['getHistory']>>;
    type ScopedHistory = Awaited<ReturnType<ScopedEnvironmentClient['meta']['getHistory']>>;
    expectTypeOf<UnscopedHistory>().toEqualTypeOf<HistoryMetaItemResponse>();
    expectTypeOf<ScopedHistory>().toEqualTypeOf<HistoryMetaItemResponse>();
    expectTypeOf<UnscopedHistory>().toEqualTypeOf<ScopedHistory>();

    // The scoped exit answered `unknown`, which has NO members — so this
    // member read is red before the rebind (TS2339/TS18046) and is the
    // simplest statement of what that exit's callers could not do.
    void (await scoped.meta.getHistory('view', 'account_list')).events;

    const event = (await client.meta.getHistory('view', 'account_list')).events[0];

    // ── difference 1: `actor` is NULLABLE, and the inline shape said it was not ─
    // The consequential one. `rowToEvent` writes `null` for every
    // system-initiated write (boot sync, migration, scheduled job) and the
    // schema declares it "never a sentinel string", so callers that resolve
    // the actor against `sys_user` must be able to tell "nobody" from "a user
    // id". The inline `actor: string` type-checked those callers against a
    // promise the door has never made.
    // RED BEFORE: the suppression is unused (TS2578) while `actor` is `string`.
    // @ts-expect-error `actor` is `string | null` — a system-initiated event names no user
    const actorIsNeverNull: string = event.actor;

    // ── difference 2: `op` is a CLOSED vocabulary, not a plain string ──────
    // RED BEFORE: with `op: string` this comparison overlaps and the
    // suppression goes unused (TS2578).
    // @ts-expect-error `save` is not in the ADR-0008 §2.4 change-log vocabulary
    const opOutsideTheVocabulary = event.op === 'save';

    // ── difference 3: `ref.org` is ALWAYS written, not optional ───────────
    // The positive direction on purpose: red before as TS2322
    // (`string | undefined` is not assignable to `string`), green after.
    const org: string = event.ref.org;

    // ── differences 4-6: three members the inline shape omitted entirely ──
    // Red before as TS2339 — the inline shape declared no such properties, so
    // no caller could reach the version lineage the rollback door pins
    // against, nor the rename door's previous name.
    const lineageVersion: number | undefined = event.version;
    const previousName: string | undefined = event.previousName;
    const refVersion: string | undefined = event.ref.version;

    void actorIsNeverNull;
    void opOutsideTheVocabulary;
    void org;
    void lineageVersion;
    void previousName;
    void refVersion;
}

/**
 * [#12034 — shipping half] The three `packages` WRITE verbs, bound to the bare
 * `InstalledPackage` row.
 *
 * These did not carry an ERASED type, they carried a FALSE one:
 * `{ package: any; message?: string }`, a body no surface has ever emitted.
 * The only serving surface is `runtime`'s `/packages` domain — the REST
 * registrar mounts no twin for `POST /packages`,
 * `PATCH /packages/:id/enable` or `PATCH /packages/:id/disable`, measured by
 * driving `registerPackageRoutes` and enumerating what it mounted — and it
 * answers `success(pkg)`. That the WIRE says so is pinned against the real
 * dispatcher in `packages-write-envelope.test.ts`; that the DECLARATION says
 * so can only be pinned here, for this file's standing reason.
 *
 * ⭐ `packages.get` was deliberately ABSENT from this list and is now IN it —
 * both the global method and its scoped twin. It was the half of #12034 that
 * did not ship, because its two mounted surfaces answered different envelopes
 * (dispatcher `success(pkg)`, REST `sendOk(res, { package })`), so no
 * declaration was true on both and binding either member would have hardened a
 * falsehood — the very defect this function closes for its neighbours.
 *
 * The maintainer ruled Option A on 2026-09-09 (converge on the bare row), and
 * the convergence then arrived from an unexpected direction: #16628 deleted
 * the REST twin instead of changing it, so the producers converged by
 * SUBTRACTION and no producer edit was left for this card to make. The fork is
 * gone either way, and what it leaves behind is worse than an erasure — a
 * declaration describing a body no surface emits anywhere — which is why the
 * scoped member (`InstalledPackage`, never `any`) is the sharper of the two.
 */
export async function returnTypePrecisionPins12034(): Promise<void> {
    // ── direction 1: the bare row, on all five ───────────────────────────
    expectTypeOf(await client.packages.install({ id: 'com.acme.crm', version: '1.0.0' }))
        .toEqualTypeOf<InstalledPackage>();
    expectTypeOf(await client.packages.enable('com.acme.crm')).toEqualTypeOf<InstalledPackage>();
    expectTypeOf(await client.packages.disable('com.acme.crm')).toEqualTypeOf<InstalledPackage>();
    // The two the ruling added. Same row, same projection: the `/packages`
    // domain builds the detail body and every `list` row with ONE expression,
    // `withWritableVerdict(qlService, toPackageResponse(pkg))`, so this pin and
    // the element type on `list` are two readings of one producer.
    //
    // ⚠️ [#17536] Which is why these two READ members moved and the WRITE
    // members above did not — all four of them (`install`, `enable`, `disable`,
    // `update`) still answer `Promise<InstalledPackage>`. One producer expression
    // serves `list` and `get`, and PR #17517 declared what it serves —
    // `InstalledPackageAtEitherStageSchema` — on both read doors. The install
    // member answers the row its own request contract produced
    // (`PackageInstallRequestSchema` declares `manifest: ManifestSchema`, the
    // AUTHORING stage), so its declaration is unchanged and this asymmetry is the
    // measurement, not an oversight.
    expectTypeOf(await client.packages.get('com.acme.crm'))
        .toEqualTypeOf<InstalledPackageAtEitherStage>();
    expectTypeOf(await scoped.packages.get('com.acme.crm'))
        .toEqualTypeOf<InstalledPackageAtEitherStage>();

    // ── direction 2: the read the false declaration invited must now FAIL ─
    // ⚠️ RED BEFORE, all three: while the member was `any`, `.package` was a
    // legal read, so each suppression below went UNUSED and tsc reported
    // TS2578. That unused-suppression signal IS the defect stated as a
    // compile error — the whole point of the card is that
    // `(await client.packages.enable(id)).package` compiled and was
    // `undefined` at runtime. After the binding the row has no `package` key,
    // the suppressions are used, and the reads are refused at the call site
    // where a consumer would have written them.
    // @ts-expect-error the install route answers the row; there is no `.package`
    void (await client.packages.install({ id: 'com.acme.crm', version: '1.0.0' })).package;
    // @ts-expect-error the enable route answers the row; there is no `.package`
    void (await client.packages.enable('com.acme.crm')).package;
    // @ts-expect-error the disable route answers the row; there is no `.package`
    void (await client.packages.disable('com.acme.crm')).package;

    // Same direction for the `message` sibling the old envelope also promised
    // and no surface sends.
    // @ts-expect-error no surface sends a `message` alongside the row
    void (await client.packages.enable('com.acme.crm')).message;

    // ── the half that shipped LAST, same direction, same mechanism ───────
    // ⚠️ RED BEFORE, both. Each `.package` read below compiled against the
    // declaration it replaces, so each suppression went UNUSED and tsc
    // reported TS2578 — and the two get there by different routes, which is
    // why both are pinned rather than one standing for the pair:
    //
    //   client.packages.get  declared `{ package: any }`  — the member existed
    //     and was `any`, the same erasure-hidden falsehood as the three above.
    //   scoped.packages.get  declared `{ package: InstalledPackage }` — the
    //     member existed with a REAL type behind it, so nothing about the read
    //     looked erased at all. Nothing on any surface has emitted that body
    //     since #16628.
    //
    // After the binding neither row has a `package` key, both suppressions are
    // used, and the read is refused at the call site where a consumer would
    // have written it. `(await client.packages.get(id)).package` is exactly the
    // read the card was filed about.
    // @ts-expect-error the detail route answers the row; there is no `.package`
    void (await client.packages.get('com.acme.crm')).package;
    // @ts-expect-error the scoped detail route answers the row; there is no `.package`
    void (await scoped.packages.get('com.acme.crm')).package;
}

// A SERVED row is the registry record plus the read door's own verdicts,
// `writable` (#23972 declared it on the served row, not on the record) and
// `disableable` (#28318, declared beside it), and `uninstallable` (#40333).
declare const authoringRow: InstalledPackage & { writable: boolean; disableable: boolean; uninstallable: boolean };
declare const assembledRow: AssembledInstalledPackage & { writable: boolean; disableable: boolean; uninstallable: boolean };

/**
 * [#17536] The four `/packages` READ members declare the stage the DOOR is
 * declared at, not the stage they happened to be bound to first.
 *
 * ## What was wrong
 *
 * PR #17517 declared both read doors at EITHER manifest stage —
 * `ListInstalledPackagesResponseSchema.packages` is
 * `z.array(InstalledPackageAtEitherStageSchema)` and
 * `GetInstalledPackageResponseSchema.data` is that same schema. This SDK went on
 * declaring `InstalledPackage`, the AUTHORING stage, on all four read members.
 * ⇒ A response the server is declared able to send was one this client's own
 * types said could not arrive. `packages/spec` is the one contract and this is a
 * consumer of it (Prime Directive #12), so the consumer's declaration moves.
 *
 * ## Why these pins are type-level, like every other pin in this file
 *
 * Nothing about the VALUES changed. A `defineStack()` host has been installing
 * assembled-manifest rows into the same table the whole time, and both read
 * doors have been serving them. Only the declaration moved, so only a
 * compile-time assertion can observe it — a runtime test is green either way.
 *
 * ## The two directions, and the control that makes direction 1 mean something
 *
 * Direction 1 asserts the declared return now ADMITS an assembled-stage row.
 * That assertion is only evidence if an assembled row was REFUSED before, so the
 * refusal is pinned in the same breath: the four WRITE members did not move,
 * and the `@ts-expect-error` on `install` below is exactly the assignment
 * direction 1 makes. If `AssembledInstalledPackage` were assignable to
 * `InstalledPackage` after all, that suppression would go UNUSED and tsc would
 * report TS2578 — so the pair fails loudly instead of passing vacuously.
 *
 * Direction 2 asserts what the widening did NOT buy, and it is narrower than it
 * looks: the suppressed assignment gives `manifest` a STRING PRIMITIVE, which
 * both branches of the union refuse, so the suppression is USED. That is the
 * line that reddens (TS2578, unused directive) if these members are ever
 * "widened" to `any` / `unknown` to make a payload fit.
 *
 * ⛔ It does NOT measure object-shaped tolerance, and at this head there is
 * some: on the assembled branch `manifest` is declared `Record<string, unknown>`
 * (the deliberate annotation on `RecordStagePackageBodySchema` in
 * `packages/spec/src/stack.zod.ts`, the #14513 pattern), so an object
 * `manifest` belonging to NEITHER stage compiles against these members. The
 * runtime is the half that is correct —
 * `InstalledPackageAtEitherStageSchema.safeParse()` refuses that same row, and
 * that refusal is pinned beside its producer in
 * `packages/runtime/src/domains/packages-read-delete-response-conformance.test.ts`.
 * The type-level gap is the accepted static contract: #19324 was ruled (letter
 * 丙) to record it at `RecordStagePackageBodySchema` rather than close it. The
 * third pin below records it as the behaviour it is, so the day the body is
 * typed precisely this file says so.
 *
 * ## Ablation, measured rather than asserted
 *
 * Restore `packages/client/src/index.ts` to the blob it carried BEFORE this card
 * — `git show 21e6b9887c^:packages/client/src/index.ts`, blob `c12b554d20`, a
 * fixed anchor rather than a moving `origin/main` — keep this file, run
 * `tsc --noEmit -p tsconfig.test.json`: exit 2, **ten** errors — the five
 * `toEqualTypeOf` pins that name the union (TS2344, here and in the three blocks
 * above), the four direction-1 assignments below (TS2322), and the #19324 gap
 * pin below (TS2322 — with the authoring stage restored its `objects` value is
 * refused; ⚠️ that is NOT the tolerance it records at head, so read its own
 * comment for what it measures). Both `@ts-expect-error` lines stay USED in that
 * run (0 TS2578), which is what makes them controls rather than evidence: they
 * are labelled GREEN IN BOTH STATES below.
 */
export function installedPackageEitherStagePins17536(): void {
    // ── direction 1: the assembled stage is ADMITTED, on all four read members ─
    // RED BEFORE, all four: the declared element was `InstalledPackage`, whose
    // `manifest` is `ManifestSchema` (the authoring stage), and an assembled body
    // is not assignable to it.
    const getAdmitsAssembled: Awaited<ReturnType<typeof client.packages.get>> = assembledRow;
    const scopedGetAdmitsAssembled: Awaited<ReturnType<typeof scoped.packages.get>> = assembledRow;
    const listAdmitsAssembled: Awaited<ReturnType<typeof client.packages.list>>['packages'][number] =
        assembledRow;
    const scopedListAdmitsAssembled: Awaited<
        ReturnType<typeof scoped.packages.list>
    >['packages'][number] = assembledRow;

    // GREEN IN BOTH STATES — regression guard, not red-before evidence. The move
    // is a WIDENING: the authoring stage stays admitted. A "fix" that swapped one
    // stage for the other rather than declaring the union reddens here.
    const getStillAdmitsAuthoring: Awaited<ReturnType<typeof client.packages.get>> = authoringRow;

    // ── the control: the WRITE members did not move ──────────────────────────
    // GREEN IN BOTH STATES — a control, not red-before evidence, and that is
    // exactly its job. `POST /packages` declares `manifest: ManifestSchema` on
    // its REQUEST contract, so the row it answers is the authoring stage and
    // stays declared as one. This suppression is the same assignment direction 1
    // makes, against the member that did NOT move: it is USED precisely because
    // an assembled row is refused by an `InstalledPackage` annotation, so if the
    // two were assignable after all it would go unused (TS2578) and direction 1
    // would be shown to have been passing vacuously.
    // @ts-expect-error the install door answers the AUTHORING stage; an assembled row is not one
    const installRefusesAssembled: Awaited<ReturnType<typeof client.packages.install>> = assembledRow;

    // ── direction 2: a manifest that is not an OBJECT AT ALL is refused ─────
    // GREEN IN BOTH STATES — the second control, and this is the whole of what
    // it measures: a STRING PRIMITIVE is refused by both branches of the union,
    // so the suppression is USED. It reddens (TS2578, unused suppression) if
    // these members are ever widened to `any` or `unknown`. ⛔ It says nothing
    // about an object-shaped `manifest` belonging to neither stage — that one
    // compiles today, and is pinned as such directly below.
    //
    // ⚠️ The suppression sits on the PROPERTY, not on the `const`. Measured: tsc
    // reports this mismatch at the offending member of the object literal, so a
    // directive on the declaration line covers the wrong line and goes unused —
    // TS2578, a red gate that says nothing about the union.
    const neitherStage: Awaited<ReturnType<typeof client.packages.get>> = {
        ...authoringRow,
        // @ts-expect-error a manifest must at least be an object; neither branch of the union admits a string
        manifest: 'com.acme.crm@1.0.0',
    };

    // ── the KNOWN GAP, pinned as the behaviour it IS (#19324) ─────────────
    // ⛔ NOT a guarantee — a measurement, written down so it cannot change in
    // silence. `AssembledInstalledPackage['manifest']` is
    // `Record<string, unknown>` (from the deliberate
    // `z.ZodType<Record<string, unknown>, …>` annotation on
    // `RecordStagePackageBodySchema` in `packages/spec/src/stack.zod.ts`, the
    // #14513 pattern — TS7056 and a declaration-chunk ceiling), so the
    // assembled branch admits ANY object and the assignment below COMPILES at
    // this head. Measured with `tsc` against the published declarations; the
    // runtime disagrees and is the correct half:
    // `InstalledPackageAtEitherStageSchema.safeParse()` answers `success: false`
    // for this very row. #19324 was ruled (letter 丙) to keep this as the
    // accepted static contract, so this pin stays until the body is typed
    // precisely.
    //
    // ⚠️ There is deliberately no `@ts-expect-error` here. The day the assembled
    // body is typed precisely (the A2 form recorded at
    // `RecordStagePackageBodySchema`), tsc reds on THIS line — and that red is the
    // notification this pin exists to deliver: read it as "the gap closed", then
    // delete this block and tighten the `manifest` guidance on
    // `ObjectStackClient.packages.list` in `index.ts`, which sends callers
    // through a `packages/spec` parse precisely because the type cannot carry
    // the narrowing today.
    const objectToleranceGap19324: Awaited<ReturnType<typeof client.packages.get>> = {
        ...authoringRow,
        manifest: { bogus: 1, objects: 'not-even-an-array' },
    };

    void getAdmitsAssembled;
    void scopedGetAdmitsAssembled;
    void listAdmitsAssembled;
    void scopedListAdmitsAssembled;
    void getStillAdmitsAuthoring;
    void installRefusesAssembled;
    void neitherStage;
    void objectToleranceGap19324;
}

/**
 * [#12104 — the in-repo half] The SIXTH erasure spelling: no return annotation
 * and `return res.json()`, whose published type came from `lib.dom`'s
 * `Response.json(): Promise< any >`. The method names neither `any` nor
 * `Promise` nor `unwrapResponse`, which is how the class survived two censuses.
 *
 * Five of the card's 43 are bound here — the families whose producers are IN
 * THIS REPO, so the true type is measurable by DRIVING them
 * (`analytics-automation-json-erasure.test.ts`: a real `AnalyticsService`, a
 * real `AutomationEngine`, the real `HttpDispatcher` and the real `RestServer`,
 * with only the socket stood in for). The other 38 are the better-auth-backed
 * `auth.*` / `organizations.*` / `oauth.*` families and are NOT touched here.
 *
 * ## What makes these five different from every binding above — and what
 * ## #13079 changed
 *
 * `unwrapResponse` strips the `{ success, data }` envelope; `res.json()` does
 * not. When #12104 bound them, four of the five ended `res.json()` and
 * resolved to the ENVELOPE, and the annotations said so. #13079 (maintainer
 * ruling 2026-08-31, option A) converged those four on `unwrapResponse`, so
 * all five now resolve to the PAYLOAD: three to the route's declared `data`
 * member, one to the same `AutomationResult` its sibling `execute` unwraps,
 * and `queryDataset` — served by `@objectstack/rest` with no envelope at all,
 * PROTECTED by the ruling — to the bare payload it always answered. The pins
 * below are the #12104 pins REVERSED, not deleted: the payload read compiles,
 * the envelope read (`.data`) is the type error. Getting any of them wrong
 * typechecks against `any` and ships a false declaration — the census's
 * highest-risk band.
 *
 * Type-level for the reason this file's header gives: a runtime test cannot
 * observe a return-type change at all — `envelope-convergence.test.ts` pins
 * the VALUE, this function pins the DECLARATION.
 */
export async function returnTypePrecisionPins12104(): Promise<void> {
    // ── [#13079] the three dispatcher-served analytics reads: the PAYLOAD ──
    // Each is the route's declared `data` member — what `deps.success(v)`
    // wrapped and `unwrapResponse` hands back — indexed off the envelope type
    // rather than re-declared, so the annotation follows the route's schema.
    expectTypeOf(await client.analytics.query({ cube: 'crm_account', measures: ['n'] }))
        .toEqualTypeOf<AnalyticsResult>();
    expectTypeOf(await client.analytics.meta()).toEqualTypeOf<AnalyticsMetadataResponse['data']>();
    expectTypeOf(await client.analytics.explain({ cube: 'crm_account', measures: ['n'] }))
        .toEqualTypeOf<AnalyticsSqlResponse['data']>();

    // ── the trigger door: the SAME payload its sibling `automation.execute`
    //    unwraps — one handler, one shape, since #13079 ─────────────────────
    expectTypeOf(await client.automation.trigger('approve_account', {}))
        .toEqualTypeOf<AutomationResult>();

    // ── the one REST-served method: the BARE payload, unchanged ───────────
    expectTypeOf(await client.analytics.queryDataset({ selection: { measures: ['n'] } }))
        .toEqualTypeOf<AnalyticsResult>();

    // ── direction 2, REVERSED by #13079: the ENVELOPE reads must now FAIL ──
    // Before #13079 these four suppressions sat on the PAYLOAD read (`.rows`,
    // `.length`, `.sql`, `.runId`) because the methods answered the envelope.
    // Reversed, not deleted: each now sits on the `.data` read a pre-#13079
    // caller wrote, so a method that slid back to `res.json()` — or a
    // declaration that slid back to the envelope — leaves its suppression
    // unused (TS2578) and this file red.
    // @ts-expect-error `analytics.query` answers the AnalyticsResult itself; there is no `.data`
    void (await client.analytics.query({ cube: 'crm_account', measures: ['n'] })).data;
    // @ts-expect-error `analytics.meta` answers the bare cube list; there is no `.data`
    void (await client.analytics.meta()).data;
    // @ts-expect-error `analytics.explain` answers `{ sql, params }`; there is no `.data`
    void (await client.analytics.explain({ cube: 'crm_account', measures: ['n'] })).data;
    // @ts-expect-error `automation.trigger` answers the run itself; there is no `.data`
    void (await client.automation.trigger('approve_account', {})).data;

    // …and the method that was ALWAYS bare keeps its pin verbatim: the
    // convergence made the other four look like it, it did not touch it.
    // @ts-expect-error `queryDataset` is served bare by @objectstack/rest — there is no envelope
    void (await client.analytics.queryDataset({ selection: { measures: ['n'] } })).data;

    // [#13078] RE-JUDGED, not re-spelled (the #6442 treatment): two
    // suppressions here used to pin that `TriggerFlowResponse.data` declared
    // neither `runId` nor `screen` — the near-miss trap that made binding the
    // schema a false narrowing. That premise is retired by design:
    // #13078 widened both stale schemas to parity with the contracts their
    // routes relay, so the old pins' suppressions would now be UNUSED
    // (TS2578) precisely because the defect they pinned is fixed. The new
    // truth is stronger and pinned as an equality: the schema's `data` IS the
    // producer contract. Narrow the schema again and this goes red — the same
    // guard, pointing in the direction that is now true. (The annotations
    // above still bind the CONTRACT on purpose: it is the source the routes
    // relay; the schema is its transcription.)
    expectTypeOf<TriggerFlowResponse['data']>().toEqualTypeOf<AutomationResult>();
}

/**
 * [commit e944fdb24 — the `oauth.*` family, card 1 of 3 of #12104] The five better-auth
 * -backed methods #12104 deliberately left alone. FOUR are bound here. The
 * fifth — `oauth.applications.delete` — was left at `Promise< any >` by this
 * card on purpose and was bound afterwards by #15451; its pins live in
 * `returnTypePrecisionPins15451` below, and the section further down records
 * why it could not be bound here.
 *
 * ## These shapes were read off the WIRE, not off better-auth's `.d.ts`
 *
 * The maintainer's 2026-08-31 ruling on #12104 is explicit that better-auth's
 * own types are the pre-serialization SERVER shape and the wire is the only
 * source of truth. That distinction paid twice here, and both times the
 * vendor's declaration was the WIDER, wrong answer:
 *
 *  1. `getPublic` is declared `OAuthClient` — the full row — but the handler
 *     hand-picks seven columns. `OAuthApplicationPublic` is that projection,
 *     derived with `Pick` so it cannot drift from its parent.
 *  2. `user_id` and `application_type` are declared nullable by the vendor,
 *     but the serialiser folds a null column to `undefined`, so `null` is
 *     unreachable on the wire and is not declared.
 *
 * ## The ruling's ISO-8601 clause has NO SITE in this family
 *
 * The ruling ordered every `Date`-typed field declared as an ISO `string`.
 * This family has none to declare: RFC 7591 carries `client_id_issued_at` and
 * `client_secret_expires_at` as Unix-epoch SECONDS, and the provider converts
 * its stored `Date` to a number before serialising. So the wire sends neither
 * a `Date` nor an ISO string — it sends a `number`, and that is what these
 * pins hold it to. The ruling's PROHIBITIONS still bind and are satisfied
 * here: no `Date` is declared and no revival layer exists.
 *
 * ## `oauth.applications.delete` was NOT bound here, and that was the finding
 *
 * Its route answers HTTP 200 with a ZERO-BYTE body, so the method's
 * `res.json()` rejected with a `SyntaxError` on every successful delete. No
 * annotation could be honest while that stood — binding it needed a behaviour
 * change, which was a decision beyond this family's type-narrowing scope, so
 * its `exported-any-returns.json` entry stayed open. That is what the
 * shrink-only ledger is for, and #15451 is the card that collected the debt:
 * the entry is gone and the binding is pinned below.
 *
 * Type-level for the reason this file's header gives: only a compile-time
 * assertion can observe a return-type change.
 */
export async function returnTypePrecisionPins14312(): Promise<void> {
    // ── the four bindings ────────────────────────────────────────────────
    // Registration is the only shape carrying `client_secret`, and the only
    // one that can carry server-owned `resources` — hence its own type.
    expectTypeOf(
        await client.oauth.applications.register({ redirect_uris: ['https://app.example.com/cb'] }),
    ).toEqualTypeOf<OAuthApplicationRegistration>();
    expectTypeOf(await client.oauth.applications.get('c_1')).toEqualTypeOf<OAuthApplication>();
    expectTypeOf(await client.oauth.applications.getPublic('c_1'))
        .toEqualTypeOf<OAuthApplicationPublic>();
    expectTypeOf(await client.oauth.consent({ accept: true })).toEqualTypeOf<OAuthConsentResult>();

    // ── the ruling, made mechanical ──────────────────────────────────────
    // The timestamps are NUMBERS. This is the pin that goes red if a later
    // sweep "improves" them to `Date` (which the ruling forbids outright) or
    // to an ISO `string` (which the ruling prescribes only where the wire
    // actually sends one — and here it does not).
    expectTypeOf((await client.oauth.applications.get('c_1')).client_id_issued_at)
        .toEqualTypeOf<number | undefined>();
    expectTypeOf(
        (await client.oauth.applications.register({ redirect_uris: [] })).client_secret_expires_at,
    ).toEqualTypeOf<number | undefined>();

    // ── direction 2: WRONG shapes must now be refused ────────────────────
    // While these methods returned `any` every suppression below was unused
    // (TS2578) and this file did not build — which is what makes them
    // evidence of the narrowing rather than decoration.
    // @ts-expect-error the public projection hand-picks seven columns; `client_secret` is not one
    void (await client.oauth.applications.getPublic('c_1')).client_secret;
    // @ts-expect-error nor does it carry the registration's `grant_types`
    void (await client.oauth.applications.getPublic('c_1')).grant_types;
    // @ts-expect-error consent answers `{ redirect, url }`, never an application row
    void (await client.oauth.consent({ accept: true })).client_id;
    // @ts-expect-error these routes are served BARE by better-auth — there is no `{ success, data }` envelope
    void (await client.oauth.applications.get('c_1')).data;

    // ── the method this card deliberately left open ──────────────────────
    // `delete` used to be pinned here as `toEqualTypeOf< any >`, with the note
    // that the line would have to be replaced when commit e944fdb24's open decision
    // landed. It landed as #15451, and the replacement is a whole function of
    // its own rather than a rewritten line, because binding this method was
    // not a narrowing — see `returnTypePrecisionPins15451`.
}

/**
 * [#15451] `oauth.applications.delete` — the fifth member of the `oauth.*`
 * family, and the one commit e944fdb24 could not reach.
 *
 * ## This is NOT the narrowing its four siblings were
 *
 * The other four moved a DECLARATION onto a shape their route already
 * answered; no byte of their behaviour changed. This one could not: while
 * `return res.json()` stood, the method REJECTED on every successful delete,
 * so no declared return type could be true — a `Promise< void >` here would
 * have promised a resolution that never happened. Binding it meant changing
 * what the method DOES, and that is why it took its own card.
 *
 * ## Measured, then declared
 *
 * Real `betterAuth` + real `oauthProvider` over the real ObjectQL adapter,
 * driven through the real client with only the socket stood in for:
 *
 *     POST /oauth2/delete-client -> 200 · 0 bytes · no content-length header
 *     through the client (before) -> REJECTED: SyntaxError
 *     the row, server-side (after) -> ALREADY GONE (get-client answers 404)
 *
 * `void` is the wire fact. "Deleted" and "was already gone" ARE distinguished
 * by the route, but on the error channel — a missing client answers 404
 * `not_found`, which `this.fetch` raises before any success value exists — so
 * a synthesised `{ deleted: true }` would carry no information the caller
 * does not already have, and would not be a shape the wire ever sends.
 *
 * Type-level for the reason this file's header gives; the RUNTIME half — that
 * the method resolves on a zero-byte 200 and still rejects on a malformed
 * non-empty body — is pinned in `oauth-applications-delete.test.ts`, because
 * a type-level assertion cannot observe a reject/resolve flip.
 */
export async function returnTypePrecisionPins15451(): Promise<void> {
    // ⚠️ RED BEFORE, as an EQUALITY: the method resolved to `any`, and `any`
    // is not equal to `void` under vitest's branded equality.
    expectTypeOf(await client.oauth.applications.delete('c_1')).toEqualTypeOf<void>();

    // ── direction 2: the reads `any` used to admit are now refused ───────
    // While the method returned `any` every suppression below was unused
    // (TS2578) and this file did not build — which is what makes them
    // evidence of the binding rather than decoration.
    // @ts-expect-error the route answers zero bytes; there is no value to read a property off
    void (await client.oauth.applications.delete('c_1')).anythingAtAll;
    // @ts-expect-error in particular there is no `{ deleted: boolean }` receipt — that shape belongs to OTHER delete surfaces in this client
    void (await client.oauth.applications.delete('c_1')).deleted;
    // @ts-expect-error nor is the deleted application echoed back
    void (await client.oauth.applications.delete('c_1')).client_id;
}


/**
 * [commit b1b978c8d — the `auth.*` family, card 2 of 3 of #12104] The fourteen
 * better-auth-backed methods #12104 censused under `auth.*`. THIRTEEN are
 * bound here; the fourteenth is named below and is still `Promise< any >`
 * on purpose.
 *
 * ## These shapes were read off the WIRE, not off better-auth's `.d.ts`
 *
 * Every route was driven against a real server twice: the real `AuthPlugin`
 * mounts over a real Hono app with a real `AuthManager` (better-auth 1.7.2)
 * on the in-memory engine, and again over a real `SqlDriver` (better-sqlite3)
 * driven THROUGH this very client with only the socket stood in for. Where
 * the vendor's declaration and the wire disagreed, the wire won:
 *
 *  1. `updateUser`'s OpenAPI stub promises `{ user }`; its handler answers
 *     `{ status: true }` and puts the new fields in the cookie.
 *  2. `verifyEmail`'s stub declares `user` required; the handler answers
 *     `user: null` on a plain verification and the updated user only on a
 *     change-email verification — so `AuthWireUser | null`.
 *  3. The `image` / `banReason` / `banExpires` columns arrive as `null` on a
 *     SQL driver and as an ABSENT key on a store that does not materialise
 *     unset columns — so `?: … | null`, both measured.
 *
 * ## The ruling's ISO-8601 clause HAS sites in this family
 *
 * `AuthWireUser.createdAt` / `updatedAt` (and `banExpires`) are the vendor's
 * `Date` fields. On the wire they are ISO-8601 strings, and that is what the
 * pins hold them to: no `Date` is declared and no revival layer exists.
 *
 * ## `auth.deleteUser` is NOT bound, and that is the finding
 *
 * Its route is switched OFF by maintainer ruling (2026-08-12 on #7735;
 * `auth-route-ledger.ts` books it `disabled`). Measured: it answers HTTP 404
 * with a ZERO-BYTE body once the last-local-credential guard is satisfied,
 * so `this.fetch` throws before `res.json()` ever runs — the method has no
 * success path a caller can observe. No declared return type can be honest
 * for a value the runtime never delivers, so its `exported-any-returns.json`
 * entry stays open, which is what the shrink-only ledger is for.
 *
 * Type-level for the reason this file's header gives: only a compile-time
 * assertion can observe a return-type change.
 */
export async function returnTypePrecisionPins14313(): Promise<void> {
    // ── the thirteen bindings ────────────────────────────────────────────
    expectTypeOf(await client.auth.updateUser({ name: 'n' })).toEqualTypeOf<AuthStatusReceipt>();
    expectTypeOf(await client.auth.changePassword({ currentPassword: 'a', newPassword: 'b' }))
        .toEqualTypeOf<AuthPasswordChangeResult>();
    expectTypeOf(await client.auth.setInitialPassword({ newPassword: 'b' }))
        .toEqualTypeOf<AuthSetInitialPasswordResult>();
    expectTypeOf(await client.auth.changeEmail({ newEmail: 'e@example.com' })).toEqualTypeOf<AuthStatusReceipt>();
    expectTypeOf(await client.auth.sendVerificationEmail({ email: 'e@example.com' }))
        .toEqualTypeOf<AuthStatusReceipt>();
    expectTypeOf(await client.auth.verifyEmail({ token: 't' })).toEqualTypeOf<AuthEmailVerificationResult>();
    expectTypeOf(await client.auth.sessions.revoke('t')).toEqualTypeOf<AuthStatusReceipt>();
    expectTypeOf(await client.auth.sessions.revokeOthers()).toEqualTypeOf<AuthStatusReceipt>();
    expectTypeOf(await client.auth.sessions.revokeAll()).toEqualTypeOf<AuthStatusReceipt>();
    expectTypeOf(await client.auth.twoFactor.verifyTotp({ code: '000000' }))
        .toEqualTypeOf<AuthTwoFactorVerificationResult>();
    expectTypeOf(await client.auth.twoFactor.disable({ password: 'p' })).toEqualTypeOf<AuthStatusReceipt>();
    expectTypeOf(await client.auth.twoFactor.verifyBackupCode({ code: 'c' }))
        .toEqualTypeOf<AuthTwoFactorVerificationResult>();
    expectTypeOf(await client.auth.accounts.unlink({ accountId: 'a' })).toEqualTypeOf<AuthStatusReceipt>();

    // ── the ruling, made mechanical ──────────────────────────────────────
    // ISO-8601 STRINGS. These go red if a later sweep "improves" them to
    // `Date` (which the ruling forbids outright) or to a number.
    expectTypeOf((await client.auth.changePassword({ currentPassword: 'a', newPassword: 'b' })).user.createdAt)
        .toEqualTypeOf<string>();
    expectTypeOf((await client.auth.twoFactor.verifyTotp({ code: '0' })).user.updatedAt).toEqualTypeOf<string>();
    expectTypeOf((await client.auth.twoFactor.verifyTotp({ code: '0' })).user.banExpires)
        .toEqualTypeOf<string | null | undefined>();
    // The receipts are the literal `true`: a refusal is a throw, never `false`.
    expectTypeOf((await client.auth.sessions.revoke('t')).status).toEqualTypeOf<true>();
    expectTypeOf((await client.auth.setInitialPassword({ newPassword: 'b' })).success).toEqualTypeOf<true>();
    // `token` is nullable ONLY where the wire sends `null` (a change-password
    // that rotated nothing); the 2FA lanes always mint one.
    expectTypeOf((await client.auth.changePassword({ currentPassword: 'a', newPassword: 'b' })).token)
        .toEqualTypeOf<string | null>();
    expectTypeOf((await client.auth.twoFactor.verifyBackupCode({ code: 'c' })).token).toEqualTypeOf<string>();
    expectTypeOf((await client.auth.verifyEmail({ token: 't' })).user).toEqualTypeOf<AuthWireUser | null>();

    // ── direction 2: WRONG shapes must now be refused ────────────────────
    // While these methods returned `any` every suppression below was unused
    // (TS2578) and this file did not build — which is what makes them
    // evidence of the narrowing rather than decoration.
    // @ts-expect-error updateUser answers a receipt, not the updated user (its OpenAPI stub lies)
    void (await client.auth.updateUser({ name: 'n' })).user;
    // @ts-expect-error these routes are served BARE by better-auth — there is no `{ success, data }` envelope
    void (await client.auth.sessions.revokeAll()).data;
    // @ts-expect-error the wire sends an ISO string; `Date` methods do not exist on it
    void (await client.auth.changePassword({ currentPassword: 'a', newPassword: 'b' })).user.createdAt.getTime();
    // @ts-expect-error ObjectStack's own sys_user columns never reach better-auth's wire user
    void (await client.auth.twoFactor.verifyTotp({ code: '0' })).user.locale;
    // @ts-expect-error set-initial-password is an ObjectStack mount — `{ success }`, not better-auth's `{ status }`
    void (await client.auth.setInitialPassword({ newPassword: 'b' })).status;
    // @ts-expect-error the verification receipt carries no session token
    void (await client.auth.verifyEmail({ token: 't' })).token;

    // ── the method deliberately left open ────────────────────────────────
    // `deleteUser` still resolves to `any`, so `.anythingAtAll` compiles.
    // Pinned as an EQUALITY rather than a suppression, exactly as commit e944fdb24 did
    // for `oauth.applications.delete`: when the ruling that keeps the route
    // off is revisited, this line is the one that must be replaced.
    expectTypeOf(await client.auth.deleteUser({ password: 'p' })).toEqualTypeOf<any>();
}


/**
 * [commit 7092d63e4 — the `organizations.*` family, card 3 of 3 of #12104] The twenty
 * ledger entries of the family: NINETEEN unannotated `return res.json()`
 * members (organizations 11 · invitations 3 · teams 5) bound here, plus
 * `invitations.resend`, which carries no annotation of its own and inherits
 * `invite`'s — pinned below as closing for free, with no edit to its site.
 *
 * ## These shapes were read off the WIRE, not off better-auth's `.d.ts`
 *
 * Every route was driven against a real `AuthManager` (better-auth 1.7.2,
 * organization plugin with teams enabled) over a real `SqlDriver`
 * (better-sqlite3) and again through this very client with only the socket
 * stood in for, plus an in-memory-engine leg for the absent-vs-null
 * question. Four times the vendor's declaration was the wrong answer:
 *
 *  1. `delete`'s OpenAPI stub declares the deleted id as a STRING; the handler
 *     answers the organization row.
 *  2. `updateMemberRole`'s stub declares `{ member }`; the handler answers the
 *     membership row bare.
 *  3. `metadata` is decoded on `create` / `update` only; `setActive`, `get`
 *     and `delete` answer the stored JSON TEXT — two types, not one.
 *  4. `removeMember` joins `user` on only when the member was addressed by
 *     email; the by-id path strips it — so `user?`.
 *
 * ## The ruling's ISO-8601 clause has sites on every row type here
 *
 * `createdAt` / `updatedAt` / `expiresAt` are the vendor's `Date` fields. On
 * the wire they are ISO-8601 strings, and the pins hold them there: no
 * `Date` is declared and no revival layer exists.
 *
 * ## Nothing in this family answers with a zero-byte body
 *
 * `setActive` and `get` can answer the 4-byte JSON `null` (an empty
 * `organizationId` with no active organization to fall back to), which
 * `res.json()` resolves — declared `| null`, never invented away.
 *
 * Type-level for the reason this file's header gives: only a compile-time
 * assertion can observe a return-type change.
 */
export async function returnTypePrecisionPins14314(): Promise<void> {
    // ── the nineteen bindings ────────────────────────────────────────────
    expectTypeOf(await client.organizations.create({ name: 'n' })).toEqualTypeOf<OrganizationCreateResult>();
    expectTypeOf(await client.organizations.update('o', { name: 'n' })).toEqualTypeOf<OrganizationEchoWire>();
    expectTypeOf(await client.organizations.setActive('o')).toEqualTypeOf<OrganizationWire | null>();
    expectTypeOf(await client.organizations.get('o')).toEqualTypeOf<OrganizationFullWire | null>();
    expectTypeOf(await client.organizations.listMembers('o')).toEqualTypeOf<OrganizationMembersPage>();
    expectTypeOf(await client.organizations.invite({ email: 'e@example.com' }))
        .toEqualTypeOf<OrganizationInvitationWire<'pending'>>();
    expectTypeOf(await client.organizations.leave('o')).toEqualTypeOf<OrganizationMemberWithUserWire>();
    expectTypeOf(await client.organizations.delete('o')).toEqualTypeOf<OrganizationWire>();
    expectTypeOf(await client.organizations.removeMember('o', { memberIdOrEmail: 'm' }))
        .toEqualTypeOf<OrganizationRemoveMemberResult>();
    expectTypeOf(await client.organizations.updateMemberRole('o', { memberId: 'm', role: 'admin' }))
        .toEqualTypeOf<OrganizationMemberWire>();
    expectTypeOf(await client.organizations.getActiveMember('o')).toEqualTypeOf<OrganizationMemberWithUserWire>();
    expectTypeOf(await client.organizations.invitations.cancel('i'))
        .toEqualTypeOf<OrganizationInvitationWire<'canceled'>>();
    expectTypeOf(await client.organizations.invitations.accept('i')).toEqualTypeOf<OrganizationInvitationAcceptResult>();
    expectTypeOf(await client.organizations.invitations.reject('i')).toEqualTypeOf<OrganizationInvitationRejectResult>();
    expectTypeOf(await client.organizations.teams.create({ name: 't', organizationId: 'o' }))
        .toEqualTypeOf<OrganizationTeamWire>();
    expectTypeOf(await client.organizations.teams.update({ teamId: 't', data: { name: 'n' } }))
        .toEqualTypeOf<OrganizationTeamWire>();
    expectTypeOf(await client.organizations.teams.delete({ teamId: 't' })).toEqualTypeOf<OrganizationTeamRemovedReceipt>();
    expectTypeOf(await client.organizations.teams.addMember({ teamId: 't', userId: 'u' }))
        .toEqualTypeOf<OrganizationTeamMemberWire>();
    expectTypeOf(await client.organizations.teams.removeMember({ teamId: 't', userId: 'u' }))
        .toEqualTypeOf<OrganizationTeamMemberRemovedReceipt>();

    // ── the twentieth entry closes for FREE ──────────────────────────────
    // `resend` has no annotation of its own and delegates to `invite`; its
    // ledger entry said binding `invite` closes it too. This equality is what
    // makes that a measurement rather than a note: it holds only while the
    // delegation is the return path and `invite` is bound.
    expectTypeOf(await client.organizations.invitations.resend({ email: 'e@example.com', organizationId: 'o' }))
        .toEqualTypeOf<OrganizationInvitationWire<'pending'>>();

    // ── the ruling, made mechanical ──────────────────────────────────────
    // ISO-8601 STRINGS on every row type of the family; red if a later sweep
    // "improves" any of them to `Date` (forbidden outright) or to a number.
    expectTypeOf((await client.organizations.delete('o')).createdAt).toEqualTypeOf<string>();
    expectTypeOf((await client.organizations.invite({ email: 'e' })).expiresAt).toEqualTypeOf<string>();
    expectTypeOf((await client.organizations.teams.update({ teamId: 't', data: {} })).updatedAt).toEqualTypeOf<string>();
    expectTypeOf((await client.organizations.teams.addMember({ teamId: 't', userId: 'u' })).createdAt)
        .toEqualTypeOf<string>();
    expectTypeOf((await client.organizations.updateMemberRole('o', { memberId: 'm', role: 'r' })).createdAt)
        .toEqualTypeOf<string>();
    // The status literals the handlers pin, relayed from the spec vocabulary.
    expectTypeOf((await client.organizations.invite({ email: 'e' })).status).toEqualTypeOf<'pending'>();
    expectTypeOf((await client.organizations.invitations.cancel('i')).status).toEqualTypeOf<'canceled'>();
    expectTypeOf((await client.organizations.invitations.accept('i')).invitation.status).toEqualTypeOf<'accepted'>();
    expectTypeOf((await client.organizations.invitations.reject('i')).invitation.status).toEqualTypeOf<'rejected'>();
    expectTypeOf((await client.organizations.invitations.reject('i')).member).toEqualTypeOf<null>();
    // [#18728] ONE metadata shape now — decoded on the write echo AND on every
    // read row, because plugin-auth's adapter decodes `sys_organization
    // .metadata` out of its stored JSON text on the read verbs and omits the
    // key when the column is unset. Before ruling C's producer fix the second
    // line read `string | null | undefined`; the pair is kept side by side so
    // a regression on either end is one diff line.
    expectTypeOf((await client.organizations.update('o', {})).metadata).toEqualTypeOf<Record<string, unknown> | undefined>();
    expectTypeOf((await client.organizations.delete('o')).metadata).toEqualTypeOf<Record<string, unknown> | undefined>();
    // [#18728] The relay itself, made mechanical: the read wire IS the spec's
    // `Organization`, so `updatedAt` is the spec's optional ISO string rather
    // than a member this SDK re-declares. ⚠️ Optional is the ACCEPT set, not a
    // promise of delivery — measured, better-auth's `transformOutput` emits its
    // own declared fields only, so this key is absent on every route of the
    // family even though `sys_organization.updated_at` exists (ruling C's
    // fallback A). Read it as "may be absent", and expect absent.
    expectTypeOf((await client.organizations.delete('o')).updatedAt).toEqualTypeOf<string | undefined>();
    // `create.members` is the literal one-element tuple the handler answers.
    expectTypeOf((await client.organizations.create({ name: 'n' })).members).toEqualTypeOf<[OrganizationMemberWire]>();
    // `removeMember.member.user` is conditional on the by-email path.
    expectTypeOf((await client.organizations.removeMember('o', { memberIdOrEmail: 'm' })).member.user)
        .toEqualTypeOf<OrganizationMemberWithUserWire['user'] | undefined>();
    // The receipts are literals: a refusal is a throw, never another message.
    expectTypeOf((await client.organizations.teams.delete({ teamId: 't' })).message)
        .toEqualTypeOf<'Team removed successfully.'>();

    // ── direction 2: WRONG shapes must now be refused ────────────────────
    // While these methods returned `any` every suppression below was unused
    // (TS2578) and this file did not build — which is what makes them
    // evidence of the narrowing rather than decoration.
    // @ts-expect-error these routes are served BARE by better-auth — there is no `{ success, data }` envelope
    void (await client.organizations.listMembers('o')).data;
    // @ts-expect-error the wire sends an ISO string; `Date` methods do not exist on it
    void (await client.organizations.leave('o')).createdAt.getTime();
    // @ts-expect-error delete answers the organization ROW, not the id string the vendor's OpenAPI stub declares
    void (await client.organizations.delete('o')).length;
    // @ts-expect-error updateMemberRole answers the member BARE, not `{ member }` as the vendor's stub declares
    void (await client.organizations.updateMemberRole('o', { memberId: 'm', role: 'r' })).member;
    // @ts-expect-error setActive can answer `null` (empty id, no active organization) — narrow before reading
    void (await client.organizations.setActive('o')).id;
    // @ts-expect-error on the write echo `metadata` is already decoded — it is not a string to parse
    void JSON.parse((await client.organizations.update('o', {})).metadata);
    // @ts-expect-error [#18728] and on the READ routes too now — the producer decodes it, so there is nothing to parse
    void JSON.parse((await client.organizations.get('o'))!.metadata);
    // @ts-expect-error updateMemberRole strips the user join; only the joined routes carry `user`
    void (await client.organizations.updateMemberRole('o', { memberId: 'm', role: 'r' })).user;
}

/**
 * ⚠️ GREEN IN BOTH STATES — regression guards, recorded as such rather than
 * counted as evidence that this card's change was needed. Each pins a
 * near-miss trap the next sweep would otherwise reach for.
 *
 * 1. [#12038 3A] The near-miss this guard used to pin from the other
 *    direction — `PackageRollbackResponse`, the VERSION-rollback declaration
 *    the spec had bound to the live COMMIT-rollback path — is RETIRED
 *    (ADR-0087 discipline; `package-api.test.ts` pins the absence). The
 *    guard now pins the NEW truth: `RollbackToPackageCommitResponse` is the
 *    COMMIT rollback, and it must never grow the version-rollback vocabulary
 *    (`restoredVersion`) whose false declaration this family just paid to
 *    remove.
 *
 * 2. `Environment` WAS the obvious-looking binding for `client.environments.*`
 *    — camelCase, while the `/api/v1/cloud/*` control plane those methods call
 *    speaks snake_case (measured from this repo's own CLI consumers:
 *    `p.display_name`, `p.organization_id`, `p.is_default`); binding it would
 *    have typechecked, been false, and broken those callers. Since #16325 the
 *    row contract is not published by `@objectstack/spec` at all — it left
 *    with the `./cloud` subpath — so the guard moved from a member read
 *    (`specEnvironmentRow.display_name`, which needs the type to exist) to the
 *    `@ts-expect-error`'d import at the top of this file. The former
 *    `environmentIsNotTheCloudWireRow` pin had no subject left to read.
 */
declare const commitRollbackPayload: RollbackToPackageCommitResponse;

export function commitRollbackResponseIsNotTheVersionRollbackShape(): void {
    // @ts-expect-error the COMMIT-rollback payload carries no version identity
    void commitRollbackPayload.restoredVersion;
}

/**
 * [#13023] `meta.deleteItem` declared a return the reset door has never
 * answered — on BOTH twins.
 *
 * The declaration was `Promise<{ type: string; name: string; deleted: boolean }>`,
 * and it is not merely imprecise, it is UNINHABITED. `DELETE /meta/:type/:name`
 * ends in `res.json(result)` with `deleteMetaItem`'s return, and none of that
 * method's four return branches carries `type`, `name` or `deleted`. So a
 * first-party caller who branched on the documented `deleted` flag read
 * `undefined` — falsy — on EVERY reset, including the ones that really removed
 * a row. The truthful flag is `reset`, and its `false` arm ("no overlay row
 * existed, already at artifact default") is exactly the case a caller most
 * wants to tell apart. Nothing surfaced this because the types compiled; the
 * SDK's own driven tests had to cast through `any` to read the real fields.
 *
 * The ruled fix (maintainer, 2026-08-29, option 甲) BINDS the response the spec
 * already exports rather than transcribing its members — a hand-written member
 * list is the same defect one layer up, and the card's own body demonstrated
 * that failure by attributing the IMPLEMENTATION's declared return
 * (`@objectstack/metadata-protocol`, which does name `seq` and
 * `projectionApplied`) to `DeleteMetaItemResponseSchema`, which declares
 * neither. ⛔ The wire is NOT touched: reality is the contract.
 *
 * Every claim is made TWICE, once per client. That is not padding — the two
 * declarations were TEXTUALLY IDENTICAL, so a global count could not tell "both
 * fixed" from "half the fix landed" (the #11713 twin-divergence trap, the same
 * instrument note `meta-delete-item-carriers.test.ts` is shaped around).
 *
 * Type-level for this file's standing reason: types are erased before vitest
 * runs, so a runtime test cannot observe a return-type narrowing at all. The
 * BEHAVIOURAL half — `reset` read through the corrected type against a real
 * `RestServer` + real protocol + real `sys_metadata` tables, `true` on a row
 * that was deleted and `false` on one that was already at artifact default —
 * lives in `meta-delete-item-carriers.test.ts`, where those reads stopped being
 * `any` in this same change.
 */
export async function returnTypePrecisionPins13023(): Promise<void> {
    // ── direction 1: both twins declare the spec's response ───────────────
    expectTypeOf(await client.meta.deleteItem('view', 'account_list'))
        .toEqualTypeOf<DeleteMetaItemResponse>();
    expectTypeOf(await scoped.meta.deleteItem('view', 'account_list'))
        .toEqualTypeOf<DeleteMetaItemResponse>();

    // `reset` is READABLE now, and with the schema's optionality intact — a
    // "narrowing" that made it a required `boolean` would be a fresh false
    // declaration, since the door omits it on no branch it declares but the
    // contract does not promise it.
    expectTypeOf((await client.meta.deleteItem('view', 'account_list')).reset)
        .toEqualTypeOf<boolean | undefined>();
    expectTypeOf((await scoped.meta.deleteItem('view', 'account_list')).reset)
        .toEqualTypeOf<boolean | undefined>();

    // ── direction 2: the reads the phantom declaration invited must FAIL ──
    // ⚠️ RED BEFORE, all six. While the twins declared `{ type, name, deleted }`
    // each of these reads was LEGAL, so every suppression below went unused and
    // tsc reported TS2578 — that unused-suppression signal IS the defect stated
    // as a compile error. This is the half of the card that is the point: after
    // the binding the reads are refused at the call site where a consumer would
    // have written them, instead of compiling and evaluating to `undefined`.
    // @ts-expect-error the reset door sends no `deleted` on any branch — read `reset`
    void (await client.meta.deleteItem('view', 'account_list')).deleted;
    // @ts-expect-error …and the scoped twin reaches the same handler, so neither may keep it
    void (await scoped.meta.deleteItem('view', 'account_list')).deleted;
    // @ts-expect-error the reset body echoes back no `type`
    void (await client.meta.deleteItem('view', 'account_list')).type;
    // @ts-expect-error the reset body echoes back no `type` (scoped twin)
    void (await scoped.meta.deleteItem('view', 'account_list')).type;
    // @ts-expect-error the reset body echoes back no `name`
    void (await client.meta.deleteItem('view', 'account_list')).name;
    // @ts-expect-error the reset body echoes back no `name` (scoped twin)
    void (await scoped.meta.deleteItem('view', 'account_list')).name;
}

/**
 * ⚠️ GREEN IN BOTH STATES — regression guards for #13023, recorded as such
 * rather than counted as evidence the change was needed.
 *
 * 1. The near-miss the next sweep will reach for: `DeleteDataResponse` sits one
 *    import away from `DeleteMetaItemResponse` and is the WRONG contract for the
 *    reset door — it is the DATA door's `{ object, id, success }`, whose own
 *    phantom-`deleted` declaration #5638 removed one door over. Binding it here
 *    would compile and be false in exactly the direction this card just paid to
 *    close.
 *
 * 2. THE GAP THIS BLOCK USED TO PIN AS UNDECLARED IS NOW CLOSED, on the spec
 *    side, which is the only side allowed to close it: commit 74049254d (issue #13155)
 *    widened `DeleteMetaItemResponseSchema` to declare `seq` and
 *    `projectionApplied` — the two wire-receipt keys `deleteMetaItem`'s
 *    repository-delete branch always sent. This file's two `@ts-expect-error`
 *    pins on those reads were therefore falsified BY DESIGN (a TS2578 unused
 *    suppression is exactly how the closure was meant to surface here) and
 *    are re-judged as the positive reads below: the keys are reachable from
 *    the BOUND type with no local member list, so a later schema regression
 *    that drops either key reds these reads as TS2339. The ⛔ against
 *    hand-completing the annotation stands — nothing here writes members;
 *    the type still comes whole from `@objectstack/spec`.
 */
declare const metaResetBody: DeleteMetaItemResponse;

export function deleteDataResponseIsNotTheMetaResetShape(): void {
    // @ts-expect-error the DATA door's delete body carries `object`/`id`; the reset door's does not
    const mismatched: DeleteDataResponse = metaResetBody;
    void mismatched;
}

export function metaResetResponseDeclaresTheWireReceipt(): void {
    // Commit 74049254d declared both wire-receipt keys on the schema; these positive
    // reads red as TS2339 if either is ever dropped from the bound type.
    void metaResetBody.seq;
    void metaResetBody.projectionApplied;
}

/**
 * [#23859] `automation.getRuntimeStatus()` hand-typed its rows as
 * `{ name, enabled, bound }`. `GET /automation/_status` serves the engine's
 * `getFlowRuntimeStates()` rows unchanged (that pass-through is pinned in
 * `packages/runtime/src/domain-handler-registry.test.ts`), and those rows are
 * the declared contract `FlowRuntimeState`. The narrower annotation hid
 * `status`, `triggerType`, `object`, `reason` and `unboundCause` from every SDK
 * caller, who then cast past it or concluded the fields did not exist.
 *
 * Type-level for the reason this file's header gives: the runtime pin in
 * `meta-automation-descriptors.test.ts` is green against either annotation.
 */
type RuntimeStatusRow = Awaited<ReturnType<ObjectStackClient['automation']['getRuntimeStatus']>>['flows'][number];

export async function returnTypePrecisionPins23859(): Promise<void> {
    // ── the answer IS the contract, envelope and element ──────────────────
    // RED BEFORE: the hand-typed element is not `FlowRuntimeState`.
    expectTypeOf(await client.automation.getRuntimeStatus()).toEqualTypeOf<{
        flows: FlowRuntimeState[];
        total: number;
        scheduledWork?: ScheduledWorkState;
    }>();

    // ── the optional fields a caller can now read, with the contract's own
    //    optionality and vocabulary ──────────────────────────────────────
    // RED BEFORE: each indexed access is TS2339 on the hand-typed row.
    expectTypeOf<RuntimeStatusRow['reason']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<RuntimeStatusRow['unboundCause']>().toEqualTypeOf<FlowUnboundCause | undefined>();
    expectTypeOf<RuntimeStatusRow['status']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<RuntimeStatusRow['triggerType']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<RuntimeStatusRow['object']>().toEqualTypeOf<string | undefined>();

    // ⚠️ GREEN IN BOTH STATES, a compatibility guard rather than evidence: the
    // three fields the old annotation named stay REQUIRED, so a caller that
    // read them still compiles.
    expectTypeOf<RuntimeStatusRow['name']>().toEqualTypeOf<string>();
    expectTypeOf<RuntimeStatusRow['enabled']>().toEqualTypeOf<boolean>();
    expectTypeOf<RuntimeStatusRow['bound']>().toEqualTypeOf<boolean>();
}

describe('client SDK return-type precision (#8140)', () => {
    it('exposes the type-level pins to tsc without executing a request', () => {
        // The assertions above are evaluated by `tsc` under
        // `tsconfig.test.json`, not by this runtime. This case exists so the
        // file is a test file and the functions are referenced; it is NOT the
        // pin, and it cannot be — a runtime call cannot observe a return-type
        // narrowing at all.
        expect(typeof returnTypePrecisionPins).toBe('function');
        expect(typeof searchResultIsNotTheGlobalSearchShape).toBe('function');
        expect(typeof returnTypePrecisionPins11925).toBe('function');
        expect(typeof returnTypePrecisionPins12038).toBe('function');
        expect(typeof returnTypePrecisionPins12034).toBe('function');
        expect(typeof installedPackageEitherStagePins17536).toBe('function');
        expect(typeof returnTypePrecisionPins12104).toBe('function');
        expect(typeof returnTypePrecisionPins14312).toBe('function');
        expect(typeof returnTypePrecisionPins15451).toBe('function');
        expect(typeof returnTypePrecisionPins14313).toBe('function');
        expect(typeof returnTypePrecisionPins14314).toBe('function');
        expect(typeof returnTypePrecisionPins13023).toBe('function');
        expect(typeof deleteDataResponseIsNotTheMetaResetShape).toBe('function');
        expect(typeof metaResetResponseDeclaresTheWireReceipt).toBe('function');
        expect(typeof returnTypePrecisionPins23859).toBe('function');
        expect(typeof commitRollbackResponseIsNotTheVersionRollbackShape).toBe('function');
        // `environmentIsNotTheCloudWireRow` left with its subject (#16325): the
        // guard is now the `@ts-expect-error`'d import at the top of the file.
    });

    it('unwraps exactly one `{ success, data }` envelope — the premise the annotations rest on', async () => {
        // Runtime-observable and deliberately so: every annotation added by
        // this card describes the POST-unwrap value, so if `unwrapResponse`
        // ever stripped two envelopes (or none) the declarations would become
        // false without a single type error. This guard is green before and
        // after the change — it protects the premise, not the narrowing.
        const enveloped = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            statusText: 'OK',
            json: async () => ({ success: true, data: { isTenantAdmin: true, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [] } }),
            headers: new Headers(),
        });
        const c1 = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: enveloped });
        expect(await c1.security.describeDelegableScope()).toEqual({
            isTenantAdmin: true,
            scopes: [],
            placeableBusinessUnitIds: [],
            assignablePositions: [],
        });

        // A bare body (no `success` flag) is passed through untouched — this is
        // the arm `security.explain`, `approvals.*` and the report routes take.
        const bare = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            statusText: 'OK',
            json: async () => ({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: ['bu_1'], assignablePositions: [] }),
            headers: new Headers(),
        });
        const c2 = new ObjectStackClient({ baseUrl: 'http://localhost:3000', fetch: bare });
        expect((await c2.security.describeDelegableScope()).placeableBusinessUnitIds).toEqual(['bu_1']);
    });
});
