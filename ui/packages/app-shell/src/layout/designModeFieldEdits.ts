// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a field changed on a list is written as (objectstack#45521), for
 * `designModeObjectSave.ts`: an {@link ObjectFieldEdit} holds only what
 * changed, and each function here lays it over what is STORED, so every other
 * key of the field, and of each option, stays as its author wrote it.
 *
 * An option removed stays on the field's list under a condition that is never
 * met (`isOptionWithdrawn`): the records that hold it keep its name, nobody is
 * offered it, and it is no default any more. Put back, it has its own
 * condition again.
 *
 * @module
 */

import { isOptionWithdrawn, offeredOptionCondition, withdrawnOptionCondition } from '@object-ui/core';
import type { useObjectTranslation } from '@object-ui/i18n';
import type { AppMenuSaveDoors } from './designModeMenuSave.js';
import { objectChangeParts, type ObjectChange, type ObjectFieldEdit } from './designModeObjectChange.js';

type StoredBody = Record<string, unknown>;
type Edited = Readonly<Record<string, ObjectFieldEdit>>;

const isDoc = (value: unknown): value is StoredBody => !!value && typeof value === 'object' && !Array.isArray(value);
const has = (doc: unknown, key: string) => isDoc(doc) && Object.prototype.hasOwnProperty.call(doc, key);

