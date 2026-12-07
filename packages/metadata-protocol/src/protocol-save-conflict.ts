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
 * transaction ({@link createOnlyRefusal}, {@link createOnlyGuardedPut}).
 */

import { ConflictError } from '@objectstack/metadata-core';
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
 * row), built by {@link saveConflict} and re-worded for a create.
 */
export interface CreateOnlyHeadReader {
    headAt(
        ref: { org: string; type: string; name: string },
        opts: { state?: 'active' | 'draft'; packageId?: string | null; member?: string | null; body?: unknown },
    ): Promise<{ head: { hash: string } | null; packageId: string | null }>;
}

/** What {@link createOnlyRefusal} reads: the row found and where. */
interface CreateOnlyHolder {
    readonly lifecycle: 'active' | 'draft';
    readonly hash: string;
    readonly packageId: string | null;
}

async function createOnlyHolder(
    repo: CreateOnlyHeadReader,
    ref: { org: string; type: string; name: string },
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
 * The create-only refusal built from a `ConflictError` — the pre-write check's
 * own, or the store lock's when a row landed at the address after the check.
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
 * The refusal of a `createOnly` save whose name already has a row in the
 * target package, in either lifecycle; `undefined` when there is none.
 */
export async function createOnlyRefusal(
    host: Pick<ProtocolHost, 'saveConflict'>,
    repo: CreateOnlyHeadReader,
    ref: { org: string; type: string; name: string },
    request: { type: string; name: string; actor?: string; packageId?: string | null; item?: unknown },
    at: { mode: 'draft' | 'publish'; member: string | null | undefined },
    writeSource: string,
): Promise<Error | undefined> {
    const holder = await createOnlyHolder(repo, ref, {
        mode: at.mode, packageId: request.packageId, member: at.member, body: request.item,
    });
    if (!holder) return undefined;
    return createOnlyConflict(host, new ConflictError(ref, null, holder.hash), request, holder, writeSource);
}

/**
 * [#39998] The put of a `createOnly` save, with its check asked again inside
 * the put's transaction. The repository's lock already refuses a row of the
 * written lifecycle stored since the check (the write is pinned as a first
 * write); this re-read covers the other lifecycle, from inside the same
 * transaction the put commits in. Without a check (`check` undefined: the save
 * is not a create) it is the put alone, unchanged. An engine with no
 * `transaction` runs the check and the put back to back.
 */
export async function createOnlyGuardedPut<T>(
    engine: unknown,
    check: (() => Promise<Error | undefined>) | undefined,
    put: () => Promise<T>,
): Promise<T> {
    if (!check) return put();
    const run = async (): Promise<T> => {
        const refused = await check();
        if (refused) throw refused;
        return put();
    };
    const transaction = (engine as { transaction?: (cb: () => Promise<T>) => Promise<T> } | null | undefined)?.transaction;
    return typeof transaction === 'function'
        ? retireOverlayCacheOnRollback(engine, () => transaction.call(engine, run))
        : run();
}
