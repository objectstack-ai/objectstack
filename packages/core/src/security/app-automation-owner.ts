// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whose code writes: the owner of the app-authored body a context runs.
 *
 * The mark in `app-automation-elevation.ts` says WHAT KIND of body elevated a
 * context (a hook, an action, a job; a flow run says it with `flowRunId`).
 * This one says WHOSE it is, so that a rule can tell an app's own body from
 * another app's. One rule reads it: an app's body may insert into an
 * append-only object the same app owns (plugin-security,
 * `flow-system-identity-write-refusal.ts`).
 *
 * ## The owner is the body's that writes, never its caller's
 *
 * A context is spread into every nested run: an action's write fires another
 * package's hook, a flow calls another package's action. So this key is
 * REPLACED where a body starts and never inherited by one:
 *
 *  - `appAuthoredSystemContext`, the one constructor of app-authored code's
 *    system context, writes the owner it is handed and clears it when it is
 *    handed none;
 *  - a hook's api (`ScopedContext[APP_AUTHORED_HOOK_API]`, objectql), an
 *    action body (`ScopedContext[BODY_OWNER_API]`, objectql, called by the
 *    runtime's body runner) and a flow run (`resolveRunContext` and the resume,
 *    service-automation) each write their own at every start;
 *  - the api a hook registered in code is handed (`buildHookApi`, objectql)
 *    carries none.
 *
 * Within one body it rides every derivation of the context (`sudo()`, a
 * transaction), as the mark does.
 *
 * ## Unknown is an answer
 *
 * A context with no owner is one whose owner the server could not establish:
 * a handler host code registered, a hook a plugin registered in code, a flow
 * registered with no source. A reader treats it as nobody's: two unknown
 * owners are never the same owner ({@link sameAppAutomationOwner}).
 *
 * ## Why a symbol
 *
 * For the mark's reasons: no request, stored row or body value can spell one,
 * so the owner is what the server stamped. `Symbol.for`, because this package
 * ships an ESM and a CJS build. It is not a declared `ExecutionContext` field,
 * so a producer that parses a context carries it across
 * (`carryAppAutomationElevation`).
 */

/** The owner of an app-authored body, or of an object. */
export interface AppAutomationOwner {
  /** The package, or `null` for the environment itself: metadata authored here, in no package. */
  readonly packageId: string | null;
  /**
   * `true` for metadata stored in this environment, `false` for what the
   * package ships. A body stored here under a shipped package's id was written
   * by the environment, not by that package, so the two are different owners.
   */
  readonly stored: boolean;
}

/** The context key of the owner. See the module header. */
export const APP_AUTOMATION_OWNER: unique symbol = Symbol.for('objectstack.core.appAutomationOwner');

/** What package `packageId` ships. No id, no owner. */
export function shippedByPackage(packageId: string | null | undefined): AppAutomationOwner | undefined {
  return packageId ? { packageId, stored: false } : undefined;
}

/** The registry's owner id for a stored definition that no package holds. */
const NO_PACKAGE_SENTINEL = 'sys_metadata';

/** What is stored in this environment, in package `packageId`, or in none (the environment's own). */
export function storedInEnvironment(packageId: string | null | undefined): AppAutomationOwner {
  return { packageId: packageId && packageId !== NO_PACKAGE_SENTINEL ? packageId : null, stored: true };
}

/** The owner `carrier` (a context, or a definition the server stamped) carries, or `undefined`. */
export function appAutomationOwnerOf(carrier: unknown): AppAutomationOwner | undefined {
  if (carrier === null || typeof carrier !== 'object') return undefined;
  return (carrier as { [APP_AUTOMATION_OWNER]?: AppAutomationOwner })[APP_AUTOMATION_OWNER];
}

/**
 * `carrier` with `owner` as its owner, whatever it carried: with none,
 * whatever it carried is taken off. `carrier` itself when nothing changes,
 * else a fresh copy; `carrier` is not changed.
 */
export function withAppAutomationOwner<T extends object>(carrier: T, owner: AppAutomationOwner | undefined): T {
  if (appAutomationOwnerOf(carrier) === owner) return carrier;
  const { [APP_AUTOMATION_OWNER]: _replaced, ...rest } = carrier as T & { [APP_AUTOMATION_OWNER]?: unknown };
  return (owner ? { ...rest, [APP_AUTOMATION_OWNER]: owner } : rest) as T;
}

/** Are both owners known, and one and the same? An unknown owner is nobody's, itself included. */
export function sameAppAutomationOwner(a: AppAutomationOwner | undefined, b: AppAutomationOwner | undefined): boolean {
  return a !== undefined && b !== undefined && a.packageId === b.packageId && a.stored === b.stored;
}
