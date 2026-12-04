// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38709] The rename engine's rewrite of an `object_extension` row writes only
 * keys the strict `ObjectExtensionSchema` admits — the body is keyed by
 * `extend`, and the engine gives it no `name` — and the copy follows the
 * copied object: an `extend` naming an object this copy renames takes that
 * object's copy name, prefixed or bare, and the row is named by it.
 * `planNamespaceRename` is the one engine both copy doors call —
 * `duplicatePackage` per stored row, and `importUnmanagedPackage` with
 * `targetNamespace` per planned item — so the pin runs the engine under each
 * door's `retryVerb`. The duplicate door's own landing pin is the CONTROL in
 * the objectql `protocol-custom-arrangement.test.ts` (an extension of an object
 * outside the package) and the bare-object duplicate reading beside it; the unmanaged
 * import refuses a manifest's `objectExtensions` at its plan (`uncopyable`),
 * pinned in `package-unmanaged-install.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { ObjectExtensionSchema, PicklistExtensionSchema } from '@objectstack/spec/data';
import { planNamespaceRename } from './package-namespace-rename.js';

const items = [
    { type: 'object', name: 'crm_lead', body: { name: 'crm_lead', fields: {} } },
    { type: 'object', name: 'ticket', body: { name: 'ticket', fields: {} } },
    { type: 'object_extension', name: 'crm_lead', body: { extend: 'crm_lead' } },
    { type: 'object_extension', name: 'ticket', body: { extend: 'ticket' } },
    { type: 'object_extension', name: 'other_account', body: { extend: 'other_account' } },
    { type: 'object_extension', name: 'crm_platform', body: { extend: 'crm_platform' } },
];

const parses = (item: unknown) => {
    const parsed = ObjectExtensionSchema.safeParse(item);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
};

describe('planNamespaceRename — an `object_extension` copy carries no `name` and follows the copied object (#38709)', () => {
    for (const retryVerb of ['duplicate', 'install'] as const) {
        const rename = () => planNamespaceRename({
            sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme', items, retryVerb,
        });

        it(`${retryVerb}: a bare object the copy renames — \`extend\` and the row name follow it to the copy's object`, () => {
            const r = rename();
            const outcome = r.rewrite('object_extension', 'ticket', { extend: 'ticket', priority: 300 });
            expect(outcome).toEqual({ item: { extend: 'acme_ticket', priority: 300 } });
            expect(r.copyName('object_extension', 'ticket')).toBe('acme_ticket');
            parses((outcome as { item: unknown }).item);
        });

        it(`${retryVerb}: a prefixed object the copy renames — followed once, never renamed twice`, () => {
            const r = rename();
            expect(r.rewrite('object_extension', 'crm_lead', { extend: 'crm_lead' })).toEqual({ item: { extend: 'acme_lead' } });
            expect(r.copyName('object_extension', 'crm_lead')).toBe('acme_lead');
        });

        it(`${retryVerb}: CONTROL — an \`extend\` naming an object the copy does not hold keeps its name, row and body alike`, () => {
            const r = rename();
            const outcome = r.rewrite('object_extension', 'other_account', { extend: 'other_account', priority: 300 });
            expect(outcome).toEqual({ item: { extend: 'other_account', priority: 300 } });
            expect(r.copyName('object_extension', 'other_account')).toBe('other_account');
            parses((outcome as { item: unknown }).item);
            // Spelled with the source prefix, yet not an object the package holds: still not renamed.
            expect(r.rewrite('object_extension', 'crm_platform', { extend: 'crm_platform' })).toEqual({ item: { extend: 'crm_platform' } });
            expect(r.copyName('object_extension', 'crm_platform')).toBe('crm_platform');
            // Every other type still takes its copy name.
            expect(r.rewrite('object', 'crm_lead', { name: 'crm_lead', fields: {} }))
                .toEqual({ item: { name: 'acme_lead', fields: {} } });
        });
    }
});

/**
 * [#39536] The twin: a `picklist_extension` row is named by the list it
 * extends, always another package's (a stored package holds no `picklist`),
 * so the copy keeps the row name and `extend`, even when the list's name
 * carries the source's prefix, and its body gets no `name` (a refused alias of
 * `extend` in the strict `PicklistExtensionSchema`).
 */
describe('planNamespaceRename — a `picklist_extension` copy carries no `name` and keeps its list (#39536)', () => {
    const listItems = [
        { type: 'object', name: 'crm_lead', body: { name: 'crm_lead', fields: {} } },
        { type: 'picklist_extension', name: 'lead_source', body: { extend: 'lead_source', options: [{ label: 'Trade show', value: 'trade_show__c' }] } },
        { type: 'picklist_extension', name: 'crm_industry', body: { extend: 'crm_industry', options: [{ label: 'Retail', value: 'retail__c' }] } },
    ];
    for (const retryVerb of ['duplicate', 'install'] as const) {
        it(`${retryVerb}: the row name and \`extend\` stay the list's, bare or source-prefixed, and the copy parses`, () => {
            const r = planNamespaceRename({
                sourcePackageId: 'com.example.crm', sourceNamespace: 'crm', targetNamespace: 'acme', items: listItems, retryVerb,
            });
            for (const { name, body } of listItems.slice(1)) {
                const outcome = r.rewrite('picklist_extension', name, body);
                expect(outcome).toEqual({ item: body });
                expect(r.copyName('picklist_extension', name)).toBe(name);
                const parsed = PicklistExtensionSchema.safeParse((outcome as { item: unknown }).item);
                expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
            }
        });
    }
});
