// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] The judge of an object extension that would stop the sign-in
 * library from writing its own rows (`judgeExtensionSignUp`).
 *
 * Pinned here: each refused setting and its neighbour that works, what is a
 * warning instead, which objects are judged, and that nothing about the
 * package decides. That the refused settings really stop a sign-up, and that
 * {@link SIGN_UP_ROWS} is what the library writes, is run on a real kernel in
 * `packages/qa/dogfood/test/extension-sign-up-refusal.dogfood.test.ts`. The
 * doors pin their own envelopes.
 */

import { describe, it, expect } from 'vitest';
import { ExpressionEngine } from '@objectstack/formula';
import {
    extensionSignUpInstallMessage,
    judgeExtensionSignUp,
    SIGN_UP_ROWS,
    type ExtensionSignUpVerdict,
    type SignUpRefusalSubject,
} from './protocol-extension-sign-up-refusal.js';

const OWNER = 'com.objectstack.plugin-auth';
const APP = 'com.acme.people';

const managed = (name: string, fields: Record<string, unknown>) => ({ name, managedBy: 'better-auth', fields });
const OBJECTS: Record<string, unknown> = {
    sys_user: managed('sys_user', {
        name: { type: 'text', label: 'Name', required: true },
        email: { type: 'email', label: 'Email', required: true },
        email_verified: { type: 'boolean', label: 'Email verified', defaultValue: false },
        banned: { type: 'boolean', label: 'Banned', defaultValue: false },
        role: { type: 'text', label: 'Role' },
        phone_number: { type: 'text', label: 'Phone' },
    }),
    sys_member: managed('sys_member', {
        user_id: { type: 'lookup', label: 'User', reference: 'sys_user', required: true },
        organization_id: { type: 'lookup', label: 'Organization', reference: 'sys_organization' },
        role: { type: 'select', label: 'Role', defaultValue: 'member', options: [{ value: 'member', label: 'Member' }] },
    }),
    sys_team: managed('sys_team', { name: { type: 'text', label: 'Name', required: true } }),
    crm_account: { name: 'crm_account', fields: { name: { type: 'text', label: 'Name' } } },
};

/** The part of the insert path's value rules these cases use; the doors hand in the real one. */
const checkValues: SignUpRefusalSubject['checkValues'] = ({ fields }, row) => {
    for (const [name, def] of Object.entries(fields)) {
        if (typeof def.min === 'number' && typeof row[name] === 'number' && (row[name] as number) < def.min) {
            throw new Error(`${def.label} must be at least ${def.min}`);
        }
    }
};

/** The part of the insert path's rule check these cases use: a `script` condition that holds, or cannot be evaluated, refuses the row. */
const checkRules: NonNullable<SignUpRefusalSubject['checkRules']> = ({ validations }, row) => {
    for (const rule of validations as Array<Record<string, any>>) {
        const held = ExpressionEngine.evaluate(rule.condition, { record: row, previous: null } as never);
        if (!held.ok || held.value === true) throw new Error(`${rule.message}.`);
    }
};

const cel = (source: string) => ({ dialect: 'cel', source });

function judge(extension: Record<string, unknown> | Array<Record<string, unknown>>, over: Partial<SignUpRefusalSubject> = {}): ExtensionSignUpVerdict {
    return judgeExtensionSignUp({
        packageId: APP,
        objectExtensions: Array.isArray(extension) ? extension : [extension],
        ownerOf: (name) => (OBJECTS[name] ? { packageId: OWNER, definition: OBJECTS[name] } : undefined),
        checkValues,
        checkRules,
        ...over,
    });
}
const onUser = (field: Record<string, unknown>, over?: Partial<SignUpRefusalSubject>) =>
    judge({ extend: 'sys_user', fields: { acme_code: { label: 'Code', ...field } } }, over);
const onUserIndex = (fields: Record<string, unknown>, index: Record<string, unknown>) =>
    judge({ extend: 'sys_user', fields, indexes: [index] });

