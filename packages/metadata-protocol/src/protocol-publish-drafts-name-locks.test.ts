// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40196] `publishPackageDrafts` locks every name its batch promotes BEFORE
 * the first promotion, under the type each promotion's put locks it by, so two
 * overlapping package publishes queue instead of deadlocking (PostgreSQL's
 * `40P01`). The interleaving itself runs on a live PostgreSQL in
 * `sys-metadata-name-lock.live-postgres.test.ts`; this file pins that the
 * publish door takes the batch lock, and where.
 *
 * Harness: the capture double of `protocol-publish-drafts-outcome.test.ts`,
 * copied so each pin fails on its own.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from './protocol.js';

afterEach(() => vi.restoreAllMocks());

function makeProtocol(drafts: Array<{ type: string; name: string }>) {
    const events: string[] = [];
    const lockNames = vi.fn(async (refs: Iterable<{ type: string; name: string }>) => {
        events.push(`lock ${[...refs].map((r) => `${r.type}:${r.name}`).join(',')}`);
    });
    const protocol = new ObjectStackProtocolImplementation({} as never);
    (protocol as any).ensureOverlayIndex = async () => {};
    (protocol as any).getOverlayRepo = () => ({ listDrafts: async () => drafts, lockNames });
    (protocol as any).engine = {
        findOne: async () => null,
        insert: async (table: string) => ({ id: `${table}_1` }),
    };
    vi.spyOn(protocol as any, 'promoteDraftForPublish').mockImplementation(async (req: any) => {
        events.push(`${req.judgeOnly ? 'judge' : 'promote'} ${req.type}:${req.name}`);
        return {
            singularType: req.type, orgId: null, advisories: [],
            result: { version: 'h', seq: 1, item: { body: { name: req.name } }, packageId: null },
        };
    });
    vi.spyOn(protocol as any, 'runPublishSideEffects').mockResolvedValue({});
    return { protocol, lockNames, events };
}

describe('[#40196] a package publish locks its whole batch first', () => {
    it('locks every draft\'s name, singular canonical type, once and before the first writing promotion', async () => {
        const { protocol, events } = makeProtocol([
            { type: 'views', name: 'cases' },
            { type: 'object', name: 'case' },
            { type: 'view', name: 'leads' },
        ]);

        const res: any = await protocol.publishPackageDrafts({ packageId: 'app.edu' });

        expect(res.outcome).toBe('published');
        // This double cannot roll back, so Phase 0 judges every draft first
        // (writing nothing); the lock comes before the first WRITING promotion.
        const writes = events.filter((e) => !e.startsWith('judge'));
        expect(writes).toEqual([
            'lock view:cases,object:case,view:leads',
            'promote view:cases', 'promote object:case', 'promote view:leads',
        ]);
    });
});
