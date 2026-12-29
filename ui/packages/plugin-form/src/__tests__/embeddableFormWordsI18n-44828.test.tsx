/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — what the embeddable form says where its author wrote no
 * `texts`, in the page's language; an author's own text still wins. Then a
 * language that is not there yet, and one that cannot be fetched.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import koPack from '@object-ui/i18n/locales/ko';
import ruPack from '@object-ui/i18n/locales/ru';
import frPack from '@object-ui/i18n/locales/fr';
import { registerAllFields } from '@object-ui/fields';

// A catalogue the server no longer has: its request is refused, as it is for a
// tab left open across a deployment. The namespace's own loader does the rest.
vi.mock('../../../i18n/src/namespaces/block-words/ru', () => {
  throw new Error('404');
});

import { EmbeddableForm, type EmbeddableFormConfig } from '../EmbeddableForm';

registerAllFields();
// These as a page that has not opened the form yet knows them: the packs alone.
registerBuiltInLocale('ko', koPack);
registerBuiltInLocale('ru', ruPack);
registerBuiltInLocale('fr', frPack);

afterEach(cleanup);

const providerFor = (language: string) =>
  function Provider({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

const EN = {
  required: '* Required field', secure: 'Your information is transmitted securely and only used to respond to your request.',
  powered: 'Powered by ObjectStack', consent: 'I agree to the privacy policy.', policy: 'Privacy policy',
  consentRequired: 'Please accept the privacy policy to continue.',
  tooFast: 'Please take a moment to review your answers before submitting.',
  failed: 'Failed to submit form. Please try again.', submit: 'Submit', submitting: 'Submitting…',
  title: 'Thank you!', message: 'Your submission has been received successfully.',
  another: 'Submit Another Response', redirecting: 'Redirecting in 30 seconds…',
};
const ZH: typeof EN = {
  required: '* 必填项', secure: '您的信息会安全传输，并且只用于处理您的请求。',
  powered: '由 ObjectStack 提供技术支持', consent: '我同意隐私政策。', policy: '隐私政策',
  consentRequired: '请先同意隐私政策再继续。', tooFast: '请先花点时间检查您填写的内容，再提交。',
  failed: '表单提交失败，请重试。', submit: '提交', submitting: '提交中…',
  title: '感谢您的提交！', message: '我们已成功收到您的信息。', another: '再提交一份', redirecting: '将在 30 秒后跳转…',
};

function form(create: () => Promise<unknown>, more: Partial<EmbeddableFormConfig> = {}) {
  const config: EmbeddableFormConfig = {
    formId: 'f',
    objectName: 'lead',
    customFields: [{ name: 'note', label: 'Note', type: 'text' } as never],
    minFillTime: 0,
    ...more,
  };
  return <EmbeddableForm config={config} dataSource={{ create } as never} />;
}

describe.each([
  ['Chinese', providerFor('zh-CN'), ZH],
  ['English', providerFor('en'), EN],
  ['no provider', undefined, EN],
] as const)('the embeddable form in %s', (_name, wrapper, w) => {
  const press = async () => fireEvent.click(await screen.findByRole('button', { name: w.submit }));

  it('around its fields, and when consent is missing', async () => {
    render(form(vi.fn(), { consent: { required: true, privacyUrl: 'https://p.example' } }), { wrapper });
    for (const words of [w.required, w.secure, w.powered, w.policy]) expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.getByRole('checkbox').closest('label')).toHaveTextContent(w.consent);
    await press();
    expect(await screen.findByText(w.consentRequired)).toBeInTheDocument();
  });

  it('sent too fast, and refused for no reason given or for one', async () => {
    render(form(vi.fn(), { minFillTime: 60_000 }), { wrapper });
    await press();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(w.tooFast));
    cleanup();
    render(form(() => Promise.reject('no')), { wrapper });
    await press();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(w.failed));
    cleanup();
    render(form(() => Promise.reject(new Error(''))), { wrapper });
    await press();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(w.failed));
    cleanup();
    render(form(() => Promise.reject(new Error('Quota reached.'))), { wrapper });
    await press();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Quota reached.'));
  });

  it('while it is sent, and received', async () => {
    let received: (v: unknown) => void = () => {};
    const create = () => new Promise((resolve) => { received = resolve; });
    render(
      form(create, { allowMultiple: true, thankYouPage: { redirectUrl: '/done', redirectDelay: 30_000 } }),
      { wrapper },
    );
    await press();
    expect((await screen.findAllByText(w.submitting)).length).toBeGreaterThan(0);
    received({});
    for (const words of [w.title, w.message, w.another, w.redirecting]) {
      expect(await screen.findByText(words)).toBeInTheDocument();
    }
  });

  it('an author’s own text wins', () => {
    render(form(vi.fn(), { texts: { requiredHint: 'R', secureNotice: 'S', poweredBy: 'P', submit: 'Go' } }), { wrapper });
    for (const words of ['R', 'S', 'P']) expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText(w.required)).toBeNull();
  });
});

describe('a language that is not there yet', () => {
  it('leaves its lines empty until it arrives, never English', async () => {
    const { container } = render(form(vi.fn()), { wrapper: providerFor('ko') });
    expect(container.textContent).not.toContain(EN.required);
    expect(await screen.findByText('* 필수 항목')).toBeInTheDocument();
  });

  it('draws them in English when it cannot be fetched', async () => {
    render(form(vi.fn()), { wrapper: providerFor('ru') });
    expect(await screen.findByText(EN.required)).toBeInTheDocument();
  });

  it('takes no consent before the sentence is there', async () => {
    render(form(vi.fn(), { consent: { required: true } }), { wrapper: providerFor('fr') });
    expect(screen.getByRole('checkbox')).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeEnabled());
    expect(screen.getByRole('checkbox').closest('label')).toHaveTextContent('J’accepte');
  });
});
