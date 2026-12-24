// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41306, #34402 ruling A 7666203447] crm ships a flow X; hr, a package of
 * its own namespace that ships no flow X and has no claim on crm, stores its
 * own flow X. The reads serve hr's row as hr's own item (#41163) and the
 * registry holds it in hr's own slot (#41212), so two packages hold X. Each
 * flow is armed in its own `(package, name)` slot and dispatches on its own
 * trigger, at the boot pull, after `kernel:ready` and after a
 * `metadata:reloaded` re-sync, whichever package registers first.
 *
 * ## What was broken (measured on `main` b5470232)
 *
 * The boot pull, the `kernel:ready` bind and the re-sync each met a name the
 * resolver refuses for a caller with no package (ADR-0150 D3) through the
 * one-owner precedence: "Flow name collision … arming neither", and every
 * `registerFlow` of X refused naming both. No definition of X was armed, so
 * crm's shipped flow stopped running on its trigger because hr stored a flow
 * of the same name, with no message beyond the boot warnings.
 *
 * ## Controls
 *
 * Measured cell by cell on `main` and pinned here unchanged: crm alone (hr
 * installed, no row) arms crm's flow; a package-less row is shadowed by it;
 * crm's pair's row (no `overrides`) is shadowed by it. A row the own-item
 * verdict declines — a co-owner of crm's namespace, a dependent of crm, a
 * package with no namespace, an unlisted package, hr's row declaring it
 * overrides crm's flow — is no holder (#41341): crm's flow is armed in its
 * slot and the row is not; both orders and the controls beside it are in
 * `flow-declined-row-holder.integration.test.ts`.
 *
 * ## Why this harness
 *
 * The composition the card names, as `flow-declared-override-first-boot-pull`
 * builds it: an ObjectKernel, ObjectQLPlugin's metadata protocol over
 * driver-sql on a better-sqlite3 file, the packages registered through the
 * `manifest` service and the real automation plugin. A stored row is read back
 * only by a cold boot, so the first boot stores the rows and the second is
 * measured. The record trigger binds through ObjectQL's own `registerHook`,
 * and a real insert fires it; each firing names the slot key it was bound
 * under and the body that key holds.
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
/** A package id the registry does not list. */
const UNLISTED = 'com.acme.unlisted';
const FLOW = 'crm_ticket_created';
const TICKET = 'crm_ticket';
/** A package shipping one object and no flow, which the writable packages below depend on. */
const DESK = 'com.acme.desk';
const DESK_ITEM = 'desk_item';
/** A package depending on DESK that ships a flow `shared_note`. */
const SHIPPER = 'com.acme.shipper';
const SYS = { isSystem: true } as const;

/** A flow X record-triggered on TICKET; `marker` names the body by its label and its end node. */
const ticketFlow = (marker: string, extra: Record<string, unknown> = {}, objectName = TICKET) => {
    const end = `end_${marker.toLowerCase().replace(/[^a-z]/g, '_')}`;
    return {
        name: FLOW,
        label: marker,
        type: 'autolaunched',
        status: 'active',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { objectName, triggerType: 'record-after-create' } },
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

type Pkg = 'crm' | 'desk' | 'shipper' | 'hr' | 'co-owner' | 'pair' | 'dependent' | 'no-namespace';
const STACKS: Record<Pkg, () => Record<string, unknown>> = {
    crm: () => stackOf(manifest(CRM, 'crm', 'crm'), {
        objects: [{ name: TICKET, label: 'Ticket', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }],
        flows: [ticketFlow('CRM')],
    }),
    desk: () => stackOf(manifest(DESK, 'desk', 'desk'), {
        objects: [{ name: DESK_ITEM, label: 'Item', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }],
    }),
    shipper: () => stackOf({ ...manifest(SHIPPER, 'ship', 'ship'), dependencies: { [DESK]: '^1.0.0' } }, {
        flows: [{ ...ticketFlow('SHIPPER', {}, DESK_ITEM), name: 'shared_note' }],
    }),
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

type Registry = {
    installPackage(m: unknown, kind: string): unknown;
    disablePackage(id: string): unknown;
    enablePackage(id: string): unknown;
};

/**
 * Boot on `file`. `start` runs after the automation plugin's start (the boot pull), before `kernel:ready`;
 * `install` before it, where a boot reads its writable packages. Paused runs are kept in memory unless asked.
 */
async function boot(file: string, pkgs: readonly Pkg[], fired: string[], start: (ql: ObjectQL, engine: AutomationEngine) => Promise<void>, options: { suspendedRunStore?: 'auto'; install?: (registry: Registry) => void } = {}) {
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
    await kernel.use(new AutomationServicePlugin({ suspendedRunStore: options.suspendedRunStore ?? 'memory' }));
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
            options.install?.((ql() as unknown as { registry: Registry }).registry);
            const automation = () => ctx.getService<AutomationEngine>('automation');
            const trigger: FlowTrigger = {
                type: 'record_change',
                start(binding: FlowTriggerBinding, callback: (c: AutomationContext) => Promise<void>) {
                    const hookPackage = `qa-41306-trigger:${binding.flowName}`;
                    ql().unregisterHooksByPackage(hookPackage);
                    ql().registerHook('afterInsert', async (hook: { result?: unknown }) => {
                        fired.push(`${binding.flowName} → ${labelAtKey(automation(), binding.flowName)}`);
                        await callback({ record: hook.result, object: binding.object, event: 'afterInsert' } as never);
                    }, { object: binding.object, packageId: hookPackage });
                },
                stop(flowName: string) {
                    ql().unregisterHooksByPackage(`qa-41306-trigger:${flowName}`);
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
    const dir = mkdtempSync(join(tmpdir(), 'qa-41306-'));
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
    return { ...measured, pull: pull!, ready, resync, collisions, refusals, holders: [...registry.packageScopedHoldersOf('flow', FLOW)].sort(), warnings: lines.map((l) => l.message) };
}

const BOTH_SLOTS = { [CRM]: 'CRM', [HR]: 'HR' };
const BOTH_FIRED = [`${CRM}/${FLOW} → CRM`, `${HR}/${FLOW} → HR`];

describe("[#41306] an unrelated package's own stored flow beside a shipped flow of the name: each is armed in its own slot", () => {
    const ORDERS: ReadonlyArray<[string, Pkg[]]> = [
        ['hr registered before crm', ['hr', 'crm']],
        ['crm registered before hr', ['crm', 'hr']],
    ];
    for (const [order, pkgs] of ORDERS) {
        it(`${order}: both flows armed and dispatched at the boot pull, after kernel:ready and after the re-sync`, async () => {
            const booted = await measure(pkgs, ['hr']);
            expect(booted.holders, 'control: the registry holds X under both packages').toEqual([CRM, HR]);
            // FROM (main b5470232): {} and [] at every step — "arming neither".
            for (const [at, step] of [['boot pull', booted.pull], ['kernel:ready', booted.ready], ['re-sync', booted.resync]] as const) {
                expect(step.slots, `${at}: slots`).toEqual(BOTH_SLOTS);
                expect(step.fired, `${at}: one insert fires each flow, its own body`).toEqual(BOTH_FIRED);
            }
            expect(booted.collisions, 'no step arms neither').toEqual([]);
            expect(booted.refusals, 'no step refuses either flow').toEqual([]);
            expect(booted.automation.getShadowedFlows()).toEqual([]);
        }, 60_000);

        it(`${order}: each flow runs at its own address; the bare name still refuses, naming both`, async () => {
            const booted = await measure(pkgs, ['hr']);
            expect(await booted.automation.executeSlot(CRM, FLOW)).toMatchObject({ success: true });
            expect(await booted.automation.executeSlot(HR, FLOW)).toMatchObject({ success: true });
            // The bare read is the truly ambiguous one: the resolver's refusal, its code and its sentence.
            const refused = await booted.automation.getFlow(FLOW).then(() => undefined, (e: unknown) => e);
            expect(refused).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
            const candidates = ((refused as { refusal?: { candidates?: Array<{ packageId?: string }> } }).refusal?.candidates ?? [])
                .map((c) => c.packageId).sort();
            expect(candidates).toEqual([CRM, HR]);
            expect(String((refused as Error).message)).toMatch(
                new RegExp(`^The flow "${FLOW}" is held by 2 packages in this environment and the caller names no package`),
            );
        }, 60_000);
    }

    for (const rows of [['hr', 'legacy'], ['legacy', 'hr']] as const) {
        it(`a package-less row beside both, stored ${rows.join(' then ')}: both flows armed, the row customizes neither`, async () => {
            const booted = await measure(['crm', 'hr'], rows);
            for (const step of [booted.pull, booted.ready, booted.resync]) {
                expect(step.slots).toEqual(BOTH_SLOTS);
                expect(step.fired).toEqual(BOTH_FIRED);
            }
            // ADR-0150 D4 seat ruling Q4 on #31696: a row naming no package beside two holders overlays neither.
            expect(booted.warnings.some((w) => w.includes(`Flow name '${FLOW}' is held by 2 packages ('${CRM}', '${HR}')`)
                && w.includes('customizes neither and is not armed'))).toBe(true);
        }, 60_000);
    }
});

describe('[#41306] CONTROL: what the own-item verdict does not admit is armed as on main', () => {
    it('crm alone, hr installed with no row: crm\'s flow armed in the bare slot at every step', async () => {
        const booted = await measure(['hr', 'crm'], []);
        expect(booted.holders).toEqual([CRM]);
        for (const step of [booted.pull, booted.ready, booted.resync]) {
            expect(step.slots).toEqual({ [CRM]: 'CRM' });
            expect(step.fired).toEqual([`${FLOW} → CRM`]);
        }
    }, 60_000);

    for (const [what, pkgs, rows, shadowedPackage] of [
        ['a package-less row', ['crm'], ['legacy'], undefined],
        ["crm's pair's row, declaring no override", ['crm', 'pair'], ['pair'], PAIR],
    ] as const) {
        it(`${what}: crm's flow armed, the row shadowed, at every step`, async () => {
            const booted = await measure(pkgs, rows);
            expect(booted.holders).toEqual([CRM]);
            for (const step of [booted.pull, booted.ready, booted.resync]) {
                expect(step.slots).toEqual({ [CRM]: 'CRM' });
                expect(step.fired).toEqual([`${FLOW} → CRM`]);
            }
            expect(booted.automation.getShadowedFlows()).toEqual([
                {
                    name: FLOW,
                    armed: { source: 'package', packageId: CRM },
                    shadowed: [{ source: 'runtime', ...(shadowedPackage ? { packageId: shadowedPackage } : {}) }],
                },
            ]);
        }, 60_000);
    }

    // [#41341] FROM (main b5470232 through 22fbd34a), cell by cell: the
    // registry counted the row's package as a second holder, the verdict
    // declined the row, so nothing was armed and every step named both. TO:
    // the declined row is no holder, so crm's flow is armed in its slot at
    // every step and the row is not.
    for (const [what, pkgs, rows] of [
        ["a co-owner of crm's namespace", ['crm', 'co-owner'], ['co-owner']],
        ['a dependent of crm', ['crm', 'dependent'], ['dependent']],
        ['a package that declares no namespace', ['crm', 'no-namespace'], ['no-namespace']],
        ['a package the registry does not list', ['crm'], ['unlisted']],
        ["hr's row declaring it overrides crm's flow", ['hr', 'crm'], ['hr-overrides']],
    ] as const) {
        it(`${what}: crm's flow armed at every step, the row is no holder and unarmed`, async () => {
            const booted = await measure(pkgs, rows);
            expect(booted.holders).toEqual([CRM]);
            for (const step of [booted.pull, booted.ready, booted.resync]) {
                expect(step.slots).toEqual({ [CRM]: 'CRM' });
                expect(step.fired).toEqual([`${FLOW} → CRM`]);
            }
            expect(booted.collisions).toEqual([]);
            expect(booted.refusals).toEqual([]);
        }, 60_000);
    }
});

/** The metadata protocol's write doors, as `PUT` / `DELETE /api/v1/meta/flow/:name?package=` call them. */
interface FlowWriteDoors {
    saveMetaItem(request: { type: string; name: string; item: unknown; packageId?: string }): Promise<unknown>;
    deleteMetaItem(request: { type: string; name: string; packageId?: string }): Promise<unknown>;
}

/** Two writable packages of their own namespaces, unrelated to crm. */
const NOTES = 'com.acme.notes';
const MEMOS = 'com.acme.memos';

/**
 * [#42772] The mutation sync withdrew a deleted flow only when no package held
 * the name any more, so beside another package's flow of the name the deleted
 * one kept its slot and its trigger until a restart, behind a 200. The
 * `metadata:reloaded` re-sync met the same standing slot when a package was
 * disabled, and there both flows stopped.
 *
 * crm's flow is triggered by TICKET, every saved one by DESK_ITEM; `insert`
 * writes one record of each, so a flow missing from its answer did not run.
 */
describe("[#42772] a flow that goes beside another package's flow of the name stops alone, on the running engine", () => {
    async function live() {
        const dir = mkdtempSync(join(tmpdir(), 'qa-42772-'));
        dirs.push(dir);
        const fired: string[] = [];
        const booted = await boot(join(dir, 'store.db'), ['crm', 'desk'], fired, async () => {});
        const registry = (booted.ql as unknown as { registry: {
            installPackage(m: unknown, kind: string): unknown;
            disablePackage(id: string): unknown;
            enablePackage(id: string): unknown;
        } }).registry;
        for (const [id, namespace, dependency] of [[NOTES, 'notes', DESK], [MEMOS, 'memos', DESK], [PAIR, 'crmc', CRM]] as const) {
            registry.installPackage({ id, name: id, namespace, version: '1.0.0', dependencies: { [dependency]: '^1.0.0' } }, 'authored');
        }
        const doors = booted.kernel.getService<FlowWriteDoors>('protocol');
        const slotsBecome = (slots: Record<string, string>) =>
            vi.waitFor(() => expect(armedSlots(booted.automation)).toEqual(slots));
        return {
            ...booted,
            registry,
            slotsBecome,
            save: (packageId: string, marker: string) =>
                doors.saveMetaItem({ type: 'flow', name: FLOW, item: ticketFlow(marker, {}, DESK_ITEM), packageId }),
            saveOverride: () => doors.saveMetaItem({
                type: 'flow', name: FLOW, packageId: PAIR,
                item: ticketFlow('OVERRIDE', { overrides: { package: CRM, basedOn: '1.0.0' } }),
            }),
            remove: (packageId: string) => doors.deleteMetaItem({ type: 'flow', name: FLOW, packageId }),
            insert: async () => {
                fired.length = 0;
                await booted.ql.insert(TICKET, { title: 'a ticket' }, { context: SYS } as never);
                await booted.ql.insert(DESK_ITEM, { title: 'an item' }, { context: SYS } as never);
                return [...fired].sort();
            },
        };
    }

    it('the deleted flow stops, the shipped flow keeps running; saved again, it runs again', async () => {
        const app = await live();
        await app.save(NOTES, 'NOTES');
        await app.slotsBecome({ [CRM]: 'CRM', [NOTES]: 'NOTES' });
        const bothFired = [`${CRM}/${FLOW} → CRM`, `${NOTES}/${FLOW} → NOTES`];
        expect(await app.insert(), 'control: both run before the delete').toEqual(bothFired);

        await app.remove(NOTES);
        await app.slotsBecome({ [CRM]: 'CRM' });
        expect(await app.insert()).toEqual([`${FLOW} → CRM`]);
        expect(app.automation.getFlowRuntimeStates().filter((s) => s.name === FLOW)).toMatchObject([
            { packageId: CRM, enabled: true, bound: true },
        ]);

        await app.save(NOTES, 'NOTES');
        await app.slotsBecome({ [CRM]: 'CRM', [NOTES]: 'NOTES' });
        expect(await app.insert()).toEqual(bothFired);
    }, 60_000);

    it('of two writable packages beside the shipper, only the one deleted from stops', async () => {
        const app = await live();
        await app.save(NOTES, 'NOTES');
        await app.save(MEMOS, 'MEMOS');
        await app.slotsBecome({ [CRM]: 'CRM', [NOTES]: 'NOTES', [MEMOS]: 'MEMOS' });

        await app.remove(NOTES);
        await app.slotsBecome({ [CRM]: 'CRM', [MEMOS]: 'MEMOS' });
        expect(await app.insert()).toEqual([`${CRM}/${FLOW} → CRM`, `${MEMOS}/${FLOW} → MEMOS`]);
    }, 60_000);

    it("the shipped flow's declared override is the survivor: it keeps running, the deleted flow stops", async () => {
        const app = await live();
        await app.saveOverride();
        await app.slotsBecome({ [CRM]: 'OVERRIDE' });
        await app.save(NOTES, 'NOTES');
        await app.slotsBecome({ [CRM]: 'OVERRIDE', [NOTES]: 'NOTES' });

        await app.remove(NOTES);
        await app.slotsBecome({ [CRM]: 'OVERRIDE' });
        expect(await app.insert()).toEqual([`${FLOW} → OVERRIDE`]);
        expect(app.automation.getFlowRegistration(FLOW)).toMatchObject({ state: 'registered' });
    }, 60_000);

    // The packages door's disable: it switches the registry, then announces `metadata:reloaded`.
    it('a disabled package\'s flow stops and the shipped one keeps running; enabled again, both run', async () => {
        const app = await live();
        await app.save(NOTES, 'NOTES');
        await app.slotsBecome({ [CRM]: 'CRM', [NOTES]: 'NOTES' });

        app.registry.disablePackage(NOTES);
        await app.context().trigger('metadata:reloaded', {});
        // FROM (main a1ba7e5a): {} and [], crm's own flow stopped too.
        expect(armedSlots(app.automation)).toEqual({ [CRM]: 'CRM' });
        // [#33893] The lone slot keeps its qualified key while the disabled package holds the name.
        expect(await app.insert()).toEqual([`${CRM}/${FLOW} → CRM`]);
        expect(app.automation.getFlowRegistration(FLOW)).toMatchObject({ state: 'registered' });

        app.registry.enablePackage(NOTES);
        await app.context().trigger('metadata:reloaded', {});
        expect(armedSlots(app.automation)).toEqual({ [CRM]: 'CRM', [NOTES]: 'NOTES' });
        expect(await app.insert()).toEqual([`${CRM}/${FLOW} → CRM`, `${NOTES}/${FLOW} → NOTES`]);
    }, 60_000);
});

describe("a stored flow calls the name another package also holds as its own package's flow (ADR-0150 D3)", () => {
    const callerFlow = (name: string, extra: Record<string, unknown> = {}) => ({
        name,
        label: name,
        type: 'autolaunched',
        status: 'active',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', ...extra },
            { id: 'call', type: 'subflow', label: 'Call', config: { flowName: FLOW } },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }],
    });

    /**
     * crm ships X. NOTES and MEMOS (which depends on NOTES) are writable, and so
     * is STRANGER, which depends on no holder of X. Each stores a flow calling X.
     */
    async function live(packageLess: ReadonlyArray<{ name: string }> = []) {
        const dir = mkdtempSync(join(tmpdir(), 'qa-stored-caller-'));
        dirs.push(dir);
        const file = join(dir, 'store.db');
        // A row of no package comes from before writes had to name one: a first boot stores it, the measured boot reads it.
        if (packageLess.length > 0) {
            const first = await boot(file, ['crm', 'desk'], [], async (ql) => {
                for (const flow of packageLess) {
                    await ql.insert('sys_metadata', {
                        id: `meta_${flow.name}`, name: flow.name, type: 'flow', state: 'active', package_id: null, metadata: JSON.stringify(flow),
                    }, { context: SYS } as never);
                }
            });
            await first.kernel.shutdown();
            kernels.splice(kernels.indexOf(first.kernel), 1);
        }
        const booted = await boot(file, ['crm', 'desk'], [], async () => {});
        const registry = (booted.ql as unknown as { registry: {
            installPackage(m: unknown, kind: string): unknown;
            disablePackage(id: string): unknown;
        } }).registry;
        const STRANGER = 'com.acme.stranger';
        for (const [id, namespace, dependencies] of [
            [NOTES, 'notes', [DESK]], [MEMOS, 'memos', [DESK, NOTES]], [STRANGER, 'stranger', [DESK]],
        ] as const) {
            registry.installPackage({
                id, name: id, namespace, version: '1.0.0', dependencies: Object.fromEntries(dependencies.map((d) => [d, '^1.0.0'])),
            }, 'authored');
        }
        const doors = booted.kernel.getService<FlowWriteDoors>('protocol');
        const engine = booted.automation;
        const save = async (packageId: string, item: { name: string; [key: string]: unknown }) => {
            await doors.saveMetaItem({ type: 'flow', name: item.name, item, packageId });
            await vi.waitFor(() => expect(engine.getFlowSlots(item.name).length).toBeGreaterThan(0));
        };
        /** Run `caller`; its answer, and the packages whose X ran under it. */
        const run = async (caller: string) => {
            const slots = engine.getFlowSlots(FLOW);
            const count = async (packageId: string | null) => (await engine.listRuns(engine.flowSlotKey(packageId, FLOW)!)).length;
            const before = await Promise.all(slots.map((s) => count(s.packageId)));
            const answer = await engine.execute(caller);
            const after = await Promise.all(slots.map((s) => count(s.packageId)));
            return { success: answer.success, error: answer.error, ran: slots.filter((_, i) => after[i] > before[i]).map((s) => s.packageId) };
        };
        return { ...booted, registry, engine, save, run, STRANGER };
    }

    it("beside a shipped flow of the name: its own package's flow, else the one its package depends on, else refused", async () => {
        const app = await live();
        await app.save(NOTES, ticketFlow('NOTES', {}, DESK_ITEM));
        await vi.waitFor(() => expect(armedSlots(app.engine)).toEqual({ [CRM]: 'CRM', [NOTES]: 'NOTES' }));
        await app.save(NOTES, callerFlow('notes_caller'));
        await app.save(MEMOS, callerFlow('memos_caller'));
        await app.save(app.STRANGER, callerFlow('stranger_caller'));

        // FROM: refused, "held by 2 packages in this environment and the caller names no package".
        expect(await app.run('notes_caller')).toEqual({ success: true, error: undefined, ran: [NOTES] });
        expect(await app.run('memos_caller')).toEqual({ success: true, error: undefined, ran: [NOTES] });
        const stranger = await app.run('stranger_caller');
        expect(stranger).toMatchObject({ success: false, ran: [] });
        expect(stranger.error).toContain(`outside the declared dependency closure of package "${app.STRANGER}"`);
        for (const holder of [CRM, NOTES]) expect(stranger.error).toContain(holder);
        // A caller outside any flow still names no package.
        expect((await app.engine.execute(FLOW)).error).toContain('the caller names no package');

        await app.context().trigger('metadata:reloaded', {});
        expect((await app.run('notes_caller')).ran, 'and after a reload').toEqual([NOTES]);
    }, 60_000);

    it('started by a record change, the call reaches the same flows', async () => {
        const app = await live();
        await app.save(NOTES, ticketFlow('NOTES', { nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end_notes', type: 'end', label: 'End' }] }));
        await vi.waitFor(() => expect(armedSlots(app.engine)).toEqual({ [CRM]: 'CRM', [NOTES]: 'NOTES' }));
        const onItem = { config: { objectName: DESK_ITEM, triggerType: 'record-after-create' } };
        await app.save(NOTES, callerFlow('notes_on_item', onItem));
        await app.save(MEMOS, callerFlow('memos_on_item', onItem));
        await app.save(app.STRANGER, callerFlow('stranger_on_item', onItem));

        await app.ql.insert(DESK_ITEM, { title: 'an item' }, { context: SYS } as never);
        const runs = async (key: string) => (await app.engine.listRuns(key)).map((run) => run.status);
        expect(await runs('notes_on_item')).toEqual(['completed']);
        expect(await runs('memos_on_item')).toEqual(['completed']);
        expect(await runs('stranger_on_item')).toEqual(['failed']);
        expect(await runs(app.engine.flowSlotKey(NOTES, FLOW)!)).toEqual(['completed', 'completed']);
        expect(await runs(app.engine.flowSlotKey(CRM, FLOW)!)).toEqual([]);
    }, 60_000);

    it('CONTROL: a name one package holds, or one enabled package still serves, runs for every stored caller, as before', async () => {
        const app = await live();
        for (const [packageId, name] of [[NOTES, 'notes_caller'], [MEMOS, 'memos_caller'], [app.STRANGER, 'stranger_caller']] as const) {
            await app.save(packageId, callerFlow(name));
            expect(await app.run(name), `${name}, crm alone holds the name`).toMatchObject({ success: true, ran: [CRM] });
        }
        await app.save(NOTES, ticketFlow('NOTES', {}, DESK_ITEM));
        await vi.waitFor(() => expect(armedSlots(app.engine)).toEqual({ [CRM]: 'CRM', [NOTES]: 'NOTES' }));
        app.registry.disablePackage(CRM);
        for (const name of ['notes_caller', 'memos_caller', 'stranger_caller']) {
            expect(await app.run(name), `${name}, crm disabled`).toMatchObject({ success: true, ran: [NOTES] });
        }
    }, 60_000);

    it("the called flow's own permission gate is judged on the flow that runs", async () => {
        const app = await live();
        await app.save(NOTES, { ...ticketFlow('NOTES', {}, DESK_ITEM), requiredPermissions: ['notes_only'] });
        await vi.waitFor(() => expect(armedSlots(app.engine)).toEqual({ [CRM]: 'CRM', [NOTES]: 'NOTES' }));
        await app.save(NOTES, callerFlow('notes_caller'));
        const answer = await app.engine.execute('notes_caller', { userId: 'u1', permissions: [] } as AutomationContext);
        expect(answer.success).toBe(false);
        expect(answer.error).toContain('notes_only');
    }, 60_000);

    it("a row of no package is the environment's: its call names no package, and is refused as before", async () => {
        const app = await live([callerFlow('env_caller')]);
        expect(await app.run('env_caller'), 'control: crm alone holds the name').toMatchObject({ success: true, ran: [CRM] });
        await app.save(NOTES, ticketFlow('NOTES', {}, DESK_ITEM));
        await vi.waitFor(() => expect(armedSlots(app.engine)).toEqual({ [CRM]: 'CRM', [NOTES]: 'NOTES' }));
        const answer = await app.run('env_caller');
        expect(answer).toMatchObject({ success: false, ran: [] });
        expect(answer.error).toContain('the caller names no package');
    }, 60_000);

    it('the arming guards read the flow the call reaches: a loop over a flow that can pause is not armed', async () => {
        const app = await live();
        const pausing = ticketFlow('NOTES', {
            type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'pause', type: 'wait', label: 'Pause', waitEventConfig: { eventType: 'signal', signalName: 'go' } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'pause' }, { id: 'e2', source: 'pause', target: 'end' }],
        });
        await app.save(NOTES, pausing);
        await vi.waitFor(() => expect(armedSlots(app.engine)).toEqual({ [CRM]: 'CRM', [NOTES]: 'NOTES' }));
        const looping = {
            ...callerFlow('notes_looping'),
            nodes: [
                { id: 'start', type: 'start', label: 'Start', config: { objectName: DESK_ITEM, triggerType: 'record-after-create' } },
                { id: 'each', type: 'loop', label: 'Each', config: {
                    collection: { dialect: 'cel', source: '[1, 2]' }, iteratorVariable: 'item',
                    body: { nodes: [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: FLOW } }], edges: [] },
                } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'each' }, { id: 'e2', source: 'each', target: 'end' }],
        };
        await app.save(NOTES, looping);
        const state = app.engine.getFlowRuntimeStates().find((s) => s.name === 'notes_looping');
        expect(state).toMatchObject({ enabled: true, bound: false });
        expect(JSON.stringify(state)).toContain(FLOW);
    }, 60_000);

    it("CONTROL: a stored flow's notify step names no package for a template no package holds, as before", async () => {
        const app = await live();
        const emitted: Array<{ payload?: Record<string, unknown> }> = [];
        app.context().registerService('messaging', {
            emit: async (input: { payload?: Record<string, unknown> }) => {
                emitted.push(input);
                return { notificationId: 'n1', deduped: false, delivered: 1, failed: 0 };
            },
        });
        await app.save(NOTES, ticketFlow('NOTES', {}, DESK_ITEM));
        await vi.waitFor(() => expect(armedSlots(app.engine)).toEqual({ [CRM]: 'CRM', [NOTES]: 'NOTES' }));
        await app.save(NOTES, {
            ...callerFlow('notes_notifies'),
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'call', type: 'subflow', label: 'Call', config: { flowName: FLOW } },
                { id: 'tell', type: 'notify', label: 'Tell', config: { recipients: ['u1'], template: 'notes_done', channels: ['email'] } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'tell' }, { id: 'e3', source: 'tell', target: 'end' },
            ],
        });
        expect(await app.run('notes_notifies')).toMatchObject({ success: true, ran: [NOTES] });
        expect(emitted).toHaveLength(1);
        expect(emitted[0].payload).toMatchObject({ template: 'notes_done' });
        expect(emitted[0].payload).not.toHaveProperty('templateCallerPackageId');
    }, 60_000);
});

