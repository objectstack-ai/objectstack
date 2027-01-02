/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The question before an approval delegation is saved with no end date
 * (objectstack#48224): whose new approvals go to whom, from when, and until what.
 *
 * ⛔ The sentence says "assigned to … personally". Only an approver named as a
 * person is rerouted; what is routed to a team, a department or a position stays
 * there (`ApproverResolver` in `@objectstack/plugin-approvals`).
 */

import {
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@object-ui/components';
import { formatDateTime, toDisplayDate } from '@object-ui/core';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { useBlockWordsNamespace } from '@object-ui/i18n/namespaces/block-words';
import type { FormSave, FormSaveQuestion, FormSaveQuestionProps } from '@object-ui/plugin-form/core';
import type { DataSource } from '@object-ui/types';
import type { SaveQuestionUser } from './consoleFormSaveQuestion.js';

interface Words {
  /** Both people by name; `null` where one of them has none this person may read. */
  names: { delegator: string; delegate: string } | null;
  /** When the delegation starts, where that is still to come. */
  start: string | null;
}

/** A person's name, or the email where there is none: how the delegation's own title names them. */
function nameOf(person: unknown): string | null {
  const { name, email } = (person && typeof person === 'object' ? person : {}) as { name?: unknown; email?: unknown };
  return [name, email].find((word): word is string => typeof word === 'string' && word.trim() !== '') ?? null;
}

/** The id a lookup holds, bare or expanded. */
function idOf(value: unknown): string | null {
  const id = value && typeof value === 'object' ? (value as { id?: unknown }).id : value;
  return typeof id === 'string' && id !== '' ? id : null;
}

function Question({ names, start, onSave, onReturn }: Words & FormSaveQuestionProps) {
  const { t } = useObjectTranslation();
  const locale = useDisplayLocale();
  const from = start && formatDateTime(start, { locale, style: 'compact' });
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{t('delegationSaveQuestion.title', { defaultValue: 'Save without an end date?' })}</AlertDialogTitle>
        <AlertDialogDescription>
          {names
            ? from
              ? t('delegationSaveQuestion.from', { ...names, start: from, defaultValue: 'From {{start}}, every new approval assigned to {{delegator}} personally goes to {{delegate}}, until you end this delegation.' })
              : t('delegationSaveQuestion.now', { ...names, defaultValue: 'From now on, every new approval assigned to {{delegator}} personally goes to {{delegate}}, until you end this delegation.' })
            : from
              ? t('delegationSaveQuestion.fromUnnamed', { start: from, defaultValue: 'From {{start}}, every new approval assigned to you personally goes to the delegate you chose, until you end this delegation.' })
              : t('delegationSaveQuestion.nowUnnamed', { defaultValue: 'From now on, every new approval assigned to you personally goes to the delegate you chose, until you end this delegation.' })}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        {/* The words may land after the dialog has opened, so the safe answer takes focus itself. */}
        <AlertDialogCancel autoFocus onClick={onReturn}>{t('delegationSaveQuestion.setEnd', { defaultValue: 'Set an end date' })}</AlertDialogCancel>
        <AlertDialogAction onClick={onSave}>{t('delegationSaveQuestion.save', { defaultValue: 'Save without an end date' })}</AlertDialogAction>
      </AlertDialogFooter>
    </>
  );
}

/**
 * The question for `save`, or `null` where the delegation is someone else's: the
 * server takes only an earlier end on that one, and its refusal is the answer.
 */
export async function delegationSaveQuestion(
  { values, before }: FormSave,
  dataSource: Pick<DataSource, 'findOne'> | null | undefined,
  user: SaveQuestionUser | null,
): Promise<FormSaveQuestion | null> {
  const delegatorId = idOf(values.delegator_id ?? before?.delegator_id);
  if (delegatorId && user && delegatorId !== user.id) return null;

  const stored = values.delegate_id ?? before?.delegate_id;
  const delegateId = idOf(stored);
  const delegator = nameOf(user);
  const delegate = nameOf(stored)
    ?? (delegateId ? nameOf(await dataSource?.findOne('sys_user', delegateId).catch(() => null)) : null);

  const start = values.valid_from === undefined ? before?.valid_from : values.valid_from;
  const words: Words = {
    names: delegator && delegate ? { delegator, delegate } : null,
    start: typeof start === 'string' && toDisplayDate(start).getTime() > Date.now() ? start : null,
  };
  return {
    returnToField: 'valid_until',
    /** ⛔ The namespace is asked in the PARENT of what reads its keys: it joins the translator while this renders. */
    Content: function DelegationSaveQuestion(answers) {
      return useBlockWordsNamespace().status === 'loading' ? null : <Question {...words} {...answers} />;
    },
  };
}
