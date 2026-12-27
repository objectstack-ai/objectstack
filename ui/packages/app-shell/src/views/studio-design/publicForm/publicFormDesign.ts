// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio's `form` editor (objectstack#36444, ADR-0159 D9): the design half of
 * forms, as data. A form is a `form` metadata item, named `OBJECT.KEY` and
 * bound to its object by `object`, whose body sits at the top level (ADR-0159
 * ruled question 5: no `config`). A public form is one whose `sharing` opens it
 * to anonymous intake once switched on (`anonymousFormIntakeSlug`,
 * `@objectstack/spec/ui`). The editor reads and writes that item.
 *
 * This module is the designer's rules, free of React:
 *
 * - which of the object's fields a form may hold ({@link fillableFields}):
 *   none that is hidden, read-only, a system field, a formula, a roll-up or an
 *   auto-number, since nobody filling the form in could give it a value;
 * - which fields the form must keep ({@link objectRequiredFields}): a field the
 *   object requires, and fills in for nobody, cannot be removed, or no
 *   submission could be saved;
 * - the form as the designer edits it ({@link PublicFormModel}), read from the
 *   item ({@link publicFormModelOf}) and written back into it
 *   ({@link publicFormItemOf}), keeping every key the designer does not edit;
 * - the address rule ({@link addressProblem}): a slug of lowercase letters,
 *   digits and hyphens that no other form of the environment uses;
 * - which fields a form's public address never serves
 *   ({@link DesignerField.notServedPublicly}, the spec's
 *   `isPublicFormServedField`, the rule the form route strips by): the editor
 *   does not offer them on a public form, flags one already on it, and leaves
 *   it out of the preview (objectstack#39422).
 */

import { isPublicFormServedField, anonymousFormIntakeSlug, publicFormSlug } from '@objectstack/spec/browser-safe';
import { STUDIO_SYSTEM_FIELD_NAMES } from '../DataPillarHelpers.js';
import { romanizeHan } from '../../metadata-admin/romanizeHan.js';

type FormDoc = Record<string, any>;

const isDoc = (v: unknown): v is FormDoc => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A field type nobody filling a form in can give a value to. */
const COMPUTED_FIELD_TYPES: ReadonlySet<string> = new Set(['formula', 'summary', 'autonumber']);

/** One field of the object, as the designer offers it. */
export interface DesignerField {
  name: string;
  label: string;
  type: string;
  /**
   * The object requires it and nothing fills it in for a submission that
   * leaves it out: the form must keep it, and it is always required on the form.
   */
  objectRequired: boolean;
  /**
   * The form's public address never serves it (a `lookup`, `master_detail` or
   * `user` field, or a server-managed column): a visitor never sees it.
   */
  notServedPublicly: boolean;
}

/**
 * Whether a record written without the field would be refused: the object
 * requires it and gives it no value of its own (a `defaultValue`, or a choice
 * option marked `default: true`, which the write path falls back to).
 */
export function isRequiredWithoutDefault(def: Readonly<FormDoc>): boolean {
  if (def.required !== true) return false;
  if (def.defaultValue !== undefined && def.defaultValue !== null && def.defaultValue !== '') return false;
  const options = Array.isArray(def.options) ? def.options : [];
  return !options.some((o: unknown) => isDoc(o) && o.default === true);
}

/** The object's fields as `[name, definition]` pairs, from `fields` as a map or an array. */
function fieldEntries(objectDef: unknown): Array<[string, FormDoc]> {
  const fields = isDoc(objectDef) ? objectDef.fields : undefined;
  if (Array.isArray(fields)) {
    return fields.filter(isDoc).filter((f) => typeof f.name === 'string').map((f) => [f.name as string, f]);
  }
  if (isDoc(fields)) return Object.entries(fields).filter((e): e is [string, FormDoc] => isDoc(e[1]));
  return [];
}

/** Whether a field of the object can be filled in on a form. */
export function isFillableField(name: string, def: Readonly<FormDoc>): boolean {
  if (STUDIO_SYSTEM_FIELD_NAMES.has(name)) return false;
  if (def.system === true || def.hidden === true || def.readonly === true) return false;
  return !COMPUTED_FIELD_TYPES.has(text(def.type));
}

/** The object's fields a public form may hold, in the object's order. */
export function fillableFields(objectDef: unknown): DesignerField[] {
  return fieldEntries(objectDef)
    .filter(([name, def]) => isFillableField(name, def))
    .map(([name, def]) => ({
      name,
      label: text(def.label) || name,
      type: text(def.type) || 'text',
      objectRequired: isRequiredWithoutDefault(def),
      notServedPublicly: !isPublicFormServedField(name, def),
    }));
}

/** The fillable fields the object requires: every public form of it must hold them. */
export function objectRequiredFields(objectDef: unknown): string[] {
  return fillableFields(objectDef).filter((f) => f.objectRequired).map((f) => f.name);
}

/**
 * The fields a form must hold and keep required: those the object requires,
 * except, on a form with a public address (`isPublic`), one the address never
 * serves. Demanding such a field would lock a form the editor cannot save: it
 * is not offered in Add field there, and a visitor never fills it in either
 * way (objectstack#39422).
 */
export function requiredOnForm(fields: readonly DesignerField[], isPublic: boolean): Set<string> {
  return new Set(fields.filter((f) => f.objectRequired && !(isPublic && f.notServedPublicly)).map((f) => f.name));
}

/** One field on the form. */
export interface PublicFormFieldEntry {
  field: string;
  required: boolean;
}

/** One named section of the form. */
export interface PublicFormSection {
  /** The section's stable key (`name`). */
  key: string;
  label: string;
  fields: PublicFormFieldEntry[];
}

/** The form as the designer edits it. */
export interface PublicFormModel {
  /** The form's name: `<object>.<key>`. */
  name: string;
  object: string;
  title: string;
  description: string;
  /**
   * The form has a public address (`sharing.publicLink`): the designer edits
   * the address and keeps it unique. A form without one (a form an action
   * opens) has no address to edit, and its `sharing` is written back as read.
   */
  public: boolean;
  /** The address slug (`/f/<slug>`); `''` for a form with no public address. */
  slug: string;
  /**
   * The form admits anonymous visitors and has no public address, as the copy
   * of a public form (objectstack#43598): the designer offers an address, and
   * the form may be saved without one.
   */
  addressOptional: boolean;
  /** Whether the form takes submissions (`sharing.enabled`); switched in Setup, written back as read. */
  enabled: boolean;
  /** Whether it is open to visitors who do not sign in (`sharing.allowAnonymous`); written back as read. */
  allowAnonymous: boolean;
  sections: PublicFormSection[];
  /** What the person sees after submitting (`submitBehavior: { kind: 'thank-you' }`). */
  thankYouTitle: string;
  thankYouMessage: string;
}

/** The slug a `publicLink` names, or `''`. */
function slugOf(sharing: unknown): string {
  return isDoc(sharing) && typeof sharing.publicLink === 'string' ? publicFormSlug(sharing.publicLink) : '';
}

/**
 * Whether a `form` item is a public form: one whose `sharing` opens it to
 * anonymous intake once switched on (the listing rule of Setup's page, so the
 * two surfaces count the same forms).
 */
export function isPublicFormItem(item: unknown): item is FormDoc {
  if (!isDoc(item) || typeof item.name !== 'string') return false;
  const sharing = isDoc(item.sharing) ? item.sharing : {};
  return anonymousFormIntakeSlug({ ...sharing, enabled: true }) !== null;
}

/** The object a `form` item submits into: its `object`, else the part of its name before the last dot. */
export function publicFormObjectOf(item: FormDoc): string | undefined {
  if (typeof item.object === 'string' && item.object) return item.object;
  const name = text(item.name);
  const cut = name.lastIndexOf('.');
  return cut > 0 ? name.slice(0, cut) : undefined;
}

/**
 * The name a form is shown by: the served (translated) label, else the form's
 * title, else the label of the object it creates records of when the caller
 * can name it (objectstack#40303: a section's heading names a part of the
 * form, not the form), else its name without the object prefix
 * (`crm_lead.web_to_lead` → `web_to_lead`). Setup's list names forms the same
 * way.
 */
export function publicFormShownName(
  item: Readonly<FormDoc>,
  objectLabelOf?: (objectName: string) => string | undefined,
): string {
  const name = text(item.name);
  const dot = name.lastIndexOf('.');
  const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
  const object = publicFormObjectOf(item);
  return (
    pick(item.label) ??
    pick(item.title) ??
    (object && objectLabelOf ? pick(objectLabelOf(object)) : undefined) ??
    (dot >= 0 && dot < name.length - 1 ? name.slice(dot + 1) : name)
  );
}

/** A form's stored sections, the objects among them, in order. */
function storedSections(form: FormDoc): FormDoc[] {
  return (Array.isArray(form.sections) ? form.sections : []).filter(isDoc);
}

/**
 * The key of each stored section, in order: its `name`, or for a section
 * stored without one `section_<n>` by its place (never one another section
 * uses). The model and the write-back key sections by the same rule, so an
 * unnamed section is matched with what it stored.
 */
function sectionKeysOf(sections: readonly FormDoc[]): string[] {
  const named = new Set(sections.map((s) => text(s.name)).filter(Boolean));
  const used = new Set<string>();
  return sections.map((s, i) => {
    let key = text(s.name);
    if (!key || used.has(key)) {
      let n = i + 1;
      while (named.has(`section_${n}`) || used.has(`section_${n}`)) n += 1;
      key = `section_${n}`;
    }
    used.add(key);
    return key;
  });
}

/** The designer's model of a `form` item. */
export function publicFormModelOf(item: FormDoc): PublicFormModel {
  const stored = storedSections(item);
  const keys = sectionKeysOf(stored);
  const sections = stored.map((s, i) => ({
    key: keys[i],
    label: text(s.label),
    fields: (Array.isArray(s.fields) ? s.fields : [])
      .map((f: unknown) =>
        typeof f === 'string'
          ? { field: f, required: false }
          : isDoc(f) && typeof f.field === 'string'
            ? { field: f.field, required: f.required === true }
            : null,
      )
      .filter((f: PublicFormFieldEntry | null): f is PublicFormFieldEntry => f !== null),
  }));
  const thankYou = isDoc(item.submitBehavior) && item.submitBehavior.kind === 'thank-you' ? item.submitBehavior : {};
  const sharing: FormDoc = isDoc(item.sharing) ? item.sharing : {};
  const slug = slugOf(sharing);
  return {
    name: String(item.name),
    object: publicFormObjectOf(item) ?? '',
    title: text(item.title) || text(item.label),
    description: text(item.description),
    public: slug !== '',
    slug,
    addressOptional: slug === '' && sharing.allowAnonymous === true,
    enabled: sharing.enabled === true,
    allowAnonymous: sharing.allowAnonymous === true,
    sections,
    thankYouTitle: text(thankYou.title),
    thankYouMessage: text(thankYou.message),
  };
}

/**
 * A section's stored body, keeping the keys the designer does not edit.
 * `was` is the section as stored (by the same key); `fieldsWas` every field
 * entry the form stored, so a field moved to another section keeps its own
 * keys. A label the designer shows as it was (including one stored as a map
 * of translations, which it shows empty) is kept as stored.
 */
function sectionBody(section: PublicFormSection, was: FormDoc | undefined, fieldsWas: ReadonlyMap<string, FormDoc>): FormDoc {
  const body: FormDoc = { ...(was ?? {}), name: section.key, fields: section.fields.map((f) => {
    const entry: FormDoc = { ...(fieldsWas.get(f.field) ?? {}), field: f.field };
    if (f.required) entry.required = true;
    else delete entry.required;
    return entry;
  }) };
  if (was && section.label === text(was.label)) return body;
  if (section.label) body.label = section.label;
  else delete body.label;
  return body;
}

/**
 * The `form` item a model is saved as. `base` is the item as its author
 * stored it (the layered read, untranslated), or `null` for a new form: every
 * key the designer does not edit is kept as it is, and a text the designer did
 * not change (its title, description, after-submit message, a section's
 * label) is kept as stored, even one stored as a map of translations.
 *
 * What a `form` item never carries is left out: the read's `_` decorations,
 * `data` (an old-shape form served through the projection still has it; a
 * form is bound by `object`, ADR-0159 D2), and the view item's `viewKind` and
 * `config`. The switch (`sharing.enabled`) and who may fill the form in
 * (`sharing.allowAnonymous`) are written as the model read them: switching is
 * Setup's.
 */
export function publicFormItemOf(model: PublicFormModel, base: FormDoc | null): FormDoc {
  const item: FormDoc = {};
  for (const [key, value] of Object.entries(base ?? {})) {
    if (!key.startsWith('_') && !NOT_FORM_KEYS.has(key)) item[key] = value;
  }
  // What the designer read from `base`: a text equal to it was not edited.
  const read = base ? publicFormModelOf({ ...base, name: model.name }) : null;
  const stored = storedSections(item);
  const keys = sectionKeysOf(stored);
  const sectionsWas = new Map<string, FormDoc>(stored.map((s, i) => [keys[i], s]));
  const fieldsWas = new Map<string, FormDoc>();
  for (const s of stored) {
    for (const f of Array.isArray(s.fields) ? s.fields : []) {
      if (isDoc(f) && typeof f.field === 'string' && !fieldsWas.has(f.field)) fieldsWas.set(f.field, f);
    }
  }
  const titleEdited = !read || model.title !== read.title;
  if (titleEdited) {
    if (model.title) item.title = model.title;
    else delete item.title;
  }
  if (!read || model.description !== read.description) {
    if (model.description) item.description = model.description;
    else delete item.description;
  }
  item.sections = model.sections.map((s) => sectionBody(s, sectionsWas.get(s.key), fieldsWas));
  const sharingWas: FormDoc = isDoc(item.sharing) ? item.sharing : {};
  if (model.public) {
    item.sharing = {
      ...sharingWas,
      enabled: model.enabled,
      allowAnonymous: model.allowAnonymous,
      // An address the designer did not change is kept as stored.
      publicLink: read?.public && model.slug === read.slug ? sharingWas.publicLink : `/forms/${model.slug}`,
    };
  }
  if (!read || model.thankYouTitle !== read.thankYouTitle || model.thankYouMessage !== read.thankYouMessage) {
    const was = isDoc(item.submitBehavior) && item.submitBehavior.kind === 'thank-you' ? item.submitBehavior : null;
    const thankYou: FormDoc = { ...(was ?? {}), kind: 'thank-you' };
    // Each of the two texts is kept as stored unless it was edited.
    for (const [key, value, before] of [
      ['title', model.thankYouTitle, read?.thankYouTitle],
      ['message', model.thankYouMessage, read?.thankYouMessage],
    ] as const) {
      if (was && value === before) continue;
      if (value) thankYou[key] = value;
      else delete thankYou[key];
    }
    if (thankYou.title !== undefined || thankYou.message !== undefined) item.submitBehavior = thankYou;
    else if (was) delete item.submitBehavior;
  }
  item.name = model.name;
  item.object = model.object;
  if (titleEdited && model.title) item.label = model.title;
  return item;
}

/** Keys a `form` item does not carry, though the read of an old-shape form or a view item may. */
const NOT_FORM_KEYS: ReadonlySet<string> = new Set(['data', 'viewKind', 'config']);

/** The fields a model holds, in form order. */
export function fieldsOnForm(model: PublicFormModel): string[] {
  return model.sections.flatMap((s) => s.fields.map((f) => f.field));
}

/** An address slug's shape: lowercase letters, digits and single hyphens, 2 to 64 characters. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** What is wrong with an address, or `null`. */
export type AddressProblem = 'empty' | 'shape' | 'taken';

/** The form that holds an address: its item name, the name it is shown by, and its package (`null`: none). */
export interface AddressHolder {
  name: string;
  title: string;
  packageId: string | null;
}

/**
 * The name a sentence about an address clash gives the form that holds the
 * address, in business words only: its shown name. When that is also the
 * name of the form asking for the address, the holder's package is added by
 * its display name, as Studio's header names a package — `Contact us
 * (Support desk)` — read from `packageNames` (the package list, id → entry);
 * the package id stands in only when no name is read. Nothing is added when
 * the holder is in the asking form's own package, where nothing shown tells
 * the two apart. Never the holder's item name. The designer's message and
 * Setup's refusal both name the holder this way.
 */
export function addressHolderShownName(
  holder: Pick<AddressHolder, 'title' | 'packageId'>,
  asking: Pick<AddressHolder, 'title' | 'packageId'>,
  packageNames?: ReadonlyMap<string, { name?: unknown }> | null,
): string {
  if (holder.title !== asking.title || !holder.packageId || holder.packageId === asking.packageId) return holder.title;
  const name = packageNames?.get(holder.packageId)?.name;
  return `${holder.title} (${typeof name === 'string' && name.trim() ? name : holder.packageId})`;
}

/**
 * Whether `slug` can be this form's address: well formed, and used by no
 * other form of the environment (`taken`: slug → the form that holds it).
 */
export function addressProblem(slug: string, formName: string, taken: ReadonlyMap<string, AddressHolder>): AddressProblem | null {
  if (!slug) return 'empty';
  if (slug.length < 2 || slug.length > 64 || !SLUG_RE.test(slug)) return 'shape';
  const holder = taken.get(slug);
  return holder !== undefined && holder.name !== formName ? 'taken' : null;
}

/**
 * The model at the address `slug`. A form that may go without one is public
 * only while it is given one; any other keeps being public, so an address
 * taken away is {@link addressProblem}'s to refuse.
 */
export function withAddress(model: PublicFormModel, slug: string): PublicFormModel {
  return { ...model, slug, public: !model.addressOptional || slug !== '' };
}

/**
 * Every address the environment's forms use: slug → the form that holds it
 * (switched off included), with the name it is shown by and its package.
 */
export function takenAddresses(items: readonly unknown[]): Map<string, AddressHolder> {
  const taken = new Map<string, AddressHolder>();
  for (const item of items) {
    if (!isDoc(item) || typeof item.name !== 'string') continue;
    const slug = slugOf(item.sharing);
    if (!slug || taken.has(slug)) continue;
    const packageId = typeof item._packageId === 'string' && item._packageId ? item._packageId : null;
    taken.set(slug, { name: item.name, title: publicFormShownName(item), packageId });
  }
  return taken;
}

/**
 * A slug made from a title: `Demo signup` → `demo-signup`. A Chinese title
 * derives through its pinyin, as every Studio create door derives a name
 * (`维修中心` → `weixiu-zhongxin`), once the romanizer's dictionary has loaded
 * (`useHanRomanizer`); before that, or for a script with no romanization, the
 * slug is empty and the author types it.
 */
export function slugFromTitle(title: string): string {
  return romanizeHan(title)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
}

/** The name of a new form of `object` at `slug`: `<object>.<slug, underscored>`. */
export function newPublicFormName(object: string, slug: string): string {
  return `${object}.${slug.replace(/-/g, '_')}`;
}

/** A new public form of `object`: one section holding the fields the object requires. */
export function newPublicFormModel(object: string, title: string, slug: string, objectDef: unknown): PublicFormModel {
  return {
    name: newPublicFormName(object, slug),
    object,
    title,
    description: '',
    public: true,
    slug,
    addressOptional: false,
    enabled: true,
    allowAnonymous: true,
    sections: [
      {
        key: 'main',
        label: '',
        fields: [...requiredOnForm(fillableFields(objectDef), true)].map((field) => ({ field, required: true })),
      },
    ],
    thankYouTitle: '',
    thankYouMessage: '',
  };
}

// ---------------------------------------------------------------------------
// Edits. Each returns a new model, or the same model when the edit is refused.
// ---------------------------------------------------------------------------

/** Why a field cannot leave the form, or `null`. */
export function removeFieldRefusal(field: string, requiredByObject: ReadonlySet<string>): 'object-required' | null {
  return requiredByObject.has(field) ? 'object-required' : null;
}

/** `model` without `field`: refused (the same model) for a field the object requires. */
export function withoutField(model: PublicFormModel, field: string, requiredByObject: ReadonlySet<string>): PublicFormModel {
  if (removeFieldRefusal(field, requiredByObject)) return model;
  return { ...model, sections: model.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => f.field !== field) })) };
}

