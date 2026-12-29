/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ExpressionEvaluator, columnIdentity, hasDeclaredPredicate, withoutOfferedCompany, type RestOfPage } from '@object-ui/core';
import { FIELD_GROUP_SYSTEM_FIELDS } from '@objectstack/spec/browser-safe';
import { deriveFieldGroupDetailEntries, type FieldGroupDetailEntry, type ObjectDefLike } from './buildDefaultPageSchema';

/**
 * What the other sections of the page's `record:details` blocks draw on the same
 * record, as their author wrote them.
 */
export interface ClaimedByOtherSections {
  /** The group keys other sections name with `{ group }`, a group hidden on this record included. */
  groups: ReadonlySet<string>;
  /** The field names other sections list. */
  fields: ReadonlySet<string>;
}

/**
 * The claims in front of a `{ group: '*' }` section: `others`, the sections
 * beside it in its own block, and what the page's other `record:details` blocks
 * name (objectstack#45872, `withRestOfPage` in `@object-ui/core`).
 */
export function claimedByOthers(others: readonly any[], onPage: RestOfPage | undefined, def: ObjectDefLike | undefined): ClaimedByOtherSections {
  const highlights = onPage?.highlightFields ? (def as { highlightFields?: unknown } | undefined)?.highlightFields : undefined;
  return {
    groups: new Set<string>([
      ...others.map((s) => s?.group).filter((g) => typeof g === 'string'),
      ...(onPage?.groups ?? []),
    ]),
    fields: new Set<string>([
      ...others
        .flatMap((s) => (typeof s?.group !== 'string' && Array.isArray(s?.fields) ? s.fields : []))
        .map((entry) => columnIdentity(entry))
        .filter((n): n is string => !!n),
      ...(onPage?.fields ?? []),
      ...(Array.isArray(highlights) ? highlights.filter((n): n is string => typeof n === 'string') : []),
    ]),
  };
}

/**
 * Does a block before this one on the page draw the rest already, for this
 * reader and on this record? Two blocks may hold `'*'`; the first in page order
 * (the order in which the metadata lists them, regions included) that is not
 * hidden draws it, in a closed tab too. A block whose `visibleWhen`, or a
 * container's, is false draws nothing, so it leaves the rest to the next. A
 * condition that cannot be evaluated hides its block (`SchemaRenderer`), and is
 * reported there.
 *
 * The limit: `scope` is the later block's. A condition that needs what only its
 * own place gives (`data` of a container with an API binding, a tab's own row
 * fields, the page's `record` before a block bound to another record) cannot be
 * evaluated here, so it reads as not met and both blocks draw the rest. Where
 * the later block stands inside a `data` of its own, that one is read, and
 * neither may draw it.
 */
export function restDrawnEarlier(
  onPage: RestOfPage | undefined,
  hasCapabilities: (required: string[]) => boolean,
  scope: () => Record<string, unknown>,
): boolean {
  if (!onPage || onPage.earlier.length === 0) return false;
  const evaluator = new ExpressionEvaluator(scope());
  const holds = (condition: unknown): boolean => {
    let faulted = false;
    const verdict = evaluator.evaluateCondition(condition as never, { onFault: () => { faulted = true; } });
    return faulted ? !hasDeclaredPredicate(condition) : verdict;
  };
  return onPage.earlier.some(
    ({ conditions, requiredPermissions }) => hasCapabilities([...requiredPermissions]) && conditions.every(holds),
  );
}

/**
 * What the `record:details` section `{ group: '*' }` stands for
 * (objectstack#43131, `@objectstack/spec`'s `SECTION_GROUPS_REMAINDER`): every
 * declared field group no other section names, in declared order and without
 * the fields another section lists (of this block or of another block of the page), then the fields in no group. A group left
 * with no field is not returned.
 *
 * The groups are {@link deriveFieldGroupDetailEntries}'s, the derivation behind
 * `{ group: KEY }` and the default page, so a group reads the same here as
 * there. That derivation answers `null` when no group applies (the object
 * declares none, or no visible field joins one); the rest is then every
 * visible field but the system ones, the same fields its ungrouped bucket holds.
 *
 * Which of these fields the reader sees is not decided here: `record:details`
 * runs them through the filters of every other section.
 */
export function deriveRemainderEntries(
  def: ObjectDefLike | undefined,
  claimed: ClaimedByOtherSections,
): FieldGroupDetailEntry[] {
  const entries = deriveFieldGroupDetailEntries(def) ?? [{ section: { fields: ungroupedFieldNames(def) } }];
  return entries.flatMap((entry) => {
    if (entry.key !== undefined && claimed.groups.has(entry.key)) return [];
    const fields = (entry.section.fields as Array<string | { name: string }>).filter(
      (field) => !claimed.fields.has(typeof field === 'string' ? field : field.name),
    );
    return fields.length > 0 ? [{ ...entry, section: { ...entry.section, fields } }] : [];
  });
}

/** The visible, non-system fields of an object whose field groups do not apply, in declaration order. */
function ungroupedFieldNames(def: ObjectDefLike | undefined): string[] {
  return Object.entries(withoutOfferedCompany(def)?.fields ?? {})
    .filter(([name, field]) => (field as { hidden?: unknown } | undefined)?.hidden !== true && !FIELD_GROUP_SYSTEM_FIELDS.has(name))
    .map(([name]) => name);
}
