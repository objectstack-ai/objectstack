// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0067 D3] Which items a commit revert's walk hands out, and when it asks
 * a refused one again. The round trip through the doors is pinned in
 * `packages/objectql/src/protocol-revert-org-scope.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { revertWalk, type LiftableRefusal, type RevertFailure } from './protocol-commit-revert-walk.js';
import type { CommitPlanItem } from './protocol-bundle-members.js';

/** Walk `names` in order; an item is put back once every item it `needs` stands. */
function walk(names: string[], needs: Record<string, string[]>) {
    const order = names.map((name): CommitPlanItem => ({ type: 'view', name, existedBefore: true, prevVersion: 1 }));
    const failed: RevertFailure[] = [];
    const liftable = new Map<CommitPlanItem, LiftableRefusal>();
    const standing: string[] = [];
    const asked: string[] = [];
    for (const item of revertWalk(order, failed, liftable, () => standing.length)) {
        asked.push(item.name);
        if ((needs[item.name] ?? []).every((n) => standing.includes(n))) {
            standing.push(item.name);
            continue;
        }
        const entry = { type: item.type, name: item.name, error: 'refused' };
        failed.push(entry);
        liftable.set(item, { entry, rowsChanged: standing.length });
    }
    return { asked, standing, failed: failed.map((f) => f.name) };
}

describe('revertWalk', () => {
    it('asks each item once when none is refused', () => {
        expect(walk(['a', 'b'], {})).toEqual({ asked: ['a', 'b'], standing: ['a', 'b'], failed: [] });
    });

    it('asks a refused item again after a later item was put back, and withdraws its failure', () => {
        expect(walk(['view', 'object'], { view: ['object'] }))
            .toEqual({ asked: ['view', 'object', 'view'], standing: ['object', 'view'], failed: [] });
    });

    it('follows a chain, however the items are ordered', () => {
        const { standing, failed } = walk(['form', 'view', 'dataset', 'object'], {
            form: ['view'], view: ['dataset'], dataset: ['object'],
        });
        expect(failed).toEqual([]);
        expect(standing).toEqual(['object', 'dataset', 'view', 'form']);
    });

    it('does not ask again when nothing was put back since the refusal', () => {
        expect(walk(['object', 'view'], { view: ['gone'] }))
            .toEqual({ asked: ['object', 'view'], standing: ['object'], failed: ['view'] });
    });

    it('ends with the refusal standing when the other items do not lift it', () => {
        expect(walk(['view', 'object'], { view: ['gone'] }))
            .toEqual({ asked: ['view', 'object', 'view'], standing: ['object'], failed: ['view'] });
        expect(walk(['a', 'b', 'c'], { a: ['b'], b: ['a'] }))
            .toEqual({ asked: ['a', 'b', 'c', 'a', 'b'], standing: ['c'], failed: ['a', 'b'] });
    });
});
