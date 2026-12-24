// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { strictObject } from '../shared/strict-object';

// [ADR-0158 U7 R2; L4; Open items 4 and 6] The key `unitConfig.baseQuantity`:
// a `record`-mode quantity declares, by pointer, where the engine stores it
// converted into its base unit, which factor the app supplies, and where the
// factor used is stored. The model is ADR-0144 D5's `homeAmount`. Declared in
// its own module, outside the `data` barrel, beside `field.zod.ts` and
// `object.zod.ts`, which each carry one call into it: the shape is read by
// `UnitConfigSchema`, what the pointers name is judged by `ObjectSchema` and,
// over the fields an extension adds, by `ObjectExtensionSchema`.
//
// Settled terms the shape and the refusals carry (record 8001123224 on
// objectstack#44152):
//  (1) one segment per pointer. A path through a relation is reserved: the app
//      copies the factor from its pack table to the row it converts;
//  (2) the base field says its own unit with the `unitConfig` it already has,
//      `fixed` or `record`. No key here repeats it;
//  (3) the base field declares its `scale`, the decimals the base quantity is
//      rounded to (L4). Without one nothing says where to round;
//  (4) both outputs are `readonly` and are written by one declaration alone.

/** The message a missing (or non-string) pointer meets. The engine has no default for one. */
const pointerRequired = (key: string, names: string) => () =>
  `\`baseQuantity\` needs \`${key}\`, the name of ${names} on this object: the engine has no default for it. `
  + 'Name the field, or delete `baseQuantity` if the quantity needs no stored base quantity.';
/** The message an empty pointer meets. */
const pointerEmpty = (key: string, names: string): string =>
  `\`baseQuantity.${key}\` names a field: an empty name points at nothing — name ${names} on this object.`;

const BASE_FIELD = 'the `number` field that stores the base quantity';
const FACTOR_FIELD = 'the `number` field the app writes its own factor into';
const FACTOR_USED_FIELD = 'the `number` field that stores the factor used';

/** `unitConfig.baseQuantity`, read under `unitMode: 'record'` only. */
export const BaseQuantitySchema = strictObject({
  surface: "this quantity's `baseQuantity` declaration",
  history:
    'This shape was closed from the day it was declared — an unknown key here was never accepted, so a '
    + 'misspelled pointer cannot parse and leave the base quantity or its factor unwritten.',
  aliases: {
    baseField: 'field', target: 'field', quantityField: 'field',
    factor: 'factorField', packFactor: 'factorField',
    usedFactorField: 'factorUsedField', factorUsed: 'factorUsedField',
  },
  guidance: {
    unit: 'The base unit is declared by the base field itself: put `unitConfig` on the field `field` names.',
    baseUnit: 'The base unit is declared by the base field itself: put `unitConfig` on the field `field` names.',
    scale: 'The base quantity is rounded to the `scale` of the field `field` names: declare it there.',
  },
}, {
  field: z.string({ error: pointerRequired('field', BASE_FIELD) }).min(1, pointerEmpty('field', BASE_FIELD))
    .describe('The field on the same object that stores the quantity converted into its base unit: a `number` field declaring `readonly: true` (only the engine writes it), a `scale` (the decimals it is rounded to) and its own `unitConfig`, which says the base unit: `fixed` for one unit on every record, `record` when each record names its base unit. Conventionally `base_quantity`.'),
  factorField: z.string({ error: pointerRequired('factorField', FACTOR_FIELD) }).min(1, pointerEmpty('factorField', FACTOR_FIELD)).optional()
    .describe('Optional: the field on the same object the app writes its own factor into, how many base units one unit of the quantity holds (200 for a box of 200 pieces). A `number` field. A factor on the record is used before the units\' own ratio. Needed for a package unit such as a box, and wherever the two units are of different dimensions. One segment: copy the factor from the pack table to this record.'),
  factorUsedField: z.string({ error: pointerRequired('factorUsedField', FACTOR_USED_FIELD) }).min(1, pointerEmpty('factorUsedField', FACTOR_USED_FIELD))
    .describe('The field on the same object that stores the factor the conversion used, the app\'s or the units\' ratio: a `number` field declaring `readonly: true` — only the engine writes it. Required: the base quantity is stored with the factor used. Conventionally `base_factor`.'),
});

