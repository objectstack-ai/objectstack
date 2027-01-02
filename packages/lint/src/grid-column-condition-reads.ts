// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46538] What a line grid column's own `visibleWhen`
 * (`fieldGroups[].formColumns[].visibleWhen`) may read, as one decision.
 * [#46579] And what its `readonlyWhen` and `requiredWhen` may read, as another
 * ({@link gridColumnCellWhenIssue}), and both for a column written in a page.
 *
 * The grid asks the predicate once for the whole table and binds one root:
 * `parent`, the header record as the form holds it. No line stands behind the
 * question, so `record` is unbound there, and so is every other root. A
 * predicate the grid cannot evaluate counts as unknown and the column stays in
 * view, so a wrong one is silent. Beside a part the grid does evaluate (`&&`,
 * `||`) it answers where that part decides, so the sentences speak of the read
 * and not of the predicate. This is where the author hears it instead.
 *
 * The header is the object the field group sits on, or the one the page block
 * binds, so its fields are known here and an unknown name is refused, as is a
 * read through one of its reference fields: the header holds the related
 * record's bare id.
 *
 * The cell rules are asked for each line and bind two roots, `record` (the
 * line) and `parent`. [#47896] A name neither record has is refused there too:
 * the read faults on every line, and the cell falls back in silence.
 */

import {
  SCOPE_ROOTS,
  analyzeRelationshipTraversals,
  nearestName,
} from '@objectstack/formula';
import { REFERENCE_VALUE_TYPES } from '@objectstack/spec/data';
import { unboundFlowCelRoots } from './flow-cel-root-scope.js';
import { recordsOf } from './object-graph.js';

/** The one root the grid binds for the predicate. */
const HEADER_ROOT = 'parent';

/** The lines' header: the object the field group sits on, or the one the page block binds. */
export interface GridColumnHeader {
  name: string | undefined;
  /** Its field names, or `undefined` when the stack does not declare it. */
  fields?: readonly string[];
  /** Field name to declared type. */
  types?: Readonly<Record<string, string>>;
}

/**
 * The names `source` reads that `bound` does not hold, the platform's scope
 * roots apart from any other bare name. A name the condition binds itself (the
 * element of an `exists`, a `cel.bind`) is its own and not a read. Both are
 * empty for a source that does not parse: that is the syntax check's to report.
 */
function unboundReads(source: string, bound: readonly string[]): { scope: string[]; bare: string[] } {
  const roots = unboundFlowCelRoots(source, { provable: true, bound: new Set(bound) }).map(({ root }) => root);
  const isScope = (root: string): boolean => (SCOPE_ROOTS as readonly string[]).includes(root);
  return { scope: roots.filter(isScope), bare: roots.filter((root) => !isScope(root)) };
}

/** Whether the condition gives its own variable the record's name, so `parent.x` or `record.x` need not be a field of it. */
const REBINDS = { parent: /\(\s*parent\s*,/, record: /\(\s*record\s*,/ } as const;

/**
 * What `source` reads as `root.<field>`, and the first name among it the
 * object does not have. `null` where that is not known: the source does not
 * parse, it gives `root`'s name to its own variable, or the stack does not
 * declare the object.
 */
function fieldReads(source: string, root: keyof typeof REBINDS, fields: readonly string[] | undefined) {
  if (!fields?.length || REBINDS[root].test(source)) return null;
  const analysis = analyzeRelationshipTraversals(source, root);
  if (!analysis) return null;
  const known = new Set(fields);
  const unknown = [...analysis.bareFields, ...analysis.traversals.keys()].find((field) => !known.has(field));
  const near = unknown === undefined ? undefined : nearestName(unknown, fields);
  return { traversals: analysis.traversals, unknown, suggestion: near ? `: did you mean \`${near}\`?` : '.' };
}

/** What the grid does with such a read. Another part of the predicate may still hide the column. */
const CONSEQUENCE = 'The grid cannot evaluate that read, so it never hides the column.';

/** The refusal for `source`, or `null` when it reads what the grid can answer. */
export function gridColumnVisibleWhenIssue(source: string, header: GridColumnHeader): string | null {
  const unbound = unboundReads(source, [HEADER_ROOT]);

  const line = ['record', 'previous'].find((root) => unbound.scope.includes(root));
  if (line) {
    return (
      `\`visibleWhen\` of a grid column reads \`${line}\`, but the question is asked once for the whole ` +
      `table, not for each line, and binds only \`${HEADER_ROOT}\`, the header record. ${CONSEQUENCE} ` +
      `Read a header field (\`parent.<field>\`), or, for a rule about one line, declare \`readonlyWhen\` or ` +
      `\`requiredWhen\` on the column: those are asked for each cell and read \`record\` too.`
    );
  }

  const elsewhere = unbound.scope[0];
  if (elsewhere) {
    return (
      `\`visibleWhen\` of a grid column reads \`${elsewhere}\`, but it binds only ` +
      `\`${HEADER_ROOT}\`, the header record. ${CONSEQUENCE} Read a header field ` +
      `(\`parent.<field>\`) instead.`
    );
  }

  const bare = unbound.bare[0];
  if (bare) {
    return (
      `\`visibleWhen\` of a grid column reads the bare name \`${bare}\`, which is bound to nothing. ` +
      `${CONSEQUENCE} Write a header field as \`parent.<field>\`.`
    );
  }

  const reads = fieldReads(source, HEADER_ROOT, header.fields);
  if (!reads) return null;
  if (reads.unknown !== undefined) {
    return (
      `\`visibleWhen\` of a grid column reads \`parent.${reads.unknown}\`, but the header '${header.name}' has no field ` +
      `\`${reads.unknown}\`${reads.suggestion} ${CONSEQUENCE}`
    );
  }
  for (const field of reads.traversals.keys()) {
    const type: unknown = header.types?.[field];
    if (typeof type !== 'string' || !REFERENCE_VALUE_TYPES.has(type)) continue;
    const leaf = [...(reads.traversals.get(field) ?? [])].sort()[0];
    return (
      `\`visibleWhen\` of a grid column reads \`parent.${field}.${leaf}\`, but \`${field}\` is a ${type} field and ` +
      `the header holds only the related record's id. ${CONSEQUENCE} Keep the value in a field of ` +
      `'${header.name}' itself (\`lookupAutofill\` on \`${field}\`, with \`overwrite: true\`, fills it when a record is picked) ` +
      `and read that field.`
    );
  }
  return null;
}

/** The roots the grid binds for a cell rule. */
const CELL_ROOTS: readonly string[] = ['record', HEADER_ROOT];

/** What the grid does with such a read. Another part of the rule may still decide the cell. */
const CELL_CONSEQUENCE = {
  readonlyWhen: 'The grid cannot evaluate that read, so it never locks the cell.',
  requiredWhen: 'The grid cannot evaluate that read, so it never marks the cell as required.',
} as const;

export type GridColumnCellSlot = keyof typeof CELL_CONSEQUENCE;

/** The two cell rules, in the order they are reported. */
export const GRID_COLUMN_CELL_SLOTS = Object.keys(CELL_CONSEQUENCE) as readonly GridColumnCellSlot[];

/** [#47896] The two records a cell rule reads. Without `fields`, only the root of a read is judged. */
export interface GridCellRecords {
  /** The object the lines are records of, with the columns of the grid that draws them. */
  line: { name: string | undefined; fields?: readonly string[]; columns: unknown };
  header: GridColumnHeader;
}

/**
 * The computed columns of the grid, whose value it writes into a line under the
 * column's own name, a field of the line or not. Only when the line is edited:
 * a saved line that nobody has edited does not hold the value of a column that
 * is no field. `readonlyWhen` is asked of saved lines alone, so there such a
 * name is no read to build on; `requiredWhen` is asked of a new line too.
 */
function computedColumns(columns: unknown): string[] {
  return recordsOf(columns).flatMap((c) =>
    (c.computed === true && typeof c.expr === 'string' && typeof c.name === 'string' ? [c.name] : []));
}

/**
 * [#46579] The refusal for a column's `readonlyWhen` or `requiredWhen`, or
 * `null` when every root it reads is one the grid binds for a cell and
 * [#47896] every field it reads there is one the record has.
 */
export function gridColumnCellWhenIssue(
  slot: GridColumnCellSlot,
  source: string,
  { line, header }: GridCellRecords,
): string | null {
  const { scope, bare } = unboundReads(source, CELL_ROOTS);
  const spelling = 'Write a field of the line as `record.<field>`, or one of the header as `parent.<field>`.';
  if (scope[0]) {
    return (
      `\`${slot}\` of a grid column reads \`${scope[0]}\`, but a cell binds only \`record\`, the line, and ` +
      `\`${HEADER_ROOT}\`, the header record. ${CELL_CONSEQUENCE[slot]} ${spelling}`
    );
  }
  if (bare[0]) {
    return (
      `\`${slot}\` of a grid column reads the bare name \`${bare[0]}\`, which is bound to nothing. ` +
      `${CELL_CONSEQUENCE[slot]} ${spelling}`
    );
  }
  const computed = computedColumns(line.columns);
  const held = line.fields?.length && slot === 'requiredWhen' ? [...line.fields, ...computed] : line.fields;
  for (const [root, holder, name, fields] of [
    ['record', 'line', line.name, held],
    [HEADER_ROOT, 'header', header.name, header.fields],
  ] as const) {
    const reads = fieldReads(source, root, fields);
    if (reads?.unknown === undefined) continue;
    if (root === 'record' && computed.includes(reads.unknown)) {
      return (
        `\`${slot}\` of a grid column reads \`record.${reads.unknown}\`, a computed column of the grid that is no field ` +
        `of the line '${name}'. A saved line holds its value only once someone edits the line, so until then the rule ` +
        `does not lock the cell. Read the fields its \`expr\` reads, or make it a field of '${name}'.`
      );
    }
    return (
      `\`${slot}\` of a grid column reads \`${root}.${reads.unknown}\`, but the ${holder} '${name}' has no field ` +
      `\`${reads.unknown}\`${reads.suggestion} ${CELL_CONSEQUENCE[slot]}`
    );
  }
  return null;
}
