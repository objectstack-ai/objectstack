// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47389 — Setup's entry for `sys_approval_action` and the page it opens carry
 * one name in every language. The menu reads the app bundle's
 * `nav_approval_actions` row (`@objectstack/platform-objects`), the page title
 * the object's plural label (this package's bundles), so the two are written in
 * different places and drifted apart: the menu said 审批历史, the page 审批动作.
 */

import { describe, expect, it } from 'vitest';
import * as apps from '@objectstack/platform-objects/apps';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { ApprovalsTranslations } from './translations/index.js';

const APP_BUNDLES: Record<string, any> = {
  en: apps.en, 'zh-CN': apps.zhCN, 'ja-JP': apps.jaJP, 'es-ES': apps.esES, 'zh-Hant': apps.zhHant,
  ar: apps.ar, fr: apps.fr, 'pt-BR': apps.ptBR, ru: apps.ru, de: apps.de, ko: apps.ko,
};

describe('the approval history has one name', () => {
  it('every language the objects ship in is compared', () => {
    expect(Object.keys(APP_BUNDLES).sort()).toEqual(Object.keys(ApprovalsTranslations).sort());
  });

  it.each(Object.keys(APP_BUNDLES))('%s: the menu entry and the page title agree', (locale) => {
    const menu = APP_BUNDLES[locale].apps.setup.navigation.nav_approval_actions.label;
    const page = (ApprovalsTranslations as Record<string, any>)[locale].objects.sys_approval_action.pluralLabel;
    expect(page).toBe(menu);
  });

  it('the authored English label is the bundle\'s', () => {
    expect(SysApprovalAction.pluralLabel).toBe(apps.en.apps?.setup?.navigation?.nav_approval_actions?.label);
  });
});
