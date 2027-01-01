// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47389, #47384 — each of Setup's approval entries and the page it opens carry
 * one name in every language. The menu reads the app bundle's rows
 * (`@objectstack/platform-objects`), the page title the object's plural label
 * (this package's bundles), so the two are written in different places and
 * drifted apart: the menu said 审批申请, the page 审批请求.
 */

import { describe, expect, it } from 'vitest';
import * as apps from '@objectstack/platform-objects/apps';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { ApprovalsTranslations } from './translations/index.js';

const APP_BUNDLES: Record<string, any> = {
  en: apps.en, 'zh-CN': apps.zhCN, 'ja-JP': apps.jaJP, 'es-ES': apps.esES, 'zh-Hant': apps.zhHant,
  ar: apps.ar, fr: apps.fr, 'pt-BR': apps.ptBR, ru: apps.ru, de: apps.de, ko: apps.ko,
};

const ENTRIES = [
  { id: 'nav_approval_requests', object: SysApprovalRequest },
  { id: 'nav_approval_actions', object: SysApprovalAction },
  { id: 'nav_approval_delegations', object: SysApprovalDelegation },
];

describe('a Setup approval entry and its page have one name', () => {
  it('every language the objects ship in is compared', () => {
    expect(Object.keys(APP_BUNDLES).sort()).toEqual(Object.keys(ApprovalsTranslations).sort());
  });

  describe.each(ENTRIES)('$id', ({ id, object }) => {
    it.each(Object.keys(APP_BUNDLES))('%s: the menu entry and the page title agree', (locale) => {
      const menu = APP_BUNDLES[locale].apps.setup.navigation[id].label;
      const page = (ApprovalsTranslations as Record<string, any>)[locale].objects[object.name].pluralLabel;
      expect(page).toBe(menu);
    });

    it('the authored English label is the bundle\'s', () => {
      expect(object.pluralLabel).toBe((apps.en as any).apps.setup.navigation[id].label);
    });
  });
});
