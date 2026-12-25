// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #43942: ending a membership ends three things for good, the person's API
// keys, calendar links and connected apps (`membership-ended-session.ts` in
// plugin-auth). The question before each action names all three in every
// language, and so does the description an AI assistant reads. The console's own
// two dialogs are held by `organization-namespace-3546.test.tsx` in
// `ui/packages/i18n`.

import { describe, expect, it } from 'vitest';
import { SetupAppTranslations } from '../apps/translations/setup.translation.js';
import { SysMember } from './sys-member.object.js';
import { SysOrganization } from './sys-organization.object.js';

const ACTIONS = [
  ['sys_member', SysMember, 'remove_member'],
  ['sys_organization', SysOrganization, 'leave_organization'],
] as const;

/** Per language: how it names API keys, calendar links and connected apps. */
const THREE: Record<string, readonly RegExp[]> = {
  en: [/API keys/, /calendar links/, /connected apps/],
  'zh-CN': [/API 密钥/, /日历链接/, /已连接的应用/],
  'zh-Hant': [/API 金鑰/, /行事曆連結/, /已連接的應用程式/],
  'ja-JP': [/API キー/, /カレンダーリンク/, /接続済みアプリ/],
  ko: [/API 키/, /캘린더 링크/, /연결된 앱/],
  de: [/API-Schlüssel/, /Kalenderlinks/, /verbundenen Apps/],
  fr: [/clés API/, /liens d’agenda/, /applications connectées/],
  'es-ES': [/claves de API/, /enlaces de calendario/, /aplicaciones conectadas/],
  'pt-BR': [/chaves de API/, /links de calendário/, /aplicativos conectados/],
  ru: [/API-ключи/, /ссылки на календарь/, /подключённые приложения/],
  ar: [/مفاتيح API/, /روابط التقويم/, /التطبيقات المتصلة/],
};

describe('ending a membership names what ends for good (#43942)', () => {
  it('reads every language the package serves', () => {
    expect(Object.keys(THREE).sort()).toEqual(Object.keys(SetupAppTranslations).sort());
  });

  it.each(Object.entries(THREE))('the question, %s', (locale, words) => {
    const objects = SetupAppTranslations[locale]?.objects as
      Record<string, { _actions?: Record<string, { confirmText?: string }> }> | undefined;
    for (const [object, , action] of ACTIONS) {
      const text = objects?.[object]?._actions?.[action]?.confirmText;
      for (const word of words) expect(text, `${object}.${action}`).toMatch(word);
    }
  });

  it.each(ACTIONS)('%s: what an AI assistant reads', (_object, definition, name) => {
    const action = definition.actions?.find((a) => a.name === name);
    for (const word of THREE.en!) expect(action?.ai?.description).toMatch(word);
  });
});
