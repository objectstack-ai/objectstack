// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38709] The rename engine's rewrite of an `object_extension` row writes only
 * keys the strict `ObjectExtensionSchema` admits: the body is keyed by
 * `extend`, and the engine gives it no `name`. `planNamespaceRename` is the one
 * engine both copy doors call — `duplicatePackage` per stored row, and
 * `importUnmanagedPackage` with `targetNamespace` per planned item — so the pin
 * runs the engine under each door's `retryVerb`. The duplicate door's own
 * landing pin is the CONTROL in the objectql
 * `protocol-custom-arrangement.test.ts`; the unmanaged import refuses a
 * manifest's `objectExtensions` at its plan (`uncopyable`), pinned in
 * `package-unmanaged-install.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { ObjectExtensionSchema } from '@objectstack/spec/data';
import { planNamespaceRename } from './package-namespace-rename.js';

const items = [
    { type: 'object', name: 'crm_lead', body: { name: 'crm_lead', fields: {} } },
    { type: 'object_extension', name: 'crm_lead', body: { extend: 'crm_lead' } },
    { type: 'object_extension', name: 'other_account', body: { extend: 'other_account' } },
];

describe('planNamespaceRename — an `object_extension` copy carries no `name` (#38709)', () => {
    for (const retryVerb of ['duplicate', 'install'] as const) {
        it(`${retryVerb}: the rewritten extension is keyed by \`extend\` alone and parses under the strict schema`, () => {
            const rename = planNamespaceRename({
                sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme', items, retryVerb,
            });
            const outcome = rename.rewrite('object_extension', 'other_account', { extend: 'other_account', priority: 300 });
            expect(outcome).toEqual({ item: { extend: 'other_account', priority: 300 } });
            const parsed = ObjectExtensionSchema.safeParse((outcome as { item: unknown }).item);
            expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
            // CONTROL: every other type still takes its copy name.
            expect(rename.rewrite('object', 'crm_lead', { name: 'crm_lead', fields: {} }))
                .toEqual({ item: { name: 'acme_lead', fields: {} } });
        });
    }
});
