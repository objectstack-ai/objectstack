// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42515, ruling 7968260606, E2] Which missing objects the install's check
 * states to the save door as the platform's (`platformGrantObjects`): those a
 * permission set the platform SHIPS here grants on, and nothing made in this
 * environment. The check around it is pinned at the install door
 * (`marketplace-install-local-customization-pair-install.test.ts`).
 *
 * [#43814] That list is not every missing object a grant of an organization
 * customization package may name. The save door accepts one more by its own
 * rule, with nothing from this list: an object that the published permission
 * set of the same name, in this environment's organization customization
 * package, already grants on (`unknownGrantObjectSaveRefusal`,
 * `packages/metadata-protocol/src/protocol-save-door-refusals.ts`). That rule
 * is pinned at the save door (`protocol.unknown-grant-object-refusal.test.ts`)
 * and run through the install in
 * `packages/qa/dogfood/test/organization-customization-held-grant-43814.dogfood.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { bindSecurityCatalogReader } from '@objectstack/core';
import { platformGrantObjects } from './marketplace-install-local-organization-check.js';

const PLATFORM = 'com.objectstack.plugin-security';
const BASE = 'com.example.showcase';
const ORG = 'com.objectstack.organization-customization';

describe('[#42515] platformGrantObjects: only what the platform\'s own permission sets grant on', () => {
    const grants = (...objects: string[]) => Object.fromEntries(objects.map((o) => [o, { allowRead: true }]));
    type Entry = { name: string; packageId?: string; served: Record<string, unknown>; shipped?: Record<string, unknown> };

    function engineOf(entries: Entry[], bind = true) {
        const packages: Record<string, { manifest: Record<string, unknown> }> = {
            [PLATFORM]: { manifest: { id: PLATFORM, namespace: 'sys' } },
            [BASE]: { manifest: { id: BASE, namespace: 'showcase' } },
            [ORG]: { manifest: { id: ORG, namespace: 'org_customization' } },
        };
        const engine = {
            registry: {
                getPackage: (id: string) => packages[id],
                // What makes the registry one that reads permission sets per package.
                packageScopedHoldersOf: () => [], getPackageScopedItem: () => undefined, getEnvironmentScopedItem: () => undefined,
                getArtifactItem: (_type: string, name: string, packageId?: string) => {
                    const held = entries.find((e) => e.name === name && e.packageId === packageId && e.shipped !== undefined);
                    return held && { name, _packageId: held.packageId, objects: held.shipped };
                },
            },
        };
        if (bind) {
            bindSecurityCatalogReader(engine, {
                resolve: async () => undefined,
                list: async () => entries.map((e) => ({
                    type: 'permission' as const, name: e.name, definition: { name: e.name, objects: e.served }, source: 'registry' as const,
                    ...(e.packageId ? { packageId: e.packageId } : {}),
                })),
            });
        }
        return engine;
    }

    it('takes the union of the shipped platform sets, without the wildcard', async () => {
        expect(await platformGrantObjects(engineOf([
            { name: 'member_default', packageId: PLATFORM, served: grants('sys_comment', '*'), shipped: grants('sys_comment', '*') },
            { name: 'guest_portal', packageId: PLATFORM, served: grants('sys_file'), shipped: grants('sys_file') },
        ]))).toEqual(['sys_comment', 'sys_file']);
    });

    it('a set made in this environment never adds an object: no package, the store\'s mark, the organization\'s package, an app\'s', async () => {
        expect(await platformGrantObjects(engineOf([
            { name: 'made_here', served: grants('made_a') },
            { name: 'rehydrated', packageId: 'sys_metadata', served: grants('made_b'), shipped: grants('made_b') },
            { name: 'org_set', packageId: ORG, served: grants('made_c'), shipped: grants('made_c') },
            { name: 'app_set', packageId: BASE, served: grants('app_d'), shipped: grants('app_d') },
        ]))).toEqual([]);
    });

    it('nor does a change made here to a platform set: the shipped body is read, never the served one', async () => {
        expect(await platformGrantObjects(engineOf([
            { name: 'member_default', packageId: PLATFORM, served: grants('sys_comment', 'added_here'), shipped: grants('sys_comment') },
            { name: 'unshipped', packageId: PLATFORM, served: grants('added_here') },
        ]))).toEqual(['sys_comment']);
    });

    it('is empty with no security catalog bound', async () => {
        expect(await platformGrantObjects(engineOf([
            { name: 'member_default', packageId: PLATFORM, served: grants('sys_comment'), shipped: grants('sys_comment') },
        ], false))).toEqual([]);
        expect(await platformGrantObjects(undefined)).toEqual([]);
    });
});
