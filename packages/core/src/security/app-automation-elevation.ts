// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25653, the #25251 principle for the whole family] The provenance mark an
 * app-authored automation's system elevation carries.
 *
 * ## Why a mark
 *
 * App-authored automation elevates by declaration: a flow by `runAs: 'system'`,
 * a hook by `runAs: 'system'`, and an action body always (it is trusted code,
 * #2849 / #3914). Each derives `{ ...caller's context, isSystem: true }`; a
 * scheduled job runs as system with no caller to spread. Platform code does
 * the same — the better-auth sync, the approval mirrors, the seeders
 * — through the same `sudo()`-shaped spread. The security middleware's
 * `isSystem` short-circuit cannot tell them apart, and the refusal that stops
 * automation from writing the identity-assignment objects
 * (`flow-system-identity-write-refusal.ts`, plugin-security) must. A flow run
 * is told apart by its `flowRunId`; a hook, an action body and a job carry no
 * run, so their elevation carries this mark instead.
 *
 * ## Where it is set — and where it is never set
 *
 * Only where app-authored metadata's elevation is derived, and always by one
 * constructor, {@link appAuthoredSystemContext}:
 *
 *  - `'hook'` — a hook's `runAs: 'system'` derivation, the system context an
 *    app-authored hook inherits, and its `sudo()` (`ScopedContextFacet`,
 *    objectql);
 *  - `'action'` — an action body's execution-context builder
 *    (`buildActionExecutionContext`, runtime) and the action
 *    `ObjectRepository.execute` dispatches (objectql);
 *  - `'job'` — the context a declared job runs as, in all three run forms
 *    (`jobExecutionContext`, runtime).
 *
 * `app-authored-system-context.pin.test.ts` holds the list of the places that
 * start app-authored code: a new one goes through the constructor, or it is
 * red.
 *
 * ⛔ Never on `sudo()` itself, nor on any other platform system context: the
 * platform's own writes to those objects stay unchanged. Once set, the mark
 * rides every spread of the context exactly as `flowRunId` does, so a write the
 * hook's, the body's or the job's own write sets off under the same context (a
 * nested hook, a cascade leg, a `sudo()` taken inside the body) is judged as
 * theirs.
 *
 * ## Where it is taken off — the platform's own rows
 *
 * One write set off under a marked context is not theirs: the row a platform
 * service writes to an object it owns because the hook's, the body's or the
 * job's write happened — the audit writer's `sys_audit_log` row and its `sys_activity`
 * mirror. That writer derives the platform's own system context from the
 * write's ({@link withoutAppAutomationElevation}, through objectql's
 * `platformSystemApi`), so its rows are not judged as an insert the automation
 * made. The automation's own insert into the same objects — through its
 * `ctx.api`, its `ctx.api.sudo()` — still carries the mark.
 *
 * ## Why a symbol, and why it is not an `ExecutionContext` field
 *
 * It is server-constructed by construction: no request body, query string or
 * stored row can spell a symbol, so no caller can claim or shed it. It is an
 * in-process provenance fact, never a principal and never an authorization
 * grant. It has two readers, both in plugin-security, and neither admits an
 * operation. The identity-write and append-only refusals narrow: they refuse.
 * The owner stamp (`owner-anchor-stamp.ts`) reads the `'action'` mark to give
 * ownership on an insert: an EMPTY `owner_id` is filled with the context's own
 * `userId`, the principal a direct create under the same envelope is stamped
 * with, and never a different one. `Symbol.for`
 * rather than a module-local `Symbol()`, because this package ships an ESM and
 * a CJS build and a process may load both: the mark must be the same key in
 * each.
 *
 * Being undeclared, the mark does not survive `ExecutionContextSchema.parse`,
 * which keeps declared keys only. A producer that parses a marked context
 * (`ObjectQL.createContext`) carries it across with
 * {@link carryAppAutomationElevation}.
 *
 * ## Whose body it is
 *
 * The mark says what kind of body elevated the context. Whose it is rides a
 * second key beside it, written by the same constructor:
 * `app-automation-owner.ts`.
 */

import { APP_AUTOMATION_OWNER, appAutomationOwnerOf, withAppAutomationOwner, type AppAutomationOwner } from './app-automation-owner.js';
import { triggeringRecordOf, withTriggeringRecord } from './triggering-record.js';

/**
 * What derived the elevation: a hook's `runAs: 'system'`, an action body, or a
 * scheduled job. The one list: the type and the reader
 * ({@link appAutomationElevationOf}) both read it, so it is frozen.
 */
