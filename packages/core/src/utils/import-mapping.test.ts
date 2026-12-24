// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { applyMappingToRows, assembleFieldKeyedParts, importMappingEntrySources, refuseUnknownMappingTargets, type MappingArtifactLike } from './import-mapping';

const artifact = (fieldMapping: MappingArtifactLike['fieldMapping']): MappingArtifactLike => ({
    name: 'm', targetObject: 'o', fieldMapping,
});

describe('importMappingEntrySources — the row keys one entry reads', () => {
    it.each<[string, MappingArtifactLike['fieldMapping'][number], string[]]>([
        ['no transform', { source: 'A', target: 'a' }, ['A']],
        ['a dotted name is one key', { source: 'A.B', target: 'a' }, ['A.B']],
        ['a list read as its first name', { source: ['A', 'B'], target: 'a', transform: 'map' }, ['A']],
        ['split', { source: 'A', target: ['a', 'b'], transform: 'split' }, ['A']],
        ['join', { source: ['A', 'B'], target: 'a', transform: 'join' }, ['A', 'B']],
        ['join of one', { source: 'A', target: 'a', transform: 'join' }, ['A']],
        ['constant', { source: 'A', target: 'a', transform: 'constant', params: { value: 1 } }, []],
    ])('%s', (_name, entry, read) => {
        expect(importMappingEntrySources(entry)).toEqual(read);
        // The pipeline reads those keys and no other.
        const asked = new Set<string>();
        const row = new Proxy({}, { get: (_t, key) => { asked.add(String(key)); return 'x'; } });
        applyMappingToRows([row], artifact([entry]));
        expect([...asked]).toEqual(read);
    });
});

