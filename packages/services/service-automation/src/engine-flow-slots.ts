// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 9] Flow slots and holders: the `(package, name)` slot table
 * and the records beside it — the shared-slot declines said, where each
 * moved key went, the loader's readers and their defaults, the flow and
 * connector name resolvers and the boot's holder seal — owned by
 * {@link FlowSlotsModule}, one per engine, with every member that reads them:
 * the slot keys, arming holders, packaged flow ownership and defaults, and
 * the name and connector-instance resolution.
 *
 * It was the stateless facet `FlowSlotsFacet` (#38667), whose bodies read the
 * engine through a host its static block built; the state now lives here, so
 * each body reads its own fields and calls its own members. What it reads of
 * another module — the trigger registries and connector instances
 * (`ExtensionsModule`), the enablement gate and its package-less binds
 * (`EnablementModule`), the run log (`RunModule`), the parked runs
 * (`SuspensionModule`) and the flow catalogue (`FlowCatalogModule`) — is
 * handed to its constructor as a getter thunk (a field) or a forwarding
 * arrow (a method), read at call time.
 *
 * `index.ts` re-exports nothing from this module.
 */

import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult } from '@objectstack/spec/contracts';
import type { RegistrationCheckRefusal } from './flow-registration-checks.js';
import type { PackageScopedRefusal, PackageScopedResolution } from '@objectstack/objectql';
import { packageScopedRefusalMessage, PackageScopedNameRefusedError } from '@objectstack/core';
import { ENVIRONMENT_ADDRESS_SEGMENT } from '@objectstack/spec/kernel';
import { FlowSlotTable, isSlotKeySpelling, unfiledFlowKey, type FlowKeyMove, type FlowSlot } from './flow-slots.js';
import type {
    FlowContender,
    PackagedFlowSource,
    PackagedFlowDefaultSource,
    ConnectorInstanceResolution,
    ConnectorNameResolver,
    FlowNameResolver,
} from './engine-registration.js';
import type { Logger } from '@objectstack/spec/contracts';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { RunModule } from './engine-run.js';
import type { EnablementModule } from './engine-enablement.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';

export class FlowSlotsModule {
    /**
     * [ADR-0150 D4, #31696] Which `(package, name)` slot each key of
     * {@link flows} files, and the key each slot is filed under — see
     * ./flow-slots.ts. Two packages' same-named flows are two slots, both
     * armed; a bare name two slots hold is refused at every bare entry point,
     * naming both, and never picks one.
     */
    // [#32183, R4-G] `heldByMany` reads every holder, a disabled package's
    // included: a disable keeps that package's slot armed, so it never folds
    // a shared name back to one bare entry (`main`'s answer). [#33893;
    // amendment 7] `coHeldByDisabled`: so is the key of a holder whose
    // co-holders are disabled, which the boot pull files alone and a disabled
    // co-holder's withdrawal leaves alone; it keeps its qualified key until the
    // registry no longer holds the name twice ({@link placeFlowSlot} folds it).
    private readonly flowSlots = new FlowSlotTable(
        (name) => this.durableFlowHolder(name)?.status === 'refused',
        (name) => this.durableFlowHolder(name)?.status === 'refused' && this.flowHolder(name)?.status !== 'refused',
        (name) => {
            const held = this.durableFlowHolder(name);
            return held?.status === 'resolved' && held.holder.kind === 'package' ? held.holder.packageId : undefined;
        },
    );
    /** [#31696] Slot keys whose trigger decline (`ExtensionsModule#activateFlowTrigger`) has been said. */
    private readonly sharedSlotTriggerWarned = new Set<string>();
    /**
     * [#31696] Where each key a slot change moved off went, for a run still
     * in flight under its start key ({@link flowKeyNow}). A key moved onto
     * drops its own entry, so the chain never loops.
     */
    private readonly movedFlowKeys = new Map<string, string>();
    /**
     * [#20761] The reader over the loader's set — see
     * {@link setPackagedFlowSource}. `undefined` until a host attaches one, and
     * with none attached NO flow is packaged: an engine no loader feeds holds
     * no flow a managed package loaded.
     */
    private packagedFlowSource?: PackagedFlowSource;
    /** [#34655] The reader over the loader's bodies' defaults — see {@link setPackagedFlowDefaultSource}. */
    private packagedFlowDefaultSource?: PackagedFlowDefaultSource;
    /**
     * [#34655, L2 N9] What {@link packagedFlowDefaultSource} answered for an
     * armed body, so {@link EnablementModule.isFlowEnabled} never reads the loader's set:
     * keyed by the body {@link registerFlow} armed, which is a new object on
     * every registration, so a registration asks again. A re-sync does not
     * always re-register (L2 S4: the `metadata:reloaded` re-sync keeps a body
     * the metadata-mutation sync armed from the same stored row, and keeps
     * the body it had when a re-registration throws), and the answer depends
     * on the loader's set, not on the body. So the map is replaced whenever
     * either reader is attached and at every re-sync
     * ({@link refreshPackagedFlowDefaults}), which also re-judges the flows
     * whose answer moved.
     */
    private packagedFlowDefaults = new WeakMap<FlowParsed, { readonly value: boolean | undefined }>();
    /**
     * [ADR-0150 D3] The reader that answers which item a bare flow name means
     * for a caller — see {@link setFlowNameResolver}. `undefined` until a host
     * attaches one; with none, the engine's own flow map is the only holder it
     * knows, as before.
     */
    private flowNameResolver?: FlowNameResolver;
    /**
     * [ADR-0150 D3] The reader that answers which declared connector instance a
     * bare name means for a caller — see {@link setConnectorNameResolver}.
     */
    private connectorNameResolver?: ConnectorNameResolver;
    /**
     * [#31696, ADR-0150 D4, epic red line 1] Have this boot's flow holders
     * converged ({@link sealFlowHolders})? Before, packages arrive in boot
     * order (code packages at the pull, installed ones at `kernel:ready`), so
     * a second holder never binds a package-less disable row to the first:
     * the row reads as one first read under two holders.
     */
    private flowHoldersSealed = false;

