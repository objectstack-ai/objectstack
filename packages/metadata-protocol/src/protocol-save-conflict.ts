// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 24] The save door's answer to an optimistic-save conflict, from
 * `ObjectStackProtocolImplementation` (`saveConflict`), moved out of
 * `protocol.ts` whole: the 409 for a `ConflictError` — the repository's race,
 * or a caller's token the keyed comparison refused — built by the one
 * conflict builder, plus its decision-audit row (#21207, #23406).
 *
 * A MOVE, not a redesign. The function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same refusal text and
 * first-write pin, the same audit row, in the same order.
 *
 * ## How the moved body reaches the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps the method — the published `dist/*.d.ts` lists its name,
 * docblock and declared signature — and its body is one literal of exactly
 * the {@link SaveConflictHost} members it reads, each handed over as a
 * closure, plus a `.call`. Every other reader of the method keeps calling
 * the class method.
 *
 * What the body reads from elsewhere, it imports from where `protocol.ts`
 * imported it. Nothing re-exports this module, so the published surface does
 * not move.
 *
 * [#39998] The save's create intent (`createOnly`) lives here beside it: the
 * check the door asks before a create writes, the refusal it answers in this
 * door's conflict envelope, and the put that asks it again inside the write's
 * transaction ({@link createOnlyTaken}, {@link createOnlyGuardedPut}).
 */

import { ConflictError, type MetaRef } from '@objectstack/metadata-core';
import type { ObjectStackProtocolImplementation } from './protocol.js';
import type { ProtocolHost } from './protocol-host.js';
import { retireOverlayCacheOnRollback } from './meta-overlay-cache.js';

/**
 * The `ObjectStackProtocolImplementation` members the function below reads —
 * every one of them, and no other; the function's `this` is the `Pick` of the
 * members it reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 */
export interface SaveConflictHost {
    readonly metadataConflictRefusal: ObjectStackProtocolImplementation['metadataConflictRefusal'];
    readonly recordOptimisticConflictAudit: ObjectStackProtocolImplementation['recordOptimisticConflictAudit'];
}

/** The body of `ObjectStackProtocolImplementation#saveConflict`; the method's docblock there is its contract. */
export async function saveConflict(
    this: Pick<SaveConflictHost, 'metadataConflictRefusal' | 'recordOptimisticConflictAudit'>,
    err: ConflictError,
    request: { type: string; name: string; actor?: string; parentVersion?: string | null; mode?: 'draft' | 'publish' },
    writeSource: string,
): Promise<Error> {
    const conflict = await this.metadataConflictRefusal(
        err,
        `${request.type}/${request.name}`,
        `${request.type}/${request.name} has been modified since you loaded it.`,
        request.parentVersion === null ? (request.mode === 'draft' ? 'draft' : 'active') : undefined,
    );
    await this.recordOptimisticConflictAudit({
        type: request.type,
        name: request.name,
        operation: 'save',
        ...(request.actor ? { actor: request.actor } : {}),
        source: writeSource,
        expectedParent: err.expectedParent,
        actualHead: err.actualHead,
    });
    return conflict;
}

/**
 * [#39998, seat ruling D] The create intent of a save
 * (`SaveMetaItemRequestSchema.createOnly`). The first-write pin
 * (`parentVersion: null`, `If-None-Match: *`) asserts "no row of THIS
 * lifecycle", so a first draft over a published item with no pending draft
 * passes it — the meaning the edit flows rely on, and it does not move. A
 * create asks more: no row of this name in the target package, in ANY
 * lifecycle. That question is this function's alone, asked only when the
 * caller states `createOnly: true`.
 *
 * Scope is the package the save writes into: the named `packageId`, or, for a
 * draft save naming none, the package its draft address resolves to (the
 * repository's `headAt`, the same resolution the put locks against). A row of
 * the same name in another package is never read here (ADR-0150 D2/D9).
 *
 * The refusal is the door's conflict envelope (`METADATA_CONFLICT`, 409, the
 * existing row's served `currentVersion`, and the optimistic-conflict audit
 * row), built by {@link saveConflict} and re-worded for a create. It is built
 * only OUTSIDE the put's transaction: the audit row is an engine insert, and
 * one made inside a transaction that is then rolled back by the refusal goes
 * with it ({@link CreateOnlyTaken}).
 */
export interface CreateOnlyHeadReader {
    /**
     * The store's lock on the name, taken in the open transaction before the
     * check reads (`SysMetadataRepository.lockName`). Optional: a reader
     * without it reads unlocked.
     */
    lockName?(ref: MetaRef): Promise<void>;
    headAt(
        ref: MetaRef,
        opts: { state?: 'active' | 'draft'; packageId?: string | null; member?: string | null; body?: unknown },
    ): Promise<{ head: { hash: string } | null; packageId: string | null }>;
}

/** What the create-only check reads: the row found and where. */
export interface CreateOnlyHolder {
    readonly lifecycle: 'active' | 'draft';
    readonly hash: string;
    readonly packageId: string | null;
}

async function createOnlyHolder(
    repo: CreateOnlyHeadReader,
    ref: MetaRef,
    at: { mode: 'draft' | 'publish'; packageId: string | null | undefined; member: string | null | undefined; body: unknown },
): Promise<CreateOnlyHolder | undefined> {
    // The draft address first: for a draft save naming no package it is the
    // resolution that says which package the save writes into.
    const draft = await repo.headAt(ref, { state: 'draft', packageId: at.packageId ?? null, member: at.member, body: at.body });
    const target = at.mode === 'draft' ? draft.packageId : at.packageId ?? null;
    const active = await repo.headAt(ref, { state: 'active', packageId: target, member: at.member, body: at.body });
    if (active.head) return { lifecycle: 'active', hash: active.head.hash, packageId: active.packageId };
    if (draft.head && draft.packageId === target) return { lifecycle: 'draft', hash: draft.head.hash, packageId: draft.packageId };
    return undefined;
}

/**
 * The create-only check's finding, as a plain marker: the store's
 * `ConflictError` and the row that holds the name. It carries no envelope and
 * wrote nothing. Inside the put's transaction ({@link createOnlyGuardedPut})
 * it is what is thrown, so the rollback takes nothing of the refusal with it;
 * the door's catch, after the rollback, turns it into the refusal with
 * {@link createOnlyConflict}, audit row included, the way it does the store
 * lock's `ConflictError`. ⛔ Never build the envelope inside that transaction.
 */
export class CreateOnlyTaken extends Error {
    constructor(readonly conflict: ConflictError, readonly holder: CreateOnlyHolder) {
        super(`createOnly: the name already has a row (${holder.lifecycle}) at the save's address`);
        this.name = 'CreateOnlyTaken';
    }
}

/**
 * The create-only refusal built from a `ConflictError` — the pre-write check's
 * own, or the store lock's when a row landed at the address after the check.
 * It writes the optimistic-conflict audit row, so it is called only outside
 * the put's transaction.
 */
export async function createOnlyConflict(
    host: Pick<ProtocolHost, 'saveConflict'>,
    err: ConflictError,
    request: { type: string; name: string; actor?: string },
    holder: { lifecycle: 'active' | 'draft'; packageId: string | null },
    writeSource: string,
): Promise<Error> {
    const conflict = await host.saveConflict(
        err,
        { ...request, parentVersion: null, mode: holder.lifecycle === 'draft' ? 'draft' : 'publish' },
        writeSource,
    ) as Error & { currentVersion?: string | null };
    const where = holder.packageId ? `in package "${holder.packageId}"` : 'in this environment (no package)';
    const what = holder.lifecycle === 'draft' ? 'a pending draft' : 'a published item';
    const current = conflict.currentVersion === undefined ? '(withheld)' : conflict.currentVersion ?? 'null';
    conflict.message = `${request.type}/${request.name}: this save is a create (createOnly), but "${request.name}" `
        + `already exists ${where} as ${what} (current is ${current}). Nothing was written. Pick another name, `
        + 'or open the existing item to edit it.';
    return conflict;
}

/**
 * The create-only check: the marker naming the row of the save's name in the
 * target package, in either lifecycle; `undefined` when there is none. It
 * reads and never writes, so it is safe inside the put's transaction.
 */
export async function createOnlyTaken(
    repo: CreateOnlyHeadReader,
    ref: MetaRef,
    request: { packageId?: string | null; item?: unknown },
    at: { mode: 'draft' | 'publish'; member: string | null | undefined },
): Promise<CreateOnlyTaken | undefined> {
    // Inside the put's transaction the check reads under the name's lock, so
    // a writer of either lifecycle that is still open is waited for and its
    // row then seen; outside one this runs nothing.
    await repo.lockName?.(ref);
    const holder = await createOnlyHolder(repo, ref, {
        mode: at.mode, packageId: request.packageId, member: at.member, body: request.item,
    });
    return holder ? new CreateOnlyTaken(new ConflictError(ref, null, holder.hash), holder) : undefined;
}

/**
 * [#39998] The put of a `createOnly` save, with its check asked again inside
 * the put's transaction. The repository's lock already refuses a row of the
 * written lifecycle stored since the check (the write is pinned as a first
 * write); this re-read covers the other lifecycle, from inside the same
 * transaction the put commits in. A finding is thrown as the plain
 * {@link CreateOnlyTaken} marker, never as the built refusal: the refusal's
 * audit row would be inserted inside this transaction and rolled back with
 * it, so the door's catch builds it after the rollback.
 *
 * Under a level weaker than serializable (Postgres READ COMMITTED) the
 * re-read alone would miss a writer of the other lifecycle committing between
 * it and the put's insert, and both rows would land. The check therefore
 * reads under the store's lock on the name (`sys-metadata-name-lock.ts`),
 * which every put takes too: that writer either committed before the lock
 * was granted, and is seen, or waits until this transaction ends. Without a
 * check (`check` undefined: the save is not a create) it is the put alone,
 * unchanged. An engine with no `transaction` runs the check and the put back
 * to back.
 */
export async function createOnlyGuardedPut<T>(
    engine: unknown,
    check: (() => Promise<CreateOnlyTaken | undefined>) | undefined,
    put: () => Promise<T>,
): Promise<T> {
    if (!check) return put();
    const run = async (): Promise<T> => {
        const taken = await check();
        if (taken) throw taken;
        return put();
    };
    const transaction = (engine as { transaction?: (cb: () => Promise<T>) => Promise<T> } | null | undefined)?.transaction;
    return typeof transaction === 'function'
        ? retireOverlayCacheOnRollback(engine, () => transaction.call(engine, run))
        : run();
}
