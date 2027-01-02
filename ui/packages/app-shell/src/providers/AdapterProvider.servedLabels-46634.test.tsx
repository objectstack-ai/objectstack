/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46634 — a label changed in Studio reaches the screen: the
 * definition the adapter reads is what the provider hands to the label
 * lookups. The wire itself, from a real adapter read to a rendered label.
 */

// The source loads these lazily; pay that load at collection, not inside a case's clocked window.
import '@objectstack/spec/kernel';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { createI18n, I18nProvider, useObjectLabel, withSourceLanguage } from '@object-ui/i18n';
import { subscribeMetadataRefresh } from '../assistant/assistantBus';
import { useFieldDisplayTranslationBuffer } from '../views/metadata-admin/inspectors/fieldDisplayTranslation';
import { AdapterProvider } from './AdapterProvider';

const SHIPPED: Record<string, string> = { en: 'Email', 'zh-CN': '邮箱', 'zh-Hans': '邮箱' };

function EmailLabel() {
  return <span data-testid="label">{useObjectLabel().fieldLabel('contact', 'email', 'fallback')}</span>;
}

/** A page in `language` of a deployment written in `source`, over an adapter whose server serves `label()`. */
async function page(language: string, label: () => string, source = 'en', children?: React.ReactNode) {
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
    resources: { [language]: withSourceLanguage(bundle, source) },
  });
  const view = render(
    <I18nProvider instance={instance}>
      <AdapterProvider adapter={adapter}>
        <EmailLabel />
        {children}
      </AdapterProvider>
    </I18nProvider>,
  );
  const read = () => act(async () => { await adapter.getObjectSchema('contact'); });
  return { adapter, instance, read, view };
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

  // Studio stores these edits as the language's translation, while the reader is
  // one of the source language: the served text decides what they see.
  it.each([
    ['a Chinese source under another spelling', 'zh-Hans', 'zh-CN', '邮箱', '工作邮箱'],
    ['a Chinese source over an English own label', 'zh-CN', 'zh-CN', 'Email', '工作邮箱'],
    ['an English source whose package words differ from the own label', 'en', 'en', 'E-mail address', 'Work email'],
  ])('shows a name Studio saved as a translation at once: %s', async (_case, language, source, own, typed) => {
    let served = own;
    const client = {
      list: vi.fn().mockResolvedValue([]),
      layered: vi.fn().mockResolvedValue({ effective: null, code: null, overlay: null }),
      save: vi.fn().mockResolvedValue({ draftVersion: 'd1' }),
      // What the server serves in this language once the pair's translation is live.
      publish: vi.fn(async () => { served = typed; return {}; }),
      reset: vi.fn().mockResolvedValue({}),
    };
    const readLocales = async () => ({ codes: ['en', 'zh-CN'], defaultLocale: source, sourceLocale: source });
    const pairFor = async () => 'crm.custom';
    const studio: { current: ReturnType<typeof useFieldDisplayTranslationBuffer> | null } = { current: null };
    const Studio = () => {
      const buffer = useFieldDisplayTranslationBuffer({ active: true, label: 'Contact', order: 2, pairFor, client, locale: 'en-US', readLocales });
      React.useImperativeHandle(studio, () => buffer);
      return null;
    };
    const { adapter, read } = await page(language, () => served, source, <Studio />);
    // The console's metadata provider drops the adapter's reads on this pulse.
    const unsubscribe = subscribeMetadataRefresh(() => adapter.clearCache({ keepServed: true }));
    await read();
    await vi.waitFor(() => expect(studio.current!.sink.language).not.toBeNull());
    act(() => studio.current!.sink.stage('contact', 'email', { label: typed }));
    await act(async () => { expect(await studio.current!.save()).toEqual({ kind: 'saved' }); });
    expect(client.publish).toHaveBeenCalledWith('translation', expect.any(String), expect.anything());
    // The read behind the save lands on its own.
    await waitFor(() => expect(shown()).toBe(typed));
    unsubscribe();
  });

  it('forgets the kept texts when it unmounts: the i18n store lives on', async () => {
    const { instance, read, view } = await page('en', () => 'Work email');
    await read();
    expect(shown()).toBe('Work email');
    view.unmount();
    render(<I18nProvider instance={instance}><EmailLabel /></I18nProvider>);
    expect(shown()).toBe('Email');
  });

  it('forgets the kept texts with the adapter’s cache', async () => {
    let label = 'Work email';
    const { adapter, read } = await page('en', () => label);
    await read();
    expect(shown()).toBe('Work email');
    label = 'Email';
    await act(async () => adapter.clearCache());
    expect(shown()).toBe('Email');
    await read();
    expect(shown()).toBe('Email');
  });
});
