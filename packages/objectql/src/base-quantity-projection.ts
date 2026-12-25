// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0158 U7 R2; L4; Open items 3, 4 and 6] The write-time base quantity: a
 * `record`-mode quantity declaring `unitConfig.baseQuantity` is converted into
 * its base unit when it is written, and the result is stored in the declared
 * base field together with the factor it used. The model is ADR-0144 D5's home
 * amount (`home-amount-projection.ts`).
 *
 * ## What one projection computes
 *
 * For each declaration, over the row IMAGE the write stores (the insert row
 * after every hook and strip, or the stored row with the final update payload
 * laid over it):
 *
 * - **A blank quantity** stores a blank base quantity and a blank factor.
 * - **The base unit** is the one the base field's own `unitConfig` declares:
 *   its `unit` under `fixed`, the code its `unitField` holds under `record`.
 *   It is never the dimension's own base: one gallon would be stored as
 *   0.004 m³ in a field of three decimals.
 * - **The factor** is the first of these that the row has:
 *   1. the app's own, when `factorField` is declared and not blank. It may
 *      cross dimensions: a box holds 200 pieces, a drum weighs 180 kilograms;
 *   2. `1`, when the unit IS the base unit;
 *   3. the ratio of the unit divided by the ratio of the base unit, when both
 *      are of one dimension and have one (U1's table or the organization's
 *      `sys_unit` row).
 *
 *   None ⇒ the write is refused `ERR_UNIT_FACTOR_MISSING` / 400. A missing
 *   factor is never replaced by 1 or by an empty base quantity.
 * - **The arithmetic** is exact decimal, rounded once, half away from zero, to
 *   the base field's `scale` (L4). By ratio the quantity is multiplied by one
 *   ratio and divided by the other; the factor stored beside it is that
 *   quotient at twelve decimals, for reading and never multiplied by
 *   (`@objectstack/formula`'s `base-quantity-arithmetic.ts`). An app factor is
 *   stored as given.
 *
 * ## A stale factor
 *
 * An app factor belongs to the units it was written for. An update that
 * changes the unit or the base unit of a row holding a factor, without
 * carrying the factor, is refused: the old one would turn "1 box" changed to
 * "1 piece" into 200 pieces. This is judged beside a blank quantity too,
 * because the later write that fills the quantity no longer shows the change.
 *
 * ## The unit check this module makes itself
 *
 * U5's membership check (`validation/unit-code-membership.ts`) runs AFTER the
 * projection and judges a resting code only when a quantity pointing at it is
 * written. A projection that stepped aside for a bad code, as the home
 * projection does, would let a write of the factor alone pass U5 and keep a
 * base quantity computed before it. So a unit or a base unit that is no
 * member is refused here, by U5's own judgement and in its own words.
 *
 * ## Who writes the two fields
 *
 * Only this projection. The spec makes both `readonly: true`, so a caller's
 * value is stripped before it runs, and a writer the strips do not judge (a
 * system write) triggers it and is recomputed over. An update that touches
 * none of the inputs or outputs does not project: a corrected ratio reaches
 * stored rows only through an explicit recompute.
 */

import { standardUnitOf } from '@objectstack/spec/data';
import {
  baseQuantityByFactor,
  baseQuantityByRatio,
  formatScaledDecimal,
  toScaledDecimal,
  UNIT_FACTOR_PLACES,
  unitRatioFactor,
  type ScaledDecimal,
} from '@objectstack/formula';
import {
  RecordUnitCodeError,
  UNIT_CODE_REQUIRED_CODE,
  assertUnitCodes,
  isUnitValueBlank,
  type OrganizationUnit,
  type OrganizationUnitRowsReader,
} from './validation/unit-code-membership.js';
import { ValidationError } from './validation/record-validator.js';

/** The ADR-0112 `code` {@link UnitFactorMissingError} carries. */
export const UNIT_FACTOR_MISSING_CODE = 'ERR_UNIT_FACTOR_MISSING' as const;

/** One `baseQuantity` declaration, with the units its two quantities are in. */
export interface BaseQuantityPlanEntry {
  /** The `record`-mode `number` field declaring `baseQuantity`. */
  readonly quantityField: string;
  /** Its `unitConfig.unitField`: the sibling field holding its unit code. */
  readonly unitField: string;
  /** Its `unitConfig.unitDimension`, when declared. */
  readonly unitDimension?: string;
  /** `baseQuantity.field`: where the base quantity is stored. */
  readonly baseField: string;
  /** The base field's `scale`: the decimals the base quantity is rounded to. */
  readonly baseScale: number;
  /** The base field's one unit (`unitMode: 'fixed'`), or the field holding its code (`'record'`). */
  readonly baseUnit: { readonly fixed: string } | { readonly field: string };
  /** `baseQuantity.factorField`: where the app writes its own factor, when declared. */
  readonly factorField?: string;
  /** `baseQuantity.factorUsedField`: where the factor used is stored. */
  readonly factorUsedField: string;
  /**
   * What is wrong with the declaration, on an object an extension gave it: the
   * spec judges an extension over the fields it adds, for it does not hold the
   * object's. Such an entry refuses the write of its quantity and
   * does nothing else: the fields its pointers name are not the engine's, and
   * keep what a write sends ({@link baseQuantityOutputs}).
   */
  readonly fault?: string;
  /** How to correct it, where that is not to correct or delete the declaration. */
  readonly remedy?: string;
}

const isName = (value: unknown): value is string => typeof value === 'string' && value !== '';
const has = (row: Record<string, unknown> | null | undefined, key: string): boolean =>
  row != null && Object.prototype.hasOwnProperty.call(row, key);

/** The base field's unit, as its own `unitConfig` declares it. */
function baseUnitOf(unitConfig: unknown): BaseQuantityPlanEntry['baseUnit'] | undefined {
  if (unitConfig === null || typeof unitConfig !== 'object') return undefined;
  const { unitMode, unit, unitField } = unitConfig as { unitMode?: unknown; unit?: unknown; unitField?: unknown };
  if (unitMode === 'fixed' && isName(unit)) return { fixed: unit };
  if (unitMode === 'record' && isName(unitField)) return { field: unitField };
  return undefined;
}

/** One field of the map a declaration is judged on. */
interface PlannedField {
  readonly type?: unknown;
  readonly readonly?: unknown;
  readonly expression?: unknown;
  readonly scale?: unknown;
  readonly unitConfig?: unknown;
}

/**
 * What is wrong with one declaration, or `undefined`. The faults are those the
 * spec refuses on an object, `refuseDishonestBaseQuantity`
 * (`packages/spec/src/data/base-quantity.ts`, which no entry point exports):
 * keep the two lists together. `roles` holds what the whole declarations before
 * this one use a field for, so of two that disagree the later one is at fault.
 */
function faultOf(
  quantityField: string,
  pointers: { readonly field: string; readonly factorField: unknown; readonly factorUsedField: string },
  map: Record<string, PlannedField | null | undefined>,
  roles: ReadonlyMap<string, { readonly result: boolean; readonly says: string }>,
): string | undefined {
  const { field, factorField, factorUsedField } = pointers;
  for (const [key, name] of Object.entries(pointers)) {
    if (name === undefined) continue;
    const names = `\`${key}\` names '${String(name)}', which`;
    const target = name === quantityField ? undefined : map[String(name)];
    if (target?.type !== 'number') return `${names} is no other number field of the object`;
    const role = roles.get(String(name));
    if (role && (role.result || key !== 'factorField')) return `${names} ${role.says}`;
    if (key === 'factorField') continue;
    if (target.readonly !== true) return `${names} does not declare \`readonly: true\``;
    if (target.expression !== undefined) return `${names} stores the result of an \`expression\``;
  }
  if (field === factorUsedField) return `\`field\` and \`factorUsedField\` both name '${field}'`;
  if (factorField === field || factorField === factorUsedField) return `\`factorField\` names '${factorField}', which stores a result`;
  const base = map[field]!;
  if (baseUnitOf(base.unitConfig) === undefined) return `'${field}' declares no unit in a \`unitConfig\` of its own`;
  if ((base.unitConfig as { baseQuantity?: unknown }).baseQuantity !== undefined) return `'${field}' declares a \`baseQuantity\` itself`;
  if (!isScale(base.scale)) return `'${field}' declares no \`scale\``;
  const usedScale = map[factorUsedField]!.scale;
  return typeof usedScale === 'number' && usedScale < UNIT_FACTOR_PLACES
    ? `'${factorUsedField}' declares a \`scale\` below ${UNIT_FACTOR_PLACES}` : undefined;
}

const RESULT_KEYS = ['field', 'factorUsedField'] as const;
const baseQuantityOf = (field: PlannedField | null | undefined): Record<string, unknown> | undefined =>
  (field?.unitConfig as { baseQuantity?: Record<string, unknown> } | null | undefined)?.baseQuantity;

/** Where the registry's fold leaves, on the served object, the faults only it can see: quantity by quantity. */
const EXTENSION_FAULTS = Symbol('baseQuantityExtensionFaults');
type ExtensionFault = Pick<BaseQuantityPlanEntry, 'remedy'> & { readonly fault: string };

/**
 * Note on a served object each quantity an extension declares whose result is
 * one of the owner's fields, or whose `factorField` is a result of the owner's,
 * and name it once in the log (`warned` holds what was named). The extension's
 * parse cannot see either: it does not hold the object's fields. The owner's
 * own declaration, declared again unchanged, is no fault: one writer, as before.
 * Declared again in any other way it is one, also with no `baseQuantity` or
 * with results of the extension's own: the owner's base field would have no
 * writer, and its totals would be wrong in silence. The owner is the package's
 * definition, also under a tenant overlay that says otherwise.
 *
 * Never a refusal of the extension: the object is served, and the write of
 * that quantity is refused. Not enumerable: no copy or serialisation of the
 * object carries the note, so a client never reads it.
 */
export function noteExtensionBaseQuantities(
  served: unknown,
  extensions: ReadonlyArray<{ readonly packageId: string | undefined; readonly fields: unknown }>,
  owner: unknown,
  warned: Set<string>,
): void {
  const { name: object, fields } = (served ?? {}) as { name?: unknown; fields?: Record<string, PlannedField | null | undefined> };
  const ownFields = (owner as { fields?: Record<string, PlannedField | null | undefined> } | undefined)?.fields;
  if (!fields || !ownFields) return;
  const ownResults = new Set(Object.values(ownFields).flatMap((field) => RESULT_KEYS.map((key) => baseQuantityOf(field)?.[key])));
  // The last extension to declare a field is the one served.
  const declaredBy = new Map(extensions.flatMap(({ packageId, fields: added }) => Object.keys(added ?? {}).map((name) => [name, packageId] as const)));
  const faults = new Map<string, ExtensionFault>();
  for (const [quantity, packageId] of declaredBy) {
    const { type, unitConfig } = fields[quantity] ?? {};
    // Only a `record`-mode number converts, as in the plan.
    const converts = type === 'number' && (unitConfig as { unitMode?: unknown } | null | undefined)?.unitMode === 'record';
    const declared = converts ? baseQuantityOf(fields[quantity]) : undefined;
    const own = has(ownFields, quantity) ? baseQuantityOf(ownFields[quantity]) : undefined;
    if (own && [...RESULT_KEYS, 'factorField'].every((key) => own[key] === declared?.[key])) continue;
    const result = RESULT_KEYS.find((key) => isName(declared?.[key]) && has(ownFields, declared[key]));
    const says = result ? `\`${result}\` names '${String(declared![result])}', which the object declares itself`
      : isName(declared?.factorField) && ownResults.has(declared.factorField) ? `\`factorField\` names '${declared.factorField}', in which the object stores a result`
      : own ? `as the extension declares it, nothing writes '${String(own.field)}' of the object` : undefined;
    if (says === undefined) continue;
    const remedy = own ? 'It is a quantity of the object: declare its `baseQuantity` and its two result fields in the extension as the object does, or change its display with `fieldPatches`' : undefined;
    faults.set(quantity, { fault: says, ...(remedy ? { remedy } : {}) });
    const line = `baseQuantity|${String(object)}|${packageId ?? ''}|${quantity}|${says}`;
    if (warned.has(line)) continue;
    warned.add(line);
    console.warn(
      `[Registry] The extension of object "${String(object)}"${packageId ? ` from package "${packageId}"` : ''} declares ${own ? `"${quantity}" again` : `\`baseQuantity\` on "${quantity}"`}, `
        + `and ${says}. Every write of "${quantity}" is refused. `
        + `${remedy ?? 'Add a field under another name to the extension and point at it; the object\'s own fields work as before'}.`,
    );
  }
  if (faults.size > 0) Object.defineProperty(served, EXTENSION_FAULTS, { value: faults, enumerable: false, configurable: true });
}

const isScale = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/**
 * Every `baseQuantity` declaration of an object's field map, in declaration
 * order. An incomplete one is answered with its {@link BaseQuantityPlanEntry.fault},
 * never left out: a quantity stored with no base quantity would make a total
 * short in silence. Empty for an object declaring none (the common case), so
 * an ordinary write pays one loop over its fields.
 */
export function planBaseQuantities(schema: unknown): BaseQuantityPlanEntry[] {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) return [];
  const map = fields as Record<string, PlannedField | null | undefined>;
  const plan: BaseQuantityPlanEntry[] = [];
  const roles = new Map<string, { result: boolean; says: string }>();
  const extensionFaults = (schema as { [EXTENSION_FAULTS]?: ReadonlyMap<string, ExtensionFault> })[EXTENSION_FAULTS];
  for (const [quantityField, def] of Object.entries(map)) {
    const noted = extensionFaults?.get(quantityField);
    if (noted) {
      // It may declare no `baseQuantity` any more, and a refusal reads none of these.
      plan.push({ quantityField, unitField: '', baseField: '', baseScale: 0, baseUnit: { fixed: '' }, factorUsedField: '', ...noted });
      continue;
    }
    if (def === null || typeof def !== 'object') continue;
    const { type, unitConfig } = def;
    if (type !== 'number' || unitConfig === null || typeof unitConfig !== 'object') continue;
    const { unitMode, unitField, unitDimension, baseQuantity } = unitConfig as Record<string, unknown>;
    if (unitMode !== 'record' || !isName(unitField) || baseQuantity === null || typeof baseQuantity !== 'object') continue;
    const { field, factorField, factorUsedField } = baseQuantity as Record<string, unknown>;
    if (!isName(field) || !isName(factorUsedField)) continue;
    const fault = faultOf(quantityField, { field, factorField, factorUsedField }, map, roles);
    if (fault === undefined) {
      if (isName(factorField)) roles.set(factorField, { result: false, says: `holds the factor the app writes for '${quantityField}'` });
      for (const name of [field, factorUsedField]) roles.set(name, { result: true, says: `already stores a result of '${quantityField}'` });
    }
    const baseScale = map[field]?.scale;
    plan.push({
      quantityField,
      unitField,
      ...(isName(unitDimension) ? { unitDimension } : {}),
      baseField: field,
      baseScale: isScale(baseScale) ? baseScale : 0,
      baseUnit: baseUnitOf(map[field]?.unitConfig) ?? { fixed: '' },
      ...(isName(factorField) ? { factorField } : {}),
      factorUsedField,
      ...(fault !== undefined ? { fault } : {}),
    });
  }
  return plan;
}

/** The fields the engine alone writes for `plan`: the base quantities and the factors used. */
export function baseQuantityOutputs(plan: readonly BaseQuantityPlanEntry[]): string[] {
  return plan.flatMap((entry) => (entry.fault === undefined ? [entry.baseField, entry.factorUsedField] : []));
}

/** The keys whose presence in an update payload makes the projection run for `entry`. */
function projectionInputs(entry: BaseQuantityPlanEntry): readonly string[] {
  if (entry.fault !== undefined) return [entry.quantityField];
  return [
    entry.quantityField,
    entry.unitField,
    ...('field' in entry.baseUnit ? [entry.baseUnit.field] : []),
    ...(entry.factorField !== undefined ? [entry.factorField] : []),
    entry.baseField,
    entry.factorUsedField,
  ];
}

/**
 * The entries an update payload moves: it carries the quantity, its unit, the
 * app's factor, the base unit, or one of the two projected fields. Only these
 * are projected on an update, so an edit of any other field never converts a
 * row again by a ratio changed since.
 */
export function baseQuantitiesTouched(
  plan: readonly BaseQuantityPlanEntry[],
  payload: Record<string, unknown> | null | undefined,
): BaseQuantityPlanEntry[] {
  if (!payload || plan.length === 0) return [];
  return plan.filter((entry) => projectionInputs(entry).some((key) => has(payload, key)));
}

// ── What the projection reads ─────────────────────────────────────────────

/** One of the organization's own units, with the ratio a conversion reads. */
export interface BaseQuantityUnit extends OrganizationUnit {
  /** Its `ratio` to its dimension's base unit; absent for a `package` unit. */
  readonly ratio?: ScaledDecimal;
}

/** The organization units a write's images name: `undefined` when the organization holds no such unit. */
export type BaseQuantityUnitLookup = (organizationId: string | undefined, code: string) => BaseQuantityUnit | undefined;

/** A ratio usable in a conversion: a decimal greater than zero. */
function usableRatio(value: unknown): ScaledDecimal | undefined {
  const ratio = toScaledDecimal(value);
  return ratio !== undefined && ratio.digits > 0n ? ratio : undefined;
}

/**
 * Read, once per organization for a whole write, the organization units the
 * images name as a unit or as a base unit. `readRows` answers each row's
 * `code`, `dimension`, `retired` and `ratio`. A standard code is never read
 * (no organization code can collide with one), and nothing is read when no
 * image names another one. An image with no organization has no units of its
 * own, and no other organization's rows are ever consulted for it.
 *
 * The exact-uppercase spelling of each code is read beside it, for the hint
 * U5's refusal gives.
 */
export async function readBaseQuantityUnits(
  plan: readonly BaseQuantityPlanEntry[],
  entries: Iterable<{ readonly image: Record<string, unknown>; readonly organizationId: string | undefined }>,
  readRows: OrganizationUnitRowsReader,
): Promise<BaseQuantityUnitLookup> {
  const wanted = new Map<string, Set<string>>();
  for (const { image, organizationId } of entries) {
    if (organizationId === undefined) continue;
    for (const { unitField, baseUnit } of plan) {
      for (const code of [image[unitField], 'field' in baseUnit ? image[baseUnit.field] : undefined]) {
        if (typeof code !== 'string' || isUnitValueBlank(code) || standardUnitOf(code) !== undefined) continue;
        const codes = wanted.get(organizationId) ?? new Set<string>();
        wanted.set(organizationId, codes.add(code).add(code.trim().toUpperCase()));
      }
    }
  }
  const units = new Map<string, Map<string, BaseQuantityUnit>>();
  for (const [organizationId, codes] of wanted) {
    const own = new Map<string, BaseQuantityUnit>();
    for (const row of await readRows(organizationId, [...codes])) {
      if (typeof row.code !== 'string') continue;
      const ratio = usableRatio(row.ratio);
      own.set(row.code, {
        dimension: String(row.dimension ?? ''),
        retired: row.retired === true || row.retired === 1,
        ...(ratio !== undefined ? { ratio } : {}),
      });
    }
    units.set(organizationId, own);
  }
  return (organizationId, code) => (organizationId === undefined ? undefined : units.get(organizationId)?.get(code));
}

// ── The refusals ──────────────────────────────────────────────────────────

/** Where a projection runs: whose organization, which operation, which record. */
export interface BaseQuantityWrite {
  readonly object: string;
  readonly operation: 'insert' | 'update';
  readonly organizationId: string | undefined;
  readonly recordId?: unknown;
  /** An update's final payload: what this write carries, as against what the row already held. */
  readonly payload?: Record<string, unknown>;
  /** An update's stored row, before the payload. */
  readonly stored?: Record<string, unknown>;
}

/** Does this write carry `field`? An insert carries its whole row. */
const carries = (write: BaseQuantityWrite, field: string): boolean =>
  write.operation === 'insert' || has(write.payload, field);

const refusalHead = ({ operation, object, recordId }: BaseQuantityWrite): string =>
  `${operation === 'insert' ? 'Insert' : 'Update'} on '${object}'`
    + `${recordId === undefined || recordId === null ? '' : ` (record ${String(recordId)})`} was REFUSED: `;

/**
 * `ERR_UNIT_FACTOR_MISSING` / 400 — the row's unit has no factor into its base
 * unit: the app wrote none, and no ratio connects the two (U7 R2). Identified
 * by `code`, which survives crossing package boundaries.
 *
 * A code is printed only when it is declared or this write carried it. A code
 * the row already held is named by its field, as U5's refusals do, so that a
 * caller who may not read that field learns nothing of what it holds.
 */
export class UnitFactorMissingError extends Error {
  readonly code = UNIT_FACTOR_MISSING_CODE;
  readonly status = 400;
  /** The same number under ADR-0112 D5's spelling. */
  readonly httpStatus = 400;
  /** The object written. */
  readonly object: string;
  /** The field to correct: the blank app factor, or the quantity when the declaration has no factor field. */
  readonly field: string;
  /** The quantity that could not be converted. */
  readonly quantityField: string;

  /** `tooSmall`: the two units have a ratio, and their quotient is zero at the places a factor is stored with. */
  constructor(entry: BaseQuantityPlanEntry, unit: string, baseUnit: string, write: BaseQuantityWrite, tooSmall = false) {
    const { quantityField, unitField, baseField, factorField } = entry;
    const from = carries(write, unitField) ? unit : `the unit '${unitField}' holds`;
    const into = 'fixed' in entry.baseUnit || carries(write, entry.baseUnit.field)
      ? baseUnit
      : `the unit '${entry.baseUnit.field}' holds`;
    super(
      `${refusalHead(write)}'${quantityField}' is converted from ${from} into ${into} in '${baseField}', and `
        + `${tooSmall ? `the ratio of the two units is zero at ${UNIT_FACTOR_PLACES} decimals` : 'no ratio connects the two units'}${factorField !== undefined ? `, and '${factorField}' is blank` : ''}. The row was not written. `
        + (factorField !== undefined
          ? `Write how many of the base unit one of the quantity's unit holds into '${factorField}', or use a unit that converts by ratio. `
          : tooSmall ? 'Use a larger unit for the quantity, or a smaller base unit. '
            : 'Use a unit of the base unit\'s own dimension that has a ratio. ')
        + 'A missing factor is never replaced by 1 or by an empty base quantity.',
    );
    this.name = 'UnitFactorMissingError';
    this.object = write.object;
    this.field = factorField ?? quantityField;
    this.quantityField = quantityField;
  }
}

