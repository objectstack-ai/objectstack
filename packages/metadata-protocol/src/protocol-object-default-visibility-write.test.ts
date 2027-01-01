// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1] The Setup default-visibility write's change note: every
 * write carries it, the pending draft's and the published row's (a create and
 * a deletion included), since each leaves a history row. The note on the
 * stored history row, through the real door and store, is pinned in
 * `packages/runtime/src/domains/object-default-visibility.test.ts`.
 */

// The write reaches the delete door, whose diagnostics load `@objectstack/lint`
// on first call: paid here, at collection, never inside a case's window.
import '@objectstack/lint';
import { describe, expect, it } from 'vitest';
import { writeObjectDefaultVisibility, type ObjectDefaultVisibilityWriteHost } from './protocol-object-default-visibility-write.js';

const PAIR = 'com.acme.crm.custom';
const NOTE = 'support reads every case';

type Row = { state: 'active' | 'draft'; metadata: Record<string, unknown> };

/** A host holding `rows` that records every save and delete request it is handed. */
function hostWith(rows: Row[]) {
    const saves: Array<Record<string, unknown>> = [];
    const deletes: Array<Record<string, unknown>> = [];
    const host = {
        findEnvironmentRows: async () => rows,
        getMetaItem: async (req: { state?: string }) => ({ version: req.state === 'draft' ? 'v-draft' : 'v-served' }),
        readMetaItem: async () => ({ version: 'v-active' }),
        saveMetaItem: async (req: Record<string, unknown>) => { saves.push(req); return { success: true }; },
        deleteMetaItemUnaudited: async (req: Record<string, unknown>) => { deletes.push(req); return { success: true }; },
        recordMetadataAudit: async () => undefined,
    } as unknown as ObjectDefaultVisibilityWriteHost;
    return { host, saves, deletes };
}

describe('[ADR-0168 D3.1] writeObjectDefaultVisibility carries the change note', () => {
    it('the published write and the draft write: the note on both', async () => {
        const { host, saves } = hostWith([
            { state: 'active', metadata: { extend: 'crm_case', sharingModel: 'private', label: 'Case' } },
            { state: 'draft', metadata: { extend: 'crm_case', sharingModel: 'private', label: 'Case' } },
        ]);
        await writeObjectDefaultVisibility.call(host, { object: 'crm_case', packageId: PAIR, sharingModel: 'public_read', message: NOTE });
        expect(saves.map((s) => [s.mode, s.message])).toEqual([['draft', NOTE], ['publish', NOTE]]);
        // [#44842] Each pinned to its own row; the published one's version is the store's, not the served read's.
        expect(saves.map((s) => s.parentVersion)).toEqual(['v-draft', 'v-active']);
    });

    // A pending draft may lack a live field its author dropped and confirmed:
    // carried over, it is not asked about again, and the value is written.
    it('the carried-over draft is saved with `force`, the published row without it', async () => {
        const { host, saves } = hostWith([
            { state: 'active', metadata: { extend: 'crm_case', sharingModel: 'private', fields: { tier__c: { type: 'text' } } } },
            { state: 'draft', metadata: { extend: 'crm_case', sharingModel: 'private', fields: {} } },
        ]);
        await writeObjectDefaultVisibility.call(host, { object: 'crm_case', packageId: PAIR, sharingModel: 'public_read' });
        expect(saves.map((s) => [s.mode, s.force])).toEqual([['draft', true], ['publish', undefined]]);
        // Both bodies are their author's: neither is asked about its unique rules.
        expect(saves.map((s) => s.carriesDefinitionOver)).toEqual([true, true]);
    });

    it('a create (no published row) carries the note', async () => {
        const { host, saves } = hostWith([]);
        await writeObjectDefaultVisibility.call(host, { object: 'crm_case', packageId: PAIR, sharingModel: 'public_read', message: NOTE });
        expect(saves.map((s) => [s.mode, s.parentVersion, s.message])).toEqual([['publish', null, NOTE]]);
    });

    it('a deletion (the row left with nothing but its target) carries the note', async () => {
        const { host, saves, deletes } = hostWith([{ state: 'active', metadata: { extend: 'crm_case', sharingModel: 'public_read' } }]);
        await writeObjectDefaultVisibility.call(host, { object: 'crm_case', packageId: PAIR, sharingModel: null, message: NOTE });
        expect(saves).toEqual([]);
        expect(deletes.map((d) => [d.state, d.message])).toEqual([['active', NOTE]]);
    });

    it('no note sent: no write carries a message key', async () => {
        const { host, saves } = hostWith([
            { state: 'active', metadata: { extend: 'crm_case', sharingModel: 'private', label: 'Case' } },
            { state: 'draft', metadata: { extend: 'crm_case', sharingModel: 'private', label: 'Case' } },
        ]);
        await writeObjectDefaultVisibility.call(host, { object: 'crm_case', packageId: PAIR, sharingModel: 'public_read' });
        expect(saves.map((s) => s.mode)).toEqual(['draft', 'publish']);
        for (const save of saves) expect(Object.keys(save)).not.toContain('message');
    });
});

