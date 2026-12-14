/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A long-text field's tab on the default record page (objectstack#40473):
 * the face the tab's one field is drawn with, in place of a field row.
 *
 * - The tab names the field, so the face draws no label: the value takes the
 *   tab's whole width, as a document.
 * - An empty value still draws the tab: an empty state, and, where the reader
 *   may write the field, an "Add FIELD" action that opens its editor.
 * - A filled value the reader may write carries an Edit action above it.
 * - The editor is the record page's own single-field editor
 *   (`FieldInPlaceEditor`, the long-content panel for these types): it edits
 *   this one field in place and saves it on its own. The record form and the
 *   create form are unchanged.
 *
 * The record page says which field its open long-text tab draws through
 * {@link LongTextFieldTabContext}; `DetailSection` draws that field's row
 * with this face when its section draws that field alone.
 */

import * as React from 'react';
import { FileText, Pencil, Plus } from 'lucide-react';
import { Button } from '@object-ui/components';
import { useDetailTranslation } from './useDetailTranslation';

/**
 * The field the long-text tab on screen draws (objectstack#40473), provided
 * by the record page around the tab's body; `null` everywhere else.
 */
export const LongTextFieldTabContext = React.createContext<string | null>(null);

/**
 * Whether a section is the body of the long-text tab on screen: it draws
 * exactly one field, the one the tab names.
 */
export function useLongTextFieldTabSection(fields: ReadonlyArray<{ name: string }>): boolean {
  const field = React.useContext(LongTextFieldTabContext);
  return field !== null && fields.length === 1 && fields[0].name === field;
}

export interface LongTextFieldTabFaceProps {
  /** The field's machine name. */
  fieldName: string;
  /** The field's label as the page shows it (the "Add FIELD" action). */
  label: string;
  /** The value is empty (the shared emptiness rule, `hasCellValue`). */
  empty: boolean;
  /** The value as the record page draws it (its document face). */
  content: React.ReactNode;
  /** The reader may edit this field of this record in place. */
  canEdit: boolean;
  /** Open the field's editor. */
  onEdit: () => void;
  /** The field's editor while it is open, drawn over the value. */
  editor?: React.ReactNode;
}

export const LongTextFieldTabFace: React.FC<LongTextFieldTabFaceProps> = ({
  fieldName,
  label,
  empty,
  content,
  canEdit,
  onEdit,
  editor,
}) => {
  const { t } = useDetailTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-3" data-long-text-tab-face={fieldName} data-detail-field={fieldName}>
      {!empty && canEdit && (
        <div className="flex justify-end">
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5" onClick={onEdit} data-long-text-tab-edit="">
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            {t('detail.edit', { defaultValue: 'Edit' })}
          </Button>
        </div>
      )}
      <div className="relative min-w-0">
        {empty ? (
          <div
            className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border px-6 py-12 text-center"
            data-long-text-tab-empty=""
          >
            <FileText className="h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{t('detail.noValue', { defaultValue: 'No value' })}</p>
            {canEdit && (
              <Button type="button" size="sm" className="gap-1.5" onClick={onEdit} data-long-text-tab-add="">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {t('detail.longTextTabAdd', { field: label, defaultValue: 'Add {{field}}' })}
              </Button>
            )}
          </div>
        ) : (
          <div className="min-w-0 break-words text-sm leading-6" data-long-text-tab-content="">
            {content}
          </div>
        )}
        {editor}
      </div>
    </div>
  );
};
