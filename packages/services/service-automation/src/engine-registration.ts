// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [#38667] Flow registration: the conversions not replayed at rehydration, the
// registration TODO, `graftConditionEnvelopes`, the shadowing and packaged-flow
// sources, the name and connector resolvers, the credential doors and
// `isTimeTriggeredKind`: top-level declarations of `engine.ts`, moved out of it
// whole.
//
// A MOVE, not a redesign: each declaration below is the text it had in
// `engine.ts`, in the same order, comments and docblocks included, unedited
// but for an `export` on a declaration another module now reads. `engine.ts`
// re-exports every name it exported before, so `index.ts` and every module
// that imports `./engine.js` read what they read.

import type {
    ConnectorConnectionBegin,
    ConnectorConnectionCallbackRequest,
    ConnectorConnectionRequest,
    ConnectorConnectionState,
    ConnectorCredentialClearRequest,
    ConnectorCredentialRef,
    ConnectorCredentialSetRequest,
    IPubSub,
} from '@objectstack/spec/contracts';
import { CONVERSION_TODO_CODE, type ConversionTodoNotice } from '@objectstack/spec';
import type { RegistrationCheckSite } from './flow-registration-checks.js';
import type { PackageScopedRefusal, PackageScopedResolution } from '@objectstack/objectql';

/**
 * ADR-0087 conversions the flow rehydration seam refuses to replay, by id —
 * the DEFAULT-FLIP class, the same per-door refusal the artifact-ingestion
 * door makes (`DEFAULT_FLIPS_NOT_REPLAYED_HERE` in
 * `packages/metadata-core/src/artifact-forward-conversion.ts`, which lists this
 * seam's one id beside its own precedent). The registry stays the single
 * authority on what converts; this is only this seam saying which entries its
 * own evidence cannot carry, and each id owes its reason beside it.
 *
 * - `flow-decision-mode-inclusive-explicit` (#15429) writes `mode: 'inclusive'`
 *   onto an edge-branched `decision` with two or more conditioned out-edges,
 *   so a flow written while every true branch ran keeps that behaviour under
 *   the exclusive traversal. The rewrite is sound only where "this body
 *   predates the flip" is a FACT, and here it never is: `canonicalizeStoredFlow`
 *   sees every body alike — a code-shipped flow at the boot pull, a REST
 *   `POST /automation` definition, a Studio save and a package duplication
 *   (both resolve this same method) — and a decision written yesterday against
 *   the contract that says an omitted `mode` is exclusive is byte-identical to
 *   a row written before the contract said so. Replaying it would rewrite every
 *   new exclusive decision into an inclusive one at registration and persist
 *   that at save, and the ruled default would be unobservable. The entry
 *   replays where the age IS asserted: `os migrate meta --from 17`, by the
 *   operator, over authored sources — never at a load seam. The artifact
 *   door refuses it for the same reason (its declared `^17.0.0` floor is a
 *   dependency range, not an age), in the module named above.
 */
export const CONVERSIONS_NOT_REPLAYED_AT_REHYDRATION: readonly string[] = [
    'flow-decision-mode-inclusive-explicit',
];

/**
 * The id a registration refusal is listed under in the stored pass — a
 * `ConversionTodoNotice.conversionId` that names the refusing door, for a site
 * no conversion and no D3 entry of the migration chain covers.
 */
export const FLOW_REGISTRATION_TODO_ID = 'registerFlow';

/** What a TODO from {@link FLOW_REGISTRATION_TODO_ID} says the site is on. */
const FLOW_REGISTRATION_TODO_SURFACE = 'flow — a site AutomationEngine.registerFlow refuses';

/**
 * One registration refusal site as a stored-pass TODO. The fate leads and the
 * check's own words follow, as a refused-shape TODO's do: the site stays as
 * stored, and the flow does not register.
 */
export function flowRegistrationTodo(flowName: string, site: RegistrationCheckSite): ConversionTodoNotice {
    const reason = 'No conversion rewrites it, and registerFlow refuses it: left as stored, the flow is not '
        + `registered at boot and never runs. Flow \`${flowName}\`, ${site.detail}`;
    return {
        code: CONVERSION_TODO_CODE,
        conversionId: FLOW_REGISTRATION_TODO_ID,
        surface: FLOW_REGISTRATION_TODO_SURFACE,
        from: site.from,
        path: site.path,
        reason,
        message: `[protocol] left ${FLOW_REGISTRATION_TODO_SURFACE} at ${site.path} as stored — `
            + `AutomationEngine.registerFlow refuses it and no conversion rewrites it: ${reason}`,
    };
}

