// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `mapping` artifact's `fieldMapping` pipeline, applied to parsed rows,
 * and the pre-row refusal of a target that is no field of the object. Moved
 * here unchanged from `@objectstack/rest` (`import-mapping.ts`), which keeps
 * the by-name resolution of the manual import door (`resolveNamedMapping`,
 * with its `sourceFormat` gate) and re-exports every name below. Both the
 * import door and the connector sync executor apply a mapping through these
 * two functions, so a pulled record and an uploaded row are projected alike.
 */

import {
    IMPORT_REQUIRED_HEADER_MARK,
    importMappingEntryTargets,
    indexImportMappingTargets,
    judgeImportMappingTarget,
    REFERENCE_VALUE_TYPES,
    unknownImportMappingTargets,
    type ImportMappingTargetHead,
    type UnknownImportMappingTarget,
} from '@objectstack/spec/data';
import { defineOwnColumn, isBlank } from './import-coerce.js';

export interface MappingArtifactLike {
    name: string;
    targetObject: string;
    sourceFormat?: 'csv' | 'json' | 'xml' | 'sql';
    fieldMapping: Array<{
        source: string | string[];
        target: string | string[];
        transform?: 'none' | 'constant' | 'lookup' | 'split' | 'join' | 'javascript' | 'map' | ImportTextTransform;
        params?: {
            value?: unknown;
            valueMap?: Record<string, unknown>;
            separator?: string;
        } & Record<string, unknown>;
    }>;
    mode?: 'insert' | 'update' | 'upsert';
    upsertKey?: string[];
    /** The fields of `upsertKey` a row may leave blank (#44912). */
    blankKeyFields?: string[];
    /** The lines a document of this mapping brings (#44963, `runDocumentImport`). */
    children?: Array<{
        targetObject: string;
        relationshipField?: string;
        fieldMapping: MappingArtifactLike['fieldMapping'];
        absentLines?: 'delete';
    }>;
}

export type MappingFailure = { ok: false; status: number; code: string; error: string };

/**
 * The text transforms both import mapping doors declare, in ONE implementation:
 * a saved mapping's `fieldMapping[].transform` (spec `TransformType`, applied
 * by {@link applyMappingToRows}) and an inline request entry's `transform`
 * (`FieldMappingEntry`, applied by the import door in `@objectstack/rest`).
 * Each rewrites a string cell; the caller never hands it a blank cell (what
 * cell coercion calls blank: absent, empty, whitespace or one of the request's
 * `nullValues`), since a case transform would rewrite a `nullValues` sentinel,
 * matched exactly, out of being one. Both doors apply it before the rows reach
 * the upsert-key match, so a key the object stores lower-cased matches a cell
 * typed in any letter case once the mapping declares `lowercase`.
 */
export const IMPORT_TEXT_TRANSFORMS = {
    trim: (s: string): string => s.trim(),
    uppercase: (s: string): string => s.toUpperCase(),
    lowercase: (s: string): string => s.toLowerCase(),
} as const;
export type ImportTextTransform = keyof typeof IMPORT_TEXT_TRANSFORMS;

/**
 * [#20150] Refuse a mapping whose `fieldMapping` names a target that is no
 * field of the object — BEFORE any row, so the dry run and the commit give the
 * same answer.
 *
 * Without this the two paths disagreed: the dry run asked the engine's
 * `validateData` for each row's verdict, which never judges the row's KEYS, so
 * it answered `ok`; the commit reached the engine's write door, which does,
 * and failed every row with `INVALID_FIELD`. A preview that promises the write
 * breaks the #4633 contract (the dry run predicts the write).
 *
 * The verdict is `unknownImportMappingTargets` from `@objectstack/spec/data`,
 * the ONE place that decides what a target may name; `os validate` asks the
 * same function at author time, so the two cannot drift. It has no opinion on
 * an object whose field map is unreadable or empty, and returns nothing there,
 * so this refuses nothing the write would have accepted.
 *
 * [#20149] A declared part of a compound field (`mailing_address.street`) is
 * a target, and {@link applyMappingToRows} assembles it. What stays refused
 * here, each naming the parts that ARE legal: a part the field's value does
 * not declare, a dotted path on a field that has no parts (never a lookup
 * traversal), and a part of a field the same mapping also writes whole, since
 * one row carries one value for the field.
 *
 * The refusal carries the code the commit's per-row refusal already carries
 * (`INVALID_FIELD`, 400) and opens with the same sentence, so a caller reading
 * either path reads one answer.
 *
 * @param objectSchema The target object's definition as the import door
 *   resolved it (`undefined` when it could not; then nothing is judged).
 */