    /**
     * Built once, by the `AutomationEngine` constructor. Every argument after
     * the collaborators holder is another module's, handed over as a getter
     * thunk (a field) or a forwarding arrow (a method), read at call time:
     * the flow catalogue's held flows and arms and its rekey; the connector
     * instances and the trigger arming gate (`ExtensionsModule`); the
     * enablement gate, its package-less binds, the subflow callers' re-judge
     * and its rekey (`EnablementModule`); the run log's keyed execute and
     * rekey (`RunModule`); and the parked runs' rekey (`SuspensionModule`).
     */
    constructor(
        private readonly collaborators: EngineCollaborators,
        private readonly readFlows: () => ReturnType<FlowCatalogModule['readFlows']>,
        private readonly readFlowArms: () => ReturnType<FlowCatalogModule['readFlowArms']>,
        private readonly readConnectors: () => ReturnType<ExtensionsModule['readConnectors']>,
        private readonly rekeyCatalog: FlowCatalogModule['rekeyFlow'],
        private readonly flowKeyOfRun: FlowCatalogModule['flowKeyOfRun'],
        private readonly activateFlowTrigger: ExtensionsModule['activateFlowTrigger'],
        private readonly deactivateFlowTrigger: ExtensionsModule['deactivateFlowTrigger'],
        private readonly isFlowEnabled: EnablementModule['isFlowEnabled'],
        private readonly bindPackagelessActivation: EnablementModule['bindPackagelessActivation'],
        private readonly refusePackagelessBind: EnablementModule['refusePackagelessBind'],
        private readonly rejudgeSubflowCallers: EnablementModule['rejudgeSubflowCallers'],
        private readonly rekeyEnablement: EnablementModule['rekeyFlow'],
        private readonly executeKey: RunModule['executeKey'],
        private readonly rekeyFlow: RunModule['rekeyFlow'],
        private readonly rekeySuspensions: SuspensionModule['rekeyFlow'],
    ) {}

    private get logger(): Logger { return this.collaborators.logger; }
    private get flows(): ReturnType<FlowCatalogModule['readFlows']> { return this.readFlows(); }
    private get flowArms(): ReturnType<FlowCatalogModule['readFlowArms']> { return this.readFlowArms(); }
    private get connectors(): ReturnType<ExtensionsModule['readConnectors']> { return this.readConnectors(); }

    /** The slot table, for the modules that read it (each through a getter thunk). */
    readFlowSlots(): FlowSlotTable {
        return this.flowSlots;
    }

    /** The flow name resolver the host attached, or `undefined` — see {@link setFlowNameResolver}. */
    readFlowNameResolver(): FlowNameResolver | undefined {
        return this.flowNameResolver;
    }

    /**
     * [#31696] Record that the shared-slot trigger decline for `key` is said:
     * `true` the first time (the arming gate says it then), `false` after.
     */
    warnSharedSlotOnce(key: string): boolean {
        if (this.sharedSlotTriggerWarned.has(key)) return false;
        this.sharedSlotTriggerWarned.add(key);
        return true;
    }

    /** [#31696] Forget the shared-slot decline said for `key`, so a later share says it again. */
    forgetSharedSlot(key: string): void {
        this.sharedSlotTriggerWarned.delete(key);
    }

    /** The body of `AutomationEngine#sealFlowHolders`; the method's docblock there is its contract. */
    sealFlowHolders(): void {
        this.flowHoldersSealed = true;
    }

    /** The body of `AutomationEngine#getFlowSlots`; the method's docblock there is its contract. */
    getFlowSlots(name: string): FlowSlot[] {
        return this.flowSlots.slotsOf(name);
    }

    /** The body of `AutomationEngine#flowSlotKey`; the method's docblock there is its contract. */
    flowSlotKey(packageId: string | null, name: string): string | undefined {
        return this.flowSlots.keyOf(name, packageId);
    }

    /** The body of `AutomationEngine#setFlowNameResolver`; the method's docblock there is its contract. */
    setFlowNameResolver(resolver: FlowNameResolver | undefined): void {
        this.flowNameResolver = resolver;
    }

    /** The body of `AutomationEngine#setConnectorNameResolver`; the method's docblock there is its contract. */
    setConnectorNameResolver(resolver: ConnectorNameResolver | undefined): void {
        this.connectorNameResolver = resolver;
    }

    /**
     * [ADR-0150 D4, #31696] The package whose item a registration is — the
     * slot it is held in — or `undefined` for a body no package holds (an
     * environment-authored row, a write door's body), which lands in the
     * name's one slot ({@link placeFlowSlot}).
     */
    flowArmHolder(name: string, arm: FlowContender): string | undefined {
        if (arm.holder) return arm.holder;
        if (arm.source === 'package') return arm.packageId || undefined;
        if (arm.source === 'override') {
            const keys = this.flowSlots.keysOf(name);
            if (keys.length === 1) return this.flowSlots.slot(keys[0])?.packageId ?? this.loaderOwnerOf(name);
            // Two slots and no `holder`: no package's, so placeFlowSlot refuses it.
            return keys.length === 0 ? this.loaderOwnerOf(name) : undefined;
        }
        return undefined;
    }

    /** The loader's set's one owner of the bare name, asked by name alone. */
    loaderOwnerOf(name: string): string | undefined {
        const owner = this.packagedFlowSource?.(name);
        return typeof owner === 'string' && owner !== '' ? owner : undefined;
    }

