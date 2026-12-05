// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39661, ruling 7411414171 (B) — the save, publish and restore gate of an
 * `object_extension` item (`objectExtensionItemRefusal`) refuses a validation
 * rule a customization pair's extension adds when it carries a package rule's
 * name, or when its name does not end in the customer suffix `__c`
 * (`EXTENSION_FIELD_SUFFIX`, the one ruled for picklist values on #39536).
 * HTTP, MCP and the AI authoring doors all save through this gate.
 *
 * Envelope: `VALIDATION_ERROR` / 400, one issue per refused rule, located at
 * the rule's `name`; the sentence names the rule and the fix.
 */

import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { objectExtensionItemRefusal } from './protocol-object-extension-item.js';

const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const PARTNER = 'com.partner.crm-ext';
const TARGET = 'crm_account';

const rule = (name: string, extra: Record<string, unknown> = {}) => ({
    type: 'script', name, message: 'No.', condition: 'record.amount > 100', ...extra,
});

/** A registry that knows the target, its packaged owner and one code extender. */
function registry(owner: string = BASE, ownerRules: unknown[] = [rule('credit_cap'), rule('vendor_kept__c')]) {
    const ownerDef = { name: TARGET, _packageId: owner, validations: ownerRules };
    const partnerDef = { name: TARGET, _packageId: PARTNER, validations: [rule('partner_check')] };
    return {
        getObject: (name: string) => (name === TARGET ? { name: TARGET, _packageId: owner } : undefined),
        getObjectOwner: (name: string) => (name === TARGET ? { packageId: owner, definition: ownerDef } : undefined),
        getObjectContributors: (name: string) => (name === TARGET
            ? [
                { packageId: owner, ownership: 'own', definition: ownerDef },
                { packageId: PARTNER, ownership: 'extend', definition: partnerDef },
            ]
            : []),
    };
}

type Refusal = Error & { code?: string; status?: number; issues?: Array<{ path: string; message: string }> };

const ask = (binding: string, rules: unknown[], reg: ReturnType<typeof registry> | undefined = registry()) =>
    objectExtensionItemRefusal('object_extension', {
        item: { extend: TARGET, validations: rules },
        name: TARGET,
        binding,
        registry: reg,
        scope: undefined,
    }) as Refusal | undefined;

describe('#39661 — the pair\'s extension may not carry a package rule\'s name', () => {
    it('a pair rule named like the owner\'s rule is refused, located at its name, naming the rule and the fix', () => {
        const err = ask(PAIR, [rule('credit_cap', { active: false })]);
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['validations[0].name']);
        expect(err?.message).toContain("'credit_cap'");
        expect(err?.message).toContain('credit_cap__c');
    });

    it('a pair rule named like a code extender\'s rule is refused the same way', () => {
        const err = ask(PAIR, [rule('partner_check')]);
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['validations[0].name']);
    });

    it('a suffixed name a package rule already holds is refused too', () => {
        const err = ask(PAIR, [rule('vendor_kept__c')]);
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['validations[0].name']);
    });
});

describe('#39661 — a customer rule\'s name ends in `__c`', () => {
    it('an unsuffixed pair rule is refused, located at its name, prescribing the suffixed spelling', () => {
        const err = ask(PAIR, [rule('credit_cap__c'), rule('big_deal')]);
        expect(err?.code).toBe('VALIDATION_ERROR');
        expect(err?.status).toBe(400);
        expect(err?.issues?.map((i) => i.path)).toEqual(['validations[1].name']);
        expect(err?.message).toContain("'big_deal'");
        expect(err?.message).toContain('big_deal__c');
    });

    it('it is refused with no registry to read too (the suffix needs none)', () => {
        const err = ask(PAIR, [rule('big_deal')], undefined);
        expect(err?.status).toBe(400);
    });
});

describe('#39661 — controls', () => {
    it('suffixed pair rules of names of their own are admitted', () => {
        expect(ask(PAIR, [rule('credit_cap__c'), rule('big_deal__c')])).toBeUndefined();
    });

    it('a plain package\'s stored extension is not judged by the pair rule', () => {
        expect(ask('com.other.dev', [rule('big_deal')])).toBeUndefined();
    });

    it('an extension of the pair\'s own object is not judged: its rules are the pair\'s own', () => {
        expect(ask(PAIR, [rule('big_deal')], registry(PAIR, [rule('credit_cap')]))).toBeUndefined();
    });
});
