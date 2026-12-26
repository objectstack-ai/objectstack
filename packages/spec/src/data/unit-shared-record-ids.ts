// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D3] `UnitSharedRecordIds` — one branded comparand value meaning
 * *"the ids of the records of object `object` that a sharing rule granted, in
 * `sys_record_share`, to one of the business units `units`, by rows of type
 * `recipientType` that carry the organization `organization`"*: at every access level (the read
 * form), or at the levels it names (the write form).
 *
 * A grant to a business unit is one row that names the unit, not one row per
 * person. So the question a read asks is whether a record is shared with one
 * of the units its reader has, and this leaf is that question, as the
 * comparand of `$in` on the object's `id`:
 *
 * ```ts
 * { id: { $in: UnitSharedRecordIds.read({
 *   object: 'account', user: 'u1', recipientType: 'business_unit', organization: 'org_a', units: ['bu_east'],
 * }) } }
 * ```
 *
 * It denotes the whole set, with no cap and no ordering, read with system
 * authority and with no tenant scope on the inner read. An evaluator compiles
 * it from {@link UnitSharedRecordIds.innerRead}, in the list's own position:
 *
 * ```sql
 * id IN (SELECT record_id FROM sys_record_share
 *        WHERE object_name = :object AND recipient_type = :recipientType AND source = 'rule' AND organization_id = :organization
 *          AND recipient_id IN (:units) AND record_id IS NOT NULL AND record_id <> '')
 * -- with no organizations (organization: null), the organization_id predicate is left out
 * -- the write form adds, inside the subquery:  AND access_level IN (:levels)
 * ```
 *
 * ## Its own brand, on the first leaf's device
 *
 * It is not a mode of `SharedRecordIds` (`./shared-record-ids.ts`): that leaf
 * means a grant to a person, this one a grant to a unit, and one brand carries
 * one meaning (ADR-0139 D1). Everything else is ADR-0155 D1's, unchanged:
 *
 *  - The brand is a registered symbol, non-enumerable, on a frozen value. A
 *    copy that crossed JSON, a structured clone or a spread is unbranded, and
 *    the comparand-shape door refuses it as a non-list comparand
 *    (`INVALID_FILTER` / 400). ⛔ It is never dropped and never read as an
 *    empty list.
 *  - No operator, no schema entry, no CEL function and no lint vocabulary
 *    spells it, so no request and no metadata author can write one.
 *  - The engine's seam holds its position (the `$in` comparand of `id` on the
 *    object it names), its verb and its form exactly as it holds the first
 *    leaf's (`./fixed-read-leaf.ts`).
 *
 * ## The person is an input the seam checks, not a predicate
 *
 * {@link UnitSharedRecordIds.user} is the person the units were read for. The
 * grant row names a unit, so the person is no column of the inner read and
 * {@link UnitSharedRecordIds.innerRead} does not carry it. It is carried
 * because the engine's seam cannot tell from a list of units whose they are:
 * it admits the leaf only for the context's own user or that user's delegator,
 * as it does the first leaf's recipient. ⛔ The seam compares it and never
 * replaces it, and it never re-reads the units: those are the producer's.
 *
 * ## Only rows a rule wrote
 *
 * `source = 'rule'` is a constant of the leaf, not an input: a unit row of any
 * other source (one a person added by hand, say) grants nothing through it, and
 * no producer can ask for one.
 *
 * ## The organization is the grant row's, and part of the leaf's meaning
 *
 * A person's units are read per organization, so a row is matched to the units
 * read in the organization the row carries, never to a union (ADR-0170 D2, P1).
 * The producer states it, as it states the units. It is one more bound equality on the grant
 * row and ⛔ not the evaluator's tenant scope, which stays `'none'`: that scope
 * follows the reading context, this one the units.
 *
 * `null` is the spelling for a composition that has no organizations, and leaves
 * the predicate out. It is spelled, never implied: an omitted `organization` is
 * refused, because a producer that forgot it would match the rows of every
 * organization.
 *
 * ## One row type and one organization per leaf
 *
 * A `business_unit` row reaches the unit's direct members; a
 * `unit_and_subordinates` row also reaches the members of every unit below.
 * The units that answer each question for one person differ, and so do the
 * units of each organization. So a leaf names ONE row type, ONE organization and
 * the units that go with them, and a scope that asks more carries more leaves.
 *
 * An empty unit list is refused by the factory: a person with no unit has no
 * such arm in their scope at all, and the producer writes none.
 *
 * `@objectstack/plugin-sharing` writes it, in the read and update scopes of a
 * person who has a unit (`unit-share-arms.ts`). `driver-sql` lists it in
 * `DriverCapabilities.fixedReadLeaves`, and so do the drivers built on it
 * (`driver-sqlite-wasm`, and `driver-turso` in every mode); the engine refuses
 * it for every other driver.
 *
 * @see ./fixed-read-leaf.ts for the description type and the door's brand dispatch
 * @see ./fixed-read-leaf-conformance.ts for the per-driver case-set
 */

