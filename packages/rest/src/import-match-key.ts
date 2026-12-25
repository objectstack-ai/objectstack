// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45166] The match key of an update or upsert import that no row can be
 * matched by, refused before any row, on the dry run and the commit alike.
 *
 * A row whose key is blank names no record, so an upsert creates it. That is
 * right for one row. A key that names no field of the object, or a field
 * nothing in the request fills, is blank on EVERY row: each run created all of
 * them again and answered `200` with no error. A pull refuses the same mapping
 * already (`sourcedMappingFindings`, #31810), and so does this door for a
 * mapping's targets (`refuseUnknownMappingTargets`).
 */

import { importMappingEntrySources, isBlank, type MappingArtifactLike } from '@objectstack/core';
import { IMPORT_REQUIRED_HEADER_MARK, importMappingEntryTargets, indexImportMappingTargets, judgeImportMappingTarget } from '@objectstack/spec/data';
import { isMatchKeySets } from '@objectstack/spec/api';

/**
 * Why no row of this import can be matched by its key, or `undefined`.
 *
 * - **No field of the object.** Judged by the one verdict on a name an import
 *   may write (`judgeImportMappingTarget`), in every key set. An object whose
 *   fields cannot be read is not judged.
 * - **A field nothing fills**: the file has no column for it, or the saved
 *   mapping does not write it, writes it from columns the file does not have, or
 *   writes a blank constant. A blank cell is a fact about its row and is not
 *   judged, however many rows have one. A JSON row that leaves the field out is
 *   such a row, unless a saved mapping decides what is written. Two forms that
 *   create no row for a blank key are not judged either: ordered key sets,
 *   where such a row is an error, and `skipBlankMatchKey`, where it is skipped.
 *   A field the mapping's `blankKeyFields` lists may be blank ([#44912]): the
 *   row matches a record that is blank there. It is judged only when nothing
 *   fills any field of the key, because such a row has no key all the same.
 */
export function unmatchableKeyRefusal(args: {
    objectName: string;
    objectSchema: unknown;
    matchFields: string[] | string[][];
    /** The fields of that key a row may leave blank. */
    blankKeyFields: readonly string[];
    /** Where the key was read from, as the refusal names it. */
    keyedBy: string;
    /** The rows as they will be written: a mapping's constant or default is on them. */
    rows: ReadonlyArray<Readonly<Record<string, unknown>>>;
    /** The columns of the sheet (CSV, xlsx), before the saved mapping; `undefined` for JSON rows, which name none. */
    columns: ReadonlySet<string> | undefined;
    /** The saved mapping the rows went through, if one did. */
    mapping: MappingArtifactLike | undefined;
    skipBlankMatchKey: boolean;
}): string | undefined {
    const { objectName, objectSchema, matchFields, blankKeyFields, keyedBy, rows, columns, mapping, skipBlankMatchKey } = args;
    const before = 'the import is refused before any row';
    const index = indexImportMappingTargets(objectSchema);
    const names = new Set((matchFields as Array<string | string[]>).flat());
    if (index) {
        const unknown = [...names].filter((name) => judgeImportMappingTarget(index, name).kind === 'unknown');
        if (unknown.length > 0) {
            return `${keyedBy} names ${quoted(unknown)}, which ${unknown.length === 1 ? 'is no field' : 'are no fields'} of `
                + `"${objectName}", so no record can be matched and ${before}. Match on fields of the object that the import fills.`;
        }
    }
    if (skipBlankMatchKey || isMatchKeySets(matchFields) || rows.length === 0) return undefined;
    const nothing = [...names].filter((name) =>
        rows.every((row) => isBlank(row[name])) && !canFill(name, columns, mapping));
    const unfilled = nothing.length === names.size ? nothing : nothing.filter((name) => !blankKeyFields.includes(name));
    if (unfilled.length === 0) return undefined;
    return `${keyedBy} names ${quoted(unfilled)}, but no column of this import fills ${unfilled.length === 1 ? 'it' : 'them'}, `
        + `so no record can be matched and ${before}. Map a column to ${quoted(unfilled)}, or match on a field that has one.`;
}

/** Whether the request has something to fill the field with, though it left every row blank. */
function canFill(name: string, columns: ReadonlySet<string> | undefined, mapping: MappingArtifactLike | undefined): boolean {
    if (!mapping) return !columns || columns.has(name);
    return mapping.fieldMapping.some((entry) => {
        if (!importMappingEntryTargets(entry).some(({ target }) => target === name)) return false;
        if (entry.transform === 'constant') return !isBlank(entry.params?.value);
        return !columns || importMappingEntrySources(entry)
            .some((source) => columns.has(source) || columns.has(source + IMPORT_REQUIRED_HEADER_MARK));
    });
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ');
