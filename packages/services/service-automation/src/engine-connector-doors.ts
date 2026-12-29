// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 1] The credential and connection doors of `AutomationEngine`,
 * and the state behind them: the flow credential source, the connector sync
 * executor, the connector credential and connection doors, and the resolver an
 * `api` flow's named hook secret is read through.
 *
 * {@link ConnectorDoorsModule} OWNS that state. The engine builds one in its
 * constructor and keeps it in a private field; each public door of the engine
 * is a one-line delegation to the method of the same name here, and the
 * method's docblock on the engine is its contract. The module reads three
 * things it does not own, each through a getter thunk the engine hands its
 * constructor: the engine's slot table and flow map, read at call time, and the
 * refusal the engine answers for a flow name two packages hold.
 *
 * The module imports `engine.ts` for nothing, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type {
    ConnectorSourcePullRequest,
    ConnectorSourcePullResult,
    SyncPurgeRequest,
    SyncPurgeStarted,
    SyncRunStarted,
    ConnectorCredentialRef,
    ConnectorCredentialSetRequest,
    ConnectorCredentialClearRequest,
    ConnectorConnectionState,
    ConnectorConnectionRequest,
    ConnectorConnectionBegin,
    ConnectorConnectionCallbackRequest,
    IPubSub,
} from '@objectstack/spec/contracts';
import type { FlowParsed } from '@objectstack/spec/automation';
import { API_TRIGGER_SECRET_REF_KEY, apiTriggerSecretRefOf } from '@objectstack/spec/automation';
import { PackageScopedNameRefusedError } from '@objectstack/core';
import { FlowCredentialUnresolvableError } from './flow-credential-channel.js';
import { FLOW_HOOK_SECRET_KEY, flowCredentialClassLabel, flowCredentialPositions } from './flow-credential-projection.js';
import type { SyncPullStartRequest } from './sync-pull-start.js';
export type { SyncPullStartRequest };
import type { FlowSlotsModule } from './engine-flow-slots.js';
import { isPlatformEnvName, platformEnvNameReason } from '@objectstack/spec/shared';
import { defaultEnvCredentialResolver, type CredentialResolver } from './credential-resolver.js';
import type { AutomationEngineOptions } from './engine-run-log.js';
import type {
    FlowCredentialSource,
    ConnectorCredentialDoor,
    ConnectorConnectionDoor,
    FlowCredentialHolding,
} from './engine-registration.js';

/** The connector sync executor {@link ConnectorDoorsModule.pullConnectorSource} serves. */
export type ConnectorPullSource = (request: ConnectorSourcePullRequest) => Promise<ConnectorSourcePullResult>;

/** The start {@link ConnectorDoorsModule.startConnectorSourcePull} serves. */
export type ConnectorPullStartSource = (request: SyncPullStartRequest) => Promise<SyncRunStarted>;

/** The purge {@link ConnectorDoorsModule.purgeSyncedRows} serves. */
export type SyncPurgeSource = (request: SyncPurgeRequest) => Promise<SyncPurgeStarted>;

/** The credential and connection doors of one `AutomationEngine`, and the state they read. */
export class ConnectorDoorsModule {
    /** [#20790] The write-only flow credential channel — see `AutomationEngine#setFlowCredentialSource`. */
    private flowCredentialSource?: FlowCredentialSource;
    /** Does any package's flow of this name hold the position? Asked only of a registration, whose slot is not known. */
    private heldForAnyPackage?: FlowCredentialSource['holds'];
    /** [#20281 stage ③] The connector sync executor — see `AutomationEngine#setConnectorPullSource`. */
    private connectorPullSource?: ConnectorPullSource;
    /** [ADR-0153 D7] The start of a pull — see `AutomationEngine#setConnectorPullSource`. */
    private connectorPullStartSource?: ConnectorPullStartSource;
    /** [ADR-0153 D4] The purge — see `AutomationEngine#setSyncPurgeSource`. */
    private syncPurgeSource?: SyncPurgeSource;
    /** [#27237] The connector credential door — see `AutomationEngine#setConnectorCredentialDoor`. */
    private connectorCredentialDoor?: ConnectorCredentialDoor;
    /** ADR-0143 D5 — the connector connection door — see `AutomationEngine#setConnectorConnectionDoor`. */
    private connectorConnectionDoor?: ConnectorConnectionDoor;
    /** Reads an `api` flow's `config.secretRef` per post — {@link AutomationEngineOptions.credentialResolver}. */
    private readonly credentialResolver: CredentialResolver;

