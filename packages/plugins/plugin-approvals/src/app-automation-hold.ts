// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * App automation that writes as the system is held from the decision of an
 * approval until its outcome is on the record.
 *
 * On an object that declares `closedStates`, a decided document does not change
 * between an approver's decision and the moment the outcome of the approval is
 * on the record. The lock hooks (`lifecycle-hooks.ts`) pass a system context,
 * because the platform writes in one; this module tells them which of those
 * contexts is an app's automation, and what the hold is for it.
 *
 * ## Which system writes are an app's automation
 *
 * A flow run is known by the run it carries (`provenance.flowRunId`). A hook,
 * an action body and a job (its connector pull included) carry the mark their
 * elevation is built with (`app-automation-elevation.ts`, `@objectstack/core`),
 * read off the write's own envelope. Anything else is the platform's.
 *
 * ## What the hold is for it
 *
 * The one stretch from a decision to its outcome, and nothing beside it: a
 * request that is still open is not asked, and neither is one that ended with
 * no decision. The hold ends with the write of the outcome itself, although the
 * marks of the requests are cleared a moment later: what that write sets off
 * reads the outcome on the record ({@link outcomeIsOnRecord}).
 *
 * ## What an approval's own write of the record sets off
 *
 * The approvals plugin writes the status and puts values back as the platform.
 * An app hook on that write runs before it is stored, or while the marks still
 * stand, so the write carries which approval makes it, and what it writes
 * ({@link asApprovalWrite}), and the hook's writes are judged by that
 * ({@link runsBehind}).
 */

import { appAutomationElevationOf } from '@objectstack/core';
import { statusFieldOf } from './approval-service/late-outcome.js';

type Row = Record<string, any>;
type SchemaReader = { getSchema?(object: string): unknown };

/** The runs a write carries, as the engine stamped them on its provenance. */
export interface WriterRuns {
  /** The run that makes the write (`flowRunId`). */
  run?: string;
  /** The root run of that run's tree (`flowRootRunId`). */
  root?: string;
}

/** The approval whose write of its record set this one off. */
interface ApprovalWrite {
  readonly request: Row;
  /** The `pending` of a request that opens, or the outcome of the approval. None for a step's decision, a send-back and what is put back. */
  readonly writes?: 'opening' | 'outcome';
}

/** One write by an app's automation that runs as the system. */
export interface AutomationWrite {
  readonly setOffBy?: ApprovalWrite;
}

/**
 * The context key of an approval's own write of its record. A symbol, as the
 * mark of an app's elevation is: no request can spell it, and it rides every
 * spread of the context into what the write sets off.
 */
const APPROVAL_WRITE: unique symbol = Symbol.for('objectstack.plugin-approvals.approvalWrite');

/** The option the engine's roll-up recompute writes the parent with (`SUMMARY_RECOMPUTE_WRITE`, objectql), by its registered key. */
const SUMMARY_RECOMPUTE_WRITE: unique symbol = Symbol.for('objectstack.objectql.summaryRecomputeWrite');

/** `context` for the approval of `request` to write its record with, and what it `writes` ({@link ApprovalWrite}). */
export function asApprovalWrite<C extends object>(context: C, request: Row | undefined, writes?: ApprovalWrite['writes']): C {
  return request ? { ...context, [APPROVAL_WRITE]: { request, ...(writes ? { writes } : {}) } satisfies ApprovalWrite } : context;
}

/** What the engine stamps on an update beside the fields it was handed. */
const STAMPED: ReadonlySet<string> = new Set(['id', 'updated_at', 'updated_by']);

/**
 * Whether the write of hook context `ctx` is the engine's recompute of a
 * roll-up: it carries the engine's option, and only fields whose value is the
 * engine's own. Those are the roll-ups and the stored computed fields: a field
 * with an `expression` that is not a `formula`, as the engine plans them
 * (`planStoredExpressions`, objectql). It works them out beside the roll-up
 * before any hook runs, and again after the last one, over whatever a hook wrote
 * there. Any other field is an app hook's, and the write is judged as its own.
 */
