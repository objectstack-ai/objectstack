/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record page's Duplicate, between the page that offers it and the console
 * host that owns the create form (objectstack-ai/objectstack#43804).
 *
 * The host provides {@link RecordDuplicateContext}; every record view under it,
 * on its own page or in a pane, opens the same form through it. A context and
 * not the view's `onEdit`: a pane's host may hand an `onEdit` that opens
 * nothing. Without a host nothing is offered.
 */

import { createContext, useCallback, useContext, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import {
  evalCreatePredicate,
  evalRowPredicate,
  relatedCreateVisible,
  resolveAffordance,
  type CreatePredicateParent,
  type RowPredicateOptions,
  type SchemaLike,
} from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import type { usePermissions } from '@object-ui/permissions';
import { usePredicateScope } from '@object-ui/react';
import type { DataSource } from '@object-ui/types';
import { buildRecordDuplicate, duplicateParents, type DuplicableObject } from '../utils/recordDuplicate.js';
import type { RecordDuplicateNotice } from '../utils/recordFormNavigation.js';
import { createReadsParent, useParentRecords } from './useTrailParentRecord.js';

/** Opens the object's create form with a copy's values. Stores nothing. */
export type OpenRecordDuplicate = (
  objectName: string,
  values: Record<string, unknown>,
  notice: RecordDuplicateNotice,
) => void;

export const RecordDuplicateContext = createContext<OpenRecordDuplicate | null>(null);

/**
 * Whether a record page offers Duplicate, and what pressing it does.
 *
 * Offered where the object leaves `enable.clone` on (absent is on, as the
 * server's clone reads it) and New is offered on the object: its create
 * affordance, the caller's grant, and its `userActions.create` predicates.
 *
 * Those read the parent the copy goes under ({@link duplicateParents}), as New
 * on that parent's page does (objectstack#45676). Under several parents one
 * must admit it and none refuse it; a parent the condition cannot be read on
 * has no say.
 * The parents are read only when a predicate is declared, and Duplicate waits
 * for them; with none set, or none readable, the predicates bind no record, as
 * on the object's own list.
 */
export function useRecordDuplicate(opts: {
  object: (DuplicableObject & { enable?: { clone?: boolean } | null }) | null | undefined;
  recordId: string | null | undefined;
  /** The record on screen; absent while it is still being read. */
  record: Record<string, unknown> | null | undefined;
  /** The app's objects, for the parents' field definitions. */
  objects: ReadonlyArray<{ name?: string; fields?: unknown }>;
  dataSource: Pick<DataSource, 'findOne'> | null | undefined;
  perms: ReturnType<typeof usePermissions>;
}): { offered: boolean; disabled: boolean; duplicate: (notCopied: string[]) => Promise<void> } {
  const { object, recordId, record, objects, dataSource, perms } = opts;
  const openForm = useContext(RecordDuplicateContext);
  const { t } = useObjectTranslation();

  const verdict = object
    ? resolveAffordance('recordDuplicate', { objectSchema: object as SchemaLike, objectName: object.name, perms })
    : { allowed: false, predicates: undefined };
  const available = !!openForm && !!recordId && !!dataSource && verdict.allowed && object?.enable?.clone !== false;
  const readsParent = available && createReadsParent(verdict.predicates);
  const parents = useParentRecords(dataSource, readsParent && object && record ? duplicateParents(object, record) : []);
  const waiting = readsParent && (!record || parents.reading);

  const scope = usePredicateScope();
  const visibleWhen = verdict.predicates?.visibleWhen;
  const disabledWhen = verdict.predicates?.disabledWhen;
  const { visible, disabled } = useMemo(() => {
    if (waiting) return { visible: false, disabled: false };
    const read = parents.records.map(({ object: name, record: row }) => (
      { record: row, fields: objects.find((o) => o?.name === name)?.fields, scope }));
    const judged: CreatePredicateParent[] = read.length > 0 ? read : [{ record: null, scope }];
    const admitting = judged.filter((parent) => relatedCreateVisible({ visibleWhen }, parent));
    // Not admitting is either a "no" or a condition that cannot be read on this
    // parent (a product has no `status`); evaluated with the other fallback,
    // only a "no" still answers false.
    const refused = admitting.length > 0 && judged.some((parent) => !admitting.includes(parent)
      && !evalRowPredicate(visibleWhen as Parameters<typeof evalRowPredicate>[0], parent.record ?? {}, {
        fallback: true,
        scope,
        fields: parent.fields as RowPredicateOptions['fields'],
      }));
    return {
      visible: admitting.length > 0 && !refused,
      disabled: disabledWhen != null
        && admitting.some((parent) => evalCreatePredicate(disabledWhen, 'builtin:create:disabledWhen', parent)),
    };
  }, [waiting, parents.records, objects, scope, visibleWhen, disabledWhen]);

  // The record on screen when the read answers: a page that stepped to another
  // record meanwhile opens no form for the one it left.
  const shown = useRef(recordId);
  shown.current = recordId;
  const reading = useRef(false);
  const duplicate = useCallback(
    async (notCopied: string[]) => {
      if (!object || !recordId || !dataSource || !openForm || reading.current) return;
      reading.current = true;
      try {
        // Read again, not taken from the page: the page's row carries expanded
        // references and may be older than what is stored.
        const source = await dataSource.findOne(object.name, recordId);
        if (shown.current !== recordId) return;
        if (!source) {
          toast.error(t('form.duplicateReadFailed'));
          return;
        }
        const draft = buildRecordDuplicate({ object, source: source as Record<string, unknown>, perms });
        openForm(object.name, draft.values, { ...draft.notice, notCopied });
      } catch (err) {
        const reason = err instanceof Error && err.message ? err.message : '';
        toast.error(t('form.duplicateReadFailed'), reason ? { description: reason } : undefined);
      } finally {
        reading.current = false;
      }
    },
    [object, recordId, dataSource, openForm, perms, t],
  );

  return {
    offered: available && visible,
    disabled,
    duplicate,
  };
}

/** Sentences set one after another: a full-width stop carries its own space. */
function joinSentences(sentences: string[]): string {
  return sentences.reduce((text, next) => (text === '' ? next : text + (text.endsWith('。') ? '' : ' ') + next), '');
}

/**
 * The line a duplicated record's create form opens with: its source, that
 * nothing is saved yet, which state started over, and what is not copied.
 * `undefined` for any other create.
 */
export function useRecordDuplicateNotice(
  notice: RecordDuplicateNotice | undefined,
  object: { name: string; fields?: unknown } | null | undefined,
  /** The label of the button that saves this form. */
  button: string,
): string | undefined {
  const { t } = useObjectTranslation();
  const { fieldLabel, fieldOptionLabel } = useObjectLabel();
  if (!notice || !object) return undefined;

  const fields = object.fields as Record<string, FieldLabels> | FieldLabels[] | undefined;
  const fieldOf = (name: string) => (Array.isArray(fields) ? fields.find((f) => f?.name === name) : fields?.[name]);
  const sentences = [t('form.duplicateNotice', { record: notice.source, button })];
  for (const { field, value } of notice.restarted) {
    const def = fieldOf(field);
    const option = def?.options?.find((o) => typeof o === 'object' && String(o?.value) === value);
    sentences.push(
      t('form.duplicateRestarted', {
        field: fieldLabel(object.name, field, def?.label ?? field),
        value: fieldOptionLabel(object.name, field, value, (option as { label?: string } | undefined)?.label ?? value),
      }),
    );
  }
  if (notice.notCopied.length > 0) {
    sentences.push(
      t('form.duplicateNotCopied', { items: notice.notCopied.join(t('validation.formInvalidJoiner')) }),
    );
  }
  return joinSentences(sentences);
}

interface FieldLabels {
  name?: string;
  label?: string;
  options?: Array<{ value?: unknown; label?: string } | string>;
}
