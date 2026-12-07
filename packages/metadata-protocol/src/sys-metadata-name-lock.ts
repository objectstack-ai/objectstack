// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39998 follow-up] The store's lock on one metadata NAME: the writers of one
 * `(type, name)` take turns, whatever lifecycle (draft or published) and
 * whatever package each writes.
 *
 * ## Why the store needs it
 *
 * A create (`createOnly`) asks "no row of this name in the target package, in
 * ANY lifecycle", and asks it again inside the put's transaction
 * (`createOnlyGuardedPut` in `protocol-save-conflict.ts`). Under a store that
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
 * takes it first ({@link SysMetadataRepository.put}), and so does a create's
 * check before it reads (`createOnlyTaken`). A second writer of the name waits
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
 *   pooled connection), so it is not covered here.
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
    if (dialectOfDriver(driver as Parameters<typeof dialectOfDriver>[0]) !== 'postgres') return false;
    const execute = (driver as { execute?: (sql: string, params?: unknown[], opts?: unknown) => Promise<unknown> }).execute;
    if (typeof execute !== 'function') return false;
    await execute.call(driver, METADATA_NAME_LOCK_SQL, [metadataNameLockKey(ref)], { transaction: options.transaction });
    return true;
}