const rules = (v: ExtensionSignUpVerdict) => v.refusals.map((r) => r.rule);
const NOTHING: ExtensionSignUpVerdict = { refusals: [], warnings: [] };
const option = (over: Record<string, unknown> = {}) => [{ value: 'a', label: 'A', ...over }];

describe('judgeExtensionSignUp — a demand for a value the sign-in library does not write', () => {
    it.each([
        ['no default', { type: 'text', required: true }],
        ['an option list with no default option', { type: 'select', required: true, options: option() }],
        ['the default current_user', { type: 'lookup', reference: 'sys_user', required: true, defaultValue: 'current_user' }],
        ['an empty-string default', { type: 'text', required: true, defaultValue: '' }],
        ['an empty list as the default of a multi-value field', { type: 'select', multiple: true, required: true, options: option(), defaultValue: [] }],
        ['an address with no filled part as the default', { type: 'address', required: true, defaultValue: { street: '' } }],
        ['a visibleWhen that is true for the new row', { type: 'text', required: true, visibleWhen: cel('record.banned == false') }],
    ])('refuses `required` with %s', (_what, field) => {
        expect(rules(onUser(field))).toEqual(['required']);
    });

    it('locates the setting and says what is wrong, what it stops and the fix', () => {
        const { refusals: [r] } = onUser({ type: 'text', required: true });
        expect(r).toMatchObject({
            path: 'objectExtensions[0].fields.acme_code', rule: 'required', object: 'sys_user', field: 'acme_code', packageId: APP,
        });
        expect(r!.message).toBe(
            "Extension field 'acme_code' on object 'sys_user' (package 'com.acme.people') is `required` and has no default: give it a "
            + 'default that is not empty, or drop `required`. A hook in your code that fills the field can stay: it still overwrites the '
            + "default. The sign-in library creates every 'sys_user' row without this field, so nobody could sign up or be created.",
        );
        expect(r!.message.length).toBeLessThanOrEqual(500);
    });

    it.each([
        ['a literal default', { type: 'text', required: true, defaultValue: 'x' }],
        ['a default option', { type: 'select', required: true, options: option({ default: true }) }],
        ['an address with one filled part as the default', { type: 'address', required: true, defaultValue: { country: 'NO' } }],
        ['NOW()', { type: 'datetime', required: true, defaultValue: 'NOW()' }],
        ['a CEL default that evaluates', { type: 'date', required: true, defaultValue: cel('today()') }],
        ['readonly', { type: 'text', required: true, readonly: true }],
        ['autonumber', { type: 'autonumber', required: true }],
        ['a visibleWhen that is false for the new row', { type: 'text', required: true, visibleWhen: cel('record.banned == true') }],
    ])('admits `required` with %s', (_what, field) => {
        expect(onUser(field)).toEqual(NOTHING);
    });

    it('refuses `requiredWhen` only when it is true for the new row and nothing fills the field', () => {
        expect(rules(onUser({ type: 'text', requiredWhen: cel('true') }))).toEqual(['required-when']);
        expect(rules(onUser({ type: 'text', requiredWhen: "record.role == 'user'" }))).toEqual(['required-when']);
        expect(onUser({ type: 'text', requiredWhen: cel('record.banned == true') })).toEqual(NOTHING);
        expect(onUser({ type: 'text', requiredWhen: cel('record.phone_number != null') })).toEqual(NOTHING);
        expect(onUser({ type: 'text', requiredWhen: cel('true'), defaultValue: 'x' })).toEqual(NOTHING);
        expect(rules(onUser({ type: 'address', requiredWhen: cel('true'), defaultValue: {} }))).toEqual(['required-when']);
        expect(onUser({ type: 'address', requiredWhen: cel('true'), defaultValue: { country: 'NO' } })).toEqual(NOTHING);
    });

    it('reads another added field of the same package at its default', () => {
        const pair = (tier: string) => judge([
            { extend: 'sys_user', fields: { acme_tier: { type: 'text', label: 'Tier', defaultValue: tier } } },
            { extend: 'sys_user', fields: { acme_code: { type: 'text', label: 'Code', requiredWhen: cel("record.acme_tier == 'gold'") } } },
        ]);
        expect(rules(pair('gold'))).toEqual(['required-when']);
        expect(pair('free')).toEqual(NOTHING);
    });

    it('refuses `storage.notNull` with nothing to store', () => {
        expect(rules(onUser({ type: 'text', storage: { notNull: true } }))).toEqual(['not-null']);
        expect(onUser({ type: 'text', storage: { notNull: true }, defaultValue: 'x' })).toEqual(NOTHING);
    });

    it('names one fault once: a field both `required` and `storage.notNull`', () => {
        expect(rules(onUser({ type: 'text', required: true, storage: { notNull: true } }))).toEqual(['required']);
    });
});