describe('applyMappingToRows — transform semantics', () => {
    it('none renames; output is a strict projection (unmapped columns drop)', () => {
        const r = applyMappingToRows(
            [{ A: '1', Junk: 'x' }],
            artifact([{ source: 'A', target: 'a', transform: 'none' }]),
        );
        expect(r).toEqual({ ok: true, rows: [{ a: '1' }] });
    });

    it('constant writes params.value regardless of the source cell', () => {
        const r = applyMappingToRows(
            [{ A: 'whatever' }],
            artifact([{ source: 'A', target: 'tier', transform: 'constant', params: { value: 'gold' } }]),
        );
        expect(r).toEqual({ ok: true, rows: [{ tier: 'gold' }] });
    });

    it('map translates known values and passes unknown ones through', () => {
        const r = applyMappingToRows(
            [{ S: 'Open' }, { S: 'Weird' }],
            artifact([{ source: 'S', target: 's', transform: 'map', params: { valueMap: { Open: 'draft' } } }]),
        );
        expect(r).toEqual({ ok: true, rows: [{ s: 'draft' }, { s: 'Weird' }] });
    });

    it('each row gets its own copy of an object or a list the mapping declares, under `constant` and under `valueMap`', () => {
        const declared = () => [
            { source: 'A', target: 'preset', transform: 'constant' as const, params: { value: { steps: [{ n: 1 }] } } },
            { source: 'S', target: 'marks', transform: 'map' as const, params: { valueMap: { x: ['a'] } } },
        ];
        const mapping = artifact(declared());
        const apply = () => {
            const r = applyMappingToRows([{ S: 'x' }, { S: 'x' }], mapping);
            if (!r.ok) throw new Error(r.error);
            return r.rows as any[];
        };
        const [first, second] = apply();
        first.preset.steps[0].n = 9;
        first.marks.push('b');
        expect(second).toEqual({ preset: { steps: [{ n: 1 }] }, marks: ['a'] });
        expect(apply()).toEqual([second, second]);
        expect(mapping.fieldMapping).toEqual(declared());
    });

    it('a value written in code keeps a function and an instance of a class as they are, and a date is copied', () => {
        class Token { constructor(readonly hex: string) {} }
        const value = { token: new Token('ab'), format: () => 'x', at: new Date(0) };
        const r = applyMappingToRows([{ S: 'x' }], artifact([
            { source: 'A', target: 'preset', transform: 'constant', params: { value } },
            { source: 'S', target: 'listed', transform: 'map', params: { valueMap: { x: value } } },
        ]));
        if (!r.ok) throw new Error(r.error);
        for (const taken of [r.rows[0]!.preset, r.rows[0]!.listed] as Array<typeof value>) {
            expect(taken).toEqual(value);
            expect(taken).not.toBe(value);
            expect(taken.token).toBe(value.token);
            expect(taken.format).toBe(value.format);
            expect(taken.at).not.toBe(value.at);
        }
    });

    it('a value map translates only the values it lists; any other cell passes through as it is', () => {
        const cells = ['x', 'constructor', 'toString', '__proto__', 'y'];
        const r = applyMappingToRows(cells.map((S) => ({ S })), artifact([
            { source: 'S', target: 'code', transform: 'map', params: { valueMap: { x: 'listed' } } },
        ]));
        expect(r.ok && r.rows.map((row) => row.code)).toEqual(['listed', 'constructor', 'toString', '__proto__', 'y']);
    });

    it('split fans one column into positional targets (missing parts → undefined)', () => {
        const r = applyMappingToRows(
            [{ Name: 'John Doe' }, { Name: 'Cher' }],
            artifact([{ source: 'Name', target: ['first', 'last'], transform: 'split', params: { separator: ' ' } }]),
        );
        expect(r).toEqual({ ok: true, rows: [{ first: 'John', last: 'Doe' }, { first: 'Cher', last: undefined }] });
    });

    it('join concatenates source columns, skipping empties', () => {
        const r = applyMappingToRows(
            [{ City: 'Berlin', Street: 'Unter den Linden' }, { City: 'Rome', Street: '' }],
            artifact([{ source: ['City', 'Street'], target: 'address', transform: 'join', params: { separator: ', ' } }]),
        );
        expect(r).toEqual({ ok: true, rows: [{ address: 'Berlin, Unter den Linden' }, { address: 'Rome' }] });
    });

    it('lookup copies the raw value through (metaMap resolves it downstream)', () => {
        const r = applyMappingToRows(
            [{ Owner: '张三' }],
            artifact([{ source: 'Owner', target: 'owner', transform: 'lookup' }]),
        );
        expect(r).toEqual({ ok: true, rows: [{ owner: '张三' }] });
    });

    it('trim, uppercase and lowercase rewrite a string cell, the inline entry\'s transforms', () => {
        const r = applyMappingToRows(
            [{ Email: '  Ada@Example.COM ', Country: 'de', Code: ' x1 ' }],
            artifact([
                { source: 'Email', target: 'email', transform: 'lowercase' },
                { source: 'Country', target: 'country', transform: 'uppercase' },
                { source: 'Code', target: 'code', transform: 'trim' },
            ]),
        );
        expect(r).toEqual({ ok: true, rows: [{ email: '  ada@example.com ', country: 'DE', code: 'x1' }] });
    });

    it('a text transform leaves a blank cell blank (a nullValues sentinel is never case-folded) and passes a non-string through', () => {
        const r = applyMappingToRows(
            [{ E: 'N/A' }, { E: '' }, { E: 42 }, {}],
            artifact([{ source: 'E', target: 'e', transform: 'lowercase' }]),
            { nullValues: ['N/A'] },
        );
        expect(r).toEqual({ ok: true, rows: [{ e: 'N/A' }, { e: '' }, { e: 42 }, { e: undefined }] });
    });

    it('rejects an unknown transform loudly', () => {
        const r = applyMappingToRows(
            [{ A: '1' }],
            artifact([{ source: 'A', target: 'a', transform: 'zip' as never }]),
        );
        expect(r).toMatchObject({ ok: false, status: 400, code: 'UNSUPPORTED_TRANSFORM' });
    });
});