/** Is this the projection's own refusal? */
export function isBaseQuantityRefusal(e: unknown): e is UnitFactorMissingError {
  return e instanceof UnitFactorMissingError;
}

/**
 * The refusal of {@link assertFactorNotStale}. The field holds a value, so its
 * code is `invalid_value`; `validate()` tells it from a wrong value by this
 * class, for a hook of the app may still send the factor.
 */
export class StaleUnitFactorError extends ValidationError {}

/**
 * Refuse an update that moves the unit or the base unit away from the app
 * factor the row holds — see "A stale factor" in the module header. A unit
 * cleared to blank is not judged: nothing converts from it, and the write that
 * names the next unit is a change of its own.
 */
function assertFactorNotStale(entry: BaseQuantityPlanEntry, image: Record<string, unknown>, write: BaseQuantityWrite): void {
  const { factorField, unitField, baseUnit } = entry;
  if (write.operation === 'insert' || factorField === undefined || carries(write, factorField)) return;
  if (isUnitValueBlank(image[factorField])) return;
  const changed = [unitField, ...('field' in baseUnit ? [baseUnit.field] : [])]
    .find((field) => carries(write, field) && !isUnitValueBlank(image[field]) && image[field] !== write.stored?.[field]);
  if (changed === undefined) return;
  throw new StaleUnitFactorError([{
    field: factorField,
    code: 'invalid_value',
    message: `This update changes '${changed}', and '${factorField}' still holds the factor of the unit before it. Send `
      + `'${factorField}' in the same write: the factor of the new unit, or blank (null) to convert by the units' own ratio`,
  }]);
}