    /**
     * @param options the engine's construction options; only `credentialResolver` is read.
     * @param slots the engine's slots module, read when a door asks it: the slot table, the package whose stored
     *   flow a slot holds, and the refusal of a bare name two packages hold.
     * @param flows the engine's registered flows, read when a door asks them.
     */
    constructor(
        options: Pick<AutomationEngineOptions, 'credentialResolver'> | undefined,
        private readonly slots: () => Pick<FlowSlotsModule, 'readFlowSlots' | 'storedFlowPackage' | 'sharedFlowNameRefusal'>,
        private readonly flows: () => ReadonlyMap<string, FlowParsed>,
    ) {
        this.credentialResolver = options?.credentialResolver ?? defaultEnvCredentialResolver;
    }

    /** `AutomationEngine#setFlowCredentialSource`; the method's docblock there is its contract. */
    setFlowCredentialSource(source: FlowCredentialSource | undefined): void {
        // [ADR-0150 D8 row R9, #31696] Asked by slot key, answered by the
        // flow's name and — for a name two packages hold — its package. A
        // bare name two packages hold names neither flow, so it is refused
        // (409, naming both), as at every bare door.
        const at = (key: string): [string, string | undefined] => {
            const flowSlots = this.slots().readFlowSlots();
            const slot = flowSlots.slot(key);
            if (!slot) {
                if (flowSlots.isShared(key)) {
                    throw new PackageScopedNameRefusedError(this.slots().sharedFlowNameRefusal(key, null));
                }
                return [key, undefined];
            }
            if (!flowSlots.isShared(slot.name)) return [slot.name, undefined];
            // A flow a package stores can sit in the slot no package names.
            return [slot.name, slot.packageId ?? this.slots().storedFlowPackage(key) ?? ''];
        };
        // [S3] A source that does not answer by package is never asked for a
        // slot of a shared name: it fails closed, naming the slot.
        const scoped = source?.readsByPackage === true;
        const unscopedRefusal = (name: string, flowPackage: string) => {
            const others = this.slots().readFlowSlots().slotsOf(name)
                .map((slot) => slot.packageId ?? '')
                .filter((packageId) => packageId !== flowPackage);
            return new FlowCredentialUnresolvableError(
                `Flow '${name}' of package "${flowPackage}": its credentials cannot be read. `
                    + `${others.map((p) => `Package "${p}"`).join(', ')} also ${others.length === 1 ? 'holds' : 'hold'} a flow `
                    + `named '${name}', and the flow credential source attached to this engine reads by flow name alone, `
                    + 'so it could answer another package\'s secret. Nothing was read. Attach a source that reads by '
                    + 'package (FlowCredentialSource.readsByPackage).',
            );
        };
        this.heldForAnyPackage = source && ((name, nodeId, key) => source.holds(name, nodeId, key));
        this.flowCredentialSource = source && {
            readsByPackage: true,
            holds: (key, nodeId, credentialKey) => {
                const [name, flowPackage] = at(key);
                if (flowPackage === undefined) return source.holds(name, nodeId, credentialKey);
                // [S1] By name alone, a "no" means no package holds one, so an unsigned node runs.
                return scoped ? source.holds(name, nodeId, credentialKey, flowPackage) : source.holds(name, nodeId, credentialKey);
            },
            held: (key) => {
                const [name, flowPackage] = at(key);
                if (flowPackage === undefined) return source.held(name);
                if (!scoped) throw unscopedRefusal(name, flowPackage);
                return source.held(name, flowPackage);
            },
            resolve: async (key, nodeId, credentialKey) => {
                const [name, flowPackage] = at(key);
                if (flowPackage === undefined) return source.resolve(name, nodeId, credentialKey);
                if (!scoped) throw unscopedRefusal(name, flowPackage);
                return source.resolve(name, nodeId, credentialKey, flowPackage);
            },
        };
    }

    /** `AutomationEngine#setConnectorPullSource`; the method's docblock there is its contract. */
    setConnectorPullSource(source: ConnectorPullSource | undefined, start?: ConnectorPullStartSource): void {
        this.connectorPullSource = source;
        this.connectorPullStartSource = start;
    }

