// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46735 — the author saved an object as a draft and publishes a list view or a
 * page on it. The publish is refused, and the refusal says what is true: the
 * object is not PUBLISHED, and a draft does not count. It used to say that no
 * "saved object" has the name, about an object the store held.
 *
 * Every refusal here comes before the first write, so the double only reads.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';

type AnyRec = Record<string, any>;

const DRAFTED = 'crm_quote';
const object = (name: string) => ({
    name, label: name, sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } },
});
const view = {
    name: 'crm_quote.all', object: DRAFTED, viewKind: 'list', label: 'All', type: 'grid',
    data: { provider: 'object', object: DRAFTED }, columns: [{ field: 'title' }],
};
const page = {
    name: 'crm_board', label: 'Board', type: 'app',
    regions: [{ name: 'main', components: [{ type: 'object-grid', properties: { objectName: DRAFTED, columns: ['title'] } }] }],
};

/** A store holding `object` as a draft or as live, and a loose draft of the item that is published. */
function makeProtocol(type: string, item: AnyRec, objectState: 'draft' | 'active') {
    const row = (t: string, body: AnyRec, state: string) => ({
        id: `${t}_${body.name}`, type: t, name: body.name, organization_id: null, package_id: null, state, metadata: JSON.stringify(body),
    });
    const stored: AnyRec[] = [row('object', object(DRAFTED), objectState), row(type, item, 'draft')];
    const matches = (r: AnyRec, where: AnyRec): boolean => {
        for (const [key, want] of Object.entries(where)) {
            if (key === '$or') {
                if (!want.some((w: AnyRec) => matches(r, w))) return false;
                continue;
            }
            if (key.startsWith('$')) throw new Error(`this double does not implement ${key}`);
            if (want === undefined) continue;
            if (Array.isArray(want?.$in) ? !want.$in.includes(r[key]) : r[key] !== want) return false;
        }
        return true;
    };
    const read = (table: string, where: AnyRec = {}) => (table === 'sys_metadata' ? stored.filter((r) => matches(r, where)) : []);
    const engine: AnyRec = {
        find: async (table: string, opts: AnyRec) => read(table, opts?.where),
        findOne: async (table: string, opts: AnyRec) => {
            assertEngineFindOnePredicate(table, opts as never);
            return read(table, opts.where)[0] ?? null;
        },
        registry: {
            listItems: (t: string) => (t === 'object' ? [{ ...object('crm_account'), _packageId: 'com.acme.crm' }] : []),
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: () => undefined,
            getAllPackages: () => [],
        },
    };
    return new ObjectStackProtocolImplementation(engine as never, () => new Map(), 'env_test') as any;
}

describe('publishing what is bound to an object that is still a draft (#46735)', () => {
    it.each([
        ['view', view, 'list-view-object-unknown'],
        ['page', page, 'page-object-unknown'],
    ])('a %s is refused, and the refusal does not deny the draft', async (type, item, rule) => {
        const err = await makeProtocol(type, item, 'draft').publishMetaItem({ type, name: item.name }).catch((e: unknown) => e);

        expect({ code: err?.code, status: err?.status }, String(err?.stack)).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: AnyRec) => i.rule)).toEqual([rule]);
        expect(err.issues[0].message).toContain(`"${DRAFTED}", which is not a published object of this deployment`);
        expect(err.issues[0].message).toContain('a draft does not count');
        expect(`${err.issues[0].message} ${err.issues[0].hint}`).not.toMatch(/exists nowhere|saved object|save the object/);
    });

    it.each([['view', view], ['page', page]])('CONTROL: once the object is published the gate has nothing to say about the %s', async (type, item) => {
        const err = await makeProtocol(type, item, 'active').publishMetaItem({ type, name: item.name }).catch((e: unknown) => e);
        // The double has no write half, so the publish ends past the gate.
        expect(err?.code).not.toBe('INVALID_METADATA');
        expect(err?.issues).toBeUndefined();
    });
});
