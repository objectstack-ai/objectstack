// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0106 D1 · #42472] An `object_extension` metadata item as one caller is
 * served it: a caller who cannot read a field does not receive its name from an
 * `object_extension` read, as with the object document.
 *
 * An extension item names fields of more than one object. Each name is judged
 * against the caller's readable set ON THE OBJECT THE NAME BELONGS TO:
 *
 *  - the extended object (`extend`): the keys of the extension's own `fields`
 *    and of `fieldPatches`, a field placement's `field` and its `after` /
 *    `before` (members of a field group), and every position of
 *    `validations`, `indexes`, `fieldGroups`, `actionLayout` and the field
 *    definitions it carries, which the object document's own mask classifies
 *    ({@link maskDeniedFieldReferences}, `object-schema-fls-references.ts`) —
 *    the extension is projected as a partial document of the object it
 *    extends, by that one table, never a second copy of it;
 *  - the CHILD object a list names (`child` or `child.field`): a list
 *    placement's `columns` and a `relatedLists` object entry's `columns`, and a
 *    placing field group's table keys (judged by the object mask's own
 *    `scrubPlacedTableKeys`, over the related readable sets).
 *
 * ## Fail closed
 *
 * Unlike the object document's own D6 tier 2 (an undetermined posture serves
 * the definition unmasked), an extension item is not the definition a reader
 * needs to render a record: every name of the extended object is withheld
 * when the caller's readable set there is undetermined, and a child's columns
 * are withheld when its set is undetermined or was never related. A name of
 * the extended object is withheld unless it is in the readable set: a
 * name-only position (a field key, a placement's field or anchor, a column) is
 * judged by membership, never by a guess about which names exist.
 *
 * ## Who is projected
 *
 * The posture is the object mask's ({@link resolveObjectSchemaMaskPosture},
 * asked about `extend`), field half only ({@link objectSchemaFieldPosture}): a
 * `passthrough` caller — D4-exempt, no security service, the mask switched
 * off — is served the item as stored, by reference. Relate it first
 * ({@link relateObjectExtensionMaskPosture}): only the fetched item says which
 * child objects it reads.
 *
 * Pure and non-mutating: every changed branch is a fresh object, every
 * unchanged branch the same reference.
 */

import {
    objectFieldVisibilityFingerprint,
    objectSchemaFieldPosture,
    type ObjectSchemaFieldPosture,
    type ObjectSchemaMaskPosture,
} from './object-schema-fls.js';
import { maskDeniedFieldReferences, objectOverrideReads } from './object-schema-fls-references.js';

type Rec = Record<string, unknown>;

/** Readable field sets on other objects, by object name; `undefined` = undetermined. */
type Related = ReadonlyMap<string, ReadonlySet<string> | undefined>;

const isRecord = (value: unknown): value is Rec =>
    !!value && typeof value === 'object' && !Array.isArray(value);

/** The keys of an extension the object document's reference table judges, as a partial object document. */
const OBJECT_DOCUMENT_KEYS = ['label', 'pluralLabel', 'description', 'validations', 'indexes', 'fieldGroups', 'actionLayout'] as const;

/** The child object a list name places (`child` or `child.field`), or `undefined`. */
function listChild(list: unknown): string | undefined {
    if (typeof list !== 'string' || list.length === 0) return undefined;
    return list.split('.', 1)[0]!;
}

/** Root segment of a column name (`account.name` → `account`), as the object mask reads a placed column. */
const columnRoot = (name: string): string => name.split('.', 1)[0]!;

/** The extension's `extend`, or `undefined` when it names none. */
function extendedObjectOf(extension: Rec): string | undefined {
    return typeof extension.extend === 'string' && extension.extend !== '' ? extension.extend : undefined;
}

/** Every `{ list, columns }` an extension carries: its list placements and its `relatedLists` object entries. */
function listColumnEntries(extension: Rec): Rec[] {
    const out: Rec[] = [];
    for (const key of ['place', 'relatedLists'] as const) {
        const entries = extension[key];
        if (!Array.isArray(entries)) continue;
        for (const entry of entries) {
            if (isRecord(entry) && typeof entry.list === 'string' && entry.columns !== undefined) out.push(entry);
        }
    }
    return out;
}

