// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44963] The import door's half of an import that brings documents with
 * their lines (`MappingSchema.children`, `runDocumentImport` in
 * `@objectstack/core`): reading the mapping and the lines out of the request
 * ({@link prepareImportDocuments}), and what the door asks before the first row
 * ({@link admitDocumentImport}). The two import routes, the synchronous one and
 * the job, call the same two functions.
 */

import {
    applyMappingToRows, engineCanRollBack, refuseUnknownMappingTargets, rowsFillingMapping, runDocumentImport,
    type ExportFieldMeta, type ImportDocumentLines, type ImportDocumentSummary, type ImportDocumentUnit, type MappingArtifactLike,
    type RunDocumentImportOptions,
} from '@objectstack/core';
import { documentMappingObjectRefusals, documentMappingShapeRefusals, documentRelationshipField, isDocumentMapping } from '@objectstack/spec/data';
import { sendError } from '@objectstack/types';
import type { PreparedImport } from './import-prepare.js';
import { templateFieldDefs } from './import-template.js';
import { wiredEngineOrLoud, type RestServer } from './rest-server.js';

type Refusal = { ok: false; status: number; code: string; error: string };

/** An object as the import reads it: its definition, its fields by name, and its label for the caller. */
export interface ImportObject {
    schema: any;
    metaMap: Map<string, ExportFieldMeta>;
    label: string;
}

/** What a request says about an import of documents, beside what every import has. */
export interface PreparedImportDocuments {
    lines: ImportDocumentLines;
    /** Does the row fill a column of the document? Index-aligned with the rows. */
    filled: boolean[];
    documentLabel: string;
    closedStates?: unknown;
    /** The lines of a document that is stored already are deleted and written anew. */
    replacesLines: boolean;
}

/** The request keys a mapping with `children` decides itself: which document a row belongs to is no choice of one request. */
const DECIDED_BY_THE_MAPPING = ['writeMode', 'matchFields', 'skipBlankMatchKey'] as const;

const refuse = (mapping: MappingArtifactLike, why: string): Refusal =>
    ({ ok: false, status: 400, code: 'INVALID_REQUEST', error: `Mapping "${mapping.name}" imports documents with their lines: ${why}` });

/**
 * Why this mapping, or this request with it, is no import of documents; asked
 * before the file is read. `undefined` for a mapping without `children`.
 *
 * `MappingSchema` refuses the same shapes at parse. A stored mapping is read
 * without a parse, so the door asks again.
 */
