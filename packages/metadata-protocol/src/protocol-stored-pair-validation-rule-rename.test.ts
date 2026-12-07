// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39731, ruling 7411414171 (B) term (3) as amended by reading 7415462403]
 * The stored pass's rename of one `object_extension` body
 * (`renameStoredPairValidationRules`): a `.custom` row's unsuffixed rule is
 * renamed `NAME__c`, a vendor row is never touched, a rename that would clash
 * is a TODO, and a second run finds nothing. The pass over a real store (the
 * two-row case through `migrateStoredMetadata`) is pinned in
 * `packages/runtime/src/domains/meta-object-extension-pair-rule-rename-39731.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import {
    PAIR_VALIDATION_RULE_RENAME_ID,
    renameStoredPairValidationRules,
    withStoredPairRuleRenames,
    type StoredPairRuleRenameResult,
} from './protocol-stored-pair-validation-rule-rename.js';
import { objectExtensionItemRefusal } from './protocol-object-extension-item.js';

const PAIR = 'com.acme.crm.custom';
const VENDOR = 'com.partner.crm-ext';
const TARGET = 'crm_account';
const rule = (name: string, extra: Record<string, unknown> = {}) => ({
    type: 'script', name, message: 'No.', condition: 'record.amount > 100', ...extra,
});
const body = (rules: Array<Record<string, unknown>>) => ({ extend: TARGET, fields: { region__c: { type: 'text', label: 'Region' } }, validations: rules });
/** The package ships `credit_cap` and `vendor_kept__c` for the target. */
const packageRulesOf = () => new Map([['credit_cap', 'com.acme.crm'], ['vendor_kept__c', 'com.acme.crm']]);
const rename = (b: unknown, packageId: string | null = PAIR) =>
    renameStoredPairValidationRules(b, { packageId, packageRulesOf, ownsObject: () => false });

describe('#39731 — a `.custom` row\'s unsuffixed rule is renamed NAME__c', () => {
    it('an unsuffixed rule and a held unsuffixed copy are renamed, each reported once under the D3 entry', () => {
        const stored = body([rule('big_deal'), rule('credit_cap', { active: false }), rule('mine__c')]);
        const out = rename(stored);
        expect((out.item as any).validations.map((r: any) => r.name)).toEqual(['big_deal__c', 'credit_cap__c', 'mine__c']);
        expect(out.notices.map((n) => [n.conversionId, n.from, n.to, n.path])).toEqual([
            [PAIR_VALIDATION_RULE_RENAME_ID, 'big_deal', 'big_deal__c', 'validations[0].name'],
            [PAIR_VALIDATION_RULE_RENAME_ID, 'credit_cap', 'credit_cap__c', 'validations[1].name'],
        ]);
        expect(out.todos).toEqual([]);
        // Only the name moves: the rest of the rule and of the body is as stored.
        expect((out.item as any).validations[1]).toEqual({ ...rule('credit_cap', { active: false }), name: 'credit_cap__c' });
        expect((out.item as any).fields).toBe(stored.fields);
        // Copy-on-write: the stored body is not mutated.
        expect(stored.validations.map((r) => r.name)).toEqual(['big_deal', 'credit_cap', 'mine__c']);
    });

    it('the renamed body is admitted by the save door the re-save goes through', () => {
        const out = rename(body([rule('big_deal'), rule('credit_cap')]));
        const registry = {
            getObjectContributors: () => [{ packageId: 'com.acme.crm', ownership: 'own', definition: { validations: [rule('credit_cap')] } }],
            getObjectOwner: () => ({ packageId: 'com.acme.crm' }),
        };
        expect(objectExtensionItemRefusal('object_extension', {
            item: out.item, name: TARGET, binding: PAIR, registry, scope: undefined,
        })).toBeUndefined();
    });

    it('is idempotent: a second run over the renamed body finds nothing and hands the body back as is', () => {
        const once = rename(body([rule('big_deal'), rule('credit_cap')]));
        const twice = rename(once.item);
        expect(twice.item).toBe(once.item);
        expect(twice.notices).toEqual([]);
        expect(twice.todos).toEqual([]);
    });
});

describe('#39731 — what the pass leaves as stored', () => {
    it('a vendor row (a package that is not `.custom`) is untouched, and so is a package-less row', () => {
        const stored = body([rule('big_deal'), rule('credit_cap')]);
        for (const packageId of [VENDOR, null]) {
            const out = rename(stored, packageId);
            expect(out.item).toBe(stored);
            expect(out.notices).toEqual([]);
            expect(out.todos).toEqual([]);
        }
    });

    it('an extension of the `.custom` package\'s own object is not judged, so not renamed', () => {
        const stored = body([rule('big_deal')]);
        const out = renameStoredPairValidationRules(stored, { packageId: PAIR, ownsObject: () => true });
        expect(out.item).toBe(stored);
    });

    it('a held name already ending in `__c` is a TODO: the new name is the author\'s', () => {
        const stored = body([rule('vendor_kept__c')]);
        const out = rename(stored);
        expect(out.item).toBe(stored);
        expect(out.notices).toEqual([]);
        expect(out.todos.map((t) => [t.conversionId, t.from, t.path])).toEqual([
            [PAIR_VALIDATION_RULE_RENAME_ID, 'vendor_kept__c', 'validations[0].name'],
        ]);
    });

    it('a rename whose NAME__c the extension already carries is a TODO; the other rules still rename', () => {
        const out = rename(body([rule('big_deal'), rule('big_deal__c'), rule('small')]));
        expect((out.item as any).validations.map((r: any) => r.name)).toEqual(['big_deal', 'big_deal__c', 'small__c']);
        expect(out.todos.map((t) => [t.from, t.path])).toEqual([['big_deal', 'validations[0].name']]);
        expect(out.notices.map((n) => n.from)).toEqual(['small']);
    });

    it('a rename whose NAME__c a package rule holds is a TODO', () => {
        const out = rename(body([rule('vendor_kept')]));
        expect(out.notices).toEqual([]);
        expect(out.todos.map((t) => t.from)).toEqual(['vendor_kept']);
        expect(out.todos[0]!.message).toContain("'vendor_kept__c'");
    });
});

describe('#39731 — the migration step reads the registry as the save door does', () => {
    const registry = {
        getObjectContributors: () => [
            { packageId: 'com.acme.crm', ownership: 'own', definition: { validations: [rule('credit_cap')] } },
            // The row's own package's rules are its own, never "a package rule".
            { packageId: PAIR, ownership: 'extend', definition: { validations: [rule('big_deal')] } },
        ],
        getObjectOwner: () => ({ packageId: 'com.acme.crm' }),
    };
    const converted = (item: unknown): StoredPairRuleRenameResult => ({ item, notices: [], todos: [] });

    it('an `object_extension` row bound to `.custom` gains the renames beside the chain\'s own notices', () => {
        const out = withStoredPairRuleRenames(converted(body([rule('big_deal'), rule('credit_cap')])), { type: 'object_extension', packageId: PAIR }, registry);
        expect(out.notices.map((n) => n.to)).toEqual(['big_deal__c', 'credit_cap__c']);
    });

    it('any other type is handed back as is', () => {
        const input = converted(body([rule('big_deal')]));
        expect(withStoredPairRuleRenames(input, { type: 'object', packageId: PAIR }, registry)).toBe(input);
    });
});
