// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { SEARCH_COMPANION_FIELD } from '@objectstack/spec/data';

/**
 * [objectstack#42399] The projection the better-auth adapter's `findMany` asks
 * the engine for: every field the object declares except its `formula` fields,
 * or `undefined` (no projection, the read exactly as before) when the object
 * declares none.
 *
 * ## Why
 *
 * A read that names no `fields` makes the engine evaluate every formula field
 * of the object (`planFormulaProjection` in `@objectstack/objectql`), and a
 * formula that reads one hop through a reference costs a read of the related
 * object, issued after the row read, so one more store round. `sys_member`'s
 * record title reads the person through `user_id`, so every `findMany` on it
 * paid a `sys_user` read: `GET /auth/organization/list` ran identity, then
 * `sys_member`, then that `sys_user` read, then `sys_organization`, four serial
 * rounds where three carry the answer.
 *
 * better-auth never sees a formula's value: its output transform
 * (`transformOutput` in `@better-auth/core` `db/adapter/factory.mjs`) copies
 * only the fields of its own schema for the model, and no field of any model
 * it reads here is a formula. So the evaluation is work whose result is
 * dropped, and the projection only stops the engine doing it. The resolver's
 * membership and grant reads in `@objectstack/core` take the same remedy for
 * the same title (the `[#24061]` pins in `auth-prelude-query-count.pin.test.ts`).
 *
 * ## What the rows keep
 *
 * Every declared column, so every key a seam after the read uses (the
 * tombstone rule's `revoked_at`, the internal-field readback, the SSO
 * read halves) is on the row as before; `id` always. Two keys an unprojected
 * read could carry are not asked for:
 *
 * - the search companion, which the engine strips from an unprojected read
 *   and keeps only for a system caller that names it (`stripSearchCompanionFromRead`);
 *   the adapter reads as system, so naming it would add a key, never keep one;
 * - an audit timestamp the object does not declare. Of the objects that
 *   declare a formula, the ones whose field map lacks `updated_at` are models
 *   whose better-auth schema has no `updatedAt` (`member`, `invitation`,
 *   `teamMember`), and the SCIM group member, which no better-auth model reads
 *   by that column.
 *
 * Only `findMany` takes it. `findOne` serves the session-of-record read, which
 * stays as it is (ADR-0127 D7; ruling 7879656273 on objectstack#42127).
 */
export function readProjectionWithoutFormulas(engine: unknown, objectName: string): string[] | undefined {
  const getSchema = (engine as { getSchema?: (name: string) => { fields?: unknown } | undefined } | null)?.getSchema;
  if (typeof getSchema !== 'function') return undefined;
  const fields = getSchema.call(engine, objectName)?.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return undefined;
  const declared = fields as Record<string, { type?: unknown } | undefined>;
  const names = Object.keys(declared);
  if (!names.some((name) => declared[name]?.type === 'formula')) return undefined;
  const projection = names.filter((name) => declared[name]?.type !== 'formula' && name !== SEARCH_COMPANION_FIELD);
  if (!projection.includes('id')) projection.unshift('id');
  return projection;
}
