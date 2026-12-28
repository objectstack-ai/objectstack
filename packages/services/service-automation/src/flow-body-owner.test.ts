// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [Ruling record 8013726162] Whose flow a run is, read where a data node reads
 * it: on the ObjectQL context `resolveRunDataContext` builds for the run.
 *
 * A real `AutomationEngine` over a real `SchemaRegistry` and the resolver the
 * plugin attaches (`flowNameResolver`). What the owner lets a flow do is driven
 * on a real boot in dogfood (`own-ledger-insert.dogfood.test.ts`).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appAutomationOwnerOf, shippedByPackage, storedInEnvironment, withAppAutomationOwner } from '@objectstack/core';
import { SchemaRegistry } from '@objectstack/objectql';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { AutomationEngine, InMemorySuspendedRunStore } from './index.js';
import type { NodeExecutor } from './engine.js';
import { installBuiltinNodes } from './builtin/index.js';
import { flowNameResolver } from './plugin.js';
import { resolveRunDataContext } from './runtime-identity.js';

const A = 'com.example.a';
const B = 'com.example.b';
const PAIR = `${A}.custom`;

/** start, then each of `steps`, then end. */
const flow = (name: string, ...steps: Array<{ type: string; config?: Record<string, unknown> }>) => ({
    name, label: name, type: 'autolaunched', runAs: 'system',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: {} },
        ...steps.map((step, i) => ({ id: `n${i}`, label: `Step ${i}`, config: {}, ...step })),
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: ['start', ...steps.map((_s, i) => `n${i}`)].map((source, i) => ({ id: `e${i}`, source, target: i < steps.length ? `n${i}` : 'end' })),
});
const WRITE = { type: 'write' };
/** A resume by the service that holds the pause. */
const AS_SERVICE = { [RESUME_AUTHORITY_SERVICE]: true } as never;

describe('the owner a flow run writes as', () => {
    let registry: SchemaRegistry;
    let shipped: Record<string, string>;
    let store: InMemorySuspendedRunStore;
    let owners: unknown[];
    let ctx: any;

    function newEngine(): AutomationEngine {
        const logger: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => logger };
        const engine = new AutomationEngine(logger, store);
        installBuiltinNodes(engine, ctx);
        engine.registerNodeExecutor({
            type: 'write',
            async execute(_node: unknown, _variables: unknown, context: never) {
                const data = resolveRunDataContext(context) as { isSystem?: boolean; flowRunId?: string } | undefined;
                expect(data).toMatchObject({ isSystem: true, flowRunId: expect.any(String) });
                owners.push(appAutomationOwnerOf(data));
                return { success: true };
            },
        } as unknown as NodeExecutor);
        engine.registerNodeExecutor({
            type: 'hold',
            async execute() { return { success: true, suspend: true, correlation: 'held' }; },
        } as unknown as NodeExecutor);
        engine.setPackagedFlowSource((name, packageId) =>
            packageId === undefined || shipped[name] === packageId ? shipped[name] : undefined);
        engine.setFlowNameResolver(flowNameResolver(ctx));
        return engine;
    }
    /** `packageId` ships `body`. */
    function ship(engine: AutomationEngine, packageId: string, body: { name: string }): void {
        registry.registerItem('flow', { ...body, _packageId: packageId }, 'name' as never, packageId);
        shipped[body.name] = packageId;
        engine.registerFlow(body.name, body, { source: 'package', packageId, holder: packageId });
    }

    beforeEach(() => {
        registry = new SchemaRegistry();
        registry.logLevel = 'silent';
        for (const [id, deps] of [[A, {}], [B, { [A]: '^1.0.0' }]] as const) {
            registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()!, dependencies: deps } as never, 'code');
        }
        shipped = {};
        store = new InMemorySuspendedRunStore();
        owners = [];
        const logger: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => logger };
        ctx = { logger, getService: (name: string) => { if (name === 'objectql') return { registry }; throw new Error(`no ${name}`); } };
    });

    it("is the package's that ships it, whoever started it", async () => {
        const engine = newEngine();
        ship(engine, A, flow('a_post', WRITE));
        for (const context of [undefined, withAppAutomationOwner({}, shippedByPackage(B))]) {
            expect(await engine.execute('a_post', context as never)).toMatchObject({ success: true });
        }
        expect(owners).toEqual([shippedByPackage(A), shippedByPackage(A)]);
    });

    it("of a sub-flow is the sub-flow's own, and the caller's again after it", async () => {
        const engine = newEngine();
        ship(engine, A, flow('a_post', WRITE));
        ship(engine, B, flow('b_call', WRITE, { type: 'subflow', config: { flowName: 'a_post' } }, WRITE));
        expect(await engine.execute('b_call', { startedBySystem: true } as never)).toMatchObject({ success: true });
        expect(owners).toEqual([shippedByPackage(B), shippedByPackage(A), shippedByPackage(B)]);
    });

    it('is read again when a run goes on, in the same process and in another', async () => {
        const engine = newEngine();
        ship(engine, A, flow('a_wait', { type: 'hold' }, WRITE));
        const [warm, cold] = [await engine.execute('a_wait'), await engine.execute('a_wait')];
        expect(await engine.resume(warm.runId!, AS_SERVICE)).toMatchObject({ success: true });

        const restarted = newEngine();
        ship(restarted, A, flow('a_wait', { type: 'hold' }, WRITE));
        expect(await restarted.resume(cold.runId!, AS_SERVICE)).toMatchObject({ success: true });
        expect(owners).toEqual([shippedByPackage(A), shippedByPackage(A)]);
    });

    it("of an override stored in the package's pair is that pair, stored here, not the package", async () => {
        const engine = newEngine();
        ship(engine, A, flow('a_post', WRITE));
        engine.registerFlow('a_post', flow('a_post', WRITE), { source: 'override', packageId: PAIR, holder: A } as never);
        expect(await engine.execute('a_post')).toMatchObject({ success: true });
        expect(owners).toEqual([storedInEnvironment(PAIR)]);
    });

    it('of a stored flow is the package or the environment the registry holds it in', async () => {
        const engine = newEngine();
        const stored = { _provenance: 'org' };
        registry.registerItem('flow', { ...flow('a_stored', WRITE), ...stored, _packageId: A }, 'name' as never, A);
        registry.registerItem('flow', { ...flow('env_stored', WRITE), ...stored }, 'name' as never);
        engine.registerFlow('a_stored', flow('a_stored', WRITE), { source: 'runtime', packageId: A, holder: A } as never);
        engine.registerFlow('env_stored', flow('env_stored', WRITE));
        expect(await engine.execute('a_stored')).toMatchObject({ success: true });
        expect(await engine.execute('env_stored')).toMatchObject({ success: true });
        expect(owners).toEqual([storedInEnvironment(A), storedInEnvironment(null)]);
    });

    it('of a flow registered in code with no source is not established, whatever its caller is', async () => {
        const engine = newEngine();
        engine.registerFlow('code_post', flow('code_post', WRITE));
        expect(await engine.execute('code_post', withAppAutomationOwner({}, shippedByPackage(A)) as never)).toMatchObject({ success: true });
        expect(owners).toEqual([undefined]);
    });
});