    /**
     * [ADR-0150 D4, #31696] The key `name`'s registration is filed under,
     * creating the slot when it is new. A package's body goes in its own slot
     * (taking over a package-less one: D4, that flow is its customization,
     * unless it is another package's own stored flow); a
     * second package's slot moves the incumbent's records to its qualified
     * key ({@link moveFlowRecords}). A body no package holds goes in the
     * name's one slot, and throws, with nothing changed, over two (nothing
     * picks whose customization it is), or where the resolver refuses the
     * bare name for a caller with no package (E1).
     */
    placeFlowSlot(name: string, arm: FlowContender): string {
        // E1 (#31677 Q1), unchanged for every arm that names no slot: a name
        // the resolver refuses for a caller with no package is refused, never
        // armed by package id or by arrival. Only precedence's per-package
        // winner names its slot (`holder`), and arms beside the others.
        if (arm.holder === undefined) {
            const refusal = this.flowNameRefusal(name, null);
            if (refusal) throw new Error(refusal.message);
        }
        const packageId = this.flowArmHolder(name, arm);
        if (packageId === undefined) {
            const keys = this.flowSlots.keysOf(name);
            if (keys.length > 1) throw new PackageScopedNameRefusedError(this.sharedFlowNameRefusal(name, null));
            return keys[0] ?? this.flowSlots.add({ packageId: null, name }).key;
        }
        const own = this.flowSlots.keyOf(name, packageId);
        if (own !== undefined) {
            // [#33893] A lone slot kept under its qualified key beside a
            // disabled co-holder folds back once that holder is gone (the
            // uninstall's re-sync re-registers this one).
            return this.settleFlowName(name) ? this.flowKeyNow(own) : own;
        }
        const packageless = this.flowSlots.keyOf(name, null);
        if (packageless !== undefined) {
            // [#42773] A package's own stored flow sits in the package-less
            // slot while it is alone. A second package's flow is no
            // customization of it: the slot, with its runs, becomes the first
            // package's, and the second gets a slot of its own below.
            const stored = this.storedFlowPackage(packageless);
            this.flowSlots.adopt(packageless, stored ?? packageId);
            if (stored === null || stored === packageId) return packageless;
        }
        const incumbents = this.flowSlots.slotsOf(name);
        const incumbent = incumbents.length === 1 ? incumbents[0].packageId : null;
        if (incumbent !== null && this.flowHoldersSealed) this.bindPackagelessActivation(name, incumbent);
        const incumbentKey = incumbents.length === 1 ? this.flowSlots.keyOf(name, incumbent) : undefined;
        const { key, moved } = this.flowSlots.add({ packageId, name });
        this.moveFlowRecords(moved);
        // [#33893] An incumbent already under its qualified key (filed so
        // beside a disabled co-holder) moves no key as its co-holder returns,
        // so the move's re-arm is done here: the M1 decline it may have taken
        // while it was the name's one slot no longer applies.
        if (incumbentKey !== undefined && incumbentKey !== name && moved.length === 0 && this.flows.has(incumbentKey)) {
            this.sharedSlotTriggerWarned.delete(incumbentKey);
            this.activateFlowTrigger(incumbentKey);
        }
        if (incumbent !== null && !this.flowHoldersSealed) this.refusePackagelessBind(name, incumbent);
        return key;
    }

    /**
     * [#31696] Move every per-flow record from the keys a slot change moved
     * off to the keys it moved onto. Each moved flow's trigger is released
     * under the old key first and armed under the new one after, through the
     * one arming gate.
     */
    moveFlowRecords(moved: readonly FlowKeyMove[]): void {
        if (moved.length === 0) return;
        for (const { from } of moved) {
            this.deactivateFlowTrigger(from, true);
            // A key that moves leaves the sharing it was declined under, so
            // a later share of the name says the decline again.
            this.sharedSlotTriggerWarned.delete(from);
        }
        for (const { from, to } of moved) {
            // The held flow, its shadowing receipt, its status disable and its
            // version history move with it; they are the flow catalogue's, so
            // it moves its own entries (#38905 item 8).
            this.rekeyCatalog(from, to);
            // The policy refusal and the arming gate's decline records move
            // with it; they are the enablement module's, so it moves its own
            // entries (#38905 item 7).
            this.rekeyEnablement(from, to);
            // Every run parked under the key moves with it; the parked runs
            // are the suspension module's, so it moves its own entries
            // (#38905 item 5).
            this.rekeySuspensions(from, to);
            // Every run the ring holds moves with it, finished runs included;
            // a run still in flight, or a consumed pause put back later, is
            // filed where it lands ({@link flowKeyNow}). The ring is the run
            // module's, so it moves its own entries (#38905 item 4).
            this.rekeyFlow(from, to);
            this.movedFlowKeys.delete(to);
            this.movedFlowKeys.set(from, to);
        }
        for (const { to } of moved) {
            if (this.flows.has(to)) this.activateFlowTrigger(to);
        }
    }

    /**
     * [#38905 item 8] Withdraw the slot `key` files, with its flow: remove it
     * from the slot table and move the records of every key the removal
     * moved ({@link moveFlowRecords}). The flow catalogue calls it once it has
     * dropped the flow's own records.
     */
    withdrawSlot(key: string): void {
        this.moveFlowRecords(this.flowSlots.remove(key));
    }

    /**
     * [#31696] The key a run started under `key` is filed under now: `key`
     * while a slot holds it, else where the slot changes moved it.
     */
    flowKeyNow(key: string): string {
        for (let next = this.movedFlowKeys.get(key); next !== undefined && !this.flows.has(key); next = this.movedFlowKeys.get(key)) key = next;
        return key;
    }

    /**
     * [#31696, ADR-0150 D3] The refusal a bare `name` two slots hold gets
     * from a caller of package `callerPackageId` that reaches neither: every
     * holder named, nothing picked — the package-scoped rule's own sentence.
     */
    sharedFlowNameRefusal(name: string, callerPackageId: string | null): PackageScopedRefusal {
        // [M1] Every holder the registry names, a holder whose body was refused included.
        // [#32183, R4-G] A disabled holder too: its slot stays armed, so the
        // refusal names it, as on `main`.
        const held = this.durableFlowHolder(name);
        const candidates = held?.status === 'refused' ? held.candidates : this.flowSlots.slotsOf(name).map((slot) =>
            slot.packageId === null ? { kind: 'environment' as const } : { kind: 'package' as const, packageId: slot.packageId },
        );
        const base = {
            status: 'refused' as const,
            reason: 'ambiguous-in-environment' as const,
            type: 'flow' as const,
            name,
            callerPackageId,
            candidates,
        };
        return { ...base, message: packageScopedRefusalMessage(base) };
    }

