// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39998 follow-up] The store's lock on one metadata NAME: the writers of one
 * `(type, name)` take turns, whatever lifecycle (draft or published) and
 * whatever package each writes.
 *
 * ## Why the store needs it
 *
 * A create (`createOnly`) asks "no row of this name in the target package, in
 * ANY lifecycle", and asks it again inside the put's transaction (`refusalAt`,
 * answered by `createOnlyTaken` in `protocol-save-conflict.ts`). Under a store that
 * is not serializable (PostgreSQL's default, READ COMMITTED) that re-read sees
 * only rows committed before it ran: a writer of the OTHER lifecycle that
 * commits between the re-read and the insert is not seen, and the create
 * lands beside it. Measured on PostgreSQL 16 by
 * `sys-metadata-name-lock.live-postgres.test.ts`: two creates of one name,
 * one draft and one published, both answered success and both rows stayed.
 *
 * No unique key can refuse it. The runtime's overlay indexes are one per
 * lifecycle (`migrations/overlay-index.ts`) because a draft beside its
 * published row is the ordinary edit flow; a key spanning both lifecycles
 * would refuse every first draft after a publish.
 *
 * ## What it is
 *
 * A transaction-scoped PostgreSQL advisory lock (`pg_advisory_xact_lock`),
 * taken on the transaction's own connection, keyed by the name. Every put
 * takes it first ({@link SysMetadataRepository.put}), before it reads the rows
 * that it and a create's check judge. A second writer of the name waits
 * for the first to commit or roll back, and its reads then see what the first
 * stored: a create is refused with the existing 409 `METADATA_CONFLICT` and
 * its audit row (`createOnlyConflict`); a plain save lands after it, as it
 * would have in that order. The lock ends with the transaction, so nothing is
 * ever released by hand and a crashed writer holds nothing.
 *
 * The key is `(type, name)`, not the package: a draft save naming no package
 * learns its package by a read, which must itself run under the lock. Two
 * packages' writers of one name therefore take turns too, and both still save
 * (ADR-0150 D2/D9: an item is its (package, name)).
 *
 * ## Where it is a no-op, and why that is honest
 *
 * - No transaction (the pre-check a door runs before opening one, or a driver
 *   that cannot open one): there is nothing for a transaction lock to cover,
 *   so no statement runs.
 * - Every dialect but PostgreSQL. SQLite (and the drivers on it) serializes
 *   writers in the database file. MySQL has no transaction-scoped named lock
 *   (`GET_LOCK` is session-scoped and would outlive the transaction on a
 *   pooled connection), so it is not covered here. On MySQL two creates of one
 *   name in two lifecycles can therefore both land: a known MySQL limit (ruled
 *   on #40196), documented as a dialect caveat in
 *   `content/docs/data-modeling/drivers.mdx` ("Concurrent metadata creates of
 *   one name").
 *
 * ## One writer, several names: one order ([#40196])
 *
 * A transaction that writes several names (a package publish promotes every
 * draft of the package in ONE transaction) takes one lock per name, and holds
 * each to its commit. Two such transactions that share two names and reach
 * them in opposite orders wait on each other: PostgreSQL breaks the cycle by
 * aborting one with `40P01` (deadlock detected), and that publish fails.
 * Measured on PostgreSQL 16 by `sys-metadata-name-lock.live-postgres.test.ts`.
 * The order they reach them in is not theirs to choose: a publish promotes in
 * the order its drafts are listed, which is the store's row order.
 *
 * So such a writer takes every lock it will need FIRST, in one global order,
 * before it writes anything ({@link lockMetadataNames}): the order of the
 * keys themselves. Two overlapping writers then ask for their shared names in
 * the same order, the second waits on the first's first shared name, and
 * neither ever holds a lock the other is waiting for. A lock taken again by
 * the put inside is the same transaction's own lock: PostgreSQL grants it at
 * once.
 */

import { createHash } from 'node:crypto';
import { dialectOfDriver } from '@objectstack/metadata-core';
import { legacyOrganizationRowsRead } from './protocol-legacy-organization-rows.js';

/** The statement, with its one binding: the key as a signed 64-bit integer. */
export const METADATA_NAME_LOCK_SQL = 'select pg_advisory_xact_lock(?::bigint)';

/**
 * The advisory-lock key of a name: the first 8 bytes of SHA-256 of a
 * namespaced, unambiguous spelling of `(type, name)`, as the signed 64-bit
 * integer `pg_advisory_xact_lock(bigint)` takes. A string, so no JavaScript
 * number rounds it on the way to the bind.
 */
export function metadataNameLockKey(ref: { type: string; name: string }): string {
    const spelling = `objectstack:sys_metadata:${JSON.stringify([ref.type, ref.name])}`;
    return BigInt.asIntN(64, BigInt(`0x${createHash('sha256').update(spelling).digest('hex').slice(0, 16)}`)).toString();
}

/**
 * Take the name's lock inside the open transaction: the one `context`
 * threads, else the engine's ambient one (the resolution the legacy
 * organization-row read uses, {@link legacyOrganizationRowsRead}). Answers
 * `true` when a lock was taken, `false` when this store needs none or there is
 * no transaction for it to cover. A failing statement throws: a write that
 * could not take its turn does not run.
 */
export async function lockMetadataName(
    engine: unknown,
    ref: { type: string; name: string },
    context?: unknown,
): Promise<boolean> {
    const { driver, options } = legacyOrganizationRowsRead(engine, 'sys_metadata', context);
    if (options.transaction === undefined) return false;
    // MySQL takes no lock here (see "Where it is a no-op"): its concurrent
    // same-name creates are a documented dialect caveat, not a gap to fill.
    if (dialectOfDriver(driver as Parameters<typeof dialectOfDriver>[0]) !== 'postgres') return false;
    const execute = (driver as { execute?: (sql: string, params?: unknown[], opts?: unknown) => Promise<unknown> }).execute;
    if (typeof execute !== 'function') return false;
    await execute.call(driver, METADATA_NAME_LOCK_SQL, [metadataNameLockKey(ref)], { transaction: options.transaction });
    return true;
}

/**
 * [#40196] Take the locks of several names inside the open transaction, all of
 * them, in ascending key order, each key once: the order every multi-name
 * writer shares, so two of them never wait on each other in a cycle (see
 * "One writer, several names" above). Answers how many locks were taken: 0
 * where {@link lockMetadataName} takes none (no transaction, a store that
 * needs none).
 */
export async function lockMetadataNames(
    engine: unknown,
    refs: Iterable<{ type: string; name: string }>,
    context?: unknown,
): Promise<number> {
    const byKey = new Map<string, { type: string; name: string }>();
    for (const ref of refs) {
        const key = metadataNameLockKey(ref);
        if (!byKey.has(key)) byKey.set(key, ref);
    }
    const keys = [...byKey.keys()].sort((a, b) => {
        const x = BigInt(a);
        const y = BigInt(b);
        return x < y ? -1 : x > y ? 1 : 0;
    });
    let taken = 0;
    for (const key of keys) {
        if (!(await lockMetadataName(engine, byKey.get(key)!, context))) return taken;
        taken += 1;
    }
    return taken;
}