    /** `AutomationEngine#pullConnectorSource`; the method's docblock there is its contract. */
    async pullConnectorSource(request: ConnectorSourcePullRequest): Promise<ConnectorSourcePullResult> {
        if (!this.connectorPullSource) {
            // ADR-0112: the code the executor itself answers for "cannot pull
            // now" (a degraded connector), so a caller branches on one pair.
            throw Object.assign(
                new Error(
                    `[Automation] pullConnectorSource('${request.mapping}'): this automation engine has no connector sync `
                    + 'executor attached — it is attached by AutomationServicePlugin at init(); a bare engine cannot pull. Nothing was pulled.',
                ),
                { code: 'SERVICE_UNAVAILABLE', status: 503 },
            );
        }
        return this.connectorPullSource(request);
    }

    /** `AutomationEngine#startConnectorSourcePull`; the method's docblock there is its contract. */
    async startConnectorSourcePull(request: SyncPullStartRequest): Promise<SyncRunStarted> {
        if (!this.connectorPullStartSource) {
            throw Object.assign(
                new Error(
                    `[Automation] startConnectorSourcePull('${request.mapping}'): this automation engine has no connector sync `
                    + 'executor attached — it is attached by AutomationServicePlugin at init(). Nothing was pulled.',
                ),
                { code: 'SERVICE_UNAVAILABLE', status: 503 },
            );
        }
        return this.connectorPullStartSource(request);
    }

    /** `AutomationEngine#setSyncPurgeSource`; the method's docblock there is its contract. */
    setSyncPurgeSource(source: SyncPurgeSource | undefined): void {
        this.syncPurgeSource = source;
    }

    /** `AutomationEngine#purgeSyncedRows`; the method's docblock there is its contract. */
    async purgeSyncedRows(request: SyncPurgeRequest): Promise<SyncPurgeStarted> {
        if (!this.syncPurgeSource) {
            throw Object.assign(
                new Error(
                    `[Automation] purgeSyncedRows('${request.object}'): this automation engine has no purge attached — `
                    + 'it is attached by AutomationServicePlugin at init(). Nothing was removed.',
                ),
                { code: 'SERVICE_UNAVAILABLE', status: 503 },
            );
        }
        return this.syncPurgeSource(request);
    }

    /** `AutomationEngine#setConnectorCredentialDoor`; the method's docblock there is its contract. */
    setConnectorCredentialDoor(door: ConnectorCredentialDoor | undefined): void {
        this.connectorCredentialDoor = door;
    }

    /** [#27237] The door, or the refusal a bare engine answers: nothing here can store a credential. */
    private requireConnectorCredentialDoor(verb: string): ConnectorCredentialDoor {
        if (this.connectorCredentialDoor) return this.connectorCredentialDoor;
        throw Object.assign(
            new Error(
                `[Automation] ${verb}: this automation engine has no connector credential door attached — it is attached by `
                + 'AutomationServicePlugin at init(); a bare engine has no declared connectors and no credential store.',
            ),
            { code: 'SERVICE_UNAVAILABLE', status: 503 },
        );
    }

    /** `AutomationEngine#attachConnectorCredentialPubSub`; the method's docblock there is its contract. */
    attachConnectorCredentialPubSub(pubsub: IPubSub, nodeId: string): () => void {
        return this.requireConnectorCredentialDoor('attachConnectorCredentialPubSub()').attachClusterPubSub(pubsub, nodeId);
    }

    /** `AutomationEngine#resyncConnectorCredentialPubSub`; the method's docblock there is its contract. */
    async resyncConnectorCredentialPubSub(): Promise<void> {
        await this.requireConnectorCredentialDoor('resyncConnectorCredentialPubSub()').resyncFromCluster?.();
    }

    /** `AutomationEngine#listConnectorCredentialRefs`; the method's docblock there is its contract. */
    async listConnectorCredentialRefs(): Promise<ConnectorCredentialRef[]> {
        return this.requireConnectorCredentialDoor('listConnectorCredentialRefs()').list();
    }

    /** `AutomationEngine#setConnectorCredential`; the method's docblock there is its contract. */
    async setConnectorCredential(request: ConnectorCredentialSetRequest): Promise<ConnectorCredentialRef> {
        return this.requireConnectorCredentialDoor(`setConnectorCredential('${request.ref}')`).set(request);
    }

