/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * What the import wizard says about an import of documents with their lines
 * (objectstack#44963): what the file's lines do to stored ones, what became of
 * the documents and of their lines, and why a document was refused.
 */

import React from 'react';
import { Badge } from '@object-ui/components';
import { AlertCircle } from 'lucide-react';
import type { ImportRecordsResult } from '@object-ui/types';
import { reasonsByDocument, type FileDocument, type RowReason } from './importDocumentModel';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/** What the two objects of such an import are called. */
export interface DocumentNames {
  object: string;
  lines: string;
}

/** Said before the import: which rows go together, and what happens to stored lines. */
export const DocumentImportNote: React.FC<{ names: DocumentNames; replacesLines: boolean; t: Translate }> = ({ names, replacesLines, t }) => (
  <div
    className="mb-2 flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground"
    data-testid="import-document-note"
  >
    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
    <div className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
      <span>{t('grid.import.documentRowsNote', { ...names })}</span>
      {replacesLines && (
        <span className="font-medium text-foreground" data-testid="import-document-replace-note">
          {t('grid.import.documentReplaceNote', { ...names })}
        </span>
      )}
    </div>
  </div>
);

/** The two counts of an import of documents, one row for each object. */
export const DocumentImportCounts: React.FC<{
  documents: NonNullable<ImportRecordsResult['documents']>;
  lines: NonNullable<ImportRecordsResult['lines']>;
  names: DocumentNames;
  t: Translate;
}> = ({ documents, lines, names, t }) => (
  <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-xs" data-testid="import-document-counts">
    <dt className="font-medium">{names.object}</dt>
    <dd className="flex flex-wrap gap-2" data-testid="import-document-count">
      {(documents.created > 0 || documents.updated + documents.skipped + documents.failed === 0) && (
        <Badge variant="default">{t('grid.import.createdCount', { count: documents.created })}</Badge>
      )}
      {documents.updated > 0 && <Badge variant="default">{t('grid.import.updatedCount', { count: documents.updated })}</Badge>}
      {documents.skipped > 0 && <Badge variant="secondary">{t('grid.import.skippedCount', { count: documents.skipped })}</Badge>}
      {documents.failed > 0 && <Badge variant="destructive">{t('grid.import.documentsRefused', { number: documents.failed })}</Badge>}
    </dd>
    <dt className="font-medium">{names.lines}</dt>
    <dd className="flex flex-wrap gap-2" data-testid="import-line-count">
      <Badge variant={lines.created > 0 ? 'default' : 'outline'}>{t('grid.import.createdCount', { count: lines.created })}</Badge>
      {lines.deleted > 0 && <Badge variant="secondary">{t('grid.import.linesDeleted', { number: lines.deleted })}</Badge>}
    </dd>
  </dl>
);

/** A row's reason, worded. */
export interface WordedReason extends RowReason {
  text: string;
}

/** The refused documents, each with its rows and the reasons its rows give. */
export const RefusedDocuments: React.FC<{
  documents: readonly FileDocument[];
  reasons: readonly WordedReason[];
  /** How many documents are named before the rest is summarised. */
  limit: number;
  names: DocumentNames;
  /** A 0-based row's number in the file, header counted (`importSheetRows.ts`). */
  sheetRow: (rowIdx: number) => number;
  t: Translate;
}> = ({ documents, reasons, limit, names, sheetRow, t }) => {
  const refused = reasonsByDocument(documents, reasons);
  const more = refused.slice(limit).reduce((n, d) => n + d.reasons.length, 0);
  return (
    <>
      <ul className="flex flex-col gap-1 text-destructive">
        {refused.slice(0, limit).map(({ document, reasons: own }) => {
          const name = document.key ? `${names.object} ${document.key}` : names.object;
          return (
            <li key={document.first} data-testid={`import-refused-document-${document.first}`}>
              <span className="font-medium">
                {document.first === document.last
                  ? name
                  : t('grid.import.documentWithRows', { document: name, from: sheetRow(document.first), to: sheetRow(document.last) })}
              </span>
              <ul className="ps-3">
                {own.map((reason) => (
                  <li key={reason.row}>{t('grid.import.errorRowPrefix', { row: sheetRow(reason.row) })}{reason.text}</li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      {more > 0 && <p className="text-muted-foreground">{t('grid.import.moreErrors', { count: more })}</p>}
    </>
  );
};
