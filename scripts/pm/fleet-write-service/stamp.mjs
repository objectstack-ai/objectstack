// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/stamp — which source this service was built from.
 *
 * `build.mjs` REPLACES this module in the bundle with the commit and the source digest it built. Unbundled (the
 * self-test, a local import) both are `null`, and `GET /version` says so: an unstamped service is a visible fact,
 * never an assumed-current one.
 */
export const STAMP = Object.freeze({ commit: null, dirty: null, sourceDigest: null });
