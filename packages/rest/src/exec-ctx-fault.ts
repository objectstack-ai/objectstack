// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The faults of an execution-context resolve that must reach the door as
 * faults, never as "no context".
 *
 * `RestServer.computeExecCtx` and the nets above it fail closed: a fault
 * resolves to `undefined`, and a gate reads `undefined` as an anonymous caller
 * and answers `401`. That is wrong for two faults, where nobody judged the
 * caller at all:
 *
 *  - the permission store could not be read (`AuthzStoreUnavailableError`);
 *  - the fault declares a 5xx status of its own. The case that matters is a
 *    host whose environment kernel is still starting: `getOrCreate` rejects
 *    with `statusCode: 503`, and a person with a valid session was told that
 *    they are not signed in.
 *
 * Every other fault keeps the fail-closed answer.
 */

import { rethrowAuthzStoreUnavailable } from '@objectstack/core';
import { declaredHttpStatus } from '@objectstack/types';

/**
 * The `.catch` argument of the nets that decide a door's answer. It re-raises
 * the error object it was given, never a wrapper, so whatever else the
 * producer declared on it (`retryAfterSeconds`) is still there for the door.
 */
export function rethrowUnjudgedCallerFault(err: unknown): undefined {
    if ((declaredHttpStatus(err) ?? 0) >= 500) throw err;
    return rethrowAuthzStoreUnavailable(err);
}