function recomputesRollUps(engine: SchemaReader, ctx: any): boolean {
  if (ctx?.input?.options?.[SUMMARY_RECOMPUTE_WRITE] !== true) return false;
  let fields: Record<string, { type?: unknown; expression?: unknown } | undefined> | undefined;
  try {
    fields = (engine.getSchema?.(String(ctx.object ?? ctx.objectName)) as { fields?: typeof fields } | undefined)?.fields;
  } catch {
    return false;
  }
  return Object.keys(ctx.input.data ?? {}).every((name) => {
    if (STAMPED.has(name)) return true;
    const field = fields?.[name];
    return field?.type === 'summary' || (!!field?.expression && field.type !== 'formula');
  });
}

/**
 * The app automation behind the write of hook context `ctx`, or `undefined`
 * where it is the platform's or a caller's.
 *
 * A roll-up the engine recomputes on a parent is the engine's own write,
 * whoever wrote the child: it runs after the child is stored, so a refusal
 * would leave the total wrong and the child in place.
 */
export function automationWriteOf(engine: SchemaReader, ctx: any): AutomationWrite | undefined {
  if (ctx?.session?.isSystem !== true) return undefined;
  const context = ctx.input?.options?.context;
  if (!ctx.provenance?.flowRunId && !appAutomationElevationOf(context)) return undefined;
  if (recomputesRollUps(engine, ctx)) return undefined;
  const setOffBy = context?.[APPROVAL_WRITE] as ApprovalWrite | undefined;
  return setOffBy ? { setOffBy } : {};
}

const timeOf = (row: Row): number => new Date(row?.created_at ?? '').getTime();

/**
 * The runs `write` counts as against `marked`, or `'passes'`. `ofRecord` says
 * that it writes the record itself, not one of its lines.
 *
 * A write that an approval's own write set off is that approval's: it passes
 * the approval's own hold, but for what its opening sets off, and against
 * another approval's hold it counts as one of its runs. Against an older
 * approval's hold it goes further, but for the opening again:
 *
 *  - it passes for the record;
 *  - it passes for a line where it is the newer outcome, on the status field of
 *    the older approval. The older outcome is not written over that one, and it
 *    would wait for a newer one that is refused. On another field the older
 *    outcome still lands, on the lines it was decided on.
 */
export function runsBehind(marked: Row, write: AutomationWrite, writer: WriterRuns, ofRecord: boolean): WriterRuns | 'passes' {
  const by = write.setOffBy;
  if (!by || writer.run || by.request.object_name !== marked.object_name || String(by.request.record_id) !== String(marked.record_id)) return writer;
  if (by.writes !== 'opening') {
    const own = by.request.id === marked.id || (!!marked.root_run_id && marked.root_run_id === by.request.root_run_id);
    const settlesBoth = by.writes === 'outcome' && statusFieldOf(marked) === statusFieldOf(by.request);
    if (own || ((ofRecord || settlesBoth) && timeOf(marked) < timeOf(by.request))) return 'passes';
  }
  return {
    ...(by.request.flow_run_id ? { run: String(by.request.flow_run_id) } : {}),
    ...(by.request.root_run_id ? { root: String(by.request.root_run_id) } : {}),
  };
}

/** Whether the approver of `marked` decided it: a request that was withdrawn or closed carries a mark until its record is put back. */
export const wasDecided = (marked: Row): boolean => marked?.status === 'approved' || marked?.status === 'rejected';

/**
 * Whether an outcome is on the record of `marked` already: its status field
 * reads a decision, or a value the object closes on. While an outcome is held
 * back the field reads `pending`, which the opening wrote. It may be the outcome
 * of a newer approval: that one closes the document, and the older outcome is
 * not written after it. Where the object does not close on the field, each
 * decision is written as it is made, so nothing is due. A record that cannot be
 * read answers no.
 */
export async function outcomeIsOnRecord(
  engine: SchemaReader & { find(object: string, options?: any): Promise<any[]> },
  marked: Row,
  systemContext: object,
): Promise<boolean> {
  const field = statusFieldOf(marked);
  if (!field) return false;
  try {
    const object = String(marked.object_name);
    const [record] = await engine.find(object, { where: { id: marked.record_id }, fields: ['id', field], limit: 1, context: { ...systemContext } });
    const value = record?.[field];
    if (value === 'approved' || value === 'rejected') return true;
    const closed = (engine.getSchema?.(object) as { closedStates?: Record<string, unknown> } | undefined)?.closedStates?.[field];
    return Array.isArray(closed) && closed.includes(value);
  } catch {
    return false;
  }
}
