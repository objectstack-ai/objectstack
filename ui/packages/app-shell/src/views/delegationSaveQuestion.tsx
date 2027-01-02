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

import type { ComponentType, ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@object-ui/components';
import { formatDateTime, toDisplayDate } from '@object-ui/core';
import { WriteCancelledError, type PendingWrite } from '@object-ui/data-objectstack';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { useBlockWordsNamespace } from '@object-ui/i18n/namespaces/block-words';
import type { FormSave, FormSaveQuestion, FormSaveQuestionProps } from '@object-ui/plugin-form/core';
import type { DataSource } from '@object-ui/types';
import { DELEGATION_OBJECT, leavesDelegationOpen, type SaveQuestionUser } from './consoleFormSaveQuestion.js';

interface Words {
  /** Both people by name; `null` where one of them has none this person may read. */
  names: { delegator: string; delegate: string } | null;
  /** When the delegation starts, where that is still to come. */
  start: string | null;
  /** More than one delegation is left open by this save. */
  several?: boolean;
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

/** Is the delegation another person's? */
function ofSomeoneElse({ values, before }: FormSave, user: SaveQuestionUser | null): boolean {
  const delegatorId = idOf(values.delegator_id ?? before?.delegator_id);
  return !!delegatorId && !!user && delegatorId !== user.id;
}

function Question({ names, start, several, onSave, onReturn }: Words & FormSaveQuestionProps) {
  const { t } = useObjectTranslation();
  const locale = useDisplayLocale();
  const from = start && formatDateTime(start, { locale, style: 'compact' });
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{t('delegationSaveQuestion.title', { defaultValue: 'Save without an end date?' })}</AlertDialogTitle>
        <AlertDialogDescription>
          {several
            ? t('delegationSaveQuestion.several', { defaultValue: 'These delegations will have no end date. New approvals assigned to you personally go to the delegates you chose, until you end the delegations.' })
            : names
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

/** ⛔ The namespace is asked in the PARENT of what reads its keys: it joins the translator while this renders. */
function questionOf(words: Words): ComponentType<FormSaveQuestionProps> {
  return function DelegationSaveQuestion(answers) {
    return useBlockWordsNamespace().status === 'loading' ? null : <Question {...words} {...answers} />;
  };
}

/**
 * The question for `save`, or `null` where the delegation is someone else's: the
 * server takes only an earlier end on that one, and its refusal is the answer.
 * `onAgreed` is told when the person saves without an end.
 */
export async function delegationSaveQuestion(
  save: FormSave,
  dataSource: Pick<DataSource, 'findOne'> | null | undefined,
  user: SaveQuestionUser | null,
  onAgreed?: () => void,
): Promise<FormSaveQuestion | null> {
  if (ofSomeoneElse(save, user)) return null;
  const { values, before } = save;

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
  const Asked = questionOf(words);
  return {
    returnToField: 'valid_until',
    Content: ({ onSave, onReturn }) => <Asked onSave={() => { onAgreed?.(); onSave(); }} onReturn={onReturn} />,
  };
}

/** How many ids one filter names. */
const IDS = 200;

/** The question about an update that no form asked about, or `null` where it leaves none of this person's delegations newly open. */
async function writeQuestion(
  records: PendingWrite['records'],
  dataSource: Pick<DataSource, 'find' | 'findOne'>,
  user: SaveQuestionUser | null,
): Promise<ComponentType<FormSaveQuestionProps> | null> {
  const stored = new Map<string, Record<string, unknown>>();
  for (let at = 0; at < records.length; at += IDS) {
    const ids = records.slice(at, at + IDS).map(({ id }) => id);
    const { data } = await dataSource.find(DELEGATION_OBJECT, { $filter: { id: { $in: ids } }, $top: ids.length });
    for (const row of data as Array<Record<string, unknown>>) stored.set(String(row.id), row);
  }
  const opened = records
    .map(({ id, data }): FormSave => ({ objectName: DELEGATION_OBJECT, mode: 'edit', values: data, before: stored.get(id) ?? null }))
    .filter((save) => leavesDelegationOpen(save) && !ofSomeoneElse(save, user));
  if (opened.length > 1) return questionOf({ names: null, start: null, several: true });
  return opened.length === 1 ? (await delegationSaveQuestion(opened[0], dataSource, user))?.Content ?? null : null;
}

/** Settles when the dialog is free again: one question at a time. */
let free: Promise<unknown> = Promise.resolve();

/**
 * Asks before `records` are sent, and resolves when they may be. Rejects with a
 * `WriteCancelledError`, whose words the place the edit was made in shows, when
 * the person goes back or the app is left.
 */
export async function askBeforeDelegationWrite(records: PendingWrite['records'], { dataSource, user, draw, leaving, notSaved }: {
  dataSource: Pick<DataSource, 'find' | 'findOne'>;
  user: SaveQuestionUser | null;
  /** Takes the dialog as it stands, or `null` while nothing is asked. */
  draw: (dialog: ReactNode) => void;
  leaving: AbortSignal;
  notSaved: () => string;
}): Promise<void> {
  const Content = await writeQuestion(records, dataSource, user);
  if (!Content) return;
  const answer = free.then(() => new Promise<boolean>((resolve) => {
    if (leaving.aborted) { resolve(false); return; }
    const settle = (save: boolean) => { draw(null); resolve(save); };
    leaving.addEventListener('abort', () => settle(false), { once: true });
    draw(
      <AlertDialog open onOpenChange={(open) => { if (!open) settle(false); }}>
        <AlertDialogContent data-testid="write-save-question">
          <Content onSave={() => settle(true)} onReturn={() => settle(false)} />
        </AlertDialogContent>
      </AlertDialog>,
    );
  }));
  free = answer;
  if (!await answer) throw new WriteCancelledError(notSaved());
}