describe('judgeExtensionSignUp — a default the field itself refuses', () => {
    it('is refused whether or not the field is required', () => {
        expect(rules(onUser({ type: 'number', min: 5, defaultValue: 1 }))).toEqual(['default-refused']);
        const { refusals: [r] } = onUser({ type: 'number', required: true, min: 5, defaultValue: 1 });
        expect(r!.rule).toBe('default-refused');
        expect(r!.message).toContain('(Code must be at least 5)');
        expect(onUser({ type: 'number', min: 5, defaultValue: 5 })).toEqual(NOTHING);
    });
});

describe('judgeExtensionSignUp — unique over a constant', () => {
    it.each([
        ['a literal default', { type: 'text', unique: true, defaultValue: 'x' }],
        ['a false default', { type: 'boolean', unique: 'global', defaultValue: false }],
        ['a default option', { type: 'select', unique: 'organization', options: option({ default: true }) }],
    ])('refuses a `unique` field with %s', (_what, field) => {
        expect(rules(onUser(field))).toEqual(['unique']);
    });

    it('admits a `unique` field that stays empty', () => {
        expect(onUser({ type: 'text', unique: true })).toEqual(NOTHING);
    });

    const text = (over: Record<string, unknown> = {}) => ({ acme_code: { type: 'text', label: 'Code', ...over } });
    it.each([
        ['an added field with a default', text({ defaultValue: 'x' }), ['acme_code'], 'global'],
        ['the same, per organization', text({ defaultValue: 'x' }), ['acme_code'], 'organization'],
        ['a platform field the library always writes the same', {}, ['role'], 'global'],
        ['a platform field with a default', {}, ['email_verified'], 'global'],
        ['both', text({ defaultValue: 'x' }), ['acme_code', 'role'], 'global'],
    ])('refuses an index over %s', (_what, fields, key, unique) => {
        const { refusals: [r, ...rest], warnings } = onUserIndex(fields, { name: 'acme_ix', fields: key, unique });
        expect(rest).toEqual([]);
        expect(warnings).toEqual([]);
        expect(r).toMatchObject({ path: 'objectExtensions[0].indexes[0]', rule: 'unique', object: 'sys_user', field: undefined, index: key });
        expect(r!.message).toContain("Extension index 'acme_ix' on object 'sys_user'");
    });

    it.each([
        ['one field differs per person', text({ defaultValue: 'x' }), { fields: ['acme_code', 'email'], unique: 'global' }],
        ['one field stays empty', text(), { fields: ['acme_code', 'role'], unique: 'global' }],
        ['the index is not unique', text({ defaultValue: 'x' }), { fields: ['acme_code'], unique: false }],
        ['the index names a field nothing declares', {}, { fields: ['nosuch'], unique: 'global' }],
    ])('admits an index when %s', (_what, fields, index) => {
        expect(onUserIndex(fields, index)).toEqual(NOTHING);
    });

    it('reads the organization as the same for everyone who joins it', () => {
        const member = (key: string[]) => judge({ extend: 'sys_member', indexes: [{ fields: key, unique: 'global' }] });
        expect(rules(member(['organization_id', 'role']))).toEqual(['unique']);
        expect(member(['organization_id', 'user_id'])).toEqual(NOTHING);
    });
});

