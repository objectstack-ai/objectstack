// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42899 — the composer's record chip never draws the internal
 * `object · id` pair: the first text it draws is the record's name, and a
 * record with no name to show is named by its object's label.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { AdapterCtx, MetadataCtx } from '@object-ui/react';
import { ChatFocusRow } from '../ChatFocusRow';
import type { ConversationFocus } from '../../../layout/chatFocus';

afterEach(cleanup);

const PROJECT = { name: 'crm_project', label: '项目', nameField: 'name', fields: { name: { type: 'text', label: '名称' } } };
const FOCUS: ConversationFocus = {
  focus: { object: 'crm_project', id: 'a4NuIeCFqy8QgG-G' },
  dismissed: false,
  unsent: true,
  dismiss: () => {},
  markSending: () => {},
};

function mount(findOne: () => Promise<unknown>, focus: ConversationFocus = FOCUS) {
  const getItem = vi.fn(async (type: string) => (type === 'object' ? PROJECT : null));
  return render(
    <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
      <AdapterCtx.Provider value={{ findOne } as never}>
        <MetadataCtx.Provider value={{ getItem } as never}>
          <ChatFocusRow focus={focus} />
        </MetadataCtx.Provider>
      </AdapterCtx.Provider>
    </I18nProvider>,
  );
}

const chip = () => screen.getByTestId('chat-focus-chip');

describe('the record chip names the record, never its internal pair (objectstack#42899)', () => {
  it('draws a placeholder while the record is read, then its name', async () => {
    let answer!: (row: unknown) => void;
    mount(() => new Promise((resolve) => { answer = resolve; }));

    // First render, and once the object definition is in: no text, and × works.
    expect(screen.getByTestId('chat-focus-loading')).toBeInTheDocument();
    expect(chip().textContent).toBe('');
    expect(screen.getByTestId('chat-focus-remove')).toBeEnabled();
    await waitFor(() => expect(chip()).toHaveAttribute('aria-label', expect.stringContaining('项目')));
    expect(chip().textContent).toBe('');
    expect(chip()).toHaveAttribute('aria-busy', 'true');

    await act(async () => answer({ id: 'a4NuIeCFqy8QgG-G', name: '华研 ERP 实施' }));
    expect(screen.getByTestId('chat-focus-name')).toHaveTextContent('华研 ERP 实施');
    expect(screen.queryByTestId('chat-focus-loading')).toBeNull();
    expect(chip()).not.toHaveAttribute('aria-busy');
  });

  it('names a record the user cannot read by its object', async () => {
    mount(() => Promise.reject(new Error('403')));
    await waitFor(() => expect(chip().textContent).toBe('项目'));
    expect(chip().textContent).not.toMatch(/crm_project|a4NuIeCFqy8QgG-G/);
  });

  it('draws the label the conversation stored at once, while the record is read', () => {
    mount(() => new Promise(() => {}), { ...FOCUS, label: '华研 ERP 实施' });
    expect(screen.getByTestId('chat-focus-name')).toHaveTextContent('华研 ERP 实施');
    expect(screen.queryByTestId('chat-focus-loading')).toBeNull();
  });
});
