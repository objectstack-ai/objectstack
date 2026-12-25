// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0067 D3] The rule of `protocol-commit-changed-since.ts` on rows written
 * by hand: what counts as changed since a commit, what does not, and the
 * version a commit recorded before `writtenVersion` wrote. The door over the
 * real store is pinned in
 * `packages/qa/dogfood/test/package-commit-revert-changed-since.dogfood.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { hashSpec } from '@objectstack/metadata-core';
import {
    COMMIT_REVERT_CONFIRMATION_REQUIRED,
    commitRevertConfirmationRequired,
    compareCommitWithLive,
    judgeChangedSince,
    withWrittenVersions,
    writtenVersionOfOlderCommit,
    type ComparedLiveRow,
} from './protocol-commit-changed-since.js';
import { commitPlanKey } from './protocol-bundle-members.js';

const PKG = 'app.sales';
const COMMIT = { packageId: PKG, createdAt: '2026-12-01T10:00:00.000Z' };
const body = (label: string, extra: Record<string, unknown> = {}) => ({ name: 'board', label, ...extra });
const sum = (label: string, type = 'dashboard') => hashSpec(body(label), type);

/** A history row of `board`: `label: null` is a delete tombstone. */
const row = (version: number, label: string | null, over: Record<string, unknown> = {}) => ({
    version, event_seq: version * 10, operation_type: label === null ? 'delete' : 'update', package_id: PKG,
    source: label === null ? 'protocol.deleteMetaItem' : 'protocol.saveMetaItem',
    checksum: label === null ? null : sum(label), metadata: label === null ? null : JSON.stringify(body(label)),
    recorded_by: `u_v${version}`, recorded_at: `2026-12-0${version}T09:00:00.000Z`, ...over,
});
const live = (label: string, over: Partial<ComparedLiveRow> = {}): ComparedLiveRow => ({
    hash: sum(label), body: body(label), createdAt: '2026-11-01T00:00:00.000Z', updatedBy: 'u_live', updatedAt: '2026-12-09T00:00:00.000Z', ...over,
});
/** The platform's rewrite of `from` into `label`: marked, and stamped with the content it replaced. */
const migrated = (version: number, label: string, from: string) => row(version, label, { source: 'migrate-stored', previous_checksum: sum(from) });
const edited = { type: 'dashboard', name: 'board', existedBefore: true, prevVersion: 1, writtenVersion: 2 };
const created = { type: 'dashboard', name: 'board', existedBefore: false, prevVersion: null, writtenVersion: 2 };
const judge = (item: Parameters<typeof judgeChangedSince>[0]['item'], liveRow: ComparedLiveRow | null, history: unknown[], commit = COMMIT) =>
    judgeChangedSince({ item, commit, live: liveRow, history: history as Array<Record<string, unknown>> });

describe('judgeChangedSince — what is no change since', () => {
    it.each([
        ['the content the commit wrote, at the version it wrote', edited, live('two'), [row(1, 'one'), row(2, 'two')]],
        ['the commit\'s content at a newer version (the newer commit was taken back first)', edited, live('two'), [row(1, 'one'), row(2, 'two'), row(3, 'three'), row(4, 'two')]],
        ['a draft saved since: the live row is as written', edited, live('two'), [row(1, 'one'), row(2, 'two'), row(3, 'my draft')]],
        ['the item already has its content from before the commit', edited, live('one'), [row(1, 'one'), row(2, 'two'), row(3, 'one')]],
        ['created by the commit and gone', created, null, [row(2, 'two'), row(3, null)]],
        ['deleted by a revert and put back by reverting that revert', edited, live('two'),
            [row(1, 'one'), row(2, 'two'), row(3, null, { source: 'protocol.revertCommit' }), row(4, 'two', { source: 'protocol.revertCommit' })]],
        ['rewritten only by the platform\'s stored-form migration', edited, live('two migrated'), [row(1, 'one'), row(2, 'two'), migrated(3, 'two migrated', 'two')]],
        ['edited, put back to the commit\'s content, then migrated', edited, live('two migrated'),
            [row(1, 'one'), row(2, 'two'), row(3, 'later'), row(4, 'two'), migrated(5, 'two migrated', 'two')]],
        ['an item with no version to restore: the walk writes nothing for it', { ...edited, prevVersion: null }, live('other'), [row(2, 'two')]],
        ['a commit that left no row, and none stands', { ...edited, writtenVersion: null }, null, [row(1, 'one'), row(2, null)]],
    ])('%s', (_what, item, liveRow, history) => {
        expect(judge(item, liveRow, history)).toBeUndefined();
    });

    it('an app compared without the mark the publish door sets after its own commit', () => {
        const item = { ...edited, type: 'app' };
        const history = [row(1, 'one'), row(2, 'two', { checksum: hashSpec(body('two', { _unpublished: true }), 'app'), metadata: JSON.stringify(body('two', { _unpublished: true })) })];
        const liveApp = { hash: hashSpec(body('two', { _unpublished: false }), 'app'), body: body('two', { _unpublished: false }) };
        expect(judge(item, liveApp, history)).toBeUndefined();
        expect(judge({ ...item, type: 'dashboard' }, liveApp, history)?.change).toBe('edited');
        // The publish door's own second save, then the stored-form migration: still no person's change.
        const marked = body('two', { _unpublished: false });
        const rewritten = body('two migrated', { _unpublished: false });
        const since = [
            ...history,
            row(3, 'two', { checksum: hashSpec(marked, 'app'), metadata: JSON.stringify(marked) }),
            row(4, 'two', { checksum: hashSpec(rewritten, 'app'), metadata: JSON.stringify(rewritten), source: 'migrate-stored', previous_checksum: hashSpec(marked, 'app') }),
        ];
        expect(judge(item, { hash: hashSpec(rewritten, 'app'), body: rewritten }, since)).toBeUndefined();
    });
});

describe('judgeChangedSince — what is changed since, with who and when', () => {
    it.each([
        ['a later save', edited, live('later'), [row(1, 'one'), row(2, 'two'), row(3, 'later')], 'edited', 'u_v3'],
        ['an item the commit created, saved since', created, live('later'), [row(2, 'two'), row(3, 'later')], 'edited', 'u_v3'],
        ['a person\'s save beside a migration', edited, live('later migrated'),
            [row(1, 'one'), row(2, 'two'), row(3, 'later'), migrated(4, 'later migrated', 'later')], 'edited', 'u_v3'],
        ['a person\'s save, a draft that holds the commit\'s content, then a migration of the save', edited, live('later migrated'),
            [row(1, 'one'), row(2, 'two'), row(3, 'later'), row(4, 'two'), migrated(5, 'later migrated', 'later')], 'edited', 'u_v3'],
        ['deleted since', edited, null, [row(1, 'one'), row(2, 'two'), row(3, null)], 'deleted', 'u_v3'],
        ['deleted and created again with the same content', edited, live('two'), [row(1, 'one'), row(2, 'two'), row(3, null), row(4, 'two')], 'recreated', 'u_v4'],
        ['taken back by a revert and created again by a person with the same content', created, live('two'),
            [row(2, 'two'), row(3, null, { source: 'protocol.revertCommit' }), row(4, 'two')], 'recreated', 'u_v4'],
        ['a row standing where the commit left none', { ...edited, writtenVersion: null }, live('again'), [row(1, 'one'), row(2, null), row(3, 'again')], 'recreated', 'u_live'],
        ['a rewrite without the platform\'s mark and no history row', edited, live('raw'), [row(1, 'one'), row(2, 'two')], 'edited', 'u_live'],
        ['a rewrite without the mark after a migration', edited, live('raw'), [row(1, 'one'), row(2, 'two'), migrated(3, 'two migrated', 'two')], 'edited', 'u_live'],
        ['a commit that records no written version and no range', { ...edited, writtenVersion: undefined }, live('two'), [row(1, 'one'), row(2, 'two')], 'unknown', 'u_live'],
        ['a written version whose history row is gone', edited, live('two'), [row(1, 'one')], 'unknown', 'u_live'],
    ])('%s', (_what, item, liveRow, history, change, by) => {
        const finding = judge(item, liveRow, history);
        expect(finding).toMatchObject({ type: 'dashboard', name: 'board', change, by });
        expect(finding?.describe).toContain('board');
    });

    it('a delete on a history row that carries no package counts only when the live row is younger than the commit', () => {
        const history = [row(1, 'one'), row(2, 'two'), row(3, null), row(4, 'two')].map(({ package_id: _none, ...rest }) => rest);
        expect(judge(edited, live('two'), history)).toBeUndefined();
        expect(judge(edited, live('two', { createdAt: '2026-12-05T00:00:00.000Z' }), history)?.change).toBe('recreated');
    });

    it('another package\'s rows of the same name are not this item\'s history', () => {
        const history = [row(1, 'one'), row(2, 'two'), row(3, null, { package_id: 'app.other' }), row(4, 'theirs', { package_id: 'app.other' })];
        expect(judge(edited, live('two'), history)).toBeUndefined();
    });
});

describe('writtenVersionOfOlderCommit — one answer, or none', () => {
    const item = { type: 'dashboard', name: 'board', existedBefore: true, prevVersion: 1 };
    const range = (from: number, to: number) => ({ ...COMMIT, eventSeqStart: from, eventSeqEnd: to });
    const publish = (version: number, label: string) => row(version, label, { operation_type: 'publish' });

    it.each([
        ['the one publish row in the range', range(20, 30), [row(1, 'one'), row(2, 'draft'), publish(3, 'two')], 3],
        ['no publish row and only the unchanged content in the range: the version before', range(20, 20), [row(1, 'one'), row(2, 'one')], 1],
        ['no row of the item in the range: the version before', range(50, 60), [row(1, 'one')], 1],
        ['a row newer than the publish row in the range', range(20, 40), [row(1, 'one'), publish(2, 'two'), row(3, 'resaved')], undefined],
        ['two publish rows in the range', range(20, 30), [row(1, 'one'), publish(2, 'two'), publish(3, 'three')], undefined],
        ['other content in the range and no publish row', range(20, 20), [row(1, 'one'), row(2, null)], undefined],
        ['a commit that stores no range (a move into a package, a revert)', COMMIT, [row(1, 'one'), publish(2, 'two')], undefined],
    ])('%s', (_what, commit, history, expected) => {
        expect(writtenVersionOfOlderCommit(item, commit, history)).toBe(expected);
    });

    it('feeds the rule: an older publish commit compares as a new one does', () => {
        const history = [row(1, 'one'), publish(2, 'two'), row(3, 'later')];
        expect(judge(item, live('two'), history.slice(0, 2), range(20, 20))).toBeUndefined();
        expect(judge(item, live('later'), history, range(20, 20))?.change).toBe('edited');
    });
});

describe('compareCommitWithLive — a range names the commit\'s own rows only where its writes were one transaction', () => {
    // The commit republished `board` unchanged (no row of its own); another writer's publish of it landed in the commit's range.
    const history = [row(1, 'one'), row(2, 'theirs', { operation_type: 'publish' })];
    const host = (engine: unknown) => ({
        engine,
        getOverlayRepo: () => ({ get: async () => ({ hash: sum('theirs'), body: body('theirs'), authoredBy: 'u_v2', authoredAt: '2026-12-02T09:00:00.000Z' }) }),
        findEnvironmentRow: async () => ({ created_at: '2026-11-01T00:00:00.000Z' }),
        findEnvironmentRows: async () => history,
    }) as never;
    const commit = { id: 'cmt_1', package_id: PKG, created_at: COMMIT.createdAt, event_seq_start: 15, event_seq_end: 25 };
    const item = { type: 'dashboard', name: 'board', existedBefore: true, prevVersion: 1 };

    it('on a runtime that cannot roll back the range is not read, and the revert asks', async () => {
        expect((await compareCommitWithLive(host({}), commit, [item])).findings).toMatchObject([{ name: 'board', change: 'unknown' }]);
        // One transaction: no other writer's row is in the range, and it names the version.
        expect((await compareCommitWithLive(host({ transaction: async (run: () => unknown) => run() }), commit, [item])).findings).toEqual([]);
    });
});

describe('withWrittenVersions — a version is recorded only where the row read back is what the commit wrote', () => {
    const plan = (name: string) => ({ type: 'dashboard', name, existedBefore: true, prevVersion: 1 });
    const stored: Record<string, { version: number; checksum: string }> = {
        own: { version: 4, checksum: 'h-own' }, raced: { version: 5, checksum: 'h-colleague' }, again: { version: 6, checksum: 'h-again' }, unstated: { version: 7, checksum: 'h-x' },
    };
    const host = { findEnvironmentRow: async (_table: string, query: any) => stored[query.where.name] ?? null } as never;
    const items = ['own', 'raced', 'removed', 'again', 'unstated'].map(plan);
    const versions = new Map<string, string | null>([
        [commitPlanKey(plan('own')), 'h-own'], [commitPlanKey(plan('raced')), 'h-own'], [commitPlanKey(plan('removed')), null], [commitPlanKey(plan('again')), null],
    ]);

    it('a row that is another version than the write answered, or stands where the write left none, leaves the field out', async () => {
        expect(await withWrittenVersions(host, PKG, items, { versions })).toEqual([
            { ...plan('own'), writtenVersion: 4 }, plan('raced'), { ...plan('removed'), writtenVersion: null }, plan('again'), plan('unstated'),
        ]);
        // …in the spelling the write answered in (a save answers a keyed token, never the stored checksum).
        const tokens = new Map([...versions].map(([key, hash]) => [key, hash === null ? null : `token:${hash}`]));
        const spelled = await withWrittenVersions(host, PKG, items, { versions: tokens, spell: async (checksum) => `token:${checksum}` });
        expect(spelled.map((item) => item.writtenVersion)).toEqual([4, undefined, null, undefined, undefined]);
    });

    it('a writer that states no answer (its read-back is in its own transaction) records what it reads', async () => {
        expect((await withWrittenVersions(host, PKG, items)).map((item) => item.writtenVersion)).toEqual([4, 5, null, 6, 7]);
    });
});

describe('commitRevertConfirmationRequired', () => {
    it('is a 409 that names the commit, each finding, the set, and the member that answers it', () => {
        const finding = judge(edited, live('later'), [row(1, 'one'), row(2, 'two'), row(3, 'later')])!;
        const comparison = { pins: new Map(), unread: new Map(), leftOut: new Map(), findings: [finding], changed: new Map(), findingSet: 'commit-revert:abc' };
        const err = commitRevertConfirmationRequired('cmt_1', comparison, false) as Error & { code: string; status: number; details: unknown };
        expect(err).toMatchObject({ code: COMMIT_REVERT_CONFIRMATION_REQUIRED, status: 409 });
        expect(err.details).toEqual({ commitId: 'cmt_1', findings: [finding], findingSet: 'commit-revert:abc', confirmWith: 'laterEdits' });
        expect(finding.at).toBe('2026-12-03T09:00:00.000Z');
    });
});
