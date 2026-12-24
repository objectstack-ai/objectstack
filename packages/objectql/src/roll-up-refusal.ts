// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44447] What a roll-up `summary` field would be refused for: the judgement
 * the metadata save of an object extension asks before the field exists.
 *
 * A roll-up is recomputed by the writes of its child rows, as the system
 * (`recomputeSummaries`), and one that cannot be computed answers such a write
 * with an error every time. Two questions, in this order:
 *
 *  - does it name a column the platform never returns. The engine's own answer
 *    ({@link summaryReadRefusal}), which leaves such a roll-up out, and two
 *    things more: the `field` of a `count`, which reads none, and a has-a-value
 *    check on a credential column are refused here;
 *  - would the recompute run: `relationshipField`, or the reference the engine
 *    finds where it is left out, holds the id of one record of the object that
 *    declares the roll-up, each name is a column of the object it is read on,
 *    the function takes the field's type (`isAggregateCompatibleWithFieldType`),
 *    each operator of the filter is a declared one (`FieldOperatorsSchema`), a
 *    `{ $field }` comparand is one the drivers compile
 *    (`crossFieldComparisonVerdict`), and the filter passes the doors every
 *    `where` passes ({@link judgeWhereAdmission}).
 *
 * The filter is read by the walk of the internal-column guard
 * ({@link collectFilterReads}), so the two cannot disagree about which names a
 * filter reads. A child object nobody registered is not judged: nothing
 * recomputes the roll-up. No I/O, and nothing of a row is read.
 */

import {
  FieldOperatorsSchema, LOGICAL_OPERATORS, NUMBER_COMPARAND_DOOR_SCALAR_OPERATORS, crossFieldComparisonVerdict,
  isAggregateCompatibleWithFieldType, isFilterAST, parseFilterAST, referenceTargetOf, summaryFunctionReadsField,
  summaryRelationOf,
} from '@objectstack/spec/data';
import { relationConditionSites, resolveTenantFieldName } from '@objectstack/core';
import { declaredColumnSet } from './declared-read-columns.js';
import { declaredMultiValued, judgeWhereAdmission } from './engine-top-level.js';
import { collectFilterReads } from './internal-field-evaluation-guard.js';
import { collectCredentialFields } from './secret-fields.js';
import { summaryReadRefusal } from './summary-read-guard.js';

/** A `summaryOperations` value, and the object that declares it. */
export interface RollUpDeclaration {
  /** The object the `summary` field is on. */
  parent: string;
  object: string;
  function: string;
  field?: string;
  relationshipField?: string;
  filter?: unknown;
}

/** Why a roll-up is refused. */
export interface RollUpRefusal {
  /** The key of `summaryOperations` that is refused. */
  key: 'field' | 'relationshipField' | 'filter';
  /** The object the refused name is read on, and the name; absent where the refusal is not about one name. */
  object?: string;
  column?: string;
  /** `true`: the platform never returns the column. `false`: the roll-up could not be computed. */
  withheld: boolean;
  /** What is wrong, one sentence without its full stop. */
  reason: string;
}

