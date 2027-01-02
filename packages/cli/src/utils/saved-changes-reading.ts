// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47834] What this run read of the changes people saved in Studio, asked
 * before a column is called undeclared.
 *
 * A field added in Studio is declared by a `sys_metadata` row and by nothing
 * else. Where that row, or the whole table, could not be read, its column looked
 * like one nobody uses, and `os migrate apply --allow-destructive` dropped it
 * with its values. So while an `object` or `object_extension` row is unread, no
 * destructive change is applied and no face of `os migrate` offers the command:
 * the rule an installed app that could not be read has had since #44990
 * (`./installed-packages-reading.ts`), over the other source of fields.
 *
 * The whole run is refused, not the unaccounted columns alone: one rule for both
 * sources, and nobody has to work out which part of a confirmed run was made.
 * Without the flag every other change is applied, and none of those deletes data.
 *
 * A saved record that is read and not in effect is the other case: its columns
 * are kept and nothing is refused (`./saved-field-columns.ts`).
 *
 * The reading is `ObjectQLPlugin`'s (`SavedMetadataReading`, `plugin.ts` in
 * `@objectstack/objectql`), found on the engine by symbol. ⚠️ Not an API: change
 * both sides together.
 */

import type { KeptSavedField } from './saved-field-columns.js';

const SAVED_METADATA_SLOT = Symbol.for('objectstack.objectql.savedMetadata');

/** The `savedChanges` member of the `--json` documents. */
export interface SavedChangesReading {
  /**
   * `read`: every saved object and object extension. `record_not_read`: all but the
   * ones in `notRead`. `store_not_read`: `sys_metadata` could not be read.
   * `not_asked`: this run did not read them, and `reason` says why.
   */
  state: 'read' | 'record_not_read' | 'store_not_read' | 'not_asked';
  /**
   * Beside `not_asked`, and `null` otherwise. The first three are the engine's
   * answer: its host reads no saved change, and `notRead` lists what is there.
   * `engine_does_not_say`: the host's engine is of a release before this reading.
   */
  reason: 'hydration_off' | 'no_protocol' | 'protocol_does_not_say' | 'engine_does_not_say' | null;
  notRead: Array<{ type: string; name: string; packageId: string | null }>;
  /** The saved `object` rows that are read and not in effect, with the fields each declares. */
  unservedObjects: Array<{ name: string; packageId: string | null; fields: string[] }>;
}

type EngineReading = Pick<SavedChangesReading, 'state' | 'notRead'> & Partial<SavedChangesReading>;
type Slot = { reading(): EngineReading | undefined; read(): Promise<EngineReading> };
const slotOf = (engine: unknown): Slot | undefined =>
  (engine as Record<symbol, Slot | undefined> | null | undefined)?.[SAVED_METADATA_SLOT];

/** The saved rows that decide which columns a table has. */
const DECLARES_COLUMNS: ReadonlySet<string> = new Set(['object', 'object_extension']);

/** Read the saved changes into the engine's registry, where its plugin's `start()` did not run. */
export async function readSavedChanges(engine: unknown): Promise<void> {
  await slotOf(engine)?.read();
}

/**
 * What the booted stack read. `null` where it has no engine: then it composed no
 * deployment and proposes nothing. An engine that answers no such question is
 * one of another release, and what it read is not known.
 */
export function savedChangesOf(kernel: unknown): SavedChangesReading | null {
  let engine: unknown;
  try {
    engine = (kernel as { getService?: (name: string) => unknown } | null)?.getService?.('objectql');
  } catch { return null; }
  if (engine === undefined || engine === null) return null;
  const slot = slotOf(engine);
  const { state, reason = null, notRead, unservedObjects = [] }: EngineReading = slot?.reading()
    ?? { state: 'not_asked', reason: slot === undefined ? 'engine_does_not_say' : null, notRead: [] };
  // A view or a flow that cannot be read declares no column.
  const declaring = notRead.filter((row) => DECLARES_COLUMNS.has(row.type));
  const settled = state === 'record_not_read' && notRead.length > 0 && declaring.length === 0;
  return { state: settled ? 'read' : state, reason, notRead: declaring, unservedObjects };
}

const isComplete = (reading: SavedChangesReading | null): boolean => reading === null || reading.state === 'read';

const nameOf = (row: SavedChangesReading['notRead'][number]): string =>
  `${row.type} '${row.name}'${row.packageId === null ? '' : ` of package ${row.packageId}`}`;

/** Why this run read no saved change, and what ends it. */
const NOT_ASKED: Record<NonNullable<SavedChangesReading['reason']> | 'unknown', { why: string; end: string }> = {
  engine_does_not_say: {
    why: 'the @objectstack/objectql this host uses is older than this command and does not say what it read',
    end: 'Update @objectstack/objectql in the project to the version of @objectstack/cli, and run this again.',
  },
  protocol_does_not_say: {
    why: 'the @objectstack/metadata-protocol this host uses is older than its @objectstack/objectql and does not say what it read',
    end: 'Update @objectstack/metadata-protocol in the project to the version of @objectstack/objectql, and run this again.',
  },
  hydration_off: {
    why: 'the ObjectQLPlugin of this host has an environmentId and does not set hydrateMetadataFromDb: true',
    end: 'If sys_metadata is in this kernel\'s own database (not in that of a control plane), and no other kernel shares its registry, set '
      + 'hydrateMetadataFromDb: true on that ObjectQLPlugin and run this again. The fields these definitions declare are then part of the answer. '
      + 'Otherwise do not set it, and run this on the host those definitions belong to.',
  },
  no_protocol: {
    why: 'this host has registerProtocol: false on its ObjectQLPlugin and nothing in its place that reads them',
    end: 'Remove registerProtocol: false, or add createMetadataProtocolPlugin() from @objectstack/metadata-protocol, and run this again.',
  },
  unknown: { why: 'its boot did not reach that step', end: 'The log above says why.' },
};

