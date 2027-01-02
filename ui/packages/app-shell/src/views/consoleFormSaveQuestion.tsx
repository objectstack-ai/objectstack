/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the Console asks before a record form saves. One object has a question:
 * an approval delegation saved with no end date (objectstack#48224).
 *
 * Mounted once, around the app, so this stays light: the question and its words
 * load with the first save that needs them.
 */

import { useMemo, type ReactNode } from 'react';
import { FormSaveQuestionContext, type FormSave, type FormSaveQuestionHost } from '@object-ui/plugin-form/core';
import type { DataSource } from '@object-ui/types';

const DELEGATION_OBJECT = 'sys_approval_delegation';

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
  const host = useMemo<FormSaveQuestionHost>(() => ({
    ask: (save) => (leavesDelegationOpen(save)
      ? import('./delegationSaveQuestion.js').then((m) => m.delegationSaveQuestion(save, dataSource, id ? { id, name, email } : null))
      : null),
  }), [dataSource, id, name, email]);
  return <FormSaveQuestionContext.Provider value={host}>{children}</FormSaveQuestionContext.Provider>;
}