/** Refuse a unit or a base unit that is no member, as U5 refuses it — see the module header. */
function assertUnitsAreMembers(
  entry: BaseQuantityPlanEntry,
  image: Record<string, unknown>,
  write: BaseQuantityWrite,
  lookup: BaseQuantityUnitLookup,
): void {
  const { quantityField, unitField, unitDimension, baseField, baseUnit } = entry;
  // The quantity counts as written, so that a resting code is judged too.
  const touched = { ...write.payload, [quantityField]: image[quantityField] };
  const judge = (codeField: string, dimension?: string) => assertUnitCodes(
    write.object,
    { [quantityField]: { type: 'number', unitConfig: { unitMode: 'record', unitField: codeField, ...(dimension ? { unitDimension: dimension } : {}) } } },
    image, write.operation, touched, write.recordId, write.organizationId, lookup,
  );
  judge(unitField, unitDimension);
  if ('fixed' in baseUnit) return;
  if (isUnitValueBlank(image[baseUnit.field])) {
    throw new RecordUnitCodeError(
      UNIT_CODE_REQUIRED_CODE,
      `${refusalHead(write)}'${quantityField}' is converted into the base unit '${baseUnit.field}' names, and `
        + `'${baseUnit.field}' is blank. The row was not written. Write the base unit's code (for example 'H87') into `
        + `'${baseUnit.field}' in the same write, or leave '${quantityField}' empty. The server never fills a unit in.`,
      write.object, baseUnit.field, baseField,
    );
  }
  judge(baseUnit.field);
}

