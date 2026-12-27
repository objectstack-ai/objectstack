// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #44392: the question before leaving an organization, and the help under the
// manager's email when a person is added, say "system" in every language. An
// organization has one system, and "environment" is the word of developers and
// operators. The console's own packs are held by
// `customer-system-noun-44163.test.ts` in `ui/packages/i18n`.

import { describe, expect, it } from 'vitest';
import { SetupAppTranslations } from './setup.translation.js';

/** Per language: the word these two texts say, and the one they do not. */
const WORDS: Record<string, readonly [system: RegExp, environment: RegExp]> = {
  en: [/system/i, /environment/i],
  'zh-CN': [/系统/, /环境/],
  'zh-Hant': [/系統/, /環境/],
  'ja-JP': [/システム/, /環境/],
  ko: [/시스템/, /환경/],
  de: [/system/i, /umgebung/i],
  fr: [/système/i, /environnement/i],
  'es-ES': [/sistema/i, /entorno/i],
  'pt-BR': [/sistema/i, /ambiente/i],
  ru: [/систем/i, /сред|окружени/i],
  ar: [/نظام/, /بيئ/],
};

type Actions = Record<string, { confirmText?: string; params?: Record<string, { helpText?: string }> }>;

function texts(locale: string): Record<string, string | undefined> {
  const objects = SetupAppTranslations[locale]?.objects as Record<string, { _actions?: Actions }> | undefined;
  return {
    leave: objects?.sys_organization?._actions?.leave_organization?.confirmText,
    manager: objects?.sys_user?._actions?.add_sso_user?.params?.manager?.helpText,
  };
}

describe('leaving an organization and adding a person say system, not environment (#44392)', () => {
  it('reads every locale the package serves', () => {
    expect(Object.keys(WORDS).sort()).toEqual([...Object.keys(SetupAppTranslations)].sort());
  });

  it.each(Object.entries(WORDS))('%s', (locale, [system, environment]) => {
    for (const [name, text] of Object.entries(texts(locale))) {
      expect(text, name).toMatch(system);
      expect(text, name).not.toMatch(environment);
    }
  });
});
