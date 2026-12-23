// probe — replaced below
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import { ObjectStoreSuspendedRunStore, type SuspendedRunStoreEngine } from './suspended-run-store.js';

const silent: any = { info() {}, warn(...a: any[]) { console.log('WARN', ...a); }, error(...a: any[]) { console.log('ERROR', ...a); }, debug() {}, child() { return silent; } };

const flow = {
    name: 'strand_flow', label: 'strand_flow', type: 'autolaunched',
    variables: [{ name: 'ticket', type: 'text', isInput: true, isOutput: true }],
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'pause', type: 'pause_here', label: 'Pause' },
        { id: 'after', type: 'after_pause', label: 'After' },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'pause' },
        { id: 'e2', source: 'pause', target: 'after' },
        { id: 'e3', source: 'after', target: 'end' },
    ],
};
const ctx = { event: 'test', tenantId: 'org_1', record: { id: 'rec_1' }, params: { ticket: 'TKT-9' } } as unknown as AutomationContext;

describe('probe', () => {
    let dir: string | undefined;
    const kernels: ObjectKernel[] = [];
    afterEach(async () => {
        for (const k of kernels.splice(0)) { try { await k.shutdown(); } catch { /* noop */ } }
        if (dir) { rmSync(dir, { recursive: true, force: true }); dir = undefined; }
    });
    async function replica(file: string) {
        const kernel = new ObjectKernel({ logger: { level: 'fatal' } });
        kernels.push(kernel);
        await kernel.use(new ObjectQLPlugin());
        await kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();
        const ql = kernel.getService<ObjectQL>('objectql');
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
        await driver.connect();
        ql.registerDriver(driver, true);
        await ql.syncSchemas();
        const store = new ObjectStoreSuspendedRunStore(ql as unknown as SuspendedRunStoreEngine, silent);
        const engine = new AutomationEngine(silent, store);
        const state = { throws: true };
        engine.registerNodeExecutor({ type: 'pause_here', descriptor: defineActionDescriptor({ type: 'pause_here', version: '1.0.0', name: 'p', supportsPause: true, resumeAuthority: 'any' }),
            async execute() { return { success: true, suspend: true, correlation: 'approval:req_1' }; } } as never);
        engine.registerNodeExecutor({ type: 'after_pause', descriptor: defineActionDescriptor({ type: 'after_pause', version: '1.0.0', name: 'a' }),
            async execute() { if (state.throws) throw new Error('downstream node blew up'); return { success: true }; } } as never);
        engine.registerFlow('strand_flow', flow as never);
        return { engine, store, state, ql };
    }
    it('two replicas restore one run', async () => {
        dir = mkdtempSync(join(tmpdir(), 'os-43798-'));
        const file = join(dir, 'data.db');
        const a = await replica(file);
        const b = await replica(file);
        const started = await a.engine.execute('strand_flow', ctx);
        const runId = started.runId as string;
        const failed = await a.engine.resume(runId);
        expect(failed.success).toBe(false);
        for (let i = 0; i < 50 && !(await b.store.loadTerminal(runId))?.consumedSuspension; i++) await new Promise(r => setTimeout(r, 10));
        const all = await (b.ql as any).find('sys_automation_run', { where: {}, context: { isSystem: true } });
        console.log('ALL', JSON.stringify(all.map((r: any) => [r.id, r.status, !!r.variables_json])));
        const c = await replica(file);
        const both = await Promise.all([b.engine.restoreConsumedSuspension(runId), c.engine.restoreConsumedSuspension(runId)]);
        console.log(JSON.stringify(both, null, 1));
        const rows = await (b.ql as any).find('sys_automation_run', { where: { id: runId }, context: { isSystem: true } });
        console.log('rows', rows.length);
    });
});
