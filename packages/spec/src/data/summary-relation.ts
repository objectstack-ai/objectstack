// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which field of the child does a roll-up (`summary`) that names no
 * `relationshipField` read through? One answer for every place that asks:
 * the engine's summary index and its record-currency door
 * (`@objectstack/objectql`), the publish check (`@objectstack/lint`) and the
 * landed-roll-up probe (`@objectstack/metadata-protocol`). Each kept a scan of
 * its own before #44748.
 *
 * It needs the child as declared or registered. ⛔ Not the one a `/meta` read
 * serves: that leaves out the fields its reader may not see and translates
 * labels, so another field could come first. The Console therefore asks the
 * server for the total of an unnamed roll-up instead of working out the field.
 *
 * Reads the document only, like the injected-column derivation it uses, and is
 * tolerant of a bare record: it answers before registration injects the
 * platform's columns and after.
 */

import { AUDIT_PROVENANCE_FIELDS } from './field-group-layout';
import { injectedSystemColumnDefs, resolveInjectedColumnProvenance } from './injected-system-column-provenance';
import { isMultiValueField, referenceCarrierOf } from './field-value-types';
import { SystemFieldName, SystemObjectName } from '../system/constants/system-names';

const AUDIT_COLUMNS: ReadonlySet<string> = new Set(AUDIT_PROVENANCE_FIELDS);

/** The child's field an unnamed roll-up reads through. */
export interface SummaryRelation {
  /** The child's field that holds the parent's id. */
  readonly field: string;
  /** The platform adds and stamps this column; the author declared no link of their own that could be read instead. */
  readonly platformColumn: boolean;
}

/** `[name, def]` of each declared field, in declared order, from either registered shape. */
function declaredFields(child: unknown): Array<readonly [string, Record<string, unknown>]> {
  const fields = (child as { fields?: unknown } | null | undefined)?.fields;
  if (!fields || typeof fields !== 'object') return [];
  const entries: Array<readonly [unknown, unknown]> = Array.isArray(fields)
    ? fields.map((def) => [(def as { name?: unknown } | null)?.name, def] as const)
    : Object.entries(fields);
  return entries.filter((entry): entry is readonly [string, Record<string, unknown>] =>
    typeof entry[0] === 'string' && entry[0] !== '' && !!entry[1] && typeof entry[1] === 'object');
}

/**
 * The child's field that points back to `parent`; `undefined` when none does.
 *
 *  1. The first authored `lookup` or `master_detail` to `parent` that holds one
 *     record.
 *  2. For a roll-up on Users, the first authored `user` field that holds one
 *     person.
 *  3. A column the platform adds and stamps (`created_by`, `organization_id`,
 *     `owning_business_unit_id`, `owning_company_id`…), under any label: it says nothing about what
 *     the author meant. Of several, the first by name, so `created_by` before
 *     `updated_by` in whatever order they are declared.
 *  4. The first authored link that holds several records. No child row is
 *     matched to one parent by it, so every other answer comes first.
 *
 * `owner_id` can be reassigned, so one the author declares is the author's;
 * the platform's own definition of it is the platform's.
 *
 * `onUnreadable` hears each relation field whose `reference` is not readable
 * ({@link referenceCarrierOf} throws); such a field is passed over, so it hides
 * no readable sibling.
 */
export function summaryRelationOf(
  child: unknown,
  parent: string,
  onUnreadable?: (field: string) => void,
): SummaryRelation | undefined {
  const injected = injectedSystemColumnDefs(child);
  const isPlatformColumn = (name: string): boolean =>
    AUDIT_COLUMNS.has(name) ||
    (Object.prototype.hasOwnProperty.call(injected, name) &&
      (name !== SystemFieldName.OWNER_ID || resolveInjectedColumnProvenance(child, name) !== 'author'));

  const declared = declaredFields(child);
  const names = new Set(declared.map(([name]) => name));
  const platform: string[] = [];
  let single: string | undefined;
  let several: string | undefined;
  for (const [name, def] of [...declared, ...Object.entries(injected).filter(([name]) => !names.has(name))]) {
    if (def.type !== 'master_detail' && def.type !== 'lookup') continue;
    let carrier: string | undefined;
    try {
      carrier = referenceCarrierOf(def, 'summaryRelationOf');
    } catch {
      onUnreadable?.(name);
      continue;
    }
    if (carrier !== parent) continue;
    if (isPlatformColumn(name)) platform.push(name);
    else if (isMultiValueField(def as never)) several ??= name;
    else single ??= name;
  }
  if (single === undefined && parent === SystemObjectName.USER) {
    single = declared.find(([name, def]) => def.type === 'user' && !isMultiValueField(def as never) && !isPlatformColumn(name))?.[0];
  }
  if (single !== undefined) return { field: single, platformColumn: false };
  if (platform.length > 0) return { field: platform.sort()[0]!, platformColumn: true };
  return several === undefined ? undefined : { field: several, platformColumn: false };
}
