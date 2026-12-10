// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Internal to the runner: not re-exported by `./index.ts`, so not part of the
 * published `@objectstack/scenarios/runner` surface. It lives in its own module
 * so a test can reach it without widening that surface.
 */

import { stripReadDecorations } from '@objectstack/spec/kernel';

/**
 * Template mode's iterated app as a manifest the install door takes: the
 * manifest the run's own install sent, with every collection the app serves
 * (`served`, the environment's items less what it served before the install)
 * replaced by the items served now, so a fresh host installed with it holds
 * the agent's iterate, made live through the app's doors, which a host booted
 * again from the project would not. A collection served empty is left out, as
 * `installableManifest` (`orchestrate.ts`) leaves one out. Each item comes off
 * its read decorations first (`stripReadDecorations`, `@objectstack/spec/kernel`):
 * a served body is no valid input to the schema that produced it until they are
 * removed, and the unmanaged install door refuses a flow that carries one
 * (`unrecognized_keys: _diagnostics`, measured on a blank 18.6.0 host).
 */
export function iteratedManifest(installed: Record<string, unknown>, served: Record<string, unknown[]>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...installed };
  for (const [key, items] of Object.entries(served)) {
    if (items.length) out[key] = items.map(stripReadDecorations);
    else delete out[key];
  }
  return out;
}