// ── The projection ────────────────────────────────────────────────────────

const ONE: ScaledDecimal = { digits: 1n, scale: 0 };

/**
 * The number a projected field stores: the decimal's own spelling read back as
 * a number. A quantity is a bare number (ADR-0104 D1); the arithmetic that
 * produced it never touched a float.
 */
function toStoredNumber(value: ScaledDecimal): number {
  const n = Number(formatScaledDecimal(value));
  return Object.is(n, -0) ? 0 : n;
}

/** The dimension and ratio of a member code: a standard unit's, or the organization's own. */
function ratioUnitOf(
  code: string,
  organizationId: string | undefined,
  lookup: BaseQuantityUnitLookup,
): { readonly dimension: string; readonly ratio: ScaledDecimal } | undefined {
  const standard = standardUnitOf(code);
  if (standard) {
    const ratio = 'ratio' in standard ? usableRatio(standard.ratio) : undefined;
    return ratio && { dimension: standard.dimension, ratio };
  }
  const own = lookup(organizationId, code);
  return own?.ratio && { dimension: own.dimension, ratio: own.ratio };
}

/** The app's own factor on the row: `undefined` when blank or not declared. */
function appFactorOf(entry: BaseQuantityPlanEntry, image: Record<string, unknown>, sameUnit: boolean): ScaledDecimal | undefined {
  const { factorField, unitField, baseField } = entry;
  if (factorField === undefined || isUnitValueBlank(image[factorField])) return undefined;
  const factor = toScaledDecimal(image[factorField]);
  if (factor === undefined || factor.digits <= 0n) {
    throw new ValidationError([{
      field: factorField,
      code: 'invalid_value',
      message: `'${factorField}' must be a number greater than zero: it says how many of the base unit one unit of `
        + `'${entry.quantityField}' holds. Leave it blank to convert by the units' own ratio`,
    }]);
  }
  if (sameUnit && factor.digits !== 10n ** BigInt(factor.scale)) {
    throw new ValidationError([{
      field: factorField,
      code: 'invalid_value',
      message: `'${factorField}' must be 1 or blank here: '${unitField}' names the unit '${baseField}' is in, and a unit `
        + 'holds exactly one of itself. Write the unit this factor belongs to, or clear the factor',
    }]);
  }
  return factor;
}

