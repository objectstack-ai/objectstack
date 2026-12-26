// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { externalColumnMapTargets, resolveInjectedColumnProvenance } from '@objectstack/spec/data';
import { isFederatedObject } from '@objectstack/core';

/**
 * Is `schema` a federated object (ADR-0015 `external`)? The ONE spelling of
 * that question, moved down to `@objectstack/core` beside the tenancy-scope
 * predicate so the import runner's match lookup asks the same rule (ADR-0138
 * D4's relocation precedent). The same binding, re-exported unchanged; its
 * docblock, with the three schema-sync seams that ask it, lives with it in
 * `@objectstack/core`'s `security/tenant-field.ts`.
 */
export { isFederatedObject };

/**
 * [#21910, generalized by #21918] Is `fieldName` a column the registry
 * INJECTED into a federated object, and that the federated object does not
 * provision?
 *
 * `applySystemFields` injects the platform's columns into every object it
 * registers, ADR-0015 `external` ones included (the #7865 ruling, direction
 * B): the tenant anchor `organization_id`, the ADR-0117 D1 anchor
 * `owning_business_unit_id`, the company `owning_company_id`, the owner
 * `owner_id`, and the audit columns
 * `created_by` / `updated_by` / `created_at` / `updated_at`. The platform
 * provisions no storage for a federated object, so on one, each such column
 * exists in the registered schema and nowhere else. A lookup among them is
 * never a reference to anything: no remote row can hold its value.
 *
 * WHICH columns those are is not decided here. It is the registry's own
 * provenance, `resolveInjectedColumnProvenance` (the #7865 marker,
 * `@objectstack/spec/data`), which answers `'injected-unprovisioned'` exactly
 * for an injected column whose registered definition is the platform's own,
 * on an object whose storage the platform does not provision. ⛔ No list of
 * column names lives here or at any caller. #21910 drew the line at
 * `organization_id` alone, and the business-unit and user deletes then failed
 * on the next injected anchor. A list would only move the line to the next
 * column the registry injects.
 *
 * Two conjuncts:
 *
 * - the object is federated, by {@link isFederatedObject}, the same predicate
 *   `buildDriverOptions`, the related-record read and every schema-sync seam
 *   ask. The provenance below implies it (its `'injected-unprovisioned'` is
 *   only ever answered on an `external` object), so this conjunct changes no
 *   verdict. It comes first because the cascade asks this for every relation
 *   of every registered object on every delete, and it lets a local object
 *   answer without deriving its injection plan;
 * - the provenance answers `'injected-unprovisioned'`. A column the author
 *   declared answers `'author'` and stays a column, including an author's own
 *   `organization_id` or `owner_id`: it may map a real remote column, and a
 *   reader keeps treating it as one (#7859's recorded reasoning). A column
 *   that is neither injected nor declared answers `'absent'`.
 *
 * Every engine reader of an injected column is enumerated, with its
 * disposition, by `federated-injected-column-readers.test.ts`, which fails on
 * a reader with none. The readers that ask this predicate:
 *
 * - `ObjectQL.cascadeDeleteRelations` does not probe a federated object on such
 *   a column. The probe was refused as an unknown column, so deleting the
 *   organization, business unit or user it names was refused;
 * - `ObjectQL.planCascadeAtomicity` does not count such a column as making the
 *   federated object a participant, so its participant test stays the scan's;
 * - `LifecycleService`'s reap and archive passes do not partition a federated
 *   object's rows per tenant on an `organization_id` that is such a column;
 * - the audit stamps do not write such a column, unless a `columnMap` entry
 *   names a remote column for it ({@link isStampableColumn}).
 */
export function isFederatedUnprovisionedInjectedColumn(schema: unknown, fieldName: string): boolean {
  return (
    isFederatedObject(schema) &&
    resolveInjectedColumnProvenance(schema, fieldName) === 'injected-unprovisioned'
  );
}

/**
 * [#42787] May the engine STAMP `fieldName` onto a row it writes to `schema`?
 *
 * The write-side question of the same family, asked by the audit stamps
 * (`ObjectQLPlugin.registerAuditHooks`). `false` exactly when nothing declared
 * says the remote table has the column: the registry injected it into a
 * federated object ({@link isFederatedUnprovisionedInjectedColumn}) and no
 * `external.columnMap` entry names a remote column for it. A stamp there is a
 * column the remote refuses the whole INSERT or UPDATE for.
 *
 * The `columnMap` arm is why this is not the read predicate above: a map entry
 * onto `updated_at` leaves the field's definition the platform's own, and the
 * driver writes the column it names. It is the arm `isOwnerAnchorUnprovable`
 * (`@objectstack/spec/data`) carries for `owner_id`.
 *
 * Always `true` for an object whose storage the platform provisions.
 */
export function isStampableColumn(schema: unknown, fieldName: string): boolean {
  return !isFederatedUnprovisionedInjectedColumn(schema, fieldName) || externalColumnMapTargets(schema, fieldName);
}
