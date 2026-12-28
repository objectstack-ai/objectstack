// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46538] What a line grid column's own `visibleWhen`
 * (`fieldGroups[].formColumns[].visibleWhen`) may read, as one decision.
 *
 * The grid asks the predicate once for the whole table and binds one root:
 * `parent`, the header record as the form holds it. No line stands behind the
 * question, so `record` is unbound there, and so is every other root. A
 * predicate the grid cannot evaluate counts as unknown and the column stays in
 * view, so a wrong one is silent: the column is simply always there. This is
 * where the author hears it instead.
 *
 * The header is the object the field group sits on, so its fields are known
 * here and an unknown name is refused, as is a read through one of its
 * reference fields: the header holds the related record's bare id.
 */

import {
  SCOPE_ROOTS,
  analyzeRelationshipTraversals,
  collectCelRootIdentifiers,
  firstUndeclaredReference,
  nearestName,
} from '@objectstack/formula';
import { REFERENCE_VALUE_TYPES } from '@objectstack/spec/data';

/** The one root the grid binds for the predicate. */
export const GRID_COLUMN_VISIBLE_WHEN_ROOT = 'parent';

/** The object the field group sits on: the lines' header. */
export interface GridColumnHeader {
  name: string | undefined;
  /** Its field names, or `undefined` when the stack does not declare it. */
  fields?: readonly string[];
  /** Field name to declared type. */
  types?: Readonly<Record<string, string>>;
}

const CONSEQUENCE = 'The grid cannot evaluate the predicate, so the column would always show.';

/** The refusal for `source`, or `null` when it reads what the grid can answer. */
export function gridColumnVisibleWhenIssue(source: string, header: GridColumnHeader): string | null {
  const read = collectCelRootIdentifiers(source);
  // A source that does not parse is the syntax check's to report.
  if (!read.ok) return null;

  const line = ['record', 'previous'].find((root) => read.roots.includes(root));
  if (line) {
    return (
      `\`visibleWhen\` of a grid column reads \`${line}\`, but the question is asked once for the whole ` +
      `table, not for each line, and binds only \`${GRID_COLUMN_VISIBLE_WHEN_ROOT}\`, the header record. ${CONSEQUENCE} ` +
      `Read a header field (\`parent.<field>\`), or, for a rule about one line, declare \`readonlyWhen\` or ` +
      `\`requiredWhen\` on the column: those are asked for each cell and read both.`
    );
  }

  const elsewhere = SCOPE_ROOTS.find((root) => root !== GRID_COLUMN_VISIBLE_WHEN_ROOT && read.roots.includes(root));
  if (elsewhere) {
    return (
      `\`visibleWhen\` of a grid column reads \`${elsewhere}\`, but it binds only ` +
      `\`${GRID_COLUMN_VISIBLE_WHEN_ROOT}\`, the header record. ${CONSEQUENCE} Read a header field ` +
      `(\`parent.<field>\`) instead.`
    );
  }

  const bare = firstUndeclaredReference(source);
  if (bare) {
    return (
      `\`visibleWhen\` of a grid column reads the bare name \`${bare}\`, which is bound to nothing. ` +
      `${CONSEQUENCE} Write a header field as \`parent.<field>\`.`
    );
  }

  const analysis = analyzeRelationshipTraversals(source, GRID_COLUMN_VISIBLE_WHEN_ROOT);
  if (!analysis || !header.fields?.length) return null;
  const known = new Set(header.fields);
  const unknown = [...analysis.bareFields, ...analysis.traversals.keys()].find((field) => !known.has(field));
  if (unknown !== undefined) {
    const suggestion = nearestName(unknown, header.fields);
    return (
      `\`visibleWhen\` of a grid column reads \`parent.${unknown}\`, but the header '${header.name}' has no field ` +
      `\`${unknown}\`${suggestion ? `: did you mean \`${suggestion}\`?` : '.'} ${CONSEQUENCE}`
    );
  }
  for (const field of analysis.traversals.keys()) {
    const type: unknown = header.types?.[field];
    if (typeof type !== 'string' || !REFERENCE_VALUE_TYPES.has(type)) continue;
    const leaf = [...(analysis.traversals.get(field) ?? [])].sort()[0];
    return (
      `\`visibleWhen\` of a grid column reads \`parent.${field}.${leaf}\`, but \`${field}\` is a ${type} field and ` +
      `the header holds only the related record's id. ${CONSEQUENCE} Keep the value in a field of ` +
      `'${header.name}' itself (\`lookupAutofill\` on \`${field}\`, with \`overwrite: true\`, fills it when a record is picked) ` +
      `and read that field.`
    );
  }
  return null;
}
