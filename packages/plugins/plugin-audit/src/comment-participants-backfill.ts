// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored-row backfill of `sys_comment`'s platform-written participant
 * list (`comment-participants.ts`).
 *
 * Threads written before the column existed carry no list, so a filter on
 * `participants` ("the threads involving me") does not find them until this
 * runs. `os migrate comment-participants` is its door.
 *
 * ## One derivation
 *
 * Each record's discussion is brought to the rule by
 * {@link reconcileCommentThreadParticipants}, the step the platform's own
 * after-write keeper runs, so a thread backfilled here and a thread written
 * today carry the same list.
 *
 * ## As the platform, through the migration door
 *
 * Rows are read and rewritten as the platform (a SYSTEM context); each rewrite
 * names the row's stored `updated_at` under `preserveAudit`, so the backfill
 * changes no comment's `updated_at`, and names nothing but the list. The walk
 * pages over top-level comments by `id` and reconciles each record's
 * discussion once.
 *
 * ## Idempotent, its own verification
 *
 * A list already equal to the rule's answer is not written, so a second run
 * changes nothing, and re-running and reading a clean report is the check. No
 * `sys_migration` flag is recorded: nothing gates irreversible behaviour on it.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import { reconcileCommentThreadParticipants } from './comment-participants.js';
import type { MigrationLogger } from './stored-metadata-body-migration.js';

const COMMENT_OBJECT = 'sys_comment';

const SYSTEM_CTX = { isSystem: true } as const;

/** Top-level comments read per page. */
export const COMMENT_PARTICIPANTS_BACKFILL_PAGE_SIZE = 500;

/** The engine surface the runner needs — the real data-engine contract's members. */
export type CommentParticipantsBackfillEngine = Pick<IDataEngine, 'find' | 'update'>;

/** What one backfill run did (or would do in dry-run). */
export interface CommentParticipantsBackfillReport {
  apply: boolean;
  /** Record discussions read. */
  discussions: number;
  /** Threads (top-level comments) in them. */
  threads: number;
  /** Rows whose stored list differed from the rule: rewritten (or, in dry-run, would be). */
  changed: number;
  /** A failed read, or a rewrite that threw (apply mode) — re-run to finish. */
  failures: number;
}

function asArray(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === 'object' && Array.isArray((result as { records?: unknown }).records)) {
    return (result as { records: Record<string, unknown>[] }).records;
  }
  return [];
}

/**
 * Bring every `sys_comment` thread's stored participant list to the rule's
 * answer. Dry-run by default; `apply` writes. Idempotent.
 */
export async function backfillCommentParticipants(
  engine: CommentParticipantsBackfillEngine,
  logger: MigrationLogger,
  options: { apply?: boolean; pageSize?: number } = {},
): Promise<CommentParticipantsBackfillReport> {
  const apply = options.apply === true;
  const pageSize = options.pageSize && options.pageSize > 0 ? options.pageSize : COMMENT_PARTICIPANTS_BACKFILL_PAGE_SIZE;
  const report: CommentParticipantsBackfillReport = { apply, discussions: 0, threads: 0, changed: 0, failures: 0 };
  const seen = new Set<string>();
  let after: string | undefined;
  for (;;) {
    const topLevel: Record<string, unknown> = { parent_id: { $null: true } };
    const where = after === undefined ? topLevel : { $and: [topLevel, { id: { $gt: after } }] };
    let rows: Record<string, unknown>[];
    try {
      rows = asArray(
        await engine.find(
          COMMENT_OBJECT,
          {
            where,
            fields: ['id', 'thread_id'],
            orderBy: [{ field: 'id', order: 'asc' }],
            limit: pageSize,
          },
          { context: SYSTEM_CTX },
        ),
      );
    } catch (e) {
      // A table this run could not read is NOT a clean table: counted, so the
      // run says so (and the door exits non-zero).
      report.failures += 1;
      logger.warn(
        `[comment-participants-backfill] could not read ${COMMENT_OBJECT} — its remaining threads were NOT ` +
          `examined: ${(e as Error)?.message ?? String(e)}`,
      );
      break;
    }
    if (rows.length === 0) break;

    for (const row of rows) {
      const threadId = typeof row.thread_id === 'string' ? row.thread_id : null;
      if (!threadId || seen.has(threadId)) continue;
      seen.add(threadId);
      report.discussions += 1;
      try {
        const done = await reconcileCommentThreadParticipants(engine, threadId, {
          apply,
          onRewriteFailure: (commentId, e) =>
            logger.warn(
              `[comment-participants-backfill] failed to write the participants of ${COMMENT_OBJECT}/${commentId}: ` +
                `${(e as Error)?.message ?? String(e)}`,
            ),
        });
        report.threads += done.threads;
        report.changed += done.changed;
        report.failures += done.failures;
      } catch (e) {
        report.failures += 1;
        logger.warn(
          `[comment-participants-backfill] could not read the discussion ${threadId} — its threads were NOT ` +
            `examined: ${(e as Error)?.message ?? String(e)}`,
        );
      }
    }

    const last = rows[rows.length - 1]?.id;
    if (rows.length < pageSize || typeof last !== 'string' || last === '') break;
    after = last;
  }

  logger.info?.(
    `[comment-participants-backfill] ${apply ? 'wrote' : 'would write'} ${report.changed} participant list(s) across ` +
      `${report.threads} thread(s) in ${report.discussions} record discussion(s)` +
      (report.failures > 0 ? ` (${report.failures} failed — re-run to finish)` : ''),
  );
  return report;
}
