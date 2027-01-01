// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43835] A nested projection — `expand: { rel: { fields } }` — is judged by
 * the data door, on the related object's own field map.
 *
 * The top-level `fields` refuses a name the object does not have and a dotted
 * path. The nested one was handed to the engine unjudged: an unknown name was
 * dropped from the sub-read in silence, and a dotted one made the sub-read
 * throw, which the expansion answers with the bare id — a 200 that looks like
 * a relation nobody expanded.
 *
 * What these pins hold:
 *
 *   - unknown and dotted names answer `400 INVALID_FIELD` naming
 *     `expand.<rel>.fields`, at every level, before the engine reads anything;
 *   - a declared name reaches the engine unchanged, whoever asks: whether the
 *     caller may READ it is the engine's field-level answer (left out, no
 *     error), the split the top-level projection has. The answered row is
 *     pinned on a real server, in the dogfood suite;
 *   - a target the door withholds (unexposed, of a disabled package, or a
 *     stored-metadata object, which no expansion reads) is not judged, so the
 *     refusal says nothing about it.
 */

import { describe, expect, it, vi } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';

const lookup = (name: string, reference: string) => ({ name, label: name, type: 'lookup', reference });
const text = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name, type: 'text', ...extra });

const object = (name: string, fields: Record<string, unknown>, enable?: Record<string, unknown>): ServiceObject =>
    ({ name, label: name, ...(enable ? { enable } : {}), fields: { name: text('name'), ...fields } } as unknown as ServiceObject);

// The registry serves an object stored as `crm__nf_case` under its short name too.
const CASE = object('crm__nf_case', {});

const SCHEMAS: Record<string, unknown> = {
    nf_case: CASE,
    crm__nf_case: CASE,
    nf_deal: object('nf_deal', {
        account: lookup('account', 'nf_account'),
        owner: { name: 'owner', label: 'Owner', type: 'user' },
        issue: lookup('issue', 'nf_case'),
        issue_full: lookup('issue_full', 'crm__nf_case'),
        hidden: lookup('hidden', 'nf_hidden'),
        beta: lookup('beta', 'nf_beta'),
        stored: lookup('stored', 'sys_metadata'),
        unknown_target: lookup('unknown_target', 'nf_nowhere'),
    }),
    nf_account: object('nf_account', {
        industry: text('industry'),
        address: { name: 'address', label: 'Address', type: 'address' },
        manager: { name: 'manager', label: 'Manager', type: 'user' },
        parent: lookup('parent', 'nf_account'),
        hidden: lookup('hidden', 'nf_hidden'),
    }),
    sys_user: object('sys_user', { image: text('image') }),
    nf_hidden: object('nf_hidden', {}, { apiEnabled: false }),
    nf_beta: object('nf_beta', {}),
    sys_metadata: object('sys_metadata', {}),
};

function makeProtocol() {
    const find = vi.fn(async (_object: string, _options: any) => [{ id: 'd1', name: 'deal' }]);
    const count = vi.fn(async () => 1);
    const registry = {
        getObject: (n: string) => SCHEMAS[n],
        isObjectPackageDisabled: (n: string) => n === 'nf_beta',
    };
    return { p: new ObjectStackProtocolImplementation({ registry, find, count } as any), find, count };
}

const SYSTEM = { isSystem: true };
const MEMBER = { userId: 'nf_member' };

async function refusal(expand: unknown, context: unknown = MEMBER): Promise<any> {
    const { p, find, count } = makeProtocol();
    const err: any = await p.findData({ object: 'nf_deal', query: { expand }, context } as any).catch((e) => e);
    expect(err, 'the read was served').toBeInstanceOf(Error);
    expect(find).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
    return err;
}

async function handed(expand: unknown, context: unknown = MEMBER): Promise<unknown> {
    const { p, find } = makeProtocol();
    await p.findData({ object: 'nf_deal', query: { expand }, context } as any);
    expect(find).toHaveBeenCalledTimes(1);
    return (find.mock.calls[0]![1] as { expand?: unknown }).expand;
}

const verdict = ({ code, status, param, object, field, fields }: any) => ({ code, status, param, object, field, fields });

