/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An approval delegation saved with no end date (objectstack#48224): which saves
 * ask first, and the sentence, in every language the console ships.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { useContext, useState } from 'react';
import { AlertDialog, AlertDialogContent } from '@object-ui/components';
import { I18nProvider } from '@object-ui/i18n';
import { BLOCK_WORDS_LANGUAGE_CODES } from '@object-ui/i18n/namespaces/block-words';
import { FormSaveQuestionContext, type FormSave, type FormSaveQuestion } from '@object-ui/plugin-form/core';
import { ConsoleFormSaveQuestion, leavesDelegationOpen } from './consoleFormSaveQuestion';

const ALICE = { id: 'u_alice', name: 'Alice Chen', email: 'alice@example.com' };
const BOB = { id: 'u_bob', name: 'Bob Li', email: 'bob@example.com' };
const END = '2027-02-01T00:00:00.000Z';

const create = (values: Record<string, unknown> = {}): FormSave =>
  ({ objectName: 'sys_approval_delegation', mode: 'create', values: { delegate_id: BOB.id, ...values }, before: null });
const edit = (values: Record<string, unknown>, before: Record<string, unknown> = {}): FormSave =>
  ({ objectName: 'sys_approval_delegation', mode: 'edit', values, before: { delegator_id: ALICE.id, delegate_id: BOB.id, valid_until: END, ...before } });

describe('which saves ask', () => {
  it.each<[string, FormSave, boolean]>([
    ['a create with no end', create(), true],
    ['a create with an empty end', create({ valid_until: '' }), true],
    ['a create with an end', create({ valid_until: END }), false],
    ['an edit that clears the end', edit({ valid_until: null }), true],
    ['an edit of another field of an open one', edit({ reason: 'x' }, { valid_until: null }), false],
    ['an edit of another field of one with an end', edit({ reason: 'x' }), false],
    ['an edit that sends the empty end it already had', edit({ valid_until: null }, { valid_until: null }), false],
    ['an edit that moves the end', edit({ valid_until: '2027-03-01T00:00:00.000Z' }), false],
    ['another object', { ...create(), objectName: 'sys_user_position' }, false],
  ])('%s: %s', (_name, save, asked) => {
    expect(leavesDelegationOpen(save)).toBe(asked);
  });
});

/** Asks as a form does, and draws what it is answered. */
function Asker({ save, onAnswer }: { save: FormSave; onAnswer: (answer: string) => void }) {
  const host = useContext(FormSaveQuestionContext);
  const [question, setQuestion] = useState<FormSaveQuestion | null>(null);
  return (
    <>
      <button onClick={() => void (async () => {
        const asked = await host!.ask(save);
        if (asked) setQuestion(asked);
        else onAnswer('sent');
      })()}>Ask</button>
      <AlertDialog open={!!question}>
        <AlertDialogContent>{question && <question.Content onSave={() => onAnswer('save')} onReturn={() => onAnswer('return')} />}</AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function asked(save: FormSave, { language = 'en', findOne = async () => BOB as Record<string, unknown> | null, user = ALICE }: {
  language?: string; findOne?: () => Promise<Record<string, unknown> | null>; user?: { id: string; name?: string; email?: string };
} = {}) {
  const onAnswer = vi.fn();
  const read = vi.fn(findOne);
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ConsoleFormSaveQuestion dataSource={{ findOne: read } as never} user={user}><Asker save={save} onAnswer={onAnswer} /></ConsoleFormSaveQuestion>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  return { onAnswer, read };
}
const sentence = async () => (await screen.findByRole('alertdialog', { description: /./ }, { timeout: 5000 })).querySelector('p')!.textContent;

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('the sentence', () => {
  it('names both people, and each button gives its answer', async () => {
    const { onAnswer, read } = asked(create());
    expect(await sentence()).toBe('From now on, every new approval assigned to Alice Chen personally goes to Bob Li, until you end this delegation.');
    expect(read).toHaveBeenCalledWith('sys_user', BOB.id);
    const back = screen.getByRole('button', { name: 'Set an end date' });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    fireEvent.click(screen.getByRole('button', { name: 'Save without an end date' }));
    expect(onAnswer.mock.calls).toEqual([['return'], ['save']]);
  });

  it('says from when, where the delegation starts later, and "from now on" where it has started', async () => {
    asked(create({ valid_from: '2999-05-26T00:00:00.000Z' }));
    expect(await sentence()).toMatch(/^From .*2999.*, every new approval assigned to Alice Chen personally goes to Bob Li,/);
    cleanup();
    asked(edit({ valid_until: null }, { valid_from: '2020-05-26T00:00:00.000Z' }));
    expect(await sentence()).toMatch(/^From now on, /);
  });

  it.each<[string, () => Promise<Record<string, unknown> | null>]>([
    ['is not readable', async () => null],
    ['cannot be read now', async () => { throw new Error('offline'); }],
  ])('shows no id where the delegate %s', async (_name, findOne) => {
    asked(create(), { findOne });
    expect(await sentence()).toBe('From now on, every new approval assigned to you personally goes to the delegate you chose, until you end this delegation.');
  });

  it('uses the email of a person without a name', async () => {
    asked(create(), { findOne: async () => ({ id: BOB.id, name: ' ', email: BOB.email }) });
    expect(await sentence()).toContain('goes to bob@example.com,');
  });

  it("asks nothing about someone else's delegation: the server refuses that save", async () => {
    const { onAnswer } = asked(edit({ valid_until: null }), { user: { id: 'u_admin', name: 'Admin' } });
    await vi.waitFor(() => expect(onAnswer).toHaveBeenCalledWith('sent'));
  });

  it('is said in every language of the console, with both names in it', async () => {
    const seen = new Set<string>();
    for (const language of BLOCK_WORDS_LANGUAGE_CODES) {
      asked(create(), { language });
      const text = await sentence();
      expect(text, language).toContain('Alice Chen');
      expect(text, language).toContain('Bob Li');
      expect(text, language).not.toContain('{{');
      seen.add(text!);
      cleanup();
    }
    expect(seen.size).toBe(BLOCK_WORDS_LANGUAGE_CODES.length);
  });
});