describe('judgeExtensionSignUp — a warning, not a refusal', () => {
    const hooks = [{ name: 'fill_code', object: 'sys_user', events: ['beforeInsert'] }];

    it.each([
        ['required', { type: 'text', required: true }],
        ['required-when', { type: 'text', requiredWhen: cel('true') }],
        ['not-null', { type: 'text', storage: { notNull: true } }],
        ['required', { type: 'text', required: true, defaultValue: '' }],
        ['required-when', { type: 'text', requiredWhen: cel('true'), defaultValue: '' }],
    ])('a missing or empty value (%s) when the package declares a beforeInsert hook on the object', (rule, field) => {
        const v = onUser(field, { hooks });
        expect(v.refusals).toEqual([]);
        expect(v.warnings.map((w) => w.rule)).toEqual([rule]);
        expect(v.warnings[0]!.message).toContain("Extension field 'acme_code'");
        expect(v.warnings[0]!.message).toContain("hook 'fill_code'");
    });

    it.each([
        ['on another object', [{ name: 'h', object: 'crm_account', events: ['beforeInsert'] }]],
        ['on another event', [{ name: 'h', object: 'sys_user', events: ['beforeUpdate', 'afterInsert'] }]],
    ])('a hook %s changes nothing', (_what, other) => {
        expect(rules(onUser({ type: 'text', required: true }, { hooks: other }))).toEqual(['required']);
    });

    it('a hook does not excuse a default outside its own bounds, nor a constant key', () => {
        expect(rules(onUser({ type: 'number', min: 5, defaultValue: 1 }, { hooks }))).toEqual(['default-refused']);
        expect(rules(onUser({ type: 'text', unique: true, defaultValue: 'x' }, { hooks }))).toEqual(['unique']);
    });

    it.each([
        ['a requiredWhen', 'required-when', { type: 'text', requiredWhen: cel('record.other_package_field == 1') }],
        ['a visibleWhen', 'required', { type: 'text', required: true, visibleWhen: cel('record.other_package_field == 1') }],
        ['a default', 'required', { type: 'text', required: true, defaultValue: cel('current_user.id') }],
    ])('%s that cannot be evaluated here', (_what, rule, field) => {
        const v = onUser(field);
        expect(v.refusals).toEqual([]);
        expect(v.warnings.map((w) => w.rule)).toEqual([rule]);
    });

    it('a condition that reads a column of a table whose new row is not recorded', () => {
        const team = (condition: string) => judge({
            extend: 'sys_team', fields: { acme_code: { type: 'text', label: 'Code', requiredWhen: cel(condition) } },
        });
        expect(team("record.name == 'x'").warnings.map((w) => w.rule)).toEqual(['required-when']);
        expect(rules(team('true'))).toEqual(['required-when']);
    });
});