export function refuseUnknownMappingTargets(
    artifact: MappingArtifactLike,
    objectName: string,
    objectSchema: unknown,
): MappingFailure | undefined {
    const misses = unknownImportMappingTargets(artifact.fieldMapping, objectSchema);
    if (misses.length === 0) return undefined;
    const unknown = misses.filter((m) => m.reason === 'unknown');
    const collides = misses.filter((m) => m.reason === 'collides');
    const refusedBeforeAnyRow = 'the import is refused before any row, on the dry run and the commit alike';
    const sentences: string[] = [];
    if (unknown.length > 0) {
        const listed = unknown.map((m) => `${m.path} "${m.target}"${describeHead(m.head)}`).join(', ');
        sentences.push(
            `Unknown field '${unknown[0].target}' on object '${objectName}': mapping "${artifact.name}" `
            + `names ${unknown.length === 1 ? 'a target' : `${unknown.length} targets`} that ${unknown.length === 1 ? 'is' : 'are'} `
            + `no field of the object (${listed}). Every row would be refused on write, so ${refusedBeforeAnyRow}.`,
        );
    }
    if (collides.length > 0) {
        sentences.push(
            `Mapping "${artifact.name}" writes a compound field both whole and by part (${collides.map(describeCollision).join(', ')}): `
            + `one row carries one value for a field, so the two collide${unknown.length > 0 ? '' : `, and ${refusedBeforeAnyRow}`}. `
            + 'Map the field whole or by its parts, not both.',
        );
    }
    // Every refusal, a collision included, ends by listing the legal parts
    // (ruling on #20149, item 3: the refusal names the field and lists them).
    sentences.push(`Point each target at a field the object declares${partsHint(objectSchema)}.`);
    return { ok: false, status: 400, code: 'INVALID_FIELD', error: sentences.join(' ') };
}

/** Why a dotted target is not one, from what its head names (#20149). */
function describeHead(head: ImportMappingTargetHead | undefined): string {
    if (!head || !head.field) return '';
    if (head.parts) {
        return ` (the ${head.type ?? 'compound'} field "${head.name}" declares the parts ${head.parts.join(', ')})`;
    }
    const what = head.type ? `the ${head.type} field "${head.name}"` : `"${head.name}"`;
    if (head.type && REFERENCE_VALUE_TYPES.has(head.type)) {
        return ` (${what} has no parts: a dotted target never traverses a reference, so map the column to `
            + `"${head.name}" with transform "lookup")`;
    }
    return ` (${what} has no parts)`;
}

function describeCollision(m: UnknownImportMappingTarget): string {
    return `${m.path} "${m.target}", with the whole field at ${m.wholeAt}`;
}

/** The compound fields of the object and their parts, for the prescription (#20149). */
function partsHint(objectSchema: unknown): string {
    const index = indexImportMappingTargets(objectSchema);
    if (!index || index.parts.size === 0) return '';
    const listed = [...index.parts].map(([field, parts]) => `${field}: ${parts.join(', ')}`).join('; ');
    return `, or at a declared part of a compound field as field.part (${listed})`;
}

const first = (v: string | string[]): string => (Array.isArray(v) ? v[0] : v);

/**
 * Every source name ONE `fieldMapping[]` entry reads, as
 * {@link applyMappingToRows} reads it: `join` reads each name it lists,
 * `constant` reads none, and every other transform reads the first. A name is
 * one literal key of the row, never a path into it.
 */
export function importMappingEntrySources(entry: MappingArtifactLike['fieldMapping'][number]): string[] {
    if (entry.transform === 'constant') return [];
    if (entry.transform !== 'join') return [first(entry.source)];
    return Array.isArray(entry.source) ? entry.source : [entry.source];
}

