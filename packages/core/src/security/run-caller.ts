// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark a flow run's data context carries, wherever the run's own user is
 * not its caller, naming the user the run began for — its caller — the guest
 * principal ({@link RunCallerGuest}) when a guest's write began the run, or
 * `null` when the run began for no caller (a scheduled run, a record-change
 * run fired by a write that carried no user).
 *
 * ## Why a mark
 *
 * An app-authored elevation is judged by its caller's organization wall
 * (`app-automation-organization-wall.ts`,
 * plugin-security), so the wall judges a `runAs: 'system'` run by the user it
 * runs for. After a human decision the run's segment carries the decider as
 * its `userId`: the decider is the segment's attribution user (`runAs` in
 * `flow.zod.ts`), not the user the run runs for. This mark keeps the run's
 * caller beside it, so the wall goes on judging a run by the user it began
 * for, and leaves a run that began for no caller unjudged in every segment, as
 * the published `runAs` text promises: a system flow keeps its system
 * privileges after a decision. A run a guest's write began goes on being
 * judged at the guest's organization boundary, in every segment: the guest
 * value carries the guest's organization facts, so the decider's never stand
 * in for them.
 *
 * A run whose own user is its caller carries no mark. A decided segment, a
 * run recorded as begun for no caller (in every segment) and a child run of
 * either carry it.
 *
 * ## Where it is set
 *
 * By service-automation's system arm (`resolveRunDataContext`), wherever the
 * run's caller is not its own user. When the run began for no caller (`null`)
 * or for the guest, objectql's hook session of the segment's writes carries it
 * too (`buildSession`), and the record-change trigger reads it there, so a run
 * such a write starts begins for no caller, or for the guest, as well. Read by
 * plugin-security's organization wall and that trigger, and nothing else. It
 * grants nothing: it names whose wall judges the run, or that none does.
 *
 * ## Why a symbol
 *
 * Server-constructed by construction: no request body, query or stored row can
 * spell a symbol, so no caller can claim it or shed it. It rides every spread
 * of the context (a hook the run's write fires, a cascade leg), as the
 * app-automation elevation mark does. `Symbol.for`, so an ESM and a CJS build
 * agree on it.
 *
 * Being undeclared, the mark does not survive `ExecutionContextSchema.parse`,
 * which keeps declared keys only, and `ObjectQL.createContext` carries only
 * the app-automation elevation mark across. No path parses a marked context
 * today; a producer that comes to parse one carries the mark across itself.
 */

/** The context key of the mark. See the module header. */
export const RUN_CALLER: unique symbol = Symbol.for('objectstack.core.runCaller');

/**
 * The guest principal as a run's caller: a run a guest's write began (a public
 * form submission, a write through an anonymous door), with the guest's own
 * organization facts as that write carried them — its organization and its
 * membership set, each absent where the write carried none. The organization
 * wall judges the run as the guest entry with these facts, whoever the
 * segment names as its user.
 */
export interface RunCallerGuest {
  readonly guest: true;
  readonly tenantId?: string;
  readonly accessible_org_ids?: readonly string[];
}

/** The run's caller a mark names: a user id, the guest, or `null` for none. */
export type RunCaller = string | RunCallerGuest | null;

/**
 * The guest caller with the organization facts given — a fresh, frozen value
 * that keeps only well-formed facts: an organization id that is a non-empty
 * string, and a membership set whose every element is one.
 */
export function runCallerGuest(facts: { tenantId?: unknown; accessible_org_ids?: unknown } = {}): RunCallerGuest {
  const tenantId = typeof facts.tenantId === 'string' && facts.tenantId !== '' ? facts.tenantId : undefined;
  const ids = facts.accessible_org_ids;
  const accessible_org_ids =
    Array.isArray(ids) && ids.every((id) => typeof id === 'string' && id !== '') ? Object.freeze([...(ids as string[])]) : undefined;
  return Object.freeze({
    guest: true as const,
    ...(tenantId !== undefined ? { tenantId } : {}),
    ...(accessible_org_ids !== undefined ? { accessible_org_ids } : {}),
  });
}

/** Is `caller` the guest caller ({@link RunCallerGuest})? */
export function isRunCallerGuest(caller: unknown): caller is RunCallerGuest {
  return caller !== null && typeof caller === 'object' && (caller as { guest?: unknown }).guest === true;
}

/** `context` with the run's caller (`null`: none) marked on it — a fresh object; `context` is not changed. */
export function markRunCaller<T extends object>(context: T, caller: RunCaller): T & { [RUN_CALLER]: RunCaller } {
  return { ...context, [RUN_CALLER]: isRunCallerGuest(caller) ? runCallerGuest(caller) : caller };
}

/**
 * The run's caller the context is marked with: a user id, the guest
 * ({@link RunCallerGuest}), `null` when the run began for no caller, or
 * `undefined` when the context carries no mark.
 *
 * Only an explicit `null` under the mark reads as no caller. Any other value
 * that is neither a user id (a non-empty string) nor the guest reads as the
 * guest with no organization facts: a mark that cannot be read fails closed,
 * judged at the narrowest boundary, never left unjudged.
 */
export function runCallerOf(context: unknown): RunCaller | undefined {
  if (context === null || typeof context !== 'object') return undefined;
  if (!Object.prototype.hasOwnProperty.call(context, RUN_CALLER)) return undefined;
  const caller = (context as { [RUN_CALLER]?: unknown })[RUN_CALLER];
  if (caller === null) return null;
  if (isRunCallerGuest(caller)) return caller;
  return typeof caller === 'string' && caller !== '' ? caller : runCallerGuest();
}