describe('judgeExtensionSignUp — a validation rule that refuses the new row', () => {
    const text = (over: Record<string, unknown> = {}) => ({ acme_code: { type: 'text', label: 'Code', ...over } });
    const rule = (condition: string, over: Record<string, unknown> = {}) =>
        ({ type: 'script', name: 'acme_rule', message: 'Refused by acme', condition: cel(condition), ...over });
    const ruled = (condition: string, fields: Record<string, unknown> = text(), over?: Partial<SignUpRefusalSubject>) =>
        judge({ extend: 'sys_user', fields, validations: [rule(condition)] }, over);
    const hooks = [{ name: 'fill_code', object: 'sys_user', events: ['beforeInsert'] }];

    it.each([
        ['an added field that stays empty', 'record.acme_code == null', text()],
        ['an added field at its default', "record.acme_code != 'x'", text({ defaultValue: 'unset' })],
        ['a default computed from a constant', "record.acme_code == 'X'", text({ defaultValue: cel("upper('x')") })],
        ['nothing', 'true', {}],
    ])('is refused when all it reads is %s', (_what, condition, fields) => {
        expect(ruled(condition, fields)).toMatchObject({ refusals: [{ rule: 'validation' }], warnings: [] });
    });

    it('locates the rule and says what it answered, what it stops and the fix', () => {
        const { refusals: [r] } = ruled('record.acme_code == null');
        expect(r).toMatchObject({
            path: 'objectExtensions[0].validations[0]', object: 'sys_user', field: undefined, index: undefined, packageId: APP,
        });
        expect(r!.message).toBe(
            "Extension validation rule 'acme_rule' on object 'sys_user' (package 'com.acme.people') refuses every new 'sys_user' row "
            + '(Refused by acme): change it so that it accepts a row with only the defaults of your fields, or give the field it reads a '
            + "default it accepts. The sign-in library creates every 'sys_user' row without your fields, so nobody could sign up or be created.",
        );
        expect(r!.message.length).toBeLessThanOrEqual(500);
    });

    it.each([
        ['a column of the object', "record.role == 'user' && record.acme_code == null", text(), "'role'"],
        ['a stamped column', 'record.created_by == null', text(), "'created_by'"],
        ['a field nothing here adds', 'record.other_package_field == null', text(), "'other_package_field'"],
        ['a default that differs per row', "record.acme_code != 'x'", text({ defaultValue: cel('string(now())') }), "'acme_code'"],
        ['a default that cannot be evaluated here', 'record.acme_code != 1', text({ defaultValue: cel('current_user.id') }), "'acme_code'"],
        ['the person signed in', "current_user.id == 'x'", text(), "'current_user'"],
        ['the time', 'now() > timestamp("2020-01-01T00:00:00Z")', text(), '`now()`'],
        ['what a field points to', "record.acme_code.name == 'x'", text(), "what 'acme_code' points to"],
    ])('is a warning when it reads %s: it may refuse only some rows', (_what, condition, fields, reads) => {
        const v = ruled(condition, fields);
        expect(v.refusals).toEqual([]);
        expect(v.warnings.map((w) => [w.rule, w.path])).toEqual([['validation', 'objectExtensions[0].validations[0]']]);
        expect(v.warnings[0]!.message).toContain(reads);
        expect(v.warnings[0]!.message).toContain('nobody could sign up or be created');
    });

    it('is a warning when the package\'s own beforeInsert hook may change what it reads, and not when it reads nothing', () => {
        const v = ruled('record.acme_code == null', text(), { hooks });
        expect(v.refusals).toEqual([]);
        expect(v.warnings.map((w) => w.rule)).toEqual(['validation']);
        expect(v.warnings[0]!.message).toContain("hook 'fill_code'");
        expect(rules(ruled('true', {}, { hooks }))).toEqual(['validation']);
    });

    it('admits a rule the new row satisfies, and names each rule that refuses it', () => {
        expect(ruled('record.acme_code != null && size(record.acme_code) > 5')).toEqual(NOTHING);
        const v = judge([
            { extend: 'sys_user', fields: text() },
            { extend: 'sys_user', validations: [rule("record.acme_code == 'x'"), rule('record.acme_code == null'), rule('true', { name: undefined })] },
        ]);
        expect(v.refusals.map((r) => r.path)).toEqual(['objectExtensions[1].validations[1]', 'objectExtensions[1].validations[2]']);
        expect(v.refusals[1]!.message).toContain('Extension validation rule without a name');
    });

    it('hands over the merged fields without their own conditions, which the field cases name', () => {
        const seen: Array<Record<string, any>> = [];
        const condition = cel('false');
        judge({
            extend: 'sys_user',
            fields: { acme_code: { type: 'select', label: 'Code', requiredWhen: condition, visibleWhen: condition, options: option({ visibleWhen: condition }) } },
            validations: [rule('true')],
        }, { checkRules: ({ fields }) => { seen.push(fields); } });
        expect(Object.keys(seen[0]!)).toEqual([...Object.keys((OBJECTS.sys_user as any).fields), 'acme_code']);
        expect(seen[0]!.acme_code).toEqual({ type: 'select', label: 'Code', options: option() });
    });

    it('is not judged on an object the library does not write, nor for the boot, which tries the rules itself', () => {
        expect(judge({ extend: 'crm_account', validations: [rule('true')] })).toEqual(NOTHING);
        expect(ruled('true', text(), { checkRules: undefined })).toEqual(NOTHING);
    });
});

