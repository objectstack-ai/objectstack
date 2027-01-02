// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42235] Why the platform disabled a user reads in the reader's language.
 *
 * The platform's own bans (an AI service account's suspension, its owner's
 * leaving, deactivation or ban, and the directory's deactivation of a person)
 * record a closed code in `sys_user.ban_cause`, labelled in every locale on
 * the object (the `sys_api_key.revoked_reason` precedent, ADR-0090), beside
 * `ban_reason`, which keeps only the words a person typed. plugin-auth's ban
 * writers land the codes (`user-ban-write.ts`, pinned on a real engine in
 * `scim-deactivation-reconcile-user.test.ts`); this pins the object half: the
 * closed option set, read-only, every option labelled in every shipped
 * locale, and the screens that show the ban showing its cause.
 */

import { describe, expect, it } from 'vitest';
import { SysUser } from './sys-user.object.js';
import { SysUserDetailPage } from '../pages/sys-user.page.js';
import { arObjects } from '../apps/translations/ar.objects.generated.js';
import { deObjects } from '../apps/translations/de.objects.generated.js';
import { enObjects } from '../apps/translations/en.objects.generated.js';
import { esESObjects } from '../apps/translations/es-ES.objects.generated.js';
import { frObjects } from '../apps/translations/fr.objects.generated.js';
import { jaJPObjects } from '../apps/translations/ja-JP.objects.generated.js';
import { koObjects } from '../apps/translations/ko.objects.generated.js';
import { ptBRObjects } from '../apps/translations/pt-BR.objects.generated.js';
import { ruObjects } from '../apps/translations/ru.objects.generated.js';
import { zhCNObjects } from '../apps/translations/zh-CN.objects.generated.js';
import { zhHantObjects } from '../apps/translations/zh-Hant.objects.generated.js';

/** plugin-auth's `USER_BAN_CAUSES`, in its order. */
const CAUSES = ['service_account_suspended', 'owner_left', 'owner_deactivated', 'owner_banned', 'scim_deactivated', 'directory_sync_disabled'];

type FieldBundle = { label?: string; help?: string; options?: Record<string, string> };
const banCauseOf = (bundle: unknown): FieldBundle =>
  ((bundle as { sys_user: { fields: Record<string, FieldBundle> } }).sys_user.fields.ban_cause ?? {}) as FieldBundle;

describe('#42235 sys_user.ban_cause', () => {
  it('is a read-only select of exactly the platform\'s ban causes', () => {
    const field = SysUser.fields.ban_cause as { type?: string; readonly?: boolean; options?: { value: string }[] };
    expect(field.type).toBe('select');
    expect(field.readonly).toBe(true);
    expect(field.options?.map((o) => o.value)).toEqual(CAUSES);
  });

  it('reads in Simplified Chinese: the label and every option', () => {
    const zh = banCauseOf(zhCNObjects);
    expect(zh.label).toBe('封禁起因');
    expect(zh.options).toEqual({
      service_account_suspended: 'AI 服务账号已暂停',
      owner_left: '负责人已离开组织',
      owner_deactivated: '负责人已被目录停用',
      owner_banned: '负责人已被管理员封禁',
      scim_deactivated: '已被目录停用',
      directory_sync_disabled: '已被通讯录同步停用',
    });
  });

  it('is translated in every shipped locale: no option, label or help is the English source', () => {
    const en = banCauseOf(enObjects);
    const locales = {
      ar: arObjects, de: deObjects, 'es-ES': esESObjects, fr: frObjects, 'ja-JP': jaJPObjects, ko: koObjects,
      'pt-BR': ptBRObjects, ru: ruObjects, 'zh-CN': zhCNObjects, 'zh-Hant': zhHantObjects,
    };
    for (const [locale, bundle] of Object.entries(locales)) {
      const tr = banCauseOf(bundle);
      expect(Object.keys(tr.options ?? {}).sort(), locale).toEqual([...CAUSES].sort());
      for (const cause of CAUSES) {
        expect(tr.options?.[cause], `${locale} ${cause}`).toBeTruthy();
        expect(tr.options?.[cause], `${locale} ${cause}`).not.toBe(en.options?.[cause]);
      }
      expect(tr.label, locale).not.toBe(en.label);
      expect(tr.help, locale).not.toBe(en.help);
    }
  });

  it('is shown wherever the ban is: the Banned list and the record\'s Account Status section', () => {
    const views = (SysUser as unknown as { listViews: Record<string, { columns?: string[] }> }).listViews;
    expect(views.banned.columns).toEqual(expect.arrayContaining(['ban_cause', 'ban_reason']));
    const page = JSON.stringify(SysUserDetailPage);
    expect(page).toContain('"fields":["banned","ban_cause","ban_reason","ban_expires"]');
  });
});
