// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every audited write leaves a `sys_audit_log` row, whatever its size: an entry
 * wider than the column that stores it is written in a bounded form.
 *
 * ## The rule
 *
 * `old_value`, `new_value` and `metadata` are JSON text of no declared length,
 * and a store's text column has an end ({@link TEXT_COLUMN_BYTES}). One
 * `beforeInsert` hook on the ledger, so every writer of it is held to the rule:
 * the CRUD mirror, the event writers of this package, and the services that
 * insert their own rows. On a store with no such end, and for an entry that
 * fits, the hook changes nothing.
 *
 * ## The bounded form
 *
 * An entry stays the JSON object it was, key by key. The largest members are
 * replaced, largest first and only until the entry fits, by a cut mark:
 *
 *     { "title": "Q3", "body": { "$truncated": { "bytes": 90112, "sha256": "…" } } }
 *
 *  - which fields were cut is read off the keys; the other members are whole;
 *  - `bytes` and `sha256` are of the full value: the UTF-8 bytes of a string,
 *    of the JSON text of anything else. A value held elsewhere can be shown to
 *    be the one recorded.
 *
 * The mark stands UNDER the field's own key on purpose. The ledger's read-time
 * field redaction (`audit-log-field-redaction.ts`) drops a snapshot key the
 * reader is not served, so a mark, its digest included, is served to exactly
 * the readers its value would have been. ⛔ Never a digest of a field, or of a
 * whole entry, in a column or under a key that redaction leaves in place: a
 * digest answers "is it X?" for a value the reader was refused.
 *
 * An entry that is too wide in the NUMBER of its members alone keeps the ones
 * that fit and says how many it left out, under `$truncated` itself. No field
 * is named so (`$` is no machine-name character), so redaction drops that key
 * for every narrowed reader. An entry that is not a JSON object becomes a
 * one-mark JSON array, which redaction withholds whole, as it did the entry.
 *
 * The seal (ADR-0154) commits to the stored text, so a bounded entry is sealed
 * and verified as any other.
 */

import { createHash } from 'node:crypto';

const LEDGER_OBJECT = 'sys_audit_log';

/** The ledger's unbounded JSON text columns: the object's `seal.valueFields`. */
export const LEDGER_ENTRY_COLUMNS = ['old_value', 'new_value', 'metadata'] as const;

/** The key a cut mark stands under. */
export const TRUNCATED_KEY = '$truncated';

/**
 * The most bytes one text column holds, by the driver's own `dialectName`.
 * MySQL's `TEXT` ends at 65,535 bytes; PostgreSQL's and SQLite's hold more than
 * one write can carry, so they are not named and nothing is cut there.
 */
const TEXT_COLUMN_BYTES: ReadonlyMap<unknown, number> = new Map([['mysql', 65_535]]);

/** Hooks run in ascending priority: after every other before-insert hook on the ledger, whenever it was registered. */
const BOUND_PRIORITY = Number.MAX_SAFE_INTEGER;

const byteLength = (text: string): number => Buffer.byteLength(text, 'utf8');

/** What stands in for a value that was cut: its size and digest. */
function cutMark(text: string, rest: Record<string, number> = {}): Record<string, unknown> {
  return {
    [TRUNCATED_KEY]: { ...rest, bytes: byteLength(text), sha256: createHash('sha256').update(text, 'utf8').digest('hex') },
  };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** `text` when it is at most `maxBytes` of UTF-8, else its bounded form (module header), which is. Pure. */
export function boundEntryText(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  const entry = parsed(text);
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return JSON.stringify([cutMark(text)]);

  // Each member as the bytes it takes: `"key":value,`.
  const members = Object.entries(entry).map(([key, value]) => {
    const name = `${JSON.stringify(key)}:`;
    const json = JSON.stringify(value);
    return { name, value, json, bytes: byteLength(name) + byteLength(json) + 1 };
  });
  let total = members.reduce((sum, m) => sum + m.bytes, 1); // `{`; the last comma's byte is the `}`
  for (const member of [...members].sort((a, b) => b.bytes - a.bytes)) {
    if (total <= maxBytes) break;
    const mark = JSON.stringify(cutMark(typeof member.value === 'string' ? member.value : member.json));
    const saved = byteLength(member.json) - byteLength(mark);
    if (saved <= 0) continue;
    member.json = mark;
    member.bytes -= saved;
    total -= saved;
  }
  if (total <= maxBytes) return `{${members.map((m) => m.name + m.json).join(',')}}`;

  // Too many members, even cut: keep those that fit beside the mark that counts the rest.
  const markOf = (omitted: number) => JSON.stringify(cutMark(text, { fields_omitted: omitted })).slice(1);
  let room = maxBytes - 1 - byteLength(markOf(members.length));
  const kept = members.filter((m) => m.bytes <= room && (room -= m.bytes) >= 0);
  return `{${kept.map((m) => `${m.name}${m.json},`).join('')}${markOf(members.length - kept.length)}`;
}

/** The engine slice the hook registers on, and asks which store holds the ledger. */
export interface AuditEntryBoundEngine {
  registerHook(event: string, handler: (ctx: any) => void | Promise<void>, options?: { object?: string; packageId?: string; priority?: number }): void;
  getDriverForObject?(object: string): unknown;
}

/**
 * Install the ledger's before-insert hook that keeps every entry within its
 * column. It runs last ({@link BOUND_PRIORITY}), so it bounds the entry every
 * other hook left. The store is asked on every insert, never cached: a driver
 * may be registered after this hook.
 */
export function installAuditEntryBound(engine: AuditEntryBoundEngine, packageId: string): void {
  engine.registerHook(
    'beforeInsert',
    (ctx: any) => {
      const driver = engine.getDriverForObject?.(LEDGER_OBJECT) as { dialectName?: unknown } | undefined;
      const maxBytes = TEXT_COLUMN_BYTES.get(driver?.dialectName);
      if (maxBytes === undefined) return;
      const data = ctx?.input?.data;
      for (const row of Array.isArray(data) ? data : [data]) {
        if (typeof row !== 'object' || row === null) continue;
        for (const column of LEDGER_ENTRY_COLUMNS) {
          const text = row[column];
          if (typeof text === 'string') row[column] = boundEntryText(text, maxBytes);
        }
      }
    },
    { object: LEDGER_OBJECT, packageId, priority: BOUND_PRIORITY },
  );
}
