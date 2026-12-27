/**
 * objectstack#43800: the console's second lookup of an app's labels reads the
 * reader's own language and never another one.
 *
 * The label handed in is the server's answer, which already walked the
 * fallback the app's package declared, or none when it declares no source
 * language. The store holds a second language's app text only when the reader
 * used that language earlier in the page, so walking to it gave a page that
 * was switched other labels than the same page after a reload. Each case
 * compares the two.
 */
import { describe, it, expect } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { I18nProvider, useI18nContext, useObjectTranslation } from '../provider';
import { useObjectLabel } from '../useObjectLabel';

/** An app authored in Chinese with one English translation, as each language's bundle is served. */
const SERVED: Record<string, Record<string, unknown>> = {
  en: {
    app: {
      objects: {
        gd_ticket: {
          label: 'Ticket',
          pluralLabel: 'Tickets',
          _actions: { close: { resultDialog: { fields: { no: 'Ticket number' } } } },
        },
      },
      fields: { gd_ticket: { priority: 'Priority' } },
      fieldOptions: { gd_ticket: { priority: { high: 'High' } } },
      packages: { 'com.example.gongdan': { name: 'Ticket desk' } },
      picklists: { gd_level: { label: 'Level' } },
    },
  },
  // Another app's Chinese rows: the namespace is there, these keys are not.
  'zh-CN': { app: { objects: { crm_account: { label: '客户' } } } },
};

const wrapper = (language: string) => ({ children }: { children: React.ReactNode }) =>
  React.createElement(I18nProvider, {
    config: { defaultLanguage: language, detectBrowserLanguage: false },
    persistLanguage: false,
    loadLanguage: async (lang: string) => SERVED[lang] ?? {},
    children,
  });

function open(language: string) {
  return renderHook(() => ({ labels: useObjectLabel(), i18n: useObjectTranslation().i18n, switchTo: useI18nContext().changeLanguage }), { wrapper: wrapper(language) }).result;
}

type Hook = ReturnType<typeof open>;

/** Every kind of read, each handed the text the server answers a Chinese reader with. */
function textsOf({ current: { labels } }: Hook) {
  return {
    object: labels.objectLabel({ name: 'gd_ticket', label: '工单' }),
    plural: labels.objectPluralLabel({ name: 'gd_ticket', label: '工单', pluralLabel: '工单' }),
    field: labels.fieldLabel('gd_ticket', 'priority', '优先级'),
    option: labels.fieldOptionLabel('gd_ticket', 'priority', 'high', '高'),
    package: labels.packageName({ id: 'com.example.gongdan', name: '工单管理' }),
    picklist: labels.picklistLabel('gd_level', '级别'),
    dialogField: labels.actionResultDialog('gd_ticket', 'close', { fields: [{ path: 'no', label: '工单编号' }] })?.fields?.[0]?.label,
  };
}

const AUTHORED = {
  object: '工单', plural: '工单', field: '优先级', option: '高', package: '工单管理', picklist: '级别', dialogField: '工单编号',
};
const ENGLISH = {
  object: 'Ticket', plural: 'Tickets', field: 'Priority', option: 'High', package: 'Ticket desk', picklist: 'Level', dialogField: 'Ticket number',
};

/** Until the app text of `language` is in the page's store: before that no app label is looked up at all. */
const loaded = (page: Hook, language: string) =>
  waitFor(() => expect(page.current.i18n.getResourceBundle(language, 'translation')?.app).toBeTruthy());

describe('switching the interface language shows what a reload shows (objectstack#43800)', () => {
  it('English, then Chinese in the same page: the authored labels, as after a reload', async () => {
    const page = open('en');
    await loaded(page, 'en');
    expect(textsOf(page)).toEqual(ENGLISH);
    await act(async () => { await page.current.switchTo('zh-CN'); });
    await loaded(page, 'zh-CN');

    const reloaded = open('zh-CN');
    await loaded(reloaded, 'zh-CN');
    expect(textsOf(reloaded)).toEqual(AUTHORED);
    expect(textsOf(page)).toEqual(textsOf(reloaded));
    // The premise: the English rows are still in the switched page's store.
    expect(page.current.i18n.getResourceBundle('en', 'translation').app.objects.gd_ticket.label).toBe('Ticket');
  });

  it('a row held under another code of the reader\'s own language still answers', async () => {
    const page = open('zh-CN');
    await loaded(page, 'zh-CN');
    act(() => {
      page.current.i18n.addResourceBundle('zh-Hans', 'translation', { app: { objects: { gd_ticket: { label: '工单（简体）' } } } }, true, true);
    });
    expect(textsOf(page).object).toBe('工单（简体）');
  });
});