describe('applyMappingToRows — a header the import template marked as required (#44464)', () => {
    const rowsOf = (row: Record<string, unknown>, fieldMapping: MappingArtifactLike['fieldMapping']) => {
        const r = applyMappingToRows([row], artifact(fieldMapping));
        if (!r.ok) throw new Error(r.error);
        return r.rows[0];
    };

    it.each<[string, MappingArtifactLike['fieldMapping'][number], Record<string, unknown>]>([
        ['none', { source: 'A', target: 'a' }, { a: 'x y' }],
        ['lookup', { source: 'A', target: 'a', transform: 'lookup' }, { a: 'x y' }],
        ['uppercase', { source: 'A', target: 'a', transform: 'uppercase' }, { a: 'X Y' }],
        ['map', { source: 'A', target: 'a', transform: 'map', params: { valueMap: { 'x y': 'z' } } }, { a: 'z' }],
        ['split', { source: 'A', target: ['a', 'b'], transform: 'split' }, { a: 'x', b: 'y' }],
        ['join', { source: ['A', 'B'], target: 'a', transform: 'join', params: { separator: '-' } }, { a: 'x y-b' }],
    ])('%s reads the marked column when the row has no column of the exact name', (_name, entry, mapped) => {
        expect(rowsOf({ 'A *': 'x y', B: 'b' }, [entry])).toEqual(mapped);
    });

    it('the exact name wins, a blank cell included', () => {
        expect(rowsOf({ A: 'own', 'A *': 'marked' }, [{ source: 'A', target: 'a' }])).toEqual({ a: 'own' });
        expect(rowsOf({ 'A *': 'marked', A: '' }, [{ source: 'A', target: 'a' }])).toEqual({ a: '' });
    });

    it('a source that itself ends in the mark reads its own column, and keeps it from the unmarked source', () => {
        expect(rowsOf({ 'A *': 'x' }, [{ source: 'A *', target: 'a' }])).toEqual({ a: 'x' });
        expect(rowsOf({ 'A *': 'x' }, [{ source: 'A', target: 'a' }, { source: 'A *', target: 'b' }]))
            .toEqual({ a: undefined, b: 'x' });
    });

    it('reads no other spelling: letter case and a star without its space stay the author\'s to match', () => {
        for (const header of ['a *', 'A*', 'A  *', '* A']) {
            expect(rowsOf({ [header]: 'x' }, [{ source: 'A', target: 'a' }]), header).toEqual({ a: undefined });
        }
    });
});

describe('refuseUnknownMappingTargets — the door verdict (#20150)', () => {
    const object = { name: 'o', fields: { a: { type: 'text' }, first: { type: 'text' } } };

    it('refuses a target that names no field with the commit\'s own code and status', () => {
        const r = refuseUnknownMappingTargets(
            artifact([{ source: 'A', target: 'a' }, { source: 'B', target: 'b' }]),
            'o',
            object,
        );
        expect(r).toMatchObject({ ok: false, status: 400, code: 'INVALID_FIELD' });
        expect(r?.error).toContain("Unknown field 'b' on object 'o'");
        expect(r?.error).toContain('fieldMapping[1].target "b"');
    });

    it('names every target that misses, split elements included', () => {
        const r = refuseUnknownMappingTargets(
            artifact([{ source: 'N', target: ['first', 'last'], transform: 'split' }, { source: 'Z', target: 'zz' }]),
            'o',
            object,
        );
        expect(r?.error).toContain('fieldMapping[0].target[1] "last"');
        expect(r?.error).toContain('fieldMapping[1].target "zz"');
    });

    it('passes a mapping whose targets resolve, provisioned columns included', () => {
        expect(refuseUnknownMappingTargets(
            artifact([{ source: 'A', target: 'a' }, { source: 'O', target: 'owner_id' }, { source: 'I', target: 'id' }]),
            'o',
            object,
        )).toBeUndefined();
    });

    it('has no opinion when the object definition did not resolve or declares no fields', () => {
        const bad = artifact([{ source: 'B', target: 'b' }]);
        expect(refuseUnknownMappingTargets(bad, 'o', undefined)).toBeUndefined();
        expect(refuseUnknownMappingTargets(bad, 'o', { name: 'o', fields: {} })).toBeUndefined();
    });
});

