// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40894; ADR-0146 D3, the note dated 2026-12-12; ruling record 7652307414]
 * The ensure door tells a kernel package from a business package the platform
 * delivers by ONE reading, the manifest's declared `scope`.
 *
 * Tasks and Notes (`com.objectstack.platform-objects.work`, the package of
 * `sys_task` and `sys_note`) is the case that reading must hold for. It looks
 * like a kernel package in every other respect: the platform registers it as
 * code at boot, its id sits under the kernel package
 * `com.objectstack.platform-objects`, and its objects carry `sys_` names. It
 * declares `scope: 'project'`, so the door gives it a pair and an
 * organization's fields on a task have a place to live. The same package at
 * `scope: 'system'` is the control: the door refuses it, as it does the kernel.
 *
 * The manifests below copy the declared shape (this package cannot import
 * `@objectstack/platform-objects`); the real declaration is pinned beside it
 * (`packages/platform-objects/src/work/work-objects.test.ts`) and the real
 * door on a served stack by
 * `packages/qa/dogfood/test/work-objects-customize.dogfood.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { pairOf } from '@objectstack/metadata-core';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { isWritablePackage } from './package-writability.js';
import { customizationPairEnsureRefusal, kernelPackageScope, type PairRegistry } from './protocol-customization-package.js';

const KERNEL = { id: 'com.objectstack.platform-objects', name: 'Platform Objects', version: '1.0.0', type: 'plugin', scope: 'system', namespace: 'sys' };
const WORK = { id: 'com.objectstack.platform-objects.work', name: 'Tasks and Notes', version: '1.0.0', type: 'plugin', scope: 'project', namespace: 'work' };
const WORK_PAIR = 'com.objectstack.platform-objects.work.custom';

type Manifest = Record<string, unknown> & { id: string; namespace?: string };

/**
 * The engine as the door reads it: the registry rows, and `manifests`, the
 * booted code packages `isWritablePackage` reads first.
 */
function engineOf(installed: Manifest[], booted: Manifest[] = installed) {
    const rows = new Map(installed.map((manifest) => [manifest.id, { manifest }]));
    const registry: PairRegistry = {
        getPackage: (id) => rows.get(id),
        getNamespaceOwners: (namespace) => installed.filter((m) => m.namespace === namespace).map((m) => m.id),
    };
    return { engine: { registry, manifests: new Map(booted.map((m) => [m.id, m])) } as any, registry };
}

describe('the ensure door reads a platform-delivered business package by its declared scope alone', () => {
    it('Tasks and Notes at `project` is no kernel package: the door would create its own pair', () => {
        const { engine, registry } = engineOf([KERNEL, WORK]);

        expect(kernelPackageScope(engine, WORK.id)).toBeUndefined();
        // Its own unit — never the pair of the kernel package its id sits under.
        expect(pairOf(WORK.id, installedManifestsOfEngine(engine))).toEqual({ ok: true, value: WORK_PAIR });
        // Registered as code, so read-only: the pair is the one place a change lands.
        expect(isWritablePackage(engine, WORK.id)).toBe(false);
        expect(customizationPairEnsureRefusal(engine, registry, WORK.id, WORK_PAIR)).toBeUndefined();
    });

    it('the control: the same package at `system` is a kernel package, refused `409` with the kernel sentence', () => {
        const asKernel = { ...WORK, scope: 'system' };
        const { engine, registry } = engineOf([KERNEL, asKernel]);

        expect(kernelPackageScope(engine, WORK.id)).toBe('system');
        const refused = customizationPairEnsureRefusal(engine, registry, WORK.id, WORK_PAIR) as (Error & { statusCode?: number }) | undefined;
        expect(refused?.statusCode).toBe(409);
        expect(refused?.message).toContain(`Package '${WORK.id}' is a kernel package (scope 'system')`);
        expect(refused?.message).toContain(`'${WORK_PAIR}' is not ensured`);
    });

    it('the kernel package beside it stays refused: the shared id prefix opens nothing', () => {
        const { engine, registry } = engineOf([KERNEL, WORK]);

        expect(kernelPackageScope(engine, KERNEL.id)).toBe('system');
        const refused = customizationPairEnsureRefusal(engine, registry, KERNEL.id, `${KERNEL.id}.custom`) as (Error & { statusCode?: number }) | undefined;
        expect(refused?.statusCode).toBe(409);
        expect(refused?.message).toContain('is a kernel package');
    });

    it('an existing pair is answered, and one that lacks the namespace or the dependency is refused by name', () => {
        const pair = { id: WORK_PAIR, name: 'Tasks and Notes (custom)', version: '0.1.0', type: 'module', namespace: 'work_custom', dependencies: { [WORK.id]: '^1' } };
        const held = engineOf([KERNEL, WORK, pair], [KERNEL, WORK]);
        expect(customizationPairEnsureRefusal(held.engine, held.registry, WORK.id, WORK_PAIR)).toBeUndefined();

        const stray = engineOf([KERNEL, WORK, { ...pair, namespace: 'custom', dependencies: {} }], [KERNEL, WORK]);
        const refused = customizationPairEnsureRefusal(stray.engine, stray.registry, WORK.id, WORK_PAIR) as (Error & { statusCode?: number }) | undefined;
        expect(refused?.statusCode).toBe(409);
        expect(refused?.message).toContain("namespace 'work_custom' (it declares 'custom')");
        expect(refused?.message).toContain(`a dependency on '${WORK.id}' in manifest.dependencies`);
    });

    it('`work_custom` held by a package outside it is a namespace conflict, never a second owner', () => {
        const squatter = { id: 'com.acme.squatter', name: 'Squatter', version: '1.0.0', type: 'app', namespace: 'work_custom' };
        const { engine, registry } = engineOf([KERNEL, WORK, squatter], [KERNEL, WORK]);
        const refused = customizationPairEnsureRefusal(engine, registry, WORK.id, WORK_PAIR) as (Error & { statusCode?: number; code?: string }) | undefined;
        expect(refused?.statusCode).toBe(422);
        expect(refused?.code).toBe('NAMESPACE_CONFLICT');
        expect(refused?.message).toContain(`'work_custom' is already owned by package '${squatter.id}'`);
    });
});
