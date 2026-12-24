// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A check is judged on the row an import writes: the row the import builds
// carries every value as its own column, so a column the input names reaches
// the write door as a column (named, never silent) and no value enters the row
// except as one the row owns.

import { describe, it, expect } from 'vitest';
import { applyMappingToRows, assembleFieldKeyedParts, type MappingArtifactLike } from './import-mapping';
import { coerceRow, defineOwnColumn } from './import-coerce';

const artifact = (fieldMapping: MappingArtifactLike['fieldMapping']): MappingArtifactLike => ({
    name: 'm', object: 'o', fieldMapping,
});

const SHADOW = '__proto__';
const carried = () => ({ owner_id: 'victim', secret: 'shadow' });

/** The columns a check sees reading the row, and whether any readable column is not the row's own. */
const seen = (row: Record<string, unknown>) => ({
    own: Object.keys(row).sort(),
    ownerThroughChain: (row as { owner_id?: unknown }).owner_id,
    prototypeCarriesData: (() => {
        let p: unknown = Object.getPrototypeOf(row);
        while (p !== null && p !== Object.prototype) { if (Object.keys(p as object).length > 0) return true; p = Object.getPrototypeOf(p as object); }
        return false;
    })(),
});

describe('an import builds each row from its own columns (a check is judged on the row that is written)', () => {
    it('defineOwnColumn places a reserved name as the row\'s own column', () => {
        const row: Record<string, unknown> = {};
        defineOwnColumn(row, SHADOW, carried());
        expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
        expect(Object.keys(row)).toEqual([SHADOW]);
        expect((row as { owner_id?: unknown }).owner_id).toBeUndefined();
    });

    it('a saved mapping keeps a reserved-name source as a column of the result', () => {
        const r = applyMappingToRows(
            [{ [SHADOW]: carried(), code: 'a' } as Record<string, unknown>],
            artifact([
                { source: 'code', target: 'code', transform: 'none' },
                { source: SHADOW, target: SHADOW, transform: 'none' },
            ]),
        );
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const row = r.rows[0] as Record<string, unknown>;
        expect(seen(row)).toEqual({ own: [SHADOW, 'code'].sort(), ownerThroughChain: undefined, prototypeCarriesData: false });
    });

    it('a field-keyed import (no saved mapping) keeps a reserved-name key as a column', () => {
        const r = assembleFieldKeyedParts(
            [{ [SHADOW]: carried(), code: 'a' } as Record<string, unknown>],
            { objectSchema: { fields: { code: { type: 'text' } } } },
        );
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const row = r.rows[0] as Record<string, unknown>;
        expect(seen(row)).toEqual({ own: [SHADOW, 'code'].sort(), ownerThroughChain: undefined, prototypeCarriesData: false });
    });

    it('coerceRow builds a row whose reserved-name cell is its own column, with no metadata for it', async () => {
        const row = (await coerceRow({ [SHADOW]: carried(), code: 'a' } as Record<string, unknown>, new Map(), {} as never)).data;
        expect(seen(row)).toEqual({ own: [SHADOW, 'code'].sort(), ownerThroughChain: undefined, prototypeCarriesData: false });
    });

    it('a nested reserved-name key stays a key of the nested value, which the row carries as data', async () => {
        const nested = { profile: { [SHADOW]: carried(), label: 'x' } };
        const row = (await coerceRow(nested as Record<string, unknown>, new Map(), {} as never)).data;
        // The nested value is carried as it is: the row's own `profile` column
        // holds the object the cell named, untouched (its own nested key and all).
        expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
        expect(row.profile).toBe(nested.profile);
    });
});
