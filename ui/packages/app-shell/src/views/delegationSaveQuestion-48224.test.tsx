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
import type { WriteGuard } from '@object-ui/data-objectstack';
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

/** The data source as the console has it: its guard asks, then the write is sent. */
function guarded(stored: Array<Record<string, unknown>>) {
  let guard: WriteGuard | undefined;
  const sent = vi.fn();
  const find = vi.fn(async (_object: string, { $filter }: { $filter: { id: { $in: string[] } } }) => ({ data: stored.filter((row) => $filter.id.$in.includes(String(row.id))) }));
  const dataSource = {
    find,
    findOne: async () => BOB,
    guardWrites: (given: WriteGuard) => { guard = given; return () => { guard = undefined; }; },
  };
  const onAnswer = vi.fn();
  const view = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <ConsoleFormSaveQuestion dataSource={dataSource as never} user={ALICE}><Asker save={{ ...edit({ valid_until: null }, { id: 'd1' }) }} onAnswer={onAnswer} /></ConsoleFormSaveQuestion>
    </I18nProvider>,
  );
  const write = (records: Array<{ id: string; data: Record<string, unknown> }>, works = true, resource = 'sys_approval_delegation') => (async () => {
    const settled = await guard?.({ resource, records });
    sent();
    settled?.(records.map(() => works));
    return 'saved';
  })().catch((err: { code?: string }) => err.code);
  return { write, sent, find, onAnswer, view };
}
const row = (id: string, more: Record<string, unknown> = {}) => ({ id, delegator_id: ALICE.id, delegate_id: BOB.id, valid_until: END, ...more });
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }, { timeout: 5000 }));
const clear = (id: string) => ({ id, data: { valid_until: '' } });

describe('an update no form asked about: a list cell, the record page, a bulk edit', () => {
  it('going back sends nothing', async () => {
    const { write, sent } = guarded([row('d1')]);
    const outcome = write([clear('d1')]);
    expect(await sentence()).toBe('From now on, every new approval assigned to Alice Chen personally goes to Bob Li, until you end this delegation.');
    expect(sent).not.toHaveBeenCalled();
    await press('Set an end date');
    expect(await outcome).toBe('WRITE_CANCELLED');
    expect(sent).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('saving sends it once', async () => {
    const { write, sent } = guarded([row('d1')]);
    const outcome = write([clear('d1')]);
    await press('Save without an end date');
    expect(await outcome).toBe('saved');
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Array<Record<string, unknown>>, { id: string; data: Record<string, unknown> }]>([
    ['another field', [row('d1')], { id: 'd1', data: { reason: 'x' } }],
    ['an end that moves', [row('d1')], { id: 'd1', data: { valid_until: '2027-03-01T00:00:00.000Z' } }],
    ['one that had no end', [row('d1', { valid_until: null })], clear('d1')],
    ["someone else's", [row('d1', { delegator_id: 'u_other' })], clear('d1')],
  ])('%s is sent at once', async (_name, stored, record) => {
    const { write, sent } = guarded(stored);
    expect(await write([record])).toBe('saved');
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('asks once about several', async () => {
    const { write, sent } = guarded([row('d1'), row('d2'), row('d3', { valid_until: null })]);
    const outcome = write([clear('d1'), clear('d2'), clear('d3')]);
    expect(await sentence()).toMatch(/^These delegations will have no end date\./);
    await press('Save without an end date');
    expect(await outcome).toBe('saved');
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('asks one after the other about two at the same time', async () => {
    const { write, sent } = guarded([row('d1'), row('d2')]);
    const first = write([clear('d1')]);
    const second = write([clear('d2')]);
    await press('Set an end date');
    expect(await first).toBe('WRITE_CANCELLED');
    await press('Save without an end date');
    expect(await second).toBe('saved');
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('does not ask again about a save its form asked about, also when it is sent twice, and asks anew after it is stored', async () => {
    const { write, find, onAnswer } = guarded([row('d1')]);
    await press('Ask');
    await press('Save without an end date');
    expect(onAnswer).toHaveBeenCalledWith('save');
    expect(await write([clear('d1')], false)).toBe('saved');
    expect(await write([clear('d1')])).toBe('saved');
    expect(find).not.toHaveBeenCalled();
    void write([clear('d1')]);
    await vi.waitFor(() => expect(find).toHaveBeenCalledTimes(1));
  });

  it('sends nothing when the app is left with the question open', async () => {
    const { write, sent, view } = guarded([row('d1')]);
    const outcome = write([clear('d1')]);
    await sentence();
    view.unmount();
    expect(await outcome).toBe('WRITE_CANCELLED');
    expect(sent).not.toHaveBeenCalled();
  });
});
