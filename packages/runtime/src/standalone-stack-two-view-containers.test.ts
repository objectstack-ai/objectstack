// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An artifact built by an earlier release that holds two view containers for
 * one object, booted through the runtime's own artifact door. `os build` of
 * today refuses the pair, so the bytes are written here as that release wrote
 * them: the second container names its object only inside its `listViews`.
 *
 * The app boots and serves what the two containers give together; the boot says
 * once, for that object, which two entries meet and what to do. The words and
 * the silent cases are held in `@objectstack/objectql`
 * (`view-container-same-object.test.ts`).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Runtime } from './runtime.js';
import { createStandaloneStack } from './standalone-stack.js';

// [#10126] Pay the first transform of the dist-resolved workspace deps the boot
// reaches through a dynamic `import()` at MODULE LOAD, never inside a clocked hook.
import '@objectstack/metadata';
import '@objectstack/objectql';
import '@objectstack/service-datasource';

const manifest = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id: `com.test.vc.${id}`, namespace: 'vc', name: `vc_${id}`, version: '1.0.0', type: 'app', engines: { protocol: '^19' }, ...extra });
const object = (name: string) => ({ name, label: name, sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } });
const list = (of: string, label: string) => ({ label, type: 'grid', data: { provider: 'object', object: of }, columns: ['title'] });

const ARTIFACT = {
    manifest: manifest('suite'),
    packages: [
        {
            manifest: {
                ...manifest('base'),
                objects: [object('vc_task'), object('vc_note')],
                views: [
                    { object: 'vc_task', list: list('vc_task', 'All'), listViews: { mine: list('vc_task', 'Mine, first') } },
                    { object: 'vc_note', list: list('vc_note', 'Notes') },
                    { listViews: { mine: list('vc_task', 'Mine, second'), extra: list('vc_task', 'Extra') } },
                ],
            },
        },
        // Another package that adds a list to an object of the first: no pair.
        {
            manifest: {
                ...manifest('addon', { dependencies: { 'com.test.vc.base': '^1.0.0' } }),
                views: [{ listViews: { recent: list('vc_note', 'Recent notes') } }],
            },
        },
    ],
};

describe('an artifact with two view containers for one object', () => {
    let kernel: any;
    let dir: string;
    let warnings: string[];

    beforeAll(async () => {
        dir = mkdtempSync(join(tmpdir(), 'os-two-view-containers-'));
        const artifactPath = join(dir, 'objectstack.json');
        writeFileSync(artifactPath, JSON.stringify(ARTIFACT), 'utf-8');
        const stack = await createStandaloneStack({
            artifactPath, projectRoot: dir, databaseUrl: ':memory:', skipSeedData: true, runPlatformMigrations: false,
        });
        kernel = new Runtime({ cluster: false }).getKernel();
        const warn = vi.spyOn(kernel.logger, 'warn');
        for (const plugin of stack.plugins) await kernel.use(plugin as any);
        await kernel.bootstrap();
        warnings = warn.mock.calls.map(([message]) => String(message));
    }, 120_000);
    afterAll(async () => {
        try { await kernel?.shutdown(); } catch { /* noop */ }
        rmSync(dir, { recursive: true, force: true });
    });

    it('boots and serves the lists of both, the later one under the shared name', async () => {
        const { items } = await kernel.getService('protocol').getMetaItems({ type: 'view' });
        const labels = Object.fromEntries((items as any[]).filter((v) => v.object === 'vc_task').map((v) => [v.name, v.label]));
        expect(labels).toEqual({ 'vc_task.mine': 'Mine, second', 'vc_task.extra': 'Extra', 'vc_task.default': 'All' });
    });

    it('says it once, naming the object, both places and the fix, and says nothing of the other object', () => {
        const said = warnings.filter((message) => message.includes('view containers'));
        expect(said).toHaveLength(1);
        for (const named of ['com.test.vc.base', "'vc_task'", 'views[0] and views[2]', "'vc_task.mine'", 'build the package again']) {
            expect(said[0]).toContain(named);
        }
    });
});
