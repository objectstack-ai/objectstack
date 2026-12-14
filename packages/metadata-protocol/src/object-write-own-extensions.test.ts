// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33378] The judged body of an `object` write and the registry read behind
 * it. The door-level behaviour is pinned in
 * `packages/runtime/src/domains/meta-object-own-extension-fields.test.ts`;
 * this file pins the two pure edges the door cases cannot isolate.
 */

import { describe, it, expect } from 'vitest';
import { objectBodyAsJudged, ownPackageExtensionFieldsOf } from './object-write-own-extensions.js';

const lead = { name: 'lead', fields: { title: { type: 'text' } } };
const tier = { tier__c: { type: 'text' } };

describe('[#33378] objectBodyAsJudged', () => {
    it('folds the published extension\'s fields onto an object write', () => {
        expect(objectBodyAsJudged('object', 'lead', lead, tier, undefined)).toEqual({
            name: 'lead', fields: { title: { type: 'text' }, tier__c: { type: 'text' } },
        });
    });

    it('the batch\'s extension draft of the object replaces the published entry, it does not add to it', () => {
        const draft = { extend: 'lead', fields: { band__c: { type: 'text' } } };
        const judged = objectBodyAsJudged('object', 'lead', lead, tier, [draft, { extend: 'other', fields: { x: {} } }]) as any;
        expect(Object.keys(judged.fields).sort()).toEqual(['band__c', 'title']);
    });

    it('the written body wins a name clash, and a write with nothing to fold is returned as is', () => {
        const judged = objectBodyAsJudged('object', 'lead', lead, { title: { type: 'number' } }, undefined);
        expect(judged).toBe(lead);
        expect(objectBodyAsJudged('object', 'lead', lead, undefined, undefined)).toBe(lead);
    });

    it('every other write type is returned as is', () => {
        const ext = { extend: 'lead', fields: {} };
        expect(objectBodyAsJudged('object_extension', 'lead', ext, tier, undefined)).toBe(ext);
    });
});

describe('[#33378] ownPackageExtensionFieldsOf', () => {
    const contributors = [
        { ownership: 'own', packageId: 'pair', definition: { fields: { title: {} } } },
        { ownership: 'extend', packageId: 'pair', definition: { fields: tier } },
        { ownership: 'extend', packageId: 'dependent', definition: { fields: { region: {} } } },
    ];
    const registry = (disabled: string[] = []) => ({
        getObjectContributors: () => contributors,
        isPackageDisabled: (id?: string) => disabled.includes(id ?? ''),
    });

    it('reads the written package\'s own extend contribution only', () => {
        expect(ownPackageExtensionFieldsOf(registry(), 'lead', 'pair')).toEqual(tier);
        expect(ownPackageExtensionFieldsOf(registry(), 'lead', 'dependent')).toEqual({ region: {} });
    });

    it('lends nothing for a disabled package, a package-less write, or a registry that cannot answer', () => {
        expect(ownPackageExtensionFieldsOf(registry(['pair']), 'lead', 'pair')).toBeUndefined();
        expect(ownPackageExtensionFieldsOf(registry(), 'lead', null)).toBeUndefined();
        expect(ownPackageExtensionFieldsOf({}, 'lead', 'pair')).toBeUndefined();
    });
});