/**
 * Project every entry of `plan` over one row `image` and answer the values to
 * write: for each entry, its base field and its factor field. Units come from
 * `lookup` ({@link readBaseQuantityUnits}); `image` is never mutated.
 *
 * An entry whose quantity does not parse is left out: the write carried it,
 * and the record validator refuses it. So is an incomplete declaration beside
 * a blank quantity, which has nothing to convert.
 *
 * @throws ValidationError        a stale factor, a factor not above zero, one that contradicts equal units, or an incomplete declaration
 * @throws RecordUnitCodeError    a unit or a base unit that is blank or no member (U5's refusals)
 * @throws UnitFactorMissingError no app factor and no ratio
 */
export function projectBaseQuantities(
  plan: readonly BaseQuantityPlanEntry[],
  image: Record<string, unknown>,
  lookup: BaseQuantityUnitLookup,
  write: BaseQuantityWrite,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const entry of plan) {
    const quantityValue = image[entry.quantityField];
    if (entry.fault !== undefined) {
      if (isUnitValueBlank(quantityValue)) continue;
      throw new ValidationError([{
        field: entry.quantityField,
        code: 'invalid_value',
        message: `'${entry.quantityField}' of '${write.object}' cannot be converted to its base quantity: ${entry.fault}. The record was not `
          + `written. ${entry.remedy ?? 'Correct the declaration of the field, or delete its `baseQuantity`'}`,
      }]);
    }
    if (isUnitValueBlank(quantityValue)) {
      assertFactorNotStale(entry, image, write);
      out[entry.baseField] = null;
      out[entry.factorUsedField] = null;
      continue;
    }
    const quantity = toScaledDecimal(quantityValue);
    if (quantity === undefined) continue;

    assertUnitsAreMembers(entry, image, write, lookup);
    assertFactorNotStale(entry, image, write);
    const unit = image[entry.unitField] as string;
    const baseUnit = 'fixed' in entry.baseUnit ? entry.baseUnit.fixed : (image[entry.baseUnit.field] as string);

    const appFactor = appFactorOf(entry, image, unit === baseUnit);
    if (appFactor !== undefined || unit === baseUnit) {
      const factor = appFactor ?? ONE;
      out[entry.baseField] = toStoredNumber(baseQuantityByFactor(quantity, factor, entry.baseScale));
      out[entry.factorUsedField] = toStoredNumber(factor);
      continue;
    }

    const from = ratioUnitOf(unit, write.organizationId, lookup);
    const into = ratioUnitOf(baseUnit, write.organizationId, lookup);
    const factorUsed = from && into && from.dimension === into.dimension ? unitRatioFactor(from.ratio, into.ratio) : undefined;
    if (!from || !into || factorUsed === undefined) {
      throw new UnitFactorMissingError(entry, unit, baseUnit, write, from !== undefined && from.dimension === into?.dimension);
    }
    out[entry.baseField] = toStoredNumber(baseQuantityByRatio(quantity, from.ratio, into.ratio, entry.baseScale));
    out[entry.factorUsedField] = toStoredNumber(factorUsed);
  }
  return out;
}

