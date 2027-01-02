// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The run context and resume of {@link AutomationEngine}: how a run's context,
 * grants and declared lookups are resolved; how a suspended run is persisted,
 * loaded, gated and resumed, and how one is forgotten or evicted; how a
 * suspended run is failed, settled or cancelled, along with its ancestors; and
 * how a subflow child's parent strand is taken.
 *
 * [#25222] Slices 6 and 8 of the `engine.ts` split, move-only. Each function
 * here is the body of the `AutomationEngine` method of the same name, moved
 * unedited. The class keeps that method (its name, docblock and position are
 * in the published `.d.ts`) and calls the body with a {@link RunResumeHost}
 * literal holding exactly the members the body reads. An async method's stub
 * is no longer `async`: it returns the promise the moved function makes.
 *
 * [#38905 item 3] `settleUnresumableSuspension` reads the node-type
 * vocabulary's seal, so `ExtensionsModule` (./engine-extensions.ts), which
 * owns it, is the one that calls that body.
 *
 * [#38905 item 5] The suspension and resume bodies read the suspension state,
 * so `SuspensionModule` (./engine-suspension.ts) or the module it hosts that
 * owns it (#40550) is the one that calls them. The run-context bodies (`resolveRunContext`,
 * `seedRunGrants`, `resolveDecisionSegmentContext`, `expandDeclaredLookups`)
 * are still called by the engine.
 */

import { carryAdmittedSession, decisionEndsAgentChain, withoutAdmittedSession } from '@objectstack/core';
import { branchesNotNaming } from './dag-traversal.js';
import { admitSuppliedValues, refuseLongOutputKeys, refuseUnaskedSupply } from './engine-resume-admission.js';
import { refuseEarlyWaitEnd } from './timed-wait-admission.js';
import { withFlowRunSlot } from './flow-slots.js';
import { stampFlowBodyOwner } from './flow-body-owner.js';
import { resumeRunFlowChecksum } from './run-flow-checksum.js';
import { endedWithCalledRun, wasEndedByJudge, type askResumeJudges } from './resume-judges.js';
import { deriveRunLinks, isRunLinkStamped, markResumed, RECORD_RUN_CONTEXT_KEY, ROOT_RUN_CONTEXT_KEY, type RunLinkDerivation } from './root-run.js';
import { adoptRunRecordChangeChain } from './record-change-chain.js';
import type { FlowNodeParsed, FlowParsed, FlowRunSummary } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult, ResumeSignal } from '@objectstack/spec/contracts';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { runIsUnscopedUserMode, flowTouchesData, runAccessibleOrgIds, runDecidedSegmentCaller, runGuestOrganization, runOnBehalfOf, runOrgUserIds, runTriggerUserId, type SeededRunContext } from './runtime-identity.js';
import { refuseNode } from './guard-refusal.js';
import { boundAsDecisionDelegation, decisionDelegationOf } from './run-decision-delegation.js';
import { withoutStoredPosts } from './resumed-run-posts.js';
import { answeredInLanguageOf, asTheRunKeeps, screenTheRunKeeps } from './answer-language.js';
import { carryResumedChildEnding, childEndingContextOf, decidingSignalOf, journalledRunOf, withChildEndingContext } from './run-parent-delegation.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import { carriedRefusalOfResult, readCarriedRefusal } from './inner-refusal.js';
import { summarizeRun } from './run-summary.js';
import { foldWriteReports, withWriteReports, type WriteReports } from './run-refused-writes.js';
import { carryTenantCurrencyReadFault, noteTenantCurrencyReadFault } from './builtin/template.js';
import { HeldValueCycleError, RESERVED_VARIABLE_KEY_REFUSAL, copyHeldValue, scopeContainer } from './scope-key-segments.js';
import { mapItemCancelledVariable, type MapItemCancelledMarker } from './builtin/map-node.js';
import { failedAtOrAfter, takesConsumedSuspension } from './suspension-park-if-absent.js';
// The values below (`buildRunTrigger`, `FlowRefusalSignal`, `isRefusalSignal`,
// `isSuspendSignal`, `isRetryableResumeRefusal`, `carriesSubflowChildOutput`,
// `applyResumeSignal`, `reservedResumeSignalKeys`, `engineBuilt`, `activeMsAtPause` and `waitOfPausedRun`) are read only inside the function bodies, at call
// time, never while a module is evaluating, so the import cycle with
// ./engine.js is safe under ESM live bindings; the tsup bundle is one file and
// has no cycle.
import {
    activeMsAtPause,
    buildRunTrigger,
    FlowRefusalSignal,
    isRefusalSignal,
    isSuspendSignal,
    isRetryableResumeRefusal,
    carriesSubflowChildOutput,
    applyResumeSignal,
    reservedResumeSignalKeys,
    engineBuilt,
    waitOfPausedRun,
    type AutomationEngine,
    type ChildRunRefusal,
    type ExecutionLogEntry,
    type NodeExecutionResult,
    type StepLogEntry,
    type SubflowParentStrand,
    type SuspendedRun,
    type SuspensionReleaseReason,
} from './engine.js';
import { isEngineBuilt, tellsEndOf } from './engine-resume.js';
import { childRunFailedSignal, childRunFailureOf, takesChildRunFailure, totalsOfFailedRun, wentPastRun, type ChildRunFailure } from './child-run-failure.js';
import { handedOverBy, keptResultSignal } from './handed-over-result.js';
import { stampValueSuppliers, withResumeSuppliers } from './run-value-suppliers.js';
import { writesAreShown } from './value-reach.js';
import { namedForCaller, refuseOtherScreen } from './resume-named-screen.js';
import { noted, setAside, withUnusedAnswer } from './unused-answer.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { RunModule } from './engine-run.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { SuspendedRunsModule } from './engine-suspended-runs.js';
import type { ResumeAdmissionModule } from './engine-resume-admission.js';
import type { ConsumedSuspensionModule } from './engine-consumed-suspension.js';
import type { FailedRunEnding, SubflowBubbleModule } from './engine-subflow-bubble.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { EngineCollaborators } from './engine-collaborators.js';

/**
 * The members the moved bodies read. Each is typed off the class that owns it,
 * by an indexed access, so a renamed or respelled member is a compile error: an
 * engine member off `AutomationEngine`, a member the node-type registry owns
 * (#38905 item 3) off `ExtensionsModule`, and a run member (the run log writer,
 * the traversal, the refused-run finish and the child-run credit) off
 * `RunModule` (#38905 item 4), which also calls {@link cancelRun} with its own
 * members, and a suspension member (the parked runs, the store, the guards,
 * the journal, the stranded parents and the suspension bodies) off
 * `SuspensionModule` (#38905 item 5) or the module it hosts that owns the
 * member (#40550), and an evaluation member (the run
 * context, grants, lookups, decision segment and terminal message) off
 * `FlowEvaluation`, with the resolvers off the engine's collaborators holder
 * (#38905 item 6); `FlowEvaluation` calls {@link resolveRunContext},
 * {@link seedRunGrants}, {@link resolveDecisionSegmentContext} and
 * {@link expandDeclaredLookups} itself. Each function takes the `Pick` of the
 * members its own body reads, and its caller passes exactly those. Methods go
 * as late-bound closures, so a spy or test double set on the instance is still
 * the one called. A field its owner assigns only at its declaration or in its
 * constructor goes by value, so the value passed is the field, including where
 * an async body reads it after an `await`. Three fields go through a getter,
 * because a method reassigns each: `store`
 * (`SuspendedRunsModule#setSuspendedRunStore`), `userGrantsResolver`
 * (`FlowEvaluation#setUserGrantsResolver`) and `recordExpander`
 * (`FlowEvaluation#setRecordExpander`). Each
 * read in the body reads its owner's current value, as it did through `this`.
 * `nodeTypeVocabularySealed` goes by value: `settleUnresumableSuspension` reads
 * it once, before its first `await`.
 */
export interface RunResumeHost {
    readonly seedRunGrants: FlowEvaluation['seedRunGrants'];
    readonly logger: EngineCollaborators['logger'];
    readonly expandDeclaredLookups: FlowEvaluation['expandDeclaredLookups'];
    readonly userGrantsResolver: EngineCollaborators['userGrantsResolver'];
    readonly tenantCurrencyResolver: EngineCollaborators['tenantCurrencyResolver'];
    readonly recordExpander: EngineCollaborators['recordExpander'];
    readonly refuseGatedResume: ResumeAdmissionModule['refuseGatedResume'];
    readonly resolveSuspensionChainForCancel: ResumeAdmissionModule['resolveSuspensionChainForCancel'];
    readonly askResumeJudges: OmitThisParameter<typeof askResumeJudges>;
    readonly resumeInternal: SuspensionModule['resumeInternal'];
    readonly resolveSuspensionChain: ResumeAdmissionModule['resolveSuspensionChain'];
    readonly resolveSuspendedNodeType: ResumeAdmissionModule['resolveSuspendedNodeType'];
    readonly resolveResumeAuthority: ResumeAdmissionModule['resolveResumeAuthority'];
    readonly resolveDeclaredResumeAuthority: ResumeAdmissionModule['resolveDeclaredResumeAuthority'];
    readonly getRun: AutomationEngine['getRun'];
    readonly resolveCanonicalDescriptor: ExtensionsModule['resolveCanonicalDescriptor'];
    readonly readNodeExecutors: ExtensionsModule['readNodeExecutors'];
    readonly loadSuspendedRunStrict: SuspendedRunsModule['loadSuspendedRunStrict'];
    readonly store: SuspendedRunsModule['store'];
    readonly suspendedRuns: SuspendedRunsModule['suspendedRuns'];
    readonly cacheOnlySuspensions: SuspendedRunsModule['cacheOnlySuspensions'];
    readonly evictConsumedSuspension: SuspendedRunsModule['evictConsumedSuspension'];
    readonly journalConsumedSuspension: ConsumedSuspensionModule['journalConsumedSuspension'];
    readonly forgetSuspendedRun: SuspendedRunsModule['forgetSuspendedRun'];
    readonly recordLog: RunModule['recordLog'];
    readonly nodeTypeVocabularySealed: ExtensionsModule['nodeTypeVocabularySealed'];
    readonly claimMarkedAdvance: ResumeAdmissionModule['claimMarkedAdvance'];
    readonly releaseAdvance: ResumeAdmissionModule['releaseAdvance'];
    readonly releaseHandedAdvance: ResumeAdmissionModule['releaseHandedAdvance'];
    readonly claimFailedAncestor: ResumeAdmissionModule['claimFailedAncestor'];
    readonly releaseFailedAncestor: ResumeAdmissionModule['releaseFailedAncestor'];
    readonly keepUndelivered: SubflowBubbleModule['keepUndelivered'];
    readonly calledRunStanding: ResumeAdmissionModule['calledRunStanding'];
    readonly loadSuspendedRun: SuspendedRunsModule['loadSuspendedRun'];
    readonly failSuspendedRun: SubflowBubbleModule['failSuspendedRun'];
    /** The ancestor that waits for the failed run `childRunId`, once it has parked: `SubflowBubbleModule#loadParkedAncestor`. */
    readonly loadParkedAncestor: (parentRunId: string, childRunId: string | undefined) => Promise<SuspendedRun | null>;
    /** `SubflowBubbleModule#handFailureUp`, under the walk's deadline. */
    readonly handFailureUp: (parent: SuspendedRun, failure: ChildRunFailure, left: FailedRunEnding | undefined) => Promise<boolean>;
    readonly consumedSuspensions: ConsumedSuspensionModule['consumedSuspensions'];
    readonly releaseSuspension: ExtensionsModule['releaseSuspension'];
    readonly subflowParentStrands: SubflowBubbleModule['subflowParentStrands'];
    readonly resuming: SuspensionModule['resuming'];
    readonly advancingRuns: EngineCollaborators['advancingRuns'];
    readonly readRunOrganization: SuspendedRunsModule['readRunOrganization'];
    readonly flows: AutomationEngine['flows'];
    readonly settleUnresumableSuspension: ExtensionsModule['settleUnresumableSuspension'];
    readonly creditChildRun: RunModule['creditChildRun'];
    readonly persistSuspendedRun: SuspendedRunsModule['persistSuspendedRun'];
    readonly watchLateBranches: SuspensionModule['watchLateBranches'];
    readonly buildSubflowResumeSignal: SubflowBubbleModule['buildSubflowResumeSignal'];
    readonly refuseInvalidScreenInput: ResumeAdmissionModule['refuseInvalidScreenInput'];
    readonly cloneVariablesAtPause: ConsumedSuspensionModule['cloneVariablesAtPause'];
    readonly resolveDecisionSegmentContext: FlowEvaluation['resolveDecisionSegmentContext'];
    readonly executeNode: ExtensionsModule['executeNode'];
    readonly traverseNext: RunModule['traverseNext'];
    readonly bubbleToParent: SubflowBubbleModule['bubbleToParent'];
    readonly finishRefusedRun: RunModule['finishRefusedRun'];
    readonly failAncestors: SubflowBubbleModule['failAncestors'];
    readonly flowChecksumOf: FlowCatalogModule['flowChecksumOf'];
    readonly recoverStoredFlow: SuspensionModule['recoverStoredFlow'];
    readonly heldFlowVersion: SuspensionModule['heldFlowVersion'];
    readonly resolveResumeTarget: SuspensionModule['resolveResumeTarget'];
    readonly renderFlowTerminalMessage: FlowEvaluation['renderFlowTerminalMessage'];
}

/** The body of {@link FlowEvaluation.resolveRunContext}; that method's docblock is its contract. */
export async function resolveRunContext(this: Pick<RunResumeHost, 'seedRunGrants' | 'logger' | 'expandDeclaredLookups' | 'tenantCurrencyResolver'>, flow: FlowParsed, context?: AutomationContext, runId?: string): Promise<AutomationContext> {
    // `flowRunId` is stamped alongside `runAs` because it shares that field's
    // lifetime and its single construction point: set once here, copied into
    // every data node's ObjectQL context by `resolveRunDataContext`, and
    // persisted with a suspended run so it survives pause/resume — including a
    // cold resume after a restart (#3456). Provenance, not authorization.
    // Whose flow it is shares it too, and is this flow's whatever `context`
    // brought (`./flow-body-owner.ts`).
    const runContext: AutomationContext = stampFlowBodyOwner<AutomationContext>({
        ...(context ?? {}),
        runAs: flow.runAs ?? 'user',
        // `flowName` shares the same lifetime and construction point: it feeds
        // audit attribution (`svc:flow:<name>` on ExecutionContext.actor) for
        // runs that resolve no user (#4366).
        flowName: flow.name,
        ...(runId ? { flowRunId: runId } : {}),
    }, flow);
    // The run's own copy of a plain record it was handed (`copyHeldValue`).
    // When the start node declares lookups (`expandDeclaredLookups`, at the
    // end), they are grafted into a new top-level record that replaces this
    // one, and the run's variables are seeded from that, so no engine write
    // reaches the caller's object, a record that is not a plain object
    // included. With no graft, a record that is not a plain object is not
    // copied: it is itself the object the run binds as `record`. A record that
    // contains itself throws `HeldValueCycleError` here, which `execute()`
    // answers as a failed run.
    if (context?.record) runContext.record = copyHeldValue(context.record) as Record<string, unknown>;

    // #3356 (follow-up to #1888) — a `runAs:'user'` run must enforce its data
    // ops as the TRIGGERING user's real authorization. Most trigger surfaces
    // (REST action / trigger endpoint) already resolve the full envelope and
    // forward `permissions`; the ObjectQL record-change hook does NOT — its
    // session carries only a `userId`, so the run used to fall back to a bare
    // member/everyone principal (403 on private objects; silent field strips
    // on public ones) even when the triggering user was fully authorized.
    // When a grants resolver is wired and the trigger left the authz envelope
    // unresolved (no `permissions`), resolve the user's real positions +
    // permission sets here — the single point where every trigger type's run
    // identity is established. Contexts that ALREADY carry `permissions` are
    // left untouched: that includes an ADR-0090 agent principal acting
    // on-behalf-of a user. A context carrying a delegation is never resolved
    // here even when its ceiling is empty or absent: an absent one is seeded
    // as an empty ceiling (the agent floor), so this never re-broadens a
    // deliberately narrowed identity.
    //
    // The run's peer list (`org_user_ids`) is seeded here too, through the
    // same resolver, whenever the context does not carry one yet — so also
    // for a context whose positions/permissions the door already resolved.
    // No trigger surface forwards it (the REST, action and record-change
    // doors all hand over positions/permissions/tenant at most), so without
    // it every `runAs:'user'` run's `sys_user_org_members` policy compiled
    // `unresolved-variable` and dropped out: the run saw only the acting
    // user's own `sys_user` row while the same user's request saw their
    // organization's members too. Taking ONLY the peer list from a
    // re-resolution leaves the carried positions/permissions verbatim, so an
    // agent ceiling stays narrowed; the list itself is the delegating
    // human's peers in the run's organization, which is what the request
    // path's agent envelope carries as well. A context that already carries
    // one — a `subflow` / `map` child, a resumed leg — keeps it.
    //
    // The user's email is seeded by the same rule. No trigger surface
    // forwards it either, and without it every row policy that reads
    // `current_user.email` dropped out: the run was refused on rows the
    // same user's request reads and writes. A context that already carries
    // an email keeps it verbatim, as the request path keeps a session's.
    //
    // [ADR-0093 D8.1, as amended] So is the user's membership set
    // (`accessible_org_ids`), what the organization wall reads under every
    // posture: a person's data access requires a current membership in the
    // organization. The launch door hands the request's; every other trigger
    // takes the resolver's here, so the wall judges the run as it judges the
    // same user's request.
    //
    // Who supplied the values it begins with (./run-value-suppliers.ts), read
    // first: the seeding drops the principal kind the start named.
    stampValueSuppliers(runContext);
    await this.seedRunGrants(flow.name, runContext, 'triggering');

    // The organization's default currency, for a text slot's
    // `{{ amount | currency }}` hole with no argument — seeded once here, for
    // every trigger type, like the identity above. A context that already
    // carries one (a `subflow` / `map` child, a resumed leg) keeps it. A failed
    // or empty read leaves it unset: such a hole then refuses by name, and no
    // currency is guessed. [#28056] A FAILED read (the resolver rejected) is
    // noted beside this context, so that refusal is graded a runtime failure,
    // not a guard refusal (`gradeAfterTenantCurrencyReadFault`).
    if (runContext.currency === undefined && this.tenantCurrencyResolver) {
        try {
            const currency = await this.tenantCurrencyResolver(runContext.tenantId);
            if (typeof currency === 'string' && currency !== '') runContext.currency = currency;
        } catch (err) {
            noteTenantCurrencyReadFault(runContext, err);
        }
    }

    if (runIsUnscopedUserMode(runContext) && flowTouchesData(flow)) {
        this.logger.warn(
            `[runAs] flow '${flow.name}' executes with runAs:'user' but its trigger resolved no user ` +
            `— its data operations will be REFUSED. Without a user they would carry no principal: ` +
            `refused by the security plugin where one is composed, unscoped where none is (the fail-open ADR-0049 forbids). ` +
            `Declare runAs:'system' to make the elevation explicit and intended, or arrange ` +
            `for the trigger to supply a user. Note a user-less trigger is NOT only a schedule: a ` +
            `record-change flow fired by a system write carries no user either (ADR-0049).`,
        );
    }

    // #3475 — opt-in single-hop lookup expansion, AFTER identity resolution so
    // the re-read runs as this run's own principal (see helper).
    await this.expandDeclaredLookups(flow, runContext);
    return runContext;
}

/** The body of {@link FlowEvaluation.seedRunGrants}, moved unedited; that method's docblock is its contract. */
export async function seedRunGrants(
    this: Pick<RunResumeHost, 'userGrantsResolver' | 'logger'>,
    flowName: string,
    runContext: AutomationContext,
    whose: 'triggering' | 'deciding',
): Promise<void> {
    // [ADR-0090 D10] A run an OAuth-delegated agent started runs as that
    // delegation: the agent principal, on the scope ceiling its launch door
    // forwarded, intersected with the delegator's grants by the security
    // plugin. The person's own grants are never resolved in the ceiling's
    // place, on either arm: a delegated run that carries no ceiling runs on an
    // empty one (the agent floor), never on the person's whole reach. The peer
    // list, membership set and email below are the delegator's, as the agent's
    // own request carries them.
    if (runOnBehalfOf(runContext)) {
        (runContext as SeededRunContext).principalKind = 'agent';
        if (!Array.isArray(runContext.permissions)) {
            runContext.positions = [];
            runContext.permissions = [];
            delete (runContext as SeededRunContext).permissionSetAddresses;
            delete (runContext as SeededRunContext).posture;
        }
    }
    const needsGrants = !Array.isArray(runContext.permissions);
    const needsPeers = runOrgUserIds(runContext) === undefined;
    // [ADR-0093 D8.1, as amended] The membership set, by the peer list's rule:
    // a context that carries one keeps it (the launch door hands the
    // request's), and one that does not takes the resolver's.
    const needsMembership = runAccessibleOrgIds(runContext) === undefined;
    const needsEmail = !runContext.email;
    // A rung a door forwarded without grants (#28099) is never kept beside
    // grants it was not derived from: the resolution below re-seeds the rung
    // with the grants, and a run whose grants stay unresolved (the resolver
    // throws, answers nothing, or is not wired) carries none.
    if (needsGrants) {
        delete (runContext as SeededRunContext).posture;
        // [ADR-0151 Non-goals; ruling record 6812617393] The kind is dropped
        // with the grants it stood beside wherever the resolution below
        // re-seeds it. A `runAs:'system'` run resolves nothing (elevation
        // reads no grants), so the kind its launch door forwarded is the only
        // one it will carry, and it is kept: who started the elevated run
        // (`resolveRunDataContext`'s system arm), where it narrows nothing.
        if (runContext.runAs !== 'system') delete (runContext as SeededRunContext).principalKind;
        delete (runContext as SeededRunContext).permissionSetAddresses;
    }
    // [ADR-0095 D1 · ADR-0093 D8.1, as amended] A `runAs:'system'` run that
    // names a user reads no grants — elevation lifts them — but the
    // organization wall it meets is that user's (plugin-security's app
    // automation wall), and the engine projects that wall from the run's own
    // facts. So the trigger user's membership set and posture rung are seeded
    // once here, as for a user-mode run, and every data operation of the run
    // is judged on them with no resolution of its own: under `group` its reads
    // span the union of the user's memberships, as the user's request does.
    // A run that names no user gains nothing; a decided segment keeps the
    // facts of the run it belongs to (the wall judges it by that run's caller).
    // A run whose user is not its caller (a decided segment, a run that began
    // for no caller, and a child run of either) takes nothing of that user:
    // no set, no rung (`runDecidedSegmentCaller`).
    if (runContext.runAs === 'system' && whose === 'triggering' && runContext.userId && runDecidedSegmentCaller(runContext) === undefined && this.userGrantsResolver) {
        const needsRung = (runContext as SeededRunContext).posture === undefined;
        if (needsMembership || needsRung) {
            try {
                const grants = await this.userGrantsResolver(runContext.userId, runContext.tenantId);
                if (needsMembership && Array.isArray(grants?.accessible_org_ids)) {
                    (runContext as SeededRunContext).accessible_org_ids = grants.accessible_org_ids;
                }
                if (needsRung && grants?.posture) (runContext as SeededRunContext).posture = grants.posture;
            } catch (err) {
                // Narrower, never wider: a membership run setup could not read
                // is not a current membership, so the wall judges the run as it
                // judges a person who holds none.
                if (needsMembership) (runContext as SeededRunContext).accessible_org_ids = [];
                this.logger.warn(
                    `[runAs] flow '${flowName}' could not resolve the memberships of the user '${runContext.userId}' ` +
                    `its system run runs for — the organization wall judges its data ops as for a person who ` +
                    `holds none. The resolver's failure is in this record's meta.`,
                    describeThrownForLog(err),
                );
            }
        }
        return;
    }
    if (
        runContext.runAs !== 'system' &&
        runContext.userId &&
        (needsGrants || needsPeers || needsMembership || needsEmail) &&
        this.userGrantsResolver
    ) {
        try {
            const grants = await this.userGrantsResolver(runContext.userId, runContext.tenantId);
            if (grants) {
                if (needsGrants) {
                    runContext.positions = Array.isArray(grants.positions) ? grants.positions : [];
                    runContext.permissions = Array.isArray(grants.permissions) ? grants.permissions : [];
                    // [ADR-0150 D3] The addresses of those same sets, so a
                    // name two packages ship resolves to the one granted.
                    if (Array.isArray(grants.permissionSetAddresses)) {
                        (runContext as SeededRunContext).permissionSetAddresses = grants.permissionSetAddresses;
                    }
                    if (grants.tenantId && !runContext.tenantId) runContext.tenantId = grants.tenantId;
                    // The rung the resolver derived from these same grants,
                    // as the user's request carries it. Seeded with them and
                    // only with them: carried grants keep the rung they came
                    // with, so a narrowed ceiling never gains a wider rung.
                    if (grants.posture) (runContext as SeededRunContext).posture = grants.posture;
                    // [ADR-0151 D3] An AI service account runs as the agent
                    // principal it is, under the agent ceiling.
                    if (grants.principalKind === 'agent') (runContext as SeededRunContext).principalKind = 'agent';
                }
                if (needsPeers && Array.isArray(grants.org_user_ids)) {
                    (runContext as SeededRunContext).org_user_ids = grants.org_user_ids;
                }
                if (needsMembership && Array.isArray(grants.accessible_org_ids)) {
                    (runContext as SeededRunContext).accessible_org_ids = grants.accessible_org_ids;
                }
                if (needsEmail && grants.email) runContext.email = grants.email;
            }
        } catch (err) {
            // Fail-safe, never fail-open: on a resolution error the run keeps
            // the user's (unresolved) identity — the data middleware applies
            // its baseline member fallback, NOT elevation — and we warn loudly
            // so the degraded authorization is audible rather than silent.
            //
            // #6499 — the resolver's thrown text (transitively the
            // datasource's) goes to the structured slot; see
            // `forgetSuspendedRun`'s catch above for the full mechanism
            // (#6299). #4632 verdict: FUNCTIONAL — stays `warn`: the
            // degradation is fail-safe as argued above, its symptom is the
            // run's own data-op refusals/strips, and nothing
            // claimed-persisted failed to land.
            //
            // Unresolved peers and email degrade the same way, narrower and
            // never wider: a policy that reads `current_user.org_user_ids`
            // or `current_user.email` drops out, so the run sees its own
            // `sys_user` row and not its organization's members, and no row
            // an email-keyed policy would admit. The sentence names which
            // half applies, and which facts it lost.
            const lost = [
                ...(needsPeers ? ['current_user.org_user_ids'] : []),
                ...(needsEmail ? ['current_user.email'] : []),
            ].join(' or ');
            // The lost list may be empty: without grants when the context
            // carried its peers and email, and with grants carried when the
            // membership set alone is what sent the run here.
            const consequence = needsGrants
                ? `its data ops fall back to baseline member permissions (not elevated)` +
                  (lost ? `, and every row policy reading ${lost} drops out` : '')
                : `its data ops keep the trigger's positions and permission sets` +
                  (lost ? `, but every row policy reading ${lost} drops out (narrower, not elevated)` : '');
            // [ADR-0093 D8.1, as amended] A membership run setup could not
            // read is not a current membership: the run takes an empty set, so
            // the organization wall judges its data operations as it judges a
            // person who holds none, under every posture. Narrower, never wider.
            if (needsMembership) (runContext as SeededRunContext).accessible_org_ids = [];
            const membership = needsMembership
                ? `; it holds no current membership the run could read, so the organization wall refuses ` +
                  `its organization-scoped data ops`
                : '';
            this.logger.warn(
                `[runAs] flow '${flowName}' could not resolve grants for ${whose} user ` +
                `'${runContext.userId}' — ${consequence}${membership}. The resolver's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }
}

/** The body of {@link FlowEvaluation.resolveDecisionSegmentContext}; that method's docblock is its contract. */
export async function resolveDecisionSegmentContext(
    this: Pick<RunResumeHost, 'seedRunGrants' | 'tenantCurrencyResolver'>,
    run: SuspendedRun,
    signal: ResumeSignal,
): Promise<AutomationContext> {
    const segment = await withTenantCurrency.call(this, withoutStoredPosts(await deciderSegmentContext.call(this, run, signal), run.context));
    // The session that admitted the request behind this resume, never the one the run started with.
    // So it is with the language it answers in: the sender's, for this leg (./answer-language.ts).
    return answeredInLanguageOf(signal, carryAdmittedSession(signal, withoutAdmittedSession(segment)));
}

/**
 * A resumed segment's context with the organization's default currency, when
 * the persisted one carries none: a run parked before run setup seeded
 * `currency` would otherwise refuse a `{{ amount | currency }}` hole whose
 * remedy, the setting, is already in place. A copy, never the persisted
 * context; an empty read leaves it as it was. [#28056] A failed read answers a
 * copy noted as such, as at run setup: the note is this segment's, and the
 * persisted context never carries it into a later resume.
 */
async function withTenantCurrency(
    this: Pick<RunResumeHost, 'tenantCurrencyResolver'>,
    context: AutomationContext,
): Promise<AutomationContext> {
    if (context?.currency !== undefined || !this.tenantCurrencyResolver) return context;
    try {
        const currency = await this.tenantCurrencyResolver(context?.tenantId);
        if (typeof currency === 'string' && currency !== '') return { ...(context ?? {}), currency } as AutomationContext;
    } catch (err) {
        const noted = { ...(context ?? {}) } as AutomationContext;
        noteTenantCurrencyReadFault(noted, err);
        return noted;
    }
    return context;
}

async function deciderSegmentContext(
    this: Pick<RunResumeHost, 'seedRunGrants'>,
    run: SuspendedRun,
    signal: ResumeSignal,
): Promise<AutomationContext> {
    const context = run.context;
    // [ADR-0090 D10] The owning service's decision, or the delegation a
    // child's ending act carried up to this parent (`run-parent-delegation.ts`).
    const decided = decidingSignalOf(signal, context);
    const decider = decided?.resumedBy;
    if (!decided || typeof decider !== 'string' || decider === '') return chainEndedContext(decided, context);
    // The decider's segment names exactly the DECISION's impersonating
    // administrator: the one the owning service read off the decision
    // request's session, honoured only beside the decider it vouches for.
    // The stamp of the write that STARTED the run is never carried over:
    // whoever was at the keyboard then did not make this decision.
    const impersonatedBy = decisionImpersonatorOf(decided);
    // [ADR-0090 D10] A decision a delegated agent makes moves the run to a
    // segment bounded as that delegation (`run-decision-delegation.ts`).
    const delegation = decisionDelegationOf(decided);
    // [ADR-0165 D6] A person's decision (a signed-in session or an action
    // link, not a key, not a delegated agent) ends the run's agent chain,
    // whether or not the decider is already the run's user (`run-agent-chain.ts`).
    const endsChain = decisionEndsAgentChain(decided) && context?.agentChain !== undefined;
    if (context?.userId === decider) {
        if (context.impersonatedBy === impersonatedBy && !delegation && !endsChain) return context;
        const same: AutomationContext = { ...context };
        if (endsChain) delete same.agentChain;
        if (impersonatedBy) same.impersonatedBy = impersonatedBy;
        else delete same.impersonatedBy;
        if (!delegation) return same;
        boundAsDecisionDelegation(same, delegation);
        if (same.runAs === 'system') return same;
        await this.seedRunGrants(run.flowName, same, 'deciding');
        return same;
    }
    // [ADR-0138] A run a guest's write began stays the guest's: its
    // organization facts are kept under their own key, so the organization
    // wall judges every later segment at the guest's boundary, and the
    // decider is the segment's attribution user only.
    const guestOrganization = runGuestOrganization(context);
    const switched: SeededRunContext = {
        ...(context ?? {}),
        userId: decider,
        triggerUserId: runTriggerUserId(context) ?? null,
        ...(guestOrganization ? { guestOrganization } : {}),
    };
    delete switched.positions;
    delete switched.permissions;
    delete switched.permissionSetAddresses;
    delete switched.org_user_ids;
    // [ADR-0093 D8.1, as amended] The trigger user's memberships are theirs:
    // the decider's are resolved below, beside the decider's grants.
    delete switched.accessible_org_ids;
    // The trigger user's rung is theirs: kept under the decider's id, a
    // platform administrator's submission would hand a member's decision
    // segment the deployment-level rows. Seeded for the decider below.
    delete switched.posture;
    // [ADR-0151 D3] The trigger user's kind is theirs too: a decider is
    // resolved afresh, and only an account is an agent.
    delete switched.principalKind;
    // [ADR-0090 D10] So is a delegation: the decider acts for themselves,
    // or through the delegation the decision names, bound below.
    delete switched.onBehalfOf;
    delete switched.performedBy;
    // The impersonating administrator belonged to the write that STARTED the
    // run: the segment the decider owns names only the administrator, if any,
    // who made THIS decision while impersonating the decider.
    delete switched.impersonatedBy;
    if (impersonatedBy) switched.impersonatedBy = impersonatedBy;
    // [ADR-0165 D6] The chain ends at a person's decision (see `endsChain`).
    if (endsChain) delete switched.agentChain;
    // The trigger user's email is theirs too: kept under the decider's id,
    // it would admit the decider to every row an email-keyed policy grants
    // the submitter. Removed on both postures, and seeded for the decider
    // below like their grants.
    delete switched.email;
    // [ADR-0090 D10] The decider's delegation, when the decision names one:
    // the ceiling is the segment's grants, never the person's resolved reach.
    if (delegation) boundAsDecisionDelegation(switched, delegation);
    // A system run keeps its elevation: attribution moves, no grant is resolved.
    if (switched.runAs === 'system') return switched;
    await this.seedRunGrants(run.flowName, switched, 'deciding');
    return switched;
}

/**
 * [ADR-0165 D6] The segment of a resume that names no decider: the persisted
 * context untouched, unless the owning service's signal says a person's
 * send-back ended the chain ({@link ResumeSignal.chainEndedBy}, on a session
 * or an action link). Then a copy without the chain, and nothing else moved:
 * the identity, grants, delegation and impersonating administrator stay the
 * run's own. `decided` is the owning service's signal or `undefined`
 * (`decidingSignalOf`): an unmarked signal never reaches here as one, so a
 * caller-supplied `chainEndedBy` changes nothing.
 */
function chainEndedContext(decided: ResumeSignal | undefined, context: AutomationContext): AutomationContext {
    if (!decided || decided.resumedBy !== undefined || context?.agentChain === undefined) return context;
    if (!decisionEndsAgentChain({ onBehalfOf: decided.onBehalfOf, chainEndedBy: decided.chainEndedBy })) return context;
    const ended: AutomationContext = { ...context };
    delete ended.agentChain;
    return ended;
}

/**
 * The administrator a decision's resume signal names as impersonating its
 * decider ({@link ResumeSignal.impersonatedBy}), as a non-blank string, or
 * `undefined`. Read only by {@link deciderSegmentContext}, after the signal's
 * service marker and decider are established.
 */
function decisionImpersonatorOf(signal: ResumeSignal): string | undefined {
    const by = signal.impersonatedBy;
    if (typeof by !== 'string') return undefined;
    const trimmed = by.trim();
    return trimmed ? trimmed : undefined;
}

/**
 * A NEW top-level record: the own enumerable properties of `record`, then each
 * grafted relation. `record` itself is never written, so a record that is not
 * a plain object (one `copyHeldValue` hands back as it is) keeps what it was
 * handed. A record with no prototype gets a result with none.
 */
function withGraftedRelations(record: Record<string, unknown>, grafts: ReadonlyArray<[string, unknown]>): Record<string, unknown> {
    const out: Record<string, unknown> = Object.getPrototypeOf(record) === null ? scopeContainer() : {};
    for (const [key, value] of [...Object.entries(record), ...grafts]) {
        Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
    }
    return out;
}

/** The body of {@link FlowEvaluation.expandDeclaredLookups}; that method's docblock is its contract. */
export async function expandDeclaredLookups(this: Pick<RunResumeHost, 'recordExpander' | 'logger'>, flow: FlowParsed, runContext: AutomationContext): Promise<void> {
    if (!this.recordExpander) return;
    const record = runContext.record as Record<string, unknown> | undefined;
    const id = record?.id;
    const object = runContext.object;
    if (!record || id == null || id === '' || !object) return;

    const startNode = flow.nodes.find((n) => n.type === 'start');
    const raw = (startNode?.config as { expand?: unknown } | undefined)?.expand;
    const expandFields =
        typeof raw === 'string'
            ? raw
                ? [raw]
                : []
            : Array.isArray(raw)
                ? raw.filter((f): f is string => typeof f === 'string' && f.length > 0)
                : [];
    if (expandFields.length === 0) return;

    try {
        const full = await this.recordExpander(object, id, expandFields, runContext);
        if (full && typeof full === 'object') {
            const grafts: Array<[string, unknown]> = [];
            for (const field of expandFields) {
                const expanded = (full as Record<string, unknown>)[field];
                // Graft only a genuinely expanded relation (object/array); a
                // scalar means the field is not a resolvable lookup — leave the
                // raw id in place rather than overwrite it.
                if (expanded !== null && typeof expanded === 'object') {
                    grafts.push([field, expanded]);
                }
            }
            if (grafts.length) runContext.record = withGraftedRelations(record, grafts);
        }
    } catch (err) {
        // #6499 — the expander's thrown text (transitively the
        // datasource's) goes to the structured slot; see
        // `forgetSuspendedRun`'s catch above for the full mechanism
        // (#6299). #4632 verdict: FUNCTIONAL — stays `warn`, per the
        // docblock: expansion is best-effort enrichment that must never
        // break the flow it feeds, and the visible symptom is templates
        // rendering the scalar id.
        this.logger.warn(
            `[expand] flow '${flow.name}' could not expand lookups [${expandFields.join(', ')}] on ` +
            `'${object}#${String(id)}' — templates referencing these relations resolve to the scalar ` +
            `id. The expander's failure is in this record's meta.`,
            describeThrownForLog(err),
        );
    }
}

/** The signals the public door let in with its gate still to ask, by the frame that loads the run they resume. */
const gateToAsk = new WeakSet<ResumeSignal>();

/** The body of {@link AutomationEngine.resume}; that method's docblock is its contract. */
export async function resume(this: Pick<RunResumeHost, 'refuseGatedResume' | 'resumeInternal' | 'logger'>, runId: string, signal?: ResumeSignal): Promise<AutomationResult> {
    const long = signal && refuseLongOutputKeys(this.logger, runId, signal);
    if (long) return long;
    // [#44840] The service that owns the pause is let through by the gate, and
    // the frame that loads the pause asks it everything the gate asks of a pause
    // that waits for no other run. So its resume reads the run once: the gate is
    // asked there, and only of a run that waits for another one.
    const gated = signal?.[RESUME_AUTHORITY_SERVICE] ? null : await this.refuseGatedResume(runId, signal);
    // A continuation past a cancelled `map` item is that map's own pause's to
    // build: the frame that loads the pause asks again (`refuseTakenPause`).
    if (gated && !('continueWith' in gated)) return gated;
    // An ABSENT signal is an EMPTY caller submission, never an exemption
    // (commit 7307191db). This is the in-process door, and `resume(runId)` used to
    // skip the screen contract that `resume(runId, {})` is held to:
    // `refuseInvalidScreenInput` short-circuited on a falsy signal — a
    // second, unnamed spelling of the exemption the engine already states
    // through `ENGINE_BUILT_SIGNAL`, so a run parked on a screen with an
    // unconditional `required` field proceeded with that variable unbound.
    // The HTTP door has always assembled `{}` for an empty body; this makes
    // the two doors agree, and the only exemption left is the engine's own
    // continuation, which proves itself by BUILDING an engine-built signal.
    // A pause with no field contract — `wait`, `approval`, a message-only
    // or object-form screen — asks for nothing an empty submission lacks, so
    // a `wait` that waits for a signal continues on it.
    const sent = noted(signal ?? {});
    if (signal?.[RESUME_AUTHORITY_SERVICE]) gateToAsk.add(sent);
    return withUnusedAnswer(await this.resumeInternal(runId, sent, false), sent);
}

/**
 * [#27877] The code a resume answers when it would advance a `map` past an
 * item whose child run is still suspended — its own member of the contract's
 * closed union, never `RESUME_IN_PROGRESS`, which tells a caller the work is
 * already being done and needs nothing from them. The ONE spelling of it in
 * this package: the refusal below and its pins read this constant.
 *
 * Answered by the gate, at the public door and again by `resumeInternal` for a
 * pause it loads at a `map` item (see {@link refuseTakenPause}).
 */
export const MAP_ITEM_PENDING_REFUSAL_CODE: NonNullable<AutomationResult['code']> = 'RESUME_CHILD_PENDING';

/**
 * [#27971] What the gate answers when a resume may go on past a `map` item
 * whose run was cancelled: the signal to continue with, which tells that map to
 * record the item as cancelled. Used by the frame that holds the map's own
 * pause ({@link refuseTakenPause}). Not a refusal, and not a plain
 * pass either — the caller's own signal alone would advance the map past the
 * item with nothing recorded.
 */
export interface GatedResumeContinuation {
    readonly continueWith: ResumeSignal;
}

/** The body of `ResumeAdmissionModule#refuseGatedResume`; that method's docblock is its contract. */
export async function refuseGatedResume(this: Pick<RunResumeHost, 'resolveSuspensionChain' | 'resolveSuspendedNodeType' | 'resolveResumeAuthority' | 'resolveDeclaredResumeAuthority' | 'getRun' | 'logger'>, runId: string, signal?: ResumeSignal): Promise<AutomationResult | GatedResumeContinuation | null> {
    return judgeSuspensionChain.call(this, runId, await this.resolveSuspensionChain(runId), signal);
}

/** The correlation of a pause that waits for another run: how it waits, and for which. */
const LINKED_PAUSE = /^(subflow|map):(.+)$/;

/** Whether `run` is parked at a `map` item. */
const waitsForItem = (run: SuspendedRun): boolean => typeof run.correlation === 'string' && run.correlation.startsWith('map:');

/** What a resume of `runId` is answered for the pauses `chain` holds, its own first; `null` when it may go on. */
async function judgeSuspensionChain(
    this: Pick<RunResumeHost, 'resolveSuspendedNodeType' | 'resolveResumeAuthority' | 'resolveDeclaredResumeAuthority' | 'getRun' | 'logger'>,
    runId: string,
    chain: readonly SuspendedRun[],
    signal?: ResumeSignal,
): Promise<AutomationResult | GatedResumeContinuation | null> {
    const run = chain[chain.length - 1];
    if (!run) return null;

    // The answer to another screen is told that the run moved on, whatever this
    // pause would refuse it for. Not asked here where an item or a called run
    // stands between: an item is resumed by its own id, and a called run with no
    // pause to read is `resumeInternal`'s to judge.
    if (!chain.slice(0, -1).some(waitsForItem) && !run.correlation?.startsWith('subflow:')) {
        const other = refuseOtherScreen(runId, run, signal);
        if (other) return other;
    }

    const nodeType = this.resolveSuspendedNodeType(run);
    // Authority first: an item only its owning service may continue keeps
    // answering 403 at every id that reaches it, the child's own included —
    // naming the child here would send the caller to a door that refuses too.
    // The owning service's stamp IS the recorded decision's tail, not a way
    // around it.
    return (
        refusePauseAuthority.call(this, runId, run, signal) ??
        refuseMapItemSkip.call(this, runId, chain) ??
        (await continuePastCancelledMapItem.call(this, runId, chain, nodeType, signal))
    );
}

/**
 * Refuse a resume that the pause `run` is at does not open to its caller, or
 * `null`. `runId` is the run the caller resumed: `run` itself, or a run that
 * waits for it. The one place this is decided, asked by the gate at the door
 * and by {@link refuseTakenPause} of the pause a resume is about to take.
 */
function refusePauseAuthority(
    this: Pick<RunResumeHost, 'resolveSuspendedNodeType' | 'resolveResumeAuthority' | 'resolveDeclaredResumeAuthority' | 'logger'>,
    runId: string,
    run: SuspendedRun,
    signal?: ResumeSignal,
): AutomationResult | null {
    const nodeType = this.resolveSuspendedNodeType(run);
    if (!nodeType || this.resolveResumeAuthority(nodeType) !== 'service' || signal?.[RESUME_AUTHORITY_SERVICE]) return null;

    // Refusing. Which of the two reasons? A second registry walk, on the
    // refusal path only, so the message can tell a node that deliberately
    // declared `'service'` from one that declared nothing at all.
    const declared = this.resolveDeclaredResumeAuthority(nodeType);
    const direct = run.runId === runId;
    const at = direct ? `'${run.nodeId}'` : `'${run.nodeId}' (linked run '${run.runId}')`;
    const why = declared === 'service'
        ? `which is resumable only through its owning service (resumeAuthority: 'service')`
        : `whose type never declares resumeAuthority, so it is closed to the generic route until it does ` +
          `(an undeclared resumeAuthority resolves to 'service', fail-closed) — declare ` +
          `resumeAuthority: 'any' on its descriptor if this route IS the intended door`;
    this.logger.warn(`[automation] refused resume of run '${runId}': parked on ${nodeType} node ${at}, ${why}`);

    // The fix, identical in both the direct and the linked-run phrasing —
    // what has to change is a descriptor, not the call that just failed.
    const undeclaredFix =
        `and that node type never declares resumeAuthority, so the generic resume route is closed to the ` +
        `pauses it creates: an undeclared resumeAuthority resolves to 'service', fail-closed. If that ` +
        `route IS the intended door — a screen's collected inputs, a ` +
        `signal wait's external producer — declare resumeAuthority: 'any' on its action descriptor; declare ` +
        `'service' if resuming is the tail of a decision some service must authorize and record first`;
    return {
        success: false,
        code: 'PERMISSION_DENIED',
        error: declared === 'service'
            ? direct
                ? `Run '${runId}' is paused at a '${nodeType}' node, which only its owning service may resume — ` +
                  `drive it through that service's API (e.g. an approval decision), not a raw resume`
                : `Run '${runId}' is waiting on run '${run.runId}', which is paused at a '${nodeType}' node that ` +
                  `only its owning service may resume — resuming here would continue past a decision that has not ` +
                  `been made; drive it through that service's API instead`
            : direct
                ? `Run '${runId}' is paused at a '${nodeType}' node, ${undeclaredFix}`
                : `Run '${runId}' is waiting on run '${run.runId}', which is paused at a '${nodeType}' node, ` +
                  `${undeclaredFix}`,
    };
}

/**
 * A paused run goes on only when the pause it takes allows the caller: the
 * gate's question, asked by `resumeInternal` of the pause it has just loaded,
 * which is the one its claim takes. `null` when it may go on;
 * `{ continueWith }` as the gate answers it.
 *
 * - A signal that names the pause it answers (`ResumeSignal.correlation`)
 *   takes only that one, whoever built it; the empty one names a pause that has
 *   none.
 * - A caller's signal that names the screen it answers, or one showing of it
 *   (`ResumeSignal.screenNodeId`, `screenVisitId`), takes only a pause that
 *   shows that.
 * - A signal the engine built tells the end of one run, and takes only the
 *   pause that waits for that run.
 * - A caller's signal at a run waiting for a run it called (`subflow:`) is not
 *   judged here: it goes down to the called run, whose own frame asks this of
 *   its own pause.
 * - A caller's signal at a run waiting for a `map` item is put to the gate's
 *   question again, on pauses that were read: a store that cannot be read
 *   refuses it. It goes on only past the item this pause waits for.
 * - Every other pause is judged by its node, whoever built the signal.
 */
async function refuseTakenPause(
    this: Pick<RunResumeHost, 'resolveSuspensionChainForCancel' | 'resolveSuspendedNodeType' | 'resolveResumeAuthority' | 'resolveDeclaredResumeAuthority' | 'getRun' | 'logger'>,
    run: SuspendedRun,
    signal: ResumeSignal,
): Promise<AutomationResult | GatedResumeContinuation | null> {
    if (signal.correlation !== undefined && signal.correlation !== (run.correlation ?? '')) return refuseMovedPause(run);
    const [, link, awaited] = LINKED_PAUSE.exec(run.correlation ?? '') ?? [];
    if (!awaited) {
        const refused = refuseOtherScreen(run.runId, run, signal) ?? refusePauseAuthority.call(this, run.runId, run, signal);
        return refused ?? (isEngineBuilt(signal) ? refuseMovedPause(run) : null);
    }
    if (isEngineBuilt(signal)) return tellsEndOf(signal, awaited) ? null : refuseMovedPause(run);
    if (link === 'subflow') return null;
    const { chain, unreadable } = await this.resolveSuspensionChainForCancel(run.runId);
    if (unreadable) {
        return {
            success: false,
            code: 'STORE_UNAVAILABLE',
            error:
                `Run '${run.runId}' is waiting on item run '${awaited}', and the durable suspended-run store could not be ` +
                `read — nothing was changed; retry once the store is available: ${(unreadable.cause as Error)?.message ?? String(unreadable.cause)}`,
        };
    }
    if (chain[0]?.correlation !== run.correlation) return refuseMovedPause(run);
    const gated = await judgeSuspensionChain.call(this, run.runId, chain, signal);
    return gated && 'continueWith' in gated && !tellsEndOf(gated.continueWith, awaited) ? refuseMovedPause(run) : gated;
}

/** The answer of a resume whose signal was built for another pause of `run` than the one it is at. */
function refuseMovedPause(run: SuspendedRun): AutomationResult {
    return {
        success: false,
        code: 'RESUME_IN_PROGRESS',
        error:
            `Run '${run.runId}' is paused at node '${run.nodeId}', which another resume has just brought it to — ` +
            `nothing was changed. Read the run again before resuming it`,
    };
}

/**
 * A calling flow waits for the flow it called: the answer of a resume of `run`
 * while run `childRunId`, which it called, has no pause to read and is not
 * known to have ended without a result. Nothing was taken from either. `null`
 * when the called run has ended with none and `run` may go on.
 */
async function refuseUnendedCalledRun(
    this: Pick<RunResumeHost, 'calledRunStanding' | 'logger'>,
    run: SuspendedRun,
    childRunId: string,
): Promise<AutomationResult | null> {
    let standing: Awaited<ReturnType<RunResumeHost['calledRunStanding']>>;
    try {
        standing = await this.calledRunStanding(childRunId);
    } catch (err) {
        return {
            success: false,
            code: 'STORE_UNAVAILABLE',
            error:
                `Run '${run.runId}' is waiting on run '${childRunId}', and the durable suspended-run store could not say ` +
                `whether that run has ended — nothing was changed; retry once the store is available: ${(err as Error)?.message ?? String(err)}`,
        };
    }
    if (standing === 'ended') return null;
    if (standing === 'completed') {
        this.logger.warn(
            `[automation] refused resume of run '${run.runId}': parked on subflow node '${run.nodeId}', and run ` +
                `'${childRunId}', which it called, completed with a result that is not kept. End the waiting run with ` +
                `cancelRun('${run.runId}') and start it again.`,
        );
        return {
            success: false,
            code: MAP_ITEM_PENDING_REFUSAL_CODE,
            error:
                `Run '${run.runId}' is waiting on run '${childRunId}', which completed with a result that is not kept for ` +
                `it — nothing was changed. To end it, cancel run '${run.runId}' and start it again`,
        };
    }
    const why = standing === 'advancing'
        ? `which is being resumed and has neither parked again nor ended`
        : `which is no longer suspended and has no end on record`;
    const remedy = standing === 'advancing'
        ? `Once run '${childRunId}' has parked again or ended, read the run again before resuming it: it can be at another ` +
          `step by then. If this answer stays, because the process resuming run '${childRunId}' ` +
          `stopped or its result could not be handed over, retrying does not help: cancel run '${run.runId}' to end it`
        : `Retrying does not help unless its run history was unreachable: cancel run '${run.runId}' to end it`;
    this.logger.warn(
        `[automation] refused resume of run '${run.runId}': parked on subflow node '${run.nodeId}', waiting on run ` +
            `'${childRunId}', ${why}. If that stays so, an operator ends the waiting run with cancelRun('${run.runId}').`,
    );
    return {
        success: false,
        code: 'RESUME_IN_PROGRESS',
        error: `Run '${run.runId}' is waiting on run '${childRunId}', ${why} — nothing was changed. ${remedy}`,
    };
}

/** The answers of a resume that found no suspension under its run id, told from the other `RUN_NOT_FOUND` answers. */
const foundNoSuspension = new WeakSet<AutomationResult>();

/**
 * [#27877] Refuse a resume that would re-run a `map` node past an item whose
 * child run is still suspended — the parent would complete over an item that
 * never ran and leave its suspension orphaned. `null` when the chain holds no
 * such link.
 *
 * The DEEPEST such link names the run to resume: resuming its item either
 * lands on the pause directly or is delegated down `subflow:` links beneath
 * it, and a map nested inside the item answers this same refusal one level
 * down. A `map:` link with no successor in `chain` is an item whose row is
 * gone; there is nothing parked to skip, so it is left to `resumeInternal`.
 * Refused before any state is touched, whatever the signal carries: a skip is
 * not a question of who is asking.
 */
function refuseMapItemSkip(this: Pick<RunResumeHost, 'logger'>, runId: string, chain: readonly SuspendedRun[]): AutomationResult | null {
    for (let i = chain.length - 2; i >= 0; i--) {
        const link = chain[i]!;
        if (!waitsForItem(link)) continue;
        const item = chain[i + 1]!;
        const at = link.runId === runId ? `'${link.nodeId}'` : `'${link.nodeId}' (linked run '${link.runId}')`;
        this.logger.warn(
            `[automation] refused resume of run '${runId}': parked on map node ${at}, whose item run ` +
                `'${item.runId}' is still suspended — resuming here would advance the map past that item`,
        );
        return {
            success: false,
            code: MAP_ITEM_PENDING_REFUSAL_CODE,
            error:
                `Run '${runId}' is ${link.runId === runId ? '' : `waiting on run '${link.runId}', which is `}paused at ` +
                `map node '${link.nodeId}' on item run '${item.runId}', which is still suspended — resuming here ` +
                `would advance the map past that item without running it. Resume run '${item.runId}' instead; ` +
                `the map continues when it completes`,
        };
    }
    return null;
}

/** Whether `signal` names no key a caller may not set: one that does is refused, never set aside. */
function setsNothingReserved(signal: ResumeSignal | undefined, nodeId: string): boolean {
    return !signal || (applyResumeSignal(new Map(), signal, nodeId).length === 0 && reservedResumeSignalKeys(signal).length === 0);
}

/** What `signal` says about who resumes and which pause it answers, without the values and the branch it carries. */
function whoResumes(signal: ResumeSignal | undefined): ResumeSignal {
    const { output: _output, variables: _variables, branchLabel: _branchLabel, ...who } = signal ?? {};
    return who;
}

/**
 * Puts the two places a `subflow` step keeps its result back to how a run
 * starts, whatever they hold: the output variable to its declared default, or
 * unset when it has none (as `seedDeclaredVariables` leaves it).
 */
function clearCallResult(variables: Map<string, unknown>, flow: FlowParsed, node: FlowNodeParsed): void {
    variables.delete(`${node.id}.output`);
    const outputVariable = (node.config as { outputVariable?: unknown } | undefined)?.outputVariable;
    if (typeof outputVariable !== 'string' || !outputVariable) return;
    const declared = flow.variables?.find((v) => v.name === outputVariable)?.defaultValue;
    if (declared === undefined) variables.delete(outputVariable);
    else variables.set(outputVariable, copyHeldValue(declared));
}

/**
 * [#27971] The resume of a run whose deepest link is a `map:` one with no
 * successor in `chain` — the map is parked on an item whose suspension row is
 * gone. Re-running the map would advance it past that item, so what the item's
 * run history says decides the answer:
 *
 *  - `cancelled` (an operator's `cancelRun`, which never touches the parent):
 *    the map may go on, and the continuation tells it to record the item's
 *    {@link MapItemCancelledMarker} in its slot;
 *  - completed, with its output kept with the pause ({@link SuspendedRun.handedOver}):
 *    the map records that output;
 *  - anything else — no history row, an unreadable store (`getRun` degrades to
 *    `null`), a run that completed without bubbling, a consumed strand: the map
 *    cannot record what happened to the item, so the resume is refused with
 *    #27877's code before any state is touched.
 *
 * `null` when the chain ends anywhere but on such a link parked at the built-in
 * `map` node (the one executor that reads the handoff; another type that mints
 * a `map:` correlation records nothing from it), and when the caller's signal
 * writes the engine's `$` namespace: that bag is refused `INVALID_SIGNAL` by
 * `resumeInternal` with the run left parked, and folding it into an
 * engine-built signal would exempt it from that guard.
 */
async function continuePastCancelledMapItem(
    this: Pick<RunResumeHost, 'getRun' | 'logger'>,
    runId: string,
    chain: readonly SuspendedRun[],
    nodeType: string | undefined,
    signal?: ResumeSignal,
): Promise<AutomationResult | GatedResumeContinuation | null> {
    const link = chain[chain.length - 1]!;
    if (nodeType !== 'map') return null;
    if (typeof link.correlation !== 'string' || !link.correlation.startsWith('map:')) return null;
    const itemRunId = link.correlation.slice('map:'.length);
    if (!itemRunId) return null;

    // The item completed and its output is kept with this pause.
    const kept = keptResultSignal(link, whoResumes(signal));
    if (kept) return setsNothingReserved(signal, link.nodeId) ? { continueWith: kept } : null;

    const item = await this.getRun(itemRunId);
    if (item?.status !== 'cancelled') {
        const at = link.runId === runId ? `'${link.nodeId}'` : `'${link.nodeId}' (linked run '${link.runId}')`;
        const found = item ? `its run history records '${item.status}', not 'cancelled'` : 'no run history for it can be read';
        this.logger.warn(
            `[automation] refused resume of run '${runId}': parked on map node ${at}, whose item run ` +
                `'${itemRunId}' is no longer suspended and ${found} — resuming here would advance the map past ` +
                `that item with nothing recorded for it`,
        );
        return {
            success: false,
            code: MAP_ITEM_PENDING_REFUSAL_CODE,
            error:
                `Run '${runId}' is ${link.runId === runId ? '' : `waiting on run '${link.runId}', which is `}paused at ` +
                `map node '${link.nodeId}' on item run '${itemRunId}', which is no longer suspended, and ${found}. ` +
                `The map records an item only when it completes or when its run was cancelled, so resuming here ` +
                `would advance the map past that item with nothing recorded for it. Nothing was changed. To end the ` +
                `batch, cancel run '${link.runId}'${waitingRunsClause(chain)}; ` +
                `if the run history store was unreachable, retry once it is readable`,
        };
    }

    if (signal && applyResumeSignal(new Map(), signal, link.nodeId).length > 0) return null;
    // The map goes on by the engine's own signal: it tells the item's end and
    // takes nothing the caller sent.
    return {
        continueWith: engineBuilt({ ...whoResumes(signal), variables: { [mapItemCancelledVariable(link.nodeId)]: itemRunId } }, itemRunId),
    };
}

/**
 * [#28202] The remedy's tail after "cancel run 'MAP'": every run above the map
 * in `chain`, nearest first, up to the one the caller resumed. Cancelling a run
 * never cascades to the runs waiting on it, so a run left out of this list
 * stays parked after the operator follows the remedy. Empty when the map's run
 * is the one resumed. The list is bounded by the chain walk's own depth bound.
 */
function waitingRunsClause(chain: readonly SuspendedRun[]): string {
    const waiting = chain.slice(0, -1).map(r => `'${r.runId}'`).reverse();
    if (waiting.length === 0) return '';
    if (waiting.length === 1) return ` and run ${waiting[0]}, which waits on it`;
    return ` and runs ${waiting.slice(0, -1).join(', ')} and ${waiting[waiting.length - 1]}, which wait on it in turn`;
}

/** The body of `ResumeAdmissionModule#refuseUndeclaredSuspension`, moved unedited; that method's docblock is its contract. */
export function refuseUndeclaredSuspension(this: Pick<RunResumeHost, 'resolveCanonicalDescriptor'>, nodeType: string): NodeExecutionResult | null {
    const descriptor = this.resolveCanonicalDescriptor(nodeType);
    // No descriptor ⇒ no declaration ⇒ nothing to enforce (see above).
    if (!descriptor) return null;
    if (descriptor.supportsPause === true) return null;
    return refuseNode(
        `node type '${nodeType}' suspended the run but its action descriptor declares ` +
        `supportsPause: false, so the pause is refused — a run that paused here could not be ` +
        `continued on the generic resume route anyway: a type that declares no pause declares no ` +
        `resumeAuthority either, and an undeclared resumeAuthority resolves to 'service', which the ` +
        `generic route refuses. Declare ` +
        `supportsPause: true on the descriptor together with the resumeAuthority the pauses need ` +
        `('any' if POST /automation/:name/runs/:runId/resume is the intended door, 'service' if ` +
        `resuming is the tail of a decision some service must authorize and record first) — or stop ` +
        `returning suspend: true from execute(). This is a metadata defect, not a runtime one, so a ` +
        `fault edge does not route it.`,
    );
}

/** The body of `SuspendedRunsModule#loadSuspendedRun`, moved unedited; that method's docblock is its contract. */
export async function loadSuspendedRun(this: Pick<RunResumeHost, 'loadSuspendedRunStrict' | 'logger'>, runId: string): Promise<SuspendedRun | null> {
    try {
        return await this.loadSuspendedRunStrict(runId);
    } catch (err) {
        // #6230 — the cause goes to `meta`, never into the message. It is
        // the datasource DRIVER's own failure text and we do not control
        // how many lines it has; `ObjectLogger.write()` adds one
        // `<ts> <LEVEL>` head per call, so a newline in it turns this ONE
        // record into several physical lines of which only the first is
        // greppable — the family of #5048 / #5575 / #5636 / #5661 / #5737 /
        // #5912, and cloud#971's shape.
        //
        // This seam is the `warn` half of that family and carries the extra
        // harm the module docblock of ./thrown-cause-diagnostics.ts calls
        // out: `ObjectLogger` routes `warn` to **stdout**, and `serve`'s
        // boot-quiet window wraps `process.stdout.write`, where
        // `BootLogCapture.offer()` retains a physical line only when
        // `classifyBootLogLine` finds a level head on it. Continuation lines
        // are therefore DROPPED outright, not merely misread — and this is
        // live during boot: `plugin.ts` `start()` → `rearmSuspendedWaitTimers`
        // → `engine.resume()` for an overdue run → the gate
        // (`refuseGatedResume` → `resolveSuspensionChain`) → here.
        //
        // SECOND argument, per the `Logger` contract
        // (`packages/spec/src/contracts/logger.ts`): `warn(message, meta?)`.
        // Unlike `error(message, error?, meta?)` (#5912's seam, PR #6228)
        // `warn` has no `Error` slot, so `meta` is the second parameter.
        //
        // Level stays `warn` on purpose. This is a deliberate FUNCTIONAL
        // degradation — the loader's whole contract is "a best-effort answer
        // for incidental readers" and `resumeInternal` uses the strict form
        // when the difference matters — so #4632's durability rule does not
        // apply and raising it to `error` would be that rule's mirror-image
        // misuse, an alarm on every gate lookup during an outage.
        this.logger.warn(
            `[automation] durable suspended-run store unreadable for run '${runId}' — this read is best-effort ` +
                `and DEGRADES to null, so its caller (the resume gate, a screen fetch) sees exactly what it ` +
                `would see if no suspension existed under that id; the run itself is untouched and stays ` +
                `parked. Fix the store failure in this record's meta — a strict read reports it as ` +
                `STORE_UNAVAILABLE instead of degrading.`,
            describeThrownForLog(err),
        );
        return null;
    }
}

/**
 * A suspension held in memory, handed out the way a store hands a row: the
 * same record with its own copy of `variables` (arrays and plain objects at
 * every depth, `copyHeldValue`) and of `steps` (`heldStepLog`). `null` for no
 * entry.
 */
function heldSuspensionCopy(run: SuspendedRun | undefined, logger: RunResumeHost['logger']): SuspendedRun | null {
    if (!run) return null;
    try {
        return { ...run, steps: heldStepLog(run.steps), variables: copyHeldValue(run.variables) as SuspendedRun['variables'] };
    } catch (err) {
        if (!(err instanceof HeldValueCycleError)) throw err;
        // A held value that contains itself has no copy. The run is still
        // here, so it is handed out as held — never read as an unreachable
        // store — and the one cost is said: this run's values are shared with
        // the held pause for this read. (A durable store could not have held
        // such a run at all.)
        logger.error(
            `[automation] suspended run '${run.runId}': ${err.message} It is handed out as held, so what this ` +
                `read writes into its values also changes the held pause.`,
        );
        return { ...run, steps: heldStepLog(run.steps) };
    }
}

/**
 * [#38988] A step log of its own, for a suspension held in memory: at the
 * pause ({@link persistSuspendedRun}) and on each hand-out
 * ({@link heldSuspensionCopy}), where a durable store copies the whole run.
 *
 * The run's log is a live array: the engine runs a node's unconditional
 * out-edges together, and when one branch pauses the others go on appending
 * to it. A store's snapshot ends at the pause because the store copied it; a
 * held entry that IS the live array ends wherever the other branches got to,
 * so a run cancelled or failed where it waited carried their steps, logged
 * before its end, and a reader of where it stood placed it at their node.
 *
 * The array is copied and its entries are not: an entry is never written in
 * place once logged. Its one rewrite, crediting a child run to the step that
 * waited on it (`creditChildRun`), replaces the entry at its index, which a
 * copied array does not see. A deep copy would walk every entry's arrays to
 * guard against a write nothing makes.
 */
function heldStepLog(steps: SuspendedRun['steps']): SuspendedRun['steps'] {
    return Array.isArray(steps) ? [...steps] : steps;
}

/** The body of `SuspendedRunsModule#loadSuspendedRunStrict`, moved unedited; that method's docblock is its contract. */
export async function loadSuspendedRunStrict(this: Pick<RunResumeHost, 'store' | 'suspendedRuns' | 'cacheOnlySuspensions' | 'evictConsumedSuspension' | 'logger'>, runId: string, answered?: SuspendedRun | null): Promise<SuspendedRun | null> {
    // With no durable answer the in-memory entry IS the run, and it is handed
    // out as a store hands a row: with variables of its own
    // (`heldSuspensionCopy`), so a resume — or any reader — that writes into
    // them changes neither the held pause nor a value it shares with the run
    // that parked (the trigger's record, the paused log entry).
    if (!this.store) return heldSuspensionCopy(this.suspendedRuns.get(runId), this.logger);
    // [#43126] A caller that asked the store about many runs at once hands in its answer for this one.
    const stored = answered === undefined ? await this.store.load(runId) : answered;
    if (stored) {
        // The store holds a pause of this run, so the store answers for it from here on.
        this.cacheOnlySuspensions.delete(runId);
        return stored;
    }
    // The store has no row. For every run it ever accepted that IS the
    // answer — including the runs this process advanced past, whose stale
    // map entries are the whole defect above. The lone exception is a run
    // whose durable save failed here: the store was never handed that row,
    // so its silence says nothing about it, and `persistSuspendedRun`
    // deliberately keeps such a run resumable in-process (it reports the
    // lost durability at `error`).
    if (this.cacheOnlySuspensions.has(runId)) {
        // Unless its history says it has ended: then the save did land, and
        // another process ended the run. `failed` alone does not say so, since
        // a run put back by an operator keeps that record while it waits again.
        // It does where the pause it consumed is the held one or a later one
        // (`failedAtOrAfter`), over a store that takes that pause off the
        // record when it puts the run back.
        // A history that cannot be read says neither, so its error is thrown
        // as the read above throws its own, and the held pause and its mark
        // stay for the next read.
        const ended = await this.store.loadTerminal?.(runId);
        const held = this.suspendedRuns.get(runId);
        const hasEnded = ended != null
            && (ended.status !== 'failed' || (takesConsumedSuspension(this.store) && failedAtOrAfter(held, ended)));
        if (!hasEnded) return heldSuspensionCopy(held, this.logger);
        this.cacheOnlySuspensions.delete(runId);
    }
    // [#15832] The store ANSWERED, and the answer is "no row". Any entry
    // this process still holds for that run is a run it parked and another
    // replica consumed — the phantom the two listings hand back. This is
    // the definitive per-id evidence the paragraph above already rests on,
    // so the same reading that refuses to serve it here stops publishing it
    // there. A store read that threw never reaches this line.
    this.evictConsumedSuspension(runId);
    return null;
}

/** The body of `RunModule#creditChildRun`, moved unedited; that method's docblock is its contract. */
export function creditChildRun(
    steps: StepLogEntry[],
    nodeId: string,
    child: FlowRunSummary | undefined,
    childReports?: WriteReports,
): void {
    const reported = foldWriteReports([childReports ?? {}]);
    const reports = Object.keys(reported).length > 0;
    if (!child && !reports) return;
    for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i].nodeId !== nodeId) continue;
        // #33019 — the child's drop events and refused records land on the same awaiting step its
        // totals do, through the one fold, so the terminal answer's
        // `droppedFields` (folded from the steps) credits every child run
        // `summary` does.
        if (reports) steps[i] = { ...steps[i], ...foldWriteReports([steps[i], reported]) };
        if (!child) return;
        const prior = steps[i].metrics ?? {};
        steps[i] = {
            ...steps[i],
            metrics: {
                selected: (prior.selected ?? 0) + child.selected,
                acted: (prior.acted ?? 0) + child.acted,
                // N uncountable effects in the child collapse to ONE flag on
                // the parent's step: this execution dispatched something the
                // platform cannot count. The child keeps the real count in
                // its own run row, and the question this feeds — "is the
                // parent's `acted` complete?" — is boolean either way.
                ...(prior.unmeasuredEffect || child.unmeasured ? { unmeasuredEffect: true } : {}),
                // #15617 — the pausing item's own contained failures, which
                // the synchronous path reports through the executor's
                // `metrics`. Written only when one of the two sides actually
                // tracked a count: an absent `failures` means "not tracked",
                // and a `0` written here would claim a measurement of a
                // child recorded before the count existed.
                ...(prior.failures !== undefined || child.failed !== undefined
                    ? { failures: (prior.failures ?? 0) + (child.failed ?? 0) }
                    : {}),
            },
        };
        return;
    }
}

/**
 * The totals of a run that fails where it waited: its own steps, with what the
 * failed run it waited for adds ({@link totalsOfFailedRun}). `run` keeps its own
 * log as it is: a restore runs the nested run again, which then counts afresh.
 */
function totalsWhereItWaited(run: Pick<SuspendedRun, 'steps' | 'nodeId'>, nested: FlowRunSummary | undefined): FlowRunSummary {
    const steps = [...run.steps];
    creditChildRun(steps, run.nodeId, totalsOfFailedRun(nested));
    return summarizeRun(steps);
}

/** The body of `SubflowBubbleModule#failSuspendedRun`, moved unedited; that method's docblock is its contract. */
export async function failSuspendedRun(
    this: Pick<RunResumeHost, 'journalConsumedSuspension' | 'forgetSuspendedRun' | 'recordLog'>,
    run: SuspendedRun,
    error: string,
    repairableDescendant?: string,
    durableRecordAlreadyConsumed = false,
): Promise<void> {
    const consumed = repairableDescendant !== undefined
        ? this.journalConsumedSuspension(run, run.steps.length, error, run.variables)
        : undefined;
    await this.forgetSuspendedRun(run, 'failed', durableRecordAlreadyConsumed);
    // [#32284] It failed WHERE it waited: everything since its pause is wait.
    const durationMs = Date.now() - run.startTime;
    this.recordLog({
        id: run.runId,
        flowName: run.flowName,
        flowVersion: run.flowVersion,
        status: 'failed',
        startedAt: run.startedAt,
        completedAt: new Date().toISOString(),
        durationMs,
        waitMs: waitOfPausedRun(run, durationMs),
        trigger: buildRunTrigger(run.context),
        steps: run.steps,
        error,
    }, run.context, consumed?.run);
}

/**
 * [#26477] The two NEVER-DISPATCHED exits of {@link resumeInternal}, as one
 * read: the registered flow a suspension belongs to and the node it parked on,
 * or — when either is gone — the cause a resume answers `RUN_NOT_FOUND` with.
 *
 * Pure: it reads the flow registry and records nothing. {@link resumeInternal}
 * acts on a cause by settling the run ({@link settleUnresumableSuspension});
 * {@link AutomationEngine.unresumableSuspensionCause} only reports it, so a
 * caller that is about to write a decision of its own can refuse first. One
 * function for both, so the pre-flight and the resume it guards classify the
 * same suspension the same way.
 *
 * [#28405, ADR-0146 D9 item 4] The flow it answers is the body the run
 * started on, not the one registered under its name now: a run that recorded
 * an identity ({@link SuspendedRun.flowChecksum}) resumes on the body with
 * that identity, found in this order —
 *  1. the armed definition, when its identity matches;
 *  2. the metadata history (`getByHash`, through the engine's
 *     `setFlowHistorySource`), for a stored version;
 *  3. a body this process registered under the name, for a code-loaded one.
 * New runs keep starting on the armed definition; only the resume is pinned.
 *
 * Unchanged, on purpose:
 *  - a flow no longer registered at all is still the `Flow '…' not found`
 *    cause, pinned or not: the flow was withdrawn, not republished;
 *  - a run with no recorded identity (a row written before this field) reads
 *    the armed definition, node checked, as every resume did before;
 *  - a pinned body that cannot be recovered anywhere — a code package
 *    upgraded under the run — reads the armed definition the same way, and
 *    the answer says so in `unrecovered` so the resume can `warn` naming the
 *    version it lost. ⛔ Never a silent resume on the armed definition while
 *    the pinned body exists.
 *
 * REJECTS when the metadata history cannot be read, as the pre-flight's own
 * store read does: an outage means "unknown", never "not stored".
 */
export async function resolveResumeTarget(
    this: Pick<RunResumeHost, 'flows' | 'flowChecksumOf' | 'recoverStoredFlow' | 'heldFlowVersion'>,
    runId: string,
    run: Pick<SuspendedRun, 'flowName' | 'nodeId' | 'flowChecksum'>,
): Promise<
    | { flow: FlowParsed; node: FlowParsed['nodes'][number]; unrecovered?: string }
    | { cause: string }
> {
    const armed = this.flows.get(run.flowName);
    if (!armed) return { cause: `Flow '${run.flowName}' not found for run '${runId}'` };
    const pinned = run.flowChecksum;
    let flow = armed;
    let unrecovered: string | undefined;
    if (pinned !== undefined && this.flowChecksumOf(armed) !== pinned) {
        const recovered =
            (await this.recoverStoredFlow(run.flowName, pinned)) ?? this.heldFlowVersion(run.flowName, pinned);
        if (recovered) flow = recovered;
        else unrecovered = pinned;
    }
    const node = flow.nodes.find(n => n.id === run.nodeId);
    if (!node) return { cause: `Suspended node '${run.nodeId}' no longer exists in flow '${run.flowName}'` };
    return unrecovered === undefined ? { flow, node } : { flow, node, unrecovered };
}

/** The body of {@link ExtensionsModule.settleUnresumableSuspension}, moved unedited; that method's docblock is its contract. */
export async function settleUnresumableSuspension(this: Pick<RunResumeHost, 'nodeTypeVocabularySealed' | 'claimMarkedAdvance' | 'evictConsumedSuspension' | 'forgetSuspendedRun' | 'recordLog' | 'logger'>, run: SuspendedRun, cause: string): Promise<AutomationResult> {
    const refusal: AutomationResult = { success: false, code: 'RUN_NOT_FOUND', error: cause };
    if (!this.nodeTypeVocabularySealed) return refusal;
    // Marked, as a resume that goes on is: the run that waits for this one is
    // not taken past it before it is failed too. The resume that settles this
    // run releases the mark when it returns.
    const claim = await this.claimMarkedAdvance(run);
    if (claim.kind === 'lost') {
        // [#15832] The store answered and holds no row where this replica
        // read one, so whatever snapshot this process still holds is stale.
        this.evictConsumedSuspension(run.runId);
        return refusal;
    }
    if (claim.kind === 'unavailable') {
        return {
            success: false,
            code: 'STORE_UNAVAILABLE',
            error:
                `Run '${run.runId}' can never continue (${cause}), but the durable suspended-run store was ` +
                `unreachable while settling it, and whether the store consumed the suspension is UNKNOWN (a ` +
                `failure can arrive after a committed delete), so its record may still read paused. Retry once ` +
                `the store is available: a retry that finds the run still parked settles it, and one that finds ` +
                `the suspension gone answers RUN_NOT_FOUND: ${claim.message}`,
        };
    }
    await this.forgetSuspendedRun(run, 'failed', claim.kind === 'claimed');
    try {
        // [#32284] Settled where it waited: everything since its pause is wait.
        const durationMs = Date.now() - run.startTime;
        this.recordLog({
            id: run.runId,
            flowName: run.flowName,
            flowVersion: run.flowVersion,
            status: 'failed',
            startedAt: run.startedAt,
            completedAt: new Date().toISOString(),
            durationMs,
            waitMs: waitOfPausedRun(run, durationMs),
            trigger: buildRunTrigger(run.context),
            steps: run.steps,
            error: cause,
        }, run.context);
    } catch (bookkeeping) {
        // #4632 verdict: DURABILITY, so `error`. The suspension is consumed
        // and the caller is answered the truthful refusal, so nothing reads
        // as wrong from the outside. But the `failed` row that says why
        // never landed, and nothing retries it. Same sink and same level as
        // the #16274 completion guard. THIRD argument per
        // `error(message, error?, meta?)`; the `Error` slot stays empty
        // (#5575) and the thrown text rides the structured slot (#6499).
        this.logger.error(
            `[Automation] run '${run.runId}' of flow '${run.flowName}' can never continue and its suspension ` +
                `was consumed, but recording its terminal 'failed' history threw, so no history row says why: ` +
                `the caller was answered RUN_NOT_FOUND, the run no longer reads as paused, and nothing retries ` +
                `the write. Fix the history failure in this record's meta.`,
            undefined,
            describeThrownForLog(bookkeeping),
        );
    }
    settledAsFailed.add(refusal);
    return refusal;
}

/** The answers of {@link settleUnresumableSuspension} that failed the run, told from those that left it to a later resume or to another consumer. */
const settledAsFailed = new WeakSet<AutomationResult>();

/**
 * The totals of a run that {@link resumeInternal} failed where it waited, for
 * the frame above that goes on past it. Beside the answer, not in it: no
 * caller of a resume is told them.
 */
const totalsWhereFailed = new WeakMap<AutomationResult, FlowRunSummary>();

/**
 * Fail the runs above `run`, which has just failed without running a node of
 * its own: the run it called failed, or its flow is gone. Never throws: `run`
 * is failed, and its caller is answered why, whatever a write for a run above did.
 */
async function failRunsAbove(this: Pick<RunResumeHost, 'failAncestors' | 'logger'>, run: SuspendedRun, error: string, ending: FailedRunEnding): Promise<void> {
    try {
        await this.failAncestors(run.context, error, run.runId, ending);
    } catch (err) {
        // #4632 verdict: DURABILITY, `error`: a run above may still read paused.
        this.logger.error(
            `[automation] run '${run.runId}' failed, but failing a run that waits for it threw, so that run may still read ` +
                `paused or have no history row that says why, and nothing retries it. Cancel it with cancelRun(runId). The ` +
                `failure is in this record's meta.`,
            undefined,
            describeThrownForLog(err),
        );
    }
}

/** The body of {@link AutomationEngine.cancelRun}, moved unedited; that method's docblock is its contract. */
export async function cancelRun(this: Pick<RunResumeHost, 'loadSuspendedRunStrict' | 'logger' | 'forgetSuspendedRun' | 'recordLog'>, runId: string, reason?: string): Promise<boolean> {
    let run: SuspendedRun | null = null;
    try {
        run = await this.loadSuspendedRunStrict(runId);
    } catch (err) {
        // #6299 — same family, same mechanism as `forgetSuspendedRun`
        // above: the driver's uncontrolled text goes to the structured
        // slot so the record stays one physical line.
        //
        // #4632 verdict: DURABILITY — raised from `warn` to `error`. The
        // failed read is silently turned into "no such suspended run"
        // and this method returns `false`, which its own contract
        // documents as idempotent success (already terminal / unknown),
        // so the cancellation is SKIPPED while the call reads clean. The
        // only in-repo caller measures the cost: plugin-approvals'
        // revise-window recall
        // (`packages/plugins/plugin-approvals/src/approval-service.ts`)
        // never reads the boolean at all — it only catches a THROW, and
        // grades that throw `error` with "the run may be stranded"
        // (#4420). A store-read failure produces precisely that stranded
        // run WITHOUT firing that alarm: the request is marked
        // `recalled`, the record lock is released, `resumeError` stays
        // undefined — and the run stays parked in the store, to be
        // re-armed and resumed by the next restart, inside a flow whose
        // approval has already been withdrawn.
        //
        // This is why #6230's verdict must not be copied here.
        // `loadSuspendedRun` is a DECLARED best-effort reader for
        // incidental callers (a gate lookup, a screen fetch), and
        // `resumeInternal` takes the strict form exactly where the
        // difference matters. `cancelRun` has no strict alternative, and
        // its degradation decides a WRITE.
        //
        // THIRD argument (`error(message, error?, meta?)`), `Error` slot
        // deliberately empty (#5575).
        this.logger.error(
            `[automation] cancelRun('${runId}') could not read the durable suspended-run store, so the ` +
                `cancellation was SKIPPED and reported as idempotent success — this call returns false, which ` +
                `its callers read as "no such suspended run". The run is NOT cancelled: if it is parked in the ` +
                `store it stays parked, and the next restart re-arms and resumes it while the caller has ` +
                `already recorded the cancellation. Fix the store failure in this record's meta, then re-issue ` +
                `cancelRun('${runId}').`,
            undefined,
            describeThrownForLog(err),
        );
    }
    if (!run) return false;
    await this.forgetSuspendedRun(run, 'cancelled');
    // [#32284] Cancelled where it waited: everything since its pause is wait.
    const durationMs = Date.now() - run.startTime;
    this.recordLog({
        id: run.runId,
        flowName: run.flowName,
        flowVersion: run.flowVersion,
        status: 'cancelled',
        startedAt: run.startedAt,
        completedAt: new Date().toISOString(),
        durationMs,
        waitMs: waitOfPausedRun(run, durationMs),
        trigger: buildRunTrigger(run.context),
        steps: run.steps,
        error: reason,
    }, run.context);
    return true;
}

/** The body of `ConsumedSuspensionModule#cloneVariablesAtPause`, moved unedited; that method's docblock is its contract. */
export function cloneVariablesAtPause(this: Pick<RunResumeHost, 'logger'>, run: SuspendedRun, runId: string): SuspendedRun['variables'] {
    try {
        return JSON.parse(JSON.stringify(run.variables)) as SuspendedRun['variables'];
    } catch (err) {
        // #6299 family — the thrown text is not ours to shape, so it rides
        // the structured slot and never the message.
        this.logger.warn(
            `[automation] run '${runId}': could not copy the paused variables before resuming, so if this ` +
                `resume strands the run, the suspension an operator restores may carry state this attempt ` +
                `wrote rather than the state at the pause. The run resumes normally either way.`,
            describeThrownForLog(err),
        );
        return run.variables;
    }
}

/** The body of `SubflowBubbleModule#failAncestors`; that method's docblock is its contract. */
export async function failAncestors(
    this: Pick<RunResumeHost, 'loadParkedAncestor' | 'claimFailedAncestor' | 'releaseFailedAncestor' | 'keepUndelivered' | 'evictConsumedSuspension' | 'failSuspendedRun' | 'handFailureUp' | 'consumedSuspensions'>,
    context: AutomationContext | undefined,
    error: string,
    strandedRunId?: string,
    ending?: FailedRunEnding,
): Promise<void> {
    let parentId = (context as Record<string, unknown> | undefined)?.$parentRunId;
    let below = strandedRunId;
    let belowContext = context;
    /** What the run `below` leaves: its own totals, those of every run under it counted in. */
    let left = ending;
    let hops = 0;
    /** The ancestors this walk failed, marked until it is over. */
    const held: string[] = [];
    try {
        while (typeof parentId === 'string' && parentId && hops++ < 32) {
            // Read with `loadSuspendedRun`, once the ancestor has parked.
            // [#14332] The DEGRADING loader, by deliberate choice: this walk runs
            // inside the catch arm that is already handling a run's failure, so it
            // must not throw, and its recorded posture is exactly
            // `loadSuspendedRun`'s — a store failure reads as "no ancestor here"
            // and stops the walk. What changes is only WHICH suspension is read:
            // the shared store's, not this replica's memory of where the parent
            // was last parked. The old `??` chain had #13617's own harm shape —
            // a stale parent failed at a node it had already left, so
            // `forgetSuspendedRun` released the wrong node's pause. The one thing
            // gained beyond that: the bare `.catch(() => null)` swallowed a store
            // failure in total silence, and the loader records it (at `warn`,
            // its declared best-effort level — no new `error` seam here).
            const parent = await this.loadParkedAncestor(parentId, below);
            if (!parent) return;
            if (below !== undefined) {
                // An earlier failure of the run below was taken here, and that
                // run was restored and failed again.
                if (wentPastRun(parent, below, belowContext)) return;
                const failure = { runId: below, error: held.length === 0 ? error : `subflow descendant failed: ${error}`, ...left?.refusal };
                if (await this.handFailureUp(parent, failure, left)) return;
            }
            const claim = await this.claimFailedAncestor(parent);
            if (claim.kind === 'lost') {
                // A cancel, or another process, ended this ancestor and
                // recorded it: the runs above it are that ending's.
                this.evictConsumedSuspension(parent.runId);
                return;
            }
            held.push(parent.runId);
            const failed = below;
            below = parent.runId;
            belowContext = parent.context;
            left = { ...left, summary: totalsWhereItWaited(parent, left?.summary) };
            parentId = (parent.context as Record<string, unknown> | undefined)?.$parentRunId;
            await this.failSuspendedRun(
                parent,
                `subflow descendant failed: ${error}`,
                // [#15222] Earned, not assumed: only a descendant this process
                // actually holds a snapshot for makes the ancestor's own
                // snapshot a promise the restore verb can keep.
                failed !== undefined && this.consumedSuspensions.has(failed) ? failed : undefined,
                claim.kind === 'claimed',
            );
            // Failed although the store did not answer the claim: its pause may still be stored.
            if (claim.kind === 'unavailable' && failed !== undefined) await this.keepUndelivered(failed, parent.runId);
        }
    } finally {
        // The walk failed a run and not the one above it. If that one still
        // waits, or cannot be read, the mark of the run it waits for stays.
        const last: string | undefined = held[held.length - 1];
        if (last !== undefined && typeof parentId === 'string' && parentId) await this.keepUndelivered(last, parentId);
        for (const runId of held) await this.releaseFailedAncestor(runId);
    }
}

/**
 * Seat `run` in the engine's map of parked runs, and answer the entry seated:
 * the map half of {@link persistSuspendedRun}, which a restore parked
 * only-if-absent (`SuspendedRunsModule#parkSuspendedRunIfAbsent`) does too.
 *
 * [#38988] The held entry keeps the log as it stood at the pause
 * (`heldStepLog`): the store copies the run it is handed, the map does not,
 * and other branches of a fan-out go on logging into `run.steps`.
 *
 * Nor does it keep the session that admitted the request the run came from
 * (`admitted-session.ts`, `@objectstack/core`): a stored row cannot, and the
 * request that resumes the run brings its own ({@link resolveDecisionSegmentContext}).
 * Nor the language the leg answered in: the run keeps its own, and so does the
 * screen it waits at (`./answer-language.ts`).
 */
export function seatSuspendedRun(this: Pick<RunResumeHost, 'suspendedRuns'>, run: SuspendedRun): SuspendedRun {
    const held = { ...run, steps: heldStepLog(run.steps), context: asTheRunKeeps(withoutAdmittedSession(run.context)), screen: screenTheRunKeeps(run.screen) };
    this.suspendedRuns.set(held.runId, held);
    return held;
}

/** The body of `SuspendedRunsModule#persistSuspendedRun`; that method's docblock is its contract. */
export async function persistSuspendedRun(this: Pick<RunResumeHost, 'suspendedRuns' | 'store' | 'cacheOnlySuspensions' | 'logger'>, run: SuspendedRun): Promise<void> {
    // [#16129] THE MAP WRITE IS FIRST, and `cacheOnlySuspensions` is written
    // only after the save below settles => for the whole duration of that
    // await this entry is in the map and is NOT yet qualified. A concurrent
    // per-id `loadSuspendedRunStrict` therefore reads a store that
    // truthfully has no row yet, finds no qualifier, and takes
    // `evictConsumedSuspension` on a run being parked RIGHT NOW. Reachable
    // without out-of-band knowledge of the id, because the map write is what
    // publishes it to `listSuspendedRuns`.
    //
    // Bounded, measured, and pinned in
    // `suspended-run-mid-park-eviction-window.test.ts`: the store-first
    // strict load keeps the run resumable once the save lands, and the cost
    // falls entirely on `listSuspendedRuns`, which merely OMITS the run --
    // inside that listing's declared latitude. Do not widen the marking, add
    // a lock, or move the save above this line without reading that pin's
    // header.
    //
    // [#16151] The ONE compound case that ESCAPED those bounds — an evicting
    // read inside the window, and then the save FAILING, leaving the run
    // with neither a durable row nor a map entry — is closed in the catch
    // below, which re-seats this entry. The base window itself is
    // deliberately unchanged: while the save is still in flight a per-id
    // read still evicts, and bound 1 still carries it.
    run = seatSuspendedRun.call(this, run);
    if (this.store) {
        try {
            await this.store.save(run);
            // [#13617] The store now holds this pause, so it — not this map
            // — is the answer for it. Cleared here and not only on the
            // failure path: a re-suspend whose save lands after an earlier
            // one failed must stop being read out of memory.
            this.cacheOnlySuspensions.delete(run.runId);
        } catch (err) {
            // A save can land and still answer an error (a connection lost on
            // the way back). A row at this pause says it did: the store then
            // answers for the run, in every process, and no copy is kept here.
            const landed = await this.store.load(run.runId).catch(() => null);
            if (landed?.nodeId === run.nodeId && landed.correlation === run.correlation) {
                this.cacheOnlySuspensions.delete(run.runId);
                return;
            }
            // [#13617] The store was never given the row, so its "no such
            // run" is silence about this run rather than an answer. This is
            // what lets `loadSuspendedRunStrict` keep serving it from the
            // map — the in-process resumability the message below promises.
            this.cacheOnlySuspensions.add(run.runId);
            // [#16151] RE-SEAT THE MAP ENTRY — the marking above qualifies
            // an entry that may no longer be there. The map write at the
            // top of this method is NOT yet qualified for the whole
            // duration of the await, so a concurrent per-id
            // `loadSuspendedRunStrict` reads a store that truthfully has no
            // row, finds no qualifier, and evicts a run being parked right
            // now. Compound that with THIS save failing and the run was
            // left with neither a durable row nor a map entry:
            // `hasSuspendedRun` answered `false` and `resume` answered
            // `RUN_NOT_FOUND` — the run lost IN-PROCESS, while the record
            // below told the operator it was "kept in memory only" and that
            // they had until the next restart to act.
            //
            // Re-seating restores exactly this method's own write, on the
            // one path where the store refused the row. It cannot resurrect
            // a CONSUMED suspension: consumption goes through
            // `forgetSuspendedRun`, which is reachable only once
            // `loadSuspendedRunStrict` answers for this run, and for the
            // whole of this await it answers `null` for the reason above.
            // Nor can it clobber a NEWER entry: `persistSuspendedRun` is the
            // only writer of this map, and a second park of the same run
            // needs a resume that the same `null` refuses.
            //
            // ⛔ NOT a widening of the cache-only marking, which #16129
            // forbids taking unilaterally because it would weaken #13617's
            // store authority: the marking still happens only after the
            // save has settled, and only when it settled as a FAILURE.
            this.suspendedRuns.set(run.runId, run);
            // #6499 — the cause is the datasource DRIVER's own text, so it
            // goes to the logger's STRUCTURED slot, never spliced into the
            // message; see `forgetSuspendedRun`'s catch below for the full
            // mechanism (#6299) — this seam is its nearest twin, on the
            // same `SuspendedRunStore` driver.
            //
            // #4632 verdict: DURABILITY — the level STAYS `error`, where
            // #4460 put it: the docblock above argues it (#4420 is this
            // exact seam's accident). Third argument per the `Logger`
            // contract (`error(message, error?, meta?)`); the `Error` slot
            // stays empty on purpose (#5575).
            this.logger.error(
                `[automation] failed to persist suspended run '${run.runId}' to the durable store — it is ` +
                    `kept in memory only: this process keeps it resumable, and hasSuspendedRun() and ` +
                    `listSuspendedRuns() both still answer for it — if they do not, this run is already ` +
                    `gone and that is a defect in this engine, not in the store. It will NOT be resumable ` +
                    `after a restart. Fix the store failure in this record's meta.`,
                undefined,
                describeThrownForLog(err),
            );
        }
    }
}

/** The body of `SuspendedRunsModule#forgetSuspendedRun`, moved unedited; that method's docblock is its contract. */
export async function forgetSuspendedRun(
    this: Pick<RunResumeHost, 'suspendedRuns' | 'cacheOnlySuspensions' | 'store' | 'logger' | 'releaseSuspension'>,
    run: SuspendedRun,
    reason: SuspensionReleaseReason,
    /**
     * [#14333] Set only by the resume path, and only when
     * {@link claimAdvance} has ALREADY removed the durable row as its
     * compare-and-set. The unconditional delete below would then be a
     * second round-trip that can only re-delete what is gone — while the
     * rest of this choke point (the cache entry, the cache-only
     * qualifier, and the executor's release notification) is still owed
     * exactly once. Nothing else may pass it: for every other consumption
     * the durable row is still there and this method is what removes it.
     */
    durableRecordAlreadyConsumed = false,
): Promise<void> {
    this.suspendedRuns.delete(run.runId);
    // [#13617] The qualifier goes with the entry it qualifies — this is the
    // one choke point every consumption passes through, so nothing can leave
    // a run marked "the store never took this" after its map entry is gone.
    this.cacheOnlySuspensions.delete(run.runId);
    if (this.store && !durableRecordAlreadyConsumed) {
        try {
            await this.store.delete(run.runId);
        } catch (err) {
            // #6299 — the cause goes to the logger's STRUCTURED slot, never
            // spliced into the message: it is the datasource DRIVER's own
            // failure text, we do not control how many lines it has, and
            // `ObjectLogger.write()` adds exactly one `<ts> <LEVEL>` head
            // per call — so a newline in it turns this ONE record into
            // several physical lines of which only the first is greppable.
            // The family of #5048 / #5575 / #5636 / #5661 / #5737 / #5912 /
            // #6230, and cloud#971's shape.
            //
            // #4632 verdict: DURABILITY — raised from `warn` to `error`, and
            // deliberately NOT a copy of #6230's "the level stays warn". The
            // hot cache is dropped on the line ABOVE the try, and this
            // method is the single choke point every consumption of a
            // suspension passes through (resume / terminal failure /
            // cancel), so on this path the suspension is gone in-process
            // while the durable row SURVIVES. Every caller still reports
            // success — `resume()` returns a successful result, `cancelRun()`
            // returns `true`, `recordLog` writes a terminal record — and the
            // surviving row is read straight back out after the next
            // restart: `rearmSuspendedWaitTimers` lists it and `resume()`
            // rehydrates it through `loadSuspendedRunStrict`'s store read,
            // re-running a continuation that has already run. Nothing
            // retries this delete. That is the shape the durability gate's
            // own vocabulary already grades `error` for the metadata store
            // (`deleteMetaItemFromLoader`, #5259: "the surviving row is read
            // straight back out of storage … so the 'deleted' item reappears
            // and survives every restart"). `check:durability-log-level`
            // cannot see it HERE only because `SuspendedRunStore.delete` is
            // not in its declared callee vocabulary — which is exactly why
            // this level is pinned by a test instead.
            //
            // THIRD argument, per the `Logger` contract
            // (`packages/spec/src/contracts/logger.ts`):
            // `error(message, error?, meta?)`. The `Error` slot is left
            // empty on purpose (#5575) — a raw `Error` there ships its stack
            // trace on every record.
            this.logger.error(
                `[automation] suspended run '${run.runId}' was consumed (${reason}) but could NOT be deleted from ` +
                    `the durable store — the in-memory suspension is already gone while the durable row SURVIVES, ` +
                    `so this run reads as terminal now and as still-suspended after the next restart, where ` +
                    `rearmSuspendedWaitTimers lists it and resume() rehydrates it from the store and re-runs a ` +
                    `continuation that has already run. Nothing retries this delete. Fix the store failure in this ` +
                    `record's meta, then delete the row for '${run.runId}' by hand.`,
                undefined,
                describeThrownForLog(err),
            );
        }
    }
    await this.releaseSuspension(run, reason);
}

/** The body of `SuspendedRunsModule#evictConsumedSuspension`, moved unedited; that method's docblock is its contract. */
export function evictConsumedSuspension(this: Pick<RunResumeHost, 'store' | 'cacheOnlySuspensions' | 'suspendedRuns'>, runId: string): void {
    if (!this.store) return;
    if (this.cacheOnlySuspensions.has(runId)) return;
    this.suspendedRuns.delete(runId);
}

/** The body of {@link AutomationEngine.takeSubflowParentStrand}, moved unedited; that method's docblock is its contract. */
export function takeSubflowParentStrand(this: Pick<RunResumeHost, 'subflowParentStrands'>, childRunId: string): SubflowParentStrand | undefined {
    const found = this.subflowParentStrands.get(childRunId);
    if (found) this.subflowParentStrands.delete(childRunId);
    return found;
}

/** The body of {@link AutomationEngine.resumeInternal}, moved unedited; that method's docblock is its contract. */
export async function resumeInternal(
    this: Pick<RunResumeHost, 'resuming' | 'refuseGatedResume' | 'advancingRuns' | 'readRunOrganization' | 'loadSuspendedRunStrict' | 'logger' | 'resolveResumeTarget' | 'flowChecksumOf' | 'settleUnresumableSuspension' | 'creditChildRun' | 'loadSuspendedRun' | 'resumeInternal' | 'persistSuspendedRun' | 'failSuspendedRun' | 'consumedSuspensions' | 'buildSubflowResumeSignal' | 'refuseInvalidScreenInput' | 'cloneVariablesAtPause' | 'resolveDecisionSegmentContext' | 'resolveSuspensionChainForCancel' | 'getRun' | 'resolveSuspendedNodeType' | 'resolveResumeAuthority' | 'resolveDeclaredResumeAuthority' | 'calledRunStanding' | 'claimMarkedAdvance' | 'releaseAdvance' | 'releaseHandedAdvance' | 'keepUndelivered' | 'evictConsumedSuspension' | 'forgetSuspendedRun' | 'executeNode' | 'traverseNext' | 'recordLog' | 'bubbleToParent' | 'finishRefusedRun' | 'journalConsumedSuspension' | 'failAncestors' | 'renderFlowTerminalMessage' | 'watchLateBranches' | 'askResumeJudges' | 'readNodeExecutors'>,
    runId: string,
    // Never `undefined` past the public door: `resume` normalises an
    // absent caller signal to `{}` (commit 7307191db), and the engine's own
    // continuations (subflow delegation / up-bubble, `map` re-entry)
    // always hand over a built signal. Typed so, the chokepoints below
    // cannot grow a falsy-signal branch again.
    signal: ResumeSignal,
    skipBubble: boolean,
    childSummary?: FlowRunSummary,
    childRefusal?: ChildRunRefusal,
    childReports?: WriteReports,
): Promise<AutomationResult> {
    // Idempotency guard (set synchronously, before any await): reject a
    // concurrent duplicate resume of the same run so side effects can't run
    // twice. A duplicate that arrives *after* this one finishes finds no
    // suspended run and returns the "no suspended run" error below.
    // [#38876] The one wait before it: the late-branch watch holds the gate
    // while it reads whether the run is still at the pause it watched, and a
    // run it leaves alone must not have this resume refused on its account —
    // nobody retries it. The loop ends in the same tick as the check below.
    while (this.resuming.isUndecided(runId)) await this.resuming.whenDecided(runId);
    if (this.resuming.has(runId)) {
        return { success: false, code: 'RESUME_IN_PROGRESS', error: `Run '${runId}' is already being resumed` };
    }
    this.resuming.add(runId);
    /** The run this frame resumed in its own stead, held until this frame is done with its result. Unset when that resume never ran: then its mark is another frame's. */
    let delegatedRunId: string | undefined;
    /** Set while that run has ended and this one has not taken its result: this run's pause is not claimed yet. */
    let undelivered = false;
    try {
        // Hot path: suspended in this process. Cold path: rehydrate from the
        // durable store (e.g. the process restarted since the pause, ADR-0019).
        //
        // Strict load: a store that cannot be READ must not report as
        // "no such run" (#4420). A caller that already persisted a decision
        // needs "retry when the store is back" to be distinguishable from
        // "this run is gone for good" — same failure, opposite remedy.
        let run: SuspendedRun | null;
        try {
            run = await this.loadSuspendedRunStrict(runId);
        } catch (err) {
            const message = (err as Error).message;
            // #5912 — the LOG record's cause goes to `meta`, never into the
            // message. `message` is the datasource DRIVER's own failure text
            // and we do not control how many lines it has;
            // `ObjectLogger.write()` adds one `<ts> <LEVEL>` head per call, so
            // a newline in it turns this ONE record into several physical
            // lines of which only the first is greppable — the family of
            // #5048 / #5575 / #5636 / #5661 / #5737, and cloud#971's shape.
            //
            // Third argument, per the `Logger` contract
            // (`packages/spec/src/contracts/logger.ts`)
            // `error(message, error?, meta?)`. NOT the second: that is the
            // `Error` slot and a raw error there ships its whole stack on
            // every record (#5575). `runId` stays in the message — it is the
            // caller's own handle, the same call the family's other seams
            // make for their ids, not the foreign text this fix is about.
            //
            // Level stays `error`: the run is on disk and the resume did not
            // land, which is #4632's durability degradation exactly.
            this.logger.error(
                `[automation] durable suspended-run store unreachable while resuming '${runId}' — the suspension was ` +
                    `NOT consumed, so the run stays parked and this resume can be retried verbatim once the store is ` +
                    `reachable; the caller was told the same via the STORE_UNAVAILABLE result. The store's own failure ` +
                    `is in this record's meta.`,
                undefined,
                describeThrownForLog(err),
            );
            // The RESULT envelope keeps the cause spliced in, verbatim and
            // deliberately (#5636 made the same call for `degradedReason`):
            // this is a structured return value a caller reads as a whole —
            // over REST it is a JSON string field, never split on newlines —
            // and PR #5911 already made wait-node put it into `meta` intact.
            return {
                success: false,
                code: 'STORE_UNAVAILABLE',
                error: `Durable suspended-run store unreachable for run '${runId}' — retry once the store is available: ${message}`,
            };
        }
        if (!run) {
            const missing: AutomationResult = { success: false, code: 'RUN_NOT_FOUND', error: `No suspended run '${runId}'` };
            foundNoSuspension.add(missing);
            return missing;
        }
        if (gateToAsk.delete(signal) && LINKED_PAUSE.test(run.correlation ?? '')) {
            const gated = await this.refuseGatedResume(runId, signal);
            if (gated && !('continueWith' in gated)) return gated;
        }
        const refused = await refuseTakenPause.call(this, run, signal);
        if (refused && 'continueWith' in refused) {
            setAside(signal);
            signal = refused.continueWith;
        } else if (refused) return refused;
        // The rest of the run, and every write it makes, goes on in the
        // record-change chain the run was started in.
        adoptRunRecordChangeChain(run.context);
        // [#8684] The two NEVER-DISPATCHED exits, classified HERE rather than
        // guessed at the transport. Both mean the suspension is real but can
        // never continue — the flow it belongs to is no longer registered, or
        // the node it parked on was edited away underneath it. Nothing ran,
        // so neither is a business rejection: they are the same terminal
        // "this pause is gone for good" class as a missing suspension, and a
        // transport answers all three **404**.
        //
        // Code-less until now, which is what forced the route to either
        // answer them 200 (the defect this card is about) or sniff the result
        // for `summary`/`durationMs` to tell them from a run that ran and
        // failed — the tolerant-consumer shape PD #12 forbids. The producer
        // is the only component that knows, so it says so.
        //
        // Deliberately the EXISTING `RUN_NOT_FOUND` rather than a new code:
        // the remedy is identical (this run is finished; start a new one),
        // the consumer branches on the 404 STATUS and not on the code
        // (objectui's `interpretFlowResponse`), and `error` below still names
        // which of the three causes it was, verbatim on the wire. A distinct
        // code would be vocabulary nothing reads — add one the day a caller
        // needs to branch on the difference.
        //
        // [#23963] And the verdict is carried onto the RUN, not only onto
        // the answer: both exits go through
        // {@link settleUnresumableSuspension}, which moves the parked row to
        // `failed` with this same text in `error`. Answering "gone for
        // good" while the row kept `status: 'paused'` left it resumable on
        // every surface that reads the row, and outside retention, whose
        // scope is terminal statuses only.
        //
        // [#26477] The classification itself is {@link resolveResumeTarget},
        // shared with the read-only probe a caller asks BEFORE it writes
        // anything of its own, so the two cannot disagree.
        //
        // [#28405] …and it answers the body the run STARTED on, so a flow
        // republished while the run waited — its parked node renamed or not —
        // no longer moves the run onto the new definition or ends it. Reading
        // that body back can touch the metadata history, and a history that
        // cannot be read answers what an unreadable suspended-run store
        // answers above: the run stays parked and the caller may retry. An
        // outage is "unknown", never "not stored", so it must not fall
        // through to the armed definition.
        let target: Awaited<ReturnType<RunResumeHost['resolveResumeTarget']>>;
        try {
            target = await this.resolveResumeTarget(runId, run);
        } catch (err) {
            this.logger.error(
                `[automation] the metadata history was unreachable while recovering the definition run '${runId}' ` +
                    `started on — the suspension was NOT consumed, so the run stays parked and this resume can be ` +
                    `retried verbatim once the store is reachable. The store's own failure is in this record's meta.`,
                undefined,
                describeThrownForLog(err),
            );
            return {
                success: false,
                code: 'STORE_UNAVAILABLE',
                error:
                    `The definition run '${runId}' started on could not be read from the metadata history — retry ` +
                    `once the store is available: ${(err as Error)?.message ?? String(err)}`,
            };
        }
        if ('cause' in target) {
            const refusal = await this.settleUnresumableSuspension(run, target.cause);
            // Failed for good, and resumed by its own id: no frame above fails
            // the runs that wait for this one.
            if (!settledAsFailed.has(refusal)) return refusal;
            // No step read the answer. A caller that goes on past this run is told so.
            setAside(signal);
            // Nothing ran, so the run above goes on, where it does, as the
            // segment this resume would have run: closed when that is not known.
            const context = await this.resolveDecisionSegmentContext(run, signal).catch(() => undefined);
            if (!skipBubble) await failRunsAbove.call(this, run, target.cause, { context, stored: run.context, summary: summarizeRun(run.steps) });
            return context ? withChildEndingContext(refusal, context) : refusal;
        }
        const { flow, node } = target;
        if (target.unrecovered !== undefined) {
            // [#28405, ADR-0146 D9 item 4 as decided on the card] The pinned
            // body is gone everywhere — not armed, not in the metadata history,
            // not registered by this process (a code package upgraded under the
            // run). The run continues on the armed definition, whose node still
            // exists, and says so: never silently.
            this.logger.warn(
                `[automation] run '${runId}' started on flow '${run.flowName}' version ${run.flowVersion ?? '(none)'} ` +
                    `(checksum ${target.unrecovered}), which can no longer be recovered — it is not the armed ` +
                    `definition, not in the metadata history and not registered by this process. The run resumes on ` +
                    `the armed definition (version ${flow.version}), where its node '${run.nodeId}' still exists.`,
            );
        }

        // #4354 — up-bubble: the child that just finished did work this run
        // is accountable for. Credit it to the step that suspended awaiting
        // it, before traversal appends anything further.
        this.creditChildRun(run.steps, run.nodeId, childSummary, childReports);

        // [#18714] The refusal this run must end on instead of continuing
        // past its `subflow` / `map` node, if any. Seeded from the UP-BUBBLE
        // leg (the child's own frame drove this resume and already knows),
        // and set below by the DELEGATED leg (this frame drives the child
        // and reads its answer). Both legs hand it to the ONE throw site
        // inside the traversal `try` further down, so a refusal leaves this
        // method through the same `finishRefusedRun` chokepoint every other
        // producer uses — see `ChildRunRefusal`.
        let pendingChildRefusal: ChildRunRefusal | undefined = childRefusal;
        /** Set when the called run ended and left no result: what the caller sent is not taken for one. */
        let calledRunGaveNothing = false;

        // ── Subflow delegation (nested pause): this run is paused at a
        // `subflow` node whose child run itself suspended. The caller's
        // signal is meant for the node the CHILD paused on (its screen /
        // approval / wait), so forward it down. The child resumes with
        // bubbling off — when it completes, *this* invocation continues the
        // parent from the subflow node with the child's output, using the
        // same mapping as the synchronous path.
        if (typeof run.correlation === 'string' && run.correlation.startsWith('subflow:')) {
            const childRunId = run.correlation.slice('subflow:'.length);
            // Capture the child's row BEFORE resuming consumes it — the
            // output-variable mapping rides on the child's context.
            const childRun = await this.loadSuspendedRun(childRunId);
            if (childRun) {
                delegatedRunId = childRunId;
                // The pause the signal names is this run's own, not the called run's.
                const { correlation: _answered, ...handedDown } = signal;
                const childRes = await this.resumeInternal(childRunId, handedDown, true);
                if (childRes.status === 'paused') {
                    // Child paused again (e.g. the next screen of a wizard).
                    // This run stays suspended, and its row is not written:
                    // a frame stores a pause only after it took one. A
                    // re-fetch reads the child's screen (getSuspendedScreen).
                    return {
                        success: true,
                        status: 'paused',
                        runId,
                        durationMs: Date.now() - run.startTime,
                        screen: childRes.screen,
                        // THIS run's flow, not the child's: the caller
                        // addressed this run id and its runner names the
                        // flow it launched. The child only lends a screen.
                        flowLabel: flow.label,
                    };
                }
                // [#14379] A child REFUSAL is not a child failure. The
                // codes in {@link RETRYABLE_RESUME_REFUSAL_CODES} are this
                // method's own answers for a resume that never ran: the
                // child's screen contract is checked BEFORE
                // `forgetSuspendedRun` precisely so "a rejected bag leaves
                // the pause live and the legitimate submission still lands"
                // (#4477), so the child is parked exactly where it was.
                //
                // Reading those as a terminal failure consumed the PARENT's
                // pause over a mistyped form field — and the screen-flow
                // path is where a caller holds ONE stable run id, the
                // parent's, and posts every wizard step to it. The run was
                // gone, the still-paused child orphaned with nothing left
                // to bubble into, the caller told `400 FLOW_FAILED` ("it
                // ran and was rejected") for something that never ran, and
                // their corrected retry on that same id answered
                // `RUN_NOT_FOUND`.
                //
                // The child's envelope is answered VERBATIM but for the
                // parent's `durationMs`, and for the run id in the refusal of
                // an answer to another screen: the caller reads its own.
                // Propagating the `code` is half the fix: a code-less
                // envelope is exactly what forced the transport onto
                // `400 FLOW_FAILED`, and leaving both pauses alive while still answering one repairs the state and
                // leaves the caller equally misled. The child's `error` is
                // the actionable half — `Screen field "kind" is required` —
                // where the failure text below names neither the problem
                // nor anything a caller can act on. Nothing else moves:
                // neither pause is consumed, and the parent's surfaced
                // screen needs no refresh because the child did not
                // advance.
                if (!childRes.success && isRetryableResumeRefusal(childRes.code)) {
                    delegatedRunId = undefined;
                    return Object.assign(namedForCaller(runId, childRes), { durationMs: Date.now() - run.startTime });
                }
                // Ended before it went on, with the runs that wait on it, by a
                // node type that judges it: this run has not failed.
                if (wasEndedByJudge(childRes)) {
                    delegatedRunId = undefined;
                    return endedWithCalledRun(childRes, Date.now() - run.startTime);
                }
                // Gone between the read above and the called run's own: another
                // resume took it, and it is going on or has just ended. Not
                // this run's end, and a read of the run tells which.
                if (foundNoSuspension.has(childRes)) {
                    delegatedRunId = undefined;
                    return {
                        success: false,
                        code: 'RESUME_IN_PROGRESS',
                        error:
                            `Run '${runId}' is waiting on run '${childRunId}', which another resume has just taken — ` +
                            `nothing was changed. That resume carries run '${childRunId}' on. Read the run again before resuming it`,
                        durationMs: Date.now() - run.startTime,
                    };
                }
                // A called run that failed where it waited answers no totals.
                // With its flow gone nothing ran now, so they are those of the
                // steps before its pause.
                const childTotals = childRes.summary ?? totalsWhereFailed.get(childRes) ?? summarizeRun(childRun.steps);
                // The called run failed. A step that takes a failure
                // (./child-run-failure.ts) fails in this run, which goes on
                // from it below. A run this resume could not judge has not failed.
                const failureTaken = !childRes.success
                    && takesChildRunFailure(flow, node)
                    && (childRes.code !== 'RUN_NOT_FOUND' || settledAsFailed.has(childRes));
                if (!childRes.success && !failureTaken) {
                    const error = `subflow run '${childRunId}' (${childRun.flowName}) failed: ${childRes.error ?? 'unknown error'}`;
                    const summary = totalsWhereItWaited(run, childTotals);
                    // [#15222] This frame consumes its OWN pause here, and
                    // before this card journalled nothing for it — so a
                    // child that stranded left a repairable leaf under an
                    // ancestor no verb could reach. Journalled exactly when
                    // the child is repairable, asked of the journal rather
                    // than of the child's `status`: a child that itself
                    // cascade-failed from a deeper strand carries no status
                    // word at all (see the return below) and is repairable
                    // all the same, which is what makes a chain deeper than
                    // two levels re-armable by induction.
                    //
                    // ⛔ And the envelope below is UNCHANGED — no status is
                    // stamped on it. `'stranded'` belongs to the run that
                    // consumed its own pause and then threw downstream;
                    // stamping it here would tell an operator to retry a
                    // recovery that cannot succeed, because nothing re-arms
                    // this run by resuming it. What reaches this run is
                    // {@link restoreConsumedSuspension}, through the
                    // journal one line up.
                    //
                    // Claimed under this run's mark first, as a resume that goes
                    // on claims it: until this frame is done, the run that waits
                    // for this one reads it as going on, never as ended without
                    // a result. `lost`: a cancel, or another process, ended this
                    // run and recorded it, so nothing is recorded over that, and
                    // the runs above are that ending's. A claim the store did not
                    // answer still fails the run, which has no child to resume.
                    const claim = await this.claimMarkedAdvance(run);
                    if (claim.kind === 'lost') this.evictConsumedSuspension(runId);
                    else {
                        try {
                            await this.failSuspendedRun(
                                run,
                                error,
                                this.consumedSuspensions.has(childRunId) ? childRunId : undefined,
                                claim.kind === 'claimed',
                            );
                        } finally {
                            // Resumed by its own id: no frame above fails the
                            // runs that wait for this one.
                            if (!skipBubble) {
                                await failRunsAbove.call(this, run, error, {
                                    context: childEndingContextOf(childRes),
                                    stored: run.context,
                                    summary,
                                    refusal: carriedRefusalOfResult(childRes),
                                });
                            }
                        }
                    }
                    // #27743 — the child's refusal, carried beside the
                    // re-worded `error` exactly as the synchronous `subflow`
                    // arm carries it (`inner-refusal.ts`): this is the leg a
                    // caller holding the PARENT's run id takes, and without it
                    // a refusal met after the child's pause reached that
                    // caller as text only. `{}` for a child that met none.
                    const failed: AutomationResult = {
                        success: false,
                        error,
                        durationMs: Date.now() - run.startTime,
                        flowLabel: flow.label,
                        ...carriedRefusalOfResult(childRes),
                    };
                    totalsWhereFailed.set(failed, summary);
                    // Handed on only when known: a frame above bounds by it, and
                    // closes when there is none.
                    const endedOn = childEndingContextOf(childRes);
                    return endedOn ? withChildEndingContext(failed, endedOn) : failed;
                }
                // [#18714] DELEGATED-LEG REFUSAL. The child ran to a
                // refusing terminal — an `end` declaring
                // `outcome: 'refused'`, or a node of its own whose child
                // refused — and answered `{ success: true, status:
                // 'refused' }`, because *a refusal is a successful
                // evaluation that says no*. The branch set above tests only
                // `paused` and `!success`, so until this arm existed a
                // refused child was neither and fell straight through the
                // ordinary success exit below: measured, the parent
                // returned `{ success: true, successMessage: … }`, its run
                // row recorded `completed`, and the node downstream of the
                // `subflow` RAN. That is the identical fail-open shape
                // #18110 / #18555 closed on the synchronous leg, still open
                // on the leg 「the one a screen flow actually takes」.
                //
                // ⛔ NOT folded into the `!childRes.success` arm above. That
                // arm calls `failSuspendedRun` and records the parent
                // `failed`; a refusal is not a failure — it must not be
                // routable by a `fault` edge, must not consume retry budget
                // and must not be counted in `nodes[].failures`, all of
                // which the failure arm would confer. The parent's terminal
                // row must read `refused`, the same word the child's does.
                //
                // Recorded, ⛔ not thrown here. The pause is not consumed
                // yet — `claimAdvance` / `forgetSuspendedRun` are still
                // below — and a refusal that unwound from this position
                // would leave the parent's own suspension live while its
                // run row said terminal. The throw site inside the
                // traversal `try` is past the consumption, which is why
                // both legs converge there.
                //
                // The mapping below still runs, deliberately: the child's
                // declared outputs really were produced and the nodes
                // before its refusal really ran, so the parent's answer
                // must not depend on HOW the child ended — the same call
                // the synchronous `subflow` arm makes when it returns the
                // success envelope PLUS `refuse`.
                if (childRes.status === 'refused') {
                    pendingChildRefusal = { message: childRes.refusalMessage };
                }
                // Child completed — continue below with its output as the
                // resume signal (replaces the caller's signal, which the
                // child already consumed).
                // [ADR-0090 D10] Carrying the delegation the child's ending segment ran as, as its frame handed it back.
                undelivered = true;
                const answeredIn = signal.locale;
                signal = carryResumedChildEnding(
                    failureTaken
                        ? childRunFailedSignal(run.nodeId, { runId: childRunId, error: childRes.error ?? 'unknown error', ...carriedRefusalOfResult(childRes) })
                        : this.buildSubflowResumeSignal(childRun.context, childRes.output),
                    childRes,
                    childRun.context,
                );
                // The same person still waits for the answer.
                if (answeredIn !== undefined) signal.locale = answeredIn;
                // #4354 — down-delegation is the other way a child's work
                // lands under a parent step written at suspend time.
                // #33019 — and its drop events and refused records, onto the same step.
                this.creditChildRun(run.steps, run.nodeId, failureTaken ? totalsOfFailedRun(childTotals) : childRes.summary, childRes);
            } else if (isEngineBuilt(signal) && childRunFailureOf(signal, run.nodeId)) {
                // The called run failed after its pause, and its failure is handed
                // to this step below (./child-run-failure.ts).
            } else if (carriesSubflowChildOutput(signal)) {
                // The engine-built UP-BUBBLE — the HEALTHY path, and the
                // one this `else` used to describe as a degradation. The
                // child COMPLETED and `bubbleToParent` resumed this run
                // with the child's mapped output, so the miss above is the
                // SUSPENSION lookup missing (a completed run has no
                // suspension), not the child having disappeared, and the
                // parent continues *with* the child's output — which is
                // what the old sentence denied outright.
                //
                // `debug`, for the same reason as the lost-advance-claim
                // record further down: an ordinary outcome logged at `warn`
                // on every healthy subflow completion is the cry-wolf
                // shape — the operator who reads "child run is gone" on
                // each one stops reading the line, and the one time it
                // means what it says is the time it is ignored. Nothing
                // else moves: this branch continues the parent exactly as
                // before, and the degraded branch below keeps its text and
                // its level.
                this.logger.debug(
                    `[automation] run '${runId}' continues from subflow node '${run.nodeId}' with the output of ` +
                        `completed child run '${childRunId}' — carried on the engine-built up-bubble signal ` +
                        `(the child's suspension is consumed, which is why it is not loadable here).`,
                );
            } else {
                // Nothing suspended under the child id AND no carried output.
                // A called run that is still going on, or whose end is not
                // known, keeps this run waiting.
                // The result it handed over before is taken again. A
                // caller's signal that names what no caller may set is left
                // as it is, and refused below.
                const kept = keptResultSignal(run, whoResumes(signal));
                if (kept) {
                    if (setsNothingReserved(signal, run.nodeId)) {
                        setAside(signal);
                        signal = kept;
                    }
                } else {
                    const waiting = await refuseUnendedCalledRun.call(this, run, childRunId);
                    if (waiting) return { ...waiting, durationMs: Date.now() - run.startTime };
                    // The run still shows the screen the call first paused at.
                    const other = refuseOtherScreen(runId, run, signal);
                    if (other) return Object.assign(other, { durationMs: Date.now() - run.startTime });
                    // The genuinely degraded case, and the only one the
                    // sentence below was ever true of: the child has ended and
                    // left no output to carry, so this run really does continue
                    // without it. #4632 verdict: FUNCTIONAL — stays `warn`.
                    calledRunGaveNothing = true;
                    this.logger.warn(
                        `[automation] run '${runId}' is paused at subflow node '${run.nodeId}' but child run '${childRunId}' ` +
                            `is gone — continuing without child output`,
                    );
                }
            }
        }

        // The SCREEN contract (#4477). A run parked on a `screen` node
        // declared exactly which keys it collects and which are required;
        // until this ran, `resume` folded any bag at all straight into the
        // variables, so a caller that skipped the dialog bypassed every
        // `required` the author wrote. Checked here — beside the engine's
        // other resume refusals and BEFORE the suspension is consumed — so
        // a rejected bag leaves the pause live and the legitimate
        // submission still lands.
        //
        // Asked FIRST, before the screen contract below reads the submitted
        // values: no signal key with a reserved segment
        // (`./scope-key-segments.ts`) reaches anything, a `visibleWhen`
        // evaluated over the bag included. Refused here, the pause stays
        // live, exactly as for the refusals below.
        const reservedKeys = reservedResumeSignalKeys(signal);
        if (reservedKeys.length) {
            // The keys are the CALLER's (nothing constrains them against
            // newlines), so they ride the structured slot, never the log
            // message. FUNCTIONAL — `warn`, like the refusals below.
            this.logger.warn(
                `[automation] refused resume of run '${runId}': the signal names a variable key with a reserved ` +
                    `segment — the refused keys are in this record's meta.`,
                { rejected: reservedKeys },
            );
            return {
                success: false,
                code: 'INVALID_SIGNAL',
                error: `${RESERVED_VARIABLE_KEY_REFUSAL} Refused key(s): ${reservedKeys.join(', ')}. Nothing was applied.`,
            };
        }
        // A named branch must be one the parked node has. Refused here, before
        // the suspension is consumed, so no node runs and the run stays parked.
        // A `map` re-runs its node and follows no branch, so none is asked of it.
        const reentersMap = typeof run.correlation === 'string' && run.correlation.startsWith('map:');
        const branches = signal.branchLabel && !reentersMap ? branchesNotNaming(flow, node, signal.branchLabel) : undefined;
        if (branches) {
            // Both the named label and the edge labels are free text, so they
            // ride the structured slot, never the log message.
            this.logger.warn(
                `[automation] refused resume of run '${runId}': no out-edge of node '${node.id}' carries the branch it ` +
                    `names — the named label and the node's own are in this record's meta.`,
                { branchLabel: signal.branchLabel, branches },
            );
            return {
                success: false,
                code: 'INVALID_SIGNAL',
                error:
                    `Resume names branch '${signal.branchLabel}', which node '${node.id}' does not have (its branches: ` +
                    `${branches.map((l) => `'${l}'`).join(', ')}). Nothing was applied.`,
            };
        }
        const screenRefusal = this.refuseInvalidScreenInput(run, runId, signal);
        if (screenRefusal) return screenRefusal;

        // Restore the variable context and fold the signal in — the ONE
        // place a resume signal reaches the variable map. Runs BEFORE the
        // suspension is consumed, so a rejected signal changes nothing:
        // the pause stays live and the legitimate continuation still lands.
        let variables = new Map<string, unknown>(Object.entries(run.variables));
        const rejected = applyResumeSignal(variables, signal, run.nodeId);
        if (rejected.length) {
            // #6654 — the rejected names are the CALLER's resume-signal
            // keys (nothing constrains them against newlines), so they
            // ride the structured slot, never the message; see
            // `forgetSuspendedRun`'s catch for the full mechanism (#6299).
            // The returned INVALID_SIGNAL envelope below is caller-facing
            // refusal text, not a log record — it keeps naming the
            // variables (the envelope class is ruled elsewhere).
            // #4632: FUNCTIONAL — stays `warn`.
            this.logger.warn(
                `[automation] refused resume of run '${runId}': signal writes engine-internal ` +
                    `variable(s) — the rejected names are in this record's meta.`,
                { rejected },
            );
            return {
                success: false,
                code: 'INVALID_SIGNAL',
                error:
                    `Resume signal may not set engine-internal variables (${rejected.join(', ')}) — ` +
                    `names starting with '$' (or containing '.$') are reserved by the flow engine`,
            };
        }
        // The called run ended and gave no result: nobody gives a result, a
        // value or a branch in its place, and an earlier call's result does not
        // stand for it. After the checks above, so what they refuse is refused.
        if (calledRunGaveNothing) {
            setAside(signal);
            signal = whoResumes(signal);
            variables = new Map(Object.entries(run.variables));
            clearCallResult(variables, flow, node);
        } else {
            // The caller supplies only what this step asks for, in data and in
            // route, and only values its door lets it name. Before the pause
            // is consumed, so a refused resume leaves the run parked.
            const unasked = refuseUnaskedSupply(this.logger, run, flow, node, signal)
                // A timed wait ends when its time comes.
                ?? await refuseEarlyWaitEnd(this.logger, run, node, signal);
            if (unasked) return unasked;
            await admitSuppliedValues(run, flow, signal);
        }

        // [#13909] How long the step log was AT THE PAUSE, read before
        // anything downstream runs. `steps` below is the SAME array
        // `traverseNext` appends to, so by the time the catch arm builds a
        // restore snapshot the pause's own step log is no longer
        // recoverable from it — this integer is what trims it back. One
        // `int` on every resume and nothing else: the snapshot itself is
        // built only on the failure path.
        //
        // ⛔ Deliberately NOT a change to the ordering. The consumption
        // below still precedes the traversal, `forgetSuspendedRun` is
        // untouched, and `hasSuspendedRun` still answers false for the
        // whole traversal window (pinned in
        // `consumed-suspension-restore.test.ts`). That order is RULED,
        // not inherited: #13937 shape 4 (maintainer 2026-09-01) keeps it
        // for exactly-once across a crash, excludes the flip (shape 2)
        // unless a durable claim/lease lands with it, and excludes
        // consume-then-re-arm (shape 3) outright. The exit from the state
        // it leaves behind is `restoreConsumedSuspension`, and the state
        // itself is named on the result (`status: 'stranded'`, below).
        const stepCountAtPause = run.steps.length;
        // [#15660] …and the variables AT THE PAUSE, for the same reason and
        // at the same moment, because `run.steps.length` is not the only
        // thing the failed attempt can move under the journal.
        //
        // `journalConsumedSuspension` promises its snapshot VERBATIM — "the
        // state at the pause, not the state the failed attempt was working
        // from" — and delivered that only for the TOP-LEVEL keys. The scope
        // the downstream nodes run against is built one line below as
        // `new Map(Object.entries(run.variables))`, which copies the keys
        // and SHARES every value object. A node that holds state in the
        // scope and updates it in place — `map` keeps `<nodeId>.$mapState`
        // and is, by a re-derived census, the only executor that does —
        // therefore writes straight through into the object the journal
        // later hands an operator as the pause.
        //
        // Measured, not read (`consumed-suspension-snapshot-aliasing.test.ts`):
        // the durable row held `started: 1` at the pause and the restore put
        // back `started: 99`. ⛔ And the two placements the card proposed
        // are both refuted by that same measurement:
        //   - "deep copy at SNAPSHOT time" — `InMemorySuspendedRunStore`
        //     already JSON round-trips on save AND load, so this run's
        //     variables ARE a private deep copy before a single downstream
        //     node runs. It reproduces anyway: the aliasing that carries the
        //     mutation is minted HERE, on the resume, not at the suspend.
        //   - "copy at RESTORE time" — the mutation lands before the node
        //     throws, so the journal is already corrupt when it is written;
        //     anything copied at or after that point copies the corruption.
        // The copy has to be taken before the failed attempt runs, which is
        // this line.
        //
        // Cost, measured rather than assumed (the card flagged it NOT
        // MEASURED): 5.8 µs for a typical scope, and one suspend+resume
        // round trip against a configured store already performs FOUR full
        // clones of this same payload (save ×1, load ×2, recordTerminal ×1),
        // so this is a fifth on a path whose production cost is a durable
        // round trip. ⛔ Deliberately NOT the JSON clone the journal's own
        // docblock ruled out: that objection was that it would run INSIDE a
        // catch arm already handling a failure, where a circular value would
        // throw the operator's repair away. Here it is on the happy path,
        // where a throw is just a value we decline to copy.
        const variablesAtPause = this.cloneVariablesAtPause(run, runId);
        const handedOver = handedOverBy(run, signal);

        // Ruling A on `FlowSchema.runAs`: who runs the nodes after this
        // pause — the decider, when the owning service's signal names one
        // (with their own grants on a `runAs:'user'` run, as the attribution
        // user of a still-elevated `runAs:'system'` run); otherwise the
        // identity the run paused with.
        // Resolved BEFORE the claim, so nothing here can run after the
        // suspension is consumed and leave it consumed with no continuation;
        // the persisted `run.context` is left as it was, and the repair
        // journal therefore still snapshots the pause exactly as it parked.
        const resolvedContext = await this.resolveDecisionSegmentContext(
            { ...run, context: withResumeSuppliers(markResumed(run.context), run, signal, run.flowChecksum !== undefined && target.unrecovered === undefined && writesAreShown(flow, this.readNodeExecutors()) ? flow : undefined) },
            signal,
        );
        let segmentContext = resolvedContext;

        // [ADR-0162 Execution item 7] A run parked before the engine stamped
        // root runs carries no stamp: it gets its root run and its record run
        // here, derived in one walk of its links to its parents, so every node
        // of this segment and every child it starts reads them (an approval
        // step that opens here records them). BEFORE the claim, for the reason
        // the segment context above is: a parent the store cannot read refuses
        // this resume without consuming anything, and the identical resume can
        // be retried. A chain that cannot be read whole (a parent that is no
        // longer parked) is not a reason to stop the run: it continues stamped
        // `null` (so it is not walked again), said once here, and each reader
        // decides what a run with none means (an approval step opens its
        // request with none recorded).
        if (!isRunLinkStamped(segmentContext)) {
            let derivation: RunLinkDerivation;
            try {
                derivation = await deriveRunLinks(run, (parentId) => this.loadSuspendedRunStrict(parentId));
            } catch (err) {
                const message = (err as Error).message;
                // The same durability reading, the same envelope, as the
                // strict load of the run itself at the top of this function.
                this.logger.error(
                    `[automation] durable suspended-run store unreachable while reading the parent runs of '${runId}' ` +
                        `to derive its root run — the suspension was NOT consumed, so the run stays parked and this ` +
                        `resume can be retried verbatim once the store is reachable; the caller was told the same via ` +
                        `the STORE_UNAVAILABLE result. The store's own failure is in this record's meta.`,
                    undefined,
                    describeThrownForLog(err),
                );
                return {
                    success: false,
                    code: 'STORE_UNAVAILABLE',
                    error: `Durable suspended-run store unreachable for a parent of run '${runId}' — retry once the store is available: ${message}`,
                };
            }
            if (derivation.kind === 'derived') {
                segmentContext = {
                    ...segmentContext,
                    [ROOT_RUN_CONTEXT_KEY]: derivation.rootRun,
                    [RECORD_RUN_CONTEXT_KEY]: derivation.recordRun,
                } as AutomationContext;
            } else {
                segmentContext = { ...segmentContext, [ROOT_RUN_CONTEXT_KEY]: null, [RECORD_RUN_CONTEXT_KEY]: null } as AutomationContext;
                // FUNCTIONAL, so `warn`: nothing the run claims to persist is
                // lost, and the reader that needs a root run says so itself.
                this.logger.warn(
                    `[automation] run '${runId}' was parked before runs recorded their root run, and its root run ` +
                        `could not be derived because ${derivation.reason}; it continues with no root run, and a request ` +
                        `an approval step of it opens records none.`,
                );
            }
        }

        // Whether the run goes on at all: the one place every door asks, whatever
        // resumes it and whatever it is parked at. Before the claim, for the
        // reason above: a refusal consumes nothing.
        const judged = await this.askResumeJudges(run, node.type, segmentContext, signal);
        if ('refused' in judged) return judged.refused;
        run = judged.run;
        segmentContext = judged.context;

        // Consume the suspension *before* running downstream work — a run
        // resumes exactly once per pause, and a duplicate resume after a
        // partial restart must not double-run side effects. (Folding the
        // signal above is pure in-memory work, not downstream work.)
        // This is also where the paused node learns its pause is over and
        // disarms what it armed on entry (#5512) — see forgetSuspendedRun.
        //
        // [#14333] And the consumption is now a CLAIM, not an assertion.
        // `resuming` above answered "is this process already resuming it";
        // this answers "did any process get here first", against the shared
        // store, atomically. Placed exactly where the unconditional consume
        // was: every refusal above it still refuses without consuming, and
        // the ordering #13937 ruled to keep is untouched.
        const claim = await this.claimMarkedAdvance(run);
        if (claim.kind === 'lost') {
            // An ORDINARY outcome, not a degradation: this is the guard
            // doing its job, and the caller is told in the result. `debug`
            // rather than `warn` for exactly that reason — a losing racer
            // per approval on a busy any-of level would otherwise be a
            // steady `warn` stream describing correct behaviour.
            this.logger.debug(
                `[automation] resume of run '${runId}' lost the advance claim at node '${run.nodeId}' — ` +
                    `another replica consumed this suspension first; nothing was dispatched here.`,
            );
            // The SAME code the in-process guard answers, deliberately: the
            // observation differs (another process, not this one) but the
            // remedy is identical — a concurrent resume already has this
            // run, the caller's own recorded outcome stands, and nothing
            // here should be retried. `plugin-approvals` already branches
            // on it that way (`resumeRecordedOutcome`), and the transport
            // already maps it to 409. A distinct code would be vocabulary
            // nothing reads — add one the day a caller needs the
            // difference.
            // [#15832] The store's compare-and-set ANSWERED: no row is parked
            // where this replica read it. Whatever snapshot this process
            // still holds for the run is stale by construction — it names a
            // node the run has left — so it stops being published by the two
            // listings. ⛔ NOT `forgetSuspendedRun`: nothing was consumed
            // here, and firing that choke point would tear the pause down a
            // second time in this process on top of the winner's own.
            this.evictConsumedSuspension(runId);
            return {
                success: false,
                code: 'RESUME_IN_PROGRESS',
                error:
                    `Run '${runId}' is already being resumed — another replica consumed its suspension ` +
                    `at node '${run.nodeId}' first`,
            };
        }
        if (claim.kind === 'unavailable') {
            // Same envelope, same reason as the strict load's failure
            // above: existence is UNKNOWN, not "gone for good", and the
            // identical call is expected to work once the store recovers
            // (#4420).
            //
            // The text states only what is KNOWN. The strict load's failure
            // can say the suspension was not consumed, because it fails
            // before anything is consumed; this one cannot — a claim throws
            // just as readily after a committed delete as before one, so
            // "NOT consumed" would be a claim about a fact this seam does
            // not have. What it does know is that this resume did not
            // continue the run, and what a retry answers in each case. A run
            // that waits for a run it called may not be continued by one: the
            // called run's result went to this resume, which did not take it.
            return {
                success: false,
                code: 'STORE_UNAVAILABLE',
                error:
                    `Durable suspended-run store unreachable while claiming the advance for run '${runId}' — ` +
                    `this resume did NOT continue the run, and whether the store consumed the suspension is ` +
                    `UNKNOWN (a failure can arrive after a committed delete). Retry once the store is ` +
                    `available: a retry that finds the run still parked continues it, or answers ` +
                    `RESUME_IN_PROGRESS where the result of a run it called was not taken, and one that finds the ` +
                    `suspension gone answers RUN_NOT_FOUND: ${claim.message}`,
            };
        }
        undelivered = false;
        // [#38708] From here to the run's next ring entry (it parks again or
        // ends) or the return of this resume, `getRun` answers `running`: the
        // claim has taken the pause row, and no later row exists yet, so the
        // stored rows alone would read the run as paused with its pause gone,
        // or as no row. The approvals reconciler reads `running` as "cannot
        // tell" at any age. [#40798] When the marks are shared, the mark is
        // also written to the cluster KV here, after the claim won (a write
        // before it could be overwritten by the claim's loser and withdrawn
        // with the loser's version), so `getRun` in another process answers
        // `running` too (./advancing-run-registry.ts).
        await this.advancingRuns.hold(runId, run, this.readRunOrganization(run));
        await this.forgetSuspendedRun(run, 'resumed', claim.kind === 'claimed');
        // [#32284] The pause ENDS here: this resume won the claim and consumed
        // it. Everything since the run's start that was not execution was
        // waiting — this pause and every earlier one (`SuspendedRun.activeMs`)
        // — and nothing after this line adds to it unless the run pauses again,
        // where the re-suspend below records the clock forward. A resume
        // refused above (a lost claim, an invalid screen, a child still parked)
        // never reaches here, so its run keeps waiting on the same clock.
        const waitMs = waitOfPausedRun(run, Date.now() - run.startTime);

        const steps = run.steps;
        // [#31696] A persisted context keeps no slot stamp: a run of a slot
        // whose name two slots hold is stamped again, so its subflow calls
        // resolve from its own package.
        // The body this segment runs, by content (`./run-flow-checksum.ts`):
        // the run's own stamp, the pin of a run parked before the stamp, or
        // none once the pinned body was lost and the run moved bodies.
        const context = carryTenantCurrencyReadFault(resolvedContext, resumeRunFlowChecksum(
            // A persisted context keeps no owner stamp either: the body this
            // segment runs is asked again whose it is.
            withFlowRunSlot(stampFlowBodyOwner(segmentContext, target.flow), run.flowName),
            runId,
            run.flowChecksum,
            target.unrecovered !== undefined,
        ));

        try {
            // [#18714] The child this run is parked on REFUSED — on either
            // resumed leg (see `ChildRunRefusal`). Thrown HERE, and the
            // position is the point:
            //
            //  - Past the consumption. `claimAdvance` and
            //    `forgetSuspendedRun` have run, so the parent's own pause is
            //    gone exactly as it is for every other way this resume can
            //    end. A refusal raised before them would record a terminal
            //    run while leaving its suspension live in
            //    `listSuspendedRuns()` — the very leak the up-bubble leg is
            //    filed for, moved one frame up.
            //  - Before the traversal. Nothing downstream of the awaiting
            //    node runs, which is the whole content of "a refusal stops
            //    the run".
            //  - As `FlowRefusalSignal`, so the `catch` below converts it
            //    through `finishRefusedRun` — ONE terminal shape, whichever
            //    producer raised it. ⛔ Deliberately not a second terminal
            //    exit of its own: this file's own history is a list of
            //    outcomes that became a function of WHICH ROUTE a run took.
            //
            // `run.nodeId` is the node that was awaiting the child — the
            // `subflow` / `map` this frame is parked on, the same node the
            // synchronous leg names on its `FlowRefusalSignal`.
            if (pendingChildRefusal) {
                throw new FlowRefusalSignal(run.nodeId, pendingChildRefusal.message);
            }
            // ── Map re-entry (sequential multi-instance, ADR-0037 A2).
            // A run paused at a `map` node (correlation `map:<childRunId>`)
            // does NOT continue past the node on resume — it RE-RUNS the
            // node so the executor can record the just-completed unit and
            // start the next item. The default path continues past the node.
            // A `subflow` node is run again too when the run it called FAILED: it
            // answers that failure as it answers one met inside the call.
            if (run.correlation?.startsWith('map:') || childRunFailureOf(signal, run.nodeId)) {
                await this.executeNode(node, flow, variables, context, steps);
            } else {
                await this.traverseNext(node, flow, variables, context, steps, signal.branchLabel);
            }

            // Collect output variables
            const output: Record<string, unknown> = {};
            if (flow.variables) {
                for (const v of flow.variables) {
                    if (v.isOutput) output[v.name] = variables.get(v.name);
                }
            }
            const durationMs = Date.now() - run.startTime;
            // [#15944] THE RUN IS OVER AND IT SUCCEEDED. Everything from
            // here to the return is BOOKKEEPING ABOUT that fact, and the
            // `catch` below this `try` exists for NODE failures — so a
            // throw out of the history write was handled as though a node
            // had thrown: the arm journalled a repair snapshot, stamped
            // `status: 'stranded'`, answered `success: false`, and
            // {@link restoreConsumedSuspension} then honoured that
            // snapshot and re-armed the pause, so the NEXT resume RE-RAN
            // every node after it. Measured: `tail` ran twice.
            //
            // The guard restores the invariant `recordLog`'s own doc
            // states two screens down — "a history write must NEVER block
            // or break the run that produced it" — which that call was
            // relied upon to keep and did not.
            //
            // Two statements inside `recordLog` reach here on the terminal
            // path, and neither is hypothetical: `store.recordTerminal`,
            // whose SYNCHRONOUS throw escapes because the
            // `void write.catch(...)` beneath it only ever sees a returned
            // promise's rejection (both shipped stores are `async` and
            // cannot; the interface is exported, optional, and
            // host-implementable, and a store returning a non-thenable
            // makes `write.catch` itself a synchronous TypeError), and the
            // run-summary line `this.logger.info(line, meta)`, on by
            // default and calling a HOST-INJECTED logger.
            //
            // ⛔ NOT a widening of anything: no exit gains a status it
            // did not have, the node-failure arm below is untouched, and
            // the failure is REPORTED rather than swallowed — see the
            // catch. ⛔ And ⛔ deliberately not fixed at
            // `restoreConsumedSuspension`: that verb judged correctly on
            // the evidence it was handed; the evidence is what was wrong,
            // and no journal is written for a completed run at all now.
            let logged: ExecutionLogEntry | undefined;
            try {
                logged = this.recordLog({
                    id: runId,
                    flowName: run.flowName,
                    flowVersion: run.flowVersion,
                    status: 'completed',
                    startedAt: run.startedAt,
                    completedAt: new Date().toISOString(),
                    durationMs,
                    waitMs,
                    trigger: buildRunTrigger(context),
                    steps,
                    output,
                }, context);
            } catch (bookkeeping) {
                // #4632 verdict: DURABILITY, so `error` — the caller is
                // told the truthful thing (the run completed), which is
                // exactly what makes the rest invisible from the outside:
                // the terminal history row never landed, nothing retries
                // it, and no envelope carries a word about it. After the
                // next restart the run is invisible to the Runs surfaces
                // and the approvals sweeps read the hole —
                // `inspectStrandedRequests` reads "no suspension + no
                // terminal row" as a STRANDED request, and
                // `releasePendingForTerminalRuns` reads "no terminal row"
                // as still-alive. Consequence and fix in the first line,
                // per AGENTS.md. Said ONCE per run, not once per failed
                // write.
                //
                // THIRD argument per `error(message, error?, meta?)`; the
                // `Error` slot stays empty on purpose (#5575), and the
                // thrown text goes to the structured slot rather than into
                // the message (#6499).
                this.logger.error(
                    `[Automation] run '${runId}' of flow '${run.flowName}' COMPLETED successfully but its ` +
                        `run-history bookkeeping threw, so its terminal history row never landed — nothing ` +
                        `retries it, the caller is told the run succeeded, and after the next restart this ` +
                        `run is invisible to the Runs surfaces while the approvals sweeps read it as ` +
                        `stranded and never-finished. The run itself is COMPLETE and must NOT be repaired ` +
                        `or re-run. Fix the history failure in this record's meta.`,
                    undefined,
                    describeThrownForLog(bookkeeping),
                );
            }
            // [#15944] Recomputed when the guard above had to abandon
            // `recordLog`: the same pure function of the same steps that
            // `recordLog`'s own first statement runs, so the two spellings
            // cannot disagree. Same shape as the strand arm's below.
            const summary = logged?.summary ?? summarizeRun(steps);

            // ── Subflow up-bubble (nested pause): this run was a subflow
            // child whose parent suspended awaiting it. Auto-resume the
            // parent with our output, mapped like the synchronous path.
            // Skipped when the DELEGATION path drives the chain (it
            // continues the parent itself). Best-effort: the child's own
            // completion stands even if the parent continuation fails.
            // #33019 — with this run's drop events, the ones its own answer
            // below carries, so the parent credits them where it credits
            // `summary`.
            const reports = withWriteReports(steps);
            if (!skipBubble) {
                await this.bubbleToParent(run, output, summary, undefined, reports, context);
            }

            // Surface the flow's friendly completion message so a screen-flow
            // runner shows it instead of a generic "Done". `summary` (#4354)
            // covers the WHOLE run — the steps before the pause and after it
            // are one log, so a resumed approval reports what it did in total.
            return withChildEndingContext({
                success: true,
                output,
                durationMs,
                // [#28054] Rendered over the variables the run finished with,
                // in the language of whoever resumed the run (./answer-language.ts).
                successMessage: this.renderFlowTerminalMessage(
                    run.flowName, 'successMessage', flow.successMessage, variables, context,
                ),
                flowLabel: flow.label,
                summary,
                // #32861 — like `summary`, over the WHOLE run: a drop before
                // the pause reaches the answer the run finally gives.
                ...reports,
            }, context);
        } catch (err: unknown) {
            // [#15788] A resumed run reached a refusing `end` — the SECOND
            // producer, and the one a screen flow actually takes: a wizard
            // that collects an answer and then refuses on it leaves through
            // here, never through `execute()`'s exit. Tested first, beside
            // the re-suspend, for the same reason it is tested first there.
            if (isRefusalSignal(err)) {
                const refused = this.finishRefusedRun({
                    runId,
                    flowName: run.flowName,
                    flowVersion: run.flowVersion,
                    startedAt: run.startedAt,
                    durationMs: Date.now() - run.startTime,
                    waitMs,
                    steps, flow, variables,
                    refusalMessage: err.message, context,
                });
                // [#18714] UP-BUBBLE LEG. This run is terminal and the
                // caller holds ITS id — but if it was a subflow CHILD, some
                // ancestor is still parked at the `subflow` / `map` node
                // that started it, and nothing else in the engine will ever
                // move that ancestor: `bubbleToParent` was called on the
                // completion path alone, so a child resumed to a refusal
                // returned from here having resolved exactly one of the two
                // runs it is responsible for. Measured: the child row read
                // `refused` while its parent stayed `paused` and stayed in
                // `listSuspendedRuns()` indefinitely — a leaked run, not a
                // wrong answer, which is why it fails DIFFERENTLY from the
                // delegated leg above and needs its own arm.
                //
                // The same call the completion path makes, with the refusal
                // attached: the parent is genuinely resumed — it consumes
                // its pause, records its own terminal row and bubbles to
                // ITS parent in turn, so a chain of any depth resolves by
                // the same induction completions already rely on. ⛔ Not a
                // direct walk like `failAncestors`: that verb exists for a
                // cascade in which no ancestor can be resumed at all, and
                // it records them `failed` — the wrong word here.
                //
                // `output` and `summary` are the refused run's own, for the
                // reason `finishRefusedRun` collects them: the nodes before
                // the refusal really ran, and a parent that refuses must
                // still be able to report what its child did.
                //
                // `skipBubble` is honoured exactly as on the completion
                // path — under the DELEGATED leg the parent's frame is the
                // caller, and it raises its own refusal at the throw site
                // above. Bubbling here as well would resume the parent
                // twice.
                if (!skipBubble) {
                    await this.bubbleToParent(
                        run,
                        (refused.output ?? {}) as Record<string, unknown>,
                        refused.summary,
                        { message: err.message },
                        refused,
                        context,
                    );
                }
                return withChildEndingContext(refused, context);
            }
            // Re-suspended at a downstream node: persist a fresh continuation.
            if (isSuspendSignal(err)) {
                const durationMs = Date.now() - run.startTime;
                // #7639 — the re-suspend half of the same rule as the
                // initial-execution site above: one snapshot, both consumers.
                // A multi-stage approval re-pauses HERE on every stage but the
                // first, so covering only the other site would leave every
                // stage after stage 1 — the ones an operator actually needs to
                // inspect — unreadable.
                const variablesSnapshot = Object.fromEntries(variables);
                await this.persistSuspendedRun({
                    ...run,
                    // Taken by this resume: the next pause does not find it.
                    handedOver: undefined,
                    // [#28405] The body this segment ran on: the pinned one,
                    // or — for a run with none recorded, or one whose pinned
                    // body was lost — the armed definition it continued on.
                    flowChecksum: this.flowChecksumOf(flow),
                    // The segment's identity, not the one the run parked
                    // with last time: after a decision switch (ruling A on
                    // `FlowSchema.runAs`) the next pause must continue as
                    // the decider, whatever resumes it — never fall back to
                    // the trigger user. Identical to `run.context` when no
                    // switch happened.
                    context,
                    nodeId: err.nodeId,
                    nodeType: err.nodeType,
                    variables: variablesSnapshot,
                    steps,
                    // [#32284] The clock forward: the wait this run has
                    // accumulated so far, taken off its age at THIS pause.
                    // Overrides the `...run` above, which carries the clock
                    // of the pause the resume just consumed.
                    activeMs: activeMsAtPause(durationMs, waitMs),
                    correlation: err.correlation,
                    screen: err.screen,
                });
                this.recordLog({
                    id: runId,
                    flowName: run.flowName,
                    flowVersion: run.flowVersion,
                    status: 'paused',
                    startedAt: run.startedAt,
                    durationMs,
                    waitMs,
                    trigger: buildRunTrigger(context),
                    steps,
                    variables: variablesSnapshot,
                }, context);
                // [#38876] Stored first; a branch still running beside the
                // pause is judged as it settles, never waited on here.
                void this.watchLateBranches(runId, err);
                return { success: true, status: 'paused', runId, durationMs, screen: err.screen, flowLabel: flow.label };
            }

            const errorMessage = err instanceof Error ? err.message : String(err);
            const durationMs = Date.now() - run.startTime;
            // [#13909] THE seam this card is about. The pause was consumed
            // above, this node merely threw, and the record below makes the
            // run terminal — so from here on nothing in the engine can move
            // it: `resume` answers RUN_NOT_FOUND, `cancelRun` is a no-op on
            // it, and no other public method takes it anywhere EXCEPT the
            // deliberate operator exit, {@link restoreConsumedSuspension}.
            // Journal the suspension that was consumed so that exit has
            // something to put back.
            //
            // ⛔ Not a repair, and nothing here re-arms anything: the run
            // stays `failed`, no suspension exists after this line, and the
            // ordering above is untouched. It is the evidence a repair
            // needs, written at the only moment it still exists.
            const consumed = this.journalConsumedSuspension(
                // [ADR-0090 D10] A parent woken bounded is journalled bounded.
                // And with the result it took, which nothing else holds.
                { ...journalledRunOf(run, signal, context), handedOver },
                stepCountAtPause,
                errorMessage,
                variablesAtPause,
            );
            // [#15555] From the line above, "this run is repairable" is a
            // FACT: a snapshot exists and `restoreConsumedSuspension` puts
            // it back. Everything from here to the `status: 'stranded'`
            // stamp below is BOOKKEEPING ABOUT that fact — and none of it
            // may be allowed to delete the fact by throwing.
            //
            // It could, and the direction is the dangerous one. The stamp
            // is the ONLY thing that tells a consumer the run is
            // repairable (`plugin-approvals` derives its operator-facing
            // `repairable` from it verbatim: `status === 'stranded'`), and
            // two statements in here throw out of the whole arm. Both live
            // in `recordLog`'s terminal path: the run-summary line
            // (`logger.info`, on by default) and `store.recordTerminal`,
            // whose SYNCHRONOUS throw escapes — the `void write.catch(...)`
            // beneath that call only ever sees a returned promise's
            // rejection. Then `failAncestors` awaits a walk that can throw.
            // A throw anywhere in that window replaced a truthful
            // `repairable: true` with `false`, which does not merely lose
            // information: it tells an operator NOT to attempt a repair
            // that succeeds. A false negative on a repair instruction is
            // worse than silence, and it is the opposite of the direction
            // everybody checks for.
            //
            // [#15944] THE SAME TWO STATEMENTS HAVE A SECOND CONSEQUENCE,
            // and it is the direction everybody DOES check for. On the
            // COMPLETION path above, a throw out of the same `recordLog`
            // fell into this arm on a run whose nodes ALL succeeded — a
            // false `true`: a journal and a `stranded` stamp for a run
            // that finished, whose "repair" re-armed it and re-ran every
            // node after the pause. That half is guarded at its own site
            // (see the completion path), NOT here: this arm stays the
            // node-failure arm, and reaching it at all was the defect.
            //
            // ⛔ This is NOT "assume repairable when the failure is
            // unknown" — that would invert the honest default and promise
            // a repair for a lost run. The guard opens AFTER the journal,
            // so only a run that demonstrably HAS a snapshot can reach the
            // stamp: a throw from `journalConsumedSuspension` itself still
            // propagates, and every exit above the consumption point is
            // untouched and still carries no status at all.
            //
            // ⛔ And the journal is NOT moved down to sit beside the stamp
            // instead. `recordLog` is what carries the snapshot into the
            // durable row, so journalling after it would leave a
            // `recordLog` failure with NO snapshot anywhere — converting
            // this false negative into a TRUE one by destroying the repair
            // rather than by reporting it.
            let logged: ExecutionLogEntry | undefined;
            try {
                logged = this.recordLog({
                    id: runId,
                    flowName: run.flowName,
                    flowVersion: run.flowVersion,
                    status: 'failed',
                    startedAt: run.startedAt,
                    completedAt: new Date().toISOString(),
                    durationMs,
                    waitMs,
                    trigger: buildRunTrigger(context),
                    steps,
                    error: errorMessage,
                }, context, consumed.run);
                // Subflow chain: a child failing terminally fails every
                // ancestor awaiting it — they can never be resumed otherwise.
                // The delegation path handles its own level (skipBubble).
                if (!skipBubble) {
                    // [#15222] `runId` names the run that stranded two
                    // statements above, so the walk journals every ancestor
                    // whose pause this cascade consumes and the chain is
                    // re-armable to its full depth, leaf-first.
                    await this.failAncestors(run.context, errorMessage, runId, {
                        context,
                        stored: run.context,
                        summary: logged.summary,
                        refusal: readCarriedRefusal(err),
                    });
                }
            } catch (bookkeeping) {
                // #4632 verdict: DURABILITY, so `error` — the caller is
                // told a truthful, actionable thing (the run stranded, and
                // it is repairable), which is exactly what makes the rest
                // invisible from the outside: the terminal history row
                // never landed and/or the ancestor cascade stopped
                // part-way, nothing retries either, and no envelope
                // carries a word about it. Consequence and fix in the
                // first line, per AGENTS.md. Said ONCE per stranded run,
                // not once per failed write.
                //
                // THIRD argument per `error(message, error?, meta?)`; the
                // `Error` slot stays empty on purpose (#5575), and the
                // thrown text goes to the structured slot rather than into
                // the message (#6499).
                this.logger.error(
                    `[Automation] run '${runId}' of flow '${run.flowName}' is STRANDED and its ` +
                        `post-strand bookkeeping threw, so its terminal history row never landed ` +
                        `and/or its subflow ancestors were not failed — nothing retries either, and ` +
                        `the run reads healthy to the Runs surfaces and the approvals sweeps. The ` +
                        `strand itself IS reported and repairable right now: restore it with ` +
                        `restoreConsumedSuspension('${runId}') before this process restarts, which ` +
                        `drops the in-memory journal this repair rides on. Fix the failure in this ` +
                        `record's meta.`,
                    undefined,
                    describeThrownForLog(bookkeeping),
                );
            }
            // Surface the flow's friendly error message (the raw error stays
            // in `error` for logs/diagnostics).
            return withChildEndingContext({
                success: false,
                error: errorMessage,
                durationMs,
                // [#13937] STRANDED, said by the producer that knows — the
                // services half of the shape-4 ruling (maintainer
                // 2026-09-01): the ordering stays, and the condition it
                // leaves behind carries the platform-level name #14384 put
                // on the contract. Stamped HERE and on no other exit,
                // because this is the one exit that journalled a snapshot
                // two statements up: the pause a durable decision was
                // waiting on is gone, the run is recorded `failed`, and it
                // can be re-armed only by {@link restoreConsumedSuspension}
                // — never by `resume` (which now answers RUN_NOT_FOUND),
                // never automatically. Terminal exactly like `'failed'`
                // and distinct from it on purpose: `'failed'` says the run
                // ran and was rejected; this says a recorded continuation
                // stopped mid-flight and an operator has something to
                // repair. The verdict and the journal are one fact stated
                // twice — `stranded-run-status.test.ts` holds them equal.
                //
                // ⚠️ The run's RECORDED status — the log entry above and
                // the durable history row — stays `'failed'`: that is
                // `ExecutionStatus` (`@objectstack/spec`,
                // `automation/execution.zod.ts`), a vocabulary the ruling
                // did not widen; the durable discriminator for this
                // condition is the snapshot the terminal row carries.
                //
                // ⛔ The cascade-failed ancestors above are NOT stranded:
                // `failSuspendedRun` consumes their pauses and journals
                // nothing, so no verb can re-arm them. A different (and
                // worse) condition, which this stamp must not claim.
                status: 'stranded',
                // [#28054] Rendered over the variables at the failure point.
                errorMessage: this.renderFlowTerminalMessage(
                    run.flowName, 'errorMessage', flow.errorMessage, variables, context,
                ),
                flowLabel: flow.label,
                // [#15555] Recomputed when the guard above had to abandon
                // `recordLog`: the same pure function of the same steps
                // that `recordLog`'s own first statement runs, so the two
                // spellings cannot disagree.
                summary: logged?.summary ?? summarizeRun(steps),
                // [#24914, ruling B′] As `execute()`'s failure exit: the refusal
                // the node after the consumed pause met, off the throw's brand. The
                // screen-flow leg (a write behind a screen) reaches its caller HERE.
                ...readCarriedRefusal(err),
            }, context);
        }
    } finally {
        this.resuming.delete(runId);
        this.advancingRuns.release(runId);
        // This run is parked again or has ended, and its result is with the
        // run that called it — or, resumed by that run's own frame, on its way
        // there: that frame then lets go of it here, past its own claim.
        await this.releaseAdvance(runId, skipBubble);
        if (delegatedRunId !== undefined) {
            const waits = undelivered ? await this.keepUndelivered(delegatedRunId, runId) : '';
            if (waits) this.logger.warn(`[automation] subflow run '${delegatedRunId}' ended but its parent '${runId}' could not be continued.${waits}`);
            else await this.releaseHandedAdvance(delegatedRunId);
        }
    }
}