/** The field groups an extension carries: its own `fieldGroups`, and each group placement's group. */
function carriedGroups(extension: Rec): Rec[] {
    const out: Rec[] = [];
    if (Array.isArray(extension.fieldGroups)) out.push(...extension.fieldGroups.filter(isRecord));
    if (Array.isArray(extension.place)) {
        for (const entry of extension.place) if (isRecord(entry) && isRecord(entry.group)) out.push(entry.group);
    }
    return out;
}

/**
 * Every `(object, field)` the extension reads on an object other than the one
 * it extends: each placing field group's table keys on the child it places
 * (`objectOverrideReads`, the object mask's own reading), and each list's
 * `columns` on the list's child. Duplicates kept, in document order.
 */
export function objectExtensionChildReads(extension: unknown): Array<{ object: string; field: string }> {
    if (!isRecord(extension)) return [];
    const extend = extendedObjectOf(extension);
    const reads = objectOverrideReads({ ...(extend ? { name: extend } : {}), fieldGroups: carriedGroups(extension) });
    for (const entry of listColumnEntries(extension)) {
        const child = listChild(entry.list);
        if (child === undefined || child === extend || !Array.isArray(entry.columns)) continue;
        for (const column of entry.columns) if (typeof column === 'string') reads.push({ object: child, field: columnRoot(column) });
    }
    return reads;
}

/**
 * Complete a posture resolved for `extend` for the extension items it is
 * about to project: the caller's readable fields on every child object they
 * read ({@link objectExtensionChildReads}), asked through the posture's own
 * `relate` — the twin of `relateObjectSchemaMaskPosture`. Any posture whose
 * field half is not `project`, and items reading no child, come back as given
 * (same reference). Never throws: a child it cannot resolve is related as
 * `undefined`, which withholds what reads it.
 */
export async function relateObjectExtensionMaskPosture(
    posture: ObjectSchemaMaskPosture,
    ...extensions: unknown[]
): Promise<ObjectSchemaMaskPosture> {
    const fields = objectSchemaFieldPosture(posture);
    if (fields.kind !== 'project') return posture;
    const targets = new Set<string>();
    for (const extension of extensions) {
        for (const read of objectExtensionChildReads(extension)) {
            if (!fields.related?.has(read.object)) targets.add(read.object);
        }
    }
    if (targets.size === 0) return posture;
    const related = new Map(fields.related ?? []);
    for (const object of targets) related.set(object, fields.relate ? await fields.relate(object) : undefined);
    const relatedFields: ObjectSchemaFieldPosture = { ...fields, related };
    return posture.kind === 'hidden' ? { kind: 'hidden', fields: relatedFields } : relatedFields;
}

/** The result of projecting one extension item. */
export interface ObjectExtensionMaskResult<T> {
    /** The item to serve. Same reference when nothing was withheld. */
    document: T;
    /**
     * A stable hash of what was withheld (`objectFieldVisibilityFingerprint`):
     * the extended object's unreadable names, and each child read withheld as
     * `object.field`. `''` when the item is served unchanged, so an
     * unrestricted caller's validator is the stored one.
     */
    fingerprint: string;
}

/** A list of names, filtered by `keep`; `undefined` (drop the key) when the list empties or is not a list. */
function keptNames(value: unknown, keep: (name: string) => boolean): unknown[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const kept = value.filter((name) => typeof name === 'string' && keep(name));
    if (kept.length === value.length) return value;
    return kept.length === 0 ? undefined : kept;
}

/** `entry` with its `columns` judged by `readable`; the key is deleted when none is left. */
function withJudgedColumns(entry: Rec, readable: (field: string) => boolean): Rec {
    if (entry.columns === undefined) return entry;
    const kept = keptNames(entry.columns, (column) => readable(columnRoot(column)));
    if (kept === entry.columns) return entry;
    const { columns: _columns, ...rest } = entry;
    return kept === undefined ? rest : { ...rest, columns: kept };
}

