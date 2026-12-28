// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2] The fields an app's object carries BESIDE the app: what the
 * served object holds that the app's own version does not declare. The access
 * adjustment classification (`access-adjustment-findings.ts`) judges a field
 * cell against the object as it is served, and this is the half of that object
 * an app's package body does not say.
 *
 * ## Whose fields
 *
 *  - every `extend` layer of the object: the app's paired `.custom` package,
 *    another installed package's `objectExtensions`, and the app's own;
 *  - its `overlay` layer, a definition of the object this environment stores;
 *  - a field of the `own` layer that neither the installed body of the app
 *    declares nor the platform adds. The platform's columns are not in the
 *    answer: which ones an object carries is read off each version's own
 *    declaration (`resolveInjectedSystemColumns`, `@objectstack/spec/data`).
 *
 * A layer of a disabled package counts: the served object leaves its fields
 * out, the stored one keeps them (`getStorageObject`), and a cell on one
 * applies again when the package is enabled.
 *
 * ## The version judged
 *
 * The registry holds the packages as installed. A reader that judges an
 * incoming version hands the bodies the upgrade brings in `inPlaceOf`: those
 * packages' extensions are read from the bodies, and every other layer from
 * the registry. So the answer before an upgrade is the one the registry gives
 * after it.
 *
 * ## `undefined`: not read
 *
 * The object has no `own` layer in the registry, the registry answers no
 * layers at all, or a layer holds only part of the stored row it came from
 * (`_accessKeyOnly`, `_unreadableBody`). What such an object carries is not
 * known, so no field of it is taken for gone; a closed cell on a field the app
 * itself declares as renamed is the one the classification still raises.
 */

import { resolveInjectedSystemColumns } from '@objectstack/spec/data';
import { resolveStackCollection } from '../stack-collections.js';
import { appAccessSideOf, type AccessAdjustmentRegistry } from './access-adjustment-findings.js';

type Bag = Record<string, unknown>;
const isBag = (value: unknown): value is Bag => typeof value === 'object' && value !== null && !Array.isArray(value);
const fieldsOf = (definition: unknown): Bag => (isBag(definition) && isBag(definition.fields) ? definition.fields : {});

/** The fields `object` carries beside the app, by name; `undefined` when they could not be read (module doc). */
export type FieldsBesideApp = (object: string) => ReadonlyMap<string, unknown> | undefined;

/**
 * The fields each object of `base` carries beside it (module doc).
 *
 * @param inPlaceOf Packages to read from a body instead of from the registry,
 *   by id: the bodies of an incoming artifact. An `undefined` body is a
 *   package that is not there: one the upgrade removes, or a pair whose
 *   removal is asked about.
 */
export function fieldsBesideApp(
  registry: Pick<AccessAdjustmentRegistry, 'getObjectContributors' | 'getPackage'>,
  base: string,
  inPlaceOf: ReadonlyMap<string, unknown> = new Map(),
): FieldsBesideApp {
  let shipped: ReadonlyMap<string, Bag> | undefined;
  const shippedFields = (object: string): Bag => {
    shipped ??= appAccessSideOf(registry.getPackage?.(base)?.manifest).objects;
    return fieldsOf(shipped.get(object));
  };
  const read = (object: string): ReadonlyMap<string, unknown> | undefined => {
    const layers = registry.getObjectContributors?.(object) ?? [];
    if (!layers.some((layer) => layer.ownership === 'own')) return undefined;
    const out = new Map<string, unknown>();
    const add = (definition: unknown, unless?: (field: string) => boolean): void => {
      for (const [field, def] of Object.entries(fieldsOf(definition))) if (!out.has(field) && unless?.(field) !== true) out.set(field, def);
    };
    for (const { ownership, packageId, definition } of layers) {
      if (ownership === 'extend' && packageId !== undefined && inPlaceOf.has(packageId)) continue;
      if (isBag(definition) && (definition._accessKeyOnly === true || definition._unreadableBody === true)) return undefined;
      if (ownership !== 'own') {
        add(definition);
        continue;
      }
      const declared = shippedFields(object);
      const platform = resolveInjectedSystemColumns(definition).names;
      add(definition, (field) => Object.prototype.hasOwnProperty.call(declared, field) || platform.has(field));
    }
    for (const body of inPlaceOf.values()) {
      for (const extension of resolveStackCollection(body, 'objectExtensions')) if (isBag(extension) && extension.extend === object) add(extension);
    }
    return out;
  };
  const answers = new Map<string, ReadonlyMap<string, unknown> | undefined>();
  return (object) => {
    if (!answers.has(object)) answers.set(object, read(object));
    return answers.get(object);
  };
}
