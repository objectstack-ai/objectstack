// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1] The record depth `@objectstack/plugin-security` stamps on the
 * context it forwards, and the one accessor that reads it.
 *
 * `__readScope` / `__writeScope` carry a {@link RecordDepth}: the scope, and
 * for a unit depth the units it applies in, and beside it the companies of a
 * `company` depth. They are operation-private keys
 * (`@objectstack/core`, `operation-private-keys.ts`), not fields of
 * `ExecutionContext`, so the cast lives here and nowhere else. A context with
 * no stamp, or with anything that is not a depth, reads as `own`: depth is a
 * widening input, so the narrowest answer is the safe one.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { PLATFORM_CAPABILITY_PROVIDERS } from '@objectstack/spec/kernel';
import type { IHierarchyScopeResolver, RecordDepth } from '@objectstack/spec/contracts';

const DEPTH_SCOPES: ReadonlySet<unknown> = new Set(['own', 'own_and_reports', 'unit', 'unit_and_below', 'org']);
const OWN: RecordDepth = Object.freeze({ scope: 'own' });

function stamped(context: ExecutionContext, key: '__readScope' | '__writeScope'): RecordDepth {
  const depth = (context as unknown as Record<string, RecordDepth | undefined>)[key];
  return depth && typeof depth === 'object' && DEPTH_SCOPES.has(depth.scope) ? depth : OWN;
}

/** The read depth stamped on `context`, `own` where there is none. */
export const stampedReadDepth = (context: ExecutionContext): RecordDepth => stamped(context, '__readScope');

/** The write depth stamped on `context`, `own` where there is none. */
export const stampedWriteDepth = (context: ExecutionContext): RecordDepth => stamped(context, '__writeScope');

/**
 * How a hierarchy depth is applied: `none` (no resolver, so as `own`), `scope`
 * (a resolver that answers the scope alone) or `legs` (one that applies
 * `HierarchyScopeContext.depthLegs`).
 */
export type HierarchyDepthSupport = 'none' | 'scope' | 'legs';

/** The one reading of what `resolver` applies: enforcement and the access explanation both take it. */
export function depthSupportOf(resolver: IHierarchyScopeResolver | null | undefined): HierarchyDepthSupport {
  if (!resolver) return 'none';
  return resolver.appliesDepthLegs === true ? 'legs' : 'scope';
}

/** The provider of the `hierarchy-security` capability, as the capability registry names it. */
const PROVIDER = PLATFORM_CAPABILITY_PROVIDERS['hierarchy-security'].package;

/**
 * [ADR-0090 Addendum] Logged once per service instance (one per boot), the
 * first time a unit depth is resolved through a `hierarchy-scope-resolver` that
 * does not declare `appliesDepthLegs`. The resolver is asked all the same; no
 * request changes.
 */
export const HIERARCHY_RESOLVER_DEPTH_LEGS_NOTICE =
  '[sharing] record depth per post is not provided: with it, the `unit` / `unit_and_below` depth of each post ' +
  'applies in the business unit the post is anchored to. The registered hierarchy-scope-resolver does not declare ' +
  `\`appliesDepthLegs\`. Install a release of ${PROVIDER} that declares it, or set it on your own resolver once it ` +
  'applies `depthLegs`. No request changes. Logged once per boot.';
