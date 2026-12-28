// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored-metadata family's evaluate refusals (the body column, the
 * content-hash columns) hold for a read of ANOTHER object that reaches a family
 * table through a reference field: `storedMetadataRelationEvaluateRefusal`,
 * the one function the generic data door, the in-process reader seam and the
 * automation nodes ask. The sites are the shared walk's
 * (`relationConditionSites`, `@objectstack/core`); the columns a site's
 * condition reads are the family collector's; the refusals are the table's
 * own, naming the table as `object` and the site as `param`.
 *
 * `rest`'s `data-stored-metadata-relation-condition.test.ts` holds the same
 * rule over HTTP on a real engine.
 */

import { describe, expect, it, vi } from 'vitest';
// check:test-source-alias — the protocol's lazy `@objectstack/lint` load is paid at collection, not in a case's window.
import '@objectstack/lint';
import { SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation, storedMetadataRelationEvaluateRefusal } from './protocol.js';

const NOTE = {
    name: 'smr_note',
    fields: {
        title: { name: 'title', type: 'text' },
        metadata: { name: 'metadata', type: 'textarea' },
        item: { name: 'item', type: 'lookup', reference: 'sys_metadata' },
        version: { name: 'version', type: 'lookup', reference: 'sys_metadata_history' },
        folder: { name: 'folder', type: 'lookup', reference: 'smr_folder' },
    },
};
const FOLDER = {
    name: 'smr_folder',
    fields: {
        checksum: { name: 'checksum', type: 'text' },
        note: { name: 'note', type: 'lookup', reference: 'smr_note' },
        parent: { name: 'parent', type: 'master_detail', reference: 'smr_folder' },
    },
};
const SCHEMAS: Record<string, { fields: Record<string, unknown> }> = {
    sys_metadata: SysMetadataObject as never,
    sys_metadata_history: SysMetadataHistoryObject as never,
    smr_note: NOTE,
    smr_folder: FOLDER,
};
const fieldsOf = (object: string) => SCHEMAS[object]?.fields;

/** `n` relationships of `smr_folder.parent` above `leaf`. */
const hops = (n: number, leaf: Record<string, unknown>): Record<string, unknown> => (n === 0 ? leaf : { parent: hops(n - 1, leaf) });

