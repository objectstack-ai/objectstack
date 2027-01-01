// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47834] The columns of fields that only a saved record which is NOT IN EFFECT
 * declares: `os migrate plan` lists them and `os migrate apply` never drops
 * them, `--allow-destructive` included.
 *
 * An earlier release saved a change of an app's object as a whole `object` row.
 * No read serves such a row now (ADR-0131 D6), so its fields are declared by
 * nothing in effect and their columns still hold values. The row can be read and
 * says which fields, and no door removes it, so a refusal would never end: the
 * columns are kept instead, as an installed app's are
 * (`./installed-app-columns.ts`), and every other change goes ahead.
 */

import chalk from 'chalk';
import { StorageNameMapping } from '@objectstack/spec/system';
import { printInfo } from './format.js';
import type { SavedChangesReading } from './saved-changes-reading.js';
import type { SqlDriverLike } from './schema-migrate.js';
import { rotationBaseOf } from './unmanaged-tables.js';

type DriftEntry = Awaited<ReturnType<SqlDriverLike['detectManagedDrift']>>[number];

/** One column or index that is kept: the `keptSavedFields` member of the `--json` documents. */
export interface KeptSavedField {
  table: string;
  /** The saved field. */
  column: string;
  /** The index over it, where that is what is kept. */
  index: string | null;
  object: string;
}

/**
 * Take out of a drift reading the drop of a column, or of an index over it, that
 * a saved record which is not in effect declares as a field. What is left is
 * what `plan` proposes and `apply` may apply. A field the served object declares
 * too has no such drop, so the keeping ends when somebody declares it again.
 */
export function keepUnservedFields(
  reading: SavedChangesReading | null,
  found: readonly DriftEntry[],
): { drift: DriftEntry[]; kept: KeptSavedField[] } {
  const rows = new Map((reading?.unservedObjects ?? []).map((row) => [StorageNameMapping.resolveTableName({ name: row.name }), row]));
  const rowOf = (entry: DriftEntry) => rows.get(rotationBaseOf(entry.table) ?? entry.table);
  const undeclared = new Set(found
    .filter((d) => d.op.type === 'drop_column' && rowOf(d)?.fields.includes(d.op.column))
    .map((d) => `${d.table}.${d.column}`));
  const drift: DriftEntry[] = [];
  const kept: KeptSavedField[] = [];
  for (const entry of found) {
    const { op } = entry;
    const column = op.type === 'drop_column' ? op.column
      // The signature of the index as it stands: `UNIQUE (organization_id, code)`.
      : op.type === 'drop_index' && entry.category === 'destructive' ? entry.actual?.match(/\w+/g)?.find((c) => undeclared.has(`${entry.table}.${c}`))
        : undefined;
    if (column === undefined || !undeclared.has(`${entry.table}.${column}`)) drift.push(entry);
    else kept.push({ table: entry.table, column, index: op.type === 'drop_index' ? op.indexName : null, object: rowOf(entry)!.name });
  }
  return { drift, kept };
}

/** Why they are kept, and how to use the fields again. */
export const KEPT_SAVED_FIELDS_WHY =
  'An earlier release saved these fields on an app\'s object as a record of the whole object. The record is not damaged: '
  + 'such a record no longer takes effect, because an app\'s object is changed through a customization package now. To use a field '
  + 'again, add it under the same name to that object\'s customization in Studio. Only a name that ends in __c can be added there. For '
  + 'any other, the app itself can declare the field in its next version, or you add a field named <field>__c with a label of its own '
  + 'and copy the values into it ("os migrate unmapped-columns" reads them).';

/** What is kept, in one line of a start's log. */
export const keptSavedFieldsLine = (kept: readonly KeptSavedField[]): string =>
  `${kept.length} column(s) and index(es) are KEPT, and this start does not refuse over them: `
  + `${kept.map(({ table, column, index }) => `${table}.${index ?? column}`).join(', ')}. ${KEPT_SAVED_FIELDS_WHY}`;

/** Print what is kept. Nothing to print when there is none. */
export function printKeptSavedFields(kept: readonly KeptSavedField[]): void {
  if (kept.length === 0) return;
  printInfo(`${kept.length} column(s) and index(es) are KEPT, and "os migrate apply" does not drop them, with --allow-destructive either. ${KEPT_SAVED_FIELDS_WHY}`);
  for (const { table, column, index } of kept) console.log(chalk.dim(`      • ${table}.${column}${index === null ? '' : ` (index ${index})`}`));
  console.log('');
}
