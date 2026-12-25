// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44447, ADR-0146 D3] The sign-up judge as the item gate asks it
 * (`objectExtensionItemRefusal`, step 10), and what an accepted save says.
 * The judge's own rules are pinned in `protocol-extension-sign-up-refusal.test.ts`;
 * the real registry and doors in
 * `qa/dogfood/test/organization-customization-added-fields.dogfood.test.ts`.
 */

import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { objectExtensionItemRefusal, type ObjectExtensionRegistry } from './protocol-object-extension-item.js';
import {
    EXTENSION_SIGN_UP_MAY_STOP,
    extensionItemSignUpVerdict,
    extensionSignUpNotices,
    extensionSignUpRefusalError,
} from './protocol-extension-sign-up-save.js';

const AUTH = 'com.objectstack.plugin-auth';
const ORG = 'com.objectstack.organization-customization';
const manifests: Record<string, Record<string, unknown>> = {
    [AUTH]: { id: AUTH, type: 'plugin', scope: 'system', namespace: 'sys' },
    [ORG]: { id: ORG, type: 'module', scope: 'project', namespace: 'org_customization' },
};
const USER = { name: 'sys_user', _packageId: AUTH, managedBy: 'better-auth', fields: { email: { type: 'email' }, name: { type: 'text' } } };
/** What the insert path refuses in this file: a rule named `stops__c`, and a value `bad`. */
const refuses = (schema: { validations?: unknown[] }, row: Record<string, unknown>) =>
    ((schema.validations ?? []).some((r) => (r as { name?: string }).name === 'stops__c') || Object.values(row).includes('bad')
        ? new Error('The insert path says no.')
        : undefined);
const registry = {
    getObject: (name: string) => (name === 'sys_user' ? USER : undefined),
    getObjectOwner: (name: string) => (name === 'sys_user' ? { packageId: AUTH, definition: USER } : undefined),
    getObjectContributors: (name: string) => (name === 'sys_user' ? [{ packageId: AUTH, ownership: 'own', definition: USER }] : []),
    getPackage: (id: string) => (manifests[id] ? { manifest: manifests[id] } : undefined),
    newRowRefusal: refuses,
} as unknown as ObjectExtensionRegistry;

const text = (over: Record<string, unknown> = {}) => ({ type: 'text', label: 'Number', ...over });
const item = (field: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ extend: 'sys_user', fields: { number__c: field }, ...over });
const rule = (name: string, condition: string) => ({ type: 'script', name, message: 'No.', condition: { dialect: 'cel', source: condition } });
const ask = (body: unknown, reg: ObjectExtensionRegistry | undefined = registry) =>
    objectExtensionItemRefusal('object_extension', { item: body, name: 'sys_user', binding: ORG, registry: reg, scope: undefined } as never) as
        (Error & { code?: string; status?: number; issues?: Array<{ path: string }> }) | undefined;
const without = (key: string) => ({ ...(registry as object), [key]: undefined }) as unknown as ObjectExtensionRegistry;

describe('#44447 — the item gate refuses a setting that would stop every sign-up', () => {
    it.each<[string, unknown, string]>([
        ['required, no default', item(text({ required: true })), 'fields.number__c'],
        ['a default the insert path refuses', item(text({ defaultValue: 'bad' })), 'fields.number__c'],
        ['a rule the insert path refuses every new row by', item(text(), { validations: [rule('stops__c', 'record.number__c == null')] }), 'validations[0]'],
    ])('%s: VALIDATION_ERROR / 400, the path starting at the item', (_what, body, path) => {
        const err = ask(body);
        expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect(err?.issues?.map((i) => i.path)).toEqual([path]);
        expect(err?.message).toContain('nobody could sign up or be created');
    });

    it('CONTROL: a field with a default the insert path takes is admitted', () => {
        expect(ask(item(text({ required: true, defaultValue: 'unset' })))).toBeUndefined();
    });

    it('a registry without the insert path\'s checks still refuses what needs none, and judges nothing else', () => {
        const reg = without('newRowRefusal');
        expect(ask(item(text({ required: true })), reg)?.status).toBe(400);
        expect(ask(item(text({ defaultValue: 'bad' })), reg)).toBeUndefined();
    });

    it('two settings: one sentence that counts the other, both in `issues`', () => {
        const { refusals } = extensionItemSignUpVerdict({
            item: { extend: 'sys_user', fields: { a__c: text({ required: true }), b__c: text({ required: true }) } }, packageId: ORG, registry,
        });
        const err = extensionSignUpRefusalError(refusals);
        expect(err.issues.map((i) => i.path)).toEqual(['fields.a__c', 'fields.b__c']);
        expect(err.message).toContain('(1 more setting in `issues`.)');
    });
});

describe('#44447 — a setting that may stop only some people is admitted, and the answer names it', () => {
    it('a rule that reads the address: admitted, one warning under the rule id, located in the item', () => {
        const body = item(text(), { validations: [rule('stops__c', "!record.email.endsWith('@example.com')")] });
        expect(ask(body)).toBeUndefined();
        const { warnings } = extensionItemSignUpVerdict({ item: body, packageId: ORG, registry });
        expect(extensionSignUpNotices('sys_user', warnings)).toMatchObject([{
            rule: EXTENSION_SIGN_UP_MAY_STOP, severity: 'warning',
            where: 'object_extension "sys_user"', path: 'object_extensions[0].validations[0]',
        }]);
    });
});
