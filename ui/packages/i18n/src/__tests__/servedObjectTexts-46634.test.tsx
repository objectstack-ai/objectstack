/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46634 — a label an administrator changed on an installed package
 * is what readers of the source language see; readers of any other language
 * keep the package's translation.
 *
 * Each case names the text the server serves in that language: the changed text
 * in every language (`labelCatalogs`, `@objectstack/spec`), which is why the
 * language decides here and not the served answer alone.
 */
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { createI18n } from '../i18n';
import { I18nProvider } from '../provider';
import { useObjectLabel } from '../useObjectLabel';
import { clearServedObjects, readsSourceText, recordServedObjects, withSourceLanguage } from '../servedObjectTexts';
import { transformSpecTranslations } from '../utils/spec-translations';

const EN = {
  objects: {
    sys_user: {
      label: 'User', pluralLabel: 'Users', description: 'A person who signs in.',
      fields: { email: { label: 'Email' }, status: { label: 'Status', options: { active: 'Active', left: 'Left' } } },
    },
  },
};
const ZH = {
  objects: {
    sys_user: {
      label: '用户', pluralLabel: '用户列表', description: '可以登录的人。',
      fields: { email: { label: '邮箱' }, status: { label: '状态', options: { active: '在职', left: '离职' } } },
    },
  },
};

const object = (texts: { label: string; pluralLabel: string; description: string; email: string; status: string; active: string; left: string }) => ({
  name: 'sys_user', label: texts.label, pluralLabel: texts.pluralLabel, description: texts.description,
  fields: {
    email: { type: 'email', label: texts.email },
    status: { type: 'select', label: texts.status, options: [{ value: 'active', label: texts.active }, { value: 'left', label: texts.left }] },
  },
});
const SERVED = {
  en: object({ label: 'User', pluralLabel: 'Users', description: 'A person who signs in.', email: 'Email', status: 'Status', active: 'Active', left: 'Left' }),
  zh: object({ label: '用户', pluralLabel: '用户列表', description: '可以登录的人。', email: '邮箱', status: '状态', active: '在职', left: '离职' }),
};
/** Every slot changed but `left`, so an option nobody touched is checked beside one somebody did. */
const CHANGED = {
  en: object({ label: 'Colleague', pluralLabel: 'Colleagues', description: 'Somebody who works here.', email: 'Work email', status: 'Standing', active: 'Here', left: 'Left' }),
  zh: object({ label: 'Colleague', pluralLabel: 'Colleagues', description: 'Somebody who works here.', email: 'Work email', status: 'Standing', active: 'Here', left: '离职' }),
};

type Language = 'en' | 'zh-Hans';
const BUNDLES = { en: EN, 'zh-Hans': ZH } as const;

function setup(language: Language, source: string | undefined, load = true) {
  const instance = createI18n({ defaultLanguage: language, detectBrowserLanguage: false });
  const loadBundle = () => instance.addResourceBundle(
    language, 'translation', withSourceLanguage(transformSpecTranslations(BUNDLES[language]), source), true, true,
  );
  if (load) loadBundle();
  const wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider instance={instance}>{children}</I18nProvider>;
  return { instance, loadBundle, wrapper };
}

function textsOf(labels: ReturnType<typeof useObjectLabel>) {
  const [active, left] = labels.translateOptions('sys_user', 'status', [
    { value: 'active', label: 'fallback' }, { value: 'left', label: 'fallback' },
  ]);
  return {
    label: labels.objectLabel({ name: 'sys_user', label: 'fallback' }),
    plural: labels.objectPluralLabel({ name: 'sys_user', label: 'fallback' }),
    description: labels.objectDescription({ name: 'sys_user', description: 'fallback' }),
    email: labels.fieldLabel('sys_user', 'email', 'fallback'),
    active: labels.fieldOptionLabel('sys_user', 'status', 'active', 'fallback'),
    options: [active.label, left.label],
  };
}

