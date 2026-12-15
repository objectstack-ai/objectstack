// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41341] crm ships a flow X. A second package stores a flow row named X that
 * the own-item verdict declines (`isOwnPackageItem`): a co-owner of crm's
 * namespace, a package depending on crm, a package that declares no namespace,
 * a package the registry does not list, or hr's row declaring it overrides
 * crm's flow. That row is no holder of X: crm's shipped flow is armed in its
 * slot and dispatches at the boot pull, after `kernel:ready` and after a
 * `metadata:reloaded` re-sync, whichever package registers first, and the row
 * stays unarmed, and no read serves it any more: its own address answers no
 * item (a narrowing, declared in the changeset).
 *
 * ## What was broken (measured on `main` 22fbd34a)
 *
 * The registry hydration skipped the "declined stranger row" arm for a flow
 * only, so the row was registered by name, in the bare slot, stamped with its
 * own package. The registry then counted that package as a second holder of X
 * (`packageScopedHoldersOf` = crm and the row's package, for all five classes,
 * both orders), the flow-name resolver refused the bare name for a caller with
 * no package (ADR-0150 D3), and `registerFlow` refused crm's body at every
 * step: no slot armed, no insert fired, "arming neither" at the boot pull and
 * a refusal naming both packages at each of the three steps. The protocol's
 * flow view already served crm's flow alone, so the second holder was the
 * registry's count, never flow precedence's. The protocol reads followed the
 * holders: the read naming no package refused 409 naming both, and the row's
 * own address (`?package=` its package) served the declined row's body.
 *
 * ## Controls
 *
 * hr's own flow (ruling A on #34402, #41306) beside a declined row is still
 * armed in its own slot beside crm's, in both row orders. Two packages that
 * each ship X are still two slots, and the bare name is still refused 409,
 * naming those two only, with or without a declined row beside them.
 *
 * ## Harness
 *
 * The composition of `flow-own-item-slot-arming.integration.test.ts`: an
 * ObjectKernel, ObjectQLPlugin's metadata protocol over driver-sql on a
 * better-sqlite3 file, the packages registered through the `manifest` service
 * and the real automation plugin. The first boot stores the rows, the second,
 * cold, is measured.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, ObjectLogger, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { defineStack } from '@objectstack/spec';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine, FlowTrigger, FlowTriggerBinding } from './engine.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const CRM = 'com.acme.crm';
const HR = 'com.acme.hr';
/** A second package of crm's namespace, which declares crm (ADR-0141 D5): a co-owner. */
const CO_OWNER = 'com.acme.crmx';
const PAIR = `${CRM}.custom`;
/** A package of its own namespace that depends on crm (ADR-0146 D2). */
const DEPENDENT = 'com.acme.dep';
/** A package that declares no namespace: it meets every holder (ADR-0150 D2). */
const NO_NAMESPACE = 'com.acme.nons';
/** A second package of its own namespace that ships a flow X of its own (ADR-0150 D4). */
const ERP = 'com.acme.erp';
/** A package id the registry does not list. */
const UNLISTED = 'com.acme.unlisted';
const FLOW = 'crm_ticket_created';
const TICKET = 'crm_ticket';
const SYS = { isSystem: true } as const;

/** A flow X record-triggered on TICKET; `marker` names the body by its label and its end node. */
const ticketFlow = (marker: string, extra: Record<string, unknown> = {}) => {
    const end = `end_${marker.toLowerCase().replace(/[^a-z]/g, '_')}`;
    return {
        name: FLOW,
        label: marker,
        type: 'autolaunched',
        status: 'active',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { objectName: TICKET, triggerType: 'record-after-create' } },
            { id: end, type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: end }],
        ...extra,
    };
};

const manifest = (id: string, namespace: string | undefined, name: string, dependsOnCrm = false) => ({
    id,
    ...(namespace !== undefined ? { namespace } : {}),
    version: '1.0.0',
    type: 'plugin',
    name,
    ...(dependsOnCrm ? { dependencies: { [CRM]: '^1.0.0' } } : {}),
});
const stackOf = (m: Record<string, unknown>, rest: Record<string, unknown> = {}) =>
    defineStack({ manifest: m, ...rest } as never, { strict: false }) as Record<string, unknown>;