/** `entry` without the keys in `drop`; same reference when it carries none. */
function without(entry: Rec, drop: readonly string[]): Rec {
    if (!drop.some((key) => Object.prototype.hasOwnProperty.call(entry, key))) return entry;
    const out: Rec = {};
    for (const [key, value] of Object.entries(entry)) if (!drop.includes(key)) out[key] = value;
    return out;
}

/** A field-keyed map with only the readable keys, each definition scrubbed by the object document's field table. */
function projectFieldMap(
    value: unknown,
    extend: string | undefined,
    readable: (field: string) => boolean,
    denied: ReadonlySet<string>,
    related: Related,
): unknown {
    if (!isRecord(value)) return value;
    const kept: Rec = {};
    let dropped = false;
    for (const [name, def] of Object.entries(value)) {
        if (readable(name)) kept[name] = def;
        else dropped = true;
    }
    const scrubbed = maskDeniedFieldReferences({ ...(extend ? { name: extend } : {}), fields: kept }, denied, related).fields;
    if (!dropped && isRecord(scrubbed) && Object.entries(scrubbed).every(([name, def]) => value[name] === def)) return value;
    return scrubbed;
}

/**
 * [ADR-0106 D1 · #42472] Project one `object_extension` item for the caller
 * whose posture on the extended object is `posture` (related by
 * {@link relateObjectExtensionMaskPosture}). `extendedFields` is every field
 * the extended object declares (its served definition's `fields` keys), so a
 * name of it read inside an expression or a rule is recognised; the
 * extension's own names are added to it here.
 *
 * Total, like `applyObjectSchemaMask`: any input may be handed to it; a value
 * that is not a record carrying `extend` is returned by reference.
 */
export function applyObjectExtensionMask<T>(
    extension: T,
    posture: ObjectSchemaMaskPosture,
    extendedFields?: Iterable<string>,
): ObjectExtensionMaskResult<T> {
    const unchanged: ObjectExtensionMaskResult<T> = { document: extension, fingerprint: '' };
    const fields = objectSchemaFieldPosture(posture);
    if (fields.kind === 'passthrough') return unchanged;
    if (!isRecord(extension)) return unchanged;
    const extend = extendedObjectOf(extension);
    if (extend === undefined) return unchanged;

    // An undetermined posture on the extended object reads nothing there, and
    // relates no child: every name is withheld (fail closed).
    const readableHere: ReadonlySet<string> = fields.kind === 'project' ? fields.readable : new Set<string>();
    const related: Related = fields.kind === 'project' ? fields.related ?? new Map() : new Map();
    const readable = (field: string): boolean => readableHere.has(field);
    const readableOn = (child: string | undefined): ((field: string) => boolean) => {
        if (child === undefined) return () => false;
        if (child === extend) return readable;
        const set = related.get(child);
        return (field) => set?.has(field) === true;
    };

    // The names of the extended object this caller may not read: every field
    // it declares, every field the extension adds or patches, and every name a
    // field placement uses, outside the readable set.
    const universe = new Set<string>(extendedFields ?? []);
    for (const key of ['fields', 'fieldPatches'] as const) {
        if (isRecord(extension[key])) for (const name of Object.keys(extension[key] as Rec)) universe.add(name);
    }
    if (Array.isArray(extension.place)) {
        for (const entry of extension.place) {
            if (!isRecord(entry) || typeof entry.field !== 'string') continue;
            for (const key of ['field', 'after', 'before'] as const) if (typeof entry[key] === 'string') universe.add(entry[key] as string);
        }
    }
    const denied = new Set([...universe].filter((name) => !readable(name)));

    const out: Rec = {};
    let changed = false;
    const set = (key: string, next: unknown): void => {
        if (next !== extension[key]) changed = true;
        if (next !== undefined) out[key] = next;
    };

    // The keys the object document's reference table judges, as a partial
    // document of the extended object.
    const partial: Rec = { name: extend };
    for (const key of OBJECT_DOCUMENT_KEYS) if (extension[key] !== undefined) partial[key] = extension[key];
    const scrubbedPartial = maskDeniedFieldReferences(partial, denied, related);

    for (const [key, value] of Object.entries(extension)) {
        if ((OBJECT_DOCUMENT_KEYS as readonly string[]).includes(key)) {
            set(key, scrubbedPartial[key]);
        } else if (key === 'fields' || key === 'fieldPatches') {
            set(key, projectFieldMap(value, extend, readable, denied, related));
        } else if (key === 'place') {
            set(key, projectPlacements(value, extend, readable, readableOn, denied, related));
        } else if (key === 'relatedLists') {
            set(key, Array.isArray(value)
                ? mapKept(value, (entry) => (isRecord(entry) ? withJudgedColumns(entry, readableOn(listChild(entry.list))) : entry))
                : value);
        } else {
            out[key] = value;
        }
    }
    if (!changed) return unchanged;

    const withheldReads = objectExtensionChildReads(extension)
        .filter((read) => !readableOn(read.object)(read.field))
        .map((read) => `${read.object}.${read.field}`);
    const extendedColumnsWithheld = listColumnEntries(extension)
        .filter((entry) => listChild(entry.list) === extend && Array.isArray(entry.columns))
        .flatMap((entry) => (entry.columns as unknown[]).filter((c): c is string => typeof c === 'string'))
        .map(columnRoot)
        .filter((field) => !readable(field));
    return {
        document: out as T,
        fingerprint: objectFieldVisibilityFingerprint([...new Set([...denied, ...extendedColumnsWithheld, ...withheldReads])]),
    };
}