// [#20149] A target may name a declared part of a compound field; the parts
// one row maps are assembled into ONE value under the field's key, before the
// engine sees the row. The verdict is the spec's; this pins the assembly rule.
describe('applyMappingToRows — compound-field part assembly (#20149)', () => {
    const contact = {
        name: 'crm_contact',
        fields: {
            full_name: { type: 'text' },
            mailing_address: { type: 'address' },
            billing_address: { type: 'address' },
        },
    };
    const addressFeed = artifact([
        { source: 'Name', target: 'full_name' },
        { source: 'Street', target: 'mailing_address.street' },
        { source: 'City', target: 'mailing_address.city' },
        { source: 'State', target: 'mailing_address.state' },
        { source: 'Zip', target: 'mailing_address.postalCode' },
        { source: 'Country', target: 'mailing_address.country' },
    ]);

    it('assembles the five address columns into one value under the field key — no dotted key survives', () => {
        const r = applyMappingToRows(
            [{ Name: 'Ada', Street: '1 Main St', City: 'Springfield', State: 'IL', Zip: '62701', Country: 'USA' }],
            addressFeed,
            { objectSchema: contact },
        );
        expect(r).toEqual({
            ok: true,
            rows: [{
                full_name: 'Ada',
                mailing_address: { street: '1 Main St', city: 'Springfield', state: 'IL', postalCode: '62701', country: 'USA' },
            }],
        });
        expect(Object.keys((r as { rows: Array<Record<string, unknown>> }).rows[0]).sort()).toEqual(['full_name', 'mailing_address']);
    });

    it('drops a blank part (empty, whitespace, a nullValues token) and trims the rest; an all-blank address stays unset', () => {
        const r = applyMappingToRows(
            [
                { Name: 'Partial', Street: '  2 Side St ', City: 'Shelbyville', State: '', Zip: '   ', Country: 'N/A' },
                { Name: 'Blank', Street: '', City: '', State: '', Zip: '', Country: '' },
            ],
            addressFeed,
            { objectSchema: contact, nullValues: ['N/A'] },
        );
        expect(r).toEqual({
            ok: true,
            rows: [
                { full_name: 'Partial', mailing_address: { street: '2 Side St', city: 'Shelbyville' } },
                { full_name: 'Blank' },
            ],
        });
    });

    it('honours trimWhitespace: false, as a flat text cell does', () => {
        const r = applyMappingToRows(
            [{ Street: '  3 Pad St ' }],
            artifact([{ source: 'Street', target: 'mailing_address.street' }]),
            { objectSchema: contact, trimWhitespace: false },
        );
        expect(r).toEqual({ ok: true, rows: [{ mailing_address: { street: '  3 Pad St ' } }] });
    });

    it('fills parts from every transform — split elements, constant, join, map — and keeps two compound fields apart', () => {
        const r = applyMappingToRows(
            [{ Where: 'Rome / Lazio', Line1: 'Via Roma 1', Line2: 'Int. 3', Kind: 'IT', BillStreet: 'PO Box 9' }],
            artifact([
                { source: 'Where', target: ['mailing_address.city', 'mailing_address.state'], transform: 'split', params: { separator: '/' } },
                { source: 'x', target: 'mailing_address.country', transform: 'constant', params: { value: 'Italy' } },
                { source: ['Line1', 'Line2'], target: 'mailing_address.formatted', transform: 'join', params: { separator: ', ' } },
                { source: 'Kind', target: 'mailing_address.countryCode', transform: 'map', params: { valueMap: { IT: 'IT' } } },
                { source: 'BillStreet', target: 'billing_address.street' },
            ]),
            { objectSchema: contact },
        );
        expect(r).toEqual({
            ok: true,
            rows: [{
                mailing_address: { city: 'Rome', state: 'Lazio', country: 'Italy', formatted: 'Via Roma 1, Int. 3', countryCode: 'IT' },
                billing_address: { street: 'PO Box 9' },
            }],
        });
    });

    it('control: without the object definition no target is read as a part (the door judged nothing either)', () => {
        const r = applyMappingToRows([{ Street: 'x' }], artifact([{ source: 'Street', target: 'mailing_address.street' }]));
        expect(r).toEqual({ ok: true, rows: [{ 'mailing_address.street': 'x' }] });
    });
});