/** `model` with `field` added at the end of section `sectionKey` (first section when absent). */
export function withField(model: PublicFormModel, field: string, sectionKey: string | null, requiredByObject: ReadonlySet<string>): PublicFormModel {
  if (fieldsOnForm(model).includes(field)) return model;
  const sections = model.sections.length > 0 ? model.sections : [{ key: 'main', label: '', fields: [] }];
  const target = sections.find((s) => s.key === sectionKey) ?? sections[0];
  return {
    ...model,
    sections: sections.map((s) =>
      s === target ? { ...s, fields: [...s.fields, { field, required: requiredByObject.has(field) }] } : s,
    ),
  };
}

/** `model` with `field` marked required or not; a field the object requires stays required. */
export function withRequired(model: PublicFormModel, field: string, required: boolean, requiredByObject: ReadonlySet<string>): PublicFormModel {
  const value = requiredByObject.has(field) ? true : required;
  return {
    ...model,
    sections: model.sections.map((s) => ({
      ...s,
      fields: s.fields.map((f) => (f.field === field ? { ...f, required: value } : f)),
    })),
  };
}

/**
 * `model` with `field` moved to `index` of section `sectionKey` (drag and
 * drop, or the move buttons). An index past the end appends.
 */
export function withFieldMoved(model: PublicFormModel, field: string, sectionKey: string, index: number): PublicFormModel {
  let moving: PublicFormFieldEntry | undefined;
  const lifted = model.sections.map((s) => {
    const at = s.fields.findIndex((f) => f.field === field);
    if (at < 0) return s;
    moving = s.fields[at];
    return { ...s, fields: s.fields.filter((_, i) => i !== at) };
  });
  if (!moving || !lifted.some((s) => s.key === sectionKey)) return model;
  return {
    ...model,
    sections: lifted.map((s) => {
      if (s.key !== sectionKey) return s;
      const fields = [...s.fields];
      fields.splice(Math.max(0, Math.min(index, fields.length)), 0, moving!);
      return { ...s, fields };
    }),
  };
}