/** `list` with each entry mapped; an `undefined` answer drops the entry. Same reference when nothing changed. */
function mapKept(list: readonly unknown[], map: (entry: unknown) => unknown): unknown[] {
    let changed = false;
    const out: unknown[] = [];
    for (const entry of list) {
        const next = map(entry);
        if (next !== entry) changed = true;
        if (next !== undefined) out.push(next);
    }
    return changed ? out : (list as unknown[]);
}

/**
 * The `place` entries as the caller is served them:
 *
 *  - a field placement goes when its `field` is not readable on the extended
 *    object; an `after` / `before` member it cannot read is deleted, which
 *    leaves the field at the end of its group;
 *  - a group placement's group is projected by the object document's
 *    `fieldGroups` rule (its `fields` filtered, its placed table keys judged
 *    on the child it places);
 *  - a list placement keeps its list and anchors (tab names, as the object
 *    document keeps its `relatedLists` entries), and its `columns` are judged
 *    on the list's child.
 *
 * `undefined` (the key is deleted) when no entry is left.
 */
function projectPlacements(
    value: unknown,
    extend: string,
    readable: (field: string) => boolean,
    readableOn: (child: string | undefined) => (field: string) => boolean,
    denied: ReadonlySet<string>,
    related: Related,
): unknown {
    if (!Array.isArray(value)) return value;
    const kept = mapKept(value, (entry) => {
        if (!isRecord(entry)) return entry;
        if (typeof entry.field === 'string') {
            if (!readable(entry.field)) return undefined;
            return without(entry, (['after', 'before'] as const).filter((key) => typeof entry[key] === 'string' && !readable(entry[key] as string)));
        }
        if (isRecord(entry.group)) {
            const groups = maskDeniedFieldReferences({ name: extend, fieldGroups: [entry.group] }, denied, related).fieldGroups;
            const group = Array.isArray(groups) ? groups[0] : undefined;
            if (!isRecord(group)) return undefined;
            return group === entry.group ? entry : { ...entry, group };
        }
        if (typeof entry.list === 'string') return withJudgedColumns(entry, readableOn(listChild(entry.list)));
        return entry;
    });
    return kept.length === 0 && value.length > 0 ? undefined : kept;
}
