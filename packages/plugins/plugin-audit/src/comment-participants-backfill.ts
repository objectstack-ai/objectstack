// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored-row backfill of `sys_comment`'s platform-written participant
 * list and thread root (`comment-participants.ts`).
 *
 * Threads written before the list existed carry none, so a filter on
 * `participants` ("the threads involving me") does not find them until this
 * runs; replies written before the thread root existed carry none, and the
 * comment threads read counts them by following `parent_id` for those rows
 * until this stamps them. `os migrate comment-participants` is its door.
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
 * changes no comment's `updated_at`, and names nothing but the list and the
 * root. The walk pages over top-level comments by `id` and reconciles each
 * record's discussion once; a second walk then pages over the replies still
 * carrying no root (a discussion with no top-level comment left, whose
 * replies are all in no thread) and reconciles theirs.
 *
 * ## Idempotent, its own verification
 *
 * A list or root already equal to the rule's answer is not written, so a second run
 * changes nothing, and re-running and reading a clean report is the check. No
 * `sys_migration` flag is recorded: nothing gates irreversible behaviour on it.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import { COMMENT_THREAD_ROOT_COLUMN, reconcileCommentThreadParticipants } from './comment-participants.js';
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
  /** Rows whose stored list or thread root differed from the rule: rewritten (or, in dry-run, would be). */
  changed: number;
  /** Of those, the rows whose stored thread root differed (a subset of `changed`). */
  roots: number;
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
 * Bring every `sys_comment` thread's stored participant list, and every
 * reply's stored thread root, to the rule's answer. Dry-run by default;
 * `apply` writes. Idempotent.
 */
export async function backfillCommentParticipants(
  engine: CommentParticipantsBackfillEngine,
  logger: MigrationLogger,
  options: { apply?: boolean; pageSize?: number } = {},
): Promise<CommentParticipantsBackfillReport> {
  const apply = options.apply === true;
  const pageSize = options.pageSize && options.pageSize > 0 ? options.pageSize : COMMENT_PARTICIPANTS_BACKFILL_PAGE_SIZE;
  const report: CommentParticipantsBackfillReport = { apply, discussions: 0, threads: 0, changed: 0, roots: 0, failures: 0 };
  const seen = new Set<string>();
  // Every discussion with a top-level comment, then every one a reply with no
  // stored root is still on. Each discussion is reconciled once.
  if (await walkDiscussions(engine, logger, { parent_id: { $null: true } }, pageSize, apply, seen, report)) {
    await walkDiscussions(
      engine,
      logger,
      { $and: [{ parent_id: { $null: false } }, { [COMMENT_THREAD_ROOT_COLUMN]: { $null: true } }] },
      pageSize,
      apply,
      seen,
      report,
    );
  }

  logger.info?.(
    `[comment-participants-backfill] ${apply ? 'wrote' : 'would write'} ${report.changed} row(s) — ` +
      `${report.roots} reply thread root(s) among them — across ${report.threads} thread(s) in ` +
      `${report.discussions} record discussion(s)` +
      (report.failures > 0 ? ` (${report.failures} failed — re-run to finish)` : ''),
  );
  return report;
}

/**
 * Page over the comments `match` selects by `id`, reconciling the discussion
 * each one is on unless `seen` has it. `false` when a page could not be read
 * (counted): the run stops there.
 */
async function walkDiscussions(
  engine: CommentParticipantsBackfillEngine,
  logger: MigrationLogger,
  match: Record<string, unknown>,
  pageSize: number,
  apply: boolean,
  seen: Set<string>,
  report: CommentParticipantsBackfillReport,
): Promise<boolean> {
  let after: string | undefined;
  for (;;) {
    const where = after === undefined ? match : { $and: [match, { id: { $gt: after } }] };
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
      return false;
    }
    if (rows.length === 0) return true;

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
              `[comment-participants-backfill] failed to write the participants or thread root of ${COMMENT_OBJECT}/${commentId}: ` +
                `${(e as Error)?.message ?? String(e)}`,
            ),
        });
        report.threads += done.threads;
        report.changed += done.changed;
        report.roots += done.roots;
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
    if (rows.length < pageSize || typeof last !== 'string' || last === '') return true;
    after = last;
  }
}
