// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2, D4, D5] What an object must have before a sharing rule may take the
 * business unit from a field of its records (`record-unit-rule.ts`):
 *
 *  - the engine can put a save of a record and its grant in one transaction;
 *  - the database can keep that save and a change of the rule in order, by the lock
 *    named after the object (`IDataDriver.objectLockFor`);
 *  - a field the application declares that holds one business unit
 *    (`judgeRecordUnitField` of `@objectstack/spec/security`).
 *
 * ⛔ Every answer comes from the object's definition and its datasource, never from
 * the rules this process has heard of: each process that serves the same definitions
 * has to give the same one, because a save follows it (D2, option B).
 */

import { resolveTenantFieldName } from '@objectstack/objectql';
import type { IDataDriver, SharingRuleRow } from '@objectstack/spec/contracts';
import { isPlatformObjectSchema } from '@objectstack/spec/data';
import { judgeRecordUnitField, recordUnitFields } from '@objectstack/spec/security';
import { namesUnitOnRecord } from './record-unit-rule.js';

/** The table a grant is a row of, whose driver holds the lock: the grant and the record are one transaction. */
const SHARE_TABLE = 'sys_record_share';

/** The part of the engine the answers are read from. */
export interface RecordUnitEngine {
  getSchema?(object: string): unknown;
  getDriverForObject?(object: string): Pick<IDataDriver, 'name' | 'objectLockFor'> | undefined;
  canRequireTransaction?(object: string): boolean;
}

/** The lock of `object`, or `undefined` where the database cannot keep the order. */
export function objectLockOf(engine: RecordUnitEngine, object: string): ReturnType<NonNullable<IDataDriver['objectLockFor']>> {
  return engine.getDriverForObject?.(SHARE_TABLE)?.objectLockFor?.(object);
}

const INSTEAD = 'Name the business unit on the rule itself, or switch the rule off.';

/**
 * [ADR-0172 D5] Why no rule of this kind is served where the deployment stores a grant
 * for each person. `because`: the first condition `unit-row-storage.ts` found unmet.
 */
export function personRowsRefusal(because?: string): string {
  return 'This rule reads the business unit from a field of the record (`expandAs`). That needs one grant row per business unit, '
    + `and this deployment stores one row per person${because ? `, because ${because}` : ''}. Name the business unit on the rule itself, `
    + 'or run the deployment on PostgreSQL, on MySQL 8.0.1 or later, or on SQLite in a local file.';
}

/** Why no rule may take the unit from a record of `object`, whatever the field, or `null`. */
function objectRefusal(engine: RecordUnitEngine, object: string): string | null {
  const never = `A sharing rule that takes the business unit from a field of the record would never share anything on '${object}': `;
  if (engine.canRequireTransaction?.(object) !== true) {
    return `${never}'${object}' is not stored on the default datasource, so a record and its grant cannot be saved together. ${INSTEAD}`;
  }
  if (!objectLockOf(engine, object)) {
    return `${never}this database cannot keep a save of a record and a change of the rule in order. ${INSTEAD}`;
  }
  return null;
}

/** Why `rule`, which takes its unit from the record, gives nothing on its object as the object is now; `null` for every other rule. */
export function recordUnitRefusal(engine: RecordUnitEngine, rule: Pick<SharingRuleRow, 'object_name' | 'recipient_type' | 'recipient_id' | 'recipient_expand_as'>): string | null {
  if (!namesUnitOnRecord(rule)) return null;
  const refused = objectRefusal(engine, rule.object_name);
  if (refused) return refused;
  const verdict = judgeRecordUnitField(engine.getSchema?.(rule.object_name), rule.recipient_id);
  return verdict.accepted ? null : verdict.message;
}

/** Why a rule of this kind can name no field of an object, for a form to say in its reader's words. */
export type RecordUnitObstacle = 'platform-object' | 'not-saved-together' | 'no-field';

/**
 * [ADR-0172 D6] What a form offers for a rule on `object`: the fields such a rule may
 * name, in declaration order, or the one thing that leaves it none. A field listed here
 * is one {@link recordUnitRefusal} admits, and one left out is one it refuses.
 */
export function recordUnitChoice(
  engine: RecordUnitEngine,
  object: string,
): { readonly fields: readonly string[]; readonly obstacle?: RecordUnitObstacle } {
  const schema = engine.getSchema?.(object);
  if (isPlatformObjectSchema(schema)) return { fields: [], obstacle: 'platform-object' };
  if (objectRefusal(engine, object) !== null) return { fields: [], obstacle: 'not-saved-together' };
  const fields = recordUnitFields(schema);
  return fields.length > 0 ? { fields } : { fields, obstacle: 'no-field' };
}

/** What a save of an eligible object is told apart by. */
export interface RecordUnitObject {
  readonly object: string;
  /** The fields that count: those a rule may name, and the column of the record's organization. */
  readonly fields: readonly string[];
  /** One of the fields a rule may name is computed on every save, so every update counts. */
  readonly computed: boolean;
}

/** `object` where a rule may take the unit from its records, or `null`. */
export function recordUnitObject(engine: RecordUnitEngine, object: string): RecordUnitObject | null {
  const schema = engine.getSchema?.(object) as { fields?: Record<string, { expression?: unknown } | undefined> } | null | undefined;
  const named = recordUnitFields(schema);
  if (named.length === 0 || objectRefusal(engine, object) !== null) return null;
  const organization = resolveTenantFieldName(schema as never);
  return {
    object,
    fields: organization && !named.includes(organization) ? [...named, organization] : named,
    computed: named.some((field) => Boolean(schema?.fields?.[field]?.expression)),
  };
}