/**
 * Lift the `{ dialect, source }` envelopes the flow schema derives for edge
 * `condition`s back onto the conversion output — and take nothing else with
 * them (#4454).
 *
 * This is the persistence half of {@link AutomationEngine.canonicalizeStoredFlow}.
 * A stored flow that is written back must end up in the shape the load seam
 * would produce, or the seam keeps re-deriving it on every boot and the
 * migration was pointless. But `FlowSchema.parse` also materializes defaults
 * (`version`, `runAs`, per-edge `type` / `isDefault`), and persisting a default
 * the author never wrote pins that row to today's value forever — so the graft
 * is deliberately narrow: it copies the lowered `condition`, nothing more.
 *
 * Structural alignment is by position, which is sound because the parse — region
 * transform included (#4415) — never reorders or drops array members: every step
 * of it is a copy-on-write map. Where the two sides disagree in shape (a caller
 * passed a mismatched pair), the converted side is returned untouched: this only
 * ever lifts a value it can positively match.
 *
 * Node `config.condition` (e.g. a start node's record-change predicate) is
 * left alone by construction — `FlowNodeSchema.config` is an open `z.record`,
 * so the parse never lowers it, so there is no envelope on the parsed side to
 * copy and the recursion finds a string facing a string.
 */
export function graftConditionEnvelopes(converted: unknown, parsed: unknown): unknown {
    if (Array.isArray(converted)) {
        if (!Array.isArray(parsed)) return converted;
        let changed = false;
        const out = converted.map((entry, i) => {
            const next = graftConditionEnvelopes(entry, parsed[i]);
            if (next !== entry) changed = true;
            return next;
        });
        return changed ? out : converted;
    }
    if (
        converted && typeof converted === 'object'
        && parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ) {
        const parsedRec = parsed as Record<string, unknown>;
        let changed = false;
        const out: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(converted as Record<string, unknown>)) {
            if (key === 'condition' && typeof value === 'string') {
                const lowered = parsedRec[key];
                if (
                    lowered && typeof lowered === 'object' && !Array.isArray(lowered)
                    && typeof (lowered as { source?: unknown }).source === 'string'
                ) {
                    out[key] = lowered;
                    changed = true;
                    continue;
                }
            }
            const next = graftConditionEnvelopes(value, parsedRec[key]);
            if (next !== value) changed = true;
            out[key] = next;
        }
        return changed ? out : converted;
    }
    return converted;
}

/**
 * [#11997] Where one flow body came from, as the boot pull could tell.
 *
 * `'override'` — [#28412, ADR-0146 D9 item 1] the shipping package's declared
 * override: a stored row bound, by its own `package_id`, to that package's
 * paired `<package>.custom`, whose body declares `overrides.package` = the
 * package. `packageId` is the pair. It is the packaged flow now, armed over
 * the loader's body for the name.
 * `'package'` — a code-shipped artifact (`isCodeArtifactBody`, ADR-0029 D9.6).
 * `'runtime'` — a `sys_metadata`/runtime-authored row with no real package
 * provenance: the ADR-0005 overlay, and the sanctioned override path per
 * ADR-0048 §1.5.
 */
export interface FlowContender {
    source: 'override' | 'package' | 'runtime';
    /** The owning package id, when a code package ships this body; the `.custom` pair for an override. */
    packageId?: string;
    /**
     * [ADR-0150 D4, #31696] The package whose ITEM the body is — the slot the
     * engine holds it in ({@link FlowSlot}): the shipping package for a
     * `package` body and for its declared `override` (the override is that
     * package's item, customized), and absent for a body no package holds.
     * Precedence stamps it; absent on a `package` arm it reads as
     * `packageId`, and on an `override` arm as the loader's owner of the name.
     */
    holder?: string;
}

/**
 * [#20761] A reader over the loader's set: the package that ships the flow
 * `name` as a code artifact, or `undefined` when no managed package loaded a
 * flow of that name. See {@link AutomationEngine.setPackagedFlowSource}.
 *
 * [ADR-0150 D4, #31696] Asked with `packageId`, the question is that
 * package's own: does the loader's set hold a flow `name` of package
 * `packageId`? It answers `packageId` when it does. A reader that reads only
 * `name` answers the name's one owner, and the engine takes that answer only
 * when it IS `packageId`, so such a reader never puts one package's flow in
 * another's slot.
 */
export type PackagedFlowSource = (name: string, packageId?: string) => string | undefined;

