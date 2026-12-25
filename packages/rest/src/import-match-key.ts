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

import type { MappingArtifactLike } from '@objectstack/core';
import { importMappingEntryTargets, indexImportMappingTargets, judgeImportMappingTarget } from '@objectstack/spec/data';
import { isMatchKeySets } from '@objectstack/spec/api';

/**
 * Why no row of this import can be matched by its key, or `undefined`.
 *
 * - **No field of the object.** Judged by the one verdict on a name an import
 *   may write (`judgeImportMappingTarget`), in every key set. An object whose
 *   fields cannot be read is not judged.
 * - **A field nothing fills**: the file has no column for it, or the saved
 *   mapping does not write it. A blank cell is a fact about its row and is not
 *   judged, however many rows have one. A JSON row that leaves the field out is
 *   such a row, unless a saved mapping decides what is written. Two forms that
 *   create no row for a blank key are not judged either: ordered key sets,
 *   where such a row is an error, and `skipBlankMatchKey`, where it is skipped.
 */
export function unmatchableKeyRefusal(args: {
    objectName: string;
    objectSchema: unknown;
    matchFields: string[] | string[][];
    /** Where the key was read from, as the refusal names it. */
    keyedBy: string;
    /** The rows as they will be written: a mapping's constant or default is on them. */
    rows: ReadonlyArray<Readonly<Record<string, unknown>>>;
    /** Whether the rows were read from a sheet (CSV, xlsx), so each carries every column of it. */
    tabular: boolean;
    /** The saved mapping the rows went through, if one did. */
    mapping: MappingArtifactLike | undefined;
    skipBlankMatchKey: boolean;
}): string | undefined {
    const { objectName, objectSchema, matchFields, keyedBy, rows, tabular, mapping, skipBlankMatchKey } = args;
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
    const unfilled = [...names].filter((name) =>
        rows.every((row) => row[name] === undefined) && !blankByRow(name, tabular, mapping));
    if (unfilled.length === 0) return undefined;
    return `${keyedBy} names ${quoted(unfilled)}, but no column of this import fills ${unfilled.length === 1 ? 'it' : 'them'}, `
        + `so no record can be matched and ${before}. Map a column to ${quoted(unfilled)}, or match on a field that has one.`;
}

/** Whether a field no row carries is one its rows left blank, and not one the request has no column for. */
function blankByRow(name: string, tabular: boolean, mapping: MappingArtifactLike | undefined): boolean {
    if (!mapping) return !tabular;
    return mapping.fieldMapping.some((entry) =>
        importMappingEntryTargets(entry).some(({ target }) => target === name)
        // A `split` writes a part only on the rows that have one.
        && (!tabular || entry.transform === 'split'));
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ');
