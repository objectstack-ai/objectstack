// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0067 D3, amendment of 2026-12-24] Whether an item of a package commit
 * was changed since the commit, and what `revertCommit` does about it.
 *
 * A revert of one commit restores each item to the version before the commit.
 * It used to do so whatever had happened to the item since, so a colleague's
 * later save was overwritten and the answer said `success`. The revert now
 * compares every item first ({@link compareCommitWithLive}); when one was
 * changed since and the caller made no choice, it writes nothing and refuses
 * with {@link commitRevertConfirmationRequired}.
 *
 * ## The rule ({@link judgeChangedSince})
 *
 * An item is changed since when its live content differs from the content of
 * the version the commit wrote, or when its history holds a delete newer than
 * that version, unless a revert made that delete and a revert put the item
 * back. The comparison is by content, never by
 * version number: taking back the newest commit and then the one before
 * leaves the item at a newer version with exactly the older commit's content,
 * and that stays one call.
 *
 * - An `app` is compared without `_unpublished`: the package publish door sets
 *   it in a second save right after its own commit.
 * - Nothing to lose is no question: the commit created the item and it is
 *   gone, the item already has its content from before the commit, or a judge
 *   whose refusal no other item of the commit can lift refuses its restore
 *   ({@link CommitComparison.leftOut}; the walk asks that judge again,
 *   except under `keep`: an item that is kept needs no restore).
 * - A rewrite that carries the platform's own mark ({@link PLATFORM_REWRITE_SOURCES})
 *   is no change since, when it replaced the commit's content and the live
 *   row is what it wrote ({@link heldUnderPlatformRewrites}); over a person's
 *   write that left other content, or without the mark, it is.
 * - A history row of a type stored per name carries no package. There a delete
 *   counts only when the live row is also younger than the commit.
 *
 * ## The version a commit wrote
 *
 * Every commit records it on each plan item (`writtenVersion`, read back
 * after the writes by {@link withWrittenVersions}); `null` says the commit
 * left no row. A read-back that finds another version than the write itself
 * answered (a save landed in between) records none. A commit that records
 * none for an item is worked out only where its event range and the item's
 * history give exactly one answer ({@link writtenVersionOfOlderCommit}), and
 * only on a runtime whose publish is one transaction (the range then holds
 * the commit's own rows alone); anything less is `unknown`, and the revert
 * asks.
 */

import { createHash } from 'node:crypto';
import { engineCanRollBack } from '@objectstack/core';
import { ConflictError, hashSpec } from '@objectstack/metadata-core';
import { historyRowAttribution } from '@objectstack/metadata';
import { historySnapshotBody } from '@objectstack/metadata/history-snapshot';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import type { CommitPlanItem } from './protocol.js';
import type { ProtocolHost } from './protocol-host.js';
import { commitPlanKey, memberOption } from './protocol-bundle-members.js';
import { overlayMemberWhere } from './migrations/overlay-index.js';
import { historyRowsOfMember } from './sys-metadata-repository.js';
import { compareAuditInstants, isoFromValidDate } from './protocol-version-tokens.js';

/** The refusal's code: one or more items of the commit were changed since, and the caller made no choice. */
export const COMMIT_REVERT_CONFIRMATION_REQUIRED = 'COMMIT_REVERT_CONFIRMATION_REQUIRED';

/** The `source` every write of `revertCommit` records on its history row. */
export const REVERT_COMMIT_SOURCE = 'protocol.revertCommit';

/** The `source` marks of the platform's own rewrites of a stored row. One today: the stored-shape migration (`POST /meta/_migrate-stored`). */
const PLATFORM_REWRITE_SOURCES: ReadonlySet<string> = new Set(['migrate-stored']);

/** What the caller chooses for the items changed since: keep them as they are, or revert them too. */
export type LaterEdits = 'keep' | 'replace';

export type ChangedSince = 'edited' | 'deleted' | 'recreated' | 'unknown';

/** One item of the commit that was changed since: what, who and when. */
export interface ChangedSinceFinding {
    type: string;
    name: string;
    member?: string;
    change: ChangedSince;
    /** The user id of whoever made the newest change, `null` when the store records none. */
    by: string | null;
    /** When that change was made (ISO-8601), `null` when the store records none. */
    at: string | null;
    describe: string;
}

/** An item named on `kept[]` or `replaced[]`. */
export interface ChangedSinceItem { type: string; name: string; member?: string; change: ChangedSince }

/** The members of a `revertCommit` request that answer for the items changed since the commit. */
export interface RevertCommitChoice {
    /** What to do with the items changed since the commit; without it a revert of a commit that holds one is refused and asks. */
    laterEdits?: LaterEdits;
    /** The `findingSet` of the refusal this call answers; another set standing now asks again. */
    findingSet?: string;
}

/** What a `revertCommit` answer names of the items changed since the commit; each omitted when none. */
export interface RevertCommitChangedSince {
    /** The items changed since that `laterEdits: 'keep'` left as they are. */
    kept?: ChangedSinceItem[];
    /** The items changed since that `laterEdits: 'replace'` reverted with the rest. */
    replaced?: ChangedSinceItem[];
}

/** What a `rollbackToPackageCommit` answer names: every item whose later edit a step replaced, with the step's commit; omitted when none. */
export interface RollbackReplacedLaterEdits { replaced?: Array<ChangedSinceItem & { commitId: string }> }

type HistoryRow = Record<string, unknown>;

/** The live row of an item as the comparison read it. */
export interface ComparedLiveRow {
    /** The version the row is served as: what each write of the item is pinned to. */
    hash: string;
    body: unknown;
    createdAt?: unknown;
    updatedBy?: string | null;
    updatedAt?: unknown;
}

/** What the comparison needs of the commit row. */
export interface ComparedCommit {
    packageId: string;
    createdAt?: unknown;
    eventSeqStart?: unknown;
    eventSeqEnd?: unknown;
}

const singular = (type: string): string => PLURAL_TO_SINGULAR[type] ?? type;
const versionOf = (row: HistoryRow): number | undefined => (typeof row.version === 'number' ? row.version : undefined);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const instant = (value: unknown): string | null => text(isoFromValidDate(value));

function storedBody(row: HistoryRow): unknown {
    return typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
}

function withoutPublishedMark(body: unknown): unknown {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
    const { _unpublished: _mark, ...rest } = body as Record<string, unknown>;
    return rest;
}

/** Does the live row hold the content of history row `snapshot`? */
function sameContent(type: string, live: ComparedLiveRow, snapshot: HistoryRow): boolean {
    if (snapshot.checksum === null || snapshot.checksum === undefined) return false;
    if (live.hash === snapshot.checksum) return true;
    if (singular(type) !== 'app') return false;
    return hashSpec(withoutPublishedMark(live.body), 'app') === hashSpec(withoutPublishedMark(storedBody(snapshot)), 'app');
}

/** Does history row `row` hold the content of history row `snapshot`? */
function sameRowContent(type: string, row: HistoryRow, snapshot: HistoryRow): boolean {
    if (typeof row.checksum !== 'string') return false;
    if (row.checksum === snapshot.checksum) return true;
    return singular(type) === 'app' && sameContent(type, { hash: row.checksum, body: storedBody(row) }, snapshot);
}

/**
 * The write the live row holds once the platform's own rewrites of it are set
 * aside: from the live row back along the stamp each rewrite replaced
 * (`previous_checksum`), to the first that no marked rewrite wrote. `snapshot`
 * (the version the commit wrote) when that is the commit's content;
 * `undefined` when the history holds no row of it. Followed by stamp, never
 * by version order: a draft's writes share the item's history, and a draft
 * that holds the commit's content is no step of the live row. `writes` is
 * every row newer than the snapshot that is no delete, oldest first.
 */
function heldUnderPlatformRewrites(live: ComparedLiveRow, snapshot: HistoryRow, writes: readonly HistoryRow[]): HistoryRow | undefined {
    let stamp: unknown = live.hash;
    for (let steps = writes.length; steps > 0; steps--) {
        const rewrite = writes.find((row) => row.checksum === stamp && PLATFORM_REWRITE_SOURCES.has(String(row.source)));
        if (!rewrite) break;
        stamp = rewrite.previous_checksum;
    }
    return stamp === snapshot.checksum ? snapshot : [...writes].reverse().find((row) => row.checksum === stamp);
}

/**
 * The version a commit recorded without `writtenVersion` wrote for `item`,
 * where its event range and the item's history give exactly one answer:
 * the one `publish` row in the range, when no row of the item in the range is
 * newer; or the version before the commit, when the range holds no `publish`
 * row of the item and every row it does hold has that version's content (a
 * publish of unchanged content writes no row). `undefined` otherwise, and
 * for a commit that stores no range (a move into a package, a revert).
 */
export function writtenVersionOfOlderCommit(item: CommitPlanItem, commit: ComparedCommit, history: readonly HistoryRow[]): number | undefined {
    const from = Number(commit.eventSeqStart ?? Number.NaN);
    const to = Number(commit.eventSeqEnd ?? Number.NaN);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined;
    const inRange = history.filter((row) => {
        const seq = Number(row.event_seq ?? Number.NaN);
        return Number.isFinite(seq) && seq >= from && seq <= to;
    });
    const published = inRange.filter((row) => row.operation_type === 'publish');
    if (published.length === 1) {
        const version = versionOf(published[0]!);
        return version !== undefined && inRange.every((row) => (versionOf(row) ?? Number.POSITIVE_INFINITY) <= version) ? version : undefined;
    }
    if (published.length > 1 || !item.existedBefore || typeof item.prevVersion !== 'number') return undefined;
    const before = history.find((row) => versionOf(row) === item.prevVersion);
    const unchanged = before !== undefined && before.checksum != null && inRange.every((row) => row.checksum === before.checksum);
    return unchanged ? item.prevVersion : undefined;
}

function describeFinding(item: CommitPlanItem, change: ChangedSince): string {
    const what = `${singular(item.type)} '${item.name}'${item.member !== undefined ? ` (${item.member})` : ''}`;
    if (change === 'edited') return `${what} was changed after this commit.`;
    if (change === 'deleted') return `${what} was deleted after this commit.`;
    if (change === 'recreated') return `${what} was deleted and created again after this commit.`;
    return `${what}: this commit does not record the version it wrote, so it cannot be told whether the item was changed since.`;
}

/**
 * The rule, on what {@link compareCommitWithLive} read: the finding for
 * `item`, or `undefined` when it was not changed since. `history` is every
 * history row of the item's name and member.
 */
export function judgeChangedSince(input: {
    item: CommitPlanItem;
    commit: ComparedCommit;
    live: ComparedLiveRow | null;
    history: readonly HistoryRow[];
}): ChangedSinceFinding | undefined {
    const { item, commit, live } = input;
    // The lineage of the commit's own row: a row attributed to another package is another row's.
    const history = input.history
        .filter((row) => { const holder = historyRowAttribution(row); return holder === undefined || holder === commit.packageId; })
        .sort((a, b) => (versionOf(a) ?? 0) - (versionOf(b) ?? 0));
    const snapshotAt = (version: number): HistoryRow | undefined => history.find((row) => versionOf(row) === version);
    const finding = (change: ChangedSince, author?: HistoryRow): ChangedSinceFinding => ({
        type: item.type,
        name: item.name,
        ...(item.member !== undefined ? { member: item.member } : {}),
        change,
        by: author ? text(author.recorded_by) : (live?.updatedBy ?? null),
        at: author ? instant(author.recorded_at) : instant(live?.updatedAt),
        describe: describeFinding(item, change),
    });

    // Nothing to lose: the commit created the item and it is gone; the walk
    // writes nothing for an item with no version to restore; or the item
    // already has its content from before the commit.
    if (!item.existedBefore) { if (!live) return undefined; } else if (typeof item.prevVersion !== 'number') return undefined;
    if (live && item.existedBefore && typeof item.prevVersion === 'number') {
        const before = snapshotAt(item.prevVersion);
        if (before && sameContent(item.type, live, before)) return undefined;
    }

    const written = item.writtenVersion !== undefined ? item.writtenVersion : writtenVersionOfOlderCommit(item, commit, history);
    if (written === undefined) return finding('unknown');
    if (written === null) return live ? finding('recreated') : undefined;

    const newer = history.filter((row) => (versionOf(row) ?? 0) > written);
    const writes = newer.filter((row) => row.operation_type !== 'delete');
    const byPeople = writes.filter((row) => !PLATFORM_REWRITE_SOURCES.has(String(row.source)));
    if (!live) return finding('deleted', newer.filter((row) => row.operation_type === 'delete').pop());

    const snapshot = snapshotAt(written);
    if (!snapshot) return finding('unknown');
    const youngerThanCommit = compareAuditInstants(live.createdAt, commit.createdAt) > 0;
    // A delete a revert made is no change since only when a revert put the
    // item back too: the next write after it is a revert's. Created again by
    // anyone else, the item is another one, whatever it holds.
    const putBackByRevert = (deleted: HistoryRow): boolean => deleted.source === REVERT_COMMIT_SOURCE
        && writes.find((row) => (versionOf(row) ?? 0) > (versionOf(deleted) ?? 0))?.source === REVERT_COMMIT_SOURCE;
    const deletedSince = newer.some((row) => row.operation_type === 'delete' && !putBackByRevert(row)
        && (historyRowAttribution(row) === commit.packageId || youngerThanCommit));
    if (deletedSince) return finding('recreated', byPeople[byPeople.length - 1]);
    if (sameContent(item.type, live, snapshot)) return undefined;
    // Only the platform's own rewrites of the commit's content: no change a
    // person made.
    const held = heldUnderPlatformRewrites(live, snapshot, writes);
    if (held && sameRowContent(item.type, held, snapshot)) return undefined;
    return finding('edited', held ?? byPeople[byPeople.length - 1]);
}

/** What {@link compareCommitWithLive} found, keyed by `commitPlanKey`. */
export interface CommitComparison {
    /** The live version each item was compared at (`null`: no row): the pin of its write. */
    pins: Map<string, string | null>;
    /** Items whose row could not be read: the walk reports each in `failed[]` and writes nothing for it. */
    unread: Map<string, unknown>;
    /**
     * Items changed since that the question leaves out, with the body a restore would write: a judge
     * whose refusal no other item of the commit can lift refused that restore. The walk asks it again,
     * except under `keep`, which keeps such an item like any other changed since.
     */
    leftOut: Map<string, { change: ChangedSince; body: unknown }>;
    findings: ChangedSinceFinding[];
    /** The keys of the items named in `findings`, with their change. */
    changed: Map<string, ChangedSince>;
    /** The token that names this set of findings as it stands; absent when there are none. */
    findingSet?: string;
}

/** The token of a set of findings: the commit, and each finding with the live version it was compared at. */
function findingSetOf(commitId: string, findings: readonly ChangedSinceFinding[], pins: ReadonlyMap<string, string | null>): string {
    const identities = findings
        .map((f) => JSON.stringify([f.type, f.name, f.member ?? null, f.change, pins.get(commitPlanKey(f)) ?? null]))
        .sort();
    return `commit-revert:${createHash('sha256').update(JSON.stringify([commitId, identities])).digest('hex').slice(0, 32)}`;
}

/**
 * Compares every item of commit `row` with what stands now, writing nothing:
 * the first step of `revertCommit`. A read of the store that fails for a
 * reason other than one item's own row propagates.
 */
export async function compareCommitWithLive(
    host: Pick<ProtocolHost, 'engine' | 'findEnvironmentRow' | 'findEnvironmentRows' | 'getOverlayRepo'>,
    row: { id: string; package_id: string; created_at?: unknown; event_seq_start?: unknown; event_seq_end?: unknown },
    items: readonly CommitPlanItem[],
    /** The refusal of a restore of `item` writing `body` that no other item of the commit can lift, or none. */
    standingRestoreRefusal?: (item: CommitPlanItem, body: unknown) => Promise<unknown>,
): Promise<CommitComparison> {
    // A commit's event range holds its own rows alone only where its writes
    // were one transaction. On a runtime that cannot roll back, another
    // writer's publish can stand in it, so the range names no version there.
    const commit: ComparedCommit = {
        packageId: row.package_id, createdAt: row.created_at,
        ...(engineCanRollBack(host.engine) ? { eventSeqStart: row.event_seq_start, eventSeqEnd: row.event_seq_end } : {}),
    };
    const repo = host.getOverlayRepo();
    const comparison: CommitComparison = { pins: new Map(), unread: new Map(), leftOut: new Map(), findings: [], changed: new Map() };
    for (const item of items) {
        const key = commitPlanKey(item);
        const ref = { type: item.type, name: item.name, org: 'env' } as unknown as Parameters<typeof repo.get>[0];
        let current: Awaited<ReturnType<typeof repo.get>>;
        try {
            current = await repo.get(ref, { state: 'active', packageId: commit.packageId, ...memberOption(item.member) });
        } catch (error) {
            comparison.unread.set(key, error);
            continue;
        }
        const stored = current ? (await host.findEnvironmentRow('sys_metadata', {
            where: { type: item.type, name: item.name, state: 'active', package_id: commit.packageId, ...overlayMemberWhere(item.type, item.member) },
            context: { isSystem: true },
        })) as { created_at?: unknown } | null : null;
        const history = historyRowsOfMember<HistoryRow>(item.type, await host.findEnvironmentRows('sys_metadata_history', {
            where: { type: item.type, name: item.name },
            context: { isSystem: true },
        }), item.member);
        comparison.pins.set(key, current?.hash ?? null);
        const finding = judgeChangedSince({
            item,
            commit,
            live: current ? { hash: current.hash, body: current.body, createdAt: stored?.created_at, updatedBy: current.authoredBy, updatedAt: current.authoredAt } : null,
            history,
        });
        if (!finding) continue;
        // No question about an item whose restore is refused whatever else this revert does: nothing of
        // it can be lost. Asked of the version the restore would write, as the store hands it to the same
        // judges (`restoreVersion`). Any other refusal an earlier item of the walk can lift, and a judge
        // that cannot answer refuses nothing: the item stays a finding.
        const before = item.existedBefore ? history.find((snapshot) => versionOf(snapshot) === item.prevVersion) : undefined;
        if (standingRestoreRefusal && before && before.metadata !== null && before.metadata !== undefined) {
            const body = historySnapshotBody(item.type, storedBody(before) as Record<string, unknown>);
            if (await standingRestoreRefusal(item, body).catch(() => undefined)) {
                comparison.leftOut.set(key, { change: finding.change, body });
                continue;
            }
        }
        comparison.findings.push(finding);
        comparison.changed.set(key, finding.change);
    }
    if (comparison.findings.length > 0) comparison.findingSet = findingSetOf(row.id, comparison.findings, comparison.pins);
    return comparison;
}

/**
 * The refusal of a revert whose commit holds items changed since, when the
 * caller made no choice or named a set of findings that no longer stands:
 * `409`, nothing written, each finding named, and the member the same call
 * answers it with.
 */
export function commitRevertConfirmationRequired(commitId: string, comparison: CommitComparison, staleToken: boolean): Error {
    const { findings, findingSet } = comparison;
    const err = new Error(
        `Commit '${commitId}' was not reverted: ${findings.length} of its items ${findings.length === 1 ? 'was' : 'were'} changed since it `
        + `was made, or cannot be told. ${findings.map((f) => f.describe).join(' ')} Nothing was written. `
        + (staleToken ? 'The "findingSet" this request carries names an earlier state of these items, so they are listed again. ' : '')
        + 'Send the request again with "laterEdits": "keep" to keep those items as they are and revert the rest, or '
        + `"laterEdits": "replace" to revert them too; with "findingSet": "${findingSet}" the revert asks again if one changes once more.`,
    ) as Error & { code: string; status: number; details: unknown };
    err.code = COMMIT_REVERT_CONFIRMATION_REQUIRED;
    err.status = 409;
    err.details = { commitId, findings, findingSet, confirmWith: 'laterEdits' };
    return err;
}

/**
 * The row a write of `revertCommit` is about to make, against the comparison:
 * a row that stands where the comparison read none was created in between,
 * and is refused as the store's own lock refuses a row that moved.
 */
export function refuseRowCreatedSinceComparison(ref: Parameters<SysRepo['get']>[0], pinned: string | null, current: { hash: string } | null): void {
    if (pinned === null && current) throw new ConflictError(ref, null, current.hash);
}

type SysRepo = ReturnType<ProtocolHost['getOverlayRepo']>;

/**
 * What each write of a commit answered, by `commitPlanKey`: the version it
 * left the item's row at (`null`: no row), which `spell` gives for a stored
 * checksum (omitted: the checksum itself).
 */
export interface CommitWriteAnswers {
    versions: ReadonlyMap<string, string | null>;
    spell?: (checksum: string) => string | Promise<string>;
}

/**
 * `items` with the version each item's row stands at after the commit's
 * writes (`writtenVersion`; `null` when the commit left no row), read back
 * for the commit's own plan row. A row with no numeric version leaves the
 * field out, which reads as unknown.
 *
 * A writer whose read-back is not in one transaction with its writes states
 * `wrote`: a row read back at another version than its write answered was
 * saved by someone else in between, and is no version the commit wrote. The
 * field is left out for it, and for an item `wrote` does not name, so a
 * revert of the commit asks.
 */
export async function withWrittenVersions(
    host: Pick<ProtocolHost, 'findEnvironmentRow'>,
    packageId: string,
    items: readonly CommitPlanItem[],
    wrote?: CommitWriteAnswers,
): Promise<CommitPlanItem[]> {
    const out: CommitPlanItem[] = [];
    for (const item of items) {
        const row = (await host.findEnvironmentRow('sys_metadata', {
            where: { type: item.type, name: item.name, state: 'active', package_id: packageId, ...overlayMemberWhere(item.type, item.member) },
            context: { isSystem: true },
        })) as { version?: unknown; checksum?: unknown } | null;
        if (wrote) {
            const answered = wrote.versions.get(commitPlanKey(item));
            const stands = !row ? null : typeof row.checksum === 'string' ? await (wrote.spell?.(row.checksum) ?? row.checksum) : undefined;
            if (answered === undefined || stands !== answered) { out.push({ ...item }); continue; }
        }
        out.push(!row ? { ...item, writtenVersion: null } : typeof row.version === 'number' ? { ...item, writtenVersion: row.version } : { ...item });
    }
    return out;
}