    /**
     * [ADR-0150 D3, #31696] The key the bare flow name `name` means for a
     * caller of package `callerPackageId` (`null`: a caller with no package),
     * the refusal, or `absent`. A name one slot holds is its own key, refused
     * only by the resolver, as before slots. A name two slots hold resolves
     * through the resolver to the holder it reaches; the caller's own slot,
     * when no resolver is attached; else it is refused, naming every holder.
     *
     * [ADR-0150 D3, #33386; seat ruling 6884403301] A name two slots hold is
     * resolved over the SERVED holders (a disabled package holds no name):
     * one served holder is that holder's slot, two or more are refused naming
     * the served holders only, and none is `absent` (no flow). A caller whose
     * own holding is the disabled one is `absent`, never a closure holder's
     * (`servedCaller`, amendment 4). The slots themselves stay keyed over every
     * holder ({@link flowSlots}, amendment 7): a disable re-points no slot, it
     * only moves which slot a bare name reaches. `durable` asks over every
     * holder instead, as `main` did: the subflow guards' recorded arming
     * verdicts ({@link EnablementModule.flowCallKey}), which a reversible disable re-judges
     * nowhere.
     */
    resolveFlowKey(
        name: string,
        callerPackageId: string | null,
        options?: { readonly durable?: boolean },
    ): { key: string } | { refusal: PackageScopedRefusal } | { absent: true } {
        // [#31696] A slot key is no flow's name: it names no flow here.
        if (isSlotKeySpelling(name)) return { key: unfiledFlowKey(name) };
        this.settleFlowName(name);
        if (!this.flowSlots.isShared(name)) {
            const refusal = this.flowNameRefusal(name, callerPackageId);
            if (refusal) return { refusal };
            // [#33905] Its one holder's package is disabled: no flow, as for a
            // name two packages hold that no served holder reaches.
            if (options?.durable !== true && this.isDisabledSoleHolder(name)) return { absent: true };
            return { key: name };
        }
        const resolution = this.flowNameResolver?.(name, callerPackageId,
            options?.durable === true ? { includeDisabledPackages: true } : { servedCaller: true });
        if (resolution?.status === 'refused') return { refusal: resolution };
        if (resolution?.status === 'resolved' && resolution.holder.kind === 'package') {
            const key = this.flowSlots.keyOf(name, resolution.holder.packageId);
            if (key !== undefined) return { key };
        }
        // [#33386] No served holder reaches the name: no flow, never another slot.
        if (resolution?.status === 'not-found' && options?.durable !== true) return { absent: true };
        if (resolution === undefined && callerPackageId !== null) {
            const own = this.flowSlots.keyOf(name, callerPackageId);
            if (own !== undefined) return { key: own };
        }
        return { refusal: this.sharedFlowNameRefusal(name, callerPackageId) };
    }

    /**
     * [ADR-0150 D3] The key the bare name `name` means for a call the flow
     * under the slot key `callerKey` makes (`undefined`: a caller outside a
     * run): {@link resolveFlowKey} for the package that ships the calling body
     * ({@link armedFlowPackage}).
     *
     * A flow a package STORES (no loader ships it) is that package's item too
     * (#34402 ruling A), yet no `armedFlowPackage`. So where two slots hold the
     * name and the caller with no package is refused, the call is asked again
     * from the package whose stored flow it is ({@link storedFlowPackage}): its
     * own flow, else the one holder in its declared closure, else that
     * package's refusal. ⛔ Asked only of a refusal, so a name one slot holds,
     * or one enabled package still serves, resolves as it does for a caller
     * with no package.
     */
    resolveFlowCall(
        name: string,
        callerKey: string | undefined,
        options?: { readonly durable?: boolean },
    ): ReturnType<FlowSlotsModule['resolveFlowKey']> {
        const shipper = callerKey === undefined ? null : this.armedFlowPackage(callerKey) ?? null;
        const resolved = this.resolveFlowKey(name, shipper, options);
        if (callerKey === undefined || shipper !== null || !('refusal' in resolved) || !this.flowSlots.isShared(name)) return resolved;
        const stored = this.storedFlowPackage(callerKey);
        return stored === null ? resolved : this.resolveFlowKey(name, stored, options);
    }

    /** {@link resolveFlowCall} for the run `context` carries: the call a `subflow` or `map` node makes. */
    resolveFlowCallOfRun(name: string, context: AutomationContext | undefined): ReturnType<FlowSlotsModule['resolveFlowKey']> {
        return this.resolveFlowCall(name, this.flowKeyOfRun(context));
    }

    /**
     * The package whose own STORED flow is armed under the slot key `key`, or
     * `null`: a flow a loader ships, a body of no package, and an environment
     * row over a package's flow, whose references are the environment's
     * (ADR-0150 D3). The body's stamp only names which package to ask about;
     * the registry's holders of the name answer, a disabled package's included.
     */
    storedFlowPackage(key: string): string | null {
        const armed = this.flows.get(key);
        const arm = armed && this.flowArms.get(armed);
        const packageId = arm?.source === 'runtime' ? arm.holder ?? arm.packageId : undefined;
        if (!packageId) return null;
        const name = this.flowSlotName(key);
        if (this.packagedFlowSlotOwner(name, packageId) !== undefined) return null;
        const held = this.durableFlowHolder(name);
        const holders = held?.status === 'resolved' ? [held.holder] : held?.status === 'refused' ? held.candidates : [];
        return holders.some((holder) => holder.kind === 'package' && holder.packageId === packageId) ? packageId : null;
    }

    /**
     * [#44110] The `.custom` package whose declared override (ADR-0146 D2) is
     * armed under the slot key `key` in place of the base's flow, or `null`
     * for every other body, an environment row over a package's flow included.
     */
    overrideFlowPackage(key: string): string | null {
        const armed = this.flows.get(key);
        const arm = armed && this.flowArms.get(armed);
        return arm?.source === 'override' ? arm.packageId ?? null : null;
    }

    /**
     * [ADR-0150 D3, #31696] {@link resolveFlowKey} for a caller with no
     * package, the refusal thrown (409, every holder named). `undefined` for a
     * slot-key spelling (`PACKAGE/NAME`): no flow is named so, so the door
     * answers as for a flow it does not hold ({@link getFlowSlot} takes one).
     * The removal and history entries read it: a shared name stays refused
     * there over every holder, served or not.
     */
    bareFlowKey(name: string): string | undefined {
        if (isSlotKeySpelling(name)) return undefined;
        this.settleFlowName(name);
        if (!this.flowSlots.isShared(name)) return name;
        throw new PackageScopedNameRefusedError(this.sharedFlowNameRefusal(name, null));
    }

