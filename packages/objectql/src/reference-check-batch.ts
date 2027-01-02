// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45182] What the references named by the rows of ONE multi-row insert
 * answer, read in batches before the rows are judged.
 *
 * The write's reference check (`assertReferencesResolve`,
 * `engine-referential-integrity.ts`) judges a row at a time and a reference at
 * a time, and each costs two reads: the caller's read door, then the elevated
 * probe. 200 lines of one order read that order 400 times. Here the rows'
 * references are collected first and each target object is read with the same
 * two reads, once per {@link REFERENCE_BATCH_IDS} ids.
 *
 * ## The check itself does not move
 *
 * The rows are still judged one after another by `assertReferencesResolve`,
 * which asks its host the same questions in the same order. This module only
 * answers a question whose answer it already holds:
 *
 *  - **Which references are collected** is not written a second time. The
 *    collecting pass runs `assertReferencesResolve` over a host that notes each
 *    question and answers `null` ("could not be checked"), which refuses
 *    nothing.
 *  - **Only a record that was found is remembered.** Every other question is
 *    asked again on its own, as before: a missing or unreadable record, one in
 *    another organization, and a batch read that failed. So a refusal, its row
 *    and its fault come from the read that gave them before. A read door that
 *    fails without a declared server fault answers "missing"; remembering THAT
 *    would refuse the later rows for one failed read.
 *  - **The doors and their order are the same.** The caller's read door first,
 *    under the caller's own context, then the elevated, tenant-kept read of
 *    the records it returned, ban columns included for a user.
 *
 * ## What is not batched
 *
 *  - A target that lives in an external datasource: its key column may be a
 *    number or a uuid, where one malformed id fails the whole statement (and,
 *    on PostgreSQL, the transaction around it). An object the platform manages
 *    has a text key. A found external record is still remembered.
 *  - An id that is not a string, and a target only one id is named of: the
 *    single question is as cheap, and is remembered.
 *
 * The caller's read door is asked on the write's behalf (`askedByAWrite`,
 * `@objectstack/core`), as the single question asks it.
 *
 * The answers live as long as the insert's validation loop, which writes
 * nothing, and belong to one caller context.
 */

import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { askedByAWrite } from '@objectstack/core';
import { assertReferencesResolve, type ReferentialIntegrityHost } from './engine-referential-integrity.js';
import { isFederatedObject } from './federated-object.js';
import { ownerQuestionKey } from './owner-object-read-check.js';

/**
 * The most ids one batch read names, so that the bound-parameter count of a
 * statement stays far below every dialect's limit whatever the insert's size.
 */
export const REFERENCE_BATCH_IDS = 500;

/** The questions `assertReferencesResolve` asks its host about one reference. */
type Question = 'callerReadableReferenceExists' | 'callerReadableReferenceRow' | 'referenceExists' | 'referenceRow';

/** One question about one target object, and the ids it is asked of. */
interface Asked {
  readonly question: Question;
  readonly target: string;
  readonly extraFields: readonly string[];
  readonly ids: Set<string>;
}

/** The engine reads a batch is answered with. */
export interface ReferenceBatchReads {
  resolveObjectName(target: string): string;
  getObject(name: string): unknown;
  /** The caller's read door: which of `ids` it returns. Throws on a declared server fault. */
  callerReads(object: string, ids: readonly string[], context: ExecutionContext | undefined): Promise<ReadonlySet<string>>;
  find(object: string, query: EngineQueryOptions): Promise<unknown>;
  /** The elevated, tenant-kept context the existence probe reads under. */
  elevated(context: ExecutionContext | undefined): ExecutionContext;
}

const isCallerQuestion = (question: Question): boolean =>
  question === 'callerReadableReferenceExists' || question === 'callerReadableReferenceRow';
const isRowQuestion = (question: Question): boolean =>
  question === 'callerReadableReferenceRow' || question === 'referenceRow';

/** The found references of one multi-row insert. See the module header. */
export class BatchReferenceAnswers {
  private readonly asked = new Map<string, Asked>();
  /** By {@link keyOf}: the row a row question found, `true` for an existence question. */
  private readonly found = new Map<string, Record<string, unknown> | true>();
  /** [#48372] Whether a new owner may read the object, by {@link ownerQuestionKey}. */
  private readonly owners = new Map<string, boolean>();
  private collecting = true;

  /**
   * Collect the references of `rows` rows with `collect` (one
   * `assertReferencesResolve` per row, handed these answers), then read them.
   * `undefined` for a single row, whose check is unchanged.
   */
  static async read(
    reads: ReferenceBatchReads,
    context: ExecutionContext | undefined,
    rows: number,
    collect: (index: number, answers: BatchReferenceAnswers) => Promise<void>,
  ): Promise<BatchReferenceAnswers | undefined> {
    if (rows < 2) return undefined;
    const answers = new BatchReferenceAnswers();
    for (let i = 0; i < rows; i++) await collect(i, answers);
    answers.collecting = false;
    for (const asked of answers.asked.values()) await answers.readBatches(reads, context, asked);
    return answers;
  }

