// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the form that edits a field on its list starts from and what it stages
 * (objectstack#45521): the field as its document stores it, read once when the
 * form opens, and the difference between that and the form
 * (`ObjectFieldEdit`). The form is `./ListEditFieldForm.tsx`.
 *
 * A name typed over a translation, even one that reads as the field does, is
 * that language's alone (objectstack#39470): its readers would otherwise keep
 * seeing the translation. One name translated decides it for the field and all
 * its options. So is one typed for an installed app's field in a language the
 * deployment does not write in. Any other is the field's own.
 *
 * In the source language the field's own name and its translation are one text
 * (objectstack#47973): a name typed there over a translation changes both, and
 * one that has none is the field's own alone.
 */

import { isOptionWithdrawn } from '@object-ui/core';
import type { DataSource } from '@object-ui/types';
import type { ObjectFieldEdit, ObjectFieldOptionEdit } from '../layout/designModeObjectChange.js';
import type { ObjectChangeSaveDoors } from '../layout/designModeObjectSave.js';
import { authoredPublished, type AuthoredLayers } from './metadata-admin/authoredObjectBuffer.js';
import { readFields } from './metadata-admin/previews/object-fields-io.js';
import { OBJECT_EXTENSION_TYPE, objectExtensionBodyOf } from './studio-design/customizeOverride.js';
import { listedCustomizationPairOf } from './studio-design/packages-io.js';
import { fetchListedPackageSummaries } from './studio-design/packageSummaryRead.js';

export type FieldDef = Readonly<Record<string, unknown>>;

/**
 * Where a field is declared, with its definition there: in the document the
 * edit is written to (`own`), or in the installed app, whose field the
 * customization may only re-word. `null` for a field another package brings.
 */
export interface FieldHome {
    readonly own: boolean;
    readonly def: FieldDef;
}

const isDoc = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const fieldOf = (fields: unknown, name: string) => readFields(fields).entries.find((entry) => entry.name === name)?.def;

/** Reads the field `name` where a save of it is written. */
export async function readFieldHome(
    { objectName, packageId, name }: { objectName: string; packageId: string; name: string },
    client: Pick<ObjectChangeSaveDoors['client'], 'get' | 'layered'>,
): Promise<FieldHome | null> {
    const manifests = await fetchListedPackageSummaries();
    const object = authoredPublished('object', (await client.layered('object', objectName, { packageId })) as AuthoredLayers | null);
    const declared = fieldOf(object.fields, name);
    if (manifests.get(packageId)?.writable) return declared ? { own: true, def: declared } : null;
    const pair = listedCustomizationPairOf(manifests, packageId);
    const extension = pair ? objectExtensionBodyOf(await client.get(OBJECT_EXTENSION_TYPE, objectName, { packageId: pair }), objectName) : null;
    const added = fieldOf(extension?.fields, name);
    if (added) return { own: true, def: added };
    if (!declared) return null;
    const patch = isDoc(extension?.fieldPatches) && isDoc(extension.fieldPatches[name]) ? extension.fieldPatches[name] : {};
    const { options, ...texts } = patch;
    return {
        own: false,
        def: {
            ...declared,
            ...texts,
            ...(isDoc(options) && Array.isArray(declared.options)
                ? { options: declared.options.map((option) => (isDoc(option) && isDoc(options[String(option.value)]) ? { ...option, ...(options[String(option.value)] as object) } : option)) }
                : {}),
        },
    };
}

/** The controls a default may be set with here. Any other type's is set in the object's settings. */
export type DefaultControl = 'option' | 'boolean' | 'text' | 'number';
const DEFAULT_CONTROLS: Readonly<Record<string, DefaultControl>> = {
    select: 'option', radio: 'option', boolean: 'boolean', toggle: 'boolean',
    text: 'text', textarea: 'text', email: 'text', phone: 'text', url: 'text',
    number: 'number', currency: 'number',
};

/** One option as the form starts from it: its name as readers see it, and as the field stores it. */
export interface StoredOption {
    readonly value: string;
    readonly shown: string;
    readonly stored: string;
    readonly color: string;
    /** Readers see a translation of its name. */
    readonly translated: boolean;
    /** Removed earlier (`isOptionWithdrawn`): the form does not show it. */
    readonly withdrawn: boolean;
}

/** The field as the form starts from it. */
export interface FieldBaseline {
    readonly own: boolean;
    readonly type: string;
    readonly shown: string;
    readonly description: string;
    /** `null` when the field has no options of its own. */
    readonly options: readonly StoredOption[] | null;
    /** The options come from a list other fields share. */
    readonly sharedOptions: boolean;
    readonly defaultControl: DefaultControl | null;
    readonly defaultValue: string | number | boolean | null;
    /** The language names are typed for, when they are not the field's own text. */
    readonly translatedTo: string | null;
    /** That language is the one the field's own text is in: a name typed over a translation is the field's own too. */
    readonly source: boolean;
    /** Readers see a translation of the field's name. */
    readonly translated: boolean;
}

/** The names on screen, a translation first, else the fallback. */
export interface ShownNames {
    readonly field: (fallback: string) => string;
    readonly option: (value: string, fallback: string) => string;
}

export function fieldBaseline(
    { own, def }: FieldHome,
    name: string,
    shown: ShownNames,
    language: { readonly locale: string; readonly source: boolean } | null,
): FieldBaseline {
    const type = String(def.type ?? '');
    const label = typeof def.label === 'string' && def.label ? def.label : name;
    const sharedOptions = typeof def.picklist === 'string' && def.picklist !== '';
    const listed = Array.isArray(def.options) ? def.options.filter(isDoc) : [];
    const options = listed.map((option) => {
        const value = String(option.value);
        const stored = typeof option.label === 'string' && option.label ? option.label : value;
        return { value, stored, shown: shown.option(value, stored), color: typeof option.color === 'string' ? option.color : '', translated: shown.option(value, '') !== '', withdrawn: isOptionWithdrawn(option) };
    });
    const translated = shown.field('') !== '';
    const anyTranslated = translated || options.some((option) => option.translated);
    const control = own && def.multiple !== true && !sharedOptions ? DEFAULT_CONTROLS[type] ?? null : null;
    const literal = def.defaultValue ?? listed.find((option) => option.default === true)?.value ?? null;
    // Any other default (a computed one, an option the list lacks) is left to the object's settings.
    const settable = literal === null
        || (control === 'option' ? options.some(({ value, withdrawn }) => value === literal && !withdrawn) : typeof literal === (control === 'text' ? 'string' : control));
    return {
        own,
        type,
        shown: shown.field(label),
        description: typeof def.description === 'string' ? def.description : '',
        options: options.length > 0 && !sharedOptions ? options : null,
        sharedOptions,
        defaultControl: settable ? control : null,
        defaultValue: settable ? (literal as FieldBaseline['defaultValue']) : null,
        translatedTo: language && ((!own && !language.source) || anyTranslated) ? language.locale : null,
        source: own && !!language?.source,
        translated,
    };
}

/** One option in the form: the value it is stored by, its name and its colour. */
export interface FormOption {
    readonly value: string;
    readonly label: string;
    readonly color: string;
}

/** The form's state, as far as it is written. */
export interface FieldForm {
    readonly label: string;
    readonly description: string;
    /** The options offered, in order. */
    readonly options: readonly FormOption[];
    readonly defaultValue: FieldBaseline['defaultValue'];
}

/** The form as it opens: the field, with what is already staged for it. */
export function openFieldForm(base: FieldBaseline, staged: ObjectFieldEdit | undefined): FieldForm {
    const optionOf = (value: string, edit?: ObjectFieldOptionEdit): FormOption => {
        const held = base.options?.find((option) => option.value === value);
        return {
            value,
            label: staged?.translation?.options?.[value] ?? edit?.label ?? held?.shown ?? value,
            color: edit?.color ?? held?.color ?? '',
        };
    };
    const edits = staged?.options;
    return {
        label: staged?.translation?.label ?? staged?.label ?? base.shown,
        description: staged?.description === undefined ? base.description : staged.description ?? '',
        options: base.own && edits
            ? edits.filter((edit) => !edit.withdrawn).map((edit) => optionOf(edit.value, edit))
            : (base.options ?? []).filter((option) => !option.withdrawn).map(({ value }) => optionOf(value, edits?.find((edit) => edit.value === value))),
        defaultValue: staged?.defaultValue === undefined ? base.defaultValue : staged.defaultValue,
    };
}

/**
 * What `form` changes about the field, or `null` when nothing. An option it
 * removed is withdrawn, counted or not (a record in the recycle bin is in no
 * count); a field `unsaved` yet drops it.
 */
export function fieldEdit(base: FieldBaseline, form: FieldForm, unsaved = false): ObjectFieldEdit | null {
    const label = form.label.trim();
    const description = form.description.trim();
    const isOwn = !base.translatedTo || base.source;
    const isTranslation = (translated: boolean) => !!base.translatedTo && (!base.source || translated);
    const stored = new Map((base.options ?? []).map((option) => [option.value, option]));
    const translatedOptions: Record<string, string> = {};
    const options = form.options.map(({ value, label: typed, color }): ObjectFieldOptionEdit => {
        const name = typed.trim();
        const was = stored.get(value);
        if (!was) return { value, label: name, color };
        const renamed = name !== was.shown;
        if (renamed && isTranslation(was.translated)) translatedOptions[value] = name;
        return {
            value,
            ...(renamed && isOwn ? { label: name } : {}),
            ...(color !== was.color ? { color } : {}),
        };
    });
    const offered = (base.options ?? []).filter((option) => !option.withdrawn);
    const listChanged = options.length !== offered.length
        || options.some((option, index) => option.value !== offered[index].value || option.label !== undefined || option.color !== undefined);
    const withdrawn = (base.options ?? [])
        .filter((option) => !form.options.some(({ value }) => value === option.value) && !unsaved)
        .map(({ value }): ObjectFieldOptionEdit => ({ value, withdrawn: true }));
    const renamed = label !== base.shown;
    const nameTranslated = renamed && isTranslation(base.translated);
    const translation = base.translatedTo && (nameTranslated || Object.keys(translatedOptions).length > 0)
        ? {
            locale: base.translatedTo,
            ...(nameTranslated ? { label } : {}),
            ...(Object.keys(translatedOptions).length > 0 ? { options: translatedOptions } : {}),
        }
        : undefined;
    const edit: ObjectFieldEdit = {
        shown: label,
        own: base.own,
        ...(renamed && isOwn ? { label } : {}),
        ...(description !== base.description.trim() ? { description: description || null } : {}),
        ...(listChanged ? { options: base.own ? [...options, ...withdrawn] : options.filter((option) => option.label !== undefined) } : {}),
        ...(base.defaultControl && form.defaultValue !== base.defaultValue ? { defaultValue: form.defaultValue } : {}),
        ...(translation ? { translation } : {}),
    };
    return Object.keys(edit).length > 2 ? edit : null;
}

/**
 * How many records use each option of `field`, by stored value: one grouped
 * count over the whole object. `null` when it is not every group's count.
 */
export async function countOptionUses(dataSource: DataSource, objectName: string, field: string): Promise<ReadonlyMap<string, number> | null> {
    if (typeof dataSource.queryGroupHeaders !== 'function') return null;
    const answer: unknown = await dataSource.queryGroupHeaders(objectName, {
        groupBy: [field],
        aggregations: [{ function: 'count', alias: 'uses' }],
    } as Parameters<NonNullable<DataSource['queryGroupHeaders']>>[1]);
    if (!Array.isArray(answer) || (answer as { hasMore?: unknown }).hasMore === true) return null;
    const counts = new Map<string, number>();
    for (const row of answer as Array<Record<string, unknown>>) {
        const count = Number(row?.uses);
        if (!Number.isInteger(count)) return null;
        for (const value of valuesOf(row[field])) counts.set(value, (counts.get(value) ?? 0) + count);
    }
    return counts;
}

/** The option values one stored value holds: a multiple choice is grouped by its whole list, which a driver may answer as text. */
function valuesOf(stored: unknown): string[] {
    if (stored === null || stored === undefined || stored === '') return [];
    if (Array.isArray(stored)) return stored.map(String);
    if (typeof stored === 'string' && stored.startsWith('[')) {
        try {
            const parsed: unknown = JSON.parse(stored);
            if (Array.isArray(parsed)) return parsed.map(String);
        } catch {
            // A value that only starts with a bracket.
        }
    }
    return [String(stored)];
}