/**
 * [#34655, ADR-0126 §4] The `defaultActive` package `packageId`'s own flow
 * `name` declares, as the loader's set holds it, or `undefined` when it
 * declares none (or the set holds no such body). See
 * {@link AutomationEngine.setPackagedFlowDefaultSource}.
 */
export type PackagedFlowDefaultSource = (name: string, packageId: string) => boolean | undefined;

/**
 * [ADR-0150 D3] A reader over the ONE package-scoped resolver: which item the
 * bare flow name `name` means for a caller of package `callerPackageId`
 * (`null` for a caller with no package). The automation plugin attaches
 * `resolvePackageScopedName` from `@objectstack/objectql` over the ObjectQL
 * registry ({@link AutomationEngine.setFlowNameResolver}); `undefined` means
 * the host serves no registry to ask, and the engine's own flow map answers as
 * before. ⛔ Never a second implementation of the rule.
 *
 * [#32183] It judges the served holders: a disabled package holds no name.
 * `options.includeDisabledPackages` asks it over every holder instead, the
 * question a durable judgment asks ({@link AutomationEngine.durableFlowHolder}).
 *
 * [ADR-0150 D3, #33386] `options.servedCaller` asks the run's question: the
 * served holders, and a caller whose OWN holding answers is answered only
 * while its package is served. The served holder read keeps a disabled
 * caller's own holding (so the activation ledger's `stillHolds` still finds
 * it); a run of that caller gets no flow from it, and never a closure
 * holder's (seat ruling 6884403301, amendment 4): `not-found`.
 */
export type FlowNameResolver = (
    name: string,
    callerPackageId: string | null,
    options?: { readonly includeDisabledPackages?: boolean; readonly servedCaller?: boolean },
) => PackageScopedResolution | undefined;

/**
 * [ADR-0150 D3, epic #31527 child E5] The same reader for the `connector` type:
 * which declared connector instance the bare name `name` means for a caller of
 * package `callerPackageId` (`null` for a caller with no package). The
 * automation plugin attaches `resolvePackageScopedName` over the ObjectQL
 * registry ({@link AutomationEngine.setConnectorNameResolver}); `undefined`
 * means the host serves no registry to ask. ⛔ Never a second implementation
 * of the rule. [#32183] `options` as {@link FlowNameResolver}'s.
 */
/**
 * [#31699] The answer of {@link AutomationEngine.resolveConnectorInstanceFor}:
 * the registered instance a name addresses (its package, `null` for none), a
 * refusal naming every candidate, or `none` (not registered, none registered
 * under the holder the name resolves to, or two instances and nothing to
 * choose by).
 */
export type ConnectorInstanceResolution =
    | { readonly status: 'instance'; readonly packageId: string | null }
    | { readonly status: 'refused'; readonly refusal: PackageScopedRefusal }
    | { readonly status: 'none' };

export type ConnectorNameResolver = (
    name: string,
    callerPackageId: string | null,
    options?: { readonly includeDisabledPackages?: boolean },
) => PackageScopedResolution | undefined;

/**
 * [#28405] The stored body of flow `name` whose content identity is
 * `checksum` ({@link SuspendedRun.flowChecksum}), as the metadata history
 * keeps it — `null` when no version with that identity is stored. A host
 * wires the metadata repository's `getByHash` here
 * ({@link AutomationEngine.setFlowHistorySource}).
 *
 * REJECTS when the history cannot be read: an outage means "unknown", and a
 * resume must not read it as "not stored" and continue on another body.
 */
export type FlowHistorySource = (name: string, checksum: string) => Promise<unknown | null>;

/**
 * [#20790] Where a flow's credentials live once they are out of its
 * definition: the write-only flow credential channel (the automation plugin's
 * `FlowCredentialChannel`, on the #7799 secret seam). Positions are
 * `(flow name, node id, config key)` and refer to the LIVE (active) flow.
 *
 * `holds` / `held` answer synchronously from what the channel knows is stored
 * — the registration check and the binding are synchronous. `resolve` reads
 * the value at the moment of use and never caches it: `undefined` means the
 * channel holds nothing there; a held credential that does not come back
 * THROWS, and is never read as "no credential". With no reachable store
 * `resolve` cannot tell held from not, so it throws too — which is why every
 * caller with a fallback (a packaged literal) asks `resolve` only for a
 * position `holds` reports.
 */
