// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The api an action body writes through, with the owner of that body on its
 * context (`app-automation-owner.ts`, `@objectstack/core`).
 *
 * The door that dispatches an action builds its `ctx.api` before it knows
 * which handler answers: the declaration's package is not always the body's
 * (a stored `.custom` override runs under the base package's name, and a host
 * handler can serve a package's declared action). The body runner does know,
 * so it stamps the owner here, as the body starts. A stamp is a REPLACEMENT:
 * with no owner, whatever the caller's context carried is taken off, so an
 * action one package's flow calls is never judged as that package's.
 *
 * A hook's api takes its owner where the hook wrapper derives it
 * (`APP_AUTHORED_HOOK_API`, `hook-run-as.ts`).
 *
 * `Symbol.for` for the reasons `platform-system-api.ts` gives, and like it no
 * nameable member of `ScopedContext`: the runtime wraps the api it hands a
 * handler (`deriveThroughSeam`), and that walk serves a symbol-keyed member
 * that derives an api, wrapped as `sudo()`'s answer is.
 */

import type { AppAutomationOwner } from '@objectstack/core';
import type { ScopedContext } from './engine.js';

/** The key the engine's `ScopedContext` derives a body's own api under. */
export const BODY_OWNER_API: unique symbol = Symbol.for('objectstack.objectql.bodyOwnerApi');

interface BodyOwnerDerivableApi {
  [BODY_OWNER_API](owner: AppAutomationOwner | undefined): ScopedContext;
}

/**
 * `api` for a body of `owner` (`undefined`: not established). An api this
 * engine did not build has no context to stamp, and is returned as is.
 */
export function apiOfBodyOwner<T>(api: T, owner: AppAutomationOwner | undefined): T {
  const derivable = api as Partial<BodyOwnerDerivableApi> | null | undefined;
  if (!derivable || typeof derivable[BODY_OWNER_API] !== 'function') return api;
  return derivable[BODY_OWNER_API](owner) as T;
}