export function documentImportRefusal(mapping: MappingArtifactLike, body: any): Refusal | undefined {
    if (!isDocumentMapping(mapping)) return undefined;
    const sent = DECIDED_BY_THE_MAPPING.filter((key) => body?.[key] !== undefined);
    if (sent.length > 0) {
        return refuse(mapping, `it states itself how a document is found and written, so the request may not send ${sent.map((key) => `\`${key}\``).join(', ')}. `
            + 'Send the request without, or change the mapping.');
    }
    const [wrong] = documentMappingShapeRefusals(mapping as unknown as Record<string, unknown>);
    return wrong && refuse(mapping, wrong.message);
}

/**
 * Read the lines out of `rows`, which still carry the headers of the file.
 *
 * @param readObject Reads an object as the import reads its target; `undefined` when there is none.
 */
export async function prepareImportDocuments(
    mapping: MappingArtifactLike,
    head: ImportObject,
    rows: Array<Record<string, any>>,
    options: { trimWhitespace: boolean; nullValues?: string[] },
    readObject: (name: string) => Promise<ImportObject | undefined>,
): Promise<{ ok: true; documents: PreparedImportDocuments } | Refusal> {
    const child = mapping.children![0]!;
    const lines = await readObject(child.targetObject);
    const [wrong] = documentMappingObjectRefusals(mapping as unknown as Record<string, unknown>, () => lines?.schema);
    if (wrong) return refuse(mapping, wrong.message);

    const lineMapping: MappingArtifactLike = { name: mapping.name, targetObject: child.targetObject, fieldMapping: child.fieldMapping };
    const unknown = refuseUnknownMappingTargets(lineMapping, child.targetObject, lines!.schema);
    if (unknown) return unknown;
    const applied = applyMappingToRows(rows, lineMapping, { objectSchema: lines!.schema, ...options });
    if (!applied.ok) return applied;
    return {
        ok: true,
        documents: {
            lines: {
                objectName: child.targetObject,
                relationshipField: documentRelationshipField(child, mapping.targetObject, lines!.schema)!,
                metaMap: lines!.metaMap,
                rows: applied.rows,
                filled: rowsFillingMapping(rows, lineMapping, options.nullValues),
                requiredFields: new Set([...templateFieldDefs(lines!.schema)].filter(([, def]) => def.required === true).map(([name]) => name)),
            },
            filled: rowsFillingMapping(rows, mapping, options.nullValues),
            documentLabel: head.label,
            closedStates: head.schema?.closedStates,
            replacesLines: child.absentLines === 'delete',
        },
    };
}

/** The `RestServer` members {@link admitDocumentImport} reads. */
export interface DocumentImportHost {
    readonly objectQLProvider: RestServer['objectQLProvider'];
    resolveRequestEnvironmentId: RestServer['resolveRequestEnvironmentId'];
    enforceApiAccess: RestServer['enforceApiAccess'];
}

/** Run one import of documents, with the options both routes share filled in. */
export type DocumentImportRun = (
    options: Omit<RunDocumentImportOptions, keyof PreparedImport | keyof PreparedImportDocuments | 'unit' | 'deleteLines'>,
) => Promise<ImportDocumentSummary>;

/**
 * What an import of documents asks before its first row, on a dry run too.
 * `undefined` once a refusal was sent.
 *
 *  - The object of the lines is written, so its own API exposure admits the
 *    write, as `POST /data/:object` would ask it; a mapping that replaces lines
 *    also deletes them.
 *  - The database can undo a document that is refused half way. One that
 *    cannot would keep a part of it, so the import is not offered there.
 */
export async function admitDocumentImport(
    host: DocumentImportHost,
    request: { req: any; res: any; p: any; environmentId: string | undefined; context: any },
    prepared: PreparedImport & { documents: PreparedImportDocuments },
): Promise<DocumentImportRun | undefined> {
    const { req, res, p, environmentId, context } = request;
    const { lines, replacesLines } = prepared.documents;
    const ofLines = { params: { object: lines.objectName } };
    if (await host.enforceApiAccess(ofLines, res, p, environmentId, 'import', context, { writeMode: 'insert' })) return undefined;
    if (replacesLines && await host.enforceApiAccess(ofLines, res, p, environmentId, 'delete', context)) return undefined;

    const engine: any = await wiredEngineOrLoud(
        Boolean(host.objectQLProvider),
        async () => host.objectQLProvider!(await host.resolveRequestEnvironmentId(environmentId, req)),
    );
    if (!engineCanRollBack(engine)) {
        sendError(res, 501, 'NOT_IMPLEMENTED',
            'This import stores each document whole or not at all, which needs a database with transactions, and this one has none. '
            + 'Import the documents and their lines with a mapping each.');
        return undefined;
    }
    // One roll-up batch for a document, as `POST /batch` saves one: its totals
    // are computed once, before the commit, and a failure there undoes it.
    const unit: ImportDocumentUnit = (ctx, write) => (engine as any).transaction(
        (trx: unknown) => (typeof (engine as any).deferSummaryRecompute === 'function'
            ? (engine as any).deferSummaryRecompute(() => write(trx), { readsCurrent: true })
            : write(trx)),
        ctx, { require: true },
    );
    // One write for many lines: deleted by id, a line costs about fifteen statements of its own.
    const deleteLines = (ids: string[], ctx: unknown) => engine.delete(lines.objectName, { where: { id: { $in: ids } }, multi: true, context: ctx });
    const { documents, matchFields, ...common } = prepared;
    return (options) => runDocumentImport({
        ...common, ...options, unit, deleteLines, matchFields: matchFields as string[],
        lines, filled: documents.filled, documentLabel: documents.documentLabel, closedStates: documents.closedStates,
    });
}
