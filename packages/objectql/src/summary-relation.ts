// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which field of the child does a roll-up that names no `relationshipField`
 * read through? One answer for the summary index
 * (`SummariesAndExpansionFacet.buildSummaryIndex`) and for the record-currency
 * door that admits the roll-up it then totals (`record-currency-aggregate-door.ts`).
 */

import { AUDIT_PROVENANCE_FIELDS, isMultiValueField, referenceCarrierOf, resolveInjectedColumnProvenance } from '@objectstack/spec/data';
import { SystemObjectName } from '@objectstack/spec/system';

const AUDIT_COLUMNS: ReadonlySet<string> = new Set(AUDIT_PROVENANCE_FIELDS);

/** The audit columns stay the platform's under any label: it writes them, whoever declares them. */
function isPlatformColumn(child: unknown, name: string): boolean {
  return AUDIT_COLUMNS.has(name) || resolveInjectedColumnProvenance(child, name) !== 'author';
}

/**
 * The child's field that points back to `parent` (#44748), the first declared
 * in steps 1 and 2:
 *
 *  1. the first authored `lookup` or `master_detail` to `parent`;
 *  2. for a roll-up on Users, the first authored `user` field that holds one
 *     person;
 *  3. the platform's own column (`created_by`, `owner_id`, `organization_id`…),
 *     which every business object carries and which says nothing about what the
 *     author meant. Of several, the first by name, so `created_by` before
 *     `updated_by` whatever order they are registered in: `os validate` names
 *     the column it picks (`summaryRollupFindings`, `data-model-rules.ts` in
 *     `@objectstack/lint`), and `summary-rollup.test.ts` holds the two together.
 *
 * `onUnreadable` hears each relation field whose `reference` no reader can read
 * (#19082); such a field is skipped, so it hides no readable sibling.
 */
export function summaryRelationOf(child: unknown, parent: string, onUnreadable?: (field: string) => void): string | undefined {
  const fields = Object.entries((child as { fields?: Record<string, unknown> } | null | undefined)?.fields ?? {});
  let platformColumn: string | undefined;
  for (const [name, def] of fields) {
    const type = (def as { type?: unknown } | null)?.type;
    if (type !== 'master_detail' && type !== 'lookup') continue;
    let carrier: string | undefined;
    try {
      carrier = referenceCarrierOf(def as Record<string, unknown>, 'summaryRelationOf');
    } catch {
      onUnreadable?.(name);
      continue;
    }
    if (carrier !== parent) continue;
    if (!isPlatformColumn(child, name)) return name;
    if (platformColumn === undefined || name < platformColumn) platformColumn = name;
  }
  if (parent === SystemObjectName.USER) {
    const person = fields.find(([name, def]) =>
      (def as { type?: unknown } | null)?.type === 'user' && !isMultiValueField(def as never) && !isPlatformColumn(child, name));
    if (person) return person[0];
  }
  return platformColumn;
}
