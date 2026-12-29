/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The roots of the surrounding predicate scope an `ActionRunner`'s bag binds,
 * so an action gate the runner evaluates answers the way the same predicate
 * answers on every predicate-scope surface (the objectui#6493 "one bag" rule).
 *
 * The runner evaluates its own gates — the engine's `visible` filter,
 * `execute`'s `disabled` re-check, `params[].visible` — against ITS bag, which
 * a host seeds with its own `record` / `user` / `ctx` and never with the
 * scope's roots. Two of those roots are bound onto it here:
 *
 *   - `current_user` (objectui#11212, objectui#11242): the ONE subject object
 *     `ExpressionProvider` publishes under `current_user` / `user` /
 *     `ctx.user` / `os.user`, carrying the caller's effective object
 *     permissions once they have loaded. The same object, not a copy: the
 *     engine answers `can` only for a receiver IDENTICAL to the bound
 *     `current_user`. The runner's `user` / `ctx.user` / `os.user` stay the
 *     host's own object, which carries the `systemPermissions` the capability
 *     gate reads.
 *   - `features`: the deployment's public auth flags (`/auth/config`'s
 *     `features`), the root a `requiresFeature` gate is lowered onto at parse
 *     time (`featureGatePredicate` in `@objectstack/spec/kernel`, e.g.
 *     `… && features.twoFactor == true`), and the root a hand-written
 *     `features.cloudManaged != true` gate reads. Unbound, every such gate
 *     faulted on the runner's bag and the action was hidden fail-closed — on a
 *     deployment with two-factor on, nobody could see "Enable Two-Factor Auth"
 *     on their own record, while the same predicate answered on the record
 *     header and the related-list toolbar, which read the scope directly.
 *
 * A root the scope does not carry (no `ExpressionProvider` above, `{}`) is not
 * bound, so a host's own context value for it, if it passed one, stays.
 *
 * `key` is what a caller memoises the binding on: what the binding READS,
 * never the objects' identities (memoised values upstream — AGENTS.md #10).
 * The subject's serialisable fields and the deployment flags, plus the
 * permissions map the subject carries, which the upstream adapter caches per
 * payload outside React, so its identity changes only when the payload does.
 */

import { subjectPermissionsOf, type ActionContext } from '@object-ui/core';
import { usePredicateScope } from './useExpression.js';

export interface RunnerScopeBindings {
  /** The roots to write onto the runner's bag (empty when the scope has none). */
  bound: Partial<ActionContext>;
  /** A content key over what `bound` carries, for memo dependencies. */
  key: string;
  /** The permissions map the subject carries (a memo dependency by identity). */
  subjectPermissions: ReturnType<typeof subjectPermissionsOf>;
}

export function useRunnerScopeBindings(): RunnerScopeBindings {
  const scope = usePredicateScope();
  const subject = scope.current_user as Record<string, unknown> | undefined;
  const features = scope.features as Record<string, unknown> | undefined;
  const bound: Partial<ActionContext> = {};
  if (subject !== undefined) (bound as Record<string, unknown>).current_user = subject;
  if (features !== undefined) (bound as Record<string, unknown>).features = features;
  const key = JSON.stringify([subject ?? null, features ?? null]);
  return { bound, key, subjectPermissions: subjectPermissionsOf(subject) };
}