/**
 * The decimal places a factor taken from two unit ratios is stored with, a
 * ratio's own (ADR-0158 U7 R2: "Ratios are decimal, scale 12, never float").
 * The floor a declared `scale` of `factorUsedField` meets: the engine stores
 * the factor whole whatever the field declares, so a narrower `scale` would
 * only show a factor that does not reproduce the base quantity beside it.
 */
const FACTOR_USED_SCALE = 12;

interface FieldView {
  readonly type?: unknown;
  readonly readonly?: unknown;
  readonly expression?: unknown;
  readonly scale?: unknown;
  readonly unitConfig?: { readonly unitMode?: unknown; readonly baseQuantity?: unknown };
}

/**
 * What a `baseQuantity` names, judged where the object's field map is: called
 * from the superRefine of `ObjectSchema` and of `ObjectExtensionSchema`. One located issue per offending
 * pointer, at `['fields', <quantity>, 'unitConfig', 'baseQuantity', <pointer>]`,
 * each with its remedy:
 *
 *  - any pointer that is a path, names no other declared field, or names a
 *    field that is not a `number`;
 *  - `field` or `factorUsedField` naming a column another output already
 *    claims (one column, two writers), in this declaration or another;
 *  - either of them without `readonly: true`, or with an `expression`;
 *  - a base field without `unitConfig` (nothing says the base unit), without a
 *    `scale`, or declaring a `baseQuantity` itself (one step, never a chain);
 *  - `factorUsedField` declaring a `scale` below {@link FACTOR_USED_SCALE};
 *  - `factorField` naming an output: the engine would read its own answer.
 *
 * Judged against the AUTHORED field map. `ObjectExtensionSchema` calls it too,
 * with `extension`: a result is a field the extension adds itself (one column,
 * one writer), so both outputs are judged in full there. `factorField` is only
 * read and may name a field of the extended object, which the extension does
 * not hold: one it does not add is left to the engine, which refuses the write.
 */