import type { FixedInnerRead } from './fixed-read-leaf';

/**
 * The symbol key the `UnitSharedRecordIds` brand lives under — a key of its
 * own, never `SHARED_RECORD_IDS_BRAND`.
 *
 * Exported so a caller of the comparand-shape door can name it in
 * `admitFixedReadLeaves`. Everything else asks {@link isUnitSharedRecordIds}.
 */
export const UNIT_SHARED_RECORD_IDS_BRAND: unique symbol = Symbol.for('objectstack.filter.unitSharedRecordIds');

/** The `recipient_type` of a grant row that names a business unit: the unit's direct members, or its whole subtree's. */
export type UnitShareRecipientType = 'business_unit' | 'unit_and_subordinates';

const UNIT_RECIPIENT_TYPES: readonly UnitShareRecipientType[] = Object.freeze(['business_unit', 'unit_and_subordinates']);

/**
 * A `UnitSharedRecordIds` leaf: the ids of the records of
 * {@link UnitSharedRecordIds.object} that a sharing rule granted, in
 * `sys_record_share`, to one of {@link UnitSharedRecordIds.units}.
 *
 * Built only by {@link UnitSharedRecordIds.read} and
 * {@link UnitSharedRecordIds.write}. The brand is part of the type, so an
 * object literal does not type-check as one.
 */
export interface UnitSharedRecordIds {
  /** The machine name of the object whose shared record ids the leaf stands for (`object_name`). */
  readonly object: string;
  /** The id of the person the units were read for. The seam's to check; no predicate of the inner read. */
  readonly user: string;
  /** The one type of grant row the leaf reads (`recipient_type`). */
  readonly recipientType: UnitShareRecipientType;
  /** The organization the grant rows carry (`organization_id`), or `null` where there are no organizations. */
  readonly organization: string | null;
  /** The ids of the business units the grants are to (`recipient_id IN …`): a non-empty, frozen list the producer supplies. */
  readonly units: readonly string[];
  /**
   * The admitted access levels (`access_level IN …`), on the WRITE form only:
   * a non-empty, frozen list the producer supplies. Absent on the read form,
   * which admits every level.
   */
  readonly accessLevels?: readonly string[];
  /** The brand. Non-enumerable at runtime, so a copy of the leaf drops it. */
  readonly [UNIT_SHARED_RECORD_IDS_BRAND]: true;
}

/** What the read form is built from: every input by name, because most are strings a call could swap unseen. */
export interface UnitSharedRecordIdsReadInputs {
  /** The machine name of the object the grants are on. */
  readonly object: string;
  /** The id of the person the units were read for, captured from the context the scope is built for. */
  readonly user: string;
  /** The one type of grant row to read. */
  readonly recipientType: UnitShareRecipientType;
  /** The organization the grant rows carry; `null`, spelled out, where there are no organizations. */
  readonly organization: string | null;
  /** The business unit ids that answer `recipientType` for `user` in `organization`; copied and frozen. */
  readonly units: readonly string[];
}

/** What the write form is built from: the read form's inputs, and the levels. */
export interface UnitSharedRecordIdsWriteInputs extends UnitSharedRecordIdsReadInputs {
  /** The admitted access levels, supplied by the producer; copied and frozen. */
  readonly accessLevels: readonly string[];
}

const READ_KEYS = ['object', 'user', 'recipientType', 'organization', 'units'] as const;
const WRITE_KEYS = [...READ_KEYS, 'accessLevels'] as const;

/** The own string keys a leaf may carry: every one on the write form, all but `accessLevels` on the read form. */
const LEAF_KEYS: ReadonlySet<string> = new Set(WRITE_KEYS);

/** The leaf's inputs, as read from its own data properties. */
type LeafFields = Omit<UnitSharedRecordIds, typeof UNIT_SHARED_RECORD_IDS_BRAND>;

/** A string that names something: neither empty nor only white space. */
const isName = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const isUnitRecipientType = (value: unknown): value is UnitShareRecipientType =>
  UNIT_RECIPIENT_TYPES.includes(value as UnitShareRecipientType);

/**
 * A list input read from its own data properties: a fresh frozen copy, or
 * `undefined` unless `value` is a non-empty, frozen array of names held as
 * data, with no accessor at any index.
 */
function readNameList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || !Object.isFrozen(value)) return undefined;
  const names: string[] = [];
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (descriptor === undefined || !('value' in descriptor) || !isName(descriptor.value)) return undefined;
    names.push(descriptor.value);
  }
  return Object.freeze(names);
}

