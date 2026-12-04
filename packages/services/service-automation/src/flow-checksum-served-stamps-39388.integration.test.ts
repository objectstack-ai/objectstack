// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39388 — a package-bound flow's run records the checksum its history row is
 * keyed by.
 *
 * The run-identity pinning (#28405, ADR-0146 D9 item 4) holds that a run
 * records the checksum of the flow version it ran, and that checksum is the
 * one the version's `sys_metadata_history` row is keyed by: a resume finds the
 * body again by that hash. The body the engine is handed for a flow bound to a
 * package is a SERVED body, and the read stamps the derived ADR-0010
 * provenance on it (`_packageId`; `_packageVersion` and `_provenance` where an
 * artifact or a hydration states them), which the write door strips before it
 * stores and hashes the body. Hashed as handed over, the run's checksum named
 * no history row.
 *
 * One kernel over sqlite, the real metadata protocol (the producer behind
 * `PUT /meta/flow/:name`) and the real engine: a flow saved into an authored
 * package parks a run, and the run row's `flow_checksum` is compared with the
 * history row the save wrote — never with a hash this test computes. A loose
 * (package-less) flow is pinned beside it, unchanged.
 *
 * Its own file, not a describe in `flow-version-pinning.integration.test.ts`
 * (the suite's shared harness): that file is held by another open change.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine } from './engine.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

/** `ObjectStackProtocolImplementation`'s save door — what `PUT /meta/flow/:name` calls. */
interface MetadataWriteDoors {
    saveMetaItem(request: { type: string; name: string; item: unknown; packageId?: string }): Promise<unknown>;
}

const SYSTEM = { isSystem: true } as never;
/** An authored package the package-bound save goes into, as `POST /packages` installs one. */
const PKG = 'app.expenses';

/** start → a screen with one required field (the run parks) → end. */
function reviewFlow(name: string) {
    return {
        name,
        label: 'Expense review',
        type: 'screen',
        version: 1,
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            {
                id: 'approve',
                type: 'screen',
                label: 'Approve',
                config: { fields: [{ name: 'decision', label: 'Decision', type: 'text', required: true }] },
            },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [
            { id: 'e1', source: 'start', target: 'approve' },
            { id: 'e2', source: 'approve', target: 'end' },
        ],
    };
}

describe('[#39388] a run of a package-bound flow records the checksum its history row is keyed by', () => {
    let kernel: ObjectKernel | undefined;

    afterEach(async () => {
        try { await kernel?.shutdown(); } catch { /* noop */ }
        kernel = undefined;
    });

    async function boot() {
        kernel = new ObjectKernel({ logger: { level: 'fatal' }, gracefulShutdown: false } as never);
        await kernel.use(new ObjectQLPlugin());
        await kernel.use({
            name: 'test.sqlite-memory', type: 'standard', version: '1.0.0', dependencies: [],
            async init(ctx: { registerService(name: string, service: unknown): void }) {
                const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
                await driver.connect();
                ctx.registerService('driver.default', driver);
            },
            async start() {},
        } as never);
        await kernel.use(new AutomationServicePlugin());
        await kernel.bootstrap();
        const ql = kernel.getService<ObjectQL>('objectql');
        await installDefaultOrganization(ql);
        (ql.registry as unknown as { installPackage(m: object, how: string): void })
            .installPackage({ id: PKG, name: PKG, version: '1.0.0', type: 'app', namespace: 'expenses' }, 'authored');
        return {
            ql,
            automation: kernel.getService<AutomationEngine>('automation'),
            protocol: kernel.getService<MetadataWriteDoors>('protocol'),
        };
    }

    /** The checksum the save keyed the flow's one history row by, and the parked run's recorded identity. */
    async function parkAndRead(life: Awaited<ReturnType<typeof boot>>, name: string) {
        await vi.waitFor(async () => {
            expect((await life.automation.getFlow(name))?.version).toBe(1);
        }, { timeout: 3000, interval: 20 });
        const run = await life.automation.execute(name, {} as never);
        expect(run.status).toBe('paused');
        const history = await life.ql.find('sys_metadata_history', {
            where: { type: 'flow', name }, context: SYSTEM,
        }) as Array<Record<string, unknown>>;
        expect(history, 'the save wrote one history row').toHaveLength(1);
        const parked = await life.ql.findOne('sys_automation_run', { where: { id: run.runId }, context: SYSTEM });
        return { historyChecksum: history[0]!.checksum, runChecksum: parked?.flow_checksum };
    }

    it('a flow saved into a package: the run checksum is its history row\'s, though the armed body is stamped with the package', async () => {
        const life = await boot();
        const name = 'expense_review_pkg';
        await life.protocol.saveMetaItem({ type: 'flow', name, item: reviewFlow(name), packageId: PKG });

        const { historyChecksum, runChecksum } = await parkAndRead(life, name);
        expect(historyChecksum).toMatch(/^sha256:/);
        expect(runChecksum).toBe(historyChecksum);
    });

    it('a loose (package-less) flow: the run checksum is its history row\'s, as before', async () => {
        const life = await boot();
        const name = 'expense_review_loose';
        // The loose row is laid straight into the store once (no history row),
        // and the save below runs in place: a package-less CREATE is not the
        // door this pin is about (ADR-0070 D1 moves it to refusal).
        await life.ql.insert('sys_metadata', {
            type: 'flow', name, namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge',
            state: 'active', version: 0, metadata: JSON.stringify({ ...reviewFlow(name), version: 0 }),
        }, { context: SYSTEM } as never);
        await life.protocol.saveMetaItem({ type: 'flow', name, item: reviewFlow(name) });

        const { historyChecksum, runChecksum } = await parkAndRead(life, name);
        expect(historyChecksum).toMatch(/^sha256:/);
        expect(runChecksum).toBe(historyChecksum);
    });
});
