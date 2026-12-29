// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D4] Which field of an object a sharing rule may read a record's
 * business unit from: the one verdict that lint and the sharing service ask.
 *
 * The rule names a field **the application declares**. The platform writes
 * nothing into it, and whoever may write it chooses who sees the record. So a
 * field is accepted when three things hold:
 *
 *  1. its object is not a platform object (`isPlatformObjectSchema`);
 *  2. the field is certainly the application's;
 *  3. it is a single-valued `lookup` or `master_detail` to `sys_business_unit`.
 *
 * ## Fail direction
 *
 * `resolveInjectedColumnProvenance` answers `'author'` on any mismatch, because
 * its consumers keep enforcing an author's field. Here `'author'` would mean
 * accepted, so a platform column that an earlier release stored with other keys
 * would pass. This verdict therefore fails the other way: under a name the
 * platform keeps for a column of its own ({@link SystemFieldName}), a field is
 * refused unless the document declares it and it does not carry the platform's
 * mark, `system: true`. A definition that cannot be read is refused.
 *
 * ⛔ Not `PLATFORM_SYSTEM_FIELD_NAMES`: it leaves `owning_business_unit_id` out,
 * a column the platform no longer adds but earlier releases stored.
 *
 * The verdict reads the object's document and nothing else, so it is the same
 * for a document as authored, as stored and as registered.
 */

import { readDeclaredFieldDef } from '../data/declared-field-def';
import { isPlatformObjectSchema } from '../data/field-customization';
import { injectedSystemColumnDefs } from '../data/injected-system-column-provenance';
import { SystemFieldName } from '../system/constants/system-names';

/** Why a field is refused. */
export type RecordUnitFieldRefusal =
  /** The object is the platform's, or is marked `isSystem`. */
  | 'platform-object'
  /** The platform provides the column, or the field is marked as if it did. */
  | 'platform-column'
  /** The object declares no field of the name. */
  | 'no-such-field'
  /** The object or the field has no definition that can be read. */
  | 'unreadable'
  /** The field does not hold exactly one business unit. */
  | 'not-one-unit';

export type RecordUnitFieldVerdict =
  | { readonly accepted: true }
  | {
    readonly accepted: false;
    readonly reason: RecordUnitFieldRefusal;
    /** One sentence for the author: the column, and why. */
    readonly message: string;
  };

const KEPT_NAMES: ReadonlySet<string> = new Set(Object.values(SystemFieldName));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** May a sharing rule read a record's business unit from `field` of `object`? */
export function judgeRecordUnitField(object: unknown, field: string): RecordUnitFieldVerdict {
  const name = isRecord(object) && typeof object.name === 'string' ? object.name : undefined;
  const subject = `Field '${field}'${name === undefined ? '' : ` of object '${name}'`}`;
  const refuse = (reason: RecordUnitFieldRefusal, why: string): RecordUnitFieldVerdict =>
    ({ accepted: false, reason, message: `${subject} ${why}` });

  if (!isRecord(object)) {
    return refuse('unreadable', 'cannot name a record\'s business unit, because its object has no definition that can be read.');
  }
  if (isPlatformObjectSchema(object)) {
    return refuse(
      'platform-object',
      'cannot name a record\'s business unit for a sharing rule, because the object is a platform object: '
        + 'only a field that an application declares on an object of its own can.',
    );
  }

  const declared = readDeclaredFieldDef(object, field);
  const provided = Object.prototype.hasOwnProperty.call(injectedSystemColumnDefs(object), field);
  const providedByPlatform = 'is a column the platform provides, so the application cannot fill it: '
    + 'name a field that the application declares.';
  if (provided && (!declared.present || field === SystemFieldName.OWNING_COMPANY_ID)) {
    return refuse('platform-column', providedByPlatform);
  }
  if (!declared.present) return refuse('no-such-field', 'does not exist.');
  const def = declared.def;
  if (!def) return refuse('unreadable', 'has no definition that can be read.');
  if (KEPT_NAMES.has(field) && def.system !== undefined && def.system !== false) {
    return refuse(
      'platform-column',
      provided
        ? providedByPlatform
        : 'is marked `system: true` under a name the platform keeps for a column of its own, so it counts as the '
          + 'platform\'s column, which the application does not fill: name a field that the application declares.',
    );
  }
  if ((def.type !== 'lookup' && def.type !== 'master_detail') || def.reference !== 'sys_business_unit' || def.multiple) {
    return refuse(
      'not-one-unit',
      'does not hold one business unit: name a lookup or master-detail field to `sys_business_unit` that is not `multiple`.',
    );
  }
  return { accepted: true };
}

/** Every field of `object` that {@link judgeRecordUnitField} accepts, in declaration order. */
export function recordUnitFields(object: unknown): string[] {
  if (!isRecord(object) || typeof object.fields !== 'object' || object.fields === null) return [];
  const names = Array.isArray(object.fields)
    ? object.fields.flatMap((entry: unknown) => (isRecord(entry) && typeof entry.name === 'string' ? [entry.name] : []))
    : Object.keys(object.fields);
  return names.filter((field) => judgeRecordUnitField(object, field).accepted);
}
