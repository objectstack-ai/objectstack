// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D3; ruling 7652307414, Q2] The `object_extension` save, publish
 * and restore gate refuses an extension of a kernel object: an object whose
 * owning package declares manifest scope `system` or `cloud`. Without it the
 * dependency closure (step 5), which holds every platform object, let any
 * app's `.custom` pair add a column to `sys_user`.
 *
 * Each refusal is paired with a CONTROL through the same call that differs by
 * one thing: the owner's scope (`project`, a business package the platform
 * delivers), the registry's knowledge of the owner, or the writer.
 */

import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { objectExtensionItemRefusal } from './protocol-object-extension-item.js';
import { kernelPackageScope, kernelPackageScopeIn } from './protocol-customization-package.js';
import { installedManifestsOf } from '@objectstack/metadata-core';

const APP = 'com.example.todo';
const PAIR = `${APP}.custom`;
const AUTH = 'com.objectstack.plugin-auth';
const CLOUD = 'com.objectstack.cloud-control';
const WORK = 'com.objectstack.platform-objects.work';

const manifests: Record<string, Record<string, unknown>> = {
    [APP]: { id: APP, type: 'app', namespace: 'todo' },
    [PAIR]: { id: PAIR, type: 'app', namespace: 'todo_custom', dependencies: { [APP]: '^1' } },
    [AUTH]: { id: AUTH, type: 'plugin', scope: 'system' },
    [CLOUD]: { id: CLOUD, type: 'plugin', scope: 'cloud' },
    [WORK]: { id: WORK, type: 'plugin', scope: 'project', namespace: 'work' },
};
/** object → its owner's package id. */
const owners: Record<string, string> = {
    sys_user: AUTH,
    sys_session: AUTH,
    cloud_tenant: CLOUD,
    sys_task: WORK,
    todo_task: APP,
};
const registry = {
    getObject: (name: string) => (name in owners ? { name, _packageId: owners[name] } : undefined),
    getObjectOwner: (name: string) => (name in owners ? { packageId: owners[name], definition: { name } } : undefined),
    getPackage: (id: string) => (id in manifests ? { manifest: manifests[id] } : undefined),
};

type Refusal = (Error & { code?: string; status?: number; issues?: Array<{ path: string; message: string }> }) | undefined;
const ask = (binding: string, target: string, reg: unknown = registry): Refusal =>
    objectExtensionItemRefusal('object_extension', {
        item: { extend: target, fields: { nickname__c: { type: 'text', label: 'Nickname' } } },
        name: target,
        binding,
        registry: reg as never,
        scope: undefined,
    }) as Refusal;

describe('objectExtensionItemRefusal — an extension of a kernel object is refused', () => {
    it.each([
        ['a `system` kernel object (plugin-auth\'s users)', 'sys_user', AUTH, 'system'],
        ['another `system` kernel object (sessions)', 'sys_session', AUTH, 'system'],
        ['a `cloud` kernel object', 'cloud_tenant', CLOUD, 'cloud'],
    ])('%s: VALIDATION_ERROR / 400 at `extend`, naming the object, its package and scope', (_kind, target, owner, scope) => {
        const err = ask(PAIR, target);
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['extend']);
        expect(err?.message.split('. ')[0]).toBe(
            `Object extension '${target}' in package '${PAIR}': object '${target}' is a kernel object (package `
            + `'${owner}', scope '${scope}'), and no kernel object takes fields or rules from a customization in this version`,
        );
        expect(err!.message.length).toBeLessThanOrEqual(500);
    });

    it('is refused into any writer, not only a `.custom` pair: an app package writing its own extension', () => {
        const err = ask(APP, 'sys_user');
        expect([err?.code, err?.status]).toEqual(['VALIDATION_ERROR', 400]);
        expect(err?.message).toContain(`object 'sys_user' is a kernel object (package '${AUTH}', scope 'system')`);
    });

    it('CONTROL: an object of a business package the platform delivers (`project` scope) is admitted', () => {
        expect(ask(PAIR, 'sys_task')).toBeUndefined();
    });

    it('CONTROL: an object of an installed app is admitted', () => {
        expect(ask(PAIR, 'todo_task')).toBeUndefined();
    });

    it('reads the owner from the object\'s `_packageId` where the registry does not answer `getObjectOwner`', () => {
        const { getObjectOwner: _owner, ...noOwner } = registry;
        expect(ask(PAIR, 'sys_user', noOwner)?.message).toContain(`is a kernel object (package '${AUTH}'`);
        expect(ask(PAIR, 'sys_task', noOwner)).toBeUndefined();
    });

    it('CONTROL: an owner whose manifest the registry does not hold is not judged (fail-open)', () => {
        const { getPackage: _pkg, ...noManifests } = registry;
        expect(ask(PAIR, 'sys_user', noManifests)).toBeUndefined();
    });
});

describe('kernelPackageScopeIn — the ensure door\'s reading, over a lookup', () => {
    it('answers what kernelPackageScope answers over the same registry', () => {
        const lookup = installedManifestsOf(registry);
        for (const id of [APP, PAIR, AUTH, CLOUD, WORK, 'com.example.absent']) {
            expect(kernelPackageScopeIn(lookup, id), id).toBe(kernelPackageScope({ registry }, id));
        }
        expect(kernelPackageScopeIn(lookup, AUTH)).toBe('system');
        expect(kernelPackageScopeIn(lookup, CLOUD)).toBe('cloud');
        expect(kernelPackageScopeIn(lookup, WORK)).toBeUndefined();
    });
});
