/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46634 — a label changed in Studio reaches the screen: the
 * definition the adapter reads is what the provider hands to the label
 * lookups. The wire itself, from a real adapter read to a rendered label.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { createI18n, I18nProvider, useObjectLabel, withSourceLanguage } from '@object-ui/i18n';
import { AdapterProvider } from './AdapterProvider';

const SHIPPED: Record<string, string> = { en: 'Email', 'zh-CN': '邮箱' };

function EmailLabel() {
  return <span data-testid="label">{useObjectLabel().fieldLabel('contact', 'email', 'fallback')}</span>;
}

/** A page in `language` of a deployment written in English, over an adapter whose server serves `label()`. */
async function page(language: string, label: () => string) {
  document.documentElement.lang = language;
  const fetch = async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = url.endsWith('/api/v1/discovery')
      ? { success: true, data: { capabilities: {}, routes: {} } }
      : { type: 'object', name: 'contact', item: { name: 'contact', fields: { email: { type: 'email', label: label() } } } };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const adapter = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch, autoReconnect: false });
  const bundle = { app: { fields: { contact: { email: SHIPPED[language] } } } };
  const instance = createI18n({
    defaultLanguage: language,
    detectBrowserLanguage: false,
    resources: { [language]: withSourceLanguage(bundle, 'en') },
  });
  const view = render(
    <I18nProvider instance={instance}>
      <AdapterProvider adapter={adapter}>
        <EmailLabel />
      </AdapterProvider>
    </I18nProvider>,
  );
  const read = () => act(async () => { await adapter.getObjectSchema('contact'); });
  return { adapter, read, view };
}

const shown = () => screen.getByTestId('label').textContent;

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('lang');
});

describe('AdapterProvider hands served definitions to the label lookups (objectstack#46634)', () => {
  it('shows a changed label in the source language, and the next change once it is read', async () => {
    let label = 'Work email';
    const { adapter, read } = await page('en', () => label);
    expect(shown()).toBe('Email');
    await read();
    expect(shown()).toBe('Work email');
    label = 'Office email';
    adapter.clearCache();
    await read();
    expect(shown()).toBe('Office email');
  });

  it("keeps another language's translation", async () => {
    const { read } = await page('zh-CN', () => 'Work email');
    await read();
    expect(shown()).toBe('邮箱');
  });
});
