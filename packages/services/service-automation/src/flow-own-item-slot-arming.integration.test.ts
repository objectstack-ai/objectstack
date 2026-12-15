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
 * overrides crm's flow — is judged as before: the registry counts its
 * package as a second holder, so nothing is armed and both are named.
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

type Pkg = 'crm' | 'hr' | 'co-owner' | 'pair' | 'dependent' | 'no-namespace';
const STACKS: Record<Pkg, () => Record<string, unknown>> = {
    crm: () => stackOf(manifest(CRM, 'crm', 'crm'), {
        objects: [{ name: TICKET, label: 'Ticket', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }],
        flows: [ticketFlow('CRM')],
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

    // As on main b5470232, cell by cell: the registry counts the row's package
    // as a second holder, the verdict declines the row, so nothing is armed
    // and every step names both. Not this card's to move (see the PR).
    for (const [what, pkgs, rows, second] of [
        ["a co-owner of crm's namespace", ['crm', 'co-owner'], ['co-owner'], CO_OWNER],
        ['a dependent of crm', ['crm', 'dependent'], ['dependent'], DEPENDENT],
        ['a package that declares no namespace', ['crm', 'no-namespace'], ['no-namespace'], NO_NAMESPACE],
        ['a package the registry does not list', ['crm'], ['unlisted'], UNLISTED],
        ["hr's row declaring it overrides crm's flow", ['hr', 'crm'], ['hr-overrides'], HR],
    ] as const) {
        it(`${what}: judged as before, nothing armed, both named`, async () => {
            const booted = await measure(pkgs, rows);
            expect(booted.holders).toEqual([CRM, second].sort());
            for (const step of [booted.pull, booted.ready, booted.resync]) {
                expect(step.slots).toEqual({});
                expect(step.fired).toEqual([]);
            }
            expect(booted.collisions.length).toBeGreaterThan(0);
            expect(booted.collisions.every((line) => line.includes('arming neither'))).toBe(true);
            expect(booted.refusals.length).toBeGreaterThan(0);
            expect(booted.refusals.every((r) => r.includes(`package "${CRM}"`) && r.includes(`package "${second}"`))).toBe(true);
        }, 60_000);
    }
});
