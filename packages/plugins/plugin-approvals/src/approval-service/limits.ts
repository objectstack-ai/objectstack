// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The bounds two of the service's walks take: the pending requests one
// deleted record can cancel ({@link RECORD_DELETE_CANCEL_LIMIT}) and the hops
// down a chain of parked runs ({@link VOIDED_RUN_CHAIN_MAX_HOPS}). A leaf
// module: it imports nothing from `../approval-service.ts`, which imports what
// it reads from here.

/**
 * [#13568] Bound on the pending requests one deleted record can carry into
 * `ApprovalService.cancelForDeletedRecord`.
 *
 * Not a safety valve like `lifecycle-hooks.ts`' `PENDING_LOCK_LIMIT` — that one
 * fails a WRITE closed when it cannot decide row by row, and there is no such
 * decision here: the delete has already landed, and going over the bound
 * cancels fewer rows rather than refusing anything. It exists so a pathological
 * row set cannot turn one delete into an unbounded write loop. In practice a
 * record carries one pending request (`sys_approval_request`'s own guard on
 * submit), so this is two orders of magnitude of headroom over the real shape.
 */
export const RECORD_DELETE_CANCEL_LIMIT = 200;

/**
 * [#37763] Bound on the walk `ApprovalService.voidedRunChain` takes down
 * a chain of parked runs, so a corrupt correlation cannot loop it. Equal to the
 * engine's own bound on a run's links to its parents (`MAX_DERIVATION_HOPS` in
 * service-automation's `root-run.ts`): a chain the engine can place is one
 * this walk can read.
 */
export const VOIDED_RUN_CHAIN_MAX_HOPS = 32;
