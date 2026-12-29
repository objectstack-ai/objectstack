// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app-authored elevation is judged by its caller's organization wall
 * (ADR-0095 D1, ADR-0123 D1/D2).
 *
 * App-authored automation elevates by declaration: an action body always, a
 * hook by `runAs: 'system'` (or a system context it inherits, or its
 * `ctx.api.sudo()`), a flow by `runAs: 'system'`, a scheduled job always. An action body and a hook
 * run `{ ...the caller's envelope, isSystem: true }`; a flow run's data nodes
 * run the envelope the automation engine builds from the run's own context
 * (`resolveRunDataContext`, service-automation: the user it runs for, that
 * user's active organization, membership set and posture rung). The data
 * middleware returns `next()` for `isSystem` ahead of every gate below it, the
 * Layer 0 tenant wall among them. Elevation lifts the caller's business rules (Layer
 * 1: object and field permissions, ownership, sharing); it does not lift the
 * organization wall. So the elevation's reads and writes are judged by the
 * organization wall of the caller they run for, the one the caller's plain
 * door composes.
 *
 * ## The caller's own wall
 *
 * The verdict is the caller's Layer 0, computed by the one ladder
 * (`computeTenantLayer0Verdict`) over the caller's own context and the
 * caller's own permission sets, so its exemptions are the plain door's: an
 * object outside tenancy, an object with no organization column, a platform
 * operator crossing the wall on an object whose posture permits it, and the
 * verified platform owner's read are answered as that door answers them.
 * Where this module applies the verdict to an operation:
 *
 * - a read takes the wall's filter on its predicate (the deny sentinel, the
 *   active organization, or the `group` membership set), and the verdict is
 *   recorded on the operation, so the engine's own driver scope follows it;
 * - a predicate write takes the same filter, so it matches only rows the
 *   caller's wall admits;
 * - a by-id write is checked against the row it names first, read inside the
 *   transaction the write carries: a row the caller's wall does not admit
 *   answers as a row that is not there;
 * - an insert with no active organization on a walled tenant object is
 *   refused;
 * - a write whose own data names an organization the wall does not admit, and
 *   an update whose own data empties a row's organization, are refused —
 *   judged for every caller;
 * - a write is judged again as it will be stored, as the plain door judges
 *   it: the rows the write's before-hooks leave are held to the same rule
 *   (the engine's `postHookWriteImageCheck` seam, its judging half only —
 *   the system strips stay off), so an organization a hook writes onto the
 *   row is judged as one the write sent;
 * - the option bag's tenant keys (`tenantId`, `tenantIds`, which the engine
 *   hands its driver as given) never widen the elevation past the wall: a
 *   write (an insert included) whose bag names an organization the wall does
 *   not admit, or clears the key, is refused, and a read whose bag does is
 *   answered by the read rule — the wall is composed onto its predicate, as
 *   the plain door's is. The bag a before-hook leaves — set, replaced or
 *   handed back — is judged by the same rule where the engine builds the
 *   driver's options (`OperationContext.driverTenantScopeCheck`): a write's is
 *   refused, a read's is narrowed to what the wall admits. The engine asks
 *   the check only for keys beyond the scope it itself projects for the
 *   caller (its active organization, or under `group` its memberships), so a
 *   bag inside that scope passes. A bag beyond it, or one that clears a key,
 *   is judged against the verdict where one is worked out, and against the
 *   caller's active organization alone where none is (a caller with an
 *   active organization, whose wall the engine already projects);
 * - a caller the wall DENIES — no active organization under `isolated`, an
 *   empty membership set under `group`, a person outside every organization
 *   under `single` (ADR-0093 D8.1, as amended) — reads nothing (zero rows, no
 *   error). Its delete and purge are answered by that read rule, as its plain
 *   door answers them (ADR-0123 D2): a predicate delete matches nothing, and a
 *   by-id delete answers as a row that is not there (`404`). Every other write
 *   is refused `403 PERMISSION_DENIED`, naming the missing active organization
 *   (ADR-0123 D4).
 *
 * The wall reads Layer 0 alone: the permission sets are loaded only where they
 * decide a platform operator's crossing. When the context lacks the facts the
 * wall reads (a decided segment, a hook under a platform write that names a
 * user), they are resolved for the caller by the one resolver the request
 * path uses (`resolveUserAuthzGrants`), once per flow run
 * ({@link RunCallerFactsMemo}). A system run whose own user is its caller
 * carries that user's membership set and rung from run setup.
 *
 * ## On behalf of a delegator (ADR-0090 D10)
 *
 * A caller that acts on behalf of a delegator (`onBehalfOf.userId`) is bounded
 * by the delegator's organization reach as well as its own, as its plain door
 * bounds it: elevation lifts neither wall. The delegator is resolved and
 * vetted by the plain door's own prologue half (`resolveVettedDelegator`), so a
 * delegator who does not exist, or whose membership does not back the active
 * organization, refuses the operation with the plain door's refusals, every
 * verb included. Otherwise the verdict is the intersection of the two walls
 * (`intersectTenantLayer0Verdicts`) and the filter their AND, applied by every
 * rule above, and an insert's landing keys are judged every one
 * (`judgesEveryExplicitKey`). Where the delegator narrows the caller's wall,
 * the operation is always judged by that verdict (the engine projects the
 * caller's wall alone), and a refusal the delegator's wall decides names the
 * delegator. Where it narrows nothing (an agent acting for its own user, a
 * delegator who holds every organization the caller does), the operation
 * answers as the caller's own does. The recycle bin's `purge` and `empty`,
 * which carry neither a predicate nor an id, take the verdict as recorded,
 * which scopes the bin's removal; its `restore` writes rows the wall cannot
 * judge ahead of time, and is refused where the delegator narrows. The
 * delegator is resolved for enforcement (the grants resolver's cache, no
 * explain-only provenance), once per operation, beside the caller's own
 * Layer 0. An elevation that names a delegator and carries no caller of its
 * own is judged as its plain door judges that context: with no principal at
 * all (no user, no position, no permission set) it is refused, and otherwise
 * it is bounded by its own wall and the delegator's. A caller that acts for
 * nobody is unchanged.
 *
 * ## Which elevations: the predicate the identity refusal reads
 *
 * `isSystem` AND (`flowRunId` OR the app-automation elevation mark) —
 * {@link elevationSource}, the predicate the identity-assignment and
 * append-only refusals beside it read. A platform writer's own system context
 * (the seeders, better-auth and its reconciliation, a plugin's boot work, the
 * audit writer's `platformSystemApi`) carries neither and is unchanged.
 *
 * ## Which elevations have a caller
 *
 * The rule is the caller's door, so it binds an elevation that carries one:
 * a principal (`userId`), or the guest entry's envelope (ADR-0138). An
 * elevation with no caller at all — a job (which runs as system, for the
 * organization it declares or for none), a scheduled run, a record-change run fired
 * by a write that carried no user — has no door and no active organization to
 * miss, and is unchanged, in every segment: a run that began for no caller
 * stays unjudged after a human decision too, though the decider is then its
 * attribution user, and so does a run a write of such a segment starts; a run
 * that began for a caller goes on being judged by that caller's wall
 * (`runCallerOf`, `@objectstack/core`). A run a guest's write began is judged
 * as the guest entry in every segment, with the guest's own organization
 * facts, and so is a run a write of its decided segment starts: the decider
 * is the attribution user, and never widens the boundary.
 *
 * ## The organization a bulk write's event names
 *
 * A predicate update or delete is announced by one event, whose organization
 * is read off the verdict recorded on the operation and nothing else. Two
 * elevations are held to an organization by the engine's own driver scope and
 * are not judged here: an ordinary caller's (an active organization and a
 * membership set, below the platform operator's rung), and a flow run's that
 * runs for no caller and carries an organization (a schedule that declares
 * one). For those two the verdict of that scope is recorded, and only where it
 * names an organization ({@link recordBoundOrganization}): nothing is composed
 * onto the predicate and nothing is refused, so the rows the write reaches are
 * the ones it reached. A job's operation, a write that names or empties the
 * organization in a run with no caller, and a federated object there record
 * nothing.
 */

import { isOutsideEveryOrganization, isRunCallerGuest, POSTURE_LADDER, rlsOperationForVerb, runCallerOf } from '@objectstack/core';
import type { TenancyPosture, TenantLayer0Verdict } from '@objectstack/spec/security';

import { PermissionDeniedError } from './errors.js';
import { undeclaredExternalScopeWriteRefusal } from './external-organization-scope.js';
import { RLS_DENY_FILTER } from './rls-compiler.js';
import { andComposeLayers, intersectTenantLayer0Verdicts } from './tenant-layer.js';
import { ELEVATION, SUBJECT, elevationSource, type ElevationSource } from './flow-system-identity-write-refusal.js';
import { extractSingleId } from './security-plugin-addressed-writes.js';

/** The verbs judged as writes: `rlsOperationForVerb` maps `purge`, `transfer` and `restore` onto them. */
const WRITE_CLASS: ReadonlySet<string> = new Set(['insert', 'update', 'delete']);

/** The removal class (`delete`, and `purge` mapped onto it): answered by the read rule when the wall denies. */
const REMOVAL = 'delete';

/** The organization column the wall's filters and a payload name. */
const ORGANIZATION_FIELD = 'organization_id';

/** An elevation with a caller, and that caller's own context. */
export interface AppAutomationWallCaller {
  source: ElevationSource;
  /** The elevated context as the caller's plain door reads it: `isSystem` off, everything else kept. */
  callerContext: Record<string, unknown>;
  /**
   * A decided flow segment judged by the user its run began for: the
   * segment's own facts are its decider's, so the engine's projection of them
   * is not the caller's wall, and the wall is always asked.
   */
  decided?: true;
}

/**
 * The caller an app-authored elevation runs for, or `undefined` for every
 * other context: a user's own (not elevated), a platform writer's (no run, no
 * mark), an elevation that carries no caller, and a flow run that began for no
 * caller, in every segment.
 */
export function appAutomationWallCaller(context: unknown): AppAutomationWallCaller | undefined {
  if (!context || typeof context !== 'object') return undefined;
  const source = elevationSource(context as { isSystem?: unknown; flowRunId?: unknown });
  if (!source) return undefined;
  // A decided flow segment names the user its run began for (`runCallerOf`):
  // `null` when the run began for no caller, which stays unjudged in every
  // segment; otherwise that user, not the decider, is the caller — and the
  // facts the segment carries are not that user's, so none of them is kept.
  const runCaller = runCallerOf(context);
  if (runCaller === null) return undefined;
  // [ADR-0138] A segment of a run a guest's write began, which names a user
  // (the decider, or the writer of a decided segment whose write started it):
  // the guest is the caller, with the guest's own organization facts the mark
  // carries, judged as the guest entry is before the decision. The segment's
  // user is its attribution user, and none of its facts is the guest's.
  if (isRunCallerGuest(runCaller)) {
    const {
      userId: _u, tenantId: _t, positions: _p, permissions: _s, permissionSetAddresses: _a,
      accessible_org_ids: _o, posture: _r, principalKind: _k, email: _e, ...rest
    } = context as Record<string, unknown>;
    return {
      source,
      callerContext: {
        ...rest,
        principalKind: 'guest',
        positions: [],
        permissions: [],
        ...(runCaller.tenantId !== undefined ? { tenantId: runCaller.tenantId } : {}),
        ...(runCaller.accessible_org_ids !== undefined ? { accessible_org_ids: [...runCaller.accessible_org_ids] } : {}),
        isSystem: false,
      },
      decided: true,
    };
  }
  if (runCaller !== undefined && runCaller !== (context as { userId?: unknown }).userId) {
    const { positions: _p, permissions: _s, permissionSetAddresses: _a, accessible_org_ids: _o, posture: _r, principalKind: _k, ...rest } =
      context as Record<string, unknown>;
    return { source, callerContext: { ...rest, userId: runCaller, isSystem: false }, decided: true };
  }
  const c = context as { userId?: unknown; principalKind?: unknown };
  const hasCaller = isPrincipal(c.userId) || c.principalKind === 'guest';
  // [ADR-0090 D10] An elevation that names a delegator acts for someone, so it
  // is not system work that runs for no caller: it is judged as its plain door
  // judges the same context (see `principalLessDelegatedRefusal`).
  if (!hasCaller && !actsOnBehalfOfDelegator(context as Record<string, unknown>)) return undefined;
  return { source, callerContext: { ...(context as Record<string, unknown>), isSystem: false } };
}

function isPrincipal(userId: unknown): userId is string {
  return typeof userId === 'string' && userId !== '';
}

/**
 * A context with no principal of its own: no user, no position, no permission
 * set — the plain door's principal-less test (`isPrincipalLessContext`,
 * ADR-0096 D5), read here without the guest entry, which `appAutomationWallCaller`
 * keeps as a caller.
 */
function isPrincipalLess(context: Record<string, unknown>): boolean {
  const positions = Array.isArray(context.positions) ? context.positions : [];
  const permissions = Array.isArray(context.permissions) ? context.permissions : [];
  return positions.length === 0 && permissions.length === 0 && !isPrincipal(context.userId) && context.principalKind !== 'guest';
}

function carriesActiveOrganization(context: Record<string, unknown>): boolean {
  const tenantId = context.tenantId;
  return tenantId !== undefined && tenantId !== null && tenantId !== '';
}

/**
 * Does this context call for the wall's own verdict? True when it carries no
 * active organization, no membership set, or an empty one (the states the
 * wall can deny, or where the caller's union is not carried), and for a
 * platform operator (whose crossing is the wall's to decide). Every other
 * caller is judged by the engine's projection of the same verdict.
 */
export function callerMayLackOrganization(callerContext: Record<string, unknown>): boolean {
  if (!carriesActiveOrganization(callerContext)) return true;
  const set = callerContext.accessible_org_ids;
  if (!Array.isArray(set) || set.length === 0) return true;
  return callerContext.posture === 'PLATFORM_ADMIN';
}

/**
 * Does the context carry the facts the caller's Layer 0 is judged on? The
 * membership set always; and either the permission sets, or a carried posture
 * rung below the platform operator's — the only rung whose crossing the
 * permission sets decide (ADR-0099 D1). A run that carries its caller's set and
 * rung (run setup seeds both) is judged on them with no resolution.
 */
export function carriesDoorFacts(callerContext: Record<string, unknown>): boolean {
  if (!Array.isArray(callerContext.accessible_org_ids)) return false;
  if (Array.isArray(callerContext.permissions)) return true;
  const rung = callerContext.posture;
  return typeof rung === 'string' && rung !== 'PLATFORM_ADMIN' && (POSTURE_LADDER as readonly string[]).includes(rung);
}

/** The refusal: the standard catalog's `PERMISSION_DENIED`, naming what is missing. */
export function appAutomationOrganizationWallRefusal(
  source: ElevationSource,
  object: string,
  operation: string,
  callerContext: Record<string, unknown>,
): PermissionDeniedError {
  // [ADR-0123 D4] The sentence names what is missing: the guest entry has no
  // organization the deployment could derive, a person outside every
  // organization lacks a membership (ADR-0093 D8.1, as amended), every other
  // denied caller an active organization.
  const guest = !isPrincipal(callerContext.userId) && callerContext.principalKind === 'guest';
  const whom = guest
    ? `the guest entry ${SUBJECT[source]} runs for`
    : `the user ${SUBJECT[source]} runs for`;
  const missing = guest
    ? 'resolves no organization'
    : isOutsideEveryOrganization(callerContext)
      ? 'holds no current membership in any organization'
      : 'has no active organization';
  const remedy = guest
    ? 'A guest acts only in the organization the deployment derives for it.'
    : isOutsideEveryOrganization(callerContext)
      ? 'A membership in the organization restores access.'
      : 'Join or select an active organization and retry.';
  return new PermissionDeniedError(
    `[Security] Access denied: '${object}' is scoped to an organization, and ${whom} ${missing} — ` +
      `so this ${operation} has no organization to act in, and ${ELEVATION[source]} does not lift the ` +
      `organization wall. ${remedy}`,
    { operation, object },
    `[ADR-0123 D2] An app-authored elevation is judged by its caller's organization wall: the caller's ` +
      `Layer 0 leaves '${object}' no organization for this ${operation}, so the elevation's ` +
      'reads resolve to nothing, its delete and purge match nothing, and its other writes are refused. System work ' +
      'that runs for no caller is unaffected.',
  );
}

/**
 * Whose organization wall refuses: the caller's own, or — for a caller acting
 * on behalf of a delegator — the delegator's, where the caller's own wall
 * alone would have admitted what the delegator's does not.
 */
type RefusingWall = 'caller' | 'delegator';

/** How a refusal the delegator's wall decides names it, and the rule it states. */
function delegatorWallSentence(source: ElevationSource): string {
  return (
    `outside the organizations of the delegator ${SUBJECT[source]} acts on behalf of, and ${ELEVATION[source]} ` +
    `does not lift the delegator's organization wall. An operation on behalf of a delegator reaches only the ` +
    `organizations both the caller and the delegator may act in.`
  );
}

/** The refusal of a write naming an organization the caller's wall, or its delegator's, does not admit. */
function landingRefusal(source: ElevationSource, object: string, operation: string, wall: RefusingWall = 'caller'): PermissionDeniedError {
  if (wall === 'delegator') {
    return new PermissionDeniedError(
      `[Security] Access denied: this ${operation} names an organization for a '${object}' record ` + delegatorWallSentence(source),
      { operation, object, field: ORGANIZATION_FIELD },
    );
  }
  return new PermissionDeniedError(
    `[Security] Access denied: this ${operation} names an organization for a '${object}' record that the user ` +
      `${SUBJECT[source]} runs for may not write in, and ${ELEVATION[source]} does not lift the organization wall.`,
    { operation, object, field: ORGANIZATION_FIELD },
  );
}

/**
 * [ADR-0090 D10] The refusal of an elevation that names a delegator and
 * carries no principal of its own (no user, no position, no permission set),
 * as the plain door refuses that context.
 */
function principalLessDelegatedRefusal(source: ElevationSource, object: string, operation: string): PermissionDeniedError {
  return new PermissionDeniedError(
    `[Security] Access denied: this ${operation} on '${object}' acts on behalf of a delegator under ` +
      `${ELEVATION[source]}, and its context carries no principal of its own (no user, no position, no permission ` +
      `set), so there is no caller to bound it. Pass the caller's execution context: ${ELEVATION[source]} does not ` +
      `lift the walls of the caller and of the delegator it acts for.`,
    { operation, object },
  );
}

/**
 * [ADR-0090 D10] The refusal where the delegator's wall leaves an operation on
 * behalf of it no organization: a write other than a delete or purge, and a
 * recycle-bin verb that carries no predicate to hold the deny on.
 */
function delegatorDeniedRefusal(source: ElevationSource, object: string, operation: string): PermissionDeniedError {
  return new PermissionDeniedError(
    `[Security] Access denied: '${object}' is scoped to an organization, and no organization the user ` +
      `${SUBJECT[source]} runs for may act in is one the delegator it acts on behalf of may act in, so this ` +
      `${operation} has no organization to act in, and ${ELEVATION[source]} does not lift the delegator's ` +
      `organization wall. Act on behalf of a delegator who is a member of the caller's active organization.`,
    { operation, object },
  );
}

/**
 * [ADR-0090 D10] The refusal of the recycle bin's `restore` on behalf of a
 * delegator whose wall narrows the caller's: the entry's rows are written
 * back as they were stored, so the wall cannot hold them to the delegator's
 * organizations ahead of time.
 */
function delegatedRestoreRefusal(source: ElevationSource, object: string, operation: string): PermissionDeniedError {
  return new PermissionDeniedError(
    `[Security] Access denied: this ${operation} of a '${object}' recycle-bin entry writes its rows back in the ` +
      `organization they were deleted from, which the wall cannot hold to the delegator's organizations ahead of ` +
      `time — the delegator ${SUBJECT[source]} acts on behalf of holds fewer organizations than the caller, and ` +
      `${ELEVATION[source]} does not lift the delegator's organization wall. Restore the entry as the caller, or ` +
      `on behalf of a delegator who holds the caller's organizations.`,
    { operation, object },
  );
}

/** The refusal of an update that would leave a row in no organization. */
function removalRefusal(source: ElevationSource, object: string, operation: string): PermissionDeniedError {
  return new PermissionDeniedError(
    `[Security] Access denied: this ${operation} would leave a '${object}' record in no organization, which the ` +
      `user ${SUBJECT[source]} runs for may not do, and ${ELEVATION[source]} does not lift the organization wall.`,
    { operation, object, field: ORGANIZATION_FIELD },
  );
}

/** A payload row that NAMES an organization (an absent or empty value is the stamp's to fill). */
function namesOrganization(row: Record<string, unknown>): boolean {
  const value = row[ORGANIZATION_FIELD];
  return value !== undefined && value !== null && value !== '';
}

/** A payload row of an update that SETS the organization column empty. */
function emptiesOrganization(row: Record<string, unknown>): boolean {
  if (!Object.prototype.hasOwnProperty.call(row, ORGANIZATION_FIELD)) return false;
  const value = row[ORGANIZATION_FIELD];
  return value === null || value === '';
}

/** The caller's own Layer 0 for one operation, as the plain door computes it. */
export interface CallerLayer0Answer {
  layer0: Record<string, unknown> | null;
  tenantLayer0Verdict: TenantLayer0Verdict;
  /** A platform operator's crossing, and nothing else, made the verdict `none` (ADR-0095 D3). */
  crossedByPlatformAdmin?: boolean;
  /**
   * The verdict is `deny` because the external object states no organization
   * scope (ADR-0015 §10), under this posture — not because the caller lacks
   * an organization; the refusal names the undeclared scope.
   */
  undeclaredExternalScopePosture?: TenancyPosture;
}

/** What {@link applyAppAutomationOrganizationWall} reads, supplied by the security plugin. */
export interface AppAutomationWallDeps {
  /** Is the object federated (ADR-0015)? The engine withholds every driver scope there. */
  isFederated(object: string): boolean;
  /** The caller's context with the door's facts resolved, when it does not carry them. */
  completeCaller(callerContext: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** The caller's own Layer 0 for the operation. */
  callerLayer0(callerContext: Record<string, unknown>, object: string, operation: string): Promise<CallerLayer0Answer>;
  /**
   * [ADR-0090 D10] The Layer 0 of the delegator an on-behalf-of caller acts
   * for, over the delegator's own context; `null` for a caller that acts for
   * nobody. Throws the on-behalf-of prologue's own refusals: a delegator who
   * does not exist, or whose membership does not back the organization the
   * operation runs in.
   */
  delegatorLayer0(callerContext: Record<string, unknown>, object: string, operation: string): Promise<CallerLayer0Answer | null>;
  /**
   * Does the row the write names lie inside `layer0`? Read as the platform, by
   * the wall's predicate alone, inside the transaction the write itself
   * carries on `context` — a row the write's own transaction wrote is there.
   */
  rowInScope(object: string, id: string | number | bigint, layer0: Record<string, unknown>, context: unknown): Promise<boolean>;
  /** The answer for a by-id write of a row the caller's wall does not admit: the door's not-found. */
  notFound(object: string, id: string | number | bigint, context: unknown): Error;
}

/**
 * The caller facts the wall resolves, memoised for one flow run: a run's
 * operations share their caller, so its membership set and grants are
 * resolved once per run, not once per operation. Keyed by the run, the user
 * and the active organization; never across runs, and never for an operation
 * that belongs to no run. Bounded and short-lived, and a failed resolution is
 * not kept, so the next operation asks again.
 */
export class RunCallerFactsMemo<T> {
  private readonly entries = new Map<string, { at: number; value: Promise<T> }>();

  constructor(
    private readonly maxEntries = 256,
    private readonly ttlMs = 60_000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  resolve(flowRunId: unknown, userId: string, tenantId: string | undefined, load: () => Promise<T>): Promise<T> {
    if (typeof flowRunId !== 'string' || flowRunId === '') return load();
    const key = `${flowRunId}\u0000${userId}\u0000${tenantId ?? ''}`;
    const at = this.now();
    const hit = this.entries.get(key);
    if (hit && at - hit.at < this.ttlMs) return hit.value;
    const value = load();
    this.entries.set(key, { at, value });
    value.catch(() => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return value;
  }
}

/** Does the caller act on behalf of a delegator (the link, not the label — ADR-0090 D10)? */
function actsOnBehalfOfDelegator(callerContext: Record<string, unknown>): boolean {
  const onBehalfOf = callerContext.onBehalfOf as { userId?: unknown } | null | undefined;
  return !!onBehalfOf?.userId;
}

/** The organizations two verdicts admit are the same organizations. */
function admitsTheSame(a: TenantLayer0Verdict, b: TenantLayer0Verdict): boolean {
  const left = admittedOrganizations(a);
  const right = admittedOrganizations(b);
  if (left === undefined || right === undefined) return left === right;
  return left.size === right.size && [...left].every((id) => right.has(id));
}

/**
 * [ADR-0090 D10] Two Layer 0 walls on one operation — the caller's and the
 * delegator's — as the plain door composes them for an on-behalf-of
 * operation: the verdict is their intersection, the filter their AND (the
 * deny sentinel where the intersection admits no organization). `null` where
 * the delegator's wall admits every organization the caller's does: the
 * caller's own answer is then the composed one.
 */
function composeWithDelegator(own: CallerLayer0Answer, delegator: CallerLayer0Answer): CallerLayer0Answer | null {
  const tenantLayer0Verdict = intersectTenantLayer0Verdicts(own.tenantLayer0Verdict, delegator.tenantLayer0Verdict);
  if (admitsTheSame(tenantLayer0Verdict, own.tenantLayer0Verdict)) return null;
  const layer0 = tenantLayer0Verdict.kind === 'deny' ? RLS_DENY_FILTER : andComposeLayers(own.layer0, delegator.layer0);
  const undeclaredExternalScopePosture = own.undeclaredExternalScopePosture ?? delegator.undeclaredExternalScopePosture;
  return {
    layer0,
    tenantLayer0Verdict,
    ...(own.crossedByPlatformAdmin || delegator.crossedByPlatformAdmin ? { crossedByPlatformAdmin: true } : {}),
    ...(undeclaredExternalScopePosture !== undefined ? { undeclaredExternalScopePosture } : {}),
  };
}

/** The organizations a verdict admits a new row into, or `undefined` for every organization. */
function admittedOrganizations(verdict: TenantLayer0Verdict): ReadonlySet<string> | undefined {
  if (verdict.kind === 'organization') return new Set([verdict.organizationId]);
  if (verdict.kind === 'organizations') return new Set(verdict.organizationIds);
  if (verdict.kind === 'deny') return new Set();
  return undefined;
}

/**
 * The verbs whose option bag reaches the driver: `find`, `findOne`, `update`,
 * `delete` and `purge` hand the bag over as given, and `insert` takes the bag
 * its before-hooks leave as the landing's scope.
 */
const BAG_VERBS: ReadonlySet<string> = new Set(['find', 'findOne', 'insert', 'update', 'delete', 'purge']);

/**
 * What an option bag's tenant keys ask of the driver: the organizations they
 * name, and whether either key is present yet names none — a `tenantId` that
 * is `null`, `''` or any value that is not an organization id (the driver then
 * applies no tenant scope at all), or a `tenantIds` that is not an array or
 * holds any element that is not an organization id. Either reaches past every
 * wall. `undefined` when the bag sets neither key.
 */
interface BagTenantAsk {
  organizations: string[];
  clears: boolean;
}

function bagTenantAsk(options: unknown): BagTenantAsk | undefined {
  if (!options || typeof options !== 'object') return undefined;
  const bag = options as { tenantId?: unknown; tenantIds?: unknown };
  const tenantId = bag.tenantId;
  const tenantIds = plainTenantIds(bag.tenantIds);
  if (tenantId === undefined && tenantIds === undefined) return undefined;
  const organizations: string[] = [];
  const isOrganization = (id: unknown): id is string => typeof id === 'string' && id !== '';
  const clears =
    (tenantId !== undefined && !isOrganization(tenantId)) ||
    (tenantIds !== undefined && !(Array.isArray(tenantIds) && tenantIds.every(isOrganization)));
  if (isOrganization(tenantId)) organizations.push(tenantId);
  if (Array.isArray(tenantIds)) for (const id of tenantIds) if (isOrganization(id)) organizations.push(id);
  return { organizations, clears };
}

/**
 * A bag's `tenantIds`, read once by index into a plain array, so what is
 * judged is what it holds — not what its own iterator yields, and not what an
 * element answers on a later read. A value that is not an array is returned
 * as is.
 */
function plainTenantIds(tenantIds: unknown): unknown {
  if (!Array.isArray(tenantIds)) return tenantIds;
  const length = tenantIds.length;
  const copy: unknown[] = [];
  for (let i = 0; i < length; i++) copy.push(tenantIds[i]);
  return copy;
}

/** Does the bag's ask reach past `admitted` (`undefined`: the verdict has no wall)? */
function bagReachesPast(ask: BagTenantAsk, admitted: ReadonlySet<string> | undefined): boolean {
  if (admitted === undefined) return false;
  return ask.clears || ask.organizations.some((id) => !admitted.has(id));
}

/** The refusal of a write whose option bag reaches past the caller's wall, or its delegator's. */
function bagRefusal(source: ElevationSource, object: string, operation: string, wall: RefusingWall = 'caller'): PermissionDeniedError {
  if (wall === 'delegator') {
    return new PermissionDeniedError(
      `[Security] Access denied: this ${operation} on '${object}' names, in its options, an organization scope ` +
        delegatorWallSentence(source),
      { operation, object },
    );
  }
  return new PermissionDeniedError(
    `[Security] Access denied: this ${operation} on '${object}' names, in its options, an organization scope the user ` +
      `${SUBJECT[source]} runs for may not write in, and ${ELEVATION[source]} does not lift the organization wall.`,
    { operation, object },
  );
}

/**
 * Judge the tenant keys a driver bag carries against the caller's wall:
 * `admitted()` answers the organizations the wall admits (`undefined`: no
 * wall). Keys inside it pass as they are. Past it, `refuse()` answers for a
 * write, and a read's keys are narrowed to the wall: an organization outside
 * it scopes to none, and a cleared key is left to the operation's own scope.
 */
function judgeDriverTenantKeys(
  handed: { tenantId?: unknown; tenantIds?: unknown },
  narrows: () => boolean,
  admitted: () => ReadonlySet<string> | undefined,
  refuse: (ask: BagTenantAsk) => Error,
): { tenantId?: unknown; tenantIds?: unknown } {
  // Judged, and handed on, as one plain copy, each key read once: the keys
  // passed on are the keys judged.
  const asked: { tenantId?: unknown; tenantIds?: unknown } = { tenantId: handed.tenantId, tenantIds: plainTenantIds(handed.tenantIds) };
  const ask = bagTenantAsk(asked);
  if (!ask) return asked;
  const wall = admitted();
  if (!bagReachesPast(ask, wall)) return asked;
  if (!narrows()) throw refuse(ask);
  const inWall = (id: unknown): id is string => typeof id === 'string' && id !== '' && wall!.has(id);
  const tenantId =
    typeof asked.tenantId === 'string' && asked.tenantId !== '' ? (inWall(asked.tenantId) ? asked.tenantId : RLS_DENY_FILTER.id) : undefined;
  const inside = Array.isArray(asked.tenantIds) ? asked.tenantIds.filter(inWall) : undefined;
  const tenantIds = inside === undefined ? undefined : inside.length > 0 ? inside : [RLS_DENY_FILTER.id];
  return { tenantId, tenantIds };
}

/** Rows of a write payload, each a plain object. */
function payloadRows(data: unknown): Record<string, unknown>[] {
  const rows = Array.isArray(data) ? data : data === undefined || data === null ? [] : [data];
  return rows.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && !Array.isArray(r));
}

/** The operation members {@link recordBoundOrganization} reads and writes. */
interface BoundWriteOperation {
  context?: unknown;
  ast?: { where?: unknown } | null;
  tenantLayer0Verdict?: unknown;
}

/** The operations announced by one event for the whole batch when they carry a predicate. */
const BULK_EVENT_OPERATIONS: ReadonlySet<string> = new Set(['update', 'delete']);

/**
 * Record, on a predicate update or delete that this module does not judge, the
 * verdict the engine's driver scope already holds it to, so its event names
 * that organization. Answers what was recorded, or `undefined`.
 *
 * The verdict is the one ladder's, over the facts the engine projects its
 * scope from: the context's active organization and its membership set. No
 * exemption is asked for, because the engine grants none, so no grants are
 * resolved and no permission set is loaded.
 *
 * Only a verdict that names organizations is recorded. `none` would lift the
 * driver scope that holds the write today, and a `deny` belongs to a judgement
 * this operation did not ask for. A context that carries no membership set is
 * scoped to its active organization by equality, and is recorded so.
 */
async function recordBoundOrganization(
  opCtx: BoundWriteOperation,
  deps: AppAutomationWallDeps,
  object: string,
  operation: string,
): Promise<TenantLayer0Verdict | undefined> {
  if (!opCtx.ast || !BULK_EVENT_OPERATIONS.has(operation)) return undefined;
  const context = opCtx.context as Record<string, unknown>;
  if (!carriesActiveOrganization(context)) return undefined;
  const tenantId = String(context.tenantId);
  const set = context.accessible_org_ids;
  const carriesSet = Array.isArray(set) && set.length > 0;
  const { tenantLayer0Verdict: verdict } = await deps.callerLayer0(
    { tenantId, accessible_org_ids: carriesSet ? set.map(String) : [tenantId], positions: [], permissions: [], posture: 'MEMBER' },
    object,
    operation,
  );
  if (verdict.kind !== 'organization' && verdict.kind !== 'organizations') return undefined;
  const recorded: TenantLayer0Verdict = carriesSet ? verdict : { kind: 'organization', organizationId: tenantId };
  opCtx.tenantLayer0Verdict = recorded;
  return recorded;
}

/**
 * {@link recordBoundOrganization} for a flow run that runs for no caller. Such
 * a run is not judged, so what would make the recorded organization untrue is
 * left out here: a federated object, which the engine hands no driver scope,
 * and a write whose own data or option bag asks for another organization. What
 * the before-hooks leave is asked again, where the engine shows it: a widened
 * bag, or a stored row whose organization is not the recorded one, withdraws
 * the record. The write itself passes as it came.
 */
async function recordCallerlessRunOrganization(
  opCtx: BoundWriteOperation & {
    data?: unknown;
    options?: unknown;
    postHookWriteImageCheck?: { evaluate(rows: readonly Record<string, unknown>[]): unknown; honoured?: boolean };
    driverTenantScopeCheck?: {
      judge(asked: { tenantId?: unknown; tenantIds?: unknown }): { tenantId?: unknown; tenantIds?: unknown };
    };
  },
  deps: AppAutomationWallDeps,
  object: string,
  operation: string,
): Promise<void> {
  if (elevationSource(opCtx.context as { isSystem?: unknown; flowRunId?: unknown }) !== 'flow') return;
  if (deps.isFederated(object) || bagTenantAsk(opCtx.options) !== undefined) return;
  if (payloadRows(opCtx.data).some((row) => namesOrganization(row) || emptiesOrganization(row))) return;
  const recorded = await recordBoundOrganization(opCtx, deps, object, operation);
  if (!recorded) return;
  const withdraw = () => {
    opCtx.tenantLayer0Verdict = undefined;
  };
  if (operation === 'update') {
    const admitted = admittedOrganizations(recorded);
    const prior = opCtx.postHookWriteImageCheck;
    opCtx.postHookWriteImageCheck = {
      async evaluate(images: readonly Record<string, unknown>[]) {
        if (prior) {
          prior.honoured = true;
          await prior.evaluate(images);
        }
        const moved = (row: Record<string, unknown>) =>
          emptiesOrganization(row) || (namesOrganization(row) && !admitted?.has(String(row[ORGANIZATION_FIELD])));
        if (images.some(moved)) withdraw();
      },
    };
  }
  // The engine asks the check only for keys beyond the scope it projects.
  opCtx.driverTenantScopeCheck ??= {
    judge: (asked) => {
      withdraw();
      return asked;
    },
  };
}

/**
 * Hold an app-authored elevation's operation to its caller's organization
 * wall. Returns for every operation the wall admits, having composed the
 * caller's wall onto its predicate where it has one; throws for a write the
 * wall refuses.
 *
 * Called by the data middleware ahead of its `isSystem` bypass, beside the
 * identity and append-only refusals, so the operation it admits continues to
 * the bypass with the caller's wall on it.
 */
export async function applyAppAutomationOrganizationWall(
  opCtx: {
    object?: unknown;
    operation?: unknown;
    context?: unknown;
    data?: unknown;
    options?: unknown;
    ast?: { where?: unknown } | null;
    tenantLayer0Verdict?: unknown;
    postHookWriteImageCheck?: { evaluate(rows: readonly Record<string, unknown>[]): unknown; honoured?: boolean };
    driverTenantScopeCheck?: {
      judge(asked: { tenantId?: unknown; tenantIds?: unknown }): { tenantId?: unknown; tenantIds?: unknown };
      readonly judgesEveryExplicitKey?: boolean;
    };
  },
  deps: AppAutomationWallDeps,
): Promise<void> {
  const caller = appAutomationWallCaller(opCtx?.context);
  const object = typeof opCtx?.object === 'string' ? opCtx.object : '';
  const operation = typeof opCtx?.operation === 'string' ? opCtx.operation : '';
  if (!object || !operation) return;
  if (!caller) {
    await recordCallerlessRunOrganization(opCtx, deps, object, operation);
    return;
  }
  const verb = rlsOperationForVerb(operation);
  const isWrite = WRITE_CLASS.has(verb);
  const rows = isWrite && verb !== REMOVAL ? payloadRows(opCtx.data) : [];
  // [ADR-0095 D1] A write whose own data names an organization, or an update
  // whose own data empties the column, is judged for EVERY caller.
  const touchesOrganization = rows.some((row) => namesOrganization(row) || (verb === 'update' && emptiesOrganization(row)));
  // [ADR-0095 D1] The option bag's driver pass-through tenant keys: an
  // explicit one wins the driver's scope under every verdict, so the scope
  // they ask for is held to the caller's wall.
  const bagAsk = BAG_VERBS.has(operation) ? bagTenantAsk(opCtx.options) : undefined;
  // [ADR-0090 D10] A caller acting on behalf of a delegator is bounded by the
  // delegator's organization reach as well as its own, as at the plain door.
  const delegated = actsOnBehalfOfDelegator(caller.callerContext);
  // …and, as at the plain door, a context that names a delegator with no
  // principal of its own is refused: there is no caller to bound.
  if (delegated && isPrincipalLess(caller.callerContext)) throw principalLessDelegatedRefusal(caller.source, object, operation);

  // The caller's facts and Layer 0, worked out at most once for this
  // operation, and only where something asks for them. The door's facts are
  // resolved for the caller where the context does not carry them (a flow
  // run's envelope carries no permission sets). On behalf of a delegator, the
  // delegator's Layer 0 is worked out beside the caller's, from the same
  // envelope: `own` is the caller's wall, `delegator` the delegator's, and
  // `answer` their composition — the caller's own where the delegator
  // narrows nothing (`narrowed` false).
  interface Judged {
    callerContext: Record<string, unknown>;
    answer: CallerLayer0Answer;
    own: CallerLayer0Answer;
    narrowed: boolean;
  }
  let judged: Promise<Judged> | undefined;
  const judge = () =>
    (judged ??= (async (): Promise<Judged> => {
      const ownLayer0 = (async () => {
        const callerContext = carriesDoorFacts(caller.callerContext)
          ? caller.callerContext
          : await deps.completeCaller(caller.callerContext);
        return { callerContext, own: await deps.callerLayer0(callerContext, object, operation) };
      })();
      // [ADR-0090 D10] On behalf of a delegator: the delegator's wall too,
      // intersected with the caller's, so the elevation reaches no
      // organization the delegator does not hold.
      const delegatorLayer0 = delegated ? deps.delegatorLayer0(caller.callerContext, object, operation) : Promise.resolve(null);
      const [{ callerContext, own }, delegator] = await Promise.all([ownLayer0, delegatorLayer0]);
      const composed = delegator ? composeWithDelegator(own, delegator) : null;
      return { callerContext, answer: composed ?? own, own, narrowed: composed !== null };
    })());
  // The organizations the verdict admits, once it is worked out: `null` until
  // then, `undefined` for a verdict with no wall.
  let judgedAdmitted: ReadonlySet<string> | undefined | null = null;
  // [ADR-0090 D10] Whose wall refuses an ask the composed verdict does not
  // admit: the delegator's where the caller's own wall alone admits it.
  let judgedOwnAdmitted: ReadonlySet<string> | undefined | null = null;
  const refusingWall = (organizations: readonly string[], clears = false): RefusingWall => {
    if (judgedOwnAdmitted === null || judgedOwnAdmitted === judgedAdmitted) return 'caller';
    return bagReachesPast({ organizations: [...organizations], clears }, judgedOwnAdmitted) ? 'caller' : 'delegator';
  };
  const recordJudged = (j: Judged) => {
    judgedAdmitted = admittedOrganizations(j.answer.tenantLayer0Verdict);
    judgedOwnAdmitted = j.narrowed ? admittedOrganizations(j.own.tenantLayer0Verdict) : judgedAdmitted;
  };
  // The caller's own active organization, which its wall always admits — the
  // judgement where no verdict is worked out (narrower, never wider). A
  // decided segment's facts are not its caller's, so it has none.
  const ownOrganization =
    caller.decided !== true && carriesActiveOrganization(caller.callerContext) ? String(caller.callerContext.tenantId) : undefined;

  // [ADR-0095 D1, the plain door's stored-image half] A write is judged again
  // on the rows its before-hooks leave, as `composeWriteTenantWall` judges
  // them at the plain door: a row stored in an organization the caller's wall
  // does not admit, or an update left in none, is refused. The judging half
  // only — the system strips stay off. A row in the caller's own active
  // organization needs no verdict, so the common write pays no verdict.
  if (operation === 'insert' || operation === 'update') {
    const prior = opCtx.postHookWriteImageCheck;
    opCtx.postHookWriteImageCheck = {
      async evaluate(images: readonly Record<string, unknown>[]) {
        if (prior) {
          prior.honoured = true;
          await prior.evaluate(images);
        }
        const asks = images.some(
          (row) =>
            (namesOrganization(row) && String(row[ORGANIZATION_FIELD]) !== ownOrganization) ||
            (operation === 'update' && emptiesOrganization(row)),
        );
        if (!asks) return;
        const j = await judge();
        recordJudged(j);
        const admitted = admittedOrganizations(j.answer.tenantLayer0Verdict);
        if (!admitted) return;
        for (const row of images) {
          if (namesOrganization(row) && !admitted.has(String(row[ORGANIZATION_FIELD]))) {
            throw landingRefusal(caller.source, object, operation, refusingWall([String(row[ORGANIZATION_FIELD])]));
          }
          if (operation === 'update' && emptiesOrganization(row)) throw removalRefusal(caller.source, object, operation);
        }
      },
    };
  }

  // The bag the engine builds the driver's options from — whatever bag the
  // before-hooks leave, set, replaced or handed back — is judged where the
  // engine builds them, for keys beyond the scope the engine itself projects
  // for the caller: against the organizations the verdict admits, or — where
  // none is worked out — the caller's own active organization.
  // A denied caller's delete and purge keep the read rule (they match nothing).
  let deniedRemoval = false;
  if (BAG_VERBS.has(operation)) {
    opCtx.driverTenantScopeCheck = {
      // [ADR-0090 D10] On behalf of a delegator, an insert's landing keys are
      // judged every one: the engine's own projection is the caller's
      // memberships, which the delegator's wall may not admit.
      ...(delegated ? { judgesEveryExplicitKey: true } : {}),
      judge: (asked) =>
        judgeDriverTenantKeys(
          asked,
          () => !isWrite || deniedRemoval,
          () => (judgedAdmitted !== null ? judgedAdmitted : new Set(ownOrganization !== undefined ? [ownOrganization] : [])),
          (ask) => bagRefusal(caller.source, object, operation, refusingWall(ask.organizations, ask.clears)),
        ),
    };
  }

  // Judged by the wall's own verdict: a federated object, a decided segment
  // (judged by its run's caller), a write whose own data names or empties
  // the organization, and an option bag that sets a tenant key.
  const alwaysAsked = deps.isFederated(object) || caller.decided === true || touchesOrganization || bagAsk !== undefined;
  // [ADR-0090 D10] A caller acting on behalf of a delegator is asked too: the
  // engine projects the caller's wall alone, never the delegator's.
  if (!alwaysAsked && !delegated && !callerMayLackOrganization(caller.callerContext)) {
    await recordBoundOrganization(opCtx, deps, object, operation);
    return;
  }

  // …and the question asked again: a resolved active membership may answer it.
  const judgedNow = await judge();
  const { callerContext, answer } = judgedNow;
  // On behalf of a delegator, the verdict judges the driver's keys from here
  // on (an insert's landing keys are judged every one).
  if (delegated) recordJudged(judgedNow);
  // A delegator who narrows nothing leaves the caller's own answer standing,
  // and the engine's projection of it.
  if (!alwaysAsked && !judgedNow.narrowed && !callerMayLackOrganization(callerContext)) {
    await recordBoundOrganization(opCtx, deps, object, operation);
    return;
  }

  const { tenantLayer0Verdict, crossedByPlatformAdmin } = answer;
  // A deny verdict's projection is the deny sentinel, never "no wall".
  const layer0 = tenantLayer0Verdict.kind === 'deny' ? (answer.layer0 ?? RLS_DENY_FILTER) : answer.layer0;
  const denied = tenantLayer0Verdict.kind === 'deny';
  recordJudged(judgedNow);
  // [ADR-0090 D10] The deny is the delegator's where the caller's own wall
  // admits an organization.
  const deniedByDelegator = denied && judgedNow.narrowed && judgedNow.own.tenantLayer0Verdict.kind !== 'deny';
  deniedRemoval = denied && verb === REMOVAL;
  // A write whose bag reaches past the caller's wall is refused. A denied
  // caller's delete and purge keep the read rule below (they match nothing);
  // a read's bag is bounded by the wall composed onto its predicate below.
  if (bagAsk && isWrite && !(denied && verb === REMOVAL) && bagReachesPast(bagAsk, admittedOrganizations(tenantLayer0Verdict))) {
    throw bagRefusal(caller.source, object, operation, refusingWall(bagAsk.organizations, bagAsk.clears));
  }
  // [ADR-0123 D2] A denied caller's delete and purge are answered by the read
  // rule, as its plain door answers them: the wall's deny filter goes onto a
  // predicate delete (it matches nothing), and a by-id delete answers as a
  // row that is not there. Every other write is refused, naming what is missing.
  if (denied && isWrite && verb !== REMOVAL) {
    // [ADR-0015 §10] An external object that states no organization scope is
    // denied for every caller; the sentence names the undeclared scope, not an
    // active organization the caller may well have.
    if (answer.undeclaredExternalScopePosture) {
      const refusal = undeclaredExternalScopeWriteRefusal(object, operation, answer.undeclaredExternalScopePosture);
      throw new PermissionDeniedError(refusal.message, { operation, object }, refusal.developerMessage);
    }
    if (deniedByDelegator) throw delegatorDeniedRefusal(caller.source, object, operation);
    throw appAutomationOrganizationWallRefusal(caller.source, object, operation, callerContext);
  }

  if (operation === 'insert') {
    // [ADR-0123 D2, as amended] A new row lands in the active organization:
    // with none, a walled tenant object has nowhere to place it — a crossing
    // operator's insert included, as at the plain door.
    if (!carriesActiveOrganization(callerContext) && (tenantLayer0Verdict.kind !== 'none' || crossedByPlatformAdmin)) {
      throw appAutomationOrganizationWallRefusal(caller.source, object, operation, callerContext);
    }
    // A row that names its organization names one the caller's wall admits.
    const admitted = admittedOrganizations(tenantLayer0Verdict);
    if (admitted) {
      for (const row of rows) {
        if (namesOrganization(row) && !admitted.has(String(row[ORGANIZATION_FIELD]))) {
          throw landingRefusal(caller.source, object, operation, refusingWall([String(row[ORGANIZATION_FIELD])]));
        }
      }
    }
    return;
  }

  if (layer0 === null) {
    if (opCtx.ast) opCtx.tenantLayer0Verdict = tenantLayer0Verdict;
    return;
  }

  if (isWrite) {
    // A write whose own data names an organization the wall does not admit is
    // refused, and so is an update whose own data empties a row's organization.
    const admitted = admittedOrganizations(tenantLayer0Verdict);
    if (admitted) {
      for (const row of rows) {
        if (namesOrganization(row) && !admitted.has(String(row[ORGANIZATION_FIELD]))) {
          throw landingRefusal(caller.source, object, operation, refusingWall([String(row[ORGANIZATION_FIELD])]));
        }
        if (verb === 'update' && emptiesOrganization(row)) throw removalRefusal(caller.source, object, operation);
      }
    }
    if (!opCtx.ast) {
      // A by-id write: the row it names is the caller's to write only if the
      // caller's wall admits it; a row it does not admit answers as absent.
      // Read where the write runs: inside the transaction it carries.
      const id = extractSingleId(opCtx);
      if (id === null && judgedNow.narrowed) {
        // [ADR-0090 D10] The recycle bin's entry verbs on behalf of a
        // delegator who narrows the caller's wall. `purge` and `empty` take
        // the composed verdict as recorded, which scopes the bin's removal to
        // the organizations both walls admit (where it admits none, there is
        // no organization to remove in). `restore` writes rows the wall cannot
        // judge ahead of time, and is refused.
        if (operation === 'purge' && !denied) {
          opCtx.tenantLayer0Verdict = tenantLayer0Verdict;
          return;
        }
        if (operation === 'restore') throw delegatedRestoreRefusal(caller.source, object, operation);
        if (deniedByDelegator) throw delegatorDeniedRefusal(caller.source, object, operation);
      }
      // A write that names neither a row nor a predicate (the recycle bin's
      // entry verbs) is refused rather than run past the wall: the bin exempts
      // a system context from the verdict a dispatch records.
      if (id === null) throw appAutomationOrganizationWallRefusal(caller.source, object, operation, callerContext);
      if (denied || !(await deps.rowInScope(object, id, layer0, opCtx.context))) throw deps.notFound(object, id, opCtx.context);
      return;
    }
  } else if (!opCtx.ast) {
    // A read verb that carries no predicate to compose the wall into (none
    // does today: every read dispatches with its `ast`) is refused rather
    // than run past the wall.
    throw appAutomationOrganizationWallRefusal(caller.source, object, operation, callerContext);
  }

  // The predicate: the caller's wall AND-composed onto it, as the plain door
  // composes it (the deny sentinel by reference — the engine and the explain
  // engine recognise it by identity), and the verdict recorded as the door
  // records it, so the engine's driver scope follows the caller's wall.
  const where = opCtx.ast!.where;
  opCtx.ast!.where = where ? { $and: [where, layer0] } : layer0;
  opCtx.tenantLayer0Verdict = tenantLayer0Verdict;
}