/**
 * The ONE reading of a value as a leaf, shared by {@link isUnitSharedRecordIds}
 * and {@link UnitSharedRecordIds.innerRead}: the inputs, read from the value's
 * own property DESCRIPTORS, or `undefined` when it is no leaf.
 *
 * `Object.isFrozen` says nothing about an accessor or an inherited field, so
 * this asks what the first leaf's reading asks (`./shared-record-ids.ts`): the
 * factories' prototype; every own key a data property; exactly one symbol key,
 * the brand, non-enumerable and holding `true`; and no string key but the
 * leaf's own, each enumerable.
 */
function readLeaf(value: unknown): LeafFields | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  if (Object.getPrototypeOf(value) !== Object.prototype || !Object.isFrozen(value)) return undefined;
  const fields: Record<string, unknown> = {};
  let branded = false;
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor)) return undefined;
    if (typeof key === 'symbol') {
      if (key !== UNIT_SHARED_RECORD_IDS_BRAND || descriptor.enumerable || descriptor.value !== true) return undefined;
      branded = true;
    } else {
      if (!LEAF_KEYS.has(key) || !descriptor.enumerable) return undefined;
      fields[key] = descriptor.value;
    }
  }
  const { object, user, recipientType, organization } = fields;
  if (!branded || !isName(object) || !isName(user) || !isUnitRecipientType(recipientType)) return undefined;
  // An absent key reads as `undefined`, so it is refused: only `null` says "no organizations".
  if (organization !== null && !isName(organization)) return undefined;
  const units = readNameList(fields.units);
  if (units === undefined) return undefined;
  if (!Object.prototype.hasOwnProperty.call(fields, 'accessLevels')) return { object, user, recipientType, organization, units };
  const accessLevels = readNameList(fields.accessLevels);
  return accessLevels === undefined ? undefined : { object, user, recipientType, organization, units, accessLevels };
}

/**
 * Is `value` a branded `UnitSharedRecordIds` leaf?
 *
 * `false` for every degraded shape: a copy that lost the brand (JSON,
 * structured clone, a spread); a value with a key the leaf never carries; a
 * value that also carries another leaf's brand; an unfrozen look-alike, or one
 * holding an unfrozen list; a frozen look-alike that holds a field as an
 * accessor, inherits one or hides one; a `SharedRecordIds` leaf; a list,
 * `null` and every primitive.
 */
export function isUnitSharedRecordIds(value: unknown): value is UnitSharedRecordIds {
  return readLeaf(value) !== undefined;
}

/** How a refused argument is described in a factory's `TypeError`: its kind, never its value. */
function describeArgument(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.length === 0 ? 'an empty array' : 'an array holding a member that is not one';
  if (typeof value === 'string') return value.length === 0 ? 'an empty string' : value.trim().length === 0 ? 'a blank string' : 'a string';
  return typeof value;
}

