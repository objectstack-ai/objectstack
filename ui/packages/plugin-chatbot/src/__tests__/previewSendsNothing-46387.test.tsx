/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46387 — a chat block on a page drawn in a preview sends nothing,
 * says so and cannot be pressed; on the real page each of the same controls
 * still sends. One row per control that reaches the assistant from a block.
 *
 * `fireEvent` ignores `inert`, so the rows prove the block's own hold, and the
 * `inert` ancestor is asserted beside it.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { PreviewModeProvider, SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import '../renderer';

const SENTENCE = 'Messages are sent only on the real page, not in this preview.';
const THREAD = [
  { id: 'u1', role: 'user', content: 'What do the policies say?' },
  {
    id: 'a1',
    role: 'assistant',
    content: 'Three of the five are read so far.',
    turnEnd: { reason: 'time_limit', wrapUp: true, resumable: true, resumesLeft: 2, turnId: 'u1' },
  },
];

const fetchMock = vi.fn(async (..._args: unknown[]) => new Response('{}', { status: 503 }));

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.querySelectorAll('#floating-chatbot-portal').forEach((node) => node.remove());
});

function draw(type: string, previewing: boolean, language = 'en') {
  render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <PreviewModeProvider value={previewing}>
        <SchemaRendererProvider dataSource={{} as never}>
          <SchemaRenderer
            schema={{
              type: `plugin-chatbot:${type}`,
              api: '/api/v1/ai/chat',
              placeholder: 'Ask here',
              messages: THREAD,
              ...(type === 'chatbot-floating' ? { floatingConfig: { defaultOpen: true } } : {}),
            } as never}
          />
        </SchemaRendererProvider>
      </PreviewModeProvider>
    </I18nProvider>,
  );
}

const message = async () => {
  const box = await screen.findByPlaceholderText('Ask here');
  fireEvent.change(box, { target: { value: 'Close task 1' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  return box;
};
const press = (find: () => Promise<HTMLElement>) => async () => {
  const button = await find();
  fireEvent.click(button);
  return button;
};
const regenerate = press(() => screen.findByRole('button', { name: 'Regenerate' }));
const carryOn = press(() => screen.findByTestId('continue-turn-button'));

const CONTROLS: Array<[string, string, () => Promise<HTMLElement>]> = [
  ['chatbot', 'a message', message],
  ['chatbot-enhanced', 'a message', message],
  ['chatbot-enhanced', 'Regenerate', regenerate],
  ['chatbot-enhanced', 'Continue', carryOn],
  ['chatbot-floating', 'a message', message],
  ['chatbot-floating', 'Regenerate', regenerate],
  ['chatbot-floating', 'Continue', carryOn],
];

describe.each(CONTROLS)('%s, %s', (type, _control, use) => {
  it('sends nothing in a preview, and the block says so', async () => {
    draw(type, true);
    await waitFor(() => expect(screen.getByText(SENTENCE)).toBeVisible());
    let control!: HTMLElement;
    await act(async () => { control = await use(); });
    expect(control.closest('[inert]')).not.toBeNull();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing is sent: a send leaves within this time
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/ai/'))).toEqual([]);
  });

  it('still sends on the real page', async () => {
    draw(type, false);
    await act(async () => { await use(); });
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain('/api/v1/ai/chat'));
    expect(screen.queryByText(SENTENCE)).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
  });
});

describe('the held block', () => {
  it('says the sentence in the page\'s language', async () => {
    draw('chatbot', true, 'zh-Hans');
    await waitFor(() => expect(screen.getByText('这里是预览，消息只会在真实页面上发送。')).toBeVisible());
  });

  it('still closes a floating panel, which sends nothing', async () => {
    draw('chatbot-floating', true);
    fireEvent.click(await screen.findByTestId('floating-chatbot-close'));
    await waitFor(() => expect(screen.queryByPlaceholderText('Ask here')).toBeNull());
  });
});