type Refused = { object: string; field: string; param: string };
// [label, object read, query, the refusal or null (not refused)]
const CASES: Array<[string, string, Record<string, unknown>, Refused | null]> = [
    ['the body column beneath a lookup', 'smr_note', { where: { item: { metadata: { $contains: 'z' } } } },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.item' }],
    ['the body column of the history table', 'smr_note', { where: { version: { metadata: 'z' } } },
        { object: 'sys_metadata_history', field: 'metadata', param: 'filter.version' }],
    ['a dotted path into the body', 'smr_note', { where: { item: { 'metadata.config': 'z' } } },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.item' }],
    ['two relationships away', 'smr_folder', { where: { note: { item: { metadata: 'z' } } } },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.note.item' }],
    ['three relationships away, through a master-detail', 'smr_folder', { where: { parent: { note: { item: { metadata: 'z' } } } } },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.parent.note.item' }],
    ['under $and, $or and $not', 'smr_note', { where: { $and: [{ $or: [{ title: 'a' }, { $not: { item: { metadata: 'z' } } }] }] } },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.item' }],
    ['under a combinator beside a scalar column of the related condition', 'smr_note', { where: { item: { type: 'view', $or: [{ name: 'a' }, { metadata: 'z' }] } } },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.item' }],
    ['a cross-field comparand beneath the lookup', 'smr_note', { where: { item: { name: { $ne: { $field: 'metadata' } } } } },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.item' }],
    ['the array form of a filter', 'smr_note', { where: [['item', '=', { metadata: 'z' }]] },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.item' }],
    ['the engine\'s `filter` alias', 'smr_note', { filter: { item: { metadata: 'z' } } },
        { object: 'sys_metadata', field: 'metadata', param: 'filter.item' }],
    ['an aggregation\'s own filter', 'smr_note', { aggregations: [{ function: 'count', alias: 'n' }, { function: 'count', alias: 'm', filter: { item: { metadata: 'z' } } }] },
        { object: 'sys_metadata', field: 'metadata', param: 'aggregations[1].filter.item' }],
    ['an expand entry\'s own filter', 'smr_note', { expand: { item: { object: 'sys_metadata', where: { metadata: 'z' } } } },
        { object: 'sys_metadata', field: 'metadata', param: "expand['item'].filter" }],
    ['an expand entry\'s own sort', 'smr_note', { expand: { item: { object: 'sys_metadata', orderBy: [{ field: 'metadata', order: 'asc' }] } } },
        { object: 'sys_metadata', field: 'metadata', param: "expand['item'].sort" }],
    ['a lookup inside an expand entry\'s filter', 'smr_folder', { expand: { note: { object: 'smr_note', where: { item: { metadata: 'z' } } } } },
        { object: 'sys_metadata', field: 'metadata', param: "expand['note'].filter.item" }],
    ['an expand entry two levels down', 'smr_folder', { expand: { note: { object: 'smr_note', expand: { version: { object: 'sys_metadata_history', where: { metadata: 'z' } } } } } },
        { object: 'sys_metadata_history', field: 'metadata', param: "expand['note'].expand['version'].filter" }],
    ['the content hash beneath a lookup', 'smr_note', { where: { item: { checksum: 'sha256:0' } } },
        { object: 'sys_metadata', field: 'checksum', param: 'filter.item' }],
    ['the parent hash of the history table', 'smr_note', { where: { version: { previous_checksum: 'sha256:0' } } },
        { object: 'sys_metadata_history', field: 'previous_checksum', param: 'filter.version' }],
    ['the change note, which can quote a hash', 'smr_note', { where: { version: { change_note: { $contains: 'sha256' } } } },
        { object: 'sys_metadata_history', field: 'change_note', param: 'filter.version' }],
    ['a sort by a hash in an expand entry', 'smr_note', { expand: { version: { object: 'sys_metadata_history', orderBy: [{ field: 'checksum' }] } } },
        { object: 'sys_metadata_history', field: 'checksum', param: "expand['version'].sort" }],
    // Not refused: the family is reached by its scalar columns, or not reached.
    ['control: a scalar column beneath the lookup', 'smr_note', { where: { item: { type: 'view', name: { $contains: 'a' } } } }, null],
    ['control: scalar columns in an expand entry', 'smr_note', { expand: { item: { object: 'sys_metadata', where: { type: 'view' }, orderBy: [{ field: 'name' }] } } }, null],
    ['control: the reading object\'s own column named like the body column', 'smr_note', { where: { metadata: { $contains: 'z' } }, orderBy: [{ field: 'metadata' }] }, null],
    ['control: a related object\'s own column named like a hash column', 'smr_note', { where: { folder: { checksum: 'x' } } }, null],
    ['control: an id list at the lookup is no condition on the related object', 'smr_note', { where: { item: { $in: ['a', 'b'] } } }, null],
    // The shared walk's rule, and the engine's: a value of `$` keys alone is an operator bag at
    // the lookup, which no driver evaluates (`rest` holds the engine's answer for it).
    ['control: a combinator alone at the lookup is no condition on the related object', 'smr_note', { where: { item: { $or: [{ type: 'view' }, { metadata: 'z' }] } } }, null],
    ['control: a lookup of the stored table itself into another object', 'sys_metadata', { where: { created_by: { metadata: 'z' } } }, null],
    ['control: a key that is no reference field is not followed', 'smr_note', { where: { title: { metadata: 'z' } } }, null],
];

describe('storedMetadataRelationEvaluateRefusal — a stored table reached through a reference field', () => {
    for (const [label, object, query, refused] of CASES) {
        it(label, () => {
            const refusal = storedMetadataRelationEvaluateRefusal(object, query, fieldsOf) as (Error & Refused & { code: string; status: number }) | undefined;
            if (refused === null) {
                expect(refusal).toBeUndefined();
                return;
            }
            expect(refusal).toMatchObject({ code: 'INVALID_FIELD', status: 400, ...refused });
            expect(refusal!.message).toContain(`'${refused.object}' by '${refused.field}' (${refused.param})`);
        });
    }

    it('nothing is refused for a query that is not a record, an object with no field map, or no query position', () => {
        expect(storedMetadataRelationEvaluateRefusal('smr_note', null, fieldsOf)).toBeUndefined();
        expect(storedMetadataRelationEvaluateRefusal('smr_note', [{ item: { metadata: 'z' } }], fieldsOf)).toBeUndefined();
        expect(storedMetadataRelationEvaluateRefusal('unknown_object', { where: { item: { metadata: 'z' } } }, fieldsOf)).toBeUndefined();
        expect(storedMetadataRelationEvaluateRefusal('smr_note', { fields: ['id'] }, fieldsOf)).toBeUndefined();
    });

    it('follows more relationships than the engine answers, and refuses a query past its own depth rather than pass it unjudged', () => {
        const eight = storedMetadataRelationEvaluateRefusal('smr_folder', { where: hops(6, { note: { item: { metadata: 'z' } } }) }, fieldsOf);
        expect(eight).toMatchObject({ code: 'INVALID_FIELD', object: 'sys_metadata', field: 'metadata' });

        // Past the depth: refused whatever lies beneath, a scalar column included.
        for (const leaf of [{ note: { item: { metadata: 'z' } } }, { note: { title: 'a' } }]) {
            const deep = storedMetadataRelationEvaluateRefusal('smr_folder', { where: hops(12, leaf) }, fieldsOf);
            expect(deep).toMatchObject({ code: 'INVALID_QUERY', status: 400 });
            expect((deep as { param?: string }).param).toMatch(/^filter(\.parent)+$/);
        }

        // A self-referential live filter has no end: the same answer, not a pass.
        const cyclic: Record<string, unknown> = { title: 'a' };
        cyclic.folder = { note: cyclic };
        expect(storedMetadataRelationEvaluateRefusal('smr_note', { where: cyclic }, fieldsOf)).toMatchObject({ code: 'INVALID_QUERY', status: 400 });

        // The same for an `expand` tree nested past the depth.
        const nested = (n: number): Record<string, unknown> => ({ parent: n === 0 ? { object: 'smr_folder' } : { object: 'smr_folder', expand: nested(n - 1) } });
        expect(storedMetadataRelationEvaluateRefusal('smr_folder', { expand: nested(3) }, fieldsOf)).toBeUndefined();
        expect(storedMetadataRelationEvaluateRefusal('smr_folder', { expand: nested(12) }, fieldsOf)).toMatchObject({ code: 'INVALID_QUERY', status: 400 });
    });

    it('the body is judged before the hash at one site, and a filter before a sort', () => {
        const both = storedMetadataRelationEvaluateRefusal('smr_note', { where: { item: { checksum: 'x', metadata: 'z' } } }, fieldsOf);
        expect(both).toMatchObject({ field: 'metadata' });
        const entry = storedMetadataRelationEvaluateRefusal(
            'smr_note',
            { expand: { item: { object: 'sys_metadata', where: { checksum: 'x' }, orderBy: [{ field: 'metadata' }] } } },
            fieldsOf,
        );
        expect(entry).toMatchObject({ field: 'metadata', param: "expand['item'].sort" });
    });
});

describe('data door — a read that reaches a stored table through a reference field', () => {
    function makeProtocol() {
        const find = vi.fn(async () => []);
        const aggregate = vi.fn(async () => []);
        const count = vi.fn(async () => 0);
        // `findData` reads through find / count / aggregate only — no `findOne` on this double.
        const engine: any = { registry: { getObject: (n: string) => SCHEMAS[n] }, find, count, aggregate };
        return { p: new ObjectStackProtocolImplementation(engine), find, aggregate, count };
    }

    for (const [label, object, query, refused] of CASES) {
        if (refused === null || 'filter' in query) continue;
        it(`${label}: refused before the engine is asked`, async () => {
            const { p, find, aggregate, count } = makeProtocol();
            const err = await p.findData({ object, query: structuredClone(query) }).then(() => undefined, (e: unknown) => e);
            expect(err).toMatchObject({ code: 'INVALID_FIELD', status: 400, object: refused.object, field: refused.field, param: refused.param });
            expect(find).not.toHaveBeenCalled();
            expect(aggregate).not.toHaveBeenCalled();
            expect(count).not.toHaveBeenCalled();
        });
    }

    it('control: a scalar column of the stored table beneath the lookup reaches the engine', async () => {
        const { p, find } = makeProtocol();
        await p.findData({ object: 'smr_note', query: { where: { item: { type: 'view' } } } });
        await p.findData({ object: 'smr_note', query: { where: { metadata: { $contains: 'z' } } } });
        expect(find).toHaveBeenCalledTimes(2);
    });
});
