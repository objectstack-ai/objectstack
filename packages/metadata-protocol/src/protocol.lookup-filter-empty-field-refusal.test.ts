// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `lookupFilters` entry with a blank `field` left the record picker answering
 * 400 for every user. The object save door refuses it (`422 INVALID_METADATA`
 * at the entry) and stores nothing. A row stored before the refusal is not
 * lost (ADR-0087, stored rows: writes stay gated, reads diagnose, never drop):
 * the boot registers it as stored and the read serves it, badged invalid.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { ObjectStackProtocolImplementation } from './protocol.js';

const TEST_PKG = 'test_pkg';

afterEach(() => { vi.restoreAllMocks(); });

/** One `where` value as the store reads it: `{ $in: [...] }` or equality. */
const valueMatches = (actual: unknown, want: any): boolean =>
    want !== null && typeof want === 'object' && Array.isArray(want.$in) ? want.$in.includes(actual) : (actual ?? null) === (want ?? null);
function matches(row: Record<string, unknown>, where: Record<string, unknown> = {}): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k.startsWith('$')) throw new Error(`this stub engine implements no ${k}`);
        if (v !== undefined && !valueMatches(row[k], v)) return false;
    }
    return true;
}

function makeProtocol(stored: Array<Record<string, unknown>> = []) {
    const rows = [...stored];
    const registered: any[] = [];
    let nextId = 0;
    const engine: any = {
        async findOne(object: string, query?: EngineFindOneQueryInput) {
            assertEngineFindOnePredicate(object, query);
            return object === 'sys_metadata' ? rows.find((r) => matches(r, (query as any)?.where)) ?? null : null;
        },
        async find(object: string, query?: any) {
            const found = object === 'sys_metadata' ? rows.filter((r) => matches(r, query?.where)) : [];
            return typeof query?.limit === 'number' ? found.slice(0, query.limit) : found;
        },
        async insert(object: string, data: Record<string, unknown>) {
            nextId += 1;
            if (object === 'sys_metadata') rows.push(data);
            return { id: `r_${nextId}` };
        },
        async update(_t: string, data: Record<string, unknown>, opts?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, opts);
            return { id: null };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            listItems: () => [],
            isPackageDisabled: () => false,
            registerItem: () => {},
            registerObject: (body: any) => { registered.push(body); },
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    const protocol: any = new ObjectStackProtocolImplementation(engine, () => new Map());
    return { protocol, rows, registered };
}

async function rejection(promise: Promise<unknown>): Promise<any> {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error('expected the save to be rejected, but it resolved');
}

const dealFilteredBy = (field: string) => ({
    name: 'crm_deal',
    label: 'Deal',
    sharingModel: 'private',
    fields: {
        name: { type: 'text', label: 'Name' },
        account: { type: 'lookup', label: 'Account', reference: 'crm_account', lookupFilters: [{ field, operator: 'eq', value: '' }] },
    },
});
const PATH = 'fields.account.lookupFilters.0.field';

describe('the save door refuses a lookup filter with a blank field', () => {
    it.each([['publish', ''], ['draft', ''], ['publish', '  ']] as const)('a %s save of %j answers 422 INVALID_METADATA at the entry, and nothing is stored', async (mode, field) => {
        const { protocol, rows } = makeProtocol();

        const err = await rejection(protocol.saveMetaItem({ type: 'object', name: 'crm_deal', packageId: TEST_PKG, mode, item: dealFilteredBy(field) }));

        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(err.issues.map((i: any) => i.path)).toEqual([PATH]);
        expect(rows).toEqual([]);
    });

    it('control: the same object with a named field saves', async () => {
        const { protocol, rows } = makeProtocol();

        const result = await protocol.saveMetaItem({ type: 'object', name: 'crm_deal', packageId: TEST_PKG, item: dealFilteredBy('name') });

        expect(result.success).toBe(true);
        expect(rows).toHaveLength(1);
    });
});

describe('an object stored with such a filter before the refusal is not lost', () => {
    const storedRow = () => ({
        id: 'r_stored', type: 'object', name: 'crm_deal', organization_id: null, package_id: null, state: 'active',
        metadata: JSON.stringify(dealFilteredBy('')),
    });

    it('the boot registers it with every field, the entry as stored, and names the path in its log', async () => {
        const { protocol, registered } = makeProtocol([storedRow()]);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        const result = await protocol.loadMetaFromDb();

        expect(result).toMatchObject({ loaded: 1, errors: 0, invalid: 1 });
        const deal = registered.find((o) => o.name === 'crm_deal');
        expect(Object.keys(deal.fields)).toEqual(expect.arrayContaining(['name', 'account']));
        expect(deal.fields.account.lookupFilters).toEqual([{ field: '', operator: 'eq', value: '' }]);
        const lines = warn.mock.calls.map((c) => c.map(String).join(' ')).filter((l) => l.includes('[metadata_spec_invalid]'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(PATH);
    });

    it('the read serves it, badged invalid at the entry', async () => {
        const { protocol } = makeProtocol([storedRow()]);

        const { item } = await protocol.getMetaItem({ type: 'object', name: 'crm_deal' });

        expect(item.fields.account.lookupFilters).toEqual([{ field: '', operator: 'eq', value: '' }]);
        expect(item._diagnostics.valid).toBe(false);
        expect(item._diagnostics.errors.map((e: any) => e.path)).toEqual([PATH]);
    });
});
