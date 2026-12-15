// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one `EvalUser` factory (ADR-0068 D1), as a plain function; the shape it
 * builds is `EvalUserSchema` in `./eval-user.zod.ts`.
 *
 * Zod-free (a type-only import of the shape), so a browser's first load and
 * `@objectstack/formula` build a user without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

import { BUILTIN_IDENTITY_PLATFORM_ADMIN } from './builtin-identity-names';
import type { EvalUserParsed } from './eval-user.zod';

/**
 * Build a canonical EvalUser from loosely-typed source fields. The single factory
 * every surface uses (server buildScope, the customSession bridge, objectui
 * fallback/guest/preview users) so the user shape — and the isPlatformAdmin
 * derivation — never drifts. isPlatformAdmin is always derived from positions.
 */
export function createEvalUser(input: {
  id: string;
  name?: string | null;
  email?: string | null;
  positions?: readonly string[] | null;
  organizationId?: string | null;
}): EvalUserParsed {
  const positions = Array.from(
    new Set((input.positions ?? []).map((r) => String(r).trim()).filter(Boolean))
  );
  return {
    id: input.id,
    ...(input.name != null ? { name: input.name } : {}),
    ...(input.email != null ? { email: input.email } : {}),
    positions,
    isPlatformAdmin: positions.includes(BUILTIN_IDENTITY_PLATFORM_ADMIN),
    ...(input.organizationId !== undefined ? { organizationId: input.organizationId } : {}),
  };
}