export function refuseDishonestBaseQuantity(
  ownName: unknown, fields: unknown, ctx: z.RefinementCtx, { extension = false }: { extension?: boolean } = {},
): void {
  if (fields === null || typeof fields !== 'object') return;
  const objectName = typeof ownName === 'string' ? ownName : '<unnamed>';
  const map = fields as Record<string, FieldView | null | undefined>;
  const has = (name: string): boolean => Object.prototype.hasOwnProperty.call(map, name);
  const declaring = Object.entries(map).flatMap(([name, field]) => {
    const config = field?.unitConfig;
    const base = config?.unitMode === 'record' ? config.baseQuantity : undefined;
    return base !== null && typeof base === 'object' ? [{ name, base: base as Record<string, unknown> }] : [];
  });
  /** Every output column, with the pointer that claimed it first. */
  const outputs = new Map<string, string>();

  const judge = (name: string, base: Record<string, unknown>) => {
    const refuse = (key: string, reason: string): void => {
      ctx.addIssue({
        code: 'custom',
        path: ['fields', name, 'unitConfig', 'baseQuantity', key],
        message: `\`${name}.unitConfig.baseQuantity.${key}\` names \`${String(base[key])}\`, ${reason}`,
      });
    };
    /** The `number` field a pointer names, or `undefined` once it is refused or absent. */
    const numberNamedBy = (key: string, declare: string): FieldView | undefined => {
      const target = base[key];
      if (typeof target !== 'string') return undefined;
      if (target.includes('.')) {
        refuse(key, 'a path. A pointer of `baseQuantity` names one field of this object; a path to a related record is '
          + `reserved. Give \`${objectName}\` its own field, write the related record's value into it, and point at it.`);
        return undefined;
      }
      if (extension && target !== name && !has(target)) {
        if (key !== 'factorField') {
          refuse(key, `which this extension of \`${objectName}\` does not add. The engine writes that column for \`${name}\` alone, so `
            + `the extension declares it too. If \`${name}\` is a quantity of the object, declare both result fields of the object again `
            + `in \`fields\`, as the object does. If the extension adds \`${name}\`, add a field under a name the object does not have, `
            + `e.g. \`${declare.replace(/^base/, name)}\`, and point at it.`);
        }
        return undefined;
      }
      const candidates = Object.keys(map).filter((k) => k !== name && map[k]?.type === 'number');
      const remedy = `Name a \`number\` field of this object — ${candidates.length > 0
        ? `candidates: ${candidates.map((c) => `\`${c}\``).join(', ')}.`
        : `the object has no other; declare one, e.g. \`${declare}\`.`}`;
      if (target === name || !has(target)) {
        refuse(key, `but object \`${objectName}\` declares no other field \`${target}\`. ${remedy}`);
        return undefined;
      }
      if (map[target]?.type !== 'number') {
        refuse(key, `a \`${String(map[target]?.type)}\` field on object \`${objectName}\`; a quantity or a factor is stored in a \`number\` field. ${remedy}`);
        return undefined;
      }
      return map[target] ?? undefined;
    };
    /** One output: claimed once, and written by nobody but the engine. */
    const claimOutput = (key: string, field: FieldView): boolean => {
      const target = base[key] as string;
      const holder = outputs.get(target);
      if (holder !== undefined) {
        refuse(key, `which ${holder} already names. The engine writes that column, and one column cannot store two values. `
          + `Give \`${name}\` its own field.`);
        return false;
      }
      outputs.set(target, `\`${name}.unitConfig.baseQuantity.${key}\``);
      const faults = [
        ...(field.readonly !== true
          ? [{ fault: 'does not declare `readonly: true`, so a client write could overwrite what the engine stored', fix: `add \`readonly: true\` to \`${target}\`` }] : []),
        ...(field.expression !== undefined
          ? [{ fault: 'declares an `expression`, so the engine would store a second, computed value in the same column', fix: `delete \`expression\` from \`${target}\`` }] : []),
      ];
      if (faults.length > 0) {
        refuse(key, `a field only the engine writes, but it ${faults.map((f) => f.fault).join(', and it ')}. `
          + `To fix it, ${faults.map((f) => f.fix).join(' and ')}.`);
      }
      return faults.length === 0;
    };
    return { refuse, numberNamedBy, claimOutput };
  };

  for (const { name, base } of declaring) {
    const { refuse, numberNamedBy, claimOutput } = judge(name, base);
    const baseField = numberNamedBy('field', "base_quantity: Field.number({ scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'H87' } })");
    if (baseField && claimOutput('field', baseField)) {
      if (baseField.unitConfig === undefined) {
        refuse('field', 'which declares no `unitConfig`, so nothing says which unit the base quantity is in. Give it '
          + "`unitConfig: { unitMode: 'fixed', unit: 'H87' }` when every record has one base unit, or `{ unitMode: 'record', "
          + "unitField: 'base_unit_code' }` when each record names its own.");
      } else if (baseField.unitConfig.baseQuantity !== undefined) {
        refuse('field', 'which declares a `baseQuantity` itself. A quantity is converted once, from what was entered: delete '
          + `\`baseQuantity\` from \`${String(base.field)}\`.`);
      } else if (baseField.scale === undefined) {
        refuse('field', 'which declares no `scale`, so nothing says how many decimals the base quantity is rounded to. Declare '
          + `\`scale\` on \`${String(base.field)}\` (0 for whole pieces).`);
      }
    }
    const usedField = numberNamedBy('factorUsedField', 'base_factor: Field.number({ scale: 12, readonly: true })');
    if (usedField && claimOutput('factorUsedField', usedField)
      && typeof usedField.scale === 'number' && usedField.scale < FACTOR_USED_SCALE) {
      refuse('factorUsedField', `which declares \`scale: ${usedField.scale}\`, below the ${FACTOR_USED_SCALE} decimal places a factor `
        + 'carries. The engine stores the factor whole, so the field would show one that does not reproduce the base quantity '
        + `beside it. Declare \`scale: ${FACTOR_USED_SCALE}\` (or more), or delete \`scale\` to show every stored digit.`);
    }
  }

  // Judged once every output is known, whichever declaration writes the column.
  for (const { name, base } of declaring) {
    const { refuse, numberNamedBy } = judge(name, base);
    const writer = outputs.get(String(base.factorField));
    if (numberNamedBy('factorField', 'units_per_pack: Field.number({ scale: 5 })') && writer !== undefined) {
      refuse('factorField', `which ${writer} names too, a field the engine writes. The app's own factor is an input: give it a `
        + 'field of its own, or delete `factorField` if every unit converts by ratio.');
    }
  }
}
