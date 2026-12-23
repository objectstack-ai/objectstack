// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack-ai/objectstack#27756 — the public `/f/:slug` route printed the
 * loader's English throw, `Failed to load form (STATUS): BODY`, to an
 * anonymous visitor in every session language, server body included.
 *
 * A 404 from the public resolver draws one sentence written for a visitor
 * (`publicForm.unavailable`), the same for a form that never existed and one
 * that is switched off, with no "Go back": a guest from a shared link has no
 * console page behind it. The internal route keeps the console's own not-found
 * state, whose "view in this app" means nothing to a guest. A submit answered
 * 404 (the form was switched off after it was opened) says the same sentence.
 * Every other failure keeps a banner, in the session language
 * (`form.errorLoading`), and the server body never reaches the page.
 *
 * No `I18nProvider` is wrapped around the route, for the reason
 * `FormPage.chromeI18n-11039.test.tsx` gives: `createI18n` registers the
 * process-global instance every unwrapped consumer reads.
 */

import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** A server body no visitor may see; the cases assert it never renders. */
const SERVER_DETAIL = 'No public form configured at /forms/no_such_slug';

/** Answers the public resolver with `status`; nothing else is reachable. */
function stubResolver(status: number) {
  return vi.fn(async (url: string) => {
    if (!String(url).includes('/forms/no_such_slug')) throw new Error(`unstubbed fetch: ${url}`);
    const body = { code: status === 404 ? 'FORM_NOT_FOUND' : 'INTERNAL_ERROR', error: SERVER_DETAIL };
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: 'Error',
      json: async () => body,
      text: async () => JSON.stringify(body),
    } as unknown as Response;
  });
}

function renderMissingPublicForm() {
  return render(
    <MemoryRouter initialEntries={['/f/no_such_slug']}>
      <Routes>
        <Route path="/f/:slug" element={<FormPage mode="public" />} />
      </Routes>
    </MemoryRouter>,
  );
}

function inLanguage(language: string) {
  createI18n({ defaultLanguage: language, detectBrowserLanguage: false });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const SENTENCE = {
  zh: '此表单不存在，或已停止接受提交。',
  en: 'This form does not exist or no longer accepts responses.',
};

/** The form as it was when the visitor opened it; its submit answers `status`. */
function stubClosedAfterOpening(status: number, body: unknown) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const post = init?.method === 'POST';
    const answer = post
      ? body
      : {
          slug: 'no_such_slug',
          object: 'inquiry',
          label: '联系我们',
          form: { type: 'simple', sections: [{ fields: ['name'] }] },
          objectSchema: { name: 'inquiry', fields: { name: { type: 'text', label: '姓名' } } },
        };
    return {
      ok: !post,
      status: post ? status : 200,
      statusText: post ? 'Refused' : 'OK',
      json: async () => answer,
      text: async () => JSON.stringify(answer),
    } as unknown as Response;
  });
}

async function submitAndReadBanner(submitName: string): Promise<string> {
  await userEvent.type(await screen.findByLabelText('姓名'), '王芳');
  await userEvent.click(screen.getByRole('button', { name: submitName }));
  await waitFor(() => expect(document.querySelector('[id^="form-error:"]')).not.toBeNull());
  return document.querySelector('[id^="form-error:"]')?.textContent ?? '';
}

describe('FormPage: a missing public form tells the visitor so in one sentence (#27756)', () => {
  it('zh: the sentence is the zh pack\'s, and no English reaches the page', async () => {
    inLanguage('zh');
    vi.stubGlobal('fetch', stubResolver(404));
    renderMissingPublicForm();

    const state = await screen.findByTestId('form-not-found');
    expect(state.textContent).toBe(SENTENCE.zh);
    expect(document.body.textContent).not.toMatch(/[A-Za-z]{3,}/);
  });

  it('en: the same sentence in English, with no "Go back" for the guest', async () => {
    inLanguage('en');
    vi.stubGlobal('fetch', stubResolver(404));
    renderMissingPublicForm();

    const state = await screen.findByTestId('form-not-found');
    expect(state.textContent).toBe(SENTENCE.en);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Failed to load form');
    expect(document.body.textContent).not.toContain(SERVER_DETAIL);
  });

  it('CONTROL: a failure that is not a 404 keeps a banner, in zh, without the server body', async () => {
    inLanguage('zh');
    vi.stubGlobal('fetch', stubResolver(500));
    renderMissingPublicForm();

    const banner = await screen.findByTestId('form-load-failed');
    expect(banner).toHaveTextContent('表单加载失败');
    expect(screen.queryByTestId('form-not-found')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[A-Za-z]{3,}/);
  });
});

describe('FormPage: a public form switched off after it was opened says the same sentence on submit', () => {
  afterEach(() => vi.mocked(toast.error).mockClear());

  for (const [language, submitName] of [['zh', '提交'], ['en', 'Submit']] as const) {
    it(`${language}: the banner and the toast say it, never the server's text, and the answers stay`, async () => {
      inLanguage(language);
      vi.stubGlobal('fetch', stubClosedAfterOpening(404, {
        code: 'FORM_NOT_FOUND',
        error: SERVER_DETAIL,
        // Even a sentence the server marks for the reader: it is the page's to say.
        userMessage: SERVER_DETAIL,
      }));
      renderMissingPublicForm();

      expect(await submitAndReadBanner(submitName)).toBe(SENTENCE[language]);
      expect(vi.mocked(toast.error).mock.calls.map((c) => c[0])).toEqual([SENTENCE[language]]);
      expect(document.body.textContent).not.toContain(SERVER_DETAIL);
      expect(screen.getByLabelText('姓名')).toHaveValue('王芳');
    });
  }

  it('CONTROL: a 429 submit still says the server\'s own sentence', async () => {
    inLanguage('zh');
    const sentence = '提交过于频繁，请稍后再试。';
    vi.stubGlobal('fetch', stubClosedAfterOpening(429, {
      error: { code: 'RATE_LIMIT_EXCEEDED', message: sentence },
    }));
    renderMissingPublicForm();
    expect(await submitAndReadBanner('提交')).toBe(sentence);
  });
});