/** A section key not used by `model`. */
function freshSectionKey(model: PublicFormModel): string {
  const used = new Set(model.sections.map((s) => s.key));
  let n = model.sections.length + 1;
  while (used.has(`section_${n}`)) n += 1;
  return `section_${n}`;
}

/** `model` with a new, empty section named `label` at the end. */
export function withSection(model: PublicFormModel, label: string): PublicFormModel {
  return { ...model, sections: [...model.sections, { key: freshSectionKey(model), label, fields: [] }] };
}

/** `model` with section `sectionKey` renamed. */
export function withSectionLabel(model: PublicFormModel, sectionKey: string, label: string): PublicFormModel {
  return { ...model, sections: model.sections.map((s) => (s.key === sectionKey ? { ...s, label } : s)) };
}

/** `model` with section `sectionKey` moved one place up (-1) or down (+1). */
export function withSectionMoved(model: PublicFormModel, sectionKey: string, step: -1 | 1): PublicFormModel {
  const at = model.sections.findIndex((s) => s.key === sectionKey);
  const to = at + step;
  if (at < 0 || to < 0 || to >= model.sections.length) return model;
  const sections = [...model.sections];
  [sections[at], sections[to]] = [sections[to], sections[at]];
  return { ...model, sections };
}

/**
 * `model` without section `sectionKey`; its fields move to the section before
 * it (or after it, for the first), so removing a section never removes a
 * field. The last section cannot be removed.
 */