    /** `AutomationEngine#clearConnectorCredential`; the method's docblock there is its contract. */
    async clearConnectorCredential(request: ConnectorCredentialClearRequest): Promise<ConnectorCredentialRef> {
        return this.requireConnectorCredentialDoor(`clearConnectorCredential('${request.ref}')`).clear(request);
    }

    /** `AutomationEngine#setConnectorConnectionDoor`; the method's docblock there is its contract. */
    setConnectorConnectionDoor(door: ConnectorConnectionDoor | undefined): void {
        this.connectorConnectionDoor = door;
    }

    /** ADR-0143 D5 — the door, or the refusal a bare engine answers: nothing here can connect an instance. */
    private requireConnectorConnectionDoor(verb: string): ConnectorConnectionDoor {
        if (this.connectorConnectionDoor) return this.connectorConnectionDoor;
        throw Object.assign(
            new Error(
                `[Automation] ${verb}: this automation engine has no connector connection door attached — it is attached by `
                + 'AutomationServicePlugin at init(); a bare engine has no declared connectors and no connection store.',
            ),
            { code: 'SERVICE_UNAVAILABLE', status: 503 },
        );
    }

    /** `AutomationEngine#getConnectorConnection`; the method's docblock there is its contract. */
    async getConnectorConnection(request: ConnectorConnectionRequest): Promise<ConnectorConnectionState> {
        return this.requireConnectorConnectionDoor(`getConnectorConnection('${request.connector}')`).get(request);
    }

    /** `AutomationEngine#beginConnectorConnection`; the method's docblock there is its contract. */
    async beginConnectorConnection(request: ConnectorConnectionRequest): Promise<ConnectorConnectionBegin> {
        return this.requireConnectorConnectionDoor(`beginConnectorConnection('${request.connector}')`).begin(request);
    }

    /** `AutomationEngine#completeConnectorConnection`; the method's docblock there is its contract. */
    async completeConnectorConnection(request: ConnectorConnectionCallbackRequest): Promise<ConnectorConnectionState> {
        return this.requireConnectorConnectionDoor('completeConnectorConnection()').complete(request);
    }

    /** `AutomationEngine#revokeConnectorConnection`; the method's docblock there is its contract. */
    async revokeConnectorConnection(request: ConnectorConnectionRequest): Promise<ConnectorConnectionState> {
        return this.requireConnectorConnectionDoor(`revokeConnectorConnection('${request.connector}')`).revoke(request);
    }

    /** `AutomationEngine#holdsFlowCredential`; the method's docblock there is its contract. */
    holdsFlowCredential(flowName: string, nodeId: string, key: string): boolean {
        return this.flowCredentialSource?.holds(flowName, nodeId, key) ?? false;
    }

    /** `AutomationEngine#resolveFlowCredential`; the method's docblock there is its contract. */
    async resolveFlowCredential(flowName: string, nodeId: string, key: string): Promise<string | undefined> {
        if (!this.flowCredentialSource) return undefined;
        return this.flowCredentialSource.resolve(flowName, nodeId, key);
    }

    /** `AutomationEngine#flowCredentialHoldings`; the method's docblock there is its contract. */
    flowCredentialHoldings(name: string): FlowCredentialHolding[] {
        // [#31696] By name, or by the key of one slot of a name two packages
        // hold (the clone door, for the flow its address names). The bare
        // shared name names neither flow, and a key no slot is filed under
        // names none: no body is filed under either.
        const flow = this.flows().get(name);
        if (!flow) return [];
        const out: FlowCredentialHolding[] = [];
        const seen = new Set<string>();
        for (const position of flowCredentialPositions(flow)) {
            const id = JSON.stringify([position.nodeId, position.key]);
            if (position.form === 'value') {
                seen.add(id);
                out.push({ nodeId: position.nodeId, key: position.key, label: flowCredentialClassLabel(position.key), held: 'literal' });
            }
        }
        for (const { nodeId, key } of this.flowCredentialSource?.held(name) ?? []) {
            const id = JSON.stringify([nodeId, key]);
            if (seen.has(id)) continue;
            out.push({ nodeId, key, label: flowCredentialClassLabel(key), held: 'channel' });
        }
        return out;
    }