export const APP_AUTOMATION_ELEVATIONS = Object.freeze(['hook', 'action', 'job'] as const);

/** One of {@link APP_AUTOMATION_ELEVATIONS}. */
export type AppAutomationElevation = (typeof APP_AUTOMATION_ELEVATIONS)[number];

/** The context key of the mark. See the module header. */
export const APP_AUTOMATION_ELEVATION: unique symbol = Symbol.for('objectstack.core.appAutomationElevation');

/**
 * The system context app-authored code runs under: `base` (the envelope the
 * run is for, where it has one), elevated, with the mark of `source`. A fresh
 * object; `base` is not changed. A mark `base` already carries is replaced: a
 * caller that keeps one asks {@link appAutomationElevationOf} first. So is an
 * owner: `owner` is the one the context carries, and with none it carries none,
 * so a body never runs under its caller's.
 *
 * The ONE constructor of that context. Every place that starts app-authored
 * code as system builds it here, so no such run is without its provenance; the
 * places are listed, with a reason each, in
 * `app-authored-system-context.pin.test.ts`.
 */
export function appAuthoredSystemContext<T extends object = Record<never, never>>(
  source: AppAutomationElevation,
  base?: T,
  owner?: AppAutomationOwner,
): T & { isSystem: true; [APP_AUTOMATION_ELEVATION]: AppAutomationElevation } {
  return withAppAutomationOwner({ ...(base as T), isSystem: true, [APP_AUTOMATION_ELEVATION]: source }, owner);
}

/**
 * `context` with the mark added — a fresh object; `context` is not changed.
 * The primitive {@link carryAppAutomationElevation} re-marks a rebuilt context
 * with. ⛔ Not the way to build app-authored code's system context: that is
 * {@link appAuthoredSystemContext}.
 */
export function markAppAutomationElevation<T extends object>(
  context: T,
  source: AppAutomationElevation,
): T & { [APP_AUTOMATION_ELEVATION]: AppAutomationElevation } {
  return { ...context, [APP_AUTOMATION_ELEVATION]: source };
}

/** The mark `context` carries, or `undefined` for every other context. */
export function appAutomationElevationOf(context: unknown): AppAutomationElevation | undefined {
  if (context === null || typeof context !== 'object') return undefined;
  const mark = (context as { [APP_AUTOMATION_ELEVATION]?: unknown })[APP_AUTOMATION_ELEVATION];
  return (APP_AUTOMATION_ELEVATIONS as readonly unknown[]).includes(mark) ? (mark as AppAutomationElevation) : undefined;
}

/**
 * Is `context` an action body's elevation: `isSystem` with the `'action'` mark
 * and no flow run? The flow run wins over a mark, as the identity-write
 * refusal's source reading has it. The one system write that stands for a
 * person's own create, so the platform stamps its record's owner and company
 * (ADR-0117) as it stamps the person's: the company of the record an automation
 * runs for (`triggering-record.ts`) is never asked for it.
 */
export function isActionBodyElevation(context: { isSystem?: unknown; flowRunId?: unknown } | null | undefined): boolean {
  return !!context?.isSystem && !context.flowRunId && appAutomationElevationOf(context) === 'action';
}

/**
 * `context` without the mark and the owner: the same object when it carries
 * neither, else a fresh copy with every other own enumerable property. For the platform's own rows (see
 * the module header); ⛔ never for a write the automation itself makes.
 */
export function withoutAppAutomationElevation<T>(context: T): T {
  if (context === null || typeof context !== 'object') return context;
  const own = Object.prototype.hasOwnProperty;
  if (!own.call(context, APP_AUTOMATION_ELEVATION) && !own.call(context, APP_AUTOMATION_OWNER)) return context;
  const { [APP_AUTOMATION_ELEVATION]: _taken, [APP_AUTOMATION_OWNER]: _owner, ...rest } =
    context as T & { [APP_AUTOMATION_ELEVATION]?: unknown; [APP_AUTOMATION_OWNER]?: unknown };
  return rest as T;
}

/**
 * `to` carrying the mark, the owner and the triggering record
 * (`triggering-record.ts`) `from` carries: `to` itself when `from`
 * has none, a fresh copy of `to` with them otherwise. For a producer that rebuilds a
 * context (a schema parse) from one that may be marked.
 */
export function carryAppAutomationElevation<T extends object>(from: unknown, to: T): T {
  const mark = appAutomationElevationOf(from);
  const carried = withAppAutomationOwner(mark ? markAppAutomationElevation(to, mark) : to, appAutomationOwnerOf(from));
  return withTriggeringRecord(carried, triggeringRecordOf(from));
}