    /**
     * [ADR-0150 D3, #33386] The key the bare entries that READ or RUN a flow
     * ({@link execute}'s caller-less twin, {@link getFlow}, {@link toggleFlow})
     * serve for `name`, judged over the served holders ({@link resolveFlowKey}):
     * a name two slots hold is its one served holder's slot, refused naming
     * the served holders when two or more serve it, and `undefined` (no flow)
     * when none does. Seat ruling 6884403301, amendment 9: these entries move
     * with the doors. [#33905] A name one package holds whose package is
     * disabled is no flow here either ({@link isDisabledSoleHolder}): the
     * entries answer as for a flow this engine does not hold, which is the
     * namespaced address's answer.
     */
    servedBareFlowKey(name: string): string | undefined {
        if (isSlotKeySpelling(name)) return undefined;
        this.settleFlowName(name);
        if (!this.flowSlots.isShared(name)) return this.isDisabledSoleHolder(name) ? undefined : name;
        const resolved = this.resolveFlowKey(name, null);
        if ('refusal' in resolved) throw new PackageScopedNameRefusedError(resolved.refusal);
        return 'key' in resolved ? resolved.key : undefined;
    }

    /**
     * [ADR-0150 D3, #33748; seat ruling 6884403301, amendment 3] Is the slot
     * `(packageId, name)` held by a package that is disabled now? Asked of
     * the one resolver ({@link flowNameResolver}), with that package as the
     * caller: its own holding answers on the served read, and the run's read
     * (`servedCaller`) answers `not-found` for it only while the package is
     * disabled (amendment 4's caller-first rule). Both readings are needed:
     * `not-found` alone would also cover a slot whose package the registry
     * does not hold at all, which this question does not judge. No resolver
     * attached: nothing is disabled here.
     */
    isDisabledHolderSlot(name: string, packageId: string): boolean {
        const resolver = this.flowNameResolver;
        if (resolver === undefined) return false;
        const held = resolver(name, packageId);
        if (held?.status !== 'resolved' || held.via !== 'own') return false;
        return resolver(name, packageId, { servedCaller: true })?.status === 'not-found';
    }

    /**
     * [ADR-0150 D3, #33905; #28117 ruling A] Is the one slot of the unshared
     * name `name` held by a package that is disabled now
     * ({@link isDisabledHolderSlot})? A package-less slot, or none, is not:
     * a flow registered straight into the engine, or the environment's own,
     * is no package's to disable. Only the entries that read or run a flow
     * ask it; the durable reads (slot and run keys, {@link flowDispatchHolder},
     * credentials, history) stay judged over every holder (amendment 7).
     */
    isDisabledSoleHolder(name: string): boolean {
        const packageId = this.flowSlotPackage(name);
        return packageId !== undefined && this.isDisabledHolderSlot(name, packageId);
    }

    /** [#31696] The package of the slot `key` files, or `undefined` (a package-less slot, or none). */
    flowSlotPackage(key: string): string | undefined {
        return this.flowSlots.slot(key)?.packageId ?? undefined;
    }

    /** [#31696] The flow name a slot key files: the key itself for a key no slot files. */
    flowSlotName(key: string): string {
        return this.flowSlots.slot(key)?.name ?? key;
    }

    /** [#31696] Every key a slot of the bare `name` is filed under; the name itself when none is. */
    flowSlotKeysOf(name: string): string[] {
        const keys = this.flowSlots.keysOf(name);
        return keys.length > 0 ? keys : [name];
    }

    /**
     * [M1] The key of `name`'s one slot while the registry holds `name` under
     * two packages SERVED, so another served package's body of it is not held
     * here (refused), else `undefined`. [#33893] A co-holder that is only
     * disabled is no M1: the slot is the name's one served holder, keeps its
     * qualified key (amendment 7) and is armed, and no body was refused.
     */
    loneSharedFlowKey(name: string): string | undefined {
        const keys = this.flowSlots.keysOf(name);
        return keys.length === 1 && this.flowSlots.isShared(name) && this.flowHolder(name)?.status === 'refused' ? keys[0] : undefined;
    }

    /**
     * [#33893] Fold `name`'s lone slot back to the bare name if it is still
     * under its qualified key while the registry no longer holds the name
     * twice ({@link FlowSlotTable.settle}), moving its records and trigger.
     * True when it moved.
     */
    settleFlowName(name: string): boolean {
        const moved = this.flowSlots.settle(name);
        this.moveFlowRecords(moved);
        return moved.length > 0;
    }

    /** [#31696] Is `key` the key of a slot whose name another slot holds too? */
    isSharedFlowKey(key: string): boolean {
        const slot = this.flowSlots.slot(key);
        return slot !== undefined && this.flowSlots.isShared(slot.name);
    }

    /** The body of `AutomationEngine#executeSlot`; the method's docblock there is its contract. */
    async executeSlot(packageId: string | null, name: string, context?: AutomationContext): Promise<AutomationResult> {
        const key = this.flowSlots.keyOf(name, packageId);
        if (key === undefined) {
            return {
                success: false,
                error: packageId === null
                    ? `Flow '${name}' not found`
                    : `Flow '${name}' of package '${packageId}' not found`,
            };
        }
        return this.executeKey(key, context, Date.now());
    }

    /** The body of `AutomationEngine#setPackagedFlowSource`; the method's docblock there is its contract. */
    setPackagedFlowSource(source: PackagedFlowSource | undefined): void {
        this.packagedFlowSource = source;
        this.packagedFlowDefaults = new WeakMap();
    }

    /** The body of `AutomationEngine#setPackagedFlowDefaultSource`; the method's docblock there is its contract. */
    setPackagedFlowDefaultSource(source: PackagedFlowDefaultSource | undefined): void {
        this.packagedFlowDefaultSource = source;
        this.packagedFlowDefaults = new WeakMap();
    }

    /** The body of `AutomationEngine#packagedFlowOwner`; the method's docblock there is its contract. */
    packagedFlowOwner(name: string): string | undefined {
        // [ADR-0150 D4, #31696] `name` may be a slot key. A slot of a name two
        // slots hold asks the loader's set for its own package's flow; a bare
        // name two slots hold has no one owner, and answers none.
        const slot = this.flowSlots.slot(name);
        if (slot !== undefined && this.flowSlots.isShared(slot.name)) {
            if (slot.packageId === null) return undefined;
            return this.packagedFlowSource?.(slot.name, slot.packageId) === slot.packageId ? slot.packageId : undefined;
        }
        if (slot === undefined && this.flowSlots.isShared(name)) return undefined;
        const owner = this.packagedFlowSource?.(name);
        return typeof owner === 'string' && owner !== '' ? owner : undefined;
    }