/** `doc` with each key of `values` set, or taken off where it is `null` or `undefined`. */
function withKeys(doc: StoredBody, values: StoredBody): StoredBody {
  const next = { ...doc };
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** The field `def` as stored, with `edit` over it. */
export function withFieldEdit(def: StoredBody, edit: ObjectFieldEdit): StoredBody {
  let next = { ...def };
  if (edit.label !== undefined) next.label = edit.label;
  if (edit.description !== undefined) next = withKeys(next, { description: edit.description });
  if (edit.options) {
    const stored = new Map((Array.isArray(def.options) ? def.options : []).filter(isDoc).map((option) => [option.value, option]));
    next.options = edit.options.map(({ withdrawn, ...option }) => {
      const kept: StoredBody = { ...stored.get(option.value), ...option };
      if (withdrawn) return withKeys(kept, { default: null, visibleWhen: withdrawnOptionCondition(kept.visibleWhen) });
      // Added back under its name: offered again.
      return isOptionWithdrawn(kept) ? withKeys(kept, { visibleWhen: offeredOptionCondition(kept.visibleWhen) }) : kept;
    });
    // Left as a default, it would refuse every record created without the field.
    const gone = (value: unknown) => edit.options?.some((option) => option.withdrawn && option.value === value);
    const kept = [def.defaultValue].flat().filter((value) => !gone(value));
    if (kept.length < [def.defaultValue].flat().length) next = withKeys(next, { defaultValue: kept.length > 0 ? kept : null });
  }
  if (edit.defaultValue !== undefined) {
    // The default has two spellings, and the option's own mark is the other one.
    if (Array.isArray(next.options)) {
      next.options = next.options.map((option) => (has(option, 'default') ? withKeys(option as StoredBody, { default: null }) : option));
    }
    next = withKeys(next, { defaultValue: edit.defaultValue });
  }
  return next;
}

/** `fields` (its stored shape kept) with every edit of a field the document declares. */
export function withFieldEdits(fields: unknown, edited: Edited, gone: (name: string) => Error): unknown {
  let next = fields;
  for (const [name, edit] of Object.entries(edited)) {
    if (!edit.own) continue;
    if (Array.isArray(next)) {
      const at = next.findIndex((def) => isDoc(def) && def.name === name);
      if (at < 0) throw gone(name);
      next = next.map((def, i) => (i === at ? withFieldEdit(def as StoredBody, edit) : def));
    } else {
      if (!isDoc(next) || !has(next, name) || !isDoc(next[name])) throw gone(name);
      next = { ...next, [name]: withFieldEdit(next[name], edit) };
    }
  }
  return next;
}

/**
 * The extension's `fieldPatches` with every edit of a field the installed app
 * declares. A description taken off gives the app's own back; patches left
 * empty go, and `undefined` is answered when none is left.
 */
export function withFieldPatches(
  stored: unknown,
  edited: Edited,
  appFields: unknown,
  gone: (name: string) => Error,
): StoredBody | undefined {
  const next: StoredBody = isDoc(stored) ? { ...stored } : {};
  for (const [name, edit] of Object.entries(edited)) {
    if (edit.own) continue;
    if (!has(appFields, name) && !(Array.isArray(appFields) && appFields.some((def) => isDoc(def) && def.name === name))) throw gone(name);
    const patch = withKeys(isDoc(next[name]) ? next[name] : {}, {
      ...(edit.label !== undefined ? { label: edit.label } : {}),
      ...(edit.description !== undefined ? { description: edit.description } : {}),
    });
    if (edit.options) {
      const options: StoredBody = isDoc(patch.options) ? { ...patch.options } : {};
      for (const { value, label } of edit.options) {
        if (label !== undefined) options[value] = { ...(isDoc(options[value]) ? options[value] : {}), label };
      }
      patch.options = options;
    }
    if (Object.keys(patch).length > 0) next[name] = patch;
    else delete next[name];
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * `edited` with each name that is the field's own too, typed in the source
 * language, as `fields` was saved: where somebody else had given the field
 * another one, the author may have taken theirs (ADR-0171 D5), and readers are
 * served that one.
 */
export function namesAsSaved(edited: Edited, fields: unknown): Edited {
  const labelOf = (doc: unknown, typed: string) => (isDoc(doc) && typeof doc.label === 'string' ? doc.label : typed);
  const asSaved = (name: string, edit: ObjectFieldEdit): ObjectFieldEdit => {
    if (!edit.translation) return edit;
    const def: unknown = Array.isArray(fields) ? fields.find((field) => isDoc(field) && field.name === name) : isDoc(fields) ? fields[name] : undefined;
    const rows = isDoc(def) && Array.isArray(def.options) ? def.options.filter(isDoc) : [];
    /** The option's own label was typed with it; in another language its translation is typed alone. */
    const typedToo = (value: string) => edit.options?.some((option) => option.value === value && option.label !== undefined);
    const { label, options } = edit.translation;
    return {
      ...edit,
      translation: {
        ...edit.translation,
        ...(label !== undefined && edit.label !== undefined ? { label: labelOf(def, label) } : {}),
        ...(options && {
          options: Object.fromEntries(
            Object.entries(options).map(([value, text]) => [value, typedToo(value) ? labelOf(rows.find((row) => row.value === value), text) : text]),
          ),
        }),
      },
    };
  };
  return Object.fromEntries(Object.entries(edited).map(([name, edit]) => [name, asSaved(name, edit)]));
}

/** Whether `change` changes the object's document: anything but names typed over a translation. */
export function changesDocument(change: ObjectChange): boolean {
  if (objectChangeParts(change).some((part) => part !== 'fieldEdits')) return true;
  return Object.values(change.fieldEdits?.edited ?? {}).some((edit) =>
    edit.label !== undefined || edit.description !== undefined || edit.options !== undefined || edit.defaultValue !== undefined);
}

/** The names of fields, and of their options, in one language; `null` for one taken off. */
export type TranslatedNames = Readonly<Record<string, { readonly label?: string | null; readonly options?: Readonly<Record<string, string | null>> }>>;

/**
 * Puts names just saved into the reader's loaded translations, which are read
 * once per page: a name is only ever typed for the reader's own language. One
 * taken off is held empty, which the label lookups read as no translation.
 */
export function showTranslatedNames(
  i18n: ReturnType<typeof useObjectTranslation>['i18n'],
  objectName: string,
  names: TranslatedNames,
  language: string = i18n.language,
): void {
  // The shape `transformSpecTranslations` lays a bundle in; it keeps no empty name.
  const fields: Record<string, string> = {};
  const fieldOptions: Record<string, Record<string, string>> = {};
  for (const [field, { label, options }] of Object.entries(names)) {
    if (label !== undefined) fields[field] = label ?? '';
    if (options) fieldOptions[field] = Object.fromEntries(Object.entries(options).map(([value, name]) => [value, name ?? '']));
  }
  i18n.addResourceBundle?.(language, 'translation', { app: { fields: { [objectName]: fields }, fieldOptions: { [objectName]: fieldOptions } } }, true, true);
}

/**
 * Writes the names typed over a translation, one item per language, into the
 * package `target` answers. Sent before the object's publish: written twice, a name is
 * the same, so a save the object's write fails can be sent again whole.
 */
export async function saveFieldTranslations(
  write: { readonly objectName: string; readonly edited: Edited; readonly target: () => Promise<string> },
  texts: { readonly pendingDraft: string },
  doors: { readonly client: unknown; readonly translated?: (objectName: string, fields: TranslatedNames) => void },
): Promise<void> {
  const byLocale = new Map<string, Record<string, TranslatedNames[string]>>();
  for (const [name, { translation }] of Object.entries(write.edited)) {
    if (!translation) continue;
    const { locale, ...names } = translation;
    byLocale.set(locale, { ...byLocale.get(locale), [name]: names });
  }
  if (byLocale.size === 0) return;
  const { writeFieldTranslations } = await import('../views/metadata-admin/inspectors/fieldDisplayTranslation.js');
  const target = await write.target();
  for (const [locale, fields] of byLocale) {
    await writeFieldTranslations(
      { objectName: write.objectName, locale, fields },
      target,
      texts,
      doors as Pick<AppMenuSaveDoors, 'client'>,
    );
    doors.translated?.(write.objectName, fields);
  }
}
