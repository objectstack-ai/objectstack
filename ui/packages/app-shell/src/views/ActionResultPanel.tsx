/**
 * ActionResultPanel — a result dialog while the reader is at a record it
 * opened (objectstack#46181).
 *
 * The dialog is modal, so it cannot stand beside the page it leads to. It
 * shrinks to this panel instead: the links again, for the next record, and the
 * way back to the whole answer. It stays until the reader closes it, or the
 * person or the organization changes. On a phone, which has no room beside the
 * record, it is a bar with its title and those two buttons.
 *
 * It stands where `UnheldPositionsNotice` does: above what a page keeps at its
 * bottom edge and under every dialog.
 *
 * It never stands for an answer that holds a value the server shows once. The
 * dialog keeps such an answer in front and opens its records in a new tab
 * (`holdsOneTimeValue`).
 */
import { useEffect, useMemo, useRef } from 'react';
import { Maximize2, X } from 'lucide-react';
import { Button } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import type { ResultDialogFieldSpec } from '@object-ui/core';
import { AnswerRecordLinks } from './AnswerRecordLinks.js';
import { ResultField, useResultDialogTitle, type ResultDialogState } from './ActionResultDialog.js';
import { answeredFields, readableRows } from './actionResultValues.js';

/** The fields that open records, a table with only the columns that do. */
function linkingFields(fields: readonly ResultDialogFieldSpec[] | undefined): ResultDialogFieldSpec[] {
  return readableRows(fields).flatMap((field) => {
    if (field.recordLink) return [field];
    const columns = readableRows(field.columns).filter((column) => column.recordLink);
    return columns.length > 0 ? [{ ...field, columns }] : [];
  });
}

const stay = () => {};

export function ActionResultPanel({
  state,
  onExpand,
  onClose,
}: {
  state: ResultDialogState;
  onExpand: () => void;
  onClose: () => void;
}) {
  const { t } = useObjectTranslation();
  const { spec, data, routes } = state;
  const title = useResultDialogTitle(spec);
  const fields = useMemo(() => answeredFields(linkingFields(spec?.fields), data), [spec, data]);
  // The dialog that held focus is gone and the page under it is another one:
  // a keyboard reader goes on from here, to the next link or to the record.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label={title}
      data-testid="action-result-panel"
      className="fixed inset-x-4 bottom-20 z-30 rounded-lg border bg-background shadow-lg focus:outline-none sm:start-auto sm:w-80"
    >
      <div className="flex items-center gap-1 py-1 pe-1 ps-4">
        <p className="min-w-0 flex-1 truncate text-sm font-medium" title={title}>{title}</p>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={onExpand} aria-label={t('common.expand')}>
          <Maximize2 className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={onClose} aria-label={t('common.dismissNamed', { title })}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {/* Rows closer than the dialog's, so that five records fit without scrolling. */}
      <div className="max-h-72 space-y-3 overflow-y-auto border-t p-3 max-sm:hidden [&_td]:px-3 [&_td]:py-1.5 [&_th]:h-8 [&_th]:px-3">
        <AnswerRecordLinks fields={spec?.fields} answer={data} routes={routes} onFollow={stay}>
          {fields.map(({ field, value }, index) => (
            <ResultField key={`${field.path}-${index}`} field={field} value={value} defaultFormat={spec?.format} />
          ))}
        </AnswerRecordLinks>
      </div>
    </section>
  );
}