    /** The body of `AutomationEngine#inboundHookSlot`; the method's docblock there is its contract. */
    inboundHookSlot(
        flowName: string,
        address?: { readonly qualifier: string; readonly namespaceOwners: readonly string[] },
    ):
        | undefined
        | { readonly status: 'served'; readonly key: string }
        | { readonly status: 'unadmitted' }
        | { readonly status: 'refused'; readonly candidates: PackageScopedRefusal['candidates'] } {
        if (isSlotKeySpelling(flowName) || flowName.startsWith('\u0000')) return { status: 'unadmitted' };
        this.settleFlowName(flowName);
        if (!this.flowSlots.isShared(flowName)) {
            const packageId = this.flowSlotPackage(flowName);
            return packageId !== undefined && this.isDisabledHolderSlot(flowName, packageId)
                ? this.disabledHolderHookRefused(flowName, packageId, flowName)
                : undefined;
        }
        if (address === undefined) return { status: 'refused', candidates: this.sharedFlowNameRefusal(flowName, null).candidates };
        const environment = address.qualifier === ENVIRONMENT_ADDRESS_SEGMENT;
        const keys = this.flowSlots.keysOf(flowName).filter((key) => {
            const slot = this.flowSlots.slot(key)!;
            if (environment) return slot.packageId === null;
            // The package that ships the slot's flow, or the one that stores it.
            const holder = this.packagedFlowOwner(key) ?? this.storedFlowPackage(key);
            return holder !== null && address.namespaceOwners.includes(holder) && (slot.packageId ?? holder) === holder;
        });
        if (keys.length !== 1) return { status: 'unadmitted' };
        const packageId = this.flowSlotPackage(keys[0]);
        if (packageId !== undefined && this.isDisabledHolderSlot(flowName, packageId)) {
            return this.disabledHolderHookRefused(flowName, packageId, keys[0]);
        }
        return { status: 'served', key: keys[0] };
    }

    /**
     * [#33906] {@link inboundHookSlot}'s answer for the slot `key` of package
     * `packageId`'s flow `name` while that package is disabled: `unadmitted`,
     * its cause logged here at `info` (the sender is told, with the door's one
     * refusal, so nothing that claims to be persisted is lost).
     */
    disabledHolderHookRefused(name: string, packageId: string, key: string): { readonly status: 'unadmitted' } {
        this.logger.info(
            `Inbound hook post for flow '${name}' of package '${packageId}', which is disabled — refused with the `
                + 'one answer every unverified post gets: nothing was enqueued, and no other package\'s flow of the '
                + 'name was reached in its place. A sender that retries on a non-2xx keeps the event and can '
                + 'redeliver it once the package is enabled.',
            { cause: 'disabled-holder', flow: name, package: packageId, slot: key },
        );
        return { status: 'unadmitted' };
    }

    /** The body of `AutomationEngine#packagedFlowSlotOwner`; the method's docblock there is its contract. */
    packagedFlowSlotOwner(name: string, packageId: string): string | undefined {
        return this.packagedFlowSource?.(name, packageId) === packageId ? packageId : undefined;
    }

    /** [#20761] Is `name` a packaged flow — {@link packagedFlowOwner}, as a verdict. */
    isPackagedFlow(name: string): boolean {
        return this.packagedFlowOwner(name) !== undefined;
    }

    /**
     * [#34655, ADR-0126 §4] Refuse a body that declares `defaultActive` for a
     * flow no package ships. The key is the default of the packaged-flow
     * switch (the activation ledger), and a flow authored in this deployment
     * has no such switch: its switch is its own `status`, so the key could
     * only be a declaration the engine does not honour.
     *
     * A flow is packaged when any package's loader set holds its name
     * ({@link isShippedFlowName}: the loader's own answer, a name two
     * packages hold included); every other flow is the environment's. Judged by NAME, never by the arm a
     * registration names, because it is one of the {@link registrationChecks}
     * (#23317): {@link registerFlow} throws it, {@link dryRun} refuses a draft
     * for it, and the stored pass ({@link canonicalizeStoredFlow}) lists a
     * stored row it would refuse, all three asking the same question. A
     * package's declared `.custom` override is served at the base's name, so
     * it passes; the default it carries is not read ({@link packagedFlowDefault}).
     *
     * Registration refuses it as it refuses every check: `registerFlow` throws
     * an `Error`, which the automation write doors (`registerAndSaveFlow` in
     * `@objectstack/runtime`) answer `VALIDATION_FAILED` / 400 with nothing
     * stored. The metadata door (`PUT /api/v1/meta/flow/:name`) parses
     * without registering, so it stores such a row; the engine then refuses
     * to arm it, and the stored pass names it.
     */
    refuseUnpackagedDefaultActive(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
        if (flow.defaultActive === undefined || this.isShippedFlowName(flowName, flow)) return undefined;
        const why =
            `'${flowName}' declares defaultActive, which is the default of the switch an administrator turns a ` +
            `PACKAGED flow on and off with, and '${flowName}' was authored in this deployment, not shipped by a ` +
            `package. A flow authored here is switched by its own status: remove defaultActive, and publish ` +
            `it with status 'obsolete' to keep it off or 'active' to arm it.`;
        return {
            message: `Flow ${why}`,
            sites: [{ path: 'flows[0].defaultActive', from: JSON.stringify(flow.defaultActive), detail: `the flow ${why}` }],
        };
    }

    /**
     * [#34655, L2 S3] Does ANY package's loader set hold a flow `name`? The
     * question {@link refuseUnpackagedDefaultActive} asks — not "is there ONE
     * owner": {@link packagedFlowOwner} answers none for a bare name two
     * packages hold (ADR-0150 D4), and a package's body re-registered under
     * such a name (a re-sync, a hot upgrade, a third holder arriving) is
     * still a package's. Every answer is the loader's own, asked per package
     * ({@link packagedFlowSlotOwner}) of each package that may hold it: the
     * packages whose slots hold the name now, and the package the body names
     * itself as (`_packageId`). The stamp is only which package to ASK; a
     * stamp naming a package that ships no such flow answers no.
     */
    isShippedFlowName(name: string, flow: FlowParsed): boolean {
        if (this.isPackagedFlow(name)) return true;
        const bare = this.flowSlots.slot(name)?.name ?? name;
        const stamped = (flow as { _packageId?: unknown })._packageId;
        const candidates = new Set<string>(typeof stamped === 'string' && stamped !== '' ? [stamped] : []);
        for (const slot of this.flowSlots.slotsOf(bare)) if (slot.packageId !== null) candidates.add(slot.packageId);
        return [...candidates].some((packageId) => this.packagedFlowSlotOwner(bare, packageId) !== undefined);
    }