describe('assembleFieldKeyedParts — the parts of a field in rows already keyed by field (#44370)', () => {
    const objectSchema = {
        name: 'contact',
        fields: { full_name: { type: 'text' }, home: { type: 'address' }, work: { type: 'address' } },
    };

    it('gives the row a saved mapping of the same columns gives', () => {
        const rows = [
            { full_name: 'Ada', 'home.street': ' 1 Main St ', 'home.city': 'Springfield', 'work.city': 'Paris' },
            { full_name: 'Bea', 'home.street': '', 'home.city': 'N/A', 'work.city': ' ' },
        ];
        const options = { objectSchema, nullValues: ['N/A'] };
        const targets = Object.keys(rows[0]);
        const mapped = applyMappingToRows(rows, artifact(targets.map((t) => ({ source: t, target: t }))), options);
        const keyed = assembleFieldKeyedParts(rows, options);
        expect(keyed).toMatchObject(mapped);
        expect(keyed.ok && keyed.rows).toEqual([
            { full_name: 'Ada', home: { street: '1 Main St', city: 'Springfield' }, work: { city: 'Paris' } },
            { full_name: 'Bea' },
        ]);
        expect(keyed.ok && Object.fromEntries(keyed.partFields)).toEqual({
            'home.street': 'home', 'home.city': 'home', 'work.city': 'work',
        });
    });

    it('a blank whole field yields to its parts, and a filled one stays beside blank parts', () => {
        expect(assembleFieldKeyedParts([
            { home: '', 'home.city': 'Springfield' }, { home: ' ', 'home.city': '' },
        ], { objectSchema })).toMatchObject({ ok: true, rows: [{ home: { city: 'Springfield' } }, { home: ' ' }] });
        const whole = { street: '2 Side St' };
        expect(assembleFieldKeyedParts([{ home: whole, 'home.city': '' }], { objectSchema }))
            .toMatchObject({ ok: true, rows: [{ home: whole }] });
    });

    it('refuses an import that fills the field whole and by part, in one row or in two, naming both columns', () => {
        const refused = assembleFieldKeyedParts([
            { home: '', 'home.city': 'Springfield' },
            { home: '1 Main St, Paris', 'home.city': '' },
        ], { objectSchema });
        expect(refused).toMatchObject({ ok: false, status: 400, code: 'INVALID_FIELD' });
        expect(!refused.ok && refused.error).toContain("whole, in the column 'home' (row 2), and by part, in the column 'home.city' (row 1)");
        expect(assembleFieldKeyedParts([{ home: { city: 'Paris' }, 'home.city': 'Paris' }], { objectSchema })).toMatchObject({ ok: false });
    });

    it('leaves a dotted key that names no declared part to the write door, and rows without parts untouched', () => {
        const rows = [{ 'home.stret': 'x', 'full_name.first': 'Ada' }];
        const read = assembleFieldKeyedParts(rows, { objectSchema });
        expect(read.ok && read.rows).toBe(rows);
        const parts = [{ 'home.city': 'Paris' }];
        const unresolved = assembleFieldKeyedParts(parts, {});
        expect(unresolved.ok && unresolved.rows).toBe(parts);
    });
});

describe('refuseUnknownMappingTargets — compound-field parts (#20149)', () => {
    const contact = {
        name: 'crm_contact',
        fields: {
            full_name: { type: 'text' },
            mailing_address: { type: 'address' },
            account: { type: 'lookup', reference: 'crm_account' },
        },
    };
    const PARTS = 'street, city, state, postalCode, country, countryCode, formatted';

    it('passes a mapping that names declared parts', () => {
        expect(refuseUnknownMappingTargets(
            artifact([{ source: 'S', target: 'mailing_address.street' }, { source: 'C', target: 'mailing_address.city' }]),
            'crm_contact',
            contact,
        )).toBeUndefined();
    });

    it('refuses an unknown part with the commit\'s code and status, naming the declared parts', () => {
        const r = refuseUnknownMappingTargets(
            artifact([{ source: 'S', target: 'mailing_address.stret' }]),
            'crm_contact',
            contact,
        );
        expect(r).toMatchObject({ ok: false, status: 400, code: 'INVALID_FIELD' });
        expect(r?.error).toContain("Unknown field 'mailing_address.stret' on object 'crm_contact'");
        expect(r?.error).toContain(`fieldMapping[0].target "mailing_address.stret" (the address field "mailing_address" declares the parts ${PARTS})`);
        expect(r?.error).toContain(`or at a declared part of a compound field as field.part (mailing_address: ${PARTS})`);
    });

    it('refuses a dotted path on a field with no parts, and never as a lookup traversal', () => {
        const r = refuseUnknownMappingTargets(
            artifact([{ source: 'F', target: 'full_name.first' }, { source: 'A', target: 'account.name' }]),
            'crm_contact',
            contact,
        );
        expect(r).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
        expect(r?.error).toContain('fieldMapping[0].target "full_name.first" (the text field "full_name" has no parts)');
        expect(r?.error).toContain('(the lookup field "account" has no parts: a dotted target never traverses a reference');
        expect(r?.error).toContain(`mailing_address: ${PARTS}`);
    });

    it('refuses a part of a field the same mapping also writes whole', () => {
        const r = refuseUnknownMappingTargets(
            artifact([{ source: 'J', target: 'mailing_address' }, { source: 'S', target: 'mailing_address.street' }]),
            'crm_contact',
            contact,
        );
        expect(r).toMatchObject({ ok: false, status: 400, code: 'INVALID_FIELD' });
        expect(r?.error).toContain(
            'writes a compound field both whole and by part (fieldMapping[1].target "mailing_address.street", '
            + 'with the whole field at fieldMapping[0].target)',
        );
        expect(r?.error).toContain('refused before any row, on the dry run and the commit alike');
        // A collision-only refusal lists the legal parts too (ruling item 3).
        expect(r?.error).toContain(`or at a declared part of a compound field as field.part (mailing_address: ${PARTS})`);
    });
});
