/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the Console asks before it saves. One object has a question: an approval
 * delegation saved with no end date (objectstack#48224).
 *
 * A record form asks itself (`FormSaveQuestionContext`), on a create and on an
 * edit, and takes the person back to the field. Every other update, from a list
 * cell, the record page or a bulk edit, is asked about by a guard of the data
 * source (`ObjectStackAdapter.guardWrites`), which a form's own edit passes.
 *
 * Mounted once, around the app, so this stays light: the question and its words
 * load with the first save that needs them.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { useObjectTranslation } from '@object-ui/i18n';
import { FormSaveQuestionContext, type FormSave, type FormSaveQuestionHost } from '@object-ui/plugin-form/core';
import type { DataSource } from '@object-ui/types';

export const DELEGATION_OBJECT = 'sys_approval_delegation';

/** The signed-in person, as far as the question names them. */
export interface SaveQuestionUser {
  id: string;
  name?: string | null;
  email?: string | null;
}

const isBlank = (value: unknown): boolean => value === null || value === undefined || value === '';

/**
 * Does this save leave a delegation without an end that did not stand that way
 * before? An edit that leaves the dates alone asks nothing again, however the
 * delegation ends.
 */
export function leavesDelegationOpen({ objectName, mode, values, before }: FormSave): boolean {
  if (objectName !== DELEGATION_OBJECT) return false;
  if (mode === 'create') return isBlank(values.valid_until);
  return 'valid_until' in values && isBlank(values.valid_until) && !isBlank(before?.valid_until);
}

export function ConsoleFormSaveQuestion({ dataSource, user, children }: {
  dataSource: Pick<DataSource, 'findOne'> | null | undefined;
  user: SaveQuestionUser | null | undefined;
  children: ReactNode;
}) {
  const { id, name, email } = user ?? {};
  const who = useMemo<SaveQuestionUser | null>(() => (id ? { id, name, email } : null), [id, name, email]);
  const { t } = useObjectTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [dialog, setDialog] = useState<ReactNode>(null);
  /** The delegations a form has asked about, until their save is stored: the guard does not ask again. */
  const asked = useRef(new Set<string>());

  const host = useMemo<FormSaveQuestionHost>(() => ({
    ask: (save) => (leavesDelegationOpen(save)
      ? import('./delegationSaveQuestion.js').then((m) => m.delegationSaveQuestion(save, dataSource, who, () => {
          if (save.before?.id != null) asked.current.add(String(save.before.id));
        }))
      : null),
  }), [dataSource, who]);

  const adapter = typeof (dataSource as Partial<ObjectStackAdapter> | null | undefined)?.guardWrites === 'function'
    ? (dataSource as unknown as ObjectStackAdapter) : null;
  useEffect(() => {
    if (!adapter) return;
    const leaving = new AbortController();
    const remove = adapter.guardWrites(async ({ resource, records }) => {
      if (resource !== DELEGATION_OBJECT) return;
      const open = records.filter(({ data }) => 'valid_until' in data && isBlank(data.valid_until));
      const unasked = open.filter((record) => !asked.current.has(record.id));
      if (unasked.length > 0) {
        const { askBeforeDelegationWrite } = await import('./delegationSaveQuestion.js');
        await askBeforeDelegationWrite(unasked, {
          dataSource: adapter, user: who, draw: setDialog, leaving: leaving.signal, notSaved: () => tRef.current('console.unitCompany.cancelled'),
        });
      }
      return (stored) => records.forEach((record, at) => { if (stored[at]) asked.current.delete(record.id); });
    });
    return () => {
      remove();
      leaving.abort();
    };
  }, [adapter, who]);

  return <FormSaveQuestionContext.Provider value={host}>{children}{dialog}</FormSaveQuestionContext.Provider>;
}