const PACKAGE_EN = { label: 'User', plural: 'Users', description: 'A person who signs in.', email: 'Email', active: 'Active', options: ['Active', 'Left'] };
const PACKAGE_ZH = { label: '用户', plural: '用户列表', description: '可以登录的人。', email: '邮箱', active: '在职', options: ['在职', '离职'] };
const OWN_TEXT = { label: 'Colleague', plural: 'Colleagues', description: 'Somebody who works here.', email: 'Work email', active: 'Here' };

afterEach(cleanup);

describe('objectstack#46634 — the changed label, per language', () => {
  it.each([
    ['source language, nothing changed', 'en', 'en', SERVED.en, PACKAGE_EN],
    ['source language, labels changed', 'en', 'en', CHANGED.en, { ...OWN_TEXT, options: ['Here', 'Left'] }],
    ['another language, nothing changed', 'zh-Hans', 'en', SERVED.zh, PACKAGE_ZH],
    ['another language, labels changed', 'zh-Hans', 'en', CHANGED.zh, PACKAGE_ZH],
    // A deployment written in Chinese: the same two rules, the other way round.
    ['Chinese source, nothing changed', 'zh-Hans', 'zh-CN', SERVED.zh, PACKAGE_ZH],
    ['Chinese source, labels changed', 'zh-Hans', 'zh-CN', CHANGED.zh, { ...OWN_TEXT, options: ['Here', '离职'] }],
    ['Chinese source read in English, labels changed', 'en', 'zh-CN', CHANGED.en, PACKAGE_EN],
    // A regional English console is a reader of `en`, and the reverse.
    ['source language with a region', 'en', 'en-US', CHANGED.en, { ...OWN_TEXT, options: ['Here', 'Left'] }],
    ['a server that names no source language', 'en', undefined, CHANGED.en, PACKAGE_EN],
  ] as const)('%s', (_case, language, source, served, expected) => {
    const { instance, wrapper } = setup(language, source);
    recordServedObjects(instance, language, [served]);
    const { result } = renderHook(() => useObjectLabel(), { wrapper });
    expect(textsOf(result.current)).toEqual(expected);
  });

  it.each([
    // One platform language in two spellings.
    ['zh-Hans', 'zh-CN', true],
    ['zh-CN', 'zh', true],
    ['en-US', 'en', true],
    // Traditional Chinese shares the base `zh` and is a language of its own.
    ['zh-Hant', 'zh', false],
    ['zh-TW', 'zh', false],
    ['zh', 'zh-Hant', false],
    ['zh-Hant', 'zh-CN', false],
    // A tag the platform has no language for: its base decides when one of the two names no region.
    ['en-GB', 'en', true],
    ['pt', 'pt-PT', true],
    ['th-TH', 'th', true],
    ['en-GB', 'en-US', false],
    ['pt-PT', 'pt-BR', false],
    ['de', 'en', false],
  ])('a reader in %s of a deployment written in %s reads the source text: %s', (language, source, expected) => {
    const instance = createI18n({
      defaultLanguage: language, detectBrowserLanguage: false, resources: { [language]: withSourceLanguage({ app: {} }, source) },
    });
    expect(readsSourceText(instance, language)).toBe(expected);
  });

  it('a text the bundle does not translate is the caller\'s fallback, so an empty one still asks whether it does', () => {
    const { instance, wrapper } = setup('en', 'en');
    recordServedObjects(instance, 'en', [{ name: 'sys_team', label: 'Team', fields: { name: { label: 'Name' } } }]);
    const { result } = renderHook(() => useObjectLabel(), { wrapper });
    expect(result.current.fieldLabel('sys_team', 'name', '')).toBe('');
    expect(result.current.objectLabel({ name: 'sys_team', label: 'Column title' })).toBe('Column title');
  });

  it('an answer asked in another language is not taken for this one', () => {
    const { instance, wrapper } = setup('en', 'en');
    recordServedObjects(instance, 'zh-Hans', [CHANGED.zh]);
    const { result } = renderHook(() => useObjectLabel(), { wrapper });
    expect(result.current.fieldLabel('sys_user', 'email', 'fallback')).toBe('Email');
  });

  it('a definition read without its fields keeps the fields already held; fields may be a list', () => {
    const { instance, wrapper } = setup('en', 'en');
    recordServedObjects(instance, 'en', [{ name: 'sys_user', label: 'User', fields: [{ name: 'email', label: 'Work email' }] }]);
    recordServedObjects(instance, 'en', [{ name: 'sys_user', label: 'Colleague' }]);
    const { result } = renderHook(() => useObjectLabel(), { wrapper });
    expect(result.current.fieldLabel('sys_user', 'email', 'fallback')).toBe('Work email');
    expect(result.current.objectLabel({ name: 'sys_user', label: 'fallback' })).toBe('Colleague');
  });
});