  /** The host `assertReferencesResolve` runs with: `host`, asked only what is not known yet. */
  over(host: ReferentialIntegrityHost): ReferentialIntegrityHost {
    return {
      get logger() { return host.logger; },
      find: (...a) => host.find(...a),
      callerReadableReferenceExists: (target, id, context) =>
        this.exists('callerReadableReferenceExists', target, id, () => host.callerReadableReferenceExists(target, id, context)),
      referenceExists: (target, id, context) =>
        this.exists('referenceExists', target, id, () => host.referenceExists(target, id, context)),
      callerReadableReferenceRow: (target, id, context, extraFields) =>
        this.row('callerReadableReferenceRow', target, id, extraFields, () => host.callerReadableReferenceRow(target, id, context, extraFields)),
      referenceRow: (target, id, context, extraFields) =>
        this.row('referenceRow', target, id, extraFields, () => host.referenceRow(target, id, context, extraFields)),
      ownerReadsObject: async (object, userId, organizationId) => {
        if (this.collecting) return null;
        const key = ownerQuestionKey(object, userId, organizationId);
        const answer = this.owners.get(key) ?? await host.ownerReadsObject(object, userId, organizationId);
        if (answer !== null) this.owners.set(key, answer);
        return answer;
      },
    };
  }

  private async exists(question: Question, target: string, id: unknown, ask: () => Promise<boolean | null>): Promise<boolean | null> {
    if (this.collecting) return this.note(question, target, id, []);
    const key = keyOf(question, target, id);
    if (this.found.has(key)) return true;
    const answer = await ask();
    if (answer === true) this.found.set(key, true);
    return answer;
  }

  private async row(
    question: Question, target: string, id: unknown, extraFields: readonly string[],
    ask: () => Promise<Record<string, unknown> | false | null>,
  ): Promise<Record<string, unknown> | false | null> {
    if (this.collecting) return this.note(question, target, id, extraFields);
    const key = keyOf(question, target, id);
    const known = this.found.get(key);
    if (known !== undefined && known !== true) return known;
    const answer = await ask();
    if (answer) this.found.set(key, answer);
    return answer;
  }

  /** Note a question of the collecting pass. `null` refuses nothing. */
  private note(question: Question, target: string, id: unknown, extraFields: readonly string[]): null {
    if (typeof id !== 'string') return null;
    const key = `${question}\u0000${target}`;
    let asked = this.asked.get(key);
    if (!asked) this.asked.set(key, asked = { question, target, extraFields, ids: new Set() });
    asked.ids.add(id);
    return null;
  }

  private async readBatches(reads: ReferenceBatchReads, context: ExecutionContext | undefined, asked: Asked): Promise<void> {
    if (asked.ids.size < 2) return;
    try {
      const object = reads.resolveObjectName(asked.target);
      const schema = reads.getObject(object) as { fields?: Record<string, unknown> } | undefined;
      if (!schema || isFederatedObject(schema)) return;
      const declared = schema.fields ?? {};
      const fields = ['id', ...asked.extraFields.filter((f) => f !== 'id' && f in declared)];
      const ids = [...asked.ids];
      for (let start = 0; start < ids.length; start += REFERENCE_BATCH_IDS) {
        const batch = ids.slice(start, start + REFERENCE_BATCH_IDS);
        const readable = isCallerQuestion(asked.question) ? await askedByAWrite(() => reads.callerReads(object, batch, context)) : new Set(batch);
        const existing = batch.filter((id) => readable.has(id));
        if (existing.length === 0) continue;
        const rows = await reads.find(object, { where: { id: { $in: existing } }, fields, context: reads.elevated(context) } as EngineQueryOptions);
        for (const row of Array.isArray(rows) ? rows as Array<Record<string, unknown>> : []) {
          if (typeof row?.id !== 'string' || !asked.ids.has(row.id)) continue;
          this.found.set(keyOf(asked.question, asked.target, row.id), isRowQuestion(asked.question) ? row : true);
        }
      }
    } catch {
      // A batch that could not be read answers nothing: each of its references
      // is asked on its own below, and that read's fault is the one reported.
    }
  }
}

/** `assertReferencesResolve`, asked through `answers` where the write holds some; without them, the check itself. */
export function resolveReferencesAnswered(
  this: ReferentialIntegrityHost,
  answers: BatchReferenceAnswers | undefined,
  ...check: Parameters<typeof assertReferencesResolve>
): Promise<void> {
  return assertReferencesResolve.apply(answers ? answers.over(this) : this, check);
}

function keyOf(question: Question, target: string, id: unknown): string {
  return `${question}\u0000${target}\u0000${typeof id}\u0000${String(id)}`;
}