describe('judgeExtensionSignUp — what is judged', () => {
    it('refuses an owner field declared again beyond its display properties, in that judge\'s words', () => {
        const again = (over: Record<string, unknown>) => judge({
            extend: 'sys_user', fields: { name: { type: 'text', label: 'Name', required: true, ...over } },
        });
        const { refusals: [r] } = again({ maxLength: 3 });
        expect(r).toMatchObject({ rule: 'redeclared-owner-field', field: 'name', path: 'objectExtensions[0].fields.name' });
        expect(r!.message).toContain('ADR-0146 D10');
        // Display-only: the owner's own `required` is not the extension's demand.
        expect(again({ label: 'Full name' })).toEqual(NOTHING);
    });

    it('judges every managed object, and no other', () => {
        const demand = (object: string) => judge({ extend: object, fields: { acme_code: { type: 'text', label: 'Code', required: true } } });
        expect(rules(demand('sys_member'))).toEqual(['required']);
        expect(demand('sys_member').refusals[0]!.message).toContain('nobody could become a member of an organization');
        expect(demand('sys_team').refusals[0]!.message).toContain("the sign-in library could not create a 'sys_team' row");
        expect(demand('crm_account')).toEqual(NOTHING);
        expect(demand('nobody_owns_this')).toEqual(NOTHING);
    });

    it('answers the same whoever ships the extension, the owner included', () => {
        const as = (packageId: string | undefined) => rules(onUser({ type: 'text', required: true }, { packageId }));
        for (const id of [APP, OWNER, 'com.objectstack.setup', `${OWNER}.custom`, undefined]) expect(as(id)).toEqual(['required']);
    });

    it('prefixes the path with the door\'s place', () => {
        const v = onUser({ type: 'text', required: true }, { at: 'packages[1].manifest.' });
        expect(v.refusals[0]!.path).toBe('packages[1].manifest.objectExtensions[0].fields.acme_code');
    });

    it.each([[undefined], [null], ['x'], [[null, 3, {}, { extend: 'sys_user' }, { extend: 'sys_user', fields: { a: null }, indexes: [null, {}], validations: [null, 3] }]]])(
        'does not throw on a body that is not an extension list: %j', (objectExtensions) => {
            expect(judge([], { objectExtensions })).toEqual(NOTHING);
        },
    );

    it('records a row only for the tables a sign-up writes', () => {
        expect(Object.keys(SIGN_UP_ROWS).sort()).toEqual(['sys_account', 'sys_member', 'sys_session', 'sys_user']);
    });
});

describe('extensionSignUpInstallMessage', () => {
    it('counts the settings, gives the first whole and says nothing was installed', () => {
        const { refusals } = judge({
            extend: 'sys_user',
            fields: { a: { type: 'text', label: 'A', required: true }, b: { type: 'text', label: 'B', required: true } },
        });
        const text = extensionSignUpInstallMessage(APP, refusals);
        expect(text).toContain(`Package '${APP}' cannot be installed: 2 extension settings would stop people`);
        expect(text).toContain(`objectExtensions[0].fields.a: ${refusals[0]!.message}`);
        expect(text).toContain('(1 more in `details.refusals`.)');
        expect(text.endsWith('Nothing was installed or written.')).toBe(true);
    });
});
