// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#22559] The read gate on `sys_approval_request` at the GENERIC data door: a
 * read there returns only the requests the approvals door would serve the same
 * caller.
 *
 * ## The defect this closes
 *
 * The object declares `enable.apiMethods: ['get', 'list']`, so once an app
 * grants read on it — the natural way to put a record's approval history on
 * its page — the generic door served every request of the organization, the
 * payload snapshots of records the caller cannot open included. The approvals
 * door (`ApprovalService.listRequests` / `getRequest`) never did: it serves a
 * request to its participants, to the override actor, and — where a
 * deployment opted in per object — read-only to a reader of the record it is
 * about (#8652).
 *
 * ## One rule, two doors
 *
 * ⛔ Nothing here decides who may see a request. The answer is the approvals
 * service's own: {@link RequestVisibilitySource}, which the plugin reaches
 * with `requestVisibilitySourceOf(service)` (`approval-service.ts`, in-package
 * only) and which IS the approvals door's private `visibleRequestIds`: the
 * participant set (submitter, current approver, past actor), the override
 * actor's unrestricted view, and the record-reader tier, which stays default
 * OFF. This module only reads which record a query names, hands that to the
 * service, and ANDs the answer into the read.
 *
 * ⛔ This is deliberately NOT `plugin-audit`'s parent-record read gate (the
 * activity stream's shape), which keeps a row whenever its parent record is
 * readable. Here that would switch the record-reader tier on for every object,
 * against the ruling's default OFF.
 *
 * ## Which record a read names
 *
 * As on the approvals door, the record-reader tier answers only where a record
 * is named, and the gate reads the name off the query's conjunctive pins
 * ({@link pinnedEquality}):
 *
 *  - `object_name` and `record_id` both pinned — a record page's related list —
 *    is `listRequests` with `object` + `recordId`;
 *  - `id` pinned — `GET /data/sys_approval_request/ID` — is a request loaded by
 *    id, which carries its own anchor (`getRequest`);
 *  - anything else is untargeted, the participant set alone: the inbox's
 *    answer. A pin under `$or` / `$not` names nothing, so it reads untargeted —
 *    narrower, never wider.
 *
 * ## The narrowing
 *
 * Added as a conjunct of `ast.where` on `find`, `findOne`, `count` and
 * `aggregate`, so a list's `total` and a grouped count are narrowed exactly
 * like its rows. It is always a constraint on `id` built from the ids the
 * service returned, so it can only keep rows the service named:
 *
 *  - the unrestricted answer (`null`) adds nothing — Setup's all-requests list
 *    for an administrator is unchanged, and so is every read the approval
 *    engine makes as the system;
 *  - a read pinned to one id keeps that id when it is visible and nothing
 *    otherwise, so a by-id read never carries the caller's whole set;
 *  - any other read keeps `id` among the visible set; an empty set keeps
 *    nothing.
 *
 * Beside it, the rows are confined to the organizations the caller is a member
 * of ({@link RequestVisibilitySource.organizationsFor}), the unrestricted
 * answer included: an organization's administrator is served the requests of
 * the organizations they belong to.
 *
 * Fails CLOSED: a failed visibility answer denies the read (logged), and a
 * row with no participant and no admitted record is simply not in the set.
 * A context-less programmatic call on a bare kernel is not narrowed, as for
 * the sibling read seams: every real transport carries a context.
 *
 * ## What it composes with
 *
 * The other seams on this object stay as they were: the snapshot redaction
 * (`payload-redaction-middleware.ts`) narrows what a served row's
 * `payload_json` holds, and the snapshot query guard
 * (`payload-predicate-guard.ts`) refuses a query over it. The per-caller
 * `viewer` block declared under `attachedOnRead` is attached by the approvals
 * door only; a row served here never carries it, so every decision action's
 * `visible` predicate fails closed on this door, and a record reader admitted
 * by the tier is served the row read-only on both doors.
 *
 * ## "Waiting on me" (#32442, ruling 1B + 2B, record 6849636735)
 *
 * The console's My Pending list view, and an agent over MCP, ask for the
 * requests waiting on the caller as `status = pending` AND `pending_approvers`
 * contains `{current_user_id}` (the engine resolves the placeholder before this
 * gate runs, so the gate sees the caller's own id). Read literally, that misses
 * every slot the caller acts under without its user id: a `user` approver
 * authored as an email stores the email, a position nobody held at open time
 * stores `position:<p>` (`approver-address.ts`). So the gate answers that one
 * conjunct, where it pins the CALLER'S OWN id, with the approvals service's own
 * fold ({@link RequestVisibilitySource.waitingOnCallerIds}: the pending-approver
 * index over the caller's acting addresses, the set `listRequests` and the
 * decision methods read). ⛔ Still no rule here, and no second fold: the
 * conjunct becomes a constraint on `id` built from the ids the service
 * returned. Any other `pending_approvers` predicate (another user's id, a
 * substring) is left exactly as written. The participant narrowing below is
 * ANDed after it, as for every read.
 *
 * ## The child tables (#22589)
 *
 * A request's two child tables declare the same `get` / `list` shape:
 * `sys_approval_action`, the decision log (actor, decision, comment text), and
 * `sys_approval_approver`, the pending-approver index. On the approvals door
 * the decision log follows its request's visibility (`listActions` serves it
 * through `getRequest`, and a decision attachment through `authorizeFileRead`),
 * so the generic door applies that same answer to both tables, keyed by the
 * row's `request_id`: {@link bindRequestChildReadGates}. ⛔ Still no rule here —
 * the same source answers, and the conjunct is a constraint on `request_id`
 * built from the ids it returned. Which request a read names
 * ({@link requestChildReadTarget}):
 *
 *  - `request_id` pinned — a request's record page lists its Timeline this
 *    way — is the request loaded by id, which carries its own anchor
 *    (`listActions`);
 *  - `id` pinned — `GET /data/sys_approval_action/ID` — is the row loaded by
 *    id; the request it belongs to is the anchor, read by the source
 *    (`authorizeFileRead`'s question);
 *  - anything else is untargeted, the participant set alone.
 *
 * A read pinned to one request keeps it when visible and nothing otherwise;
 * any other read keeps `request_id` among the visible set. A row whose request
 * the caller may not see is not served, and by id answers as a missing one.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { pinnedEquality } from './payload-predicate-guard.js';
import { APPROVAL_REQUEST_OBJECT, type MiddlewareEngine } from './payload-redaction-middleware.js';

/** The engine reads this gate narrows. */
export const REQUEST_READ_OPS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/**
 * [#22589] A request's child tables served on the generic door, each row
 * keyed to its request by `request_id`.
 */
export const APPROVAL_REQUEST_CHILD_OBJECTS: readonly string[] = Object.freeze([
  'sys_approval_action',
  'sys_approval_approver',
]);

/** No real row matches it: the fail-closed conjunct. */
export const REQUEST_READ_DENY_ALL: Readonly<Record<string, unknown>> = Object.freeze({
  id: '__approval_request_not_visible__',
});

/**
 * The record a read names, in the approvals door's two spellings — plus, for a
 * child table, the row a read loads by id (`row`).
 */
export interface RequestReadTarget {
  object?: string;
  recordId?: string;
  requestId?: string;
  row?: { object: string; id: string };
}

/**
 * The one visibility definition the gate reads: the approvals service's,
 * written by `ApprovalService`'s constructor and reached through
 * `requestVisibilitySourceOf`. `null` is "every request in scope"; a set is the
 * ids the approvals door would serve the caller for a read naming `target`.
 * `target.row` names a child-table row loaded by id: the request it belongs to
 * is the anchor, as `requestId` is for a request loaded by id.
 */
export interface RequestVisibilitySource {
  visibleRequestIdsFor(
    context: ExecutionContext,
    target?: {
      object?: string | null;
      recordId?: string | null;
      requestId?: string | null;
      row?: { object: string; id: string } | null;
    },
  ): Promise<Set<string> | null>;
  /**
   * [#32442] The ids of the pending requests holding a slot the caller acts
   * under — the approvals door's "waiting on me", its own fold
   * (`approverRequestIds` over `actingAddresses`). Empty for a caller who acts
   * under nothing.
   */
  waitingOnCallerIds(context: ExecutionContext): Promise<readonly string[]>;
  /**
   * The conjunct on `organization_id` that keeps the rows of the organizations
   * the caller is a member of (`ApprovalOrgScope.memberships`), or `null` for a
   * caller the membership rule does not bound: a system context, a platform
   * administrator, a context that carries no membership set.
   */
  organizationsFor(context: ExecutionContext): Promise<Readonly<Record<string, unknown>> | null>;
}

/** The column whose `$contains` of the caller's own id asks "waiting on me". */
export const WAITING_ON_CALLER_COLUMN = 'pending_approvers';

const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * [#32442] `where` with each conjunct that asks for the requests waiting on
 * `userId` taken out: `pending_approvers: { $contains: userId }`, at the root or
 * inside a root `$and` (a conjunctive position, read as `pinnedEquality` reads
 * one). `matched` is false, and `where` comes back as it was, when there is
 * none. A predicate under `$or` / `$not`, or naming another id, is not one.
 */
export function splitWaitingOnCaller(where: unknown, userId: string): { where: unknown; matched: boolean } {
  let matched = false;
  const asks = (value: unknown): boolean =>
    isPlainRecord(value)
    && Object.keys(value).length === 1
    && typeof value.$contains === 'string'
    && value.$contains.trim() === userId;
  const walk = (condition: unknown): unknown => {
    if (!isPlainRecord(condition)) return condition;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(condition)) {
      if (key === WAITING_ON_CALLER_COLUMN && asks(value)) {
        matched = true;
        continue;
      }
      out[key] = key === '$and' && Array.isArray(value)
        ? value.map(walk).filter((sub) => !(isPlainRecord(sub) && Object.keys(sub).length === 0))
        : value;
    }
    return out;
  };
  if (!userId) return { where, matched: false };
  const rest = walk(where);
  return matched ? { where: rest, matched } : { where, matched: false };
}

/** `where` AND `filter`, an empty `where` dropped. */
function andWhere(where: unknown, filter: Readonly<Record<string, unknown>>): unknown {
  const empty = !where || (isPlainRecord(where) && Object.keys(where).length === 0);
  return empty ? filter : { $and: [where, filter] };
}

/**
 * The record a read of `sys_approval_request` names, read off its `where`:
 * `object` + `recordId` when both are pinned, `requestId` when only the id is,
 * `undefined` when the read is untargeted.
 */
export function requestReadTarget(where: unknown): RequestReadTarget | undefined {
  const object = pinnedEquality(where, 'object_name');
  const recordId = pinnedEquality(where, 'record_id');
  if (object !== null && recordId !== null) return { object, recordId };
  const requestId = pinnedEquality(where, 'id');
  if (requestId !== null) return { requestId };
  return undefined;
}

/**
 * [#22589] The request a read of child table `object` names, read off its
 * `where`: `requestId` when `request_id` is pinned, `row` when only the row's
 * own `id` is, `undefined` when the read is untargeted.
 */
export function requestChildReadTarget(object: string, where: unknown): RequestReadTarget | undefined {
  const requestId = pinnedEquality(where, 'request_id');
  if (requestId !== null) return { requestId };
  const id = pinnedEquality(where, 'id');
  if (id !== null) return { row: { object, id } };
  return undefined;
}

/**
 * The conjunct that confines a read to `visible`, or `null` to add none.
 * `column` holds a request id — `id` on the request object, `request_id` on a
 * child table — and `pinnedId` is the one request id the read already pins it
 * to, if any.
 */
export function requestVisibilityFilter(
  visible: ReadonlySet<string> | null,
  pinnedId: string | null,
  column: 'id' | 'request_id' = 'id',
): Readonly<Record<string, unknown>> | null {
  if (visible === null) return null;
  if (pinnedId !== null) return visible.has(pinnedId) ? { [column]: pinnedId } : REQUEST_READ_DENY_ALL;
  if (visible.size === 0) return REQUEST_READ_DENY_ALL;
  const ids = [...visible];
  return { [column]: ids.length === 1 ? ids[0] : { $in: ids } };
}

type GateLogger = { warn?: (msg: string, meta?: Record<string, any>) => void };

/**
 * One read gate on `object`: ask `source` about the request(s) a read names
 * and AND the answer into it as a constraint on `column`. Fails closed.
 */
function bindVisibilityGate(
  engine: MiddlewareEngine,
  object: string,
  column: 'id' | 'request_id',
  targetOf: (where: unknown) => RequestReadTarget | undefined,
  source: RequestVisibilitySource,
  logger?: GateLogger,
): void {
  engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    const ast = opCtx?.ast as { where?: unknown } | undefined;
    const context = opCtx?.context;
    if (!REQUEST_READ_OPS.has(opCtx?.operation) || !ast || !context) return next();
    let filter: Readonly<Record<string, unknown>> | null;
    try {
      // [#32442] "Waiting on me", answered with the service's own fold, before
      // the participant narrowing (which is ANDed below as for every read).
      const userId = context?.userId != null ? String(context.userId) : '';
      if (column === 'id' && userId) {
        const split = splitWaitingOnCaller(ast.where, userId);
        if (split.matched) {
          const waiting = await source.waitingOnCallerIds(context);
          ast.where = andWhere(split.where, requestVisibilityFilter(new Set(waiting), null, 'id') ?? REQUEST_READ_DENY_ALL);
        }
      }
      const visible = await source.visibleRequestIdsFor(context, targetOf(ast.where));
      filter = requestVisibilityFilter(visible, pinnedEquality(ast.where, column), column);
      if (filter !== REQUEST_READ_DENY_ALL) {
        const organizations = await source.organizationsFor(context);
        if (organizations) filter = filter ? { $and: [filter, organizations] } : organizations;
      }
    } catch (err: any) {
      logger?.warn?.('[approvals] request read gate could not resolve which approval requests the caller may see — the read is denied (fail closed)', {
        object, operation: opCtx.operation, error: err?.message ?? String(err),
      });
      filter = REQUEST_READ_DENY_ALL;
    }
    if (filter) ast.where = ast.where ? { $and: [ast.where, filter] } : filter;
    return next();
  }, { object });
}

/**
 * Register the gate on `sys_approval_request`. `source` is the approvals
 * service the plugin started.
 */
export function bindRequestReadGate(
  engine: MiddlewareEngine,
  source: RequestVisibilitySource,
  logger?: GateLogger,
): void {
  bindVisibilityGate(engine, APPROVAL_REQUEST_OBJECT, 'id', requestReadTarget, source, logger);
}

/**
 * [#22589] Register the gate on each of a request's child tables
 * ({@link APPROVAL_REQUEST_CHILD_OBJECTS}): a row is served only when the
 * request it belongs to is one `source` — the same approvals service — would
 * serve the caller.
 */
export function bindRequestChildReadGates(
  engine: MiddlewareEngine,
  source: RequestVisibilitySource,
  logger?: GateLogger,
): void {
  for (const object of APPROVAL_REQUEST_CHILD_OBJECTS) {
    bindVisibilityGate(engine, object, 'request_id', (where) => requestChildReadTarget(object, where), source, logger);
  }
}
