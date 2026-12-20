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
        getMetaItem: async (req: { state?: string }) => ({ version: req.state === 'draft' ? 'v-draft' : 'v-active' }),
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
