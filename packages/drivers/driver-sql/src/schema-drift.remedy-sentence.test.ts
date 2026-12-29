// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #23925 — the remedy sentence a destructive COLUMN entry's message ends with,
 * `os migrate apply --allow-destructive`, comes off the finding exactly, and
 * the message itself is the one the differ always wrote.
 *
 * `os migrate plan` takes the sentence off ({@link driftFindingWithoutRemedy})
 * only for an entry whose reporting driver declares it cannot apply it (the
 * Turso REMOTE face, which runs no SQLite table rebuild), and shows the
 * driver's limit in its place. Every other reader (the boot `[schema-drift]`
 * warning, the artifact-pinned boot gate, the plan's `--json` document, the
 * apply) keeps the message as written, so these pins hold both halves:
 *
 *  1. each destructive column entry's message, character for character as it
 *     was before the sentence was spelled once (`DESTRUCTIVE_COLUMN_REMEDY`);
 *  2. the finding without the sentence: the message minus exactly that tail,
 *     with no `--allow-destructive` left in it;
 *  3. every other message comes back unchanged, and so does a message that
 *     does not end with its op's sentence.
 */

import { describe, expect, it } from 'vitest';
import { diffManagedTable, driftFindingWithoutRemedy, type ManagedDriftEntry } from './schema-drift';

function only(entries: ManagedDriftEntry[], op: string): ManagedDriftEntry {
  const found = entries.filter((d) => d.op.type === op);
  expect(found, JSON.stringify(entries.map((d) => d.op.type))).toHaveLength(1);
  return found[0]!;
}

/** `code` declares the NOT NULL its column lacks; `memo` has a NOT NULL nobody declared; `legacy` is declared by nothing. */
const sqliteDrift = diffManagedTable({
  table: 't',
  fields: {
    code: { type: 'text', storage: { notNull: true } },
    memo: { type: 'text' },
  } as never,
  columns: [
    { name: 'code', type: 'text', nullable: true },
    { name: 'memo', type: 'text', nullable: false },
    { name: 'legacy', type: 'text', nullable: true },
  ],
  dialect: 'sqlite',
});

/** A width the declaration caps below the column's: PostgreSQL enforces a varchar length, SQLite does not. */
const postgresDrift = diffManagedTable({
  table: 't',
  fields: { name: { type: 'text', maxLength: 50 } } as never,
  columns: [{ name: 'name', type: 'character varying', nullable: true, maxLength: 100 }],
  dialect: 'postgres',
});

const CASES: Array<[op: string, entry: ManagedDriftEntry, message: string, finding: string]> = [
  [
    'tighten_not_null',
    only(sqliteDrift, 'tighten_not_null'),
    't.code: metadata declares `storage.notNull` but the column is nullable — existing nulls must be backfilled. Run "os migrate apply --allow-destructive".',
    't.code: metadata declares `storage.notNull` but the column is nullable — existing nulls must be backfilled.',
  ],
  [
    'drop_column',
    only(sqliteDrift, 'drop_column'),
    't.legacy: column exists in the database but not in metadata (orphaned) — "os migrate apply --allow-destructive" to drop it.',
    't.legacy: column exists in the database but not in metadata (orphaned)',
  ],
  [
    'narrow_varchar',
    only(postgresDrift, 'narrow_varchar'),
    't.name: metadata caps at 50 chars but the column allows 100 — narrowing may truncate. "os migrate apply --allow-destructive".',
    't.name: metadata caps at 50 chars but the column allows 100 — narrowing may truncate.',
  ],
];

describe('the destructive column entries: the message as always, and the finding without its remedy', () => {
  it.each(CASES)('%s', (_op, entry, message, finding) => {
    expect(entry.category).toBe('destructive');
    expect(entry.message).toBe(message);
    const bare = driftFindingWithoutRemedy(entry);
    expect(bare).toBe(finding);
    expect(bare).not.toContain('--allow-destructive');
    // Exactly the tail, nothing else: the finding plus the sentence is the message.
    expect(entry.message.startsWith(bare)).toBe(true);
  });
});

describe('every other message comes back unchanged', () => {
  it('a needs-confirm column entry (its remedy is not the --allow-destructive sentence)', () => {
    const relax = only(sqliteDrift, 'relax_not_null');
    expect(driftFindingWithoutRemedy(relax)).toBe(relax.message);
  });

  it('a message that does not end with its op\'s sentence is not cut', () => {
    const tighten = only(sqliteDrift, 'tighten_not_null');
    const reworded = { ...tighten, message: 't.code: written by some other build, with no remedy sentence.' };
    expect(driftFindingWithoutRemedy(reworded)).toBe(reworded.message);
  });
});

/**
 * The `safe` column entries of a declared field name the act per object kind:
 * a publish applies them only for an object authored in this environment (a
 * package object cannot be published here, and its install has no door for
 * these ops), so for a package object the message names `os migrate apply`.
 */
describe('the safe column entries name the remedy per object kind', () => {
  const safeDrift = diffManagedTable({
    table: 't',
    fields: {
      at: { type: 'datetime' },
      stars: { type: 'number' },
      name: { type: 'text', maxLength: 200 },
      owner: { type: 'lookup', reference: 'sys_user', defaultValue: 'current_user' },
    } as never,
    columns: [
      { name: 'at', type: 'date', nullable: true },
      { name: 'stars', type: 'integer', nullable: true },
      { name: 'name', type: 'character varying', nullable: true, maxLength: 100 },
      { name: 'owner', type: 'character varying', nullable: true, maxLength: 255, defaultValue: "'current_user'::character varying" },
    ],
    dialect: 'postgres',
  });

  const mysqlSafeDrift = diffManagedTable({
    table: 't',
    fields: { body: { type: 'textarea', maxLength: 100_000 } } as never,
    columns: [{ name: 'body', type: 'text', nullable: true }],
    dialect: 'mysql',
    varcharColumnChars: () => null,
  });

  it.each([
    'widen_date_to_datetime',
    'widen_integer_to_numeric',
    'widen_varchar',
    'widen_text_to_longtext',
    'drop_column_default',
  ])('%s', (op) => {
    const entry = only([...safeDrift, ...mysqlSafeDrift], op);
    expect(entry.category).toBe('safe');
    expect(entry.message).toContain(
      'For an object authored in this environment, publishing the object applies it; for an object a package ' +
        'provides (sealed, so it cannot be published here), run "os migrate apply", which applies it for either kind.',
    );
    // Not the sentence that told a package object's reader to publish it.
    expect(entry.message).not.toContain('publishing the object applies it, or run');
    // A safe entry carries no destructive remedy, so the finding is the message.
    expect(driftFindingWithoutRemedy(entry)).toBe(entry.message);
  });
});