describe('[ADR-0168 D3] writeObjectDefaultVisibility stamps `basedOn` beside the key', () => {
    it('a create, a draft and a published write carry the app\'s version', async () => {
        const created = hostWith([]);
        await writeObjectDefaultVisibility.call(created.host, { object: 'crm_case', packageId: PAIR, sharingModel: 'public_read', basedOn: '4.1.0' });
        expect(created.saves.map((s) => s.item)).toEqual([{ extend: 'crm_case', sharingModel: 'public_read', basedOn: '4.1.0' }]);

        const both = hostWith([
            { state: 'active', metadata: { extend: 'crm_case', sharingModel: 'private', basedOn: '4.0.0', label: 'Case' } },
            { state: 'draft', metadata: { extend: 'crm_case', sharingModel: 'private', basedOn: '4.0.0', label: 'Case' } },
        ]);
        await writeObjectDefaultVisibility.call(both.host, { object: 'crm_case', packageId: PAIR, sharingModel: 'public_read', basedOn: '4.1.0' });
        expect(both.saves.map((s) => [s.mode, s.item])).toEqual([
            ['draft', { extend: 'crm_case', label: 'Case', sharingModel: 'public_read', basedOn: '4.1.0' }],
            ['publish', { extend: 'crm_case', label: 'Case', sharingModel: 'public_read', basedOn: '4.1.0' }],
        ]);
    });

    it('the same value under another version is written again; under the same version it is not', async () => {
        const stale = hostWith([{ state: 'active', metadata: { extend: 'crm_case', sharingModel: 'private', basedOn: '4.0.0' } }]);
        const outcome = await writeObjectDefaultVisibility.call(stale.host, { object: 'crm_case', packageId: PAIR, sharingModel: 'private', basedOn: '4.1.0' });
        expect(outcome.published).toBe('written');
        expect(stale.saves.map((s) => (s.item as Record<string, unknown>).basedOn)).toEqual(['4.1.0']);

        const current = hostWith([{ state: 'active', metadata: { extend: 'crm_case', sharingModel: 'private', basedOn: '4.1.0' } }]);
        const same = await writeObjectDefaultVisibility.call(current.host, { object: 'crm_case', packageId: PAIR, sharingModel: 'private', basedOn: '4.1.0' });
        expect(same.published).toBe('unchanged');
        expect(current.saves).toEqual([]);
    });

    it('the app\'s value takes `basedOn` off with the key, and a row left with only its target and `basedOn` is deleted', async () => {
        const lone = hostWith([{ state: 'active', metadata: { extend: 'crm_case', sharingModel: 'private', basedOn: '4.0.0' } }]);
        const deleted = await writeObjectDefaultVisibility.call(lone.host, { object: 'crm_case', packageId: PAIR, sharingModel: null, basedOn: '4.1.0' });
        expect(deleted.published).toBe('deleted');
        expect(lone.deletes).toHaveLength(1);

        const withLabel = hostWith([{ state: 'active', metadata: { extend: 'crm_case', sharingModel: 'private', basedOn: '4.0.0', label: 'Case' } }]);
        await writeObjectDefaultVisibility.call(withLabel.host, { object: 'crm_case', packageId: PAIR, sharingModel: null, basedOn: '4.1.0' });
        expect(withLabel.saves.map((s) => s.item)).toEqual([{ extend: 'crm_case', label: 'Case' }]);
        expect(withLabel.deletes).toEqual([]);
    });

    it('a `basedOn` left with no value is taken off by the app\'s value', async () => {
        const orphan = hostWith([{ state: 'active', metadata: { extend: 'crm_case', basedOn: '4.0.0', label: 'Case' } }]);
        const outcome = await writeObjectDefaultVisibility.call(orphan.host, { object: 'crm_case', packageId: PAIR, sharingModel: null, basedOn: '4.1.0' });
        expect(outcome.published).toBe('written');
        expect(orphan.saves.map((s) => s.item)).toEqual([{ extend: 'crm_case', label: 'Case' }]);
    });
});
