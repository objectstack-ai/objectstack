// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A platform door that ends sessions through better-auth's `internalAdapter`
 * runs that call inside an endpoint scope, as better-auth's own handler runs
 * every endpoint.
 *
 * better-auth hands its session hooks the endpoint context of the call they run
 * for, and its own handler opens that context for each endpoint it serves. A
 * door the platform mounts itself is not served by that handler, so it opens the
 * context here.
 */

/**
 * Run `fn` with `authContext` (better-auth's `$context`) as the current
 * endpoint's context.
 *
 * `path` is the endpoint path the call stands for. This package's adapter reads
 * it to choose how a session ends (`session-tombstone.ts`,
 * `user-session-sweep-ends-opened-as.ts`); a door that answers for those
 * choices itself names none, and the adapter then acts as it does outside any
 * endpoint.
 */
export async function runInVendorEndpointScope<T>(
  authContext: unknown,
  path: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const { runWithEndpointContext } = await import('@better-auth/core/context');
  const endpoint = { context: authContext, ...(path === undefined ? {} : { path }) };
  return runWithEndpointContext(endpoint as unknown as Parameters<typeof runWithEndpointContext>[0], fn);
}