/**
 * The one patch a PREDICATE update can store for the projected fields of the
 * entries it touches, judged over every matched row's projection. `updateMany`
 * writes ONE patch to all of them, so a projected field is set only when it
 * comes out the same on every matched row. A patch that would project
 * different values on different rows is refused before anything is written, as
 * `settleBulkHomeAmounts` refuses one: update those rows by id. A caller's
 * value for a projected field never stands either way.
 */
export function settleBulkBaseQuantities(
  touched: readonly BaseQuantityPlanEntry[],
  patch: Record<string, unknown>,
  projected: ReadonlyArray<Record<string, unknown>>,
  object: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };
  const refused: Array<{ field: string; code: 'invalid_value'; message: string }> = [];
  for (const entry of touched) {
    const { quantityField } = entry;
    for (const name of baseQuantityOutputs([entry])) {
      delete out[name];
      if (projected.length === 0) continue;
      const first = projected[0]![name];
      if (projected.every((values) => Object.is(values[name], first))) {
        if (first !== undefined) out[name] = first;
        continue;
      }
      refused.push({
        field: name,
        code: 'invalid_value',
        message: `'${name}' on '${object}' is computed by the engine from '${quantityField}' and its units, and this update `
          + 'gives different values on different rows, which one update of all the matched rows cannot store; update '
          + 'those rows by id, so each is converted from its own row',
      });
    }
  }
  if (refused.length > 0) throw new ValidationError(refused);
  return out;
}

