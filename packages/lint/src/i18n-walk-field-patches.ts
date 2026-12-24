// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44273] The fields `objectExtensions` entries put on one object, for the
 * object walk in `i18n-walk.ts`: the fields an entry adds (`fields`, #42420)
 * and the texts it writes on the object's own fields (`fieldPatches`,
 * ADR-0146 D10), folded as the registry folds them.
 *
 * ## What a patch asks for
 *
 * The keys the read translates a patched text from: the owner's own address,
 * `objects.<target>.fields.<field>.label` / `.help` / `.options.<value>`, read
 * from the translations of the package that ships the patch
 * (`TranslateDocumentOptions.patchBundles` in `@objectstack/spec/system`).
 *
 * ## What it does not ask for
 *
 *  - A patch the registry does not apply: of a field the target does not
 *    declare, of an option its field does not have, and of an option of a
 *    picklist-bound field, whose labels are the picklist's.
 *  - On an object this stack does not define, any text the patch does not
 *    write: the owner's field is not visible, and its text is the owner's.
 *    The same holds for a `description` patched without an `inlineHelpText`:
 *    the owner's field may author an `inlineHelpText`, and then `.help`
 *    translates that, not the description.
 *  - A `placeholder` the field did not have: no read translates a field's
 *    `placeholder`.
 *  - The extension's own `label`, `pluralLabel` and `description`. The object
 *    is served with them as written in every locale: `translateObject` leaves
 *    a text that differs from the owner's declaration out of the catalog, and
 *    `patchBundles` covers fields only. A key for one would ask a translator
 *    for a string no screen shows.
 */

import type { VisibleObjectExtension } from './object-graph.js';

type AnyRec = Record<string, unknown>;

const isRec = (value: unknown): value is AnyRec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const authored = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** One field as the extensions leave it. */
export interface ExtendedField {
  field: AnyRec;
  /**
   * The field is known only by the texts a patch writes on it (its owner is
   * not in the stack), so a text it lacks is the owner's and gets no key.
   */
  patchOnly: boolean;
}

/**
 * The fields `exts` add to or patch on one object, by name. Each entry applies
 * in fold order: its `fields` replace a field whole, then its `fieldPatches`
 * write over what stands. A field no entry touches is not listed.
 *
 * `own` is the target's own `fields` record, or `undefined` when this stack
 * does not define the target.
 */
export function extensionFieldsOf(
  exts: readonly VisibleObjectExtension[],
  own: AnyRec | undefined,
): Map<string, ExtendedField> {
  const out = new Map<string, ExtendedField>();
  for (const ext of exts) {
    for (const field of ext.fields) {
      if (typeof field.name === 'string' && field.name.length > 0) out.set(field.name, { field, patchOnly: false });
    }
    for (const [name, patch] of Object.entries(ext.fieldPatches)) {
      const ownField = own === undefined ? undefined : ownFieldOf(own, name);
      if (own !== undefined && ownField === undefined) continue;
      const standing = out.get(name);
      const field = standing?.field ?? ownField;
      if (field === undefined || standing?.patchOnly) {
        const texts = patchTexts(patch, field);
        if (texts !== undefined) out.set(name, { field: texts, patchOnly: true });
      } else {
        out.set(name, { field: patchedField(field, patch, ownField), patchOnly: false });
      }
    }
  }
  return out;
}

function ownFieldOf(own: AnyRec, name: string): AnyRec | undefined {
  const field = Object.prototype.hasOwnProperty.call(own, name) ? own[name] : undefined;
  return isRec(field) ? field : undefined;
}

/**
 * `field` with the patch's texts on it. An option patch reaches an option that
 * stands on `field` and that the owner declares (`ownField`, when visible).
 */
function patchedField(field: AnyRec, patch: AnyRec, ownField: AnyRec | undefined): AnyRec {
  const next: AnyRec = { ...field };
  for (const key of ['label', 'description', 'inlineHelpText'] as const) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  if (patch.placeholder !== undefined && authored(field.placeholder)) next.placeholder = patch.placeholder;

  const optionPatches = patch.options;
  const picklistBound = authored(field.picklist) || authored(ownField?.picklist);
  if (!isRec(optionPatches) || !Array.isArray(field.options) || picklistBound) return next;
  next.options = field.options.map((option: unknown) => {
    if (!isRec(option) || typeof option.value !== 'string') return option;
    if (ownField !== undefined && !declaresOption(ownField, option.value)) return option;
    const label = optionLabelOf(optionPatches, option.value);
    return label === undefined ? option : { ...option, label };
  });
  return next;
}

/** The texts `patch` writes that its package translates, over `earlier`'s; `undefined` for none. */
function patchTexts(patch: AnyRec, earlier: AnyRec | undefined): AnyRec | undefined {
  const next: AnyRec = { ...earlier };
  if (authored(patch.label)) next.label = patch.label;
  if (authored(patch.inlineHelpText)) next.inlineHelpText = patch.inlineHelpText;
  if (isRec(patch.options)) {
    const labels = new Map<string, unknown>();
    for (const option of Array.isArray(earlier?.options) ? earlier.options : []) labels.set(option.value, option.label);
    for (const value of Object.keys(patch.options)) {
      const label = optionLabelOf(patch.options, value);
      if (label !== undefined) labels.set(value, label);
    }
    if (labels.size > 0) next.options = [...labels].map(([value, label]) => ({ value, label }));
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function declaresOption(field: AnyRec, value: string): boolean {
  return Array.isArray(field.options) && field.options.some((option: unknown) => isRec(option) && option.value === value);
}

function optionLabelOf(optionPatches: AnyRec, value: string): string | undefined {
  const patch = Object.prototype.hasOwnProperty.call(optionPatches, value) ? optionPatches[value] : undefined;
  return isRec(patch) && authored(patch.label) ? patch.label : undefined;
}
