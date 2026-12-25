/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
  records: Array<{ id: string; data: any; expectedVersion?: string }>,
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

/** A refusal's code, its whole message, and the words it marks for the end user. */
function reasonOf(refusals: ReadonlyArray<unknown>): { code?: string; error: string; userMessage?: string } {
  const read = refusals.filter(Boolean) as Array<{ code?: unknown; message?: unknown }>;
  const joined = (texts: unknown[]) => texts.map(textOf).filter(Boolean).join('; ');
  const code = textOf(read[0]?.code);
  return {
    ...(code ? { code } : {}),
    error: joined(read.map((refusal) => refusal.message)),
    ...(read.some((refusal) => declaredUserMessage(refusal) !== null)
      ? { userMessage: joined(read.map((refusal) => declaredUserMessage(refusal) ?? refusal.message)) }
      : {}),
  };
}

/** The fields a row's answer says were left out, less those that hold what was sent anyway. */
function droppedOf(row: AnsweredRow, sent: Record<string, unknown>): string[] {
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
    return { id, ok: false as const, ...reasonOf(row?.errors ?? []), written: row ? ('no' as const) : ('unknown' as const) };
  });
}

/** Whether a failed request says that nothing of it was written: the server refused it whole. */
function refusedWhole(error: unknown): boolean {
  const status = (error as { httpStatus?: unknown } | null | undefined)?.httpStatus;
  return typeof status === 'number' && status >= 400 && status < 500;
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
      const reason = reasonOf([normalise(thrown)]);
      const written = refusedWhole(thrown) ? ('no' as const) : ('unknown' as const);
      outcomes.push(...batch.map(({ id }) => ({ id, ok: false as const, ...reason, written })));
    }
  }
  return outcomes;
}

/** The same through one `update` per record, for a client with no `updateMany`. */
export async function sendRecordUpdatesOneByOne<T>(
  update: (id: string, data: Partial<T>, ifMatch: string | undefined) => Promise<T>,
  records: ReadonlyArray<RecordUpdate<T>>,
  normalise: (error: unknown) => unknown,
): Promise<RecordUpdateOutcome<T>[]> {
  const outcomes: RecordUpdateOutcome<T>[] = [];
  for (const { id, data, ifMatch } of records) {
    try {
      outcomes.push({ id, ok: true, record: await update(id, data, ifMatch) });
    } catch (thrown) {
      outcomes.push({ id, ok: false, ...reasonOf([normalise(thrown)]), written: refusedWhole(thrown) ? 'no' : 'unknown' });
    }
  }
  return outcomes;
}
