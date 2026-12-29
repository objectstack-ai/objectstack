/**
 * ObjectUI — whether the Console shows the company a record belongs to
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44083, ADR-0117 — one rule for every screen.
 *
 * The platform writes the company of a record into `owning_company_id` and
 * serves that column `hidden`, so every column list, filter, group-by and
 * header leaves it out. That is right for an organization with one company,
 * where it would name the same company on every record. With a second company
 * the column says something, so every place that offers fields to choose from
 * offers it too, last in each list. A layout nobody wrote still leaves it out
 * ({@link withoutOfferedCompany}): the record header names the company there.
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
 * the data adapter, which is outside React. A page has one session. ⛔ So this
 * cannot serve server-side rendering, where one module answers many sessions.
 */

import { platformProvisionsStorage, resolveInjectedSystemColumns } from '@objectstack/spec/browser-safe';

const COLUMN = 'owning_company_id';
const UNIT_OBJECT = 'sys_business_unit';

/**
 * A field of a platform object that limits something to a company, by its
 * object. Served `hidden` too, and shown by the same answer: with one company it
 * changes nothing. `sys_webhook.record_company_id` is the company a webhook is
 * limited to (objectstack#44090). `sys_sharing_rule.within_record_company` limits
 * a rule by position to the company of each record (objectstack#46271).
 */
const COMPANY_CHOICES: Readonly<Record<string, string>> = {
  sys_webhook: 'record_company_id',
  sys_sharing_rule: 'within_record_company',
};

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

/**
 * Is `def` the platform's own company column? Read by its kind, as the spec's
 * `isPlatformOwningCompanyColumn` does, and only on an object the platform adds
 * the column to. Everywhere else the name is free, and a field under it is its
 * author's: this module never touches one.
 */
function isPlatformColumn(field: string, def: unknown, object: unknown): def is Record<string, unknown> {
  if (field !== COLUMN || !def || typeof def !== 'object') return false;
  const { type, reference, system } = def as { type?: unknown; reference?: unknown; system?: unknown };
  return type === 'lookup' && reference === UNIT_OBJECT && system === true
    && resolveInjectedSystemColumns(object).owningCompany;
}

/**
 * Is this field the company column, and is it to be shown now? `false` for
 * every other field, and on an object bound to an `external` table, which has
 * no such column to read.
 */
export function offersOwningCompany(field: string, def: unknown, object: unknown): boolean {
  return several && isPlatformColumn(field, def, object) && platformProvisionsStorage(object);
}

/**
 * Set `hidden` on the company column of a served object definition, and on a
 * platform object's {@link COMPANY_CHOICES choice of a company}, by the
 * session's answer. In place and idempotent, like the other ingestion passes:
 * the adapter serves one cached definition again and again, and an answer that
 * changes (another organization) has to reach it too. The server puts its own
 * definition of the column back on every save, so this never reaches metadata.
 */
export function applyOwningCompanyOffer<T>(schema: T): T {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return schema;
  const choice = COMPANY_CHOICES[String((schema as { name?: unknown }).name)];
  const chosen = choice === undefined ? undefined : (fields as Record<string, { hidden?: boolean } | undefined>)[choice];
  if (chosen) chosen.hidden = !several;
  const def = (fields as Record<string, unknown>)[COLUMN];
  if (!isPlatformColumn(COLUMN, def, schema)) return schema;
  const hidden = !offersOwningCompany(COLUMN, def, schema);
  if (def.hidden !== hidden) def.hidden = hidden;
  return schema;
}

/** Does the author place the column in a field group, by the group's own list? */
function placedByAuthor(schema: unknown): boolean {
  const groups = (schema as { fieldGroups?: unknown }).fieldGroups;
  return Array.isArray(groups)
    && groups.some((group) => Array.isArray(group?.fields) && group.fields.includes(COLUMN));
}

/**
 * The definition for a layout nobody wrote: a default record page, the
 * quick-look panel, a related list's own choice of columns, the field count
 * that picks a drawer or a page. The company column is left out of them as it
 * is with one company, so a second company moves no field of theirs. A place
 * that lets a person or an author choose reads the definition itself.
 *
 * The same object back when there is nothing to leave out, and when the author
 * lists the column in a field group: an explicit listing wins.
 */
export function withoutOfferedCompany<T>(schema: T): T {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return schema;
  const def = (fields as Record<string, unknown>)[COLUMN];
  if (!offersOwningCompany(COLUMN, def, schema) || placedByAuthor(schema)) return schema;
  return { ...schema, fields: { ...fields, [COLUMN]: { ...(def as object), hidden: true } } };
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
 * `undefined` for every other field, and while the column is not shown. A
 * filter's field carries its path and target only, so a lookup to units that an
 * author calls `owning_company_id` on an object of another ownership is
 * narrowed too, by the meaning of its name.
 */
export function filterValueScopeOf(fieldPath: string, reference: string | undefined): Record<string, unknown> | undefined {
  if (!several || reference !== UNIT_OBJECT) return undefined;
  return fieldPath.slice(fieldPath.lastIndexOf('.') + 1) === COLUMN ? { kind: 'company' } : undefined;
}
