/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The save feedback of the ObjectView's own create / edit form
 * (`ux-conventions.write-feedback`): the save names the record it wrote —
 * `Task "Quarterly review" created` — through the ONE shared builder
 * (`recordSaveMessage` in `@object-ui/i18n`), the message the console's record
 * dialogs and the `object-form` block's containers give.
 *
 * Only a save of the form this view opens is toasted. A host that owns its
 * create (a `renderListView` that hands its list the host's own create, or an
 * `onEdit` override) never opens that form, so it is never toasted twice.
 *
 * It is the save's ONE toast: while the form is open, the write-warning
 * channel parks the answer warnings of the write it makes on the claim below,
 * and the record-named toast carries them. Keyed on primitives
 * (ui/AGENTS.md #10).
 */

import { useCallback, useEffect, useRef } from 'react';
import { toast } from '@object-ui/components';
import {
  createSafeTranslation,
  pickLocalized,
  recordSaveMessage,
  useObjectLabel,
  useObjectTranslation,
} from '@object-ui/i18n';
import { claimAnswerWarnings, toastRecordSave, type AnswerWarningClaim } from '@object-ui/react';

/** Falls back to the `en` pack's values when no i18n provider is mounted. */
const useSaveFeedbackTranslation = createSafeTranslation(
  {
    'form.createdNamed': '{{object}} "{{title}}" created',
    'form.updatedNamed': '{{object}} "{{title}}" updated',
    'form.createSuccess': '{{object}} created successfully',
    'form.updateSuccess': '{{object}} updated successfully',
    'common.record': 'Record',
  },
  'form.createdNamed',
);

export interface FormSaveFeedbackInput {
  /** The data source the form writes through. */
  dataSource: object | null | undefined;
  objectName: string | undefined;
  /** The definition of the object being saved; may be absent or partial. */
  objectDef: unknown;
  /** The form's mode; only `create` and `edit` write. */
  mode: 'create' | 'edit' | 'view';
  /** Whether the form is open now. */
  isOpen: boolean;
  /** The edited record's id, in `edit` mode. */
  recordId: string | undefined;
}

/** Returns the callback that toasts a save of the form, given the saved record. */
export function useFormSaveFeedback(input: FormSaveFeedbackInput): (saved: unknown) => void {
  const { dataSource, objectName, objectDef, mode, isOpen, recordId } = input;
  const { t } = useSaveFeedbackTranslation();
  const { objectLabel } = useObjectLabel();
  const { language } = useObjectTranslation();
  const writes = !!dataSource && (mode === 'create' || mode === 'edit');
  const claimRef = useRef<AnswerWarningClaim | null>(null);

  useEffect(() => {
    if (!dataSource || !writes || !isOpen || !objectName) return;
    if (mode === 'edit' && !recordId) return;
    const claim = claimAnswerWarnings(dataSource, mode === 'edit'
      ? { operation: 'update', resource: objectName, id: recordId }
      : { operation: 'create', resource: objectName });
    claimRef.current = claim;
    return () => {
      if (claimRef.current === claim) claimRef.current = null;
      claim.release();
    };
  }, [dataSource, writes, isOpen, mode, objectName, recordId]);

  return useCallback((saved: unknown) => {
    if (!writes || mode === 'view') return;
    const feedback = claimRef.current?.take(saved);
    const def = objectDef as { name?: string; label?: unknown } | undefined;
    const label = objectName
      ? pickLocalized(def?.label, language) || objectLabel({ name: objectName, label: '' })
      : t('common.record');
    toastRecordSave(toast, recordSaveMessage(t, { label, objectDef, saved, mode }), feedback);
  }, [writes, mode, objectDef, objectName, language, objectLabel, t]);
}
