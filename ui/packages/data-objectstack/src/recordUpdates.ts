/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The requests behind `updateRecords` (objectstack#45404): many records, each
 * with its own patch and version, sent as `updateMany` batches, and what became
 * of each one read off the answer.
 */
import { declaredUserMessage } from '@object-ui/core';
import type { RecordUpdate, RecordUpdateOutcome } from '@object-ui/types';

/** The most records the server takes in one batch (`RestServerConfig.batch.maxBatchSize`'s default). */
export const RECORDS_PER_UPDATE = 200;

/** The client's `data.updateMany`, as far as this reads it. */
export type UpdateMany = (
  resource: string,
  records: Array<{ id: string; data: unknown; expectedVersion?: string }>,
  options: { continueOnError: boolean; returnRecords: boolean },
) => Promise<unknown>;

interface AnsweredRow {
  id?: unknown;
  index?: unknown;
  success?: unknown;
  data?: unknown;
  errors?: unknown[];
  droppedFields?: Array<{ fields?: unknown } | null | undefined>;
}

const textOf = (value: unknown): string | undefined =>
  (typeof value === 'string' && value.trim() !== '' ? value : undefined);

/** Said where the server gave no message, so a reason is never empty. */
const NOT_UPDATED = 'Record was not updated';
const NOT_KNOWN = 'No answer says whether the record was updated';

/** A refusal's code, its whole message, and the words it marks for the end user. */
function reasonOf(refusals: ReadonlyArray<unknown>, unsaid: string): { code?: string; error: string; userMessage?: string } {
  const read = refusals.filter(Boolean) as Array<{ code?: unknown; message?: unknown }>;
  const joined = (texts: unknown[]) => texts.map(textOf).filter(Boolean).join('; ');
  const code = textOf(read[0]?.code);
  return {
    ...(code ? { code } : {}),
    error: joined(read.map((refusal) => refusal.message)) || unsaid,
    ...(read.some((refusal) => declaredUserMessage(refusal) !== null)
      ? { userMessage: joined(read.map((refusal) => declaredUserMessage(refusal) ?? refusal.message)) }
      : {}),
  };
}

/** The fields an answer says were not taken as sent, less those that hold what was sent anyway. */
function droppedOf(row: Pick<AnsweredRow, 'data' | 'droppedFields'>, sent: Record<string, unknown>): string[] {
  const names = (Array.isArray(row.droppedFields) ? row.droppedFields : [])
    .flatMap((event) => (Array.isArray(event?.fields) ? event.fields : []))
    .filter((name): name is string => typeof name === 'string' && name in sent);
  const stored = row.data as Record<string, unknown> | null | undefined;
  return Array.from(new Set(names)).filter((name) => !stored || JSON.stringify(stored[name]) !== JSON.stringify(sent[name]));
}

/**
 * What became of each asked record. A row the answer does not account for is
 * reported as not known, never as written.
 */
export function outcomesOf<T>(answer: unknown, asked: ReadonlyArray<RecordUpdate<T>>): RecordUpdateOutcome<T>[] {
  const rows = (answer as { results?: unknown } | null | undefined)?.results;
  const byIndex = new Map<number, AnsweredRow>();
  for (const [position, row] of (Array.isArray(rows) ? (rows as AnsweredRow[]) : []).entries()) {
    if (row) byIndex.set(typeof row.index === 'number' ? row.index : position, row);
  }
  return asked.map(({ id, data }, index) => {
    const row = byIndex.get(index);
    if (row?.success === true) {
      const dropped = droppedOf(row, data as Record<string, unknown>);
      return {
        id,
        ok: true as const,
        ...(row.data && typeof row.data === 'object' ? { record: row.data as T } : {}),
        ...(dropped.length > 0 ? { dropped } : {}),
      };
    }
    return { id, ok: false as const, ...reasonOf(row?.errors ?? [], row ? NOT_UPDATED : NOT_KNOWN), written: row ? ('no' as const) : ('unknown' as const) };
  });
}

/** Whether a failed request says that nothing of it was written: the server refused it whole. */
function refusedWhole(error: unknown): boolean {
  const status = (error as { httpStatus?: unknown } | null | undefined)?.httpStatus;
  return typeof status === 'number' && status >= 400 && status < 500;
}

/** What a failed request says of every record it carried. */
function failureOf(thrown: unknown, normalise: (error: unknown) => unknown) {
  const refused = refusedWhole(thrown);
  return {
    ...reasonOf([normalise(thrown)], refused ? NOT_UPDATED : NOT_KNOWN),
    written: refused ? ('no' as const) : ('unknown' as const),
  };
}

/** Send `records` batch after batch, each record judged alone. */
export async function sendRecordUpdates<T>(
  updateMany: UpdateMany,
  resource: string,
  records: ReadonlyArray<RecordUpdate<T>>,
  normalise: (error: unknown) => unknown,
): Promise<RecordUpdateOutcome<T>[]> {
  const outcomes: RecordUpdateOutcome<T>[] = [];
  for (let at = 0; at < records.length; at += RECORDS_PER_UPDATE) {
    const batch = records.slice(at, at + RECORDS_PER_UPDATE);
    try {
      const answer = await updateMany(
        resource,
        batch.map(({ id, data, ifMatch }) => ({ id, data, ...(ifMatch ? { expectedVersion: ifMatch } : {}) })),
        { continueOnError: true, returnRecords: true },
      );
      outcomes.push(...outcomesOf(answer, batch));
    } catch (thrown) {
      const failure = failureOf(thrown, normalise);
      outcomes.push(...batch.map(({ id }) => ({ id, ok: false as const, ...failure })));
    }
  }
  return outcomes;
}

/** The same through one `update` per record, for a client with no `updateMany`. */
export async function sendRecordUpdatesOneByOne<T>(
  update: (id: string, data: Partial<T>, ifMatch: string | undefined) => Promise<{ record: T; droppedFields?: unknown }>,
  records: ReadonlyArray<RecordUpdate<T>>,
  normalise: (error: unknown) => unknown,
): Promise<RecordUpdateOutcome<T>[]> {
  const outcomes: RecordUpdateOutcome<T>[] = [];
  for (const { id, data, ifMatch } of records) {
    try {
      const { record, droppedFields } = await update(id, data, ifMatch);
      const dropped = droppedOf({ data: record, droppedFields: droppedFields as AnsweredRow['droppedFields'] }, data as Record<string, unknown>);
      outcomes.push({ id, ok: true, record, ...(dropped.length > 0 ? { dropped } : {}) });
    } catch (thrown) {
      outcomes.push({ id, ok: false, ...failureOf(thrown, normalise) });
    }
  }
  return outcomes;
}