type SchemaOf = (name: string) => unknown;
interface FieldMeta { type: string; multiple?: boolean }
interface ColumnRead { key: RollUpRefusal['key']; object: string; column: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const fieldsOf = (schema: unknown): Record<string, FieldMeta> => (schema as { fields?: Record<string, FieldMeta> } | undefined)?.fields ?? {};

/** The object `field` refers to; `undefined` for a field that is no reference, or whose target no reader can read. */
function referencedBy(field: unknown): string | undefined {
  try {
    return referenceTargetOf(field);
  } catch {
    return undefined;
  }
}

/** The columns of `schema` a filter may compare with one another: a driver keeps the tenant column out of it. */
function comparableFieldsOf(schema: unknown): Record<string, FieldMeta> {
  const tenant = resolveTenantFieldName(schema);
  return Object.fromEntries(Object.entries(fieldsOf(schema)).filter(([name]) => name !== tenant));
}

/** `filter`, and each condition it puts on a related object, with the object it is read on. */
function conditionsOf(
  object: string, filter: unknown, schemaOf: SchemaOf, seen: ReadonlySet<unknown> = new Set(),
): Array<{ object: string; condition: unknown }> {
  if (filter === null || filter === undefined || seen.has(filter)) return [];
  const condition = isFilterAST(filter) ? parseFilterAST(filter) : filter;
  const within = new Set([...seen, filter]);
  return [
    { object, condition },
    ...relationConditionSites(fieldsOf(schemaOf(object)) as never, condition as never)
      .flatMap((site) => conditionsOf(site.target, site.condition, schemaOf, within)),
  ];
}

/**
 * What in `condition` no driver computes, `fields` the columns that compare: an
 * operator there is none of, or a `{ $field }` that is not the whole comparand
 * of a comparison between two columns of one class. `column` is the field the
 * value stands under.
 */
function uncomputable(condition: unknown, fields: Record<string, FieldMeta>, column?: string): string | undefined {
  if (Array.isArray(condition)) {
    for (const member of condition) {
      const found = uncomputable(member, fields, column);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!isRecord(condition)) return undefined;
  for (const [key, value] of Object.entries(condition)) {
    if (!key.startsWith('$')) {
      // Beneath a column a plain key is the related object's: its own condition.
      const found = column === undefined ? uncomputable(value, fields, key) : undefined;
      if (found !== undefined) return found;
      continue;
    }
    if (key === '$field') return `'${column}' is compared with field '${String(value)}' without an operator`;
    if (!(key in FieldOperatorsSchema.shape) && !(LOGICAL_OPERATORS as readonly string[]).includes(key)) {
      return `there is no filter operator '${key}'`;
    }
    if (key in FieldOperatorsSchema.shape && !FieldOperatorsSchema.safeParse({ [key]: value }).success) {
      return `'${key}' on '${column}' does not take the value it is given`;
    }
    const other = isRecord(value) && typeof value.$field === 'string' ? value.$field : undefined;
    if (other === undefined) {
      const found = uncomputable(value, fields, column);
      if (found !== undefined) return found;
      continue;
    }
    const left = column === undefined ? undefined : fields[column];
    const right = fields[other];
    const comparable = (NUMBER_COMPARAND_DOOR_SCALAR_OPERATORS as readonly string[]).includes(key) && left && right
      && ['comparable', 'unjudged'].includes(crossFieldComparisonVerdict(left, right).verdict);
    if (!comparable) return `'${column}' cannot be compared with field '${other}' by '${key}'`;
  }
  return undefined;
}

/** {@link RollUpRefusal} for `rollUp`, or `undefined` when it would be computed and names nothing withheld. */
export function rollUpRefusal(rollUp: RollUpDeclaration, schemaOf: SchemaOf): RollUpRefusal | undefined {
  const { parent, object, field, relationshipField, filter } = rollUp;
  const child = schemaOf(object);
  if (child === null || child === undefined) return undefined;

  const conditions = conditionsOf(object, filter, schemaOf);
  const reads = conditions.flatMap(({ object: on, condition }): ColumnRead[] => {
    const names = new Set<string>();
    collectFilterReads(condition, names);
    return [...names].map((column) => ({ key: 'filter', object: on, column }));
  });
  if (relationshipField !== undefined) reads.unshift({ key: 'relationshipField', object, column: relationshipField });
  if (field !== undefined) reads.unshift({ key: 'field', object, column: field });
  const withheld = (read: ColumnRead): RollUpRefusal =>
    ({ ...read, withheld: true, reason: `it names '${read.column}' of '${read.object}', a column the platform never returns` });
  // Asked as a function that reads its field, so the `field` of a `count` is judged too.
  const left = summaryReadRefusal(parent, '', { ...rollUp, function: 'max' }, schemaOf);
  if (left && left.field !== '') return withheld({ key: left.key, object: left.object, column: left.field });
  // The engine takes a has-a-value check on a credential column; this save does not.
  const checked = reads.find((read) => read.key === 'filter' && collectCredentialFields(schemaOf(read.object) as never).includes(read.column));
  if (checked) return withheld(checked);

  const aggregated = summaryFunctionReadsField(rollUp.function);
  for (const read of reads) {
    if (read.key === 'field' && !aggregated) continue;
    const declared = declaredColumnSet(schemaOf(read.object) as never);
    if (!declared || declared.has(read.column)) continue;
    return { ...read, withheld: false, reason: `'${read.object}' has no field '${read.column}'` };
  }

  // The engine takes a written name as the foreign key without asking what it is,
  // and then writes the parent whose id is that column's value.
  if (relationshipField !== undefined && referencedBy(fieldsOf(child)[relationshipField]) !== parent) {
    return {
      key: 'relationshipField', object, column: relationshipField, withheld: false,
      reason: `'${relationshipField}' of '${object}' is no reference to '${parent}'`,
    };
  }
  // A list of references is no one parent: the engine would write the parent whose id is the whole list.
  const via = relationshipField ?? summaryRelationOf(child, parent)?.field;
  if (via !== undefined && declaredMultiValued(fieldsOf(child)[via])) {
    return {
      key: 'relationshipField', object, column: via, withheld: false,
      reason: `'${via}' of '${object}' refers to several records of '${parent}', and a roll-up belongs to one`,
    };
  }

  const type = aggregated && field !== undefined ? fieldsOf(child)[field]?.type : undefined;
  if (type !== undefined && !isAggregateCompatibleWithFieldType(rollUp.function, type)) {
    return { key: 'field', object, column: field!, withheld: false, reason: `'${rollUp.function}' cannot aggregate '${field}' of '${object}', a ${type} field` };
  }

  if (filter !== undefined && filter !== null) {
    for (const { object: on, condition } of conditions) {
      const reason = uncomputable(condition, comparableFieldsOf(schemaOf(on)));
      if (reason !== undefined) return { key: 'filter', withheld: false, reason };
    }
    const admitted = judgeWhereAdmission(object, 'aggregate', filter, child, { isSystem: true } as never, schemaOf);
    if (!admitted.ok) return { key: 'filter', withheld: false, reason: admitted.message.split(/\.\s|\n/)[0]!.replace(/\.$/, '') };
  }
  return undefined;
}