describe('[#42773] two writable packages each store a flow of one name, and no package ships it: both run', () => {
    const NAME = 'shared_note';
    const LONE = '(no package)';
    const noteFlow = (marker: string) => ({ ...ticketFlow(marker, {}, DESK_ITEM), name: NAME });
    /** A flow that pauses until it is resumed; the resume's answer names its body by the label. */
    const pausingFlow = (marker: string) => ({
        ...noteFlow(marker),
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'pause', type: 'wait', label: 'Pause', waitEventConfig: { eventType: 'signal', signalName: 'go' } },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'pause' }, { id: 'e2', source: 'pause', target: 'end' }],
    });
    const slotsOf = (engine: AutomationEngine) => Object.fromEntries(engine.getFlowSlots(NAME).map((slot) => [
        slot.packageId ?? LONE, (engine.getFlowSlot(slot.packageId, NAME) as { label?: string } | null)?.label,
    ]));
    const runsOf = (engine: AutomationEngine, packageId: string | null) => engine.listRuns(engine.flowSlotKey(packageId, NAME)!);
    /** NOTES and MEMOS, two writable packages on DESK's object, neither depending on the other. MEMOS sorts first. */
    async function live() {
        const dir = mkdtempSync(join(tmpdir(), 'qa-42773-'));
        dirs.push(dir);
        const file = join(dir, 'store.db');
        const start = async (pkgs: readonly Pkg[] = ['desk']) => {
            const booted = await boot(file, pkgs, [], async () => {}, {
                suspendedRunStore: 'auto',
                install: (registry) => {
                    for (const [id, namespace] of [[NOTES, 'notes'], [MEMOS, 'memos']] as const) {
                        registry.installPackage({ id, name: id, namespace, version: '1.0.0', dependencies: { [DESK]: '^1.0.0' } }, 'authored');
                    }
                },
            });
            const engine = booted.automation;
            const doors = booted.kernel.getService<FlowWriteDoors>('protocol');
            return {
                ...booted,
                registry: (booted.ql as unknown as { registry: Registry }).registry,
                engine,
                save: (packageId: string, item: Record<string, unknown>) => doors.saveMetaItem({ type: 'flow', name: NAME, item, packageId } as never),
                remove: (packageId: string) => doors.deleteMetaItem({ type: 'flow', name: NAME, packageId }),
                slotsBecome: (slots: Record<string, string>) => vi.waitFor(() => expect(slotsOf(engine)).toEqual(slots)),
                reload: () => booted.context().trigger('metadata:reloaded', {}),
                /** One insert; the slots whose flow ran for it, by their run history. */
                ranOnInsert: async () => {
                    const count = async () => Object.fromEntries(await Promise.all(engine.getFlowSlots(NAME).map(async (slot) =>
                        [slot.packageId ?? LONE, (await runsOf(engine, slot.packageId)).length] as const)));
                    const before = await count();
                    await booted.ql.insert(DESK_ITEM, { title: 'an item' }, { context: SYS } as never);
                    const after = await count();
                    return Object.keys(after).filter((id) => after[id] === before[id] + 1).sort();
                },
            };
        };
        return {
            first: await start(),
            restart: async (pkgs?: readonly Pkg[]) => {
                for (const kernel of kernels.splice(0)) await kernel.shutdown();
                return start(pkgs);
            },
        };
    }
    /** The row of a paused run as an older version left it: no package. */
    const forgetPackage = async (ql: ObjectQL, runId: string) => {
        await ql.update('sys_automation_run', { id: runId, flow_package: null }, { context: SYS } as never);
        const [stored] = await ql.find('sys_automation_run', { where: { id: runId }, context: SYS } as never) as { flow_package?: unknown }[];
        expect(stored.flow_package ?? null).toBeNull();
    };
    const BOTH = { [NOTES]: 'NOTES', [MEMOS]: 'MEMOS' };

    it('each runs its own body, after a save, a reload, a restart and a delete', async () => {
        const app = await live();
        const { first } = app;
        await first.save(NOTES, noteFlow('NOTES'));
        await first.slotsBecome({ [LONE]: 'NOTES' });
        expect(await first.ranOnInsert(), 'control: one flow, one slot, as before').toEqual([LONE]);

        await first.save(MEMOS, noteFlow('MEMOS'));
        // FROM: { '(no package)': 'MEMOS' }, the flow saved last alone.
        await first.slotsBecome(BOTH);
        expect(await first.ranOnInsert()).toEqual([MEMOS, NOTES]);
        await first.reload();
        expect(slotsOf(first.engine)).toEqual(BOTH);
        expect(await first.ranOnInsert()).toEqual([MEMOS, NOTES]);

        const second = await app.restart();
        expect(slotsOf(second.engine)).toEqual(BOTH);
        expect(await second.ranOnInsert()).toEqual([MEMOS, NOTES]);

        await second.save(NOTES, noteFlow('NOTES-2'));
        await second.slotsBecome({ [NOTES]: 'NOTES-2', [MEMOS]: 'MEMOS' });
        await second.remove(MEMOS);
        await second.slotsBecome({ [NOTES]: 'NOTES-2' });
        expect(await second.ranOnInsert()).toEqual([NOTES]);
    }, 60_000);

    it('the first flow keeps its history when the second is saved, though the second sorts first', async () => {
        const { first } = await live();
        await first.save(NOTES, noteFlow('NOTES'));
        await first.slotsBecome({ [LONE]: 'NOTES' });
        expect(await first.ranOnInsert()).toEqual([LONE]);
        await first.save(MEMOS, noteFlow('MEMOS'));
        await first.slotsBecome(BOTH);
        expect(await runsOf(first.engine, NOTES)).toHaveLength(1);
        expect(await runsOf(first.engine, MEMOS)).toEqual([]);
    }, 60_000);

    it('a run paused while the first flow was alone resumes on that flow: at once, and after a restart', async () => {
        const app = await live();
        const { first } = app;
        await first.save(NOTES, pausingFlow('NOTES'));
        await first.slotsBecome({ [LONE]: 'NOTES' });
        const paused = [await first.engine.execute(NAME), await first.engine.execute(NAME)].map((run) => run.runId!);
        await first.save(MEMOS, pausingFlow('MEMOS'));
        await first.slotsBecome(BOTH);
        const resumed = async (engine: AutomationEngine, runId: string) => {
            const result = await engine.resume(runId);
            const run = (await runsOf(engine, NOTES)).find((r) => r.id === runId);
            return { error: result.error, body: result.flowLabel, status: run?.status };
        };
        expect(await resumed(first.engine, paused[0])).toEqual({ error: undefined, body: 'NOTES', status: 'completed' });
        const second = await app.restart();
        expect(await resumed(second.engine, paused[1])).toEqual({ error: undefined, body: 'NOTES', status: 'completed' });
    }, 60_000);

    it('a run an older version stored with no package resumes on its flow: one package holds the name, or two', async () => {
        const app = await live();
        const { first } = app;
        await first.save(NOTES, pausingFlow('NOTES'));
        await first.slotsBecome({ [LONE]: 'NOTES' });
        const [alone, shared] = [await first.engine.execute(NAME), await first.engine.execute(NAME)].map((run) => run.runId!);
        await forgetPackage(first.ql, alone);
        const second = await app.restart();
        expect(await second.engine.resume(alone)).toMatchObject({ success: true, flowLabel: 'NOTES' });

        await second.save(MEMOS, pausingFlow('MEMOS'));
        await second.slotsBecome(BOTH);
        await forgetPackage(second.ql, shared);
        const third = await app.restart();
        expect(slotsOf(third.engine)).toEqual(BOTH);
        expect(await third.engine.unresumableSuspensionCause(shared)).toBeUndefined();
        expect(await third.engine.resume(shared)).toMatchObject({ success: true, flowLabel: 'NOTES' });
    }, 60_000);

    it("such a run is bound to its package by the upgrade's first boot: an edit and a second package's save after it lose nothing", async () => {
        const app = await live();
        await app.first.save(NOTES, pausingFlow('NOTES'));
        await app.first.slotsBecome({ [LONE]: 'NOTES' });
        const runId = (await app.first.engine.execute(NAME)).runId!;
        await forgetPackage(app.first.ql, runId);
        const upgraded = await app.restart();
        await upgraded.save(NOTES, pausingFlow('NOTES-2'));
        await upgraded.slotsBecome({ [LONE]: 'NOTES-2' });
        await upgraded.save(MEMOS, pausingFlow('MEMOS'));
        await upgraded.slotsBecome({ [NOTES]: 'NOTES-2', [MEMOS]: 'MEMOS' });
        const later = await app.restart();
        // It resumes on the version it started on (ADR-0146 D9 item 4), of its own package's flow.
        expect(await later.engine.resume(runId)).toMatchObject({ success: true, flowLabel: 'NOTES' });
    }, 60_000);

    it('such a run of two packages\' identical flows is neither\'s: it is not resumed on a guess', async () => {
        const app = await live();
        const { first } = app;
        const same = pausingFlow('SAME');
        await first.save(NOTES, same);
        await first.slotsBecome({ [LONE]: 'SAME' });
        const runId = (await first.engine.execute(NAME)).runId!;
        await first.save(MEMOS, same);
        await first.slotsBecome({ [NOTES]: 'SAME', [MEMOS]: 'SAME' });
        await forgetPackage(first.ql, runId);
        const second = await app.restart();
        expect(await second.engine.unresumableSuspensionCause(runId)).toContain(NAME);
    }, 60_000);

    it('beside a package that ships the name: both run while it is disabled, all three once it is enabled', async () => {
        const app = await live();
        await app.first.save(NOTES, { ...noteFlow('NOTES'), name: NAME });
        await app.first.save(MEMOS, noteFlow('MEMOS'));
        await app.first.slotsBecome(BOTH);
        const second = await app.restart(['desk', 'shipper']);
        const ALL = { ...BOTH, [SHIPPER]: 'SHIPPER' };
        expect(slotsOf(second.engine)).toEqual(ALL);
        expect(await second.ranOnInsert()).toEqual([MEMOS, NOTES, SHIPPER]);
        second.registry.disablePackage(SHIPPER);
        await second.reload();
        expect(await second.ranOnInsert()).toEqual([MEMOS, NOTES]);
        second.registry.enablePackage(SHIPPER);
        await second.reload();
        expect(slotsOf(second.engine)).toEqual(ALL);
        expect(await second.ranOnInsert()).toEqual([MEMOS, NOTES, SHIPPER]);
    }, 60_000);

    it("[#43714] a flow left by a package that is not installed runs in its own slot, and the delete door removes it", async () => {
        const app = await live();
        await app.first.ql.insert('sys_metadata', {
            ...row('meta_left_behind', UNLISTED, 'LEFT-BEHIND'), name: NAME, metadata: JSON.stringify(noteFlow('LEFT-BEHIND')),
        }, { context: SYS } as never);

        const second = await app.restart();
        expect(slotsOf(second.engine), 'control: the one flow of the name, in the bare slot').toEqual({ [LONE]: 'LEFT-BEHIND' });
        expect(await second.ranOnInsert()).toEqual([LONE]);

        await second.save(NOTES, noteFlow('NOTES'));
        const LEFT = { [NOTES]: 'NOTES', [UNLISTED]: 'LEFT-BEHIND' };
        await second.slotsBecome(LEFT);
        const third = await app.restart();
        expect(slotsOf(third.engine)).toEqual(LEFT);
        expect(await third.ranOnInsert()).toEqual([NOTES, UNLISTED]);
        const refused = String((await third.engine.execute(NAME)).error);
        expect(refused).toContain(NOTES);
        expect(refused).toContain(UNLISTED);

        // It takes no save, so `status: obsolete` cannot stop it; its delete can.
        await expect(third.save(UNLISTED, { ...noteFlow('LEFT-BEHIND'), status: 'obsolete' })).rejects.toMatchObject({ status: 422 });
        await third.remove(UNLISTED);
        await third.slotsBecome({ [NOTES]: 'NOTES' });
        expect(await third.engine.execute(NAME)).toMatchObject({ success: true });
        const fourth = await app.restart();
        expect(slotsOf(fourth.engine)).toEqual({ [LONE]: 'NOTES' });
    }, 60_000);

    it('a bare address is refused naming both; each package address answers its own', async () => {
        const { first } = await live();
        await first.save(NOTES, noteFlow('NOTES'));
        await first.save(MEMOS, noteFlow('MEMOS'));
        await first.slotsBecome(BOTH);
        for (const answer of [
            await first.engine.execute(NAME).then((r) => String(r.error)),
            await first.engine.getFlow(NAME).then(() => '', String),
            await first.engine.toggleFlow(NAME, false).then(() => '', String),
        ]) {
            expect(answer).toContain(NOTES);
            expect(answer).toContain(MEMOS);
        }
        for (const packageId of [NOTES, MEMOS]) {
            expect(await first.engine.executeSlot(packageId, NAME)).toMatchObject({ success: true });
            expect(await runsOf(first.engine, packageId)).toHaveLength(1);
        }
    }, 60_000);
});