/** The frozen, branded leaf over already-judged inputs. */
function brand(fields: LeafFields): UnitSharedRecordIds {
  const leaf = { ...fields };
  Object.defineProperty(leaf, UNIT_SHARED_RECORD_IDS_BRAND, {
    value: true,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return Object.freeze(leaf) as UnitSharedRecordIds;
}

/** A frozen copy of a list input, or a `TypeError` naming the factory and the argument. */
function namesOf(factory: string, argument: string, meaning: string, value: unknown): readonly string[] {
  // Copied before it is judged: the leaf carries the bytes this check read.
  const names: unknown[] = Array.isArray(value) ? Array.from(value) : [];
  if (names.length === 0 || !names.every(isName)) {
    throw new TypeError(
      `UnitSharedRecordIds.${factory}() needs ${argument}, ${meaning}, as a non-empty list of non-blank strings, ` +
        `received ${describeArgument(value)}.`,
    );
  }
  return Object.freeze(names as string[]);
}

/**
 * The inputs both forms carry, judged. A key the form does not take is refused
 * and never ignored: `accessLevels` handed to the read form would otherwise
 * admit every level.
 */
function inputsOf(factory: 'read' | 'write', inputs: unknown): LeafFields {
  if (inputs === null || typeof inputs !== 'object' || Array.isArray(inputs)) {
    throw new TypeError(
      `UnitSharedRecordIds.${factory}() needs its inputs as one object, received ${Array.isArray(inputs) ? 'an array' : describeArgument(inputs)}.`,
    );
  }
  const taken: readonly string[] = factory === 'read' ? READ_KEYS : WRITE_KEYS;
  const extra = Object.keys(inputs).find((key) => !taken.includes(key));
  if (extra !== undefined) {
    throw new TypeError(`UnitSharedRecordIds.${factory}() takes ${taken.join(', ')}, and received ${extra}.`);
  }
  const { object, user, recipientType, organization, units } = inputs as Record<string, unknown>;
  if (!isName(object)) {
    throw new TypeError(
      `UnitSharedRecordIds.${factory}() needs object, the machine name of the object the grants are on, received ` +
        `${describeArgument(object)}.`,
    );
  }
  if (!isName(user)) {
    throw new TypeError(
      `UnitSharedRecordIds.${factory}() needs user, the id of the person the units were read for, received ` +
        `${describeArgument(user)}. It is captured from the context the scope is built for.`,
    );
  }
  if (!isUnitRecipientType(recipientType)) {
    throw new TypeError(
      `UnitSharedRecordIds.${factory}() needs recipientType, one of ${UNIT_RECIPIENT_TYPES.map((t) => `'${t}'`).join(' and ')}, ` +
        `received ${typeof recipientType === 'string' && recipientType.trim() !== '' ? 'another string' : describeArgument(recipientType)}.`,
    );
  }
  if (organization !== null && !isName(organization)) {
    throw new TypeError(
      `UnitSharedRecordIds.${factory}() needs organization, the id of the organization the grant rows carry, or null ` +
        `where there are no organizations, received ${describeArgument(organization)}.`,
    );
  }
  return {
    object,
    user,
    recipientType,
    organization,
    units: namesOf(factory, 'units', 'the ids of the business units the grants are to', units),
  };
}

/** The table and columns of the inner read — named once, here. */
const TABLE = 'sys_record_share';
const COLUMN = 'record_id';
/** The one `source` of a grant row the leaf reads: a rule wrote it. */
const SOURCE = 'rule';

/**
 * The `UnitSharedRecordIds` factory. `read(…)` builds the read form,
 * `write(…)` the write form, and `innerRead(leaf)` describes the fixed inner
 * read either form denotes.
 */
export const UnitSharedRecordIds: {
  /**
   * The READ form: the ids of the records of `object` shared with one of
   * `units` at any access level, placed as the comparand of `$in` on `id`.
   *
   * @throws TypeError naming the argument, when `object` or `user` is not a
   *         non-blank string, `recipientType` is not one of the two unit types,
   *         `organization` is neither a non-blank string nor `null`, `units` is
   *         not a non-empty list of non-blank strings, or an input the read form
   *         does not take is present.
   */
  readonly read: (inputs: UnitSharedRecordIdsReadInputs) => UnitSharedRecordIds;
  /**
   * The WRITE form: the ids of the records of `object` shared with one of
   * `units` at one of `accessLevels`, for the `where` of a predicate update.
   *
   * @throws TypeError as {@link UnitSharedRecordIds.read} does, and when
   *         `accessLevels` is not a non-empty list of non-blank strings: the
   *         read form is the spelling of "every level".
   */
  readonly write: (inputs: UnitSharedRecordIdsWriteInputs) => UnitSharedRecordIds;
  /**
   * The fixed inner read the leaf denotes, as `./fixed-read-leaf.ts` declares
   * it, so ⛔ no evaluator restates this leaf's predicate by hand. The person
   * is not in it. A fresh frozen value per call.
   *
   * @throws TypeError when `leaf` is not a branded {@link UnitSharedRecordIds} leaf.
   */
  readonly innerRead: (leaf: UnitSharedRecordIds) => FixedInnerRead;
} = Object.freeze({
  read(inputs: UnitSharedRecordIdsReadInputs): UnitSharedRecordIds {
    return brand(inputsOf('read', inputs));
  },
  write(inputs: UnitSharedRecordIdsWriteInputs): UnitSharedRecordIds {
    const fields = inputsOf('write', inputs);
    return brand({
      ...fields,
      accessLevels: namesOf('write', 'accessLevels', 'the levels a grant must hold (UnitSharedRecordIds.read() is every level)', inputs.accessLevels),
    });
  },
  innerRead(leaf: UnitSharedRecordIds): FixedInnerRead {
    // The guard's own reading: the inputs come from the descriptors it judged.
    const fields = readLeaf(leaf);
    if (fields === undefined) {
      const isObject = leaf !== null && typeof leaf === 'object' && !Array.isArray(leaf);
      throw new TypeError(
        'UnitSharedRecordIds.innerRead() needs a leaf built by UnitSharedRecordIds.read() or .write(), received ' +
          `${Array.isArray(leaf) ? 'an array' : describeArgument(leaf)}${isObject ? ' without the UnitSharedRecordIds brand' : ''}.`,
      );
    }
    const equals: Record<string, string> = { object_name: fields.object, recipient_type: fields.recipientType, source: SOURCE };
    if (fields.organization !== null) equals.organization_id = fields.organization;
    const memberOf: Record<string, readonly string[]> = { recipient_id: fields.units };
    if (fields.accessLevels !== undefined) memberOf.access_level = fields.accessLevels;
    return Object.freeze({
      table: TABLE,
      column: COLUMN,
      equals: Object.freeze(equals),
      memberOf: Object.freeze(memberOf),
      tenantScope: 'none' as const,
    });
  },
});