describe('objectstack#46634 — what is already on screen', () => {
  function mount(language: Language, load = true) {
    const { instance, loadBundle, wrapper: Wrapper } = setup(language, 'en', load);
    let renders = 0;
    const Label = () => {
      renders += 1;
      const { fieldLabel } = useObjectLabel();
      return <b data-testid="label">{React.useMemo(() => fieldLabel('sys_user', 'email', 'fallback'), [fieldLabel])}</b>;
    };
    render(<Wrapper><Label /></Wrapper>);
    return { instance, loadBundle, shown: () => screen.getByTestId('label').textContent, renders: () => renders };
  }

  it('follows a change, a second change, and the change taken back', () => {
    const { instance, shown } = mount('en');
    expect(shown()).toBe('Email');
    act(() => recordServedObjects(instance, 'en', [CHANGED.en]));
    expect(shown()).toBe('Work email');
    act(() => recordServedObjects(instance, 'en', [{ ...SERVED.en, fields: { email: { label: 'Mail' } } }]));
    expect(shown()).toBe('Mail');
    act(() => recordServedObjects(instance, 'en', [SERVED.en]));
    expect(shown()).toBe('Email');
  });

  it('follows a change of an object whose bundle leaves the package prefix off its name', () => {
    const { instance, wrapper: Wrapper } = setup('en', 'en');
    const Label = () => {
      const { fieldLabel } = useObjectLabel();
      return <b data-testid="label">{React.useMemo(() => fieldLabel('crm__sys_user', 'email', 'fallback'), [fieldLabel])}</b>;
    };
    render(<Wrapper><Label /></Wrapper>);
    expect(screen.getByTestId('label').textContent).toBe('Email');
    act(() => recordServedObjects(instance, 'en', [{ ...CHANGED.en, name: 'crm__sys_user' }]));
    expect(screen.getByTestId('label').textContent).toBe('Work email');
  });

  it('shows the changed label when the bundle lands after the object', () => {
    const { instance, loadBundle, shown } = mount('en', false);
    act(() => recordServedObjects(instance, 'en', [CHANGED.en]));
    act(() => { loadBundle(); });
    expect(shown()).toBe('Work email');
  });

  it('shows the package text again once the kept answers are cleared, and draws nothing for a reader who saw none', async () => {
    const { instance, shown } = mount('en');
    act(() => recordServedObjects(instance, 'en', [CHANGED.en]));
    expect(shown()).toBe('Work email');
    await act(async () => clearServedObjects(instance));
    expect(shown()).toBe('Email');
    cleanup();
    const plain = mount('en');
    act(() => recordServedObjects(plain.instance, 'en', [SERVED.en]));
    const drawn = plain.renders();
    await act(async () => clearServedObjects(plain.instance));
    expect(plain.renders()).toBe(drawn);
  });

  it('draws nothing again for an answer that changes no text, or for a reader of another language', () => {
    const en = mount('en');
    const drawn = en.renders();
    act(() => recordServedObjects(en.instance, 'en', [SERVED.en, { name: 'sys_team', label: 'Team' }]));
    act(() => recordServedObjects(en.instance, 'en', [SERVED.en]));
    expect(en.renders()).toBe(drawn);
    cleanup();
    const zh = mount('zh-Hans');
    const drawnZh = zh.renders();
    act(() => recordServedObjects(zh.instance, 'zh-Hans', [CHANGED.zh]));
    expect(zh.renders()).toBe(drawnZh);
  });
});
