/**
 * ObjectUI — whether the Console shows the company a record belongs to
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44083, ADR-0117 — one rule for every screen.
 *
 * The platform writes the company of a record into `owning_company_id` and
 * serves that column `hidden`, so every column list, filter, group-by and
 * header leaves it out. That is right for an organization with one company,
 * where it would name the same company on every record. With a second company
 * the column says something, so it is served as an ordinary system column (as
 * `owner_id` is): offered everywhere, last in each list, in no default layout.
 *
 * The server answers the question once per session
 * (`hasSeveralCompanies` on `GET /auth/me/permissions`); the Console's shell
 * hands the answer to {@link setSeveralCompanies}, and every place that takes
 * an object definition in runs {@link applyOwningCompanyOffer}. A screen asks
 * nothing: it reads `hidden` as it does for any field.
 *
 * Presentation only. ⛔ Never a permission: field-level read security is asked
 * apart from this, and nothing is allowed or refused by a company.
 *
 * Module state, not a React context, because the definitions are taken in by
 * the data adapter, which is outside React. A page has one session.
 */

const COLUMN = 'owning_company_id';
const UNIT_OBJECT = 'sys_business_unit';

let several = false;
const listeners = new Set<() => void>();

/**
 * The session's answer. Only `true` offers the column: an answer that is
 * missing (an older server, no session) cannot show that a second company
 * exists.
 */
export function setSeveralCompanies(answer: boolean | undefined): void {
  const next = answer === true;
  if (next === several) return;
  several = next;
  for (const listener of [...listeners]) listener();
}

/** Told when the answer changes, so a holder of definitions can run {@link applyOwningCompanyOffer} over them again. */
export function subscribeSeveralCompanies(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The platform's own column. Its name is reserved, so the `system` mark is enough beside it. */
function isPlatformColumn(field: string, def: unknown): def is Record<string, unknown> {
  return field === COLUMN && !!def && typeof def === 'object' && (def as { system?: unknown }).system === true;
}

/**
 * Is this field the company column, and is it to be shown now? `false` for
 * every other field, and on an object bound to an `external` table, which has
 * no such column to read.
 */
export function offersOwningCompany(field: string, def: unknown, object?: unknown): boolean {
  return several && isPlatformColumn(field, def) && !(object as { external?: unknown } | null | undefined)?.external;
}

/**
 * Set `hidden` on the company column of a served object definition by the
 * session's answer. In place and idempotent, like the other ingestion passes:
 * the adapter serves one cached definition again and again, and an answer that
 * changes (another organization) has to reach it too. The server puts its own
 * definition of the column back on every save, so this never reaches metadata.
 */
export function applyOwningCompanyOffer<T>(schema: T): T {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return schema;
  const def = (fields as Record<string, unknown>)[COLUMN];
  if (!isPlatformColumn(COLUMN, def)) return schema;
  const hidden = !offersOwningCompany(COLUMN, def, schema);
  if (def.hidden !== hidden) def.hidden = hidden;
  return schema;
}

/**
 * The name of the company a record belongs to, for a readout such as the record
 * header: the related unit the record read brought along. `undefined` where the
 * column is not shown, the record has no company, or only an id came back,
 * which is no name to show.
 */
export function owningCompanyNameOf(schema: unknown, record: unknown): string | undefined {
  const def = (schema as { fields?: Record<string, unknown> } | null | undefined)?.fields?.[COLUMN];
  if (!offersOwningCompany(COLUMN, def, schema)) return undefined;
  const value = (record as Record<string, unknown> | null | undefined)?.[COLUMN];
  const name = value && typeof value === 'object' ? (value as { name?: unknown }).name : undefined;
  return typeof name === 'string' && name.trim() !== '' ? name : undefined;
}

/** The served label of the company column, or its name. */
export function owningCompanyLabelOf(schema: unknown): string {
  const label = (schema as { fields?: Record<string, { label?: unknown } | undefined> } | null | undefined)?.fields?.[COLUMN]?.label;
  return typeof label === 'string' && label !== '' ? label : COLUMN;
}

/**
 * The records a filter's value picker offers for a field, when that is fewer
 * than all of its target: only units of kind company for the company column,
 * also when it is reached through a lookup (`account.owning_company_id`).
 * `undefined` for every other field.
 */
export function filterValueScopeOf(fieldPath: string, reference: string | undefined): Record<string, unknown> | undefined {
  if (reference !== UNIT_OBJECT) return undefined;
  return fieldPath.slice(fieldPath.lastIndexOf('.') + 1) === COLUMN ? { kind: 'company' } : undefined;
}