export function withoutSection(model: PublicFormModel, sectionKey: string): PublicFormModel {
  const at = model.sections.findIndex((s) => s.key === sectionKey);
  if (at < 0 || model.sections.length < 2) return model;
  const heir = at > 0 ? at - 1 : 1;
  const moved = model.sections[at].fields;
  return {
    ...model,
    sections: model.sections
      .map((s, i) => (i === heir ? { ...s, fields: at > 0 ? [...s.fields, ...moved] : [...moved, ...s.fields] } : s))
      .filter((_, i) => i !== at),
  };
}

/** The object-required fields a model is missing (a form read from elsewhere may lack one). */
export function missingRequiredFields(model: PublicFormModel, requiredByObject: ReadonlySet<string>): string[] {
  const on = new Set(fieldsOnForm(model));
  return [...requiredByObject].filter((f) => !on.has(f));
}

/**
 * The fields of `fields` a form can offer to add: those not on it yet and,
 * on a form with a public address, only those that address serves.
 */
export function offerableFields(model: PublicFormModel, fields: readonly DesignerField[]): DesignerField[] {
  const on = new Set(fieldsOnForm(model));
  return fields.filter((f) => !on.has(f.name) && !(model.public && f.notServedPublicly));
}

/**
 * The fields on a form with a public address that the address does not serve
 * (`notServed`: the names of {@link DesignerField.notServedPublicly} fields),
 * in form order. A form with no public address has none.
 */
export function fieldsNotServedOn(model: PublicFormModel, notServed: ReadonlySet<string>): string[] {
  return model.public ? fieldsOnForm(model).filter((f) => notServed.has(f)) : [];
}

/**
 * What the live preview renders: the runtime form's sections, as `ObjectForm`
 * takes them, without the fields the form's public address does not serve
 * (`notServed`), as a visitor gets it.
 */
export function previewSectionsOf(
  model: PublicFormModel,
  notServed: ReadonlySet<string> = new Set(),
): Array<{ name?: string; label?: string; fields: Array<{ field: string; required?: boolean }> }> {
  const hidden = new Set(fieldsNotServedOn(model, notServed));
  // An untitled section is drawn with no heading, as the form's own page draws
  // it: the renderer would head it with its key.
  return model.sections.map((s) => ({
    ...(s.label ? { name: s.key, label: s.label } : {}),
    fields: s.fields
      .filter((f) => !hidden.has(f.field))
      .map((f) => (f.required ? { field: f.field, required: true } : { field: f.field })),
  }));
}