/** What was not read, as the subject of a sentence, and what to do about it. */
function describe({ state, reason, notRead }: SavedChangesReading): { what: string; fix: string } {
  if (state === 'store_not_read') {
    return {
      what: 'the changes saved in Studio (the table sys_metadata) could not be read',
      fix: 'The log above says why. Make the table readable again; where it is damaged, restore the database from a backup. '
        + 'Do not drop the columns by hand: they may hold the values of fields that people added.',
    };
  }
  if (state === 'not_asked') {
    const named = notRead.length === 0 ? '' : `, and there are some (${notRead.map(nameOf).join(', ')})`;
    const { why, end } = NOT_ASKED[reason ?? 'unknown'];
    return {
      what: `this run did not read the changes saved in Studio${named} (${why})`,
      fix: `${end} Do not drop the columns by hand: they may hold the values of fields that people added.`,
    };
  }
  return {
    what: notRead.length === 0
      ? 'some of the changes saved in Studio could not be read'
      : `${notRead.length} definition(s) saved in Studio could not be read (${notRead.map(nameOf).join(', ')})`,
    fix: 'The log above says what is wrong with each one. Correct it, in Studio or through the metadata API, or restore it '
      + 'from a backup. Delete it only if the fields it declares are no longer wanted: their columns, and the values in them, '
      + 'can be dropped after that. Do not drop a column by hand.',
  };
}

/** The same, for a caller that words the rest itself; `null` when everything was read. */
export const unreadSavedChanges = (reading: SavedChangesReading | null): { what: string; fix: string } | null =>
  (isComplete(reading) ? null : describe(reading!));

/** One warning for the head of a report, or `null` when everything was read. */
export function describeUnreadSavedChanges(reading: SavedChangesReading | null): string | null {
  if (isComplete(reading)) return null;
  const { what, fix } = describe(reading!);
  return `This answer is INCOMPLETE: ${what}, so a column of a field added there is listed as one nothing declares. ${fix}`;
}

/** The end of an answer that would say "nothing to do" had everything been read. */
export function incompleteSavedChanges(reading: SavedChangesReading | null, found: string): string | null {
  return isComplete(reading) ? null : `${found} in what could be read, but ${describe(reading!).what} (see above).`;
}

/** Why `apply --allow-destructive` is refused, or `null`. Asked only with a destructive change on the list. */
export function refusalWhileChangesUnread(reading: SavedChangesReading | null): string | null {
  if (isComplete(reading)) return null;
  const { what, fix } = describe(reading!);
  return `Refused: ${what}, so a destructive change above may delete the values of a field that people added. `
    + `Nothing was written; without --allow-destructive the other changes are applied. ${fix}`;
}

/** Say on each destructive entry that `apply` refuses it for now, in the place of a driver's own apply limit. */
export function limitDestructiveWhileChangesUnread<D extends { category: string }>(
  limits: Map<D, string>,
  drift: readonly D[],
  reading: SavedChangesReading | null,
): void {
  if (isComplete(reading)) return;
  for (const entry of drift) {
    if (entry.category !== 'destructive' || limits.has(entry)) continue;
    limits.set(entry, '"os migrate apply" refuses destructive changes while not all the changes saved in Studio are read '
      + '(named above): one of them may declare what this finding misses');
  }
}

/** The command an orphaned index's finding ends with (`schema-drift.ts`), which this run refuses. */
const INDEX_DROP_COMMAND = ' — "os migrate apply --allow-destructive" to drop it.';

/** The listing's line for an entry, without that command while the reading is not complete. */
export function withoutDropCommand<D extends { category: string }>(
  line: ((entry: D) => string) | undefined,
  reading: SavedChangesReading | null,
): ((entry: D) => string) | undefined {
  if (line === undefined || isComplete(reading)) return line;
  return (entry) => (entry.category === 'destructive' ? line(entry).replace(INDEX_DROP_COMMAND, '.') : line(entry));
}

const HOLD_KEY = Symbol.for('objectstack.driverSql.authoredFieldsHold');
type Held = Map<string, { report(): Promise<void>; keep(because: string): void }>;

/**
 * Run the held-back schema sync. The driver logs the undeclared columns of each
 * table it syncs with the command that drops them. Where the reading is not
 * complete it holds those lines (`held-drift-report.ts`, `@objectstack/driver-sql`),
 * and they are then said as something to keep. For a table with a kept column
 * nothing is said: the run's listing named each one, and which are kept.
 */
export async function syncKeepingUnread<T>(
  drivers: readonly unknown[],
  reading: SavedChangesReading | null,
  kept: readonly KeptSavedField[],
  sync: () => Promise<T>,
): Promise<T> {
  if (isComplete(reading) && kept.length === 0) return sync();
  const keeps = new Set(kept.map(({ table }) => table));
  const marked: Array<[Record<symbol, Held | undefined>, Held]> = [];
  for (const driver of drivers) {
    const mark = (driver as { driftWarned?: unknown } | null)?.driftWarned as Record<symbol, Held | undefined> | undefined;
    if (typeof mark !== 'object' || mark === null || mark[HOLD_KEY]) continue;
    marked.push([mark, mark[HOLD_KEY] = new Map()]);
  }
  try {
    return await sync();
  } finally {
    for (const [mark, held] of marked) {
      delete mark[HOLD_KEY];
      for (const [table, findings] of held) {
        if (!isComplete(reading)) findings.keep('not all the changes saved in Studio were read, and a field added there may use it.');
        else if (!keeps.has(table)) await findings.report(); // The listing has named each one, and which are kept.
      }
    }
  }
}
