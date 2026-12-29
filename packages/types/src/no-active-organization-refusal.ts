// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46591] The refusal of a write that has no organization to land in, because
 * the session has no active one (ADR-0123 D2, D4): `403 PERMISSION_DENIED`,
 * naming what is missing.
 *
 * Two layers refuse such a write. A record write is refused by the tenant wall
 * (`@objectstack/plugin-security`). A door that first stores a row of its own
 * as the system (an upload's `sys_file`, an import's `sys_import_job`) passes
 * the wall, and the engine refuses it with
 * `SystemWriteOrganizationRequiredError`. That error declares `500` because its
 * usual cause is server code that lost the organization. A door that handed the
 * session's organization on knows better: the session has none. Such a door asks
 * {@link noActiveOrganizationRefusal} and answers what the wall answers.
 *
 * ⛔ Only for a door that passed the session's own organization to the write.
 * Anywhere else the engine's `500` is the right answer, so the shared
 * classification does not read this rule.
 */

/** The wall's sentence. `principal` is who has no active organization. */
export function noActiveOrganizationMessage(object: string, operation: string, principal = 'this session'): string {
  return (
    `[Security] Access denied: '${object}' is scoped to an organization, and ` +
    `${principal} has no active organization — so this ${operation} has no ` +
    `organization to place the record in. Join or select an active organization and retry.`
  );
}

/** What a door answers, as an error every exit classifies by its declaration. */
export interface NoActiveOrganizationRefusal extends Error {
  readonly status: 403;
  readonly code: 'PERMISSION_DENIED';
}

/**
 * The refusal to answer when `err` is the engine's refusal of an insert that
 * carried no organization under a walled posture, or `undefined` for anything
 * else. An error that wraps the engine's (the storage store's) is read through
 * its `cause`. A `single` install with no organization, or with several, is a
 * fault of the install and is not translated.
 *
 * Recognised by the declared `code` and `reason`, never by the message: this
 * package cannot import `@objectstack/objectql`.
 */
export function noActiveOrganizationRefusal(err: unknown): NoActiveOrganizationRefusal | undefined {
  const thrown = engineRefusal(err) ?? engineRefusal((err as { cause?: unknown } | null | undefined)?.cause);
  if (!thrown) return undefined;
  return Object.assign(new Error(noActiveOrganizationMessage(thrown.object, 'insert')), {
    status: 403 as const,
    code: 'PERMISSION_DENIED' as const,
  });
}

function engineRefusal(err: unknown): { object: string } | undefined {
  const e = err as { code?: unknown; reason?: unknown; object?: unknown } | null | undefined;
  if (e?.code !== 'ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED' || e.reason !== 'walled-posture') return undefined;
  return typeof e.object === 'string' ? { object: e.object } : undefined;
}