    /**
     * [#20790] The verification-time reader for an `api` flow's hook secret, or
     * `undefined` when the flow has none to verify with — the binding then
     * carries no resolver and both registration doors refuse it, exactly as
     * before.
     *
     * Q3 A, as ruled: a packaged flow's literal stays its author's source of
     * truth, and at verification the channel's row wins where one exists. So
     * a LITERAL start-node secret yields a reader that asks the channel only
     * when the channel's index says it holds that position (the `http` node's
     * shape — both doors read one rule), and otherwise answers the literal
     * without touching the channel; a WITHHELD one (the key absent — every
     * flow stored through the metadata save door) yields one only when the
     * channel holds it; a cleared or unusable one yields none.
     *
     * A HELD secret that does not come back still rejects — it is never
     * verified against the literal. The index is per process: a row written
     * after its last refresh (boot, `kernel:ready`, `metadata:reloaded`, every
     * channel write in this process) loses to the literal until the next
     * refresh, exactly as at the `http` node.
     *
     * A secret NAMED by `config.secretRef` (the form an app package ships, so
     * no credential is published with it) yields a reader that asks
     * {@link credentialResolver} for that name at every post, and never the
     * channel. A name that resolves to nothing rejects with
     * `FlowCredentialUnresolvableError`, which the trigger answers `503` and
     * logs naming the flow and the reference; a reference the spec refuses
     * yields no reader, so the flow is refused at registration.
     */
    hookSecretResolver(
        flowName: string,
        startNodeId: string | undefined,
        config: Record<string, unknown>,
    ): (() => Promise<string | undefined>) | undefined {
        const source = this.flowCredentialSource;
        const written = Object.prototype.hasOwnProperty.call(config, FLOW_HOOK_SECRET_KEY);
        // A secret NAMED by `config.secretRef`: the deployment fills the name, and
        // it is read through the credential resolver at every post — never the
        // channel, whose row for this position the save door removes once the
        // definition names its secret instead. A name with no value refuses that
        // post as unavailable; a reference the spec does not accept (or one beside
        // a literal, which `FlowSchema` refuses) yields no reader, so the flow is
        // refused at registration rather than armed on a guess.
        if (Object.prototype.hasOwnProperty.call(config, API_TRIGGER_SECRET_REF_KEY)) {
            const ref = apiTriggerSecretRefOf(config);
            if (ref === undefined || written) return undefined;
            const resolve = this.credentialResolver;
            return async () => {
                const value = await resolve(ref);
                if (typeof value === 'string' && value.trim() !== '') return value;
                if (isPlatformEnvName(ref)) {
                    throw new FlowCredentialUnresolvableError(
                        `Flow '${flowName}': every post is refused, because the \`config.secretRef\` ${platformEnvNameReason(ref)}.`,
                    );
                }
                throw new FlowCredentialUnresolvableError(
                    `Flow '${flowName}': its inbound hook secret is named by \`config.secretRef\` '${ref}', which resolved `
                        + 'to no value, so every post is refused until the deployment fills it. Set the '
                        + `'${ref}' environment variable, or serve '${ref}' from the host's credential resolver `
                        + '(AutomationServicePluginOptions.credentialResolver).',
                );
            };
        }
        const literal = typeof config.secret === 'string' && config.secret.trim() !== '' ? config.secret : undefined;
        if (written && literal === undefined) return undefined;
        if (!source || startNodeId === undefined) {
            return literal === undefined ? undefined : async () => literal;
        }
        // A registration is judged by the bare name, before its slot is known.
        // Under a name two packages hold, that some package holds a secret lets
        // it through; the slot's own arming asks again, for its package. Also
        // while only the first of the two has its slot, under the bare name:
        // that slot is another flow's, so only the flow registered in it
        // (known by its own `config`) is judged by what its package holds.
        const registered = this.flows().get(flowName)?.nodes.some((node) => node.config === config) === true;
        const holds = !registered && this.slots().readFlowSlots().isShared(flowName) ? this.heldForAnyPackage! : source.holds;
        if (literal === undefined && !holds(flowName, startNodeId, FLOW_HOOK_SECRET_KEY)) return undefined;
        return async () => {
            if (literal !== undefined && !source.holds(flowName, startNodeId, FLOW_HOOK_SECRET_KEY)) return literal;
            return (await source.resolve(flowName, startNodeId, FLOW_HOOK_SECRET_KEY)) ?? literal;
        };
    }
}