/** What {@link applyMappingToRows} needs beyond the rows and the artifact. */
export interface ApplyMappingOptions {
    /**
     * [#20149] The target object's definition as the import door resolved it.
     * A target the shared verdict judges a declared PART of a compound field
     * (`mailing_address.street`) is assembled into that field's value; without
     * a definition no target is read as a part (and none was judged either).
     */
    objectSchema?: unknown;
    /** The request's `trimWhitespace` (default `true`), applied to part cells. */
    trimWhitespace?: boolean;
    /** The request's `nullValues`: a part cell holding one of them is blank. */
    nullValues?: string[];
}

/**
 * A value the mapping declares, as one row takes it: objects, arrays and dates
 * are copied, and every other value (a primitive, a function or an instance of
 * a class in a mapping written in code) is taken as it is.
 */
function ownCopy(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(ownCopy);
    if (value instanceof Date) return new Date(value.getTime());
    if (typeof value !== 'object' || value === null) return value;
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, ownCopy(member)]));
}

type CompoundPart = { field: string; part: string };

/**
 * Collects the part cells of ONE row into the value of each compound field
 * they belong to: the rule {@link applyMappingToRows} states, in one place for
 * both doors that assemble parts.
 */
function compoundPartsOfRow(options: ApplyMappingOptions) {
    const trim = options.trimWhitespace !== false;
    const values = new Map<string, Record<string, unknown>>();
    return {
        values,
        write(at: CompoundPart, value: unknown): void {
            let parts = values.get(at.field);
            if (!parts) { parts = {}; values.set(at.field, parts); }
            // A later cell naming the same part wins, blank included, as a
            // repeated flat target's last write does.
            if (isBlank(value, options.nullValues)) { delete parts[at.part]; return; }
            defineOwnColumn(parts, at.part, trim && typeof value === 'string' ? value.trim() : value);
        },
    };
}

/** The part each of these targets names on a compound field; a target that names none is absent. */
function indexPartTargets(targets: Iterable<string>, objectSchema: unknown): Map<string, CompoundPart> {
    const partOf = new Map<string, CompoundPart>();
    const index = indexImportMappingTargets(objectSchema);
    if (!index) return partOf;
    for (const target of targets) {
        const verdict = judgeImportMappingTarget(index, target);
        if (verdict.kind === 'part') partOf.set(target, { field: verdict.field, part: verdict.part });
    }
    return partOf;
}

/** What {@link assembleFieldKeyedParts} answers. */
export type AssembledFieldKeyedRows = {
    ok: true;
    rows: Array<Record<string, unknown>>;
    /** Each part key the rows carried, and the compound field it was assembled into. */
    partFields: ReadonlyMap<string, string>;
};

/**
 * [#44370] Assemble the parts of a compound field in rows that are already
 * keyed by field: an import with no saved mapping, whose key names a declared
 * part (`mailing_address.street`). The parts of one row become the field's one
 * value by the rule {@link applyMappingToRows} states, so an import gives the
 * same record whether a saved mapping or the request itself named the part.
 *
 * The rows may also carry the whole field, since the import template lists it
 * as a column: left blank it yields to the parts, and filled beside parts that
 * are blank in every row it stays. Where one import fills both, the import is
 * refused before any row, as a saved mapping that writes both is.
 *
 * Every other key passes through, a dotted key that names no declared part
 * included: the write door judges it.
 */
export function assembleFieldKeyedParts(
    rows: Array<Record<string, unknown>>,
    options: ApplyMappingOptions = {},
): AssembledFieldKeyedRows | MappingFailure {
    const keys = new Set<string>();
    for (const row of rows) for (const key of Object.keys(row)) keys.add(key);
    const partOf = indexPartTargets(keys, options.objectSchema);
    const partFields = new Map([...partOf].map(([target, { field }]) => [target, field] as const));
    if (partOf.size === 0) return { ok: true, rows, partFields };

    // The first row that fills each field whole, and the first that fills it by part.
    const wholeAt = new Map<string, number>();
    const partAt = new Map<string, { row: number; key: string }>();
    const compoundFields = new Set(partFields.values());
    const out = rows.map((row, i) => {
        const next: Record<string, unknown> = {};
        const compound = compoundPartsOfRow(options);
        for (const [key, value] of Object.entries(row)) {
            const at = partOf.get(key);
            if (at) compound.write(at, value); else defineOwnColumn(next, key, value);
            if (isBlank(value, options.nullValues)) continue;
            if (at && !partAt.has(at.field)) partAt.set(at.field, { row: i + 1, key });
            if (compoundFields.has(key) && !wholeAt.has(key)) wholeAt.set(key, i + 1);
        }
        for (const [field, value] of compound.values) {
            if (Object.keys(value).length > 0) defineOwnColumn(next, field, value);
        }
        return next;
    });
    for (const [field, whole] of wholeAt) {
        const part = partAt.get(field);
        if (!part) continue;
        return {
            ok: false, status: 400, code: 'INVALID_FIELD',
            error: `The import fills a field both whole, in the column '${field}' (row ${whole}), and by part, in the column `
                + `'${part.key}' (row ${part.row}). One record carries one value for a field, so the import is refused before any `
                + 'row, on the dry run and the commit alike. Fill the field whole or by its parts, and leave the other blank.',
        };
    }
    return { ok: true, rows: out, partFields };
}