type Pkg = 'crm' | 'erp' | 'hr' | 'co-owner' | 'pair' | 'dependent' | 'no-namespace';
const STACKS: Record<Pkg, () => Record<string, unknown>> = {
    crm: () => stackOf(manifest(CRM, 'crm', 'crm'), {
        objects: [{ name: TICKET, label: 'Ticket', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }],
        flows: [ticketFlow('CRM')],
    }),
    erp: () => stackOf(manifest(ERP, 'erp', 'erp'), { flows: [ticketFlow('ERP')] }),
    hr: () => stackOf(manifest(HR, 'hr', 'hr')),
    'co-owner': () => stackOf(manifest(CO_OWNER, 'crm', 'crmx', true)),
    pair: () => stackOf(manifest(PAIR, 'crmc', 'crmc', true)),
    dependent: () => stackOf(manifest(DEPENDENT, 'dep', 'dep', true)),
    'no-namespace': () => stackOf(manifest(NO_NAMESPACE, undefined, 'nons')),
};

type Row = 'hr' | 'legacy' | 'co-owner' | 'pair' | 'dependent' | 'no-namespace' | 'unlisted' | 'hr-overrides';
const row = (id: string, packageId: string | null, marker: string, extra: Record<string, unknown> = {}) =>
    ({ id, name: FLOW, type: 'flow', state: 'active', package_id: packageId, metadata: JSON.stringify(ticketFlow(marker, extra)) });
const ROWS: Record<Row, () => Record<string, unknown>> = {
    hr: () => row('meta_hr', HR, 'HR'),
    legacy: () => row('meta_legacy', null, 'LEGACY'),
    'co-owner': () => row('meta_co_owner', CO_OWNER, 'CO-OWNER'),
    pair: () => row('meta_pair', PAIR, 'PAIR'),
    dependent: () => row('meta_dependent', DEPENDENT, 'DEPENDENT'),
    'no-namespace': () => row('meta_no_namespace', NO_NAMESPACE, 'NO-NAMESPACE'),
    unlisted: () => row('meta_unlisted', UNLISTED, 'UNLISTED'),
    'hr-overrides': () => row('meta_hr_overrides', HR, 'HR-OVERRIDES', { overrides: { package: CRM, basedOn: '1.0.0' } }),
};