describe('[#43835] a nested expand projection is refused by name', () => {
    it.each([['a member', MEMBER], ['a system caller', SYSTEM]])('an undeclared name answers 400 naming the path (%s)', async (_who, context) => {
        const err = await refusal({ account: { object: 'nf_account', fields: ['name', 'industri'] } }, context);
        expect(verdict(err)).toEqual({
            code: 'INVALID_FIELD', status: 400, param: 'expand.account.fields', object: 'nf_account', field: 'industri', fields: ['industri'],
        });
        expect(err.message).toContain("'expand.account.fields'");
        expect(err.message).toContain("Did you mean the field 'industry'");
    });

    it('a dotted name through a relationship answers 400 and says to expand one level further', async () => {
        const err = await refusal({ account: { object: 'nf_account', fields: ['name', 'manager.name'] } });
        expect(verdict(err)).toEqual({
            code: 'INVALID_FIELD', status: 400, param: 'expand.account.fields', object: 'nf_account', field: 'manager.name', fields: ['manager.name'],
        });
        expect(err.message).toContain("follows the relationship 'manager'");
        expect(err.message).toContain("expand: { manager: { object: '<target>', fields: ['name'] } }");
        expect(err.message).not.toContain('Every further relation');
    });

    it('a path over several relationships is shown one level at a time, never as another dotted name', async () => {
        const err = await refusal({ account: { object: 'nf_account', fields: ['manager.team.name'] } });
        expect(err.message).toContain("expand: { manager: { object: '<target>', fields: ['team'] } }");
        expect(err.message).toContain('Every further relation');
    });

    it('a dotted name through a relationship to a withheld object does not name that object', async () => {
        const err = await refusal({ account: { object: 'nf_account', fields: ['hidden.name'] } });
        expect(verdict(err)).toMatchObject({ code: 'INVALID_FIELD', status: 400, param: 'expand.account.fields', field: 'hidden.name' });
        expect(err.message).toContain("expand: { hidden: { object: '<target>', fields: ['name'] } }");
        expect(JSON.stringify({ ...err, message: err.message })).not.toContain('nf_hidden');
    });

    it('a dotted name into a value of the related record answers 400 and says to read the whole column', async () => {
        const err = await refusal({ account: { object: 'nf_account', fields: ['address.city'] } });
        expect(verdict(err)).toMatchObject({ code: 'INVALID_FIELD', status: 400, param: 'expand.account.fields', field: 'address.city' });
        expect(err.message).toContain("Name the whole column ('address')");
    });

    it('a name that is unknown and dotted hears that it is unknown, as at the top level', async () => {
        const err = await refusal({ account: { object: 'nf_account', fields: ['manager.name', 'nope.name'] } });
        expect(verdict(err)).toMatchObject({ param: 'expand.account.fields', field: 'nope.name', fields: ['nope.name'] });
    });

    it('a deeper level names its whole path, and a type-fixed target (user) is judged', async () => {
        expect(verdict(await refusal({ account: { object: 'nf_account', expand: { manager: { object: 'sys_user', fields: ['avatar_url'] } } } })))
            .toMatchObject({ code: 'INVALID_FIELD', status: 400, param: 'expand.account.expand.manager.fields', object: 'sys_user', field: 'avatar_url' });
    });

    it('an entry that is no field name keeps the shape refusal, at the nested path', async () => {
        const err = await refusal({ account: { object: 'nf_account', fields: [{ field: 'name' }] } });
        expect(verdict(err)).toMatchObject({ code: 'INVALID_FIELD', status: 400, param: 'expand.account.fields', object: 'nf_account' });
        expect(err.message).toContain('is not a field name');
    });
});

describe('[#43835] what the nested projection still serves', () => {
    it('declared names and the platform columns reach the engine unchanged, at every level', async () => {
        const expand = {
            account: { object: 'nf_account', fields: ['name', 'industry', 'id', 'created_at', 'updated_at'], expand: { manager: { object: 'sys_user', fields: ['name', 'image'] } } },
            owner: { object: 'owner', fields: ['name', 'image'] },
        };
        expect(await handed(expand)).toEqual(expand);
    });

    it('an entry with no projection, or a target whose fields are not known, is not judged', async () => {
        const expand = { account: { object: 'nf_account' }, unknown_target: { object: 'nf_nowhere', fields: ['anything'] } };
        expect(await handed(expand)).toEqual(expand);
    });

    it('a withheld target is not judged: unexposed, of a disabled package, or nested below a served one', async () => {
        for (const context of [MEMBER, SYSTEM]) {
            expect(await handed({
                hidden: { object: 'nf_hidden', fields: ['nope', 'a.b'] },
                beta: { object: 'nf_beta', fields: ['nope'] },
                account: { object: 'nf_account', fields: ['name'], expand: { hidden: { object: 'nf_hidden', fields: ['nope'] } } },
            }, context)).toEqual({ account: { object: 'nf_account', fields: ['name'] } });
        }
    });

    it('a stored-metadata target, which no expansion reads, is not judged', async () => {
        const expand = { stored: { object: 'sys_metadata', fields: ['nope'] } };
        expect(await handed(expand)).toEqual(expand);
    });
});

describe('an expand entry that names another object than its field refers to', () => {
    it.each([
        ['at the first level', { account: { object: 'sys_user', fields: ['name'] } }, 'nf_deal', 'expand.account.object', 'nf_account'],
        ['below it', { account: { object: 'nf_account', expand: { manager: { object: 'nf_account' } } } }, 'nf_account', 'expand.account.expand.manager.object', 'sys_user'],
    ])('answers 400 naming the place and the right object: %s', async (_where, expand, source, param, right) => {
        const err = await refusal(expand);
        expect(verdict(err)).toEqual({ code: 'INVALID_QUERY', status: 400, param, object: source, field: undefined, fields: undefined });
        expect(err.message).toContain(`refers to '${right}'`);
    });

    it.each([
        ['the right one', { account: { object: 'nf_account' } }],
        ['the right one by its full name', { issue: { object: 'crm__nf_case' } }],
        ['the right one by its short name', { issue_full: { object: 'nf_case' } }],
        ['none', { account: { fields: ['name'] } }],
        ['the field itself, as the list form writes it', { account: { object: 'account' } }],
        ['a name that is no object, such as `user` in the documentation', { owner: { object: 'user', fields: ['name'] } }],
        ['an object the door withholds, which is not told', { account: { object: 'nf_hidden' } }],
        ['an object of a disabled package, which is not told', { account: { object: 'nf_beta' } }],
    ])('is served with %s', async (_what, expand) => {
        expect(await handed(expand)).toEqual(expand);
    });

    it('a withheld target is not judged, so its name is not told', async () => {
        expect(await handed({ hidden: { object: 'nf_account' }, account: { object: 'nf_account' } })).toEqual({ account: { object: 'nf_account' } });
    });
});
