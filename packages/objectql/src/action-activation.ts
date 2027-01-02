// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0126 §8 item 2] Durable activation ledger for PACKAGED ACTIONS —
 * `sys_metadata_activation` rows carrying `metadata_type: 'action'`.
 *
 * The maintainer's amendment ruling 3 (2026-08-25, verbatim and untranslated)
 * is the pull this implements:
 *
 * > 「动作 可能是需要开关的，因为有的 action 我不想启用。」
 *
 * ADR-0126 §8 item 2 then says how: *"same `sys_metadata_activation` ledger,
 * same §5 write authority, a consult point at action dispatch"* — the flow leg
 * generalized, ⛔ never a second mechanism. What the action leg does NOT get is
 * the clone half: §8 keeps it pre-chartered until real pull appears, so nothing
 * here copies, designates or links an artifact to another one.
 *
 * ## Row shape — ⛔ this module writes COLUMNS, never schema
 *
 * `metadata_type: 'action'` · `name` · `package_id` · `active`, exactly the
 * four ADR-0126 §4 declares (the object itself lives in
 * `packages/platform-objects`, which is why this leg needs zero `packages/spec`
 * surface). Two properties of that shape are load-bearing here:
 *
 *   - **There is no tenant column.** A row is DEPLOYMENT-level state — "this
 *     environment switched this action off" — owned by no organization. The
 *     table briefly carried a reserved, never-written organization column;
 *     it was dropped before it ever shipped. The object's declared
 *     `unique: 'global'` index over `(metadata_type, name)` is therefore the
 *     whole of the row identity, which is what lets
 *     {@link ObjectStoreActionActivationStore.setActive} treat "the row for this
 *     action" as at most one row.
 *   - **Absence of a row means ACTIVE.** Nothing here ever writes a row to say
 *     "active by default", and a `list()` returning nothing is the normal
 *     stock-boot state, not an error. Re-enabling updates the row to
 *     `active: true` rather than deleting it, so the ledger records the
 *     administrator's CHOICE instead of erasing it (§6 wall 3).
 *
 * ## What identifies an action here, and the one case it refuses to guess
 *
 * The ledger addresses an artifact by its **machine name** (§4), and ADR-0110
 * D1 says the same thing about actions: *"Identity is always the declarative
 * `name`; which key the handler happens to live under is derived from the
 * already-resolved declaration"*. So a row's `name` is `action.name` — never a
 * handler key, never a `<object>:<action>` composite (that would encode two
 * facts in a column declared to hold one, and the per-object dimension, like
 * the per-org one, is an additive column later if pull ever appears).
 *
 * The consequence is stated rather than hidden: two same-named actions on
 * different objects address ONE row. The write door refuses that case loudly
 * instead of silently disabling both — see `refuseAmbiguousActionActivation`
 * in `@objectstack/runtime`'s `/actions` domain, which is where a caller and a
 * resolvable object set exist to name.
 *
 * ## Relationship to the flow twin — ONE implementation now (#12350)
 *
 * `packages/services/service-automation/src/flow-activation-store.ts` is the
 * same ledger one tier up, landed first (#12296). The two briefly carried
 * independent copies of the §4 row contract, because neither direction of
 * import exists: `service-automation` does not depend on
 * `@objectstack/objectql`, and the engine must not depend on a service. #12350
 * closed that by moving the contract into `@objectstack/core` — the package
 * BOTH already depend on — as
 * {@link ObjectStoreMetadataActivationStore}.
 *
 * ⚠️ So the row semantics are NOT written in this file any more. Read them in
 * `@objectstack/core`'s `utils/metadata-activation-store.ts`; what stays here
 * is exactly what is ACTION-specific — the discriminator, the engine's
 * projection, and the refusal sentences below. The section headings above that
 * describe the row shape are kept because they are what an action author needs
 * in the file they open, but the code they describe has one home.
 *
 * ⛔ The code home is not the package that declares the OBJECT: `objectql`
 * does not depend on `@objectstack/platform-objects` and adding that edge
 * would invert the tiering. Where the object's REGISTRATION lives is a
 * different question with a different answer (`PlatformObjectsPlugin`, ruled
 * on #12359) — a composition decision, not a module-import one.
 *
 * ## Why the ENGINE holds the projection
 *
 * Because the engine plugin is the one place that is unconditionally present
 * wherever actions can execute — the same reasoning ADR-0110 D5 recorded when
 * it moved the action-governance inventory off `AppPlugin` ("registered
 * CONDITIONALLY … on the platform's own dev loop the inventory never ran").
 * An activation projection that some boots never hydrate is strictly worse
 * than that: a disabled action would ARM. The engine also owns the action
 * handler registry, so the projection sits beside the map it governs.
 */

import {
    InMemoryMetadataActivationStore,
    METADATA_ACTIVATION_TABLE,
    MetadataActivationClusterSync,
    ObjectStoreMetadataActivationStore,
    type MetadataActivationClusterLogger,
    type MetadataActivationRow,
    type MetadataActivationStore,
    type MetadataActivationStoreEngine,
    type MetadataActivationWriteOptions,
} from '@objectstack/core';
import type { IPubSub } from '@objectstack/spec/contracts';
import { describeTurnedOffPackagedItem } from '@objectstack/types';

/**
 * The ledger table. A NAME, not an import: this package does not depend on
 * `@objectstack/platform-objects` (which declares the object) and must not —
 * the same posture the flow twin takes, and the same one this engine already
 * takes for `sys_metadata` / `sys_secret`. Re-exported from `@objectstack/core`
 * so the two consumers cannot spell it differently (#12350).
 */
export const ACTION_ACTIVATION_TABLE = METADATA_ACTIVATION_TABLE;

/**
 * The ledger's `metadata_type` discriminator for this consumer. Every read and
 * write is scoped by it: the ledger is generic (ADR-0126 §4) and this module
 * never assumes it owns the table — flow rows share it today, permission rows
 * may later.
 */
const METADATA_TYPE = 'action';

/**
 * [ADR-0126 §4] One packaged action's install-level activation row, as the
 * engine sees it. The ledger's own columns are `metadata_type` / `name` /
 * `package_id` / `active`; `metadata_type` is fixed to `'action'` by the store,
 * so it never reaches the projection.
 *
 * An alias of the shared row (#12350): the ADR declares ONE row shape, so a
 * separate declaration here could only ever drift from it. `name` here is the
 * action's declarative machine name (ADR-0110 D1).
 */
export type ActionActivationRow = MetadataActivationRow;

/**
 * [ADR-0126 §8] The durable off-switch for packaged actions.
 *
 * Absence of a row means the packaged default — ACTIVE — so an engine with no
 * store attached, or a store with no rows, dispatches exactly as a stock boot
 * always has.
 */
export type ActionActivationStore = MetadataActivationStore;

/**
 * The exact slice of the engine this store needs: a keyed read, an insert and
 * an update. Deliberately WITHOUT `delete` — re-enabling updates the `active`
 * bit, it never removes the row (see the module header), and demanding only
 * what is used keeps every test double honest about that.
 */
export type ActionActivationStoreEngine = MetadataActivationStoreEngine;

/**
 * Options for one flip: the caller it is made on behalf of, elevated — the
 * shared ledger's write options, so the row and its audit row name who switched
 * the action (`@objectstack/core`'s `MetadataActivationWriteContext`).
 */
export type ActionActivationWriteOptions = MetadataActivationWriteOptions;

/**
 * In-memory {@link ActionActivationStore} — process-lifetime only, for tests
 * and for hosts with no durable plane. It is NOT a sanctioned production
 * off-switch: what it lacks versus the ObjectStore implementation is
 * DURABILITY, which is exactly the property ADR-0126 §6 wall 3 asks for.
 */
export class InMemoryActionActivationStore extends InMemoryMetadataActivationStore {}

/**
 * Durable {@link ActionActivationStore} backed by the `sys_metadata_activation`
 * object (ADR-0126 §4).
 *
 * A binding, not an implementation (#12350): it fixes the `metadata_type` and
 * nothing else — the §4 row semantics live once, in `@objectstack/core`. The
 * one-argument constructor is deliberate: a caller that had to pass the
 * discriminator could pass the wrong one, and the action leg has exactly one
 * correct value.
 *
 * All access uses a system context: the object is `managedBy: 'engine-owned'`
 * and declares `apiMethods: ['get', 'list']`, i.e. the generic data API cannot
 * write it at all — these rows are written by the ADR-0126 enable/disable door
 * and by nothing else.
 */
export class ObjectStoreActionActivationStore extends ObjectStoreMetadataActivationStore {
    constructor(engine: ActionActivationStoreEngine) {
        super(engine, METADATA_TYPE);
    }
}

/**
 * [ADR-0126 §8] The engine's local projection of the action activation ledger.
 *
 * ## Why a projection rather than a read per dispatch
 *
 * Every dispatch door already resolves a declaration, gates on ADR-0066 D4 and
 * loads the subject record; adding a datasource round-trip to each invocation
 * would make the off-switch cost proportional to traffic. The projection is
 * written from exactly two places — {@link hydrate} (from the ledger, at boot and
 * whenever another replica may have switched something:
 * {@link attachCluster}) and
 * {@link setActive} (which writes the durable row FIRST and updates the set only
 * after that write returns) — so it cannot drift into being an independent,
 * process-local off-switch, which is the env-wide toggle leak's mechanism ADR-0126 §7.2 retires.
 *
 * ⚠️ It is deliberately NOT re-read per `metadata:reloaded`: a reload
 * re-registers HANDLERS, and a re-registered handler must stay disabled. The
 * projection outliving the registry churn is the property the "survives
 * re-register" pin asserts.
 */
export class ActionActivationProjection {
    /**
     * Actions the ledger marks inactive, keyed by declarative name, each with
     * the package its row names (absent for an environment-authored action):
     * the refusal sentence reads it to tell a platform action, which Studio
     * offers no switch for, from an app's (objectstack#34724).
     */
    private readonly disabled = new Map<string, string | undefined>();
    private store: ActionActivationStore | null = null;
    /**
     * The last switch or ledger read under way: settles, and never rejects,
     * once it is done; absent while none is. {@link inTurn} queues behind it.
     */
    private lastSwitch: Promise<void> | undefined;
    /** The link to the other replicas' projections; absent until {@link attachCluster}. */
    private cluster: MetadataActivationClusterSync | undefined;

    /** Attach the durable ledger. Hosts call this at start(), after ObjectQL is up. */
    attach(store: ActionActivationStore): void {
        this.store = store;
    }

    /** Is a durable ledger attached — i.e. can a flip be made to persist? */
    get durable(): boolean {
        return this.store !== null;
    }

    /**
     * Load the ledger into the projection. Returns the names it switched off so
     * the host can say so in its boot audit.
     *
     * An empty ledger — the stock-boot case — disables nothing, which is
     * ADR-0126 §4's "an empty ledger changes nothing anywhere".
     *
     * The projection becomes exactly what the ledger says: an action whose row
     * is gone is armed again. In turn with {@link setActive}, so rows read
     * before a switch of this engine never overwrite it. A read that fails
     * changes nothing.
     */
    hydrate(): Promise<string[]> {
        const store = this.store;
        if (!store) return Promise.resolve([]);
        return this.inTurn(async () => {
            const rows = await store.list();
            // The last row read for a name decides, as it always has.
            const off = new Map<string, string | undefined>();
            for (const row of rows) {
                if (row.active) off.delete(row.name);
                else off.set(row.name, row.packageId);
            }
            this.disabled.clear();
            for (const [name, packageId] of off) this.disabled.set(name, packageId);
            return [...off.keys()];
        });
    }

    /**
     * Is this action armed for this installation? Absence of a row means the
     * packaged default — ACTIVE (§4).
     */
    isEnabled(name: string): boolean {
        return !this.disabled.has(name);
    }

    /** Every action name the ledger currently switches off (operability reads). */
    disabledNames(): string[] {
        return [...this.disabled.keys()];
    }

    /**
     * The package the ledger row of a switched-off action names, or
     * `undefined` when the action is not switched off or its row names none.
     */
    disabledPackageOf(name: string): string | undefined {
        return this.disabled.get(name);
    }

    /**
     * Flip one packaged action's activation — THE sanctioned off-switch.
     *
     * The durable row is written FIRST; a store that throws aborts the flip
     * with nothing changed in process, so the engine never reports an
     * activation state the ledger does not carry.
     *
     * ⛔ No in-process fallback. The flow twin degrades to a process-local flip
     * with a warning because `toggleFlow` is a service-contract method a host
     * with no ObjectQL still has to answer; this projection lives INSIDE
     * ObjectQL, so "there is no durable plane" is not a legitimate mode here —
     * it is a deployment whose ledger table was never registered or synced.
     * Reporting a durable install-wide switch that did not persist is the exact
     * failure ADR-0126 §6 wall 3 exists to close, so this throws instead.
     *
     * `options` reaches the store unchanged: the door that asked names its
     * caller there, and the store writes on that caller's behalf.
     *
     * Switches of one engine take turns, in call order: the row and the
     * projection of one are both written before the next starts. A database may
     * commit two writes in flight in one order and answer them in the other, so
     * two opposite switches sent together would otherwise leave the row and the
     * projection on different ones. A failed switch releases the next and
     * rejects its own caller only. Within one process ({@link cluster}
     * tells the other replicas once both are written); the flow twin is
     * `FlowSwitchOrder` in `@objectstack/service-automation`, kept as two small
     * copies because neither package can import the other.
     */
    async setActive(row: ActionActivationRow, options?: ActionActivationWriteOptions): Promise<void> {
        if (!this.store) {
            throw Object.assign(
                new Error(
                    `Cannot ${row.active ? 'enable' : 'disable'} packaged action '${row.name}' — no activation ledger is ` +
                    `attached to this engine (sys_metadata_activation, ADR-0126 §4), so the flip could not be made durable ` +
                    `and would silently revert on the next restart. Check that the ledger object is registered for this ` +
                    `deployment and that schema sync ran for its datasource.`,
                ),
                // ADR-0112 envelope: code AND status. The capability is absent
                // on this deployment, which is 503's meaning — not the caller's
                // fault, and retryable once the table exists.
                { code: 'SERVICE_UNAVAILABLE', status: 503 },
            );
        }
        const store = this.store;
        await this.inTurn(async () => {
            await store.setActive(row, options);
            if (row.active) this.disabled.delete(row.name);
            else this.disabled.set(row.name, row.packageId);
            this.cluster?.announce();
        });
    }

    /**
     * [ADR-0126 §4] `ObjectQL.attachActionActivationPubSub`: attach a cluster
     * pub/sub transport to the packaged-action switch. {@link setActive} then
     * tells the other replicas, and a peer's switch makes this projection read
     * the shared ledger again. Called by `MetadataClusterBridgePlugin` in
     * `@objectstack/service-cluster` at `kernel:ready` (lane 7 of
     * `content/docs/kernel/cluster.mdx` §6.2), which finds the engine's member
     * by name, so neither package depends on the other.
     *
     * While attached the ledger is also read on a timer, because the bus
     * delivers at most once: see {@link MetadataActivationClusterSync}.
     *
     * @param logger the engine's logger, read at call time.
     * @returns a disposer that detaches the transport.
     */
    attachCluster(pubsub: IPubSub, nodeId: string, logger: () => MetadataActivationClusterLogger): () => void {
        this.cluster ??= new MetadataActivationClusterSync({
            metadataType: METADATA_TYPE,
            refresh: () => this.hydrate(),
            logger,
        });
        return this.cluster.attach(pubsub, nodeId);
    }

    /**
     * `ObjectQL.resyncActionActivationPubSub`: the cluster connection came back
     * after an outage, so the ledger is read again. A no-op until a transport
     * is attached.
     */
    resyncCluster(): Promise<void> {
        return this.cluster?.resync() ?? Promise.resolve();
    }

    /** Run `task` once every earlier one has settled; its failure reaches its own caller only. */
    private inTurn<T>(task: () => Promise<T>): Promise<T> {
        const outcome = this.lastSwitch === undefined ? task() : this.lastSwitch.then(task);
        const done = outcome.then(() => undefined, () => undefined);
        this.lastSwitch = done;
        void done.then(() => {
            if (this.lastSwitch === done) this.lastSwitch = undefined;
        });
        return outcome;
    }

    /**
     * The refusal SENTENCE a disabled action is answered with, produced once
     * here so both dispatch doors state it identically (the flow twin's
     * `describeDisabledFlow` shape).
     *
     * [#27842] It is written for the person who clicked the button, and it is
     * what their red toast reads: what happened, who can undo it and where,
     * and what they can do meanwhile. It carries no system table, no ADR and
     * no tracker number (AGENTS.md: a runtime string carries the lesson, not
     * its citation). The machine half stays where a machine reads it: the
     * envelope's `ACTION_DISABLED` code and 409, and the log line the engine
     * writes when a door asks for this sentence
     * (`ObjectQL.describeDisabledAction`), which names the ledger and
     * ADR-0126 §8.
     *
     * ⛔ Never a clone: action-clone is not chartered (ADR-0126 §8 item 2), so
     * recommending one would advertise machinery that does not exist. Using
     * another action is open exactly as it is today, and that is what it says.
     *
     * The name is not in the sentence: the caller named the action it asked
     * for, and a machine name read in a toast is not plain language. The
     * parameter stays so the doors' call is unchanged.
     *
     * [#27966] The sentence itself is `describeTurnedOffPackagedItem`
     * (`@objectstack/types`), the one the flow refusal reads as too, so the
     * two switched-off packaged items are stated in one shape, not two that
     * agree today.
     *
     * `platform` is the caller's verdict that the row's package is a kernel
     * package (`ObjectQL.describeDisabledAction` judges it against the
     * registry): Studio offers no switch for a platform action (ADR-0146 D4
     * as amended 2026-11-17), so that sentence names the activation door
     * instead (maintainer ruling 6944409840).
     */
    describeDisabled(_name: string, platform = false): string {
        return describeTurnedOffPackagedItem('action', { platform });
    }
}
