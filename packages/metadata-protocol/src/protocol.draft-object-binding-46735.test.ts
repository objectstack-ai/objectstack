// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46735 — the author saved an object as a draft and publishes a list view, a
 * form or a page on it. The publish is refused, and the refusal says what is true: the
 * object is not PUBLISHED, and a draft does not count. It used to say that no
 * "saved object" has the name, about an object the store held.
 *
 * #47982 — the same inside one package: the page or the list view is refused
 * because the package's own object is still a draft, and the refusal says to
 * publish the object, not to declare a dependency on the package it is in.
 * #48266 — so are a flow and a dataset.
 *
 * #47977 — a form is refused as both are. No reference rule ran on a form
 * write, so a form on an object that is not there was published.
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
const flow = {
    name: 'crm_quote_created', label: 'Quote created', type: 'record_change', status: 'active',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: DRAFTED, triggerType: 'record-after-create' } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
};
const dataset = {
    name: 'crm_quotes', label: 'Quotes', object: DRAFTED,
    dimensions: [{ name: 'title', label: 'Title', field: 'title', type: 'string' }],
    measures: [{ name: 'quotes', label: 'Quotes', aggregate: 'count' }],
};

const form = { name: 'crm_quote.web', label: 'Quote', object: DRAFTED, type: 'simple', sections: [{ name: 'main', label: 'Main', fields: ['title'] }] };

const CRM = 'com.acme.crm';
const BILLING = 'com.acme.billing';

/**
 * A store holding `object` as a draft or as live, and a draft of the item that is published.
 * Both are loose, unless `owners` names the packages they are in.
 */
function makeProtocol(type: string, item: AnyRec, objectState: 'draft' | 'active', owners: { object?: string; item?: string } = {}, registry: AnyRec = {}) {
    const row = (t: string, body: AnyRec, state: string, owner: string | undefined) => ({
        id: `${t}_${body.name}`, type: t, name: body.name, organization_id: null, package_id: owner ?? null, state, metadata: JSON.stringify(body),
    });
    const stored: AnyRec[] = [row('object', object(DRAFTED), objectState, owners.object), row(type, item, 'draft', owners.item)];
    const packages = owners.item === undefined ? [] : [CRM, BILLING].map((id) => ({ manifest: { id, name: id, version: '1.0.0' } }));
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
            listItems: (t: string) => (t === 'object' ? [{ ...object('crm_account'), _packageId: CRM }] : []),
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: (id: string) => packages.find((p) => p.manifest.id === id),
            getAllPackages: () => packages,
            ...registry,
        },
    };
    return new ObjectStackProtocolImplementation(engine as never, () => new Map(), 'env_test') as any;
}

describe('publishing what is bound to an object that is still a draft (#46735)', () => {
    it.each([
        ['view', view, 'list-view-object-unknown'],
        ['form', form, 'form-object-unknown'],
        ['page', page, 'page-object-unknown'],
    ])('a %s is refused, and the refusal does not deny the draft', async (type, item, rule) => {
        const err = await makeProtocol(type, item, 'draft').publishMetaItem({ type, name: item.name }).catch((e: unknown) => e);

        expect({ code: err?.code, status: err?.status }, String(err?.stack)).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: AnyRec) => i.rule)).toEqual([rule]);
        expect(err.issues[0].message).toContain(`"${DRAFTED}", which is not a published object of this deployment`);
        expect(err.issues[0].message).toContain('a draft does not count');
        expect(`${err.issues[0].message} ${err.issues[0].hint}`).not.toMatch(/exists nowhere|saved object|save the object/);
    });

    it.each([['view', view], ['form', form], ['page', page]])('CONTROL: once the object is published the gate has nothing to say about the %s', async (type, item) => {
        const err = await makeProtocol(type, item, 'active').publishMetaItem({ type, name: item.name }).catch((e: unknown) => e);
        // The double has no write half, so the publish ends past the gate.
        expect(err?.code).not.toBe('INVALID_METADATA');
        expect(err?.issues).toBeUndefined();
    });
});

