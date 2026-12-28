/**
 * What an action's answer looks like outside its dialog (objectstack#45170):
 * on paper, and as the tables a CSV or XLSX file is written from.
 *
 * Both read a value the way the dialog draws it, through the dialog's own
 * format test, and both leave out whatever the dialog shows as a secret: the
 * field, or the table's column, its label included.
 */
import { createPortal } from 'react-dom';
import { useObjectTranslation } from '@object-ui/i18n';
import { formatDateTime } from '@object-ui/core';
import type { ResultDialogFieldSpec } from '@object-ui/core';
import type { DrawnTable, ReportExportCell } from '@object-ui/plugin-report';
import { resolveI18nLabel as resolveInlineI18nLabel } from '@objectstack/spec/browser-safe';
import {
  compactJson,
  isPlainObject,
  readPath,
  valueFitsFormat,
  type AnswerTableColumn,
  type FieldFormat,
} from './actionResultValues.js';
import { useAnswerLocale } from './answerLocale.js';

export interface AnswerField {
  field: ResultDialogFieldSpec;
  value: unknown;
}

/** One value as the text the dialog draws for it, on one line except a list of codes. */
function valueText(value: unknown, format: Exclude<FieldFormat, 'table'>, locale: string | undefined): string {
  if (value === undefined || value === null) return '';
  if (format === 'json' || !valueFitsFormat(format, value)) return compactJson(value);
  if (format === 'datetime') return formatDateTime(value as string, { locale, style: 'compact' });
  if (format === 'code-list') return (value as string[]).join('\n');
  return value as string;
}

/** A field's own value: as {@link valueText}, but JSON on several lines, as the dialog draws a field. */
function plainText(value: unknown, format: Exclude<FieldFormat, 'table'>, locale: string | undefined): string {
  const drawsJson = value !== undefined && (value !== null || format !== 'text') && (format === 'json' || !valueFitsFormat(format, value));
  return drawsJson ? JSON.stringify(value, null, 2) : valueText(value, format, locale);
}

/** A table's columns without the ones shown as a secret. */
function openColumns(field: ResultDialogFieldSpec): AnswerTableColumn[] {
  return (field.columns ?? []).filter((column) => column.format !== 'secret');
}

function drawnTable({ field, value }: AnswerField, language: string, locale: string | undefined): DrawnTable {
  const columns = openColumns(field);
  return {
    label: resolveInlineI18nLabel(field.label, language) || undefined,
    header: columns.map((column) => resolveInlineI18nLabel(column.label, language) || column.path),
    rows: (value as unknown[]).map((element) =>
      columns.map((column, index): ReportExportCell => {
        // As `TableBlock` draws it: a row that is not an object is its JSON in the first cell.
        if (!isPlainObject(element)) return { text: index === 0 ? compactJson(element) : '', fromData: true };
        const cell = readPath(element, column.path);
        const text = valueText(cell, column.format ?? 'text', locale);
        return typeof cell === 'number' && Number.isFinite(cell) ? { text, value: cell } : { text, fromData: true };
      }),
    ),
  };
}

/** Whether a field draws as a table with at least one column that is not a secret. */
function isOpenTable({ field, value }: AnswerField): boolean {
  return field.format === 'table' && Array.isArray(value) && openColumns(field).length > 0;
}

/** The answer's tables, with the cells the dialog draws; a number keeps its number. */
export function drawnTables(
  fields: readonly AnswerField[],
  language: string,
  locale: string | undefined,
): DrawnTable[] {
  return fields.filter(isOpenTable).map((entry) => drawnTable(entry, language, locale));
}

/**
 * The answer on paper: title, description and every field in the dialog's
 * order, each table whole. It is drawn into the page's body and never shown on
 * screen; `styles.css` prints it alone, with a table's headings on each sheet.
 * Each value is a `<bdi>`, so "2 kg" keeps its order on a right-to-left sheet.
 */
export function ActionResultPaper({
  title,
  description,
  fields,
  defaultFormat,
}: {
  title: string;
  description: string | undefined;
  fields: readonly AnswerField[];
  defaultFormat: FieldFormat | undefined;
}) {
  const { t, language } = useObjectTranslation();
  const locale = useAnswerLocale();
  return createPortal(
    <div data-action-result-paper="" className="hidden text-xs text-black">
      <h2 className="text-base font-semibold">{title}</h2>
      {description ? <p className="mt-1 whitespace-pre-line"><bdi>{description}</bdi></p> : null}
      {fields.map((entry, index) => {
        const { field, value } = entry;
        const format = field.format ?? defaultFormat ?? 'json';
        if (format === 'secret') return null;
        const isTable = format === 'table' && Array.isArray(value);
        if (isTable && !isOpenTable(entry)) return null;
        const label = resolveInlineI18nLabel(field.label, language);
        const table = isTable ? drawnTable(entry, language, locale) : null;
        return (
          <section key={`${field.path}-${index}`} className="mt-4">
            {label ? <h3 className="mb-1 text-sm font-semibold">{label}</h3> : null}
            {table ? (
              <table>
                <thead>
                  <tr>
                    {table.header.map((head, column) => (
                      <th key={column} scope="col">
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.length === 0 ? (
                    <tr>
                      <td colSpan={table.header.length}>{t('table.noRows')}</td>
                    </tr>
                  ) : (
                    table.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, column) => (
                          <td key={column}>
                            <bdi>{cell.text}</bdi>
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <p className="whitespace-pre-wrap">
                <bdi>
                  {plainText(value, format === 'table' ? 'json' : format, locale)}
                </bdi>
              </p>
            )}
          </section>
        );
      })}
    </div>,
    document.body,
  );
}
