// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which new `unique` rules the save door asks the driver about, and what it
 * says when rows break one. The booted half (HTTP, a real database, the index
 * afterwards) is `packages/qa/dogfood/test/unique-over-duplicates-47365.dogfood.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { destructiveRefusalFrame, extendedObjectChange, uniqueOverDuplicatesFindings } from './protocol-write-face.js';

type Asked = { name: string; fields: Record<string, unknown>; indexes: unknown[] };
const conflict = (columns: string[], uniqueConflict: unknown) => [{ op: { type: 'create_index', columns }, uniqueConflict }];

/** An engine whose driver answers every drift question with `entries`, and records what it was asked. */
function engineAnswering(entries: unknown[] = conflict(['phone'], { groups: 1, rows: 2, atLeast: false })) {
    const asked: Asked[] = [];
    const engine = {
        getDriverForObject: () => ({ detectManagedDrift: async (objects: Asked[]) => { asked.push(...objects); return entries; } }),
    };
    return { engine, asked };
}
const object = (fields: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ name: 'visitor', fields, ...more });
const PLAIN = object({ phone: { type: 'text' } });
const phone = (unique: unknown) => object({ phone: { type: 'text', unique } });

afterEach(() => { vi.restoreAllMocks(); });

describe('uniqueOverDuplicatesFindings', () => {
    it('asks about the new rule alone, and answers its counts with no value', async () => {
        const { engine, asked } = engineAnswering(conflict(['organization_id', 'phone'], { groups: 3, rows: 7, atLeast: false }));
        const next = object({ phone: { type: 'text', unique: true }, other: { type: 'text' } });
        const findings = await uniqueOverDuplicatesFindings(engine, 'visitor', PLAIN, next);
        expect(asked).toEqual([{ name: 'visitor', fields: { phone: { type: 'text', unique: true } }, indexes: [] }]);
        expect(findings).toEqual([{ code: 'unique_over_duplicates', field: 'phone', message: expect.any(String) }]);
        expect(findings[0]!.message).toContain('3 groups of duplicates (7 rows)');
        expect(findings[0]!.message).toContain("'organization_id' and 'phone'");
    });

    it('says "at least" when the reading stopped at its limit', async () => {
        const { engine } = engineAnswering(conflict(['phone'], { groups: 20, rows: 55, atLeast: true }));
        const [finding] = await uniqueOverDuplicatesFindings(engine, 'visitor', PLAIN, phone('global'));
        expect(finding!.message).toContain('at least 20 groups of duplicates (at least 55 rows)');
    });

    it.each([
        ['a rule that was there already', phone(true), phone(true)],
        ['`true` respelled as `organization`, the scope it means', phone(true), phone('organization')],
        ['a rule taken off', phone(true), phone(false)],
        ['a declared index that was there already', object({}, { indexes: [{ fields: ['a'], unique: 'global' }] }),
            object({}, { indexes: [{ fields: ['b'] }, { name: 'n', fields: ['a'], unique: 'global' }] })],
        ['a computed field, which has no column', PLAIN, object({ phone: { type: 'formula', unique: true } })],
        ['an object whose table another system owns', PLAIN, { ...phone(true), external: { remoteName: 'visitors' } }],
    ])('reads nothing for %s', async (_case, prev, next) => {
        const { engine, asked } = engineAnswering();
        expect(await uniqueOverDuplicatesFindings(engine, 'visitor', prev, next)).toEqual([]);
        expect(asked).toEqual([]);
    });

    it.each([
        ['a wider scope', phone(true), phone('global'), { fields: { phone: { type: 'text', unique: 'global' } }, indexes: [] }],
        ['a changed type beside the new rule', PLAIN, object({ phone: { type: 'email', unique: true } }), { fields: { phone: { type: 'email', unique: true } }, indexes: [] }],
        ['a new field, whose column an earlier definition may have left', object({}), phone(true), { fields: { phone: { type: 'text', unique: true } }, indexes: [] }],
        ['a declared index over other columns', object({}, { indexes: [{ fields: ['a'], unique: 'global' }] }),
            object({}, { indexes: [{ fields: ['a'], unique: 'global' }, { fields: ['a', 'b'], unique: 'global' }] }),
            { fields: {}, indexes: [{ fields: ['a', 'b'], unique: 'global' }] }],
    ])('asks about %s', async (_case, prev, next, rule) => {
        const { engine, asked } = engineAnswering();
        expect(await uniqueOverDuplicatesFindings(engine, 'visitor', prev, next)).toHaveLength(1);
        expect(asked).toEqual([{ name: 'visitor', ...rule }]);
    });

    it('finds nothing where no row conflicts, and on a driver without the reading', async () => {
        expect(await uniqueOverDuplicatesFindings(engineAnswering([]).engine, 'visitor', PLAIN, phone(true))).toEqual([]);
        expect(await uniqueOverDuplicatesFindings({ getDriverForObject: () => ({}) }, 'visitor', PLAIN, phone(true))).toEqual([]);
        expect(await uniqueOverDuplicatesFindings({}, 'visitor', PLAIN, phone(true))).toEqual([]);
    });

    it('a failed read does not stop the save, and is logged', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const engine = { getDriverForObject: () => ({ detectManagedDrift: async () => { throw new Error('no connection'); } }) };
        expect(await uniqueOverDuplicatesFindings(engine, 'visitor', PLAIN, phone(true))).toEqual([]);
        expect(warn).toHaveBeenCalledTimes(1);
    });
});

describe('extendedObjectChange', () => {
    it('is the served object, and it with the extension folded over', async () => {
        const served = object({ phone: { type: 'text' }, kept: { type: 'text', unique: true } }, { indexes: [{ fields: ['kept'] }] });
        const change = extendedObjectChange({ getObject: () => served }, 'visitor', {
            fields: { phone: { unique: true } }, indexes: [{ fields: ['phone', 'kept'], unique: 'global' }],
        });
        expect(change?.prev).toBe(served);
        expect(change?.next.fields).toEqual({ phone: { type: 'text', unique: true }, kept: { type: 'text', unique: true } });
        expect(change?.next.indexes).toHaveLength(2);
        expect(extendedObjectChange({ getObject: () => undefined }, 'visitor', {})).toBeUndefined();
    });
});

describe('destructiveRefusalFrame', () => {
    const unique = { code: 'unique_over_duplicates' };
    const removed = { code: 'field_removed' };
    it('prescribes `?force=true` only when every finding is one it lifts', () => {
        expect(destructiveRefusalFrame([removed], undefined, 'object', 'visitor').remedy).toContain('?force=true');
        for (const issues of [[unique], [unique, removed]]) {
            expect(destructiveRefusalFrame(issues, undefined, 'object', 'visitor').remedy).not.toContain('?force=true');
        }
        expect(destructiveRefusalFrame([unique], undefined, 'object', 'visitor').lead).not.toContain('drop or transform');
    });
});
