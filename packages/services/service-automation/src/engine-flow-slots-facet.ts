// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38667] Flow slots and holders: the `(package, name)` slot keys, arming holders, packaged flow ownership and defaults, and the name and connector-instance resolution: the bodies of
 * `flowArmHolder`, `loaderOwnerOf`, `placeFlowSlot`,
 * `bindPackagelessActivation`, `flowActivationBinds`, `moveFlowRecords`,
 * `flowKeyNow`, `sharedFlowNameRefusal`, `resolveFlowKey`, `bareFlowKey`,
 * `servedBareFlowKey`, `isDisabledHolderSlot`, `isDisabledSoleHolder`,
 * `flowSlotPackage`, `flowSlotName`, `flowSlotKeysOf`, `loneSharedFlowKey`,
 * `settleFlowName`, `isSharedFlowKey`, `executeSlot`, `setPackagedFlowSource`,
 * `setPackagedFlowDefaultSource`, `packagedFlowOwner`, `inboundHookSlot`,
 * `disabledHolderHookRefused`, `packagedFlowSlotOwner`, `isPackagedFlow`,
 * `refuseUnpackagedDefaultActive`, `isShippedFlowName`, `packagedFlowDefault`,
 * `refreshPackagedFlowDefaults`, `flowNameRefusal`, `connectorNameRefusal`,
 * `resolveConnectorInstanceFor`, `codeRegisteredInstance`, `flowCallerPackage`,
 * `armedFlowPackage`, `flowHolder`, `durableFlowHolder`, `flowHolderPackage`,
 * `flowDispatchHolder`
 * moved out of `engine.ts` whole.
 *
 * A MOVE, not a redesign. {@link FlowSlotsFacet} is a stateless facet of
 * `AutomationEngine`: each static method of it is the body of the
 * `AutomationEngine` method of the same name exactly as it stood, not
 * re-indented, not formatted, not edited, with a `this` parameter added when
 * the body reads the engine. The method stays on the class as a one-call stub
 * with its signature, so the published declaration, an instance spy and a
 * subclass override are what they were. A public method keeps its docblock on
 * the class, the contract; a private method's docblock moved here with its
 * body. The state stays on `AutomationEngine`.
 *
 * The bodies reach the engine through {@link FlowSlotsHost}: exactly the
 * `AutomationEngine` members they read, private ones included. Every stub
 * hands its body, by a `.call`, the same host: `flowSlotsHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a spy
 * or a subclass override is still the one reached; fields go as getters, read
 * when the body reads them, and a field a body assigns also goes with a setter
 * that assigns it on the engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult } from '@objectstack/spec/contracts';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import type { RegistrationCheckRefusal } from './flow-registration-checks.js';
import type { PackageScopedRefusal, PackageScopedResolution } from '@objectstack/objectql';
import { packageScopedRefusalMessage, PackageScopedNameRefusedError } from '@objectstack/core';
import { ENVIRONMENT_ADDRESS_SEGMENT } from '@objectstack/spec/kernel';
import { isSlotKeySpelling, unfiledFlowKey, type FlowKeyMove } from './flow-slots.js';
import type {
    FlowContender,
    PackagedFlowSource,
    PackagedFlowDefaultSource,
    ConnectorInstanceResolution,
} from './engine-registration.js';
import type { AutomationEngine } from './engine.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { RunModule } from './engine-run.js';

/**
 * The `AutomationEngine` members the bodies of {@link FlowSlotsFacet} read — every one
 * of them, and no other. Each is typed off the class that owns it (an indexed
 * access), so a change to a member's signature is a change here too: an engine
 * member is typed off `AutomationEngine`, and a member the extension
 * registries own (#38905 item 3) off `ExtensionsModule`, arming and disarming
 * as its methods and the connector instances as what its read accessor
 * answers, and a member the run module owns (#38905 item 4) off `RunModule`,
 * the run log's rekey included. `readonly` members are the getters; the others
 * are fields a body assigns.
 */
export interface FlowSlotsHost {
    readonly activateFlowTrigger: ExtensionsModule['activateFlowTrigger'];
    readonly armedFlowPackage: AutomationEngine['armedFlowPackage'];
    readonly bindPackagelessActivation: AutomationEngine['bindPackagelessActivation'];
    readonly codeRegisteredInstance: AutomationEngine['codeRegisteredInstance'];
    readonly connectorNameResolver: AutomationEngine['connectorNameResolver'];
    readonly connectors: ReturnType<ExtensionsModule['readConnectors']>;
    readonly deactivateFlowTrigger: ExtensionsModule['deactivateFlowTrigger'];
    readonly disabledHolderHookRefused: AutomationEngine['disabledHolderHookRefused'];
    readonly durableFlowHolder: AutomationEngine['durableFlowHolder'];
    readonly executeKey: RunModule['executeKey'];
    readonly flowActivationStore: AutomationEngine['flowActivationStore'];
    readonly flowArmHolder: AutomationEngine['flowArmHolder'];
    readonly flowArms: AutomationEngine['flowArms'];
    readonly flowCallerPackage: AutomationEngine['flowCallerPackage'];
    readonly flowHolder: AutomationEngine['flowHolder'];
    readonly flowHoldersSealed: AutomationEngine['flowHoldersSealed'];
    readonly flowKeyNow: AutomationEngine['flowKeyNow'];
    readonly flowKeyOfRun: AutomationEngine['flowKeyOfRun'];
    readonly flowLedgerDisabled: AutomationEngine['flowLedgerDisabled'];
    readonly flowNameRefusal: AutomationEngine['flowNameRefusal'];
    readonly flowNameResolver: AutomationEngine['flowNameResolver'];
    readonly flowShadowing: AutomationEngine['flowShadowing'];
    readonly flowSlotPackage: AutomationEngine['flowSlotPackage'];
    readonly flowSlots: AutomationEngine['flowSlots'];
    readonly flowStatusDisabled: AutomationEngine['flowStatusDisabled'];
    readonly flowVersionHistory: AutomationEngine['flowVersionHistory'];
    readonly flows: AutomationEngine['flows'];
    readonly isDisabledHolderSlot: AutomationEngine['isDisabledHolderSlot'];
    readonly isDisabledSoleHolder: AutomationEngine['isDisabledSoleHolder'];
    readonly isFlowEnabled: AutomationEngine['isFlowEnabled'];
    readonly isPackagedFlow: AutomationEngine['isPackagedFlow'];
    readonly isShippedFlowName: AutomationEngine['isShippedFlowName'];
    readonly loaderOwnerOf: AutomationEngine['loaderOwnerOf'];
    readonly logger: AutomationEngine['logger'];
    readonly moveFlowRecords: AutomationEngine['moveFlowRecords'];
    readonly movedFlowKeys: AutomationEngine['movedFlowKeys'];
    packagedFlowDefaultSource: AutomationEngine['packagedFlowDefaultSource'];
    packagedFlowDefaults: AutomationEngine['packagedFlowDefaults'];
    readonly packagedFlowOwner: AutomationEngine['packagedFlowOwner'];
    readonly packagedFlowSlotOwner: AutomationEngine['packagedFlowSlotOwner'];
    packagedFlowSource: AutomationEngine['packagedFlowSource'];
    readonly pendingFlowActivationBinds: AutomationEngine['pendingFlowActivationBinds'];
    readonly policyDisabledFlows: AutomationEngine['policyDisabledFlows'];
    readonly rejudgeSubflowCallers: AutomationEngine['rejudgeSubflowCallers'];
    readonly rekeyFlow: RunModule['rekeyFlow'];
    readonly rekeySuspensions: SuspensionModule['rekeyFlow'];
    readonly resolveConnectorInstanceFor: AutomationEngine['resolveConnectorInstanceFor'];
    readonly resolveFlowKey: AutomationEngine['resolveFlowKey'];
    readonly settleFlowName: AutomationEngine['settleFlowName'];
    readonly sharedFlowNameRefusal: AutomationEngine['sharedFlowNameRefusal'];
    readonly sharedSlotTriggerWarned: AutomationEngine['sharedSlotTriggerWarned'];
    readonly subflowDeclinedFlows: AutomationEngine['subflowDeclinedFlows'];
    readonly subflowNoticeDeclinedFlows: AutomationEngine['subflowNoticeDeclinedFlows'];
    readonly subflowRegionDeclinedFlows: AutomationEngine['subflowRegionDeclinedFlows'];
    readonly subflowBranchDeclinedFlows: AutomationEngine['subflowBranchDeclinedFlows'];
    readonly subflowRetryDeclinedFlows: AutomationEngine['subflowRetryDeclinedFlows'];
}

/** The bodies of the "Flow slots and holders" members of `AutomationEngine`: a stateless facet, called by the class's stubs. */
export class FlowSlotsFacet {
    /**
     * [ADR-0150 D4, #31696] The package whose item a registration is — the
     * slot it is held in — or `undefined` for a body no package holds (an
     * environment-authored row, a write door's body), which lands in the
     * name's one slot ({@link placeFlowSlot}).
     */
    static flowArmHolder(this: Pick<FlowSlotsHost, 'flowSlots' | 'loaderOwnerOf'>, name: string, arm: FlowContender): string | undefined {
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
    static loaderOwnerOf(this: Pick<FlowSlotsHost, 'packagedFlowSource'>, name: string): string | undefined {
        const owner = this.packagedFlowSource?.(name);
        return typeof owner === 'string' && owner !== '' ? owner : undefined;
    }

    /**
     * [ADR-0150 D4, #31696] The key `name`'s registration is filed under,
     * creating the slot when it is new. A package's body goes in its own slot
     * (taking over a package-less one: D4, that flow is its customization); a
     * second package's slot moves the incumbent's records to its qualified
     * key ({@link moveFlowRecords}). A body no package holds goes in the
     * name's one slot, and throws, with nothing changed, over two (nothing
     * picks whose customization it is), or where the resolver refuses the
     * bare name for a caller with no package (E1).
     */
    static placeFlowSlot(this: Pick<FlowSlotsHost, 'activateFlowTrigger' | 'bindPackagelessActivation' | 'flowArmHolder' | 'flowHoldersSealed' | 'flowKeyNow' | 'flowLedgerDisabled' | 'flowNameRefusal' | 'flowSlots' | 'flows' | 'moveFlowRecords' | 'settleFlowName' | 'sharedFlowNameRefusal' | 'sharedSlotTriggerWarned'>, name: string, arm: FlowContender): string {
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
            this.flowSlots.adopt(packageless, packageId);
            return packageless;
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
        if (incumbent !== null && !this.flowHoldersSealed) this.flowLedgerDisabled.refusePackagelessBind(name, incumbent);
        return key;
    }

    /**
     * [#31696, ADR-0150 D4, epic red line 1] After the boot's holders have
     * converged ({@link sealFlowHolders}), a name's one holder is getting a
     * second: an activation row naming no package was that holder's switch
     * (D8), so it is bound to it, in the ledger first and in the projection
     * once that write lands. Until then the row keeps every holder off
     * ({@link FlowActivationProjection}); a failed write leaves it so (past a
     * restart too), said once. A row read over two holders is never bound.
     * {@link flowActivationBinds} settles once the write has.
     */
    static bindPackagelessActivation(this: Pick<FlowSlotsHost, 'activateFlowTrigger' | 'flowActivationStore' | 'flowLedgerDisabled' | 'flowSlots' | 'flows' | 'logger' | 'pendingFlowActivationBinds' | 'rejudgeSubflowCallers'>, name: string, holder: string): void {
        if (!this.flowLedgerDisabled.canBindPackageless(name, holder)) return;
        const store = this.flowActivationStore;
        const bound = () => {
            this.flowLedgerDisabled.bindPackageless(name, holder);
            this.logger.info(
                `[Automation] The flow "${name}" is switched off by an activation row that names no package, and a second `
                    + `package now holds a flow of that name: the row is now the switch of package "${holder}", which held `
                    + 'the name alone.',
                { flow: name, packageId: holder },
            );
            // The other holders were held off while the row named no package.
            for (const key of this.flowSlots.keysOf(name)) {
                if (!this.flows.has(key) || this.flowLedgerDisabled.has(key)) continue;
                this.activateFlowTrigger(key);
                this.rejudgeSubflowCallers(key);
            }
        };
        if (!store) {
            bound();
            return;
        }
        this.flowLedgerDisabled.beginBindPackageless(name);
        const write = Promise.resolve()
            .then(() => store.setActive({ name, packageId: holder, active: false }, { adoptPackageless: true }))
            .then(bound, (err: unknown) => {
                this.flowLedgerDisabled.failBindPackageless(name);
                this.logger.warn(
                    `[Automation] The flow "${name}" is switched off by an activation row that names no package, and a `
                        + `second package now holds a flow of that name. Writing that row as package "${holder}"'s own `
                        + 'row failed, so the row still names no package and keeps every package\'s flow of that name '
                        + 'off. To turn one on, switch that package\'s flow: that writes its own row.',
                    { flow: name, packageId: holder, ...describeThrownForLog(err) },
                );
            })
            .finally(() => this.pendingFlowActivationBinds.delete(write));
        this.pendingFlowActivationBinds.add(write);
    }

    /** The body of `AutomationEngine#flowActivationBinds`; the method's docblock there is its contract. */
    static async flowActivationBinds(this: Pick<FlowSlotsHost, 'pendingFlowActivationBinds'>): Promise<void> {
        while (this.pendingFlowActivationBinds.size > 0) {
            await Promise.allSettled([...this.pendingFlowActivationBinds]);
        }
    }

    /**
     * [#31696] Move every per-flow record from the keys a slot change moved
     * off to the keys it moved onto. Each moved flow's trigger is released
     * under the old key first and armed under the new one after, through the
     * one arming gate.
     */
    static moveFlowRecords(this: Pick<FlowSlotsHost, 'activateFlowTrigger' | 'deactivateFlowTrigger' | 'flowShadowing' | 'flowStatusDisabled' | 'flowVersionHistory' | 'flows' | 'movedFlowKeys' | 'policyDisabledFlows' | 'rekeyFlow' | 'rekeySuspensions' | 'sharedSlotTriggerWarned' | 'subflowDeclinedFlows' | 'subflowNoticeDeclinedFlows' | 'subflowRegionDeclinedFlows' | 'subflowBranchDeclinedFlows' | 'subflowRetryDeclinedFlows'>, moved: readonly FlowKeyMove[]): void {
        if (moved.length === 0) return;
        for (const { from } of moved) {
            this.deactivateFlowTrigger(from);
            // A key that moves leaves the sharing it was declined under, so
            // a later share of the name says the decline again.
            this.sharedSlotTriggerWarned.delete(from);
        }
        const maps: Array<Map<string, unknown>> = [
            this.flows,
            this.flowShadowing,
            this.flowStatusDisabled,
            this.flowVersionHistory,
            this.policyDisabledFlows,
            this.subflowDeclinedFlows,
            this.subflowNoticeDeclinedFlows,
            this.subflowRegionDeclinedFlows,
            this.subflowBranchDeclinedFlows,
            this.subflowRetryDeclinedFlows,
        ];
        for (const { from, to } of moved) {
            for (const map of maps) {
                const records: Map<string, unknown> = map;
                if (!records.has(from)) continue;
                records.set(to, records.get(from));
                records.delete(from);
            }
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
     * [#31696] The key a run started under `key` is filed under now: `key`
     * while a slot holds it, else where the slot changes moved it.
     */
    static flowKeyNow(this: Pick<FlowSlotsHost, 'flows' | 'movedFlowKeys'>, key: string): string {
        for (let next = this.movedFlowKeys.get(key); next !== undefined && !this.flows.has(key); next = this.movedFlowKeys.get(key)) key = next;
        return key;
    }

    /**
     * [#31696, ADR-0150 D3] The refusal a bare `name` two slots hold gets
     * from a caller of package `callerPackageId` that reaches neither: every
     * holder named, nothing picked — the package-scoped rule's own sentence.
     */
    static sharedFlowNameRefusal(this: Pick<FlowSlotsHost, 'durableFlowHolder' | 'flowSlots'>, name: string, callerPackageId: string | null): PackageScopedRefusal {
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
     * verdicts ({@link flowCallKey}), which a reversible disable re-judges
     * nowhere.
     */
    static resolveFlowKey(
        this: Pick<FlowSlotsHost, 'flowNameRefusal' | 'flowNameResolver' | 'flowSlots' | 'isDisabledSoleHolder' | 'settleFlowName' | 'sharedFlowNameRefusal'>,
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
     * [ADR-0150 D3, #31696] {@link resolveFlowKey} for a caller with no
     * package, the refusal thrown (409, every holder named). `undefined` for a
     * slot-key spelling (`PACKAGE/NAME`): no flow is named so, so the door
     * answers as for a flow it does not hold ({@link getFlowSlot} takes one).
     * The removal and history entries read it: a shared name stays refused
     * there over every holder, served or not.
     */
    static bareFlowKey(this: Pick<FlowSlotsHost, 'flowSlots' | 'settleFlowName' | 'sharedFlowNameRefusal'>, name: string): string | undefined {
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
    static servedBareFlowKey(this: Pick<FlowSlotsHost, 'flowSlots' | 'isDisabledSoleHolder' | 'resolveFlowKey' | 'settleFlowName'>, name: string): string | undefined {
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
    static isDisabledHolderSlot(this: Pick<FlowSlotsHost, 'flowNameResolver'>, name: string, packageId: string): boolean {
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
    static isDisabledSoleHolder(this: Pick<FlowSlotsHost, 'flowSlotPackage' | 'isDisabledHolderSlot'>, name: string): boolean {
        const packageId = this.flowSlotPackage(name);
        return packageId !== undefined && this.isDisabledHolderSlot(name, packageId);
    }

    /** [#31696] The package of the slot `key` files, or `undefined` (a package-less slot, or none). */
    static flowSlotPackage(this: Pick<FlowSlotsHost, 'flowSlots'>, key: string): string | undefined {
        return this.flowSlots.slot(key)?.packageId ?? undefined;
    }

    /** [#31696] The flow name a slot key files: the key itself for a key no slot files. */
    static flowSlotName(this: Pick<FlowSlotsHost, 'flowSlots'>, key: string): string {
        return this.flowSlots.slot(key)?.name ?? key;
    }

    /** [#31696] Every key a slot of the bare `name` is filed under; the name itself when none is. */
    static flowSlotKeysOf(this: Pick<FlowSlotsHost, 'flowSlots'>, name: string): string[] {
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
    static loneSharedFlowKey(this: Pick<FlowSlotsHost, 'flowHolder' | 'flowSlots'>, name: string): string | undefined {
        const keys = this.flowSlots.keysOf(name);
        return keys.length === 1 && this.flowSlots.isShared(name) && this.flowHolder(name)?.status === 'refused' ? keys[0] : undefined;
    }

    /**
     * [#33893] Fold `name`'s lone slot back to the bare name if it is still
     * under its qualified key while the registry no longer holds the name
     * twice ({@link FlowSlotTable.settle}), moving its records and trigger.
     * True when it moved.
     */
    static settleFlowName(this: Pick<FlowSlotsHost, 'flowSlots' | 'moveFlowRecords'>, name: string): boolean {
        const moved = this.flowSlots.settle(name);
        this.moveFlowRecords(moved);
        return moved.length > 0;
    }

    /** [#31696] Is `key` the key of a slot whose name another slot holds too? */
    static isSharedFlowKey(this: Pick<FlowSlotsHost, 'flowSlots'>, key: string): boolean {
        const slot = this.flowSlots.slot(key);
        return slot !== undefined && this.flowSlots.isShared(slot.name);
    }

    /** The body of `AutomationEngine#executeSlot`; the method's docblock there is its contract. */
    static async executeSlot(this: Pick<FlowSlotsHost, 'executeKey' | 'flowSlots'>, packageId: string | null, name: string, context?: AutomationContext): Promise<AutomationResult> {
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
    static setPackagedFlowSource(this: Pick<FlowSlotsHost, 'packagedFlowDefaults' | 'packagedFlowSource'>, source: PackagedFlowSource | undefined): void {
        this.packagedFlowSource = source;
        this.packagedFlowDefaults = new WeakMap();
    }

    /** The body of `AutomationEngine#setPackagedFlowDefaultSource`; the method's docblock there is its contract. */
    static setPackagedFlowDefaultSource(this: Pick<FlowSlotsHost, 'packagedFlowDefaultSource' | 'packagedFlowDefaults'>, source: PackagedFlowDefaultSource | undefined): void {
        this.packagedFlowDefaultSource = source;
        this.packagedFlowDefaults = new WeakMap();
    }

    /** The body of `AutomationEngine#packagedFlowOwner`; the method's docblock there is its contract. */
    static packagedFlowOwner(this: Pick<FlowSlotsHost, 'flowSlots' | 'packagedFlowSource'>, name: string): string | undefined {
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
    static inboundHookSlot(
        this: Pick<FlowSlotsHost, 'disabledHolderHookRefused' | 'flowSlotPackage' | 'flowSlots' | 'isDisabledHolderSlot' | 'packagedFlowOwner' | 'settleFlowName' | 'sharedFlowNameRefusal'>,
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
            return slot.packageId !== null && address.namespaceOwners.includes(slot.packageId)
                && this.packagedFlowOwner(key) === slot.packageId;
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
    static disabledHolderHookRefused(this: Pick<FlowSlotsHost, 'logger'>, name: string, packageId: string, key: string): { readonly status: 'unadmitted' } {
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
    static packagedFlowSlotOwner(this: Pick<FlowSlotsHost, 'packagedFlowSource'>, name: string, packageId: string): string | undefined {
        return this.packagedFlowSource?.(name, packageId) === packageId ? packageId : undefined;
    }

    /** [#20761] Is `name` a packaged flow — {@link packagedFlowOwner}, as a verdict. */
    static isPackagedFlow(this: Pick<FlowSlotsHost, 'packagedFlowOwner'>, name: string): boolean {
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
    static refuseUnpackagedDefaultActive(this: Pick<FlowSlotsHost, 'isShippedFlowName'>, flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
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
    static isShippedFlowName(this: Pick<FlowSlotsHost, 'flowSlots' | 'isPackagedFlow' | 'packagedFlowSlotOwner'>, name: string, flow: FlowParsed): boolean {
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
     * ({@link packagedFlowDefaults}), not on every {@link isFlowEnabled},
     * and asked again after each change to the loader's set
     * ({@link refreshPackagedFlowDefaults}).
     */
    static packagedFlowDefault(this: Pick<FlowSlotsHost, 'flowArms' | 'flowSlots' | 'flows' | 'packagedFlowDefaultSource' | 'packagedFlowDefaults' | 'packagedFlowOwner'>, key: string): boolean | undefined {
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
    static refreshPackagedFlowDefaults(this: Pick<FlowSlotsHost, 'activateFlowTrigger' | 'deactivateFlowTrigger' | 'flowArms' | 'flows' | 'isFlowEnabled' | 'packagedFlowDefaults' | 'rejudgeSubflowCallers'>): string[] {
        const before = new Map<string, boolean>();
        for (const [key, armed] of this.flows) {
            if (this.flowArms.get(armed)?.source !== 'package') before.set(key, this.isFlowEnabled(key));
        }
        this.packagedFlowDefaults = new WeakMap();
        const moved: string[] = [];
        for (const [key, wasEnabled] of before) {
            if (this.isFlowEnabled(key) === wasEnabled) continue;
            if (wasEnabled) this.deactivateFlowTrigger(key);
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
    static flowNameRefusal(this: Pick<FlowSlotsHost, 'flowNameResolver'>, name: string, callerPackageId: string | null): PackageScopedRefusal | undefined {
        const resolution = this.flowNameResolver?.(name, callerPackageId);
        return resolution?.status === 'refused' ? resolution : undefined;
    }

    /** The body of `AutomationEngine#connectorNameRefusal`; the method's docblock there is its contract. */
    static connectorNameRefusal(this: Pick<FlowSlotsHost, 'flowCallerPackage' | 'resolveConnectorInstanceFor'>, connectorId: string, context: AutomationContext | undefined): PackageScopedRefusal | undefined {
        const resolved = this.resolveConnectorInstanceFor(connectorId, this.flowCallerPackage(context));
        return resolved.status === 'refused' ? resolved.refusal : undefined;
    }

    /** The body of `AutomationEngine#resolveConnectorInstanceFor`; the method's docblock there is its contract. */
    static resolveConnectorInstanceFor(this: Pick<FlowSlotsHost, 'codeRegisteredInstance' | 'connectorNameResolver' | 'connectors'>, connectorId: string, callerPackageId: string | null): ConnectorInstanceResolution {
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
    static codeRegisteredInstance(this: Pick<FlowSlotsHost, 'connectors'>, connectorId: string): ConnectorInstanceResolution {
        return this.connectors.get(connectorId, null)?.origin === 'plugin' ? { status: 'instance', packageId: null } : { status: 'none' };
    }

    /** The body of `AutomationEngine#flowCallerPackage`; the method's docblock there is its contract. */
    static flowCallerPackage(this: Pick<FlowSlotsHost, 'armedFlowPackage' | 'flowKeyOfRun'>, context: AutomationContext | undefined): string | null {
        // [#31696] The slot key the run stamped, where its flow's name is one
        // two slots hold; else the name, which is then its key.
        const caller = this.flowKeyOfRun(context);
        if (caller === undefined) return null;
        return this.armedFlowPackage(caller) ?? null;
    }

    /** The body of `AutomationEngine#armedFlowPackage`; the method's docblock there is its contract. */
    static armedFlowPackage(this: Pick<FlowSlotsHost, 'flowArms' | 'flows' | 'packagedFlowOwner'>, name: string): string | undefined {
        const armed = this.flows.get(name);
        if (!armed || this.flowArms.get(armed)?.source !== 'package') return undefined;
        return this.packagedFlowOwner(name);
    }

    /** The body of `AutomationEngine#flowHolder`; the method's docblock there is its contract. */
    static flowHolder(this: Pick<FlowSlotsHost, 'flowNameResolver'>, name: string): PackageScopedResolution | undefined {
        return this.flowNameResolver?.(name, null);
    }

    /** The body of `AutomationEngine#durableFlowHolder`; the method's docblock there is its contract. */
    static durableFlowHolder(this: Pick<FlowSlotsHost, 'flowNameResolver'>, name: string): PackageScopedResolution | undefined {
        return this.flowNameResolver?.(name, null, { includeDisabledPackages: true });
    }

    /** The body of `AutomationEngine#flowHolderPackage`; the method's docblock there is its contract. */
    static flowHolderPackage(this: Pick<FlowSlotsHost, 'flowHolder'>, name: string): string | null {
        const answer = this.flowHolder(name);
        return answer?.status === 'resolved' && answer.holder.kind === 'package' ? answer.holder.packageId : null;
    }

    /** The body of `AutomationEngine#flowDispatchHolder`; the method's docblock there is its contract. */
    static flowDispatchHolder(this: Pick<FlowSlotsHost, 'armedFlowPackage' | 'durableFlowHolder' | 'flowSlots'>, name: string): { packageId: string | null; claimBare: boolean; name?: string } {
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
