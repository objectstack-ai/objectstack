// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The payload half of the number-comparand door's rewrite, for an update that
 * spells its row address twice.
 *
 * An imported table may key its rows by a number. The data API's by-id update
 * names the row in `where.id` and folds the same path id into the payload, so
 * both arrive as the text `'1'`. The `where` doors then read `where.id` by the
 * declared type of `id` and narrow it to the number `1`. Nothing reads the
 * payload's `id`: the write door leaves the engine-owned columns alone. One
 * address left the doors as two values, and the update dispatch, which compares
 * them by strict identity, refused every edit with `UPDATE_ID_MISMATCH`.
 *
 * The comparison is right and stays strict (`engine-update-dispatch.ts`): `42`
 * and `'42'` are two ids until the caller says otherwise. Here the caller wrote
 * one id twice and the ENGINE changed one of them, so the engine carries its own
 * change to the other. A caller who wrote two different ids is not reached.
 */

import { NUMERIC_VALUE_TYPES } from '@objectstack/spec/data';
import { isFederatedObject } from './federated-object.js';

type ScalarId = string | number | bigint | undefined;
type UpdateSchema = { fields?: Record<string, { type?: string } | undefined> } | undefined;

/**
 * `data` with its `id` in the form the `where` doors gave `where.id`, when the
 * caller wrote the two identically and the doors changed only the type. Pure:
 * the same reference comes back when there is nothing to carry, else a copy.
 *
 * @param declared - `where.id` as the caller wrote it, before the `where` doors.
 * @param read - `where.id` as the `where` doors left it.
 *
 * Left as sent, on purpose:
 *
 *  - A number that does not spell the text it was read from. The doors already
 *    leave text no number names exactly as it is (`exact-key-comparand.ts`);
 *    a second spelling (`'1.0'`) stays unequal and the dispatch refuses it.
 *  - `0`. A falsy id identifies no row on the dispatch ladder, while the text
 *    `'0'` does, so the payload keeps the spelling that still names the row.
 */
export function withPayloadIdAsWhereReadsIt<T>(data: T, declared: ScalarId, read: ScalarId): T {
  if (!read || declared === undefined || read === declared) return data;
  if (!data || typeof data !== 'object' || (data as { id?: unknown }).id !== declared) return data;
  if (String(read) !== String(declared)) return data;
  return { ...data, id: read };
}

/** An external object whose `id` is a number: its remote key may be an identity column. */
function isFederatedNumberKeyed(schema: UpdateSchema): boolean {
  return isFederatedObject(schema) && NUMERIC_VALUE_TYPES.has(schema?.fields?.id?.type ?? '');
}

/**
 * Whether a by-id payload on such an object holds no column to write: nothing,
 * or the row's address alone. The update is then a no-op that answers the
 * current record.
 */
export function holdsOnlyFederatedAddress(schema: UpdateSchema, data: Record<string, unknown>, boundId: unknown): boolean {
  return isFederatedNumberKeyed(schema) && !!data && typeof data === 'object'
    && Object.keys(data).every((key) => key === 'id' && Object.is(data.id, boundId));
}

/**
 * The by-id payload as an external table keyed by a number receives it: without
 * the key column when that key is only the row's address, spelled again.
 *
 * `SET id = 1 … WHERE id = 1` changes nothing where the platform made the
 * table, but a remote number key may be an identity column, and PostgreSQL
 * refuses any value assigned to a `GENERATED ALWAYS` one (`428C9`), the same
 * value included. So on such an object the address stays in the `WHERE` alone.
 *
 * Returns `data` itself for every other object, for an `id` that is not the
 * bound one, and for a payload with nothing else in it (a no-op, answered before
 * this is asked: {@link holdsOnlyFederatedAddress}). An external object keyed by text is one of the others: no
 * identity column holds text, and a plugin driver is handed the `id` there. The
 * caller's payload is never edited.
 */
export function withoutAddressOnFederatedWrite(
  schema: UpdateSchema,
  data: Record<string, unknown>,
  boundId: unknown,
): Record<string, unknown> {
  if (!isFederatedNumberKeyed(schema)) return data;
  if (!data || typeof data !== 'object' || !Object.is(data.id, boundId)) return data;
  const { id: _address, ...columns } = data;
  return Object.keys(columns).length > 0 ? columns : data;
}
