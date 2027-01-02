// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45525] The report of the stored rows no read serves is made once every
 * package of the boot is registered.
 *
 * A package made at run time comes back from `sys_packages` after the stored
 * rows are loaded. Until then the registry does not know its namespace, so its
 * own item of a name another package ships reads as an overlay of the shipped
 * one. FROM: the load named such a row ("No read serves them"). TO: the plugin
 * holds the report until `kernel:bootstrapped`, and it judges each row again.
 *
 * Real `SchemaRegistry`, real protocol; an engine double answers the rows.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { ObjectQLPlugin } from './plugin.js';
import { SchemaRegistry } from './registry.js';

const SHIPPER = 'com.acme.alpha';
/** Made at run time: a namespace of its own, and installed after the load. */
const LATE = 'com.acme.late';
const TYPES = ['hook', 'page', 'flow', 'action', 'dashboard'] as const;

const install = (registry: SchemaRegistry, id: string, extra: Record<string, unknown> = {}) =>
    registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop(), ...extra } as never, 'code');

/** A server over `rows`; `shared_TYPE` of each type is shipped by {@link SHIPPER}. */
function server(rows: Array<{ type: string; name: string; packageId: string | null; body?: Record<string, unknown> }>) {
    const registry = new SchemaRegistry();
    registry.logLevel = 'silent';
    install(registry, SHIPPER);
    for (const type of TYPES) {
        const body = type === 'action' ? { type: 'url', target: '/x' } : {};
        registry.registerItem(type, { name: `shared_${type}`, label: 'Shipped', ...body } as never, 'name' as never, SHIPPER);
    }
    const stored = rows.map((row, i) => ({
        id: `row_${i}`, type: row.type, name: row.name, organization_id: null, package_id: row.packageId, state: 'active',
        metadata: JSON.stringify({ name: row.name, label: 'Stored', ...row.body }),
    }));
    const engine: any = {
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const found = stored.filter((row) => Object.entries(opts?.where ?? {})
                .every(([key, value]) => value === undefined || (row as Record<string, unknown>)[key] === value));
            return typeof opts?.limit === 'number' ? found.slice(0, opts.limit) : found;
        },
        async findOne(object: string, query?: EngineFindOneQueryInput) {
            assertEngineFindOnePredicate(object, query);
            return null;
        },
        registry,
    };
    return { registry, protocol: new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_prod') };
}

const ownItems = (packageId: string) => TYPES.map((type) => ({ type, name: `shared_${type}`, packageId }));

describe('[#45525] the report of the rows no read serves', () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
    afterEach(() => { warn.mockRestore(); });
    const reported = (): string[] => warn.mock.calls.map((call: unknown[]) => String(call[0]))
        .filter((line: string) => line.includes('[metadata_sealed_overlay_unserved]'));

    it('held: the items of a package registered after the load are not named', async () => {
        const { registry, protocol } = server(ownItems(LATE));
        const { sealedOverlayReport } = await protocol.loadMetaFromDb({ holdSealedOverlayReport: true });
        expect(reported(), 'nothing is said at the load').toEqual([]);
        install(registry, LATE);
        sealedOverlayReport!();
        expect(reported()).toEqual([]);
    });

    it('held: a row of a package nothing registers, and a row of no package, are named; the late package\'s item beside them is not', async () => {
        const { registry, protocol } = server([
            { type: 'hook', name: 'shared_hook', packageId: LATE },
            { type: 'flow', name: 'shared_flow', packageId: 'com.acme.gone' },
            { type: 'action', name: 'shared_action', packageId: null },
        ]);
        const { sealedOverlayReport } = await protocol.loadMetaFromDb({ holdSealedOverlayReport: true });
        install(registry, LATE);
        sealedOverlayReport!();
        expect(reported()).toHaveLength(1);
        expect(reported()[0]).toContain('2 active environment sys_metadata row(s)');
        expect(reported()[0]).toContain('flow×1 (shared_flow)');
        expect(reported()[0]).toContain('action×1 (shared_action)');
        expect(reported()[0]).not.toContain('hook×');
    });

    it('held: a row of the late `.custom` package that declares no override keeps its line, since the two meet', async () => {
        const PAIR = `${SHIPPER}.custom`;
        const { registry, protocol } = server([
            { type: 'hook', name: 'shared_hook', packageId: PAIR },
            { type: 'flow', name: 'shared_flow', packageId: PAIR, body: { overrides: { package: SHIPPER } } },
        ]);
        const { sealedOverlayReport } = await protocol.loadMetaFromDb({ holdSealedOverlayReport: true });
        install(registry, PAIR, { namespace: undefined });
        sealedOverlayReport!();
        expect(reported()).toHaveLength(1);
        expect(reported()[0]).toContain('hook×1 (shared_hook)');
        expect(reported()[0]).not.toContain('flow×');
    });

    it('held with no candidate: no report is returned', async () => {
        const { protocol } = server([{ type: 'flow', name: 'stored_only', packageId: null }]);
        expect(await protocol.loadMetaFromDb({ holdSealedOverlayReport: true })).not.toHaveProperty('sealedOverlayReport');
    });

    it('CONTROL — a caller that does not hold it gets the line from the load itself, and no report', async () => {
        const { protocol } = server([{ type: 'action', name: 'shared_action', packageId: null }]);
        expect(await protocol.loadMetaFromDb()).not.toHaveProperty('sealedOverlayReport');
        expect(reported()).toHaveLength(1);
    });

    describe('the plugin', () => {
        const restored = { loaded: 1, errors: 0, invalid: 0, storeUnavailable: false };

        /** Boot a kernel whose hydration answers `report`; `seen` records when each thing ran. */
        async function boot(report: () => void, seen: string[]) {
            const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
            const logged = vi.spyOn((kernel as unknown as { logger: { warn: (...a: unknown[]) => void } }).logger, 'warn');
            let asked: unknown;
            const hydration: Plugin = {
                name: 'fx-hydration-plugin', version: '1.0.0',
                init: async (ctx: PluginContext) => {
                    const protocol = ctx.getService<{ loadMetaFromDb(options?: unknown): Promise<Record<string, unknown>> }>('protocol');
                    vi.spyOn(protocol, 'loadMetaFromDb').mockImplementation(async (options) => {
                        asked = options;
                        return { ...restored, sealedOverlayReport: report };
                    });
                },
                // As the local ledger of installed apps does: packages come back here.
                start: async (ctx: PluginContext) => {
                    ctx.hook('kernel:ready', async () => { seen.push('packages'); });
                },
            };
            await kernel.use(new ObjectQLPlugin());
            await kernel.use(hydration);
            await kernel.bootstrap();
            await kernel.shutdown();
            return { asked, warnings: logged.mock.calls.map(([line]) => String(line)) };
        }

        it('holds the report, and makes it once, after every `kernel:ready` handler', async () => {
            const seen: string[] = [];
            const { asked } = await boot(() => { seen.push('report'); }, seen);
            expect(asked).toEqual({ holdSealedOverlayReport: true });
            expect(seen).toEqual(['packages', 'report']);
        });

        it('a report that fails never stops the boot, and is said', async () => {
            const { warnings } = await boot(() => { throw new Error('unreadable'); }, []);
            expect(warnings.filter((line) => line.includes('were not reported'))).toHaveLength(1);
        });
    });
});