const kernels: ObjectKernel[] = [];
const dirs: string[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    for (const k of kernels.splice(0)) await k.shutdown().catch(() => {});
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The body the slot filed under `key` holds, by its label. */
function labelAtKey(engine: AutomationEngine, key: string): string | undefined {
    const slot = engine.getFlowSlots(FLOW).find((s) => engine.flowSlotKey(s.packageId, FLOW) === key);
    return slot ? (engine.getFlowSlot(slot.packageId, FLOW) as { label?: string } | null)?.label : undefined;
}

/** Each slot of X: its package and the body it holds. */
const armedSlots = (engine: AutomationEngine) => Object.fromEntries(engine.getFlowSlots(FLOW).map((slot) => [
    slot.packageId ?? '(no package)',
    (engine.getFlowSlot(slot.packageId, FLOW) as { label?: string } | null)?.label,
]));

/** Boot on `file`. `start` runs after the automation plugin's start (the boot pull), before `kernel:ready`. */
async function boot(file: string, pkgs: readonly Pkg[], fired: string[], start: (ql: ObjectQL, engine: AutomationEngine) => Promise<void>) {
    const kernel = new ObjectKernel({ logger: { level: 'fatal' }, gracefulShutdown: false } as never);
    kernels.push(kernel);
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
    let context: PluginContext | undefined;
    await kernel.use({
        name: 'test.driver.sqlite',
        type: 'standard',
        version: '1.0.0',
        async init(ctx: PluginContext) {
            ctx.registerService('driver.default', driver);
        },
    } as Plugin);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    await kernel.use({
        name: 'test.packages',
        type: 'standard',
        version: '1.0.0',
        dependencies: ['com.objectstack.engine.objectql', 'com.objectstack.service-automation'],
        async init(ctx: PluginContext) {
            context = ctx;
            const manifests = ctx.getService<{ register(m: unknown): Promise<void> }>('manifest');
            for (const pkg of pkgs) {
                const stack = STACKS[pkg]();
                await manifests.register({ ...(stack.manifest as object), ...stack });
            }
            const ql = () => ctx.getService<ObjectQL>('objectql');
            const automation = () => ctx.getService<AutomationEngine>('automation');
            const trigger: FlowTrigger = {
                type: 'record_change',
                start(binding: FlowTriggerBinding, callback: (c: AutomationContext) => Promise<void>) {
                    const hookPackage = `qa-41341-trigger:${binding.flowName}`;
                    ql().unregisterHooksByPackage(hookPackage);
                    ql().registerHook('afterInsert', async (hook: { result?: unknown }) => {
                        fired.push(`${binding.flowName} → ${labelAtKey(automation(), binding.flowName)}`);
                        await callback({ record: hook.result, object: binding.object, event: 'afterInsert' } as never);
                    }, { object: binding.object, packageId: hookPackage });
                },
                stop(flowName: string) {
                    ql().unregisterHooksByPackage(`qa-41341-trigger:${flowName}`);
                },
            };
            automation().registerTrigger(trigger);
        },
        async start(ctx: PluginContext) {
            const ql = ctx.getService<ObjectQL>('objectql');
            await installDefaultOrganization(ql as never);
            await start(ql, ctx.getService<AutomationEngine>('automation'));
        },
    } as Plugin);
    await kernel.bootstrap();
    return { kernel, context: () => context!, automation: kernel.getService<AutomationEngine>('automation'), ql: kernel.getService<ObjectQL>('objectql') };
}

/** What one step left armed, and what one insert fired then. */
interface Step {
    slots: Record<string, string | undefined>;
    fired: string[];
}

/**
 * The first boot stores `rows`; the second, cold, is measured at the boot pull,
 * after `kernel:ready` and after a `metadata:reloaded` re-sync, one insert each.
 */
async function measure(pkgs: readonly Pkg[], rows: readonly Row[]) {
    const dir = mkdtempSync(join(tmpdir(), 'qa-41341-'));
    dirs.push(dir);
    const file = join(dir, 'store.db');
    const first = await boot(file, pkgs, [], async (ql) => {
        for (const r of rows) await ql.insert('sys_metadata', ROWS[r](), { context: SYS } as never);
    });
    await first.kernel.shutdown();
    kernels.splice(kernels.indexOf(first.kernel), 1);
    const warn = vi.spyOn(ObjectLogger.prototype, 'warn');
    const fired: string[] = [];
    let pull: Step | undefined;
    const measured = await boot(file, pkgs, fired, async (ql, engine) => {
        const slots = armedSlots(engine);
        await ql.insert(TICKET, { title: 'at the boot pull' }, { context: SYS } as never);
        pull = { slots, fired: fired.splice(0).sort() };
    });
    const step = async (title: string): Promise<Step> => {
        const slots = armedSlots(measured.automation);
        await measured.ql.insert(TICKET, { title }, { context: SYS } as never);
        return { slots, fired: fired.splice(0).sort() };
    };
    const ready = await step('after kernel:ready');
    await measured.context().trigger('metadata:reloaded', {});
    const resync = await step('after the re-sync');
    const lines = warn.mock.calls.map(([message, meta]) => ({ message: String(message), meta: meta as { flow?: unknown; error?: unknown } | undefined }));
    const collisions = lines.filter((l) => l.message.includes('Flow name collision') && l.message.includes(`'${FLOW}'`)).map((l) => l.message);
    const refusals = lines.filter((l) => l.message.endsWith('failed to register flow') && l.meta?.flow === FLOW).map((l) => String(l.meta?.error));
    const registry = (measured.ql as unknown as { registry: { packageScopedHoldersOf(type: string, name: string): string[] } }).registry;
    const view = await measured.kernel.getService<{ getMetaItemsForExecution(r: { type: string }): Promise<{ items?: unknown[] }> }>('protocol')
        .getMetaItemsForExecution({ type: 'flow' });
    const served = (view.items ?? []).filter((item) => (item as { name?: unknown }).name === FLOW)
        .map((item) => (item as { label?: string }).label).sort();
    return { ...measured, served, pull: pull!, ready, resync, collisions, refusals, holders: [...registry.packageScopedHoldersOf('flow', FLOW)].sort(), warnings: lines.map((l) => l.message) };
}

const CRM_ONLY = { [CRM]: 'CRM' };
const CRM_FIRED = [`${FLOW} → CRM`];
const STEPS = (booted: Awaited<ReturnType<typeof measure>>) =>
    [['boot pull', booted.pull], ['kernel:ready', booted.ready], ['re-sync', booted.resync]] as const;

/** Each declined class: the packages it registers (crm first), its stored row, the row's package and label. */
const DECLINED: ReadonlyArray<readonly [string, readonly Pkg[], Row, string, string]> = [
    ["a co-owner of crm's namespace", ['crm', 'co-owner'], 'co-owner', CO_OWNER, 'CO-OWNER'],
    ['a dependent of crm', ['crm', 'dependent'], 'dependent', DEPENDENT, 'DEPENDENT'],
    ['a package that declares no namespace', ['crm', 'no-namespace'], 'no-namespace', NO_NAMESPACE, 'NO-NAMESPACE'],
    ['a package the registry does not list', ['crm', 'hr'], 'unlisted', UNLISTED, 'UNLISTED'],
    ["hr's row declaring it overrides crm's flow", ['crm', 'hr'], 'hr-overrides', HR, 'HR-OVERRIDES'],
];

describe("[#41341] a stored flow row the own-item verdict declines is no holder: crm's shipped flow is armed beside it", () => {
    for (const [what, pkgs, declined, rowPackage, rowLabel] of DECLINED) {
        for (const order of [pkgs, [...pkgs].reverse()]) {
            it(`${what}, ${order.join(' before ')}: crm's flow armed and dispatched at every step; the row unarmed and unserved`, async () => {
                const booted = await measure(order, [declined]);
                // FROM (main 22fbd34a): [crm, the row's package], so the bare name was refused.
                expect(booted.holders, "the registry's holders of X").toEqual([CRM]);
                // FROM: {} and [] at every step ("arming neither").
                for (const [at, step] of STEPS(booted)) {
                    expect(step.slots, `${at}: slots`).toEqual(CRM_ONLY);
                    expect(step.fired, `${at}: one insert fires crm's flow`).toEqual(CRM_FIRED);
                }
                expect(booted.collisions, 'no step arms neither').toEqual([]);
                expect(booted.refusals, 'no step refuses crm\'s flow').toEqual([]);
                // The row reaches no step as a contender, so no receipt names it.
                expect(booted.automation.getShadowedFlows()).toEqual([]);
                // The bare read answers what it answers for crm alone.
                await expect(booted.automation.getFlow(FLOW)).resolves.toMatchObject({ label: 'CRM' });
                // The protocol reads. The read naming no package: FROM the two-holder refusal (409
                // RESOURCE_CONFLICT naming crm and the row's package) TO crm's flow. The row's own address
                // (`?package=` the row's package): FROM the declined row's body (the package was a holder,
                // so the address was admitted and served its bare-slot entry) TO no item. `?package=crm`:
                // crm's flow, before and after.
                const protocol = booted.kernel.getService<{ getMetaItem(r: { type: string; name: string; packageId?: string }): Promise<{ item?: { label?: string } | null }> }>('protocol');
                expect((await protocol.getMetaItem({ type: 'flow', name: FLOW }))?.item?.label, 'the read naming no package').toBe('CRM');
                expect((await protocol.getMetaItem({ type: 'flow', name: FLOW, packageId: CRM }))?.item?.label, '?package=crm').toBe('CRM');
                expect((await protocol.getMetaItem({ type: 'flow', name: FLOW, packageId: rowPackage }))?.item ?? null, "the row's own address").toBeNull();
                // The other reads at the row's own address (in-process; the HTTP routes call these). `/layers`:
                // FROM code, overlay and effective all the row's body TO no code and no effective item (the
                // overlay still reports the stored row). The execution read: FROM the row's body TO no item.
                // The list at the row's package: [] before and after (positive control).
                const reads = protocol as unknown as {
                    getMetaItemLayered(r: { type: string; name: string; packageId?: string }): Promise<{ code?: { label?: string } | null; overlay?: { label?: string } | null; effective?: { label?: string } | null }>;
                    getMetaItemForExecution(r: { type: string; name: string; packageId?: string }): Promise<{ item?: unknown }>;
                    getMetaItems(r: { type: string; packageId?: string }): Promise<{ items?: Array<{ name?: string }> }>;
                };
                const layers = await reads.getMetaItemLayered({ type: 'flow', name: FLOW, packageId: rowPackage });
                expect(layers.code ?? null, "/layers at the row's address: code").toBeNull();
                expect(layers.effective ?? null, "/layers at the row's address: effective").toBeNull();
                expect(layers.overlay?.label, "/layers at the row's address: the stored overlay").toBe(rowLabel);
                const crmLayers = await reads.getMetaItemLayered({ type: 'flow', name: FLOW, packageId: CRM });
                expect([crmLayers.code?.label, crmLayers.effective?.label], '/layers at crm: code and effective').toEqual(['CRM', 'CRM']);
                expect((await reads.getMetaItemForExecution({ type: 'flow', name: FLOW, packageId: rowPackage })).item ?? null, "the execution read at the row's address").toBeNull();
                expect(((await reads.getMetaItems({ type: 'flow', packageId: rowPackage })).items ?? []).filter((i) => i.name === FLOW), "the list at the row's package").toEqual([]);
                // The execution view serves crm's flow alone (positive control), and no registry entry of X
                // carries the row's body or its package's stamp.
                expect(booted.served).toEqual(['CRM']);
                const entries = [...((booted.ql as unknown as { registry: { metadata: Map<string, Map<string, unknown>> } })
                    .registry.metadata.get('flow') ?? new Map()).entries()]
                    .filter(([key]) => key === FLOW || key.endsWith(`:${FLOW}`) || key.includes(`\u0000${FLOW}`))
                    .map(([, item]) => item as { label?: string; _packageId?: string });
                expect(entries.map((e) => e.label), 'crm\'s entry is there').toContain('CRM');
                expect(entries.filter((e) => e.label === rowLabel || e._packageId === rowPackage)).toEqual([]);
            }, 60_000);
        }
    }
});

describe('[#41341] CONTROL: an own item and two shipping packages are holders, beside a declined row as without one', () => {
    for (const rows of [['hr', 'co-owner'], ['co-owner', 'hr']] as const) {
        it(`hr's own flow and a co-owner's row, stored ${rows.join(' then ')}: crm's and hr's flows each armed in their own slot`, async () => {
            const booted = await measure(['crm', 'hr', 'co-owner'], rows);
            expect(booted.holders).toEqual([CRM, HR]);
            for (const [at, step] of STEPS(booted)) {
                expect(step.slots, `${at}: slots`).toEqual({ [CRM]: 'CRM', [HR]: 'HR' });
                expect(step.fired, `${at}: fired`).toEqual([`${CRM}/${FLOW} → CRM`, `${HR}/${FLOW} → HR`]);
            }
            const refused = await booted.automation.getFlow(FLOW).then(() => undefined, (e: unknown) => e);
            expect(refused).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
            expect(((refused as { refusal?: { candidates?: Array<{ packageId?: string }> } }).refusal?.candidates ?? [])
                .map((c) => c.packageId).sort()).toEqual([CRM, HR]);
        }, 60_000);
    }

    for (const [shape, rows] of [['two shipping packages', []], ["two shipping packages and a co-owner's row", ['co-owner']]] as const) {
        for (const pkgs of [['crm', 'erp', 'co-owner'], ['co-owner', 'erp', 'crm']] as const) {
            it(`${shape}, ${pkgs.join(' before ')}: both armed in their own slots; the bare name refused 409 naming the two`, async () => {
                const booted = await measure(pkgs, rows);
                expect(booted.holders).toEqual([CRM, ERP]);
                for (const [at, step] of STEPS(booted)) {
                    expect(step.slots, `${at}: slots`).toEqual({ [CRM]: 'CRM', [ERP]: 'ERP' });
                    expect(step.fired, `${at}: fired`).toEqual([`${CRM}/${FLOW} → CRM`, `${ERP}/${FLOW} → ERP`]);
                }
                const refused = await booted.automation.getFlow(FLOW).then(() => undefined, (e: unknown) => e);
                expect(refused).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
                expect(((refused as { refusal?: { candidates?: Array<{ packageId?: string }> } }).refusal?.candidates ?? [])
                    .map((c) => c.packageId).sort()).toEqual([CRM, ERP]);
            }, 60_000);
        }
    }
});