// ── The two calls the engine makes ──────────────────────────────────────

/** What the engine hands a projection: how it reads units, and which organization a row belongs to. */
export interface BaseQuantityDoor {
  /** Reads `sys_unit` rows with their `ratio` (`organizationUnitRowsOf`). */
  readonly readUnitRows: OrganizationUnitRowsReader;
  organizationOf(row: Record<string, unknown>): string | undefined;
}

const isRow = (row: unknown): row is Record<string, unknown> => row !== null && typeof row === 'object';

/**
 * Insert: project every row of a batch in place, over one read of the
 * organization's units. A row `skip` names is left alone (an earlier check
 * refused it). A row the projection refuses is handed to `refuse`, which
 * throws on, or keeps the error when the batch reports row by row.
 */
export async function projectBaseQuantitiesOntoRows(
  object: string,
  schema: unknown,
  rows: readonly unknown[],
  door: BaseQuantityDoor,
  refuse: (index: number, error: unknown) => void = (_index, error) => { throw error; },
  skip: (index: number) => boolean = () => false,
): Promise<void> {
  const plan = planBaseQuantities(schema);
  if (plan.length === 0) return;
  const entries = rows.flatMap((image, index) => (isRow(image) && !skip(index)
    ? [{ image, index, organizationId: door.organizationOf(image) }] : []));
  const lookup = await readBaseQuantityUnits(plan, entries, door.readUnitRows);
  for (const { image, index, organizationId } of entries) {
    try {
      Object.assign(image, projectBaseQuantities(plan, image, lookup, { object, operation: 'insert', organizationId }));
    } catch (error) {
      refuse(index, error);
    }
  }
}

/**
 * Update: the patch to store, with the projected values on it. `readStored`
 * answers the rows the update writes (one by id, every matched row by
 * predicate) and is asked only when the patch touches a declaration
 * ({@link baseQuantitiesTouched}); otherwise the patch comes back as it is.
 */
export async function projectBaseQuantitiesOntoPatch(
  object: string,
  schema: unknown,
  patch: Record<string, unknown>,
  readStored: () => Promise<readonly unknown[] | null | undefined>,
  door: BaseQuantityDoor,
): Promise<Record<string, unknown>> {
  const touched = baseQuantitiesTouched(planBaseQuantities(schema), patch);
  if (touched.length === 0) return patch;
  const entries = ((await readStored()) ?? []).filter(isRow).map((stored) => {
    const image = { ...stored, ...patch };
    return { stored, image, organizationId: door.organizationOf(image) };
  });
  const lookup = await readBaseQuantityUnits(touched, entries, door.readUnitRows);
  const projected = entries.map(({ stored, image, organizationId }) => projectBaseQuantities(touched, image, lookup, {
    object, operation: 'update', organizationId, recordId: stored.id, payload: patch, stored,
  }));
  return settleBulkBaseQuantities(touched, patch, projected, object);
}
