// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D4.7] The doors' shared reading of a stored pair row whose body
 * cannot be read (`protocol-unreadable-pair-row.ts`, `unreadable-pair-row-body.ts`):
 * which rows are unreadable, what the reads serve for one, and the closed
 * serving the list read's hydration registers. The doors themselves are
 * pinned over HTTP in `@objectstack/runtime`
 * (`unreadable-pair-row-doors.http.pin.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { extractProtection } from '@objectstack/spec/kernel';
import {
    isUnreadablePairRowItem,
    readStoredPairRowBody,
    serveUnreadablePairRowClosed,
    unreadablePairRowItem,
    unreadablePairRowReason,
} from './protocol-unreadable-pair-row.js';
import { isPairAdjustmentType, storedPairRowDocument, unreadableStoredBodyReason } from './unreadable-pair-row-body.js';
import { SysMetadataRepository } from './sys-metadata-repository.js';

describe('[ADR-0168 D4.7] which stored pair rows are unreadable', () => {
    it('the three stored adjustment shapes, and no other type', () => {
        expect(['object_extension', 'position_extension', 'permission_extension'].map(isPairAdjustmentType)).toEqual([true, true, true]);
        expect(['object', 'picklist_extension', 'permission', undefined].map(isPairAdjustmentType)).toEqual([false, false, false, false]);
    });

    it('a body that does not parse, is not an object, or names no target is unreadable; a body naming its target is read', () => {
        for (const type of ['object_extension', 'position_extension', 'permission_extension']) {
            expect(readStoredPairRowBody(type, '{not json')).toMatchObject({ readable: false, reason: expect.stringContaining('does not parse') });
            expect(readStoredPairRowBody(type, '[1]')).toMatchObject({ readable: false, reason: expect.stringContaining('not an object') });
            expect(readStoredPairRowBody(type, '{"objects":{}}')).toMatchObject({ readable: false, reason: expect.stringContaining('no `extend`') });
            // Schema-refused but addressed: read as stored, the catalog judges it.
            expect(readStoredPairRowBody(type, '{"extend":"x","removeSets":5}')).toEqual({ readable: true, body: { extend: 'x', removeSets: 5 } });
        }
    });

    it('the repository holds a pair row whose bytes do not parse as the unreadable body; any other row still throws', () => {
        const held = storedPairRowDocument('position_extension', { metadata: '{not json' });
        expect(unreadableStoredBodyReason(held)).toContain('does not parse');
        expect(Object.keys(held as object)).toEqual([]);
        expect(readStoredPairRowBody('position_extension', held)).toMatchObject({ readable: false });
        expect(() => storedPairRowDocument('view', { metadata: '{not json' })).toThrow(SyntaxError);
        expect(storedPairRowDocument('position_extension', { metadata: '{"extend":"x"}' })).toEqual({ extend: 'x' });
        expect(unreadableStoredBodyReason({})).toBeUndefined();
    });
});

describe('[ADR-0168 D4.7] one rule for what cannot be read: the reads\' and the repository\'s', () => {
    const PAIR_TYPES = ['object_extension', 'position_extension', 'permission_extension'];
    const BODIES: ReadonlyArray<{ readonly metadata: unknown; readonly readable: boolean }> = [
        { metadata: '{not json', readable: false },
        { metadata: '', readable: false },
        { metadata: 'null', readable: false },
        { metadata: null, readable: false },
        { metadata: '"crm_deal"', readable: false },
        { metadata: '[1]', readable: false },
        { metadata: '{}', readable: false },
        { metadata: '{"sharingModel":"private"}', readable: false },
        { metadata: { sharingModel: 'private' }, readable: false },
        { metadata: '{"extend":""}', readable: false },
        { metadata: '{"extend":5}', readable: false },
        { metadata: '{"extend":"crm_deal","sharingModel":"nonsense"}', readable: true },
        { metadata: { extend: 'crm_deal' }, readable: true },
    ];

    it('agree on every body, for each of the three shapes', () => {
        for (const type of PAIR_TYPES) {
            for (const { metadata, readable } of BODIES) {
                const label = `${type}: ${JSON.stringify(metadata)}`;
                expect(readStoredPairRowBody(type, metadata).readable, label).toBe(readable);
                expect(unreadableStoredBodyReason(storedPairRowDocument(type, { metadata })) === undefined, label).toBe(readable);
            }
        }
    });

    it('an unreadable body is held with no key of its content, and keeps the item lock it declares', () => {
        const metadata = JSON.stringify({ sharingModel: 'public_read_write', fields: { a__c: {} }, _lock: 'no-delete', _lockReason: 'audited' });
        const held = storedPairRowDocument('object_extension', { metadata });
        expect(held).toEqual({ _lock: 'no-delete', _lockReason: 'audited' });
        expect(extractProtection(held).lock).toBe('no-delete');
        expect(extractProtection(storedPairRowDocument('object_extension', { metadata: '{not json' })).lock).toBe('none');
    });
});

/**
 * [#42497] The repository's item for a damaged row, stamped or not. No writer
 * in this repository stores a row with no stamp, so one is a hand edit's.
 */
describe('[ADR-0168 D4.7] the repository\'s item for a damaged row', () => {
    const STAMP = `sha256:${'a'.repeat(64)}`;
    const itemOf = (type: string, metadata: string, checksum: string | null) => new SysMetadataRepository({
        engine: {
            async findOne(table: string, opts: { where: Record<string, unknown> }) {
                assertEngineFindOnePredicate(table, opts);
                return { id: 'r_1', type, name: 'crm_deal', package_id: 'com.example.crm.custom', state: 'active', metadata, checksum };
            },
        } as never,
        orgLabel: 'env',
    }).get({ org: 'env', type, name: 'crm_deal' } as never);

    it('a pair row is the unreadable body under its stamp, or with no stamp under a version of its own bytes', async () => {
        for (const type of ['object_extension', 'position_extension', 'permission_extension']) {
            for (const bytes of ['{not json', '{"sharingModel":"private"}', '[1]']) {
                const stamped = await itemOf(type, bytes, STAMP);
                expect(unreadableStoredBodyReason(stamped?.body), `${type} ${bytes}`).toBeTruthy();
                expect(stamped?.hash).toBe(STAMP);
                const unstamped = await itemOf(type, bytes, null);
                expect(unreadableStoredBodyReason(unstamped?.body), `${type} ${bytes}`).toBeTruthy();
                expect(unstamped?.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
                expect((await itemOf(type, bytes, null))?.hash).toBe(unstamped?.hash);
                expect((await itemOf(type, `${bytes} `, null))?.hash).not.toBe(unstamped?.hash);
            }
        }
    });

    it('control: a row of any other type whose bytes do not parse throws, stamped or not', async () => {
        for (const type of ['view', 'object', 'permission', 'picklist_extension']) {
            for (const checksum of [STAMP, null]) {
                await expect(itemOf(type, '{not json', checksum), `${type} ${checksum}`).rejects.toThrow(SyntaxError);
            }
        }
    });
});

describe('[ADR-0168 D4.7] the field and tab names of an unreadable permission_extension body', () => {
    const read = (type: string, body: string) => readStoredPairRowBody(type, body) as { names?: unknown };

    it('are each read only when their key is present and is a record, and of that type only', () => {
        expect(read('permission_extension', '{"fields":{"a.b":{}}}').names).toEqual({ fields: ['a.b'] });
        expect(read('permission_extension', '{"tabPermissions":{"t":"hidden"}}').names).toEqual({ tabs: ['t'] });
        expect(read('permission_extension', '{"fields":{},"tabPermissions":{"t":1}}').names).toEqual({ fields: [], tabs: ['t'] });
        for (const body of ['{"fields":["a.b"],"tabPermissions":["t"]}', '{"fields":null,"tabPermissions":null}', '{"objects":{}}', '[1]', '{not json']) {
            expect(read('permission_extension', body), body).not.toHaveProperty('names');
        }
        expect(read('position_extension', '{"fields":{"a.b":{}},"tabPermissions":{"t":"hidden"}}')).not.toHaveProperty('names');
    });
});

describe('[ADR-0168 D4.7] what the reads serve for an unreadable pair row', () => {
    it('the target and a verdict naming it unreadable and its repair door; nothing of the body', () => {
        const item = unreadablePairRowItem('position_extension', 'crm_rep', 'com.example.crm.custom', 'its body does not parse (x)');
        expect(Object.keys(item)).toEqual(['extend', '_diagnostics']);
        expect(item.extend).toBe('crm_rep');
        const diagnostics = item._diagnostics as { valid: boolean; errors: Array<{ code: string; message: string }> };
        expect(diagnostics.valid).toBe(false);
        expect(diagnostics.errors[0]!.code).toBe('unreadable_body');
        expect(diagnostics.errors[0]!.message).toContain('Setup → Positions');
        expect(isUnreadablePairRowItem(item)).toBe(true);
        expect(unreadablePairRowReason(item)).toBe('its body does not parse (x)');
        expect(isUnreadablePairRowItem({ ...item })).toBe(false);
    });
});

describe('[ADR-0168 D4.7] the read-side hydration serves the row closed, as the boot does', () => {
    it('each type registers its closed stand-in, never the app\'s value', () => {
        const items: Array<{ type: string; item: Record<string, unknown>; packageId?: string }> = [];
        const contributions: Array<{ ext: Record<string, unknown>; packageId: string }> = [];
        const registry = {
            registerObjectExtension: (ext: Record<string, unknown>, packageId: string) => { contributions.push({ ext, packageId }); return String(ext.extend); },
            registerItem: (type: string, item: Record<string, unknown>, _key: string, packageId?: string) => { items.push({ type, item, packageId }); },
            listItems: () => [],
            unregisterItem: () => undefined,
        };
        const pair = 'com.example.crm.custom';
        expect(serveUnreadablePairRowClosed(registry as never, 'object_extension', 'crm_deal', pair, 'r')).toBe(true);
        expect(contributions[0]!.ext).toMatchObject({ extend: 'crm_deal', sharingModel: '(the stored row cannot be read)' });
        expect(serveUnreadablePairRowClosed(registry as never, 'position_extension', 'crm_rep', pair, 'r')).toBe(true);
        expect(serveUnreadablePairRowClosed(registry as never, 'permission_extension', 'crm_seller', pair, 'r')).toBe(true);
        expect(items.map((i) => [i.type, i.item.name, i.item._unreadableBody, i.packageId])).toEqual([
            ['position_extension', 'crm_rep', true, pair],
            ['permission_extension', 'crm_seller', true, pair],
        ]);
        expect(serveUnreadablePairRowClosed(undefined, 'permission_extension', 'crm_seller', pair, 'r')).toBe(false);
    });
});