export interface FlowCredentialSource {
    /**
     * [ADR-0150 D8 row R9, #31696] A flow credential belongs to one flow of
     * one package. `flowPackage`, when given, is the package whose flow
     * `flowName` names (`''`: the environment's own), and only that flow's
     * credential answers. Where the only row at a position is one whose owner
     * cannot be told, the read fails closed (`holds` true, `held` / `resolve`
     * throw) until the flow is saved with its credential again. Absent, the
     * flow is the name's one holder's.
     */
    holds(flowName: string, nodeId: string, key: string, flowPackage?: string): boolean;
    held(flowName: string, flowPackage?: string): Array<{ nodeId: string; key: string }>;
    resolve(flowName: string, nodeId: string, key: string, flowPackage?: string): Promise<string | undefined>;
    /**
     * [ADR-0150 D8 row R9, #31696] `true` when, given `flowPackage`, only that
     * package's rows answer. A source that does not say so is never read for
     * a flow of a name two packages hold: `holds` asks it by name alone, and
     * `held` / `resolve` throw `FlowCredentialUnresolvableError` naming the
     * flow and its package.
     */
    readonly readsByPackage?: boolean;
}

/**
 * [#27237] The connector credential door the automation plugin attaches — the
 * three `IAutomationService` credential members, served where the declared
 * instances and the reconcile live. Every answer carries references and
 * states, never a value.
 */
export interface ConnectorCredentialDoor {
    list(): Promise<ConnectorCredentialRef[]>;
    set(request: ConnectorCredentialSetRequest): Promise<ConnectorCredentialRef>;
    clear(request: ConnectorCredentialClearRequest): Promise<ConnectorCredentialRef>;
    /**
     * [#27428] Attach the cluster transport the door's writes fan out on, and
     * whose peer writes reconcile this replica — see
     * {@link AutomationEngine.attachConnectorCredentialPubSub}.
     */
    attachClusterPubSub(pubsub: IPubSub, nodeId: string): () => void;
    /**
     * The `cluster.resync` answer: reconcile from the shared rows after a
     * cluster outage lost peer writes — see
     * {@link AutomationEngine.resyncConnectorCredentialPubSub}. Optional, so a
     * door written before it still attaches; without it a resync does nothing.
     */
    resyncFromCluster?(): Promise<void>;
}

/**
 * ADR-0143 D3 / D5 — the connector connection door the automation plugin
 * attaches: the four `IAutomationService` connection members, served where the
 * declared instances, the connection store and the grant handles live. Every
 * answer carries a status, never a token.
 */
export interface ConnectorConnectionDoor {
    get(request: ConnectorConnectionRequest): Promise<ConnectorConnectionState>;
    begin(request: ConnectorConnectionRequest): Promise<ConnectorConnectionBegin>;
    complete(request: ConnectorConnectionCallbackRequest): Promise<ConnectorConnectionState>;
    revoke(request: ConnectorConnectionRequest): Promise<ConnectorConnectionState>;
}

/**
 * [#20790] One credential a registered flow holds, by class: a literal in its
 * definition (a packaged flow's source), or held by the credential channel.
 * What the clone door refuses on — never the value.
 */
export interface FlowCredentialHolding {
    readonly nodeId: string;
    readonly key: string;
    /** The class an administrator is told (`flowCredentialClassLabel`). */
    readonly label: string;
    readonly held: 'literal' | 'channel';
}

/**
 * [#11997] What the ADR-0005 overlay precedence decided for one bare flow name.
 *
 * Emitted only when a name had more than one contender at pull time. `armed` is
 * the body that is actually in the engine's flow map and will dispatch;
 * `shadowed` are the ones that lost, in the order the registry listed them.
 */
export interface FlowShadowingRecord {
    /** The bare name every contender claimed. */
    name: string;
    armed: FlowContender;
    shadowed: FlowContender[];
}

/**
 * [#17396] The two trigger kinds the deployment's scheduled-work switch
 * governs: the ones launched by a CLOCK rather than by a caller.
 *
 * `record_change` and `api` are deliberately absent and the line is not
 * arbitrary — both are fired by a request that already exists and already
 * carries an identity, so neither is the unbounded background load the switch
 * exists to bound. A kind added to `FlowTriggerKind` later is OUTSIDE the
 * switch until someone decides otherwise, which is the safe default: a new kind
 * silently falling under a default-OFF switch would be a capability that
 * disappears on arrival.
 *
 * Module-local: the same two tokens are the trigger package's own subject by
 * construction (it implements exactly these two), so publishing a shared
 * predicate would add a public name with one caller.
 */
export function isTimeTriggeredKind(triggerType: string): boolean {
    return triggerType === 'schedule' || triggerType === 'time_relative';
}
