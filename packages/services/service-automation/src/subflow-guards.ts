// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The subflow guards of {@link AutomationEngine}: how a disabled or packaged
 * subflow and its callers are found and described, and the refusals that keep
 * an enable, a toggle or a caller from reaching a disabled subflow.
 *
 * [#25222] Slice 7 of the `engine.ts` split. Each function here is the body of
 * the `AutomationEngine` method of the same name, moved there unedited; a body
 * edited since says so in its own docblock, which then drops "moved unedited"
 * (`describeDisabledFlow`, `subflowTargets`, `rejudgeSubflowCallers`). Those
 * methods are `EnablementModule`'s now (#38905 item 7), which keeps each one's
 * docblock and calls the body with a {@link SubflowGuardsHost}
 * literal holding exactly the members the body reads. An async method's stub is
 * no longer `async`: it returns the promise the moved function makes.
 */

import type { FlowParsed } from '@objectstack/spec/automation';
import { describeTurnedOffPackagedItem } from '@objectstack/types';
import type { AutomationEngine } from './engine.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { EnablementModule } from './engine-enablement.js';
import type { SuspendedRunsModule } from './engine-suspended-runs.js';
import type { ExtensionsModule } from './engine-extensions.js';
import { subflowNoticeTrap, transitiveSubflowCallers } from './subflow-notice-guard.js';
import { regionSuspendingCall, subflowCalls } from './subflow-region-guard.js';
import { branchSuspendingCall } from './subflow-branch-guard.js';
import { subflowRetriedCallout } from './subflow-retry-guard.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/**
 * The members the moved bodies read, each typed off the class that owns it by
 * an indexed access, so a renamed or respelled member is a compile error; a
 * member still on the engine is typed off `AutomationEngine`. A member the
 * enablement module owns (#38905 item 7) is typed off `EnablementModule`: the
 * activation projection, the gate, the decline records, the subflow scans and
 * the caller-to-flow key function. A member the extension registries own
 * (#38905 item 3) is typed off `ExtensionsModule`: arming and disarming, and
 * the flow-to-trigger bindings as what its read accessor answers. The
 * parked-run read is typed off `SuspendedRunsModule` (#40550), which owns
 * the parked runs and calls {@link parkedRunsOf}. Each function takes the
 * `Pick` of the members its own body reads, and its caller passes exactly
 * those. Methods go as late-bound closures, so a spy or test double set on the
 * instance is still the one called. A field the class assigns
 * only at its declaration or in its constructor goes by value, so the value
 * passed is the field, including where an async body reads it after an `await`.
 */
export interface SubflowGuardsHost {
    readonly flowLedgerDisabled: EnablementModule['flowLedgerDisabled'];
    readonly flows: AutomationEngine['flows'];
    readonly isPackagedFlow: FlowSlotsModule['isPackagedFlow'];
    readonly subflowTargets: EnablementModule['subflowTargets'];
    readonly readSuspendedRuns: SuspendedRunsModule['readSuspendedRuns'];
    readonly isFlowEnabled: EnablementModule['isFlowEnabled'];
    readonly flowStatusDisabled: ReturnType<FlowCatalogModule['readFlowStatusDisabled']>;
    readonly ledgerDisabledChainReaches: EnablementModule['ledgerDisabledChainReaches'];
    readonly disabledPackagedSubflows: EnablementModule['disabledPackagedSubflows'];
    readonly describeDisabledSubflows: EnablementModule['describeDisabledSubflows'];
    readonly boundFlowTriggers: ReturnType<ExtensionsModule['readBoundFlowTriggers']>;
    readonly subflowDeclinedFlows: EnablementModule['subflowDeclinedFlows'];
    readonly subflowNoticeDeclinedFlows: EnablementModule['subflowNoticeDeclinedFlows'];
    readonly subflowRegionDeclinedFlows: EnablementModule['subflowRegionDeclinedFlows'];
    readonly subflowBranchDeclinedFlows: EnablementModule['subflowBranchDeclinedFlows'];
    readonly subflowRetryDeclinedFlows: EnablementModule['subflowRetryDeclinedFlows'];
    readonly packagedSubflowCallers: EnablementModule['packagedSubflowCallers'];
    readonly deactivateFlowTrigger: ExtensionsModule['deactivateFlowTrigger'];
    readonly activateFlowTrigger: ExtensionsModule['activateFlowTrigger'];
    readonly flowCallKey: EnablementModule['flowCallKey'];
}

/** The body of {@link EnablementModule.describeDisabledFlow}; that method's docblock is its contract. */
export function describeDisabledFlow(this: Pick<SubflowGuardsHost, 'flowLedgerDisabled'>, flowName: string): string {
    // [#27966] The ledger sentence is the one switched-off packaged item
    // sentence the action refusal reads as too; the ledger table and the ADR
    // go to the engine's log line, not to what the caller reads.
    if (this.flowLedgerDisabled.has(flowName)) return describeTurnedOffPackagedItem('flow');
    // Unchanged wording for the status dimension: it is what every existing
    // consumer and test reads, and this leg has no reason to move it.
    return `Flow '${flowName}' is disabled`;
}

/** The body of {@link EnablementModule.subflowTargets}; that method's docblock is its contract. */
export function subflowTargets(flow: FlowParsed): string[] {
    // [#28846] The top-level graph and every region body, in walk order.
    // [#28897] Through the reading the arming gate's region half shares.
    return subflowCalls(flow).map((call) => call.flowName);
}

/** The body of {@link EnablementModule.packagedSubflowCallers}, moved unedited; that method's docblock is its contract. */
export function packagedSubflowCallers(this: Pick<SubflowGuardsHost, 'flows' | 'isPackagedFlow' | 'subflowTargets'>, name: string): string[] {
    const callers: string[] = [];
    for (const [callerName, flow] of this.flows) {
        if (callerName === name) continue;
        if (!this.isPackagedFlow(callerName)) continue;
        if (this.subflowTargets(flow).includes(name)) callers.push(callerName);
    }
    return callers;
}

/** The body of `SuspendedRunsModule#parkedRunsOf`, moved unedited; that method's docblock is its contract. */
export async function parkedRunsOf(this: Pick<SubflowGuardsHost, 'readSuspendedRuns'>, flowNames: ReadonlySet<string>): Promise<Map<string, string[]>> {
    const parked = new Map<string, string[]>();
    if (flowNames.size === 0) return parked;
    for (const run of await this.readSuspendedRuns('throw', flowNames)) {
        if (!flowNames.has(run.flowName)) continue;
        parked.set(run.flowName, [...(parked.get(run.flowName) ?? []), run.runId]);
    }
    for (const runIds of parked.values()) runIds.sort();
    return parked;
}

/** The body of {@link EnablementModule.refuseUnderReachingCallers}, moved unedited; that method's docblock is its contract. */
export function refuseUnderReachingCallers(
    this: Pick<SubflowGuardsHost, 'isFlowEnabled'>,
    name: string,
    act: 'disable' | 'remove',
    callers: string[],
    parked: ReadonlyMap<string, string[]>,
): void {
    const armed = callers.filter((c) => this.isFlowEnabled(c));
    // Removal only: a switched-off caller guards while `name` is enabled,
    // because whether it still holds a parked run is not readable here.
    const switchOffFirst = act === 'remove' && this.isFlowEnabled(name);
    const unread = switchOffFirst ? callers.filter((c) => !armed.includes(c)) : [];
    const guarding = callers.filter((c) => armed.includes(c) || parked.has(c) || unread.includes(c));
    if (guarding.length === 0) return;

    const quote = (names: string[]) => names.map((n) => `'${n}'`).join(', ');
    const one = guarding.length === 1;
    const steps = [
        ...(armed.length > 0 ? [`disable the calling flow${armed.length === 1 ? '' : 's'} ${quote(armed)} first`] : []),
        ...[...parked].map(([caller, runIds]) => {
            const single = runIds.length === 1;
            return (
                `'${caller}' is disabled but still holds ${single ? 'a parked run' : `${runIds.length} parked runs`} ` +
                `that ${single ? 'resumes' : 'resume'} into its subflow node (${quote(runIds)}): cancel ` +
                `${single ? 'it' : 'each'} through the operator cancel door, ` +
                `POST /automation/${caller}/runs/:runId/cancel (ADR-0044), or let ${single ? 'it' : 'them'} finish`
            );
        }),
        ...(!switchOffFirst
            ? []
            : armed.length > 0
              ? [
                    `then switch '${name}' off, which reads whether a switched-off caller still holds a parked ` +
                        `run and names each one to cancel, and remove it after that`,
                ]
              : [
                    `switch '${name}' off first, which reads whether ${quote(unread)} still ` +
                        `hold${unread.length === 1 ? 's' : ''} a parked run and names each one to cancel, then remove it`,
                ]),
    ].join('; ');
    const [verb, gerund, keep] = act === 'disable'
        ? ['disabled', 'Disabling', 'leave this one armed']
        : ['removed', 'Removing', 'leave this one registered'];
    throw Object.assign(
        new Error(
            `Flow '${name}' cannot be ${verb} while ${guarding.length} packaged flow${one ? '' : 's'} ` +
                `still call${one ? 's' : ''} it as a subflow: ${quote(guarding)}. ${gerund} it would break ` +
                `${one ? 'that caller' : 'those callers'} mid-run at ${one ? 'its' : 'their'} subflow node with a ` +
                `late, inexplicable failure (ADR-0126 §7.3). ` +
                `${steps.charAt(0).toUpperCase()}${steps.slice(1)} — or ${keep}.`,
        ),
        // ADR-0112 envelope: code AND status. `DELETE_RESTRICTED` is the
        // standard catalog's "cannot do this due to dependencies" member
        // (409) — ⛔ no new ledger entry is minted here. Its `DELETE_`
        // prefix fits because the toggle ruling (commit 266436a7f,
        // recorded at `isFlowAuthoringWrite` in the runtime's automation
        // domain) holds that "disabling a shipped flow is functionally
        // equivalent to deleting it for as long as it stays off".
        { code: 'DELETE_RESTRICTED', status: 409, subflowCallers: guarding },
    );
}

/** The body of {@link EnablementModule.disabledPackagedSubflows}, moved unedited; that method's docblock is its contract. */
export function disabledPackagedSubflows(this: Pick<SubflowGuardsHost, 'flows' | 'flowLedgerDisabled' | 'subflowTargets' | 'isPackagedFlow' | 'isFlowEnabled' | 'flowStatusDisabled' | 'ledgerDisabledChainReaches'>, name: string): Array<{ name: string; ledger: boolean; status?: string }> {
    const flow = this.flows.get(name);
    if (!flow) return [];
    const loopCanClose = this.flowLedgerDisabled.has(name);
    const disabled: Array<{ name: string; ledger: boolean; status?: string }> = [];
    for (const target of new Set(this.subflowTargets(flow))) {
        const child = this.flows.get(target);
        if (!child || !this.isPackagedFlow(target)) continue;
        if (this.isFlowEnabled(target)) continue;
        const ledger = this.flowLedgerDisabled.has(target);
        const statusDisabled = this.flowStatusDisabled.get(target) === true;
        if (loopCanClose && ledger && !statusDisabled && this.ledgerDisabledChainReaches(target, name)) continue;
        const status = statusDisabled ? String((child as { status?: unknown }).status) : undefined;
        disabled.push({ name: target, ledger, ...(status !== undefined ? { status } : {}) });
    }
    return disabled;
}

/** The body of {@link EnablementModule.ledgerDisabledChainReaches}, moved unedited; that method's docblock is its contract. */
export function ledgerDisabledChainReaches(this: Pick<SubflowGuardsHost, 'flows' | 'subflowTargets' | 'flowLedgerDisabled' | 'isPackagedFlow'>, from: string, to: string): boolean {
    const seen = new Set<string>([from]);
    const pending = [from];
    while (pending.length > 0) {
        const flow = this.flows.get(pending.pop()!);
        if (!flow) continue;
        for (const target of this.subflowTargets(flow)) {
            if (target === to) return true;
            if (seen.has(target) || !this.flowLedgerDisabled.has(target)) continue;
            const next = this.flows.get(target);
            if (!next || !this.isPackagedFlow(target)) continue;
            seen.add(target);
            pending.push(target);
        }
    }
    return false;
}

/** The body of {@link EnablementModule.refuseEnableOntoDisabledSubflow}, moved unedited; that method's docblock is its contract. */
export function refuseEnableOntoDisabledSubflow(this: Pick<SubflowGuardsHost, 'flowLedgerDisabled' | 'isPackagedFlow' | 'disabledPackagedSubflows' | 'describeDisabledSubflows'>, name: string): void {
    if (!this.flowLedgerDisabled.has(name)) return;
    if (!this.isPackagedFlow(name)) return;
    const disabled = this.disabledPackagedSubflows(name);
    if (disabled.length === 0) return;

    const { reasons, remedy } = this.describeDisabledSubflows(disabled, 'this switch');
    const many = disabled.length !== 1;
    throw Object.assign(
        new Error(
            `Flow '${name}' cannot be enabled while ${disabled.length} packaged subflow${many ? 's' : ''} it calls ` +
                `${many ? 'are' : 'is'} disabled: ${reasons.join(', ')}. Enabled, it would fail at its subflow node ` +
                `on a disabled child — the late, inexplicable failure ADR-0126 §7.3 refuses to cause. ` +
                `${remedy.charAt(0).toUpperCase()}${remedy.slice(1)} first, then enable this flow — or leave it disabled.`,
        ),
        { code: 'RESOURCE_CONFLICT', status: 409 },
    );
}

/** The body of {@link EnablementModule.describeDisabledSubflows}, moved unedited; that method's docblock is its contract. */
export function describeDisabledSubflows(
    disabled: Array<{ name: string; ledger: boolean; status?: string }>,
    switchPhrase: 'this switch' | 'the activation switch',
): { reasons: string[]; remedy: string } {
    const quote = (names: string[]) =>
        names.length === 1
            ? `'${names[0]}'`
            : `${names.slice(0, -1).map((n) => `'${n}'`).join(', ')} and '${names[names.length - 1]}'`;
    const reasons = disabled.map((d) => {
        const why = [
            ...(d.ledger ? ['switched off in the activation ledger'] : []),
            ...(d.status !== undefined ? [`its definition's status is '${d.status}'`] : []),
        ].join(', and ');
        return `'${d.name}' (${why})`;
    });
    // The remedy follows each child's REAL state: the switch re-arms the
    // ledger bit, and only the definition moves a status.
    const byStatus = disabled.filter((d) => d.status !== undefined).map((d) => d.name);
    const byLedger = disabled.filter((d) => d.ledger).map((d) => d.name);
    const remedy = [
        ...(byStatus.length > 0
            ? [
                  `publish ${quote(byStatus)} with status 'active' (${switchPhrase} never changes a definition's ` +
                      `status; for a package that is read-only here, that takes a package version that ships ` +
                      `${byStatus.length === 1 ? 'it' : 'them'} active)`,
              ]
            : []),
        ...(byLedger.length > 0 ? [`enable ${quote(byLedger)}`] : []),
    ].join(' and ');
    return { reasons, remedy };
}

/** The body of {@link EnablementModule.rejudgeSubflowCallers}; that method's docblock is its contract. */
export function rejudgeSubflowCallers(this: Pick<SubflowGuardsHost, 'boundFlowTriggers' | 'subflowDeclinedFlows' | 'subflowNoticeDeclinedFlows' | 'subflowRegionDeclinedFlows' | 'subflowBranchDeclinedFlows' | 'subflowRetryDeclinedFlows' | 'flows' | 'subflowTargets' | 'packagedSubflowCallers' | 'disabledPackagedSubflows' | 'deactivateFlowTrigger' | 'activateFlowTrigger' | 'flowCallKey'>, subflow: string): void {
    if (
        this.boundFlowTriggers.size === 0 &&
        this.subflowDeclinedFlows.size === 0 &&
        this.subflowNoticeDeclinedFlows.size === 0 &&
        this.subflowRegionDeclinedFlows.size === 0 &&
        this.subflowBranchDeclinedFlows.size === 0 &&
        this.subflowRetryDeclinedFlows.size === 0
    ) return;
    const reoffered = new Set<string>();
    for (const caller of this.packagedSubflowCallers(subflow)) {
        const settled = this.boundFlowTriggers.has(caller)
            ? this.disabledPackagedSubflows(caller).length === 0
            : !this.subflowDeclinedFlows.has(caller);
        if (settled) continue;
        this.deactivateFlowTrigger(caller);
        this.activateFlowTrigger(caller);
        reoffered.add(caller);
    }
    // [#28840] The save-notice half reads the child's own calls, so every
    // caller whose calls reach `subflow` can move, packaged or not.
    // [#28897] So does the region half, which reads the same children.
    // [#38876] So does the branch half.
    // The subflow-retry half reads the same children through the same calls.
    for (const caller of transitiveSubflowCallers(this.flows, this.subflowTargets, subflow)) {
        if (reoffered.has(caller)) continue;
        const settled = this.boundFlowTriggers.has(caller)
            ? subflowNoticeTrap(this.flows, caller, this.flowCallKey) === undefined
                && regionSuspendingCall(this.flows, caller, this.flowCallKey) === undefined
                && branchSuspendingCall(this.flows, caller, this.flowCallKey) === undefined
                && subflowRetriedCallout(this.flows, caller, this.flowCallKey) === undefined
            : !this.subflowNoticeDeclinedFlows.has(caller)
                && !this.subflowRegionDeclinedFlows.has(caller)
                && !this.subflowBranchDeclinedFlows.has(caller)
                && !this.subflowRetryDeclinedFlows.has(caller);
        if (settled) continue;
        this.deactivateFlowTrigger(caller);
        this.activateFlowTrigger(caller);
    }
}

/** The body of {@link EnablementModule.refuseCustomerAuthoredToggle}, moved unedited; that method's docblock is its contract. */
export function refuseCustomerAuthoredToggle(this: Pick<SubflowGuardsHost, 'isPackagedFlow' | 'flowLedgerDisabled'>, name: string, enabled: boolean): void {
    if (this.isPackagedFlow(name)) return;
    const updateDoor = `its update door, PUT /automation/${name}, which takes the complete definition`;
    const ownSwitch = this.flowLedgerDisabled.has(name)
        ? `This flow's own switch is its definition's status, published through ${updateDoor} — but it is ` +
          `ALSO held off by an activation-ledger row recorded under the name '${name}' (for a packaged flow of ` +
          `that name, or by this switch before it refused customer-authored flows), and no status clears that ` +
          `row. To run this flow, clone it under a new name through POST /automation/${name}/clone, which ` +
          `arms the copy, and remove this one.`
        : `This flow's switch is its own definition's status: publish it through ${updateDoor}, with status ` +
          `'obsolete' to switch it off or 'active' to arm it.`;
    throw Object.assign(
        new Error(
            `Flow '${name}' cannot be ${enabled ? 'enabled' : 'disabled'} through this switch: the switch turns ` +
                `packaged flows on and off, and '${name}' was authored in this deployment, not shipped by a ` +
                `package. The switch records an installation's choice about a packaged flow in the activation ` +
                `ledger (sys_metadata_activation, ADR-0126 §7.2). ${ownSwitch} Nothing was changed.`,
        ),
        { code: 'RESOURCE_CONFLICT', status: 409 },
    );
}
