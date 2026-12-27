// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The record an automation runs for, on the context its writes run
 * under.
 *
 * A record that a flow or a hook creates belongs to the company of the record
 * that set the automation off, where nothing nearer says which company it is.
 * The engine's owning-company stamp (`owning-company-stamp.ts`, objectql) is
 * the one reader, and it asks for a system write only: a person's create, an
 * action body's among them, takes the person's own company.
 *
 * ## Who sets it
 *
 *  - a flow run's system context (`resolveRunDataContext`, service-automation):
 *    the record the run was started on, by a write, by a time-relative sweep or
 *    by an action on a record its caller could read, or the item record of a
 *    `map` step;
 *  - the api of an app-authored hook (`APP_AUTHORED_HOOK_API`, objectql): the
 *    record whose write fired the hook, in place of the one the write's own
 *    context carried. A hook that runs before its record is created keeps that
 *    outer one: its own record has no company yet.
 *
 * A job runs for no record and carries none, nor does a run whose record is a
 * request's own words: an inbound webhook's body, or the record id a caller
 * sends to the trigger route.
 *
 * Within one automation it rides every derivation of the context, so a write
 * its write sets off is made for the same record until a hook of an app or
 * another run names its own.
 *
 * ## Why a symbol
 *
 * No request body, query string, stored row or flow definition can spell one,
 * so no caller names the record. It is a fact about the write and never a
 * permission: nothing is allowed or refused by it. `Symbol.for`, because this
 * package ships an ESM and a CJS build. It is not a declared `ExecutionContext`
 * field, so a producer that parses a context carries it across
 * (`carryAppAutomationElevation`).
 */

/** The record an automation runs for. */
export interface TriggeringRecord {
  readonly object: string;
  readonly id: string;
  /**
   * The company the record had, where the automation runs because the record was
   * deleted. Read only when the record is not in the store any more.
   */
  readonly deletedCompany?: string;
}

/** The context key. See the module header. */
export const TRIGGERING_RECORD: unique symbol = Symbol.for('objectstack.core.triggeringRecord');

/** The record `context` was derived for, or `undefined`. */
export function triggeringRecordOf(context: unknown): TriggeringRecord | undefined {
  if (context === null || typeof context !== 'object') return undefined;
  return (context as { [TRIGGERING_RECORD]?: TriggeringRecord })[TRIGGERING_RECORD];
}

/** `context` made for `record`: a fresh copy, or `context` itself where there is no record to name. */
export function withTriggeringRecord<T extends object>(context: T, record: TriggeringRecord | undefined): T {
  return record ? { ...context, [TRIGGERING_RECORD]: record } : context;
}
