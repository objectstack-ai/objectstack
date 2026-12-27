// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41931] A flow saved through the metadata door into a package that ships
 * no flow of its name (`<package>.custom`, a new name) is armed in a
 * package-LESS slot at boot, while the registry's one holder of the name is
 * that package. A run it parked is stored naming no package; the next boot's
 * R8 backfill (./stored-reference-package-backfill.ts) binds the row to the
 * name's durable holder, the package. Reading that row back must land on the
 * flow the engine holds for the name, not on a qualified key no slot files:
 * otherwise every approval pending on such a flow answers 409
 * RESUME_TARGET_LOST after every restart.
 *
 * Over a real `SchemaRegistry` and the one package-scoped resolver, as
 * ./flow-slots-per-package.test.ts.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { AutomationEngine, InMemorySuspendedRunStore } from './index.js';
import type { NodeExecutor, SuspendedRun } from './engine.js';
import { installBuiltinNodes } from './builtin/index.js';
import { flowNameResolver } from './plugin.js';

const CUSTOM = 'com.acme.alpha.custom';
const OTHER = 'com.acme.beta';

function silentLogger(): any {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
}

const manifest = (id: string) => ({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').join('_') }) as never;

/** start → hold (pauses) → mark(tag) → end. */
function pausing(name: string, tag: string) {
    return {
        name,
        label: name,
        type: 'autolaunched',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: {} },
            { id: 'hold', type: 'hold', label: 'Hold', config: {} },
            { id: 'mark', type: 'mark', label: 'Mark', config: { tag } },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'hold' },
            { id: 'e2', source: 'hold', target: 'mark' },
            { id: 'e3', source: 'mark', target: 'end' },
        ],
    };
}

let registry: SchemaRegistry;
let ran: string[];
let ctx: any;

function newEngine(store: InMemorySuspendedRunStore): AutomationEngine {
    const e = new AutomationEngine(silentLogger(), store);
    installBuiltinNodes(e, ctx);
    e.registerNodeExecutor({
        type: 'mark',
        async execute(node: { config?: { tag?: string } }) {
            ran.push(String(node.config?.tag));
            return { success: true };
        },
    } as unknown as NodeExecutor);
    e.registerNodeExecutor({
        type: 'hold',
        async execute() {
            return { success: true, suspend: true, correlation: 'held' };
        },
    } as unknown as NodeExecutor);
    // No package's loader set holds any flow here: every body is a stored row.
    e.setPackagedFlowSource(() => undefined);
    e.setFlowNameResolver(flowNameResolver(ctx));
    return e;
}

/** The stored row of `name`, as the registry holds it: package `packageId`'s item, or the environment's. */
function store(name: string, tag: string, packageId?: string) {
    const body = pausing(name, tag);
    if (packageId) registry.registerItem('flow', { ...body, _packageId: packageId }, 'name' as never, packageId);
    else registry.registerItem('flow', body, 'name' as never);
    return body;
}

/**
 * What the next boot's R8 backfill writes on a row naming no package: the name's durable holder. Such a row is one an
 * older version stored; [#42773] a run stored now names that holder from the start.
 */
async function backfill(runs: InMemorySuspendedRunStore, runId: string, packageId: string) {
    const row = (await runs.load(runId)) as SuspendedRun;
    expect(row.flowPackage).toBe(CUSTOM);
    await runs.save({ ...row, flowPackage: packageId });
}

const resume = (e: AutomationEngine, runId: string) => e.resume(runId, { [RESUME_AUTHORITY_SERVICE]: true } as never);

beforeEach(() => {
    registry = new SchemaRegistry();
    registry.logLevel = 'silent';
    ran = [];
    ctx = {
        logger: silentLogger(),
        getService(name: string) {
            if (name === 'objectql') return { registry };
            throw new Error(`no ${name}`);
        },
    };
    registry.installPackage(manifest(CUSTOM), 'code');
    registry.installPackage(manifest(OTHER), 'code');
});

describe('#41931 — a parked run of a package-held stored flow resumes after a restart', () => {
    it('a row the backfill bound to the name\'s one holder resumes on the flow armed package-less for it', async () => {
        const runs = new InMemorySuspendedRunStore();
        const body = store('f', 'custom', CUSTOM);
        const before = newEngine(runs);
        before.registerFlow('f', body, { source: 'runtime' });
        const runId = ((await before.execute('f')) as { runId?: string }).runId!;
        expect(runId).toBeTruthy();

        await backfill(runs, runId, CUSTOM);

        // The restart: a fresh engine over the same store, the same row armed the same way.
        const after = newEngine(runs);
        after.registerFlow('f', body, { source: 'runtime' });
        expect(await after.unresumableSuspensionCause(runId)).toBeUndefined();
        const result = await resume(after, runId);
        expect(result).toMatchObject({ success: true });
        expect(ran).toEqual(['custom']);
    });

    it('red line: a row naming a package that is not the name\'s holder still reads as its flow\'s absence', async () => {
        const runs = new InMemorySuspendedRunStore();
        const body = store('f', 'custom', CUSTOM);
        const before = newEngine(runs);
        before.registerFlow('f', body, { source: 'runtime' });
        const runId = ((await before.execute('f')) as { runId?: string }).runId!;

        // The row names OTHER, which holds no flow of the name: never resumed on CUSTOM's.
        await backfill(runs, runId, OTHER);
        const after = newEngine(runs);
        after.registerFlow('f', body, { source: 'runtime' });
        expect(await after.unresumableSuspensionCause(runId)).toMatch(/not found/);
        expect((await resume(after, runId)).success).toBe(false);
        expect(ran).toEqual([]);
    });

    it('red line: a row of a package whose flow is gone never resumes on the environment\'s flow of the name', async () => {
        const runs = new InMemorySuspendedRunStore();
        const before = newEngine(runs);
        const own = store('f', 'custom', CUSTOM);
        before.registerFlow('f', own, { source: 'runtime' });
        const runId = ((await before.execute('f')) as { runId?: string }).runId!;
        await backfill(runs, runId, CUSTOM);

        // After the restart the name is the environment's own item, not CUSTOM's.
        registry = new SchemaRegistry();
        registry.logLevel = 'silent';
        registry.installPackage(manifest(CUSTOM), 'code');
        const env = store('f', 'environment');
        const after = newEngine(runs);
        after.registerFlow('f', env, { source: 'runtime' });
        expect((await resume(after, runId)).success).toBe(false);
        expect(ran).toEqual([]);
    });
});
