// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44569] A later step's opening `submit` row is not served on the approval
// timeline.
//
// Every request writes a `submit` action, the submitter as its actor, as it
// opens, whichever step of its approval it is (the opening write in
// `ApprovalService`). Only the FIRST request of an approval opens because a
// person submitted: every later one (the next of chained `approval` nodes, the
// next round after a resubmit, a step of a `subflow` child) is opened by the
// system as the approval moves on. Served as written, a record that went
// through four steps on one submission read four "Submitted · <submitter>"
// rows, three of them for acts the submitter never took.
//
// So the approvals door's timeline (`ApprovalService.listActions`, which the
// record's approvals panel merges per request and the request page draws)
// leaves out the opening `submit` row of a request that is not its
// approval's first on its record. The row above it already says why the step
// opened: the previous step's `approve`, or the person's own `resubmit`.
//
// Only the reading changes. `sys_approval_action` is the approval's immutable
// audit (ADR-0019): every row stays stored, and the generic data door (Setup's
// Approval Actions list, the export) serves them all, as do the readers of a
// request's own columns (`submitter_id` stays the person, #24817).
//
// "The approval" is the one ADR-0162 Execution item 7 names, the grouping
// `isFirstRequestOfApproval` and `overlapping-approvals.ts` already use: the
// request's root run (`root_run_id`), or its own run where no root run was
// recorded (a row stored before the stamp). A submission again after a reject
// or a recall starts a new run, so a new approval, and keeps its own row. A
// request no run opened is an approval of its own.
//
// "First" is by `created_at`, then `id`, as `superseded.ts` orders requests,
// so two requests opened the same instant (two branches of one run) read in
// one order and exactly one of them keeps its row.
//
// A leaf module: it imports nothing from `../approval-service.ts`.

import type { ApprovalEngine } from './options.js';
import { instantOf } from './run-step-log.js';

/** What the rule needs of the engine. */
type Reads = Pick<ApprovalEngine, 'find'>;

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** How many requests of one approval on one record are read: its steps and their rounds. */
const REQUESTS_OF_AN_APPROVAL = 500;

/** The columns of a request the rule reads. */
interface Opened {
  readonly id?: unknown;
  readonly object_name?: unknown;
  readonly record_id?: unknown;
  readonly root_run_id?: unknown;
  readonly flow_run_id?: unknown;
  readonly created_at?: unknown;
}

/** Whether `a` opened before `b`: by `created_at`, then `id`. */
function openedBefore(a: Opened, b: Opened): boolean {
  const at = instantOf(a.created_at);
  const bt = instantOf(b.created_at);
  if (at !== bt && !Number.isNaN(at) && !Number.isNaN(bt)) return at < bt;
  return String(a.id) < String(b.id);
}

/**
 * Whether request `requestId` opened after another request of its approval on
 * its record, so that the system, not a person, opened it. `false` for an
 * approval's first request, for a request no run opened, and for a request
 * that cannot be read; a failed read propagates to the caller.
 */
export async function opensLaterStep(engine: Reads, requestId: string): Promise<boolean> {
  const own = (await engine.find('sys_approval_request', {
    where: { id: requestId },
    fields: ['id', 'object_name', 'record_id', 'root_run_id', 'flow_run_id', 'created_at'],
    limit: 1,
    context: SYSTEM_CTX,
  }))?.[0] as Opened | undefined;
  if (!own) return false;
  const approval = own.root_run_id
    ? { root_run_id: own.root_run_id }
    : own.flow_run_id ? { flow_run_id: own.flow_run_id } : null;
  if (!approval) return false;
  const rows = await engine.find('sys_approval_request', {
    where: { object_name: own.object_name, record_id: own.record_id, ...approval },
    fields: ['id', 'created_at'],
    limit: REQUESTS_OF_AN_APPROVAL,
    context: SYSTEM_CTX,
  });
  return (Array.isArray(rows) ? rows : [])
    .some((r: Opened) => String(r?.id) !== String(own.id) && openedBefore(r, own));
}

/**
 * The thread of request `requestId` as the approvals door serves it: without
 * its opening `submit` row where the request is a later step of its approval
 * ({@link opensLaterStep}). Every other row is kept, in its order. A read that
 * fails keeps the thread whole: this is display, never a reason to fail the
 * read, and a reported failure is better served than a dropped row.
 */
export async function withoutLaterStepOpening<T extends { action?: unknown }>(
  engine: Reads,
  requestId: string,
  actions: T[],
  logger?: { warn?: (message: string, meta?: Record<string, unknown>) => void },
): Promise<T[]> {
  if (!actions.some((a) => a.action === 'submit')) return actions;
  try {
    if (!(await opensLaterStep(engine, requestId))) return actions;
  } catch (err: any) {
    logger?.warn?.('[approvals] could not read whether a request is a later step of its approval; its opening row is served', {
      request: requestId, error: err?.message ?? String(err),
    });
    return actions;
  }
  return actions.filter((a) => a.action !== 'submit');
}
