// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 29] The legacy-organization row filters, from
 * `ObjectStackProtocolImplementation`, moved out of `protocol.ts` whole: on a
 * database the ADR-0131 ceremony has not migrated, the rows that still belong
 * to one organization rather than to the environment.
 *
 *  - `legacyOrganizationRowsOf` — those rows of one table, read off the
 *    physical column through the table's driver (a read inside a transaction
 *    joins it: the one its context threads, else the engine's ambient one,
 *    {@link legacyOrganizationRowsRead}).
 *  - `withoutLegacyOrganizationRows` — a row list with those rows left out.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited; since then
 * `legacyOrganizationRowsOf` resolves its transaction through
 * {@link legacyOrganizationRowsRead}, which the repository reads too.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps each method — the published `dist/*.d.ts` lists its name,
 * docblock and declared signature — and its body is one literal of exactly
 * the {@link LegacyOrganizationRowsHost} members it reads, plus a `.call`.
 * The `engine` field is handed over as a getter, so each read finds it as it
 * stands at call time; `withoutLegacyOrganizationRows`'s call to
 * `legacyOrganizationRowsOf` is handed over as a closure, so it still reaches
 * the class method. Every caller keeps calling the class methods.
 *
 * What the bodies read from elsewhere, they import from where `protocol.ts`
 * imports it. Nothing re-exports this module, so the published surface does
 * not move.
 */

import { readLegacyOrganizationRows } from '@objectstack/metadata-core';
import type { ObjectStackProtocolImplementation } from './protocol.js';

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; each function's `this` is the `Pick` of
 * the members it reads. Each is typed AS the class member (an indexed access
 * on the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 */
export interface LegacyOrganizationRowsHost {
    readonly engine: ObjectStackProtocolImplementation['engine'];
    readonly legacyOrganizationRowsOf: ObjectStackProtocolImplementation['legacyOrganizationRowsOf'];
}

/** The body of `ObjectStackProtocolImplementation#withoutLegacyOrganizationRows`; the method's docblock there is its contract. */
export async function withoutLegacyOrganizationRows<R>(
    this: Pick<LegacyOrganizationRowsHost, 'legacyOrganizationRowsOf'>,
    table: string,
    rows: R[] | null | undefined,
    context?: unknown,
): Promise<R[]> {
    if (!rows || rows.length === 0) return rows ?? [];
    const legacy = await this.legacyOrganizationRowsOf(table, context);
    return legacy.size === 0 ? rows : rows.filter((row) => !legacy.has(String((row as { id?: unknown }).id)));
}

/** The body of `ObjectStackProtocolImplementation#legacyOrganizationRowsOf`; the method's docblock there is its contract. */
export function legacyOrganizationRowsOf(
    this: Pick<LegacyOrganizationRowsHost, 'engine'>,
    table: string,
    context?: unknown,
): Promise<ReadonlyMap<string, string>> {
    const { driver, options } = legacyOrganizationRowsRead(this.engine, table, context);
    return readLegacyOrganizationRows(driver, table, options);
}

/** The slice of the engine's ambient transaction store (ADR-0034) {@link legacyOrganizationRowsRead} reads. */
interface AmbientTransactionEngine {
    getDriverForObject?: (objectName: string) => unknown;
    txStore?: { getStore(): { transaction?: unknown; scope?: { driver?: unknown } } | undefined };
    isClosedUnitHandle?: (handle: unknown) => boolean;
}

/**
 * Where the legacy organization-row read of `table` runs: the table's driver,
 * and the transaction its statements join. The read goes to the driver
 * directly, past the engine's own reads, so it resolves the transaction the
 * way the engine resolves one for those reads (`buildDriverOptions`): the
 * handle `context.transaction` threads wins, and with none (or one whose unit
 * has closed) the engine's ambient transaction is joined. A write the engine
 * runs in `transaction()` holds the one connection a single-connection pool
 * (SQLite) has, and reads made inside it without a handle of their own wait
 * for a second one that never comes.
 *
 * The ambient handle is joined only by the driver that owns it (the
 * same-origin rule of `transactionCoversDriverFor`): a handle handed to
 * another driver runs the statement on the wrong connection. An engine with
 * no ambient store (a double) is read from `context` alone. Also read by the
 * repository's own legacy-row read (`SysMetadataRepository`).
 */
export function legacyOrganizationRowsRead(
    engine: unknown,
    table: string,
    context?: unknown,
): { driver: unknown; options: { transaction?: unknown } } {
    // A structural cast: nothing compiles against the engine's own `txStore`
    // and `isClosedUnitHandle`. A rename there falls back to the read with no
    // handle; the two SQLite pins of
    // `packages/runtime/src/form-save-legacy-organization-transaction.integration.test.ts`
    // ("a published form save into a pair completes while a legacy
    // organization row is stored", "a form draft saved into a pair and then
    // published completes with the organization column on disk") are what
    // would time out.
    const e = engine as AmbientTransactionEngine | null | undefined;
    const driver = e?.getDriverForObject?.(table);
    const closed = (handle: unknown): boolean =>
        typeof e?.isClosedUnitHandle === 'function' && e.isClosedUnitHandle(handle) === true;
    const explicit = (context as { transaction?: unknown } | undefined)?.transaction;
    if (explicit !== undefined && !closed(explicit)) return { driver, options: { transaction: explicit } };
    const store = typeof e?.txStore?.getStore === 'function' ? e.txStore.getStore() : undefined;
    const ambient = store?.transaction;
    if (ambient == null || closed(ambient)) return { driver, options: {} };
    const owner = store?.scope?.driver;
    if (owner !== undefined && owner !== driver) return { driver, options: {} };
    return { driver, options: { transaction: ambient } };
}
