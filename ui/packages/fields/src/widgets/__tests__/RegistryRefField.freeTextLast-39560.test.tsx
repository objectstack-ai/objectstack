/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The fillable arm of `RegistryRefField` (`notification-topic` /
 * `notification-channel`) ranks a real match above the "Use «text»" row
 * (objectstack#39560).
 *
 * The arm offers whatever the person types as a free-text row, and the list it
 * draws is only a suggestion. The row used to lead the list whenever no
 * option's VALUE equalled the text, so typing part of a listed value, a
 * value in another case, or the words a listed value is shown by left the row
 * first and highlighted, and Enter stored the typed text: a topic or channel
 * nobody has. These pins hold the ranking that replaces it:
 *
 *  - a listed option whose label or value IS the text (any case) comes first,
 *    then one that starts with it, then one that only contains it; options of
 *    one rank keep the door's order;
 *  - the free-text row comes LAST, so the row Enter commits is a listed value
 *    whenever one matches;
 *  - CONTROL: with no match the free-text row is the only one, and Enter still
 *    commits the typed text exactly as written.
 *
 * What a pick writes is unchanged: the listed option's VALUE, or the typed
 * text, never a label (the file header's "No arm writes anything but a name
 * the person picked or typed").
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { SchemaRendererProvider } from '@object-ui/react';
import { NotificationTopicField, NotificationChannelField } from '../RegistryRefField';

const ANSWER = {
  success: true,
  data: {
    topics: [
      { value: '*', wildcard: true, sources: [] },
      { value: 'approval.requested', wildcard: false, sources: ['platform'] },
      { value: 'invoice.paid', wildcard: false, sources: ['flow'] },
      { value: 'paid.reminder', wildcard: false, sources: ['flow'] },
      { value: 'paid', wildcard: false, sources: ['stored'] },
    ],
    channels: [
      { value: '*', wildcard: true, configured: true },
      { value: 'inbox', wildcard: false, configured: true },
      { value: 'push', wildcard: false, configured: false },
    ],
  },
};

function mount(Widget: typeof NotificationTopicField, testId: string) {
  // A fresh fetch function per mount: the door's answer is shared per fetch
  // function, so each test reads its own.
  const apiFetch = vi.fn(async () => new Response(JSON.stringify(ANSWER), { status: 200 }));
  const onChange = vi.fn();
  render(
    <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
      <Widget value="" onChange={onChange} field={{ name: 'x', type: 'text' } as any} />
    </SchemaRendererProvider>,
  );
  return { onChange, trigger: () => screen.findByTestId(testId) };
}

async function typeIn(Widget: typeof NotificationTopicField, testId: string, text: string) {
  const user = userEvent.setup();
  const mounted = mount(Widget, testId);
  await user.click(await mounted.trigger());
  await user.keyboard(text);
  await screen.findAllByRole('option');
  return { user, onChange: mounted.onChange };
}

function optionTexts(): string[] {
  return within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent ?? '');
}

afterEach(() => cleanup());

describe('the fillable arm ranks a real match above the free-text row (objectstack#39560)', () => {
  it('typing the start of a listed value: the value first, the free-text row last, Enter stores the value', async () => {
    const { user, onChange } = await typeIn(NotificationTopicField, 'preference-option-topics', 'approval');
    expect(optionTexts()).toEqual(['approval.requested', 'Use "approval"']);

    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('approval.requested');
  });

  it('typing a listed value in another case: the value first, Enter stores the listed spelling', async () => {
    const { user, onChange } = await typeIn(NotificationChannelField, 'preference-option-channels', 'Inbox');
    expect(optionTexts()).toEqual(['inbox', 'Use "Inbox"']);

    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('inbox');
  });

  it('typing the words a value is shown by: that value first, Enter stores its VALUE, never the words', async () => {
    const { user, onChange } = await typeIn(NotificationTopicField, 'preference-option-topics', 'All topics');
    const texts = optionTexts();
    expect(texts[0]).toBe('All topics (*)');
    expect(texts.at(-1)).toBe('Use "All topics"');

    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('*');
  });

  it('ranks exact, then prefix, then contains; the free-text row is never offered for an exact value', async () => {
    // The door lists `invoice.paid` (contains) before `paid.reminder` (prefix)
    // before `paid` (exact); the ranking turns that around.
    await typeIn(NotificationTopicField, 'preference-option-topics', 'paid');
    expect(optionTexts()).toEqual(['paid', 'paid.reminder', 'invoice.paid']);
  });

  it('an option of one rank keeps the door’s order, and the free-text row follows them all', async () => {
    await typeIn(NotificationTopicField, 'preference-option-topics', 'i');
    // `invoice.paid` alone starts with "i"; the wildcard's words ("All
    // topics"), `paid.reminder` and `paid` only contain it, and stay in the
    // door's order behind it. `approval.requested` holds no "i" at all.
    expect(optionTexts()).toEqual([
      'invoice.paid',
      'All topics (*)',
      'paid.reminder',
      'paid',
      'Use "i"',
    ]);
  });

  it('CONTROL — with no match the free-text row is the only one, and Enter stores the typed text as written', async () => {
    const { user, onChange } = await typeIn(NotificationTopicField, 'preference-option-topics', 'Invoices.Overdue');
    expect(optionTexts()).toEqual(['Use "Invoices.Overdue"']);

    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Invoices.Overdue');
  });
});
