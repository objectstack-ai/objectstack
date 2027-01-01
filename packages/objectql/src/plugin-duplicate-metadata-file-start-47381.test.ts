// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47381] Two metadata files that carry one `name` stop a real start, whichever
 * read meets them first, and never unbind what a running server has bound.
 *
 * The metadata plugin's boot pass reads each type by its registered file patterns
 * and not at all under `bootstrap: 'lazy'`, so a pair it does not see is met first by
 * this plugin's own reads. Those treated every failure as "nothing there": the server
 * started with none of its file-authored hooks.
 *
 * Real kernel, real `MetadataPlugin` over real files, real engine. Only the two body
 * runners are stand-ins: the runtime's AppPlugin installs them, and they decide how a
 * body runs, not whether it is bound.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { ObjectKernel } from '@objectstack/core';
import { MetadataPlugin, isAmbiguousMetadataStemError } from '@objectstack/metadata';
import { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';

const MODES = ['eager', 'lazy'] as const;
type Mode = (typeof MODES)[number];

const body = { language: 'js', source: 'return;' };
const hook = (name: string) => JSON.stringify({ name, object: 'task', events: ['beforeInsert'], body });
const action = (name: string) => JSON.stringify({ name, label: name, type: 'script', body });
const flow = (name: string) => JSON.stringify({ name, label: name, type: 'autolaunched', nodes: [], edges: [] });

/**
 * A store that answers every read and holds no row. The re-sync has two sources, files
 * and rows, and keeps its bindings when neither can be read, so a running server whose
 * rows are unreadable would keep them for that reason and prove nothing here.
 */
const emptyStore = (): any => ({
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async syncSchema() {}, async execute() { return null; },
    async find() { return []; }, async findOne() { return null; }, async count() { return 0; },
    async create(_object: string, data: Record<string, unknown>) { return { id: 'r_1', ...data }; },
    async update(_object: string, id: string, data: Record<string, unknown>) { return { ...data, id }; },
    async delete() { return false; },
});

describe('two metadata files with one name, over a real start (#47381)', () => {
    const roots: string[] = [];
    const live: ObjectKernel[] = [];

    afterEach(async () => {
        for (const kernel of live.splice(0)) await kernel.shutdown().catch(() => undefined);
        for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
    });

    const write = (root: string, files: Record<string, string>) => {
        for (const [file, text] of Object.entries(files)) {
            mkdirSync(dirname(join(root, file)), { recursive: true });
            writeFileSync(join(root, file), text);
        }
    };

    async function prepare(mode: Mode, files: Record<string, string>) {
        const root = mkdtempSync(join(tmpdir(), 'os-47381-'));
        roots.push(root);
        write(root, files);
        const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
        live.push(kernel);
        const engine = new ObjectQL();
        engine.registerDriver(emptyStore(), true);
        engine.setDefaultBodyRunner(() => async () => undefined);
        engine.setDefaultActionRunner(() => async () => undefined);
        await kernel.use(new MetadataPlugin({
            rootDir: root, watch: false, filesystemLoader: true, config: { bootstrap: mode },
        }));
        await kernel.use(new ObjectQLPlugin({ ql: engine }));
        return { root, kernel, engine };
    }

    const boundHooks = (engine: ObjectQL): string[] =>
        [...((engine as any).hooks as Map<string, any[]>).values()].flat()
            .filter((e) => e.packageId === 'metadata-service')
            .map((e) => e.hookName)
            .sort();
    const boundActions = (engine: ObjectQL): string[] =>
        [...((engine as any).actions as Map<string, any>).entries()]
            .filter(([, e]) => e.package === 'metadata-service')
            .map(([key]) => key)
            .sort();

    async function refusalOf(kernel: ObjectKernel): Promise<Error> {
        const error = await kernel.bootstrap().then(() => undefined, (e: unknown) => e);
        expect(error, 'the start went on').toBeInstanceOf(Error);
        return error as Error;
    }

    const PAIRS: Array<[string, Record<string, string>, [string, string]]> = [
        ['hooks in .hook.json files, which the boot pass does not read',
            { 'hook/x/guard.hook.json': hook('guard'), 'hook/x/one.hook.json': hook('dup'), 'hook/p/a.hook.json': hook('dup') },
            ['hook/x/one.hook.json', 'hook/p/a.hook.json']],
        ['hooks, one in .hook.json and one in .hook.yml',
            { 'hook/x/guard.hook.json': hook('guard'), 'hook/x/one.hook.json': hook('dup'), 'hook/p/a.hook.yml': hook('dup') },
            ['hook/x/one.hook.json', 'hook/p/a.hook.yml']],
        ['hooks in .hook.yml files',
            { 'hook/x/one.hook.yml': hook('dup'), 'hook/p/a.hook.yml': hook('dup') },
            ['hook/x/one.hook.yml', 'hook/p/a.hook.yml']],
        ['flows', { 'flow/x/one.flow.json': flow('dup'), 'flow/p/a.flow.json': flow('dup') },
            ['flow/x/one.flow.json', 'flow/p/a.flow.json']],
        ['actions', { 'action/x/one.action.json': action('dup'), 'action/p/a.action.json': action('dup') },
            ['action/x/one.action.json', 'action/p/a.action.json']],
    ];

    for (const mode of MODES) {
        for (const [what, files, paths] of PAIRS) {
            it(`${mode}: ${what} stop the start, both files named`, async () => {
                const { root, kernel } = await prepare(mode, files);
                const error = await refusalOf(kernel);
                for (const path of paths) expect(error.message).toContain(join(root, path));
            });
        }

        it(`${mode}: without a repeat every hook and action is bound`, async () => {
            const { kernel, engine } = await prepare(mode, {
                'hook/x/guard.hook.json': hook('guard'), 'hook/p/a.hook.yml': hook('other'),
                'action/x/one.action.json': action('send'),
            });
            await kernel.bootstrap();
            expect(boundHooks(engine)).toHaveLength(2);
            expect(boundActions(engine)).toHaveLength(1);
        });

        it(`${mode}: on a running server a repeat keeps what is bound, and says so`, async () => {
            const { root, kernel, engine } = await prepare(mode, {
                'hook/x/guard.hook.json': hook('guard'), 'action/x/one.action.json': action('send'),
            });
            await kernel.bootstrap();
            const before = { hooks: boundHooks(engine), actions: boundActions(engine) };
            expect(before.hooks).toHaveLength(1);
            expect(before.actions).toHaveLength(1);

            expect(await engine.find('sys_metadata', { where: { type: 'hook' }, context: { isSystem: true } } as any)).toEqual([]);

            const context = (kernel as any).context;
            const error = vi.spyOn(context.logger, 'error');
            write(root, { 'hook/p/a.hook.json': hook('guard'), 'action/p/a.action.json': action('send') });
            await context.trigger('metadata:reloaded', {});

            expect({ hooks: boundHooks(engine), actions: boundActions(engine) }).toEqual(before);
            const said = error.mock.calls.filter(([, e]) => isAmbiguousMetadataStemError(e)).map(([m]) => String(m));
            expect(said).toHaveLength(2);
            expect(said[0]).toContain(join(root, 'hook/x/guard.hook.json'));
            expect(said[0]).toContain(join(root, 'hook/p/a.hook.json'));
            expect(said[1]).toContain(join(root, 'action/x/one.action.json'));
            expect(said[1]).toContain(join(root, 'action/p/a.action.json'));

            // Corrected files are bound by the next re-read.
            write(root, { 'hook/p/a.hook.json': hook('second'), 'action/p/a.action.json': action('second') });
            await context.trigger('metadata:reloaded', {});
            expect(boundHooks(engine)).toHaveLength(2);
            expect(boundActions(engine)).toHaveLength(2);
        });
    }

    it('a read that fails for any other reason still does not stop the start', async () => {
        const { kernel } = await prepare('lazy', {});
        const { manager } = [...(kernel as any).plugins.values()].find((p: any) => p?.manager);
        vi.spyOn(manager, 'loadMany').mockRejectedValue(new Error('store offline'));
        await expect(kernel.bootstrap()).resolves.not.toThrow();
    });
});