describe('publishing what is bound to an object that is still a draft of the same package (#47982, #48266)', () => {
    const publish = async (type: string, item: AnyRec, objectState: 'draft' | 'active', owner: string) =>
        makeProtocol(type, item, objectState, { object: owner, item: CRM })
            .publishMetaItem({ type, name: item.name, packageId: CRM }).catch((e: unknown) => e);

    it.each([
        ['view', view, 'list-view-object-outside-closure'],
        ['form', form, 'form-object-outside-closure'],
        ['page', page, 'page-object-outside-closure'],
        ['flow', flow, 'flow-trigger-unknown-object'],
        ['dataset', dataset, 'object-reference-unknown'],
    ])('a %s is refused, and told to publish the object first', async (type, item, rule) => {
        const err = await publish(type, item, 'draft', CRM);

        expect({ code: err?.code, status: err?.status }, String(err?.stack)).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: AnyRec) => i.rule)).toEqual([rule]);
        const { message, hint } = err.issues[0];
        // A flow's sentence quotes the object name with single quotes.
        expect(message.replaceAll(`'${DRAFTED}'`, `"${DRAFTED}"`)).toContain(`"${DRAFTED}", which is not published yet: it is a draft of package "${CRM}", and a draft does not count`);
        expect(hint).toContain(`Publish the object "${DRAFTED}" before the ${type} or together with it`);
        expect(`${message} ${hint}`).not.toMatch(/outside|[Dd]eclare|inert at runtime/);
    });

    it.each([
        ['view', view, 'list-view-object-outside-closure'],
        ['form', form, 'form-object-outside-closure'],
        ['page', page, 'page-object-outside-closure'],
        ['flow', flow, 'flow-trigger-unknown-object'],
        ['dataset', dataset, 'object-reference-unknown'],
    ])('CONTROL: a %s on a draft of another package is still told to declare the dependency', async (type, item, rule) => {
        const err = await publish(type, item, 'draft', BILLING);

        expect(err.issues.map((i: AnyRec) => i.rule), String(err?.stack)).toEqual([rule]);
        expect(err.issues[0].message).toMatch(/outside (package|the closure of)|resolves to no object/);
        expect(err.issues[0].message).not.toContain('draft');
        expect(err.issues[0].hint).toContain('Declare a dependency on the package that defines');
    });

    it('the second judging never lets the write through, nor mixes in the fields a disabled package redeclares', async () => {
        // `crm_account.title` is not sortable as served, and is by the definition of a package that is off.
        const title = (sortable: boolean) => ({ title: { type: 'text', label: 'Title', sortable } });
        const account = { ...object('crm_account'), fields: title(false), _packageId: CRM };
        const registry = {
            listItems: (t: string) => (t === 'object' ? [account] : []),
            getWithheldExtensionFields: (name: string) => (name === 'crm_account' ? { grade: { type: 'text' } } : {}),
            foldObjectExtendersOnto: (_name: string, base: AnyRec) => ({ ...base, fields: title(true) }),
        };
        const accounts = { type: 'object-grid', properties: { objectName: 'crm_account', columns: ['title'], sort: [{ field: 'title', order: 'asc' }] } };
        const publishBoard = (components: AnyRec[]) => {
            const board = { ...page, regions: [{ name: 'main', components }] };
            return makeProtocol('page', board, 'draft', { object: CRM, item: CRM }, registry)
                .publishMetaItem({ type: 'page', name: board.name, packageId: CRM }).catch((e: unknown) => e);
        };

        // CONTROL: alone, the sort is right by the package that is off, so the page is not refused.
        expect((await publishBoard([accounts]))?.issues).toBeUndefined();

        const err = await publishBoard([...page.regions[0]!.components, accounts]);
        expect({ code: err?.code, status: err?.status }, String(err?.stack)).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: AnyRec) => i.rule).sort()).toEqual(['page-object-outside-closure', 'sort-field-unsortable']);
        expect(JSON.stringify(err.issues)).toContain('Publish the object');
    });

    it.each([['view', view], ['form', form], ['page', page], ['flow', flow], ['dataset', dataset]])('CONTROL: once the object is published the gate has nothing to say about the %s', async (type, item) => {
        const err = await publish(type, item, 'active', CRM);
        expect(err?.code).not.toBe('INVALID_METADATA');
        expect(err?.issues).toBeUndefined();
    });
});
