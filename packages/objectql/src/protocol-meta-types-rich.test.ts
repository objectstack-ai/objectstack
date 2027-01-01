// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { FLOW_SCRIPT_RUNNER_SERVICE } from '@objectstack/spec/contracts';
import { ObjectQL } from './engine.js';
import { SchemaRegistry } from './registry.js';
import { resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';

/**
 * Phase 3a-1 + 3a-env-writable tests.
 *
 * Validates that:
 *   • `getMetaTypes()` returns enriched `entries` alongside the legacy
 *     `types` array (back-compat preserved).
 *   • Registry metadata (label, domain, allowEnvironmentOverlay, …) flows through
 *     from DEFAULT_METADATA_TYPE_REGISTRY.
 *   • `OS_METADATA_WRITABLE` env var elevates `allowEnvironmentOverlay`
 *     at runtime, and tags the entry with `overrideSource: 'env'`.
 *   • The env-elevated set is also honoured by the saveMetaItem 403 gate.
 */
describe('ObjectStackProtocolImplementation - getMetaTypes rich response', () => {
    let protocol: ObjectStackProtocolImplementation;
    let mockEngine: any;
    let registry: SchemaRegistry;
    const originalEnv = process.env.OS_METADATA_WRITABLE;

    beforeEach(() => {
        registry = new SchemaRegistry({ multiTenant: false });
        // Pre-register a handful of object schemas so getRegisteredTypes()
        // returns something realistic.
        registry.registerItem('object', { name: 'sys_user', label: 'User' }, 'name');
        registry.registerItem('view', { name: 'sys_user.grid', type: 'grid', object: 'sys_user' }, 'name');
        registry.registerItem('app', { name: 'crm', label: 'CRM' }, 'name');
        registry.registerItem('flow', { name: 'crm.onboard', steps: [] }, 'name');
        // Register control types so getMetaTypes() includes them in `entries`
        // (getMetaTypes only returns types present in getRegisteredTypes()).
        // `hook`/`seed`/`external_catalog` are registry-default
        // `allowEnvironmentOverlay: false` — used by the OS_METADATA_WRITABLE tests.
        // (`validation` used to stand here; #4509 retired the kind.)
        registry.registerItem('hook', { name: 'audit_stamp' }, 'name');
        registry.registerItem('seed', { name: 'demo_rows' }, 'name');
        registry.registerItem('external_catalog', { name: 'warehouse_snapshot' }, 'name');

        mockEngine = {
            registry,
            find: vi.fn().mockResolvedValue([]),
            findOne: vi.fn().mockResolvedValue(null),
            insert: vi.fn().mockResolvedValue({ id: 'x' }),
            update: vi.fn().mockResolvedValue({ id: 'x' }),
            delete: vi.fn().mockResolvedValue({ deleted: 1 }),
            count: vi.fn().mockResolvedValue(0),
            aggregate: vi.fn().mockResolvedValue([]),
        };
        protocol = new ObjectStackProtocolImplementation(mockEngine);
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        resetEnvWritableMetadataTypes();
    });

    afterEach(() => {
        if (originalEnv === undefined) {
            delete process.env.OS_METADATA_WRITABLE;
        } else {
            process.env.OS_METADATA_WRITABLE = originalEnv;
        }
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        resetEnvWritableMetadataTypes();
    });

    it('returns both legacy `types` array and rich `entries` array', async () => {
        const result: any = await protocol.getMetaTypes();
        expect(Array.isArray(result.types)).toBe(true);
        expect(Array.isArray(result.entries)).toBe(true);
        expect(result.types.length).toBeGreaterThan(0);
        expect(result.entries.length).toBeGreaterThan(0);
    });

    it('enriches known types with registry metadata', async () => {
        const result: any = await protocol.getMetaTypes();
        const objectEntry = result.entries.find((e: any) => e.type === 'object');
        expect(objectEntry).toBeDefined();
        expect(objectEntry.label).toBe('Object');
        expect(objectEntry.domain).toBe('data');
        // object reverted to allowEnvironmentOverlay:false on 2026-05-29 — packaged
        // objects are LOCKED at runtime; tenants must create new objects.
        expect(objectEntry.allowEnvironmentOverlay).toBe(false);
        expect(objectEntry.allowRuntimeCreate).toBe(true);
        expect(objectEntry.overrideSource).toBe('registry');
        expect(objectEntry.supportsOverlay).toBe(false);

        const viewEntry = result.entries.find((e: any) => e.type === 'view');
        expect(viewEntry).toBeDefined();
        expect(viewEntry.allowEnvironmentOverlay).toBe(true);
        expect(viewEntry.domain).toBe('ui');
    });

    it('honours OS_METADATA_WRITABLE to elevate allowEnvironmentOverlay', async () => {
        // Use `hook` and `seed` — both are registry-default
        // `allowEnvironmentOverlay: false` (ADR-0088 retired the former code-only
        // placeholder kinds this test used to lean on, and #4509 retired
        // `validation`, which stood here until then).
        process.env.OS_METADATA_WRITABLE = 'hook,seed';
        ObjectStackProtocolImplementation.resetEnvWritableCache();

        const result: any = await protocol.getMetaTypes();
        const hookEntry = result.entries.find((e: any) => e.type === 'hook');
        expect(hookEntry.allowEnvironmentOverlay).toBe(true);
        expect(hookEntry.overrideSource).toBe('env');

        // Types not listed AND not writable in the registry default retain
        // `allowEnvironmentOverlay: false`. `external_catalog` is one such type —
        // runtime-created by the Sync wizard, never overlay-enabled.
        const catalogEntry = result.entries.find((e: any) => e.type === 'external_catalog');
        expect(catalogEntry.allowEnvironmentOverlay).toBe(false);
        expect(catalogEntry.overrideSource).toBe('registry');
    });

    // ── [ADR-0131 C5] ONE wire spelling, on BOTH writer arms ────────────────
    //
    // `getMetaTypes` has two arms: a registry type's entry SPREADS the
    // registry row (which carries `allowEnvironmentOverlay` at the registry
    // value) and then writes the hatch-elevated value; a runtime-registered
    // type with no registry row gets a SYNTHESISED entry. `allowOrgOverride`,
    // the spelling retired in 18, must be on neither: renaming only the spec
    // would leave the registry arm carrying BOTH names (the new one from the
    // spread, unelevated; the old one from the elevation line), and the
    // synthesised arm the old one alone — and no type, gate or consumer
    // reads a wire field it does not expect, so nothing else goes red. The
    // elevation must land on the new key, on both arms.
    it('carries allowEnvironmentOverlay and never allowOrgOverride on both arms, elevated by the hatch', async () => {
        // `theme` is a runtime-registered kind with no registry row — the
        // synthesised arm. `hook` is a registry row at `false` — the spread arm.
        registry.registerItem('theme', { name: 'dark' }, 'name');
        process.env.OS_METADATA_WRITABLE = 'hook,theme';
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        resetEnvWritableMetadataTypes();

        const result: any = await protocol.getMetaTypes();
        const byType = (t: string) => result.entries.find((e: any) => e.type === t);
        const view = byType('view');
        const hook = byType('hook');
        const theme = byType('theme');
        const object = byType('object');
        // Control: each arm is really present, so the absences below are not vacuous.
        expect(theme, 'the synthesised arm is in the listing').toBeDefined();
        expect(theme.filePatterns).toEqual([]);
        expect(hook, 'the registry arm is in the listing').toBeDefined();

        // The registry value, on the registry arm.
        expect(view).toMatchObject({ allowEnvironmentOverlay: true, overrideSource: 'registry' });
        expect(object).toMatchObject({ allowEnvironmentOverlay: false, overrideSource: 'registry' });
        // The hatch elevation lands on the NEW key, on both arms.
        expect(hook).toMatchObject({ allowEnvironmentOverlay: true, overrideSource: 'env' });
        expect(theme).toMatchObject({ allowEnvironmentOverlay: true, overrideSource: 'env' });
        // And the retired spelling is on no entry at all.
        for (const entry of [view, hook, theme, object]) {
            expect(entry).not.toHaveProperty('allowOrgOverride');
        }
        expect(result.entries.filter((e: any) => 'allowOrgOverride' in e)).toEqual([]);
    });

    it('a registry-less runtime type the hatch does not name carries allowEnvironmentOverlay false', async () => {
        registry.registerItem('theme', { name: 'dark' }, 'name');
        delete process.env.OS_METADATA_WRITABLE;
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        resetEnvWritableMetadataTypes();

        const result: any = await protocol.getMetaTypes();
        const theme = result.entries.find((e: any) => e.type === 'theme');
        expect(theme).toMatchObject({ allowEnvironmentOverlay: false, overrideSource: 'registry' });
        expect(theme).not.toHaveProperty('allowOrgOverride');
    });

    it('saveMetaItem honours the env-elevated allow list', async () => {
        // Scoped (project) protocol — overlay gate applies.
        const scoped = new ObjectStackProtocolImplementation(mockEngine, undefined, 'env_alpha');
        mockEngine.findOne.mockResolvedValue(null);

        // Without env var: `queue` writes blocked — an `allowRuntimeCreate:
        // false` kind (`agent`, then `job`, was the specimen until ADR-0164
        // D1 and ADR-0153 D11 made them runtime-creatable). Since
        // the test registry has no artifact at this name, the protocol
        // returns `not_creatable` (the precise reason); for artifact-backed
        // names the code would be `not_overridable`. Both indicate the gate
        // fired with the same 403 status.
        delete process.env.OS_METADATA_WRITABLE;
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        resetEnvWritableMetadataTypes();
        // Asserted on the ENVELOPE, not on a token inside the prose: the
        // message is human language and the code is the machine axis, so a
        // regex over the sentence is not what pins this gate.
        await expect(
            scoped.saveMetaItem({ type: 'queue', name: 'my_queue', item: { name: 'my_queue' } })
        ).rejects.toMatchObject({ code: expect.stringMatching(/^NOT_(OVERRIDABLE|CREATABLE)$/), status: 403 });

        // With env var: `queue` writes allowed.
        process.env.OS_METADATA_WRITABLE = 'queue';
        ObjectStackProtocolImplementation.resetEnvWritableCache();
        resetEnvWritableMetadataTypes();
        // Should no longer throw "not_overridable" / "not_creatable". (May still hit
        // unrelated persistence errors from the mock engine — we only assert the gate.)
        try {
            await scoped.saveMetaItem({ type: 'queue', name: 'my_queue', item: { name: 'my_queue' } });
        } catch (err: any) {
            expect(err.code).not.toBe('NOT_OVERRIDABLE');
            expect(err.code).not.toBe('NOT_CREATABLE');
        }
    });

    it('returns entries sorted by domain, then by type name', async () => {
        const result: any = await protocol.getMetaTypes();
        for (let i = 1; i < result.entries.length; i++) {
            const prev = result.entries[i - 1];
            const curr = result.entries[i];
            if (prev.domain === curr.domain) {
                expect(prev.type.localeCompare(curr.type)).toBeLessThanOrEqual(0);
            } else {
                expect(prev.domain.localeCompare(curr.domain)).toBeLessThanOrEqual(0);
            }
        }
    });
});

/**
 * [ADR-0171, #47058] `runsAuthoredBodies` answers from the engine's installed
 * runners. `OS_DISABLE_AUTHORED_HOOKS=1` and `OS_DISABLE_AUTHORED_ACTIONS=1`
 * keep AppPlugin from installing them (pinned in runtime's `app-plugin.test.ts`).
 * [#47329] The one of `flow` is a kernel service. It also serves packaged flows,
 * so it is registered either way and says itself whether authored scripts run.
 */
describe('getMetaTypes says whether an authored body runs', () => {
    const answers = async (engine: any, services?: Map<string, unknown>): Promise<unknown[]> => {
        const { entries }: any = await new ObjectStackProtocolImplementation(engine, services && (() => services)).getMetaTypes();
        return entries.filter((e: any) => 'runsAuthoredBodies' in e).map((e: any) => [e.type, e.runsAuthoredBodies]);
    };
    const engineWith = (): ObjectQL => {
        const engine = new ObjectQL();
        for (const type of ['hook', 'action', 'flow', 'view']) engine.registry.registerItem(type, { name: 'one' }, 'name');
        return engine;
    };

    it('no without a runner, and yes from the moment one is installed, each type by its own', async () => {
        const engine = engineWith();
        expect(await answers(engine)).toEqual([['hook', false], ['action', false]]);
        engine.setDefaultBodyRunner(() => undefined);
        expect(await answers(engine)).toEqual([['hook', true], ['action', false]]);
        engine.setDefaultActionRunner(() => undefined);
        expect(await answers(engine)).toEqual([['hook', true], ['action', true]]);
    });

    it('answers for `flow` from the registered runner, and from what it says about authored scripts', async () => {
        const services = new Map<string, unknown>();
        const flowOf = async () => (await answers(engineWith(), services)).find((e: any) => e[0] === 'flow');
        expect(await flowOf()).toEqual(['flow', false]);
        services.set(FLOW_SCRIPT_RUNNER_SERVICE, { runsAuthoredScripts: false, run: async () => 1 });
        expect(await flowOf()).toEqual(['flow', false]);
        services.set(FLOW_SCRIPT_RUNNER_SERVICE, { runsAuthoredScripts: true, run: async () => 1 });
        expect(await flowOf()).toEqual(['flow', true]);
    });

    it('says nothing on a host whose engine has no such accessor', async () => {
        const { registry } = engineWith();
        expect(await answers({ registry })).toEqual([]);
    });
});