    /**
     * [#34655, ADR-0126 §4, seat ruling on S2] The `defaultActive` the
     * PACKAGE declares for the flow held under `key`, or `undefined` for none
     * (and for a flow no package ships). Read off the package's own body:
     * the armed body when the loader's body is what is armed, else the body
     * the loader's set holds for the slot's package
     * ({@link setPackagedFlowDefaultSource}). So a declared `.custom` override
     * does not change the default, in either direction: an override that
     * omits the key does not arm a flow its package ships off, and one that
     * writes `false` does not switch off a flow its package ships on. The
     * administrator's switch (the activation ledger) decides either way.
     * With no reader attached, only an armed loader's body answers.
     *
     * [L2 N9] The reader's answer is asked once per armed body
     * ({@link packagedFlowDefaults}), not on every {@link EnablementModule.isFlowEnabled},
     * and asked again after each change to the loader's set
     * ({@link refreshPackagedFlowDefaults}).
     */
    packagedFlowDefault(key: string): boolean | undefined {
        const armed = this.flows.get(key);
        if (!armed) return undefined;
        if (this.flowArms.get(armed)?.source === 'package') return armed.defaultActive;
        const source = this.packagedFlowDefaultSource;
        if (source === undefined) return undefined;
        const asked = this.packagedFlowDefaults.get(armed);
        if (asked !== undefined) return asked.value;
        const owner = this.packagedFlowOwner(key);
        const value = owner === undefined ? undefined : source(this.flowSlots.slot(key)?.name ?? key, owner);
        this.packagedFlowDefaults.set(armed, { value });
        return value;
    }

    /** The body of `AutomationEngine#refreshPackagedFlowDefaults`; the method's docblock there is its contract. */
    refreshPackagedFlowDefaults(): string[] {
        const before = new Map<string, boolean>();
        for (const [key, armed] of this.flows) {
            if (this.flowArms.get(armed)?.source !== 'package') before.set(key, this.isFlowEnabled(key));
        }
        this.packagedFlowDefaults = new WeakMap();
        const moved: string[] = [];
        for (const [key, wasEnabled] of before) {
            if (this.isFlowEnabled(key) === wasEnabled) continue;
            if (wasEnabled) this.deactivateFlowTrigger(key, true);
            else this.activateFlowTrigger(key);
            moved.push(key);
        }
        // [#20725, ADR-0126 §7.3] The callers of a subflow that moved, through the same gate.
        for (const key of moved) this.rejudgeSubflowCallers(key);
        return moved;
    }

    /**
     * [ADR-0150 D3] The resolver's refusal of the bare flow name `name` for a
     * caller of package `callerPackageId` (`null`: no package), or `undefined`
     * when the name resolves, names nothing in the registry, or no resolver is
     * attached. Read-only; records nothing.
     */
    flowNameRefusal(name: string, callerPackageId: string | null): PackageScopedRefusal | undefined {
        const resolution = this.flowNameResolver?.(name, callerPackageId);
        return resolution?.status === 'refused' ? resolution : undefined;
    }

    /** The body of `AutomationEngine#connectorNameRefusal`; the method's docblock there is its contract. */
    connectorNameRefusal(connectorId: string, context: AutomationContext | undefined): PackageScopedRefusal | undefined {
        const resolved = this.resolveConnectorInstanceOfRun(connectorId, context);
        return resolved.status === 'refused' ? resolved.refusal : undefined;
    }

    /**
     * [ADR-0150 D3] Which instance the bare name `connectorId` means for a step
     * of the run `context` carries: {@link resolveConnectorInstanceFor} for the
     * package that ships the flow ({@link flowCallerPackage}).
     *
     * A flow a package STORES (made in Studio) is that package's item too, so
     * the step follows the rule its `subflow` call does ({@link resolveFlowCall}):
     * where the caller with no package is refused, the name is asked again from
     * the storing package ({@link storedFlowPackage}): its own instance, else the
     * one holder in its declared closure, else that package's refusal. ⛔ Asked
     * only of a refusal, so a name that resolves keeps its meaning.
     */
    resolveConnectorInstanceOfRun(connectorId: string, context: AutomationContext | undefined): ConnectorInstanceResolution {
        const shipper = this.flowCallerPackage(context);
        const resolved = this.resolveConnectorInstanceFor(connectorId, shipper);
        if (shipper !== null || resolved.status !== 'refused') return resolved;
        const caller = this.flowKeyOfRun(context);
        const stored = caller === undefined ? null : this.storedFlowPackage(caller);
        return stored === null ? resolved : this.resolveConnectorInstanceFor(connectorId, stored);
    }

    /** The body of `AutomationEngine#resolveConnectorInstanceFor`; the method's docblock there is its contract. */
    resolveConnectorInstanceFor(connectorId: string, callerPackageId: string | null): ConnectorInstanceResolution {
        const resolver = this.connectorNameResolver;
        const meant = resolver?.(connectorId, callerPackageId);
        if (meant?.status === 'refused') return { status: 'refused', refusal: meant };
        if (meant?.status === 'resolved') {
            const packageId = meant.holder.kind === 'package' ? meant.holder.packageId : null;
            return this.connectors.get(connectorId, packageId) ? { status: 'instance', packageId } : this.codeRegisteredInstance(connectorId);
        }
        if (meant?.status === 'not-found'
            && resolver?.(connectorId, callerPackageId, { includeDisabledPackages: true })?.status !== 'not-found') {
            return this.codeRegisteredInstance(connectorId);
        }
        const sole = this.connectors.sole(connectorId);
        return sole ? { status: 'instance', packageId: sole.packageId } : { status: 'none' };
    }

    /**
     * [#31699] The instance a plugin registered in code under `connectorId`
     * (package `null`, origin `plugin`), or `none`: what a name answers when
     * the holder it resolves to has no instance of its own.
     */
    codeRegisteredInstance(connectorId: string): ConnectorInstanceResolution {
        return this.connectors.get(connectorId, null)?.origin === 'plugin' ? { status: 'instance', packageId: null } : { status: 'none' };
    }

