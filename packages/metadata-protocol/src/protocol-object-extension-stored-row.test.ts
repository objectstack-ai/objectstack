// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39401, ADR-0087 stored-row section] The body a stored-row sync registers
 * for an `object_extension` row the current schema refuses
 * (`registrableStoredObjectExtension`), and the upgrade entry the boot names
 * for each refused path (`storedObjectExtensionRefusals`). The boot itself,
 * over a real store and registry, is pinned in
 * `packages/runtime/src/domains/meta-object-extension-stored-narrowing-39401.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { MIGRATIONS_BY_MAJOR } from '@objectstack/spec/migrations';
import {
    OBJECT_EXTENSION_ITEM_SCHEMA,
    registrableObjectExtension,
    registrableStoredObjectExtension,
    storedObjectExtensionInvalidLine,
    storedObjectExtensionNotRegisteredLine,
    storedObjectExtensionRefusals,
} from './protocol-object-extension-item.js';

const region = { type: 'text', label: 'Region' };
const scoreZero = { type: 'number', label: 'Score', precision: 0 };
const tierRepeated = {
    type: 'select', label: 'Tier',
    options: [{ label: 'Gold', value: 'gold' }, { label: 'Gold (old)', value: 'gold' }],
};

const accountBlankFilter = {
    type: 'lookup', label: 'Account', reference: 'crm_account',
    lookupFilters: [{ field: 'is_active', operator: 'eq', value: true }, { field: ' ', operator: 'eq', value: '' }],
};

describe('[#39401] registrableStoredObjectExtension', () => {
    it('a body the schema admits registers exactly as the doors register it', () => {
        const body = { extend: 'crm_account', fields: { region__c: region } };
        expect(registrableStoredObjectExtension(body)).toEqual(registrableObjectExtension(body));
    });

    it('a refused field is kept as stored; every other field, and the extension\'s own defaults, as the schema parses them', () => {
        const body = { extend: 'crm_account', _packageId: 'com.acme.crm.custom', fields: { region__c: region, score__c: scoreZero } };
        expect(() => registrableObjectExtension(body)).toThrow();

        const registered = registrableStoredObjectExtension(body) as Record<string, any>;

        const admitted = OBJECT_EXTENSION_ITEM_SCHEMA.parse({ extend: 'crm_account', fields: { region__c: region } }) as Record<string, any>;
        expect(registered.fields.region__c).toEqual(admitted.fields.region__c);
        expect(registered.fields.score__c).toEqual(scoreZero);
        expect(Object.keys(registered.fields)).toEqual(['region__c', 'score__c']);
        expect(registered.priority).toBe(admitted.priority);
        expect(registered._provenance).toBe('org');
        expect(registered).not.toHaveProperty('_packageId');
    });

    it('a refusal outside `fields` registers the stored body, its envelope peeled and the priority default applied', () => {
        const body = { extend: 'crm_account', _lock: 'none', label: 42, fields: { region__c: region } };
        const registered = registrableStoredObjectExtension(body) as Record<string, any>;
        expect(registered).toMatchObject({ extend: 'crm_account', label: 42, fields: { region__c: region }, _provenance: 'org' });
        expect(registered.priority).toBe((OBJECT_EXTENSION_ITEM_SCHEMA.parse({ extend: 'x' }) as any).priority);
        expect(registered).not.toHaveProperty('_lock');
    });

    it('a body with no object to extend is still refused: there is no contributor address', () => {
        let caught: any;
        try {
            registrableStoredObjectExtension({ fields: { region__c: region } });
        } catch (e) {
            caught = e;
        }
        expect({ code: caught?.code, status: caught?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
    });
});

describe('[#39401] storedObjectExtensionRefusals names the v19 upgrade entry of each narrowing', () => {
    it('precision: 0 → field-precision-zero-refused; a repeated option value → field-option-value-repeated-refused', () => {
        const refusals = storedObjectExtensionRefusals({ extend: 'crm_account', fields: { score__c: scoreZero, tier__c: tierRepeated } });
        expect(refusals.map((r) => [r.path, r.entryId])).toEqual(expect.arrayContaining([
            ['fields.score__c.precision', 'field-precision-zero-refused'],
            ['fields.tier__c.options.1.value', 'field-option-value-repeated-refused'],
        ]));
    });

    it('every entry id it names is a registered protocol-19 semantic entry', () => {
        const ids = new Set(MIGRATIONS_BY_MAJOR[19]!.semantic.map((e) => e.id));
        const named = storedObjectExtensionRefusals({ extend: 'crm_account', fields: { score__c: scoreZero, tier__c: tierRepeated } })
            .map((r) => r.entryId);
        for (const id of named) expect(ids.has(id!), String(id)).toBe(true);
    });

    it('a refusal no narrowing explains names no entry; a body that parses has no refusals and no line', () => {
        const [other] = storedObjectExtensionRefusals({ extend: 'crm_account', fields: { region__c: { type: 'text', label: 7 } } });
        expect(other?.path).toBe('fields.region__c.label');
        expect(other?.entryId).toBeUndefined();
        expect(storedObjectExtensionRefusals({ extend: 'crm_account', fields: { region__c: region } })).toEqual([]);
        expect(storedObjectExtensionInvalidLine('crm_account', 'com.acme.crm.custom', [])).toBeUndefined();
    });
});

describe('[#39401] the two boot lines', () => {
    const PKG = 'com.acme.crm.custom';
    it('the registered line names the entry the fix follows; with no entry it names none', () => {
        const withEntry = storedObjectExtensionInvalidLine('crm_account', PKG, storedObjectExtensionRefusals({ extend: 'crm_account', fields: { score__c: scoreZero } }))!;
        expect(withEntry).toContain('[metadata_spec_invalid]');
        expect(withEntry).toContain('as the upgrade entry field-precision-zero-refused says');
        const noEntry = storedObjectExtensionInvalidLine('crm_account', PKG, storedObjectExtensionRefusals({ extend: 'crm_account', fields: { region__c: { type: 'text', label: 7 } } }))!;
        expect(noEntry).toContain('(no upgrade entry)');
        expect(noEntry).not.toContain('as the upgrade entry');
        expect(noEntry).toContain('until it is corrected. Correct it in Studio');
    });

    it('a lookup filter with a blank field: the line names its path with the entry, never "no upgrade entry"', () => {
        const refusals = storedObjectExtensionRefusals({ extend: 'crm_account', fields: { account__c: accountBlankFilter } });
        const line = storedObjectExtensionInvalidLine('crm_account', PKG, refusals)!;
        expect(line).toContain('fields.account__c.lookupFilters.1.field (upgrade entry lookup-filter-empty-field-refused): ');
        expect(line).toContain('as the upgrade entry lookup-filter-empty-field-refused says');
        expect(line).not.toContain('no upgrade entry');
        expect(MIGRATIONS_BY_MAJOR[19]!.semantic.map((e) => e.id)).toContain('lookup-filter-empty-field-refused');
    });

    it('the not-registered line names the refusal and its code, never a receipt', () => {
        const err = Object.assign(new Error('the field has no type'), { code: 'OBJECT_FIELD_TYPE_REFUSED' });
        const line = storedObjectExtensionNotRegisteredLine('crm_account', PKG, err, []);
        expect(line).toContain('[metadata_extension_not_registered]');
        expect(line).toContain(`stored object_extension/crm_account of package '${PKG}' is NOT registered: the field has no type (code=OBJECT_FIELD_TYPE_REFUSED)`);
        expect(line).not.toContain('Registered anyway');
        expect(line).toContain(`PUT /api/v1/meta/object_extension/crm_account naming package '${PKG}'`);
    });
});
