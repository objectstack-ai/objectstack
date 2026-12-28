// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #27855 — the Users "Identity Source" value reads in business terms.
 *
 * A user who signed up with email and password (or an app end-user) is stamped
 * `env_native`, and the option was labelled "Env-Native": a word from the
 * provenance design (ADR-0135 D4), not one an administrator uses. It is labelled
 * "Local Account" beside the federated "IdP-Provisioned": the identity is held
 * by this environment's own sign-in rather than by an identity provider.
 *
 * The stored value is pinned beside the label. A label is display text; the
 * value is what every row, the AuthManager hook and the cloud-managed gating
 * already read, so it does not move.
 */

import { describe, it, expect } from 'vitest';
import { SysUser } from './sys-user.object';
import { zhCNObjects } from '../apps/translations/zh-CN.objects.generated';
import { jaJPObjects } from '../apps/translations/ja-JP.objects.generated';
import { esESObjects } from '../apps/translations/es-ES.objects.generated';
import { enObjects } from '../apps/translations/en.objects.generated';
import { zhHantObjects } from '../apps/translations/zh-Hant.objects.generated';
import { koObjects } from '../apps/translations/ko.objects.generated';
import { frObjects } from '../apps/translations/fr.objects.generated';
import { deObjects } from '../apps/translations/de.objects.generated';
import { ptBRObjects } from '../apps/translations/pt-BR.objects.generated';
import { ruObjects } from '../apps/translations/ru.objects.generated';
import { arObjects } from '../apps/translations/ar.objects.generated';

type Option = { value: string; label: string };

const sourceField = SysUser.fields.source as { type: string; defaultValue?: unknown; options: Option[] };

function bundleOptionLabel(bundle: Record<string, unknown>, value: string): unknown {
  const sysUser = bundle.sys_user as { fields?: Record<string, { options?: Record<string, string> }> } | undefined;
  return sysUser?.fields?.source?.options?.[value];
}

describe('sys_user.source identity-source labels', () => {
  it('keeps the field a select over the same stored values and default', () => {
    expect(sourceField.type).toBe('select');
    // [#33181] `idp_pending`: a person added on a managed environment who has
    // not signed in through the hosting organisation's identity provider yet.
    expect(sourceField.options.map((o) => o.value)).toEqual(['idp_provisioned', 'env_native', 'idp_pending']);
    expect(sourceField.defaultValue).toBe('env_native');
  });

  it('labels idp_pending "Pending SSO Sign-In"', () => {
    expect(sourceField.options.find((o) => o.value === 'idp_pending')?.label).toBe('Pending SSO Sign-In');
  });

  it('labels env_native "Local Account"', () => {
    expect(sourceField.options.find((o) => o.value === 'env_native')?.label).toBe('Local Account');
  });

  it.each([
    ['en', enObjects, 'Local Account'],
    ['zh-CN', zhCNObjects, '本地账号'],
    ['ja-JP', jaJPObjects, 'ローカルアカウント'],
    ['es-ES', esESObjects, 'Cuenta local'],
  ])('the %s bundle carries the matching words', (_locale, bundle, expected) => {
    expect(bundleOptionLabel(bundle as Record<string, unknown>, 'env_native')).toBe(expected);
  });

  // A translated pack that echoes the English option label shows it as is on
  // that language's console: the Users column, its filter and its picklist.
  it.each([
    ['zh-CN', zhCNObjects],
    ['zh-Hant', zhHantObjects],
    ['ja-JP', jaJPObjects],
    ['ko', koObjects],
    ['es-ES', esESObjects],
    ['fr', frObjects],
    ['de', deObjects],
    ['pt-BR', ptBRObjects],
    ['ru', ruObjects],
    ['ar', arObjects],
  ])('the %s bundle echoes no English option label', (_locale, bundle) => {
    for (const { value, label } of sourceField.options) {
      const translated = bundleOptionLabel(bundle as Record<string, unknown>, value);
      expect(typeof translated, value).toBe('string');
      expect(translated, value).not.toBe(label);
    }
  });

  // The console shows the help on the Users list's column header, so it names
  // each value by the label the reader sees in the column, never as stored.
  it.each([
    ['en', enObjects],
    ['zh-CN', zhCNObjects],
    ['zh-Hant', zhHantObjects],
    ['ja-JP', jaJPObjects],
    ['ko', koObjects],
    ['es-ES', esESObjects],
    ['fr', frObjects],
    ['de', deObjects],
    ['pt-BR', ptBRObjects],
    ['ru', ruObjects],
    ['ar', arObjects],
  ])('the %s help names every value by its label', (_locale, bundle) => {
    const { help } = (bundle.sys_user as { fields: Record<string, { help?: string }> }).fields.source;
    for (const { value } of sourceField.options) {
      expect(help, value).toContain(bundleOptionLabel(bundle as Record<string, unknown>, value));
      expect(help, value).not.toContain(value);
    }
  });
});