/**
 * The header a row carries a mapping's `source` under: the source itself, or
 * the template's marked spelling of it ({@link applyMappingToRows}, [#44464]);
 * `undefined` when the row has neither.
 */
function sourceColumnReader(
    artifact: MappingArtifactLike,
): (row: Record<string, unknown>, source: string) => string | undefined {
    const sources = new Set(artifact.fieldMapping.flatMap(importMappingEntrySources));
    const has = (row: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(row, key);
    return (row, source) => {
        if (has(row, source)) return source;
        const marked = source + IMPORT_REQUIRED_HEADER_MARK;
        return has(row, marked) && !sources.has(marked) ? marked : undefined;
    };
}

/**
 * [#44912] Those of `fields` that no raw row carries a source column for: the
 * file does not have the column, which is not the same as a cell left blank.
 * Each comes with the headers the mapping reads it from, none when no entry
 * writes it. A field a `constant` entry writes needs no column.
 */
export function fieldsWithoutSourceColumn(
    rows: ReadonlyArray<Record<string, unknown>>,
    artifact: MappingArtifactLike,
    fields: readonly string[],
): Array<{ field: string; sources: string[] }> {
    const columnOf = sourceColumnReader(artifact);
    return fields.flatMap((field) => {
        const entries = artifact.fieldMapping.filter((entry) =>
            importMappingEntryTargets(entry).some(({ target }) => target === field));
        if (entries.some((entry) => entry.transform === 'constant')) return [];
        const sources = entries.flatMap(importMappingEntrySources);
        const present = rows.some((row) => sources.some((source) => columnOf(row, source) !== undefined));
        return present ? [] : [{ field, sources }];
    });
}

/**
 * [#44963] For each raw row, does it fill a column this mapping reads? A
 * `constant` entry fills no cell, and a blank cell is what cell coercion calls
 * blank. How an import tells a row that names a document from one that goes on
 * with the document above it.
 */
export function rowsFillingMapping(
    rows: ReadonlyArray<Record<string, unknown>>,
    artifact: MappingArtifactLike,
    nullValues?: string[],
): boolean[] {
    const columnOf = sourceColumnReader(artifact);
    const sources = [...new Set(artifact.fieldMapping.flatMap(importMappingEntrySources))];
    return rows.map((row) => sources.some((source) => {
        const column = columnOf(row, source);
        return column !== undefined && !isBlank(row[column], nullValues);
    }));
}

/**
 * Apply the artifact's fieldMapping pipeline to raw parsed rows (headers as
 * in the source file). Returns NEW rows containing only mapped targets.
 *
 * [#44464] A source is read by its exact name. When the row has no such key,
 * the header the import template writes for a required column is read in its
 * place (`Code *` for `Code`, `IMPORT_REQUIRED_HEADER_MARK`), so the platform's
 * own template imports through a mapping. A marked header that is itself a
 * source of the mapping stays that source's. The rule is the pipeline's, not the
 * import door's alone: a pulled record is read the same way.
 *
 * [#20149] Assembly of a compound field. Every target naming a declared part
 * (`mailing_address.street`, …) is written into ONE value under the field's
 * own key (`mailing_address: { street, city, … }`), before the engine sees the
 * row, whatever transform produced it. The rule, measured against the address
 * value schema (every part optional, a closed key set) and the engine:
 *
 * - a BLANK part cell contributes nothing (blank = what cell coercion calls
 *   blank: empty, whitespace, or one of the request's `nullValues`). The
 *   schema would accept `street: ''`, but a blank flat cell leaves its field
 *   unset, and a blank part does the same one level down;
 * - a string part is trimmed under `trimWhitespace`, as a flat text cell is.
 *   Coercion never reaches inside a compound value, so it happens here; any
 *   other value passes through for the engine's value-shape check to judge;
 * - a field whose every mapped part is blank in a row is left UNSET, exactly
 *   like a blank flat cell;
 * - otherwise the assembled object is the field's whole new value: on an
 *   update it REPLACES the stored one, so a part the row leaves blank is
 *   absent from it.
 *
 * The dry run and the commit both arrive here through `prepareImportRequest`,
 * so they judge the same assembled row.
 *
 * Each row gets its own copy of a mapping's value: an object or array a
 * `constant` or a `valueMap` declares is copied for every row that takes it.
 * A cell the `valueMap` does not list itself passes through unchanged.
 */
export function applyMappingToRows(
    rows: Array<Record<string, unknown>>,
    artifact: MappingArtifactLike,
    options: ApplyMappingOptions = {},
): { ok: true; rows: Array<Record<string, unknown>> } | MappingFailure {
    // Judged once per mapping, by the one verdict the door refused with.
    const partOf = indexPartTargets(
        artifact.fieldMapping.flatMap((entry) => importMappingEntryTargets(entry).map(({ target }) => target)),
        options.objectSchema,
    );
    const columnOf = sourceColumnReader(artifact);
    const cell = (row: Record<string, unknown>, source: string): unknown => row[columnOf(row, source) ?? source];

    const out: Array<Record<string, unknown>> = [];
    for (const row of rows) {
        const mapped: Record<string, unknown> = {};
        const compound = compoundPartsOfRow(options);
        const write = (target: string, value: unknown): void => {
            const at = partOf.get(target);
            if (at) compound.write(at, value); else defineOwnColumn(mapped, target, value);
        };
        for (const entry of artifact.fieldMapping) {
            const transform = entry.transform ?? 'none';
            const sep = entry.params?.separator ?? ' ';
            switch (transform) {
                case 'none':
                case 'lookup': { // lookup values resolve downstream via metaMap
                    write(first(entry.target), cell(row, first(entry.source)));
                    break;
                }
                case 'constant': {
                    write(first(entry.target), ownCopy(entry.params?.value));
                    break;
                }
                case 'trim':
                case 'uppercase':
                case 'lowercase': {
                    // A blank cell is never transformed and stays blank, as on
                    // the inline door; any value that is not a string passes through.
                    const raw = cell(row, first(entry.source));
                    write(first(entry.target), typeof raw === 'string' && !isBlank(raw, options.nullValues)
                        ? IMPORT_TEXT_TRANSFORMS[transform](raw)
                        : raw);
                    break;
                }
                case 'map': {
                    const raw = cell(row, first(entry.source));
                    const valueMap = entry.params?.valueMap ?? {};
                    write(first(entry.target), typeof raw === 'string' && Object.prototype.hasOwnProperty.call(valueMap, raw) ? ownCopy(valueMap[raw]) : raw);
                    break;
                }
                case 'split': {
                    const raw = cell(row, first(entry.source));
                    const targets = Array.isArray(entry.target) ? entry.target : [entry.target];
                    const parts = typeof raw === 'string' ? raw.split(sep) : [];
                    targets.forEach((t, i) => { write(t, parts[i]?.trim()); });
                    break;
                }
                case 'join': {
                    write(first(entry.target), importMappingEntrySources(entry)
                        .map((s) => cell(row, s))
                        .filter((v) => v !== undefined && v !== null && v !== '')
                        .join(sep));
                    break;
                }
                default:
                    return {
                        ok: false, status: 400, code: 'UNSUPPORTED_TRANSFORM',
                        error: `Mapping "${artifact.name}" uses unknown transform "${transform}"`,
                    };
            }
        }
        for (const [field, value] of compound.values) {
            if (Object.keys(value).length > 0) defineOwnColumn(mapped, field, value);
        }
        out.push(mapped);
    }
    return { ok: true, rows: out };
}
