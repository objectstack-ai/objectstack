// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48305 — the refresh signal reads the app's translations again.
 *
 * An object's own label reaches the page with its document, which the server
 * answers in the reader's language. A form section's heading does not: only the
 * app's translation bundle holds it (`_sections`), and that bundle is read once
 * per language. After an install the signal refetched the metadata alone, so the
 * new app's headings stayed in the authored language until the page was reloaded.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createI18n, I18nProvider, transformSpecTranslations, useI18nContext, useObjectLabel } from '@object-ui/i18n';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { MetadataProvider } from '../MetadataProvider';
import { drain, servedAdapter, servedLists } from './metadataRenderCount.harness';

/** Each object's heading, in one language. */
type Headings = Record<string, string>;

const bundleOf = (headings: Headings) =>
  transformSpecTranslations({
    objects: Object.fromEntries(
      Object.entries(headings).map(([object, label]) => [object, { label: object, fields: {}, _sections: { basics: { label } } }]),
    ),
  } as never);

function Heading({ object }: { object: string }) {
  const { sectionLabel } = useObjectLabel();
  return <h3 data-testid={object}>{sectionLabel(object, 'basics', 'Basics')}</h3>;
}

function LanguageMenu() {
  const { changeLanguage } = useI18nContext();
  return ['zh-Hans', 'ja'].map((language) => (
    <button key={language} onClick={() => void changeLanguage(language)}>{language}</button>
  ));
}

/** `server`: what it holds by language, which a case changes as an install does. */
async function openConsole(server: Record<string, Headings>) {
  const loadLanguage = vi.fn(async (language: string) => bundleOf(server[language] ?? {}));
  const adapter = servedAdapter(servedLists({ app: [] }));
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false })} loadLanguage={loadLanguage}>
      <MetadataProvider adapter={adapter}>
        <LanguageMenu />
        <Heading object="crm_lead" />
        <Heading object="hr_leave" />
      </MetadataProvider>
    </I18nProvider>,
  );
  await drain();
  return loadLanguage;
}

async function pickLanguage(language: string) {
  fireEvent.click(screen.getByText(language));
  await drain();
}

async function signal() {
  act(() => emitMetadataRefresh());
  await drain();
}

const heading = (object: string) => screen.getByTestId(object).textContent;

afterEach(cleanup);

describe('the refresh signal and the app translations (objectstack#48305)', () => {
  it('shows the headings of an app installed after the page was opened', async () => {
    const server = { 'zh-Hans': { crm_lead: '基本信息' } as Headings };
    await openConsole(server);
    expect(heading('crm_lead')).toBe('基本信息');
    expect(heading('hr_leave')).toBe('Basics');

    server['zh-Hans'].hr_leave = '请假信息';
    await signal();
    expect(heading('hr_leave')).toBe('请假信息');
    expect(heading('crm_lead')).toBe('基本信息');
  });

  it('shows the changed heading of an app updated in place', async () => {
    const server = { 'zh-Hans': { crm_lead: '基本信息' } };
    await openConsole(server);

    server['zh-Hans'].crm_lead = '线索概况';
    await signal();
    expect(heading('crm_lead')).toBe('线索概况');
  });

  it('reads the language on the screen once for each signal', async () => {
    const loadLanguage = await openConsole({ 'zh-Hans': { crm_lead: '基本信息' } });
    expect(loadLanguage.mock.calls).toEqual([['zh-Hans']]);

    await signal();
    expect(loadLanguage.mock.calls).toEqual([['zh-Hans'], ['zh-Hans']]);
  });

  it('reads a language seen before the install again on the switch back to it', async () => {
    const server = {
      'zh-Hans': { crm_lead: '基本信息' } as Headings,
      ja: { crm_lead: '基本情報' } as Headings,
    };
    await openConsole(server);
    await pickLanguage('ja');
    expect(heading('crm_lead')).toBe('基本情報');

    server['zh-Hans'].hr_leave = '请假信息';
    server.ja.hr_leave = '休暇情報';
    await signal();
    expect(heading('hr_leave')).toBe('休暇情報');

    await pickLanguage('zh-Hans');
    expect(heading('hr_leave')).toBe('请假信息');
  });
});
