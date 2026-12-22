// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One grant is one `sys_record_share` row.
 *
 * What identifies a grant: the object, the record, the recipient's kind and id,
 * the source, and for a grant a rule made, the rule. A person's grant and each
 * rule's grant to the same recipient are therefore separate rows, and a grant
 * keeps its identity when its level, reason or organization changes.
 *
 * `grant_key` is a hash of those parts with one unique index on it, so two
 * callers that both found no row cannot both insert one. The columns themselves
 * cannot carry that index: `source_id` is empty on a person's grant, and every
 * driver keeps rows with an empty key part apart.
 *
 * A row stored before the column existed has no key, and the index does not
 * constrain it. Nothing here relies on a stored row having a key: a grant is
 * looked up by its parts, every row of it is withdrawn or replaced together,
 * and the key only decides between two inserts.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { openTransactionKind } from '@objectstack/objectql';

import { ACCESS_LEVELS, normalizeStoredAccessLevel } from './access-level.js';

/** The parts that identify one grant, as `sys_record_share` stores them. */
export interface ShareGrantParts {
  object_name: string;
  record_id: string;
  recipient_type: string;
  recipient_id: string;
  source: string;
  /** The rule behind a rule grant; absent on any other. */
  source_id?: string;
}

/** The key of the grant `parts` names. A JSON array keeps the parts apart, so no two grants spell one input. */
export function shareGrantKey(parts: ShareGrantParts): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify([
    parts.object_name, parts.record_id, parts.recipient_type, parts.recipient_id, parts.source, parts.source_id ?? null,
  ]))));
}

/** A level's place in the order of access, lowest first. */
export const accessLevelRank = (level: unknown): number => ACCESS_LEVELS.indexOf(normalizeStoredAccessLevel(level));

/**
 * The rows of one grant, the one to keep first: the widest level, then the
 * lowest id. Every caller that reduces a grant to one row picks by this order,
 * so two of them at once keep the same row.
 */
export function keptRowFirst<T extends { id: unknown; access_level?: unknown }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) =>
    accessLevelRank(b.access_level) - accessLevelRank(a.access_level) || (String(a.id) < String(b.id) ? -1 : 1));
}

/** `rows` gathered by grant under `keyOf`; a grant stored more than once keeps all its rows. */
export function rowsByGrant<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const grants = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const held = grants.get(key);
    if (held) held.push(row);
    else grants.set(key, [row]);
  }
  return grants;
}

/** Is this grant one row at `level`, with nothing left to write? */
export function isOneRowAt(rows: ReadonlyArray<{ access_level?: unknown }>, level: unknown): boolean {
  return rows.length === 1 && rows[0]!.access_level === level;
}

/** The engine surface {@link inSavepoint} reads an open transaction through. */
export interface SavepointEngine {
  transaction?<T>(callback: (trxCtx: any) => Promise<T>, baseContext?: any): Promise<T>;
}

/**
 * Run `write` under `context`, leaving an open transaction usable when the
 * unique key refuses it.
 *
 * A rule's grants are written inside the record write that caused them. On
 * PostgreSQL a refused statement ends the transaction it ran in, so there the
 * insert runs in a savepoint: the refusal rolls back to it, and the record
 * write goes on. The savepoint is the open transaction's own nested one, as
 * `SqlDriver` opens it. With no transaction open a refused insert ends nothing,
 * and `write` runs as it is.
 *
 * So it does under a transaction handle with no nested form (the memory driver,
 * MongoDB). MongoDB ends its transaction on a refused write, so there the whole
 * record write fails; it never leaves a second row.
 */
export async function inSavepoint<T>(
  engine: SavepointEngine,
  context: Record<string, unknown>,
  write: (context: Record<string, unknown>) => Promise<T>,
): Promise<T> {
  if (typeof engine.transaction !== 'function' || openTransactionKind(engine) === 'none') return write(context);
  return engine.transaction(async (open) => {
    const handle = (open as { transaction?: unknown } | undefined)?.transaction as
      { transaction?: (body: (nested: unknown) => Promise<T>) => Promise<T> } | undefined;
    return typeof handle?.transaction === 'function'
      ? handle.transaction((nested) => write({ ...context, transaction: nested }))
      : write(context);
  }, context);
}