    /** The body of `AutomationEngine#flowCallerPackage`; the method's docblock there is its contract. */
    flowCallerPackage(context: AutomationContext | undefined): string | null {
        // [#31696] The slot key the run stamped, where its flow's name is one
        // two slots hold; else the name, which is then its key.
        const caller = this.flowKeyOfRun(context);
        if (caller === undefined) return null;
        return this.armedFlowPackage(caller) ?? null;
    }

    /** The body of `AutomationEngine#armedFlowPackage`; the method's docblock there is its contract. */
    armedFlowPackage(name: string): string | undefined {
        const armed = this.flows.get(name);
        if (!armed || this.flowArms.get(armed)?.source !== 'package') return undefined;
        return this.packagedFlowOwner(name);
    }

    /** The body of `AutomationEngine#flowHolder`; the method's docblock there is its contract. */
    flowHolder(name: string): PackageScopedResolution | undefined {
        return this.flowNameResolver?.(name, null);
    }

    /** The body of `AutomationEngine#durableFlowHolder`; the method's docblock there is its contract. */
    durableFlowHolder(name: string): PackageScopedResolution | undefined {
        return this.flowNameResolver?.(name, null, { includeDisabledPackages: true });
    }

    /** The body of `AutomationEngine#flowHolderPackage`; the method's docblock there is its contract. */
    flowHolderPackage(name: string): string | null {
        const answer = this.flowHolder(name);
        return answer?.status === 'resolved' && answer.holder.kind === 'package' ? answer.holder.packageId : null;
    }

    /** The body of `AutomationEngine#flowDispatchHolder`; the method's docblock there is its contract. */
    flowDispatchHolder(name: string): { packageId: string | null; claimBare: boolean; name?: string } {
        if (isSlotKeySpelling(name)) {
            const slot = this.flowSlots.slot(name);
            if (slot) return { packageId: slot.packageId, claimBare: false, name: slot.name };
        }
        // [#32183] Over every holder, a disabled package's included
        // (`durableFlowHolder`): a dispatch key names a row of the ledger, the
        // row the re-key backfill scopes over every holder, and a disable is
        // reversible, so it moves no key. A flow only a disabled package holds
        // keeps that package's scope; a name an enabled and a disabled package
        // hold keeps the collision guard, as on `main`.
        const answer = this.durableFlowHolder(name);
        if (answer?.status === 'refused') return { packageId: this.armedFlowPackage(name) ?? null, claimBare: false };
        return { packageId: answer?.status === 'resolved' && answer.holder.kind === 'package' ? answer.holder.packageId : null, claimBare: true };
    }
}

/** What {@link deferredNameCallerPackage} reads of an engine: its slots, and the slot key a run's flow is filed under. */
interface BoundFlowSlots {
    readonly slots: FlowSlotsModule;
    readonly flowKeyOfRun: FlowCatalogModule['flowKeyOfRun'];
}

const slotsByEngine = new WeakMap<object, BoundFlowSlots>();

/** Record what {@link deferredNameCallerPackage} reads of an engine; called by the engine's constructor. */
export function bindFlowSlots(engine: object, slots: FlowSlotsModule, flowKeyOfRun: FlowCatalogModule['flowKeyOfRun']): void {
    slotsByEngine.set(engine, { slots, flowKeyOfRun });
}

/** The package a resolution answers with, or `undefined` for every other answer. */
function packageHolderOf(resolution: PackageScopedResolution | undefined): string | undefined {
    return resolution?.status === 'resolved' && resolution.holder.kind === 'package' ? resolution.holder.packageId : undefined;
}

/**
 * [ADR-0150 D3] The package to record beside a name the run of `context`
 * hands on to be resolved LATER, outside the run, or `null` to record none:
 * the `notify` step's email template, which the delivery resolves.
 *
 * A flow a package ships answers its shipper ({@link FlowSlotsModule.flowCallerPackage}).
 * A flow a package STORES (made in Studio, no loader ships it) is asked by
 * the rule its `subflow` call follows: the name keeps the meaning it has
 * for a caller with no package, and only where THAT is refused is it the
 * package's. `resolve` answers the name for a caller package (`null`: no
 * package). So the stored package is recorded
 *
 * - where `resolve(null)` is a refusal: two packages hold the name;
 * - where both callers mean one package's item, so recording it changes
 *   nothing now, and keeps the name's meaning when a second package comes
 *   to hold it before the delivery (a copy made while the send is queued).
 *
 * [#44110] So is a packaged flow whose declared override is armed in its place
 * (ADR-0146 D2): the override is an item of the base's `.custom` package,
 * which declares the base as its dependency, so its template reference has a
 * package to be asked from, by the same two rules
 * ({@link FlowSlotsModule.overrideFlowPackage}).
 *
 * Everywhere else none is recorded: a name only a package outside that
 * package's dependencies holds, or the environment authored, keeps
 * resolving as it did. A flow of no package and an environment override of
 * a packaged flow record none, whatever `resolve` answers. Read-only.
 *
 * A function of this internal module, for this package's own nodes, rather than
 * a member of the published `AutomationEngine`; the engine binds what it reads
 * ({@link bindFlowSlots}), like `shareAdvancingRuns` (./advancing-run-registry.ts).
 */
export function deferredNameCallerPackage(
    engine: object,
    context: AutomationContext | undefined,
    resolve: (callerPackageId: string | null) => PackageScopedResolution | undefined,
): string | null {
    const bound = slotsByEngine.get(engine);
    if (!bound) throw new Error('deferredNameCallerPackage: not an AutomationEngine');
    const shipper = bound.slots.flowCallerPackage(context);
    if (shipper !== null) return shipper;
    const caller = bound.flowKeyOfRun(context);
    const writer = caller === undefined ? null : bound.slots.storedFlowPackage(caller) ?? bound.slots.overrideFlowPackage(caller);
    if (writer === null) return null;
    const bare = resolve(null);
    if (bare?.status === 'refused') return writer;
    const own = resolve(writer);
    return packageHolderOf(bare) !== undefined && packageHolderOf(bare) === packageHolderOf(own) ? writer : null;
}
