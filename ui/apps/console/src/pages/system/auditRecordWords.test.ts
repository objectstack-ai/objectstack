/**
 * objectstack#40300 — the audit browser's Record column in the owner's words.
 * Measured on main before this change: a settings write titled `timezone` /
 * `password_min_length`, its trail row the raw id, a grant
 * "Employee A → organization_admin_no_bypass", a member "Employee A (admin)".
 */

import { describe, expect, it } from 'vitest';
import {
  auditSubjectWords,
  grantWords,
  memberWords,
  needsRecordRead,
  recordKey,
  settingKeyOfMetadata,
  settingWords,
  type AuditSubjectSources,
} from './auditRecordWords';
import type { SettingsManifest } from '../settings/types';

const MANIFESTS = [
  {
    namespace: 'localization',
    version: 2,
    label: 'Localization',
    specifiers: [
      { type: 'group', id: 'region', label: 'Region' },
      { type: 'select', key: 'timezone', label: 'Default timezone' },
    ],
  },
  { namespace: 'auth', version: 1, label: 'Authentication', specifiers: [{ type: 'number', key: 'password_min_length', label: 'Minimum password length' }] },
] as unknown as SettingsManifest[];

/** A translator holding zh-CN for one key only: the rest fall back to the manifest literal. */
const ZH: Record<string, string> = { 'localization|title': '本地化', 'localization|keys.timezone.label': '默认时区' };
const translate = (ns: string, suffix: string, fallback: string) => ZH[`${ns}|${suffix}`] ?? fallback;

function sources(over: Partial<AuditSubjectSources> = {}): AuditSubjectSources {
  return {
    manifests: MANIFESTS,
    translateSetting: translate,
    records: new Map(),
    catalogLabels: {},
    objectDefOf: () => undefined,
    ...over,
  };
}

describe('audit Record column words (objectstack#40300)', () => {
  it('a config_change row names the setting by its settings page words, in the viewer language', () => {
    const row = {
      action: 'config_change',
      object_name: 'sys_setting',
      record_id: 'sisen4QRXcst-gOe',
      metadata: JSON.stringify({ event: 'settings.set', namespace: 'localization', key: 'timezone' }),
    };
    expect(needsRecordRead(row)).toBe(false);
    expect(auditSubjectWords(row, sources())).toBe('本地化 · 默认时区');
  });

  it('a store or trail row reads namespace and key off the record; untranslated text falls back to the manifest', () => {
    const row = { action: 'create', object_name: 'sys_platform_setting_audit', record_id: 'h8g_2LkphB9LT7fR', metadata: null };
    expect(needsRecordRead(row)).toBe(true);
    const records = new Map([[recordKey('sys_platform_setting_audit', 'h8g_2LkphB9LT7fR'), { id: 'h8g_2LkphB9LT7fR', namespace: 'auth', key: 'password_min_length' }]]);
    expect(auditSubjectWords(row, sources({ records }))).toBe('Authentication · Minimum password length');
  });

  it('no manifest for the namespace keeps the pointer cell (null), never a guess', () => {
    expect(settingWords(MANIFESTS, { namespace: 'mail', key: 'smtp_host' }, translate)).toBeNull();
    expect(settingKeyOfMetadata('not json')).toBeNull();
  });

  it('a grant title ends in the catalog label instead of its name', () => {
    const row = { action: 'create', object_name: 'sys_user_permission_set', record_id: 'g1' };
    const records = new Map([[recordKey('sys_user_permission_set', 'g1'), {
      id: 'g1', permission_set: 'organization_admin_no_bypass', display_title: 'Employee A → organization_admin_no_bypass',
    }]]);
    const catalogLabels = { permission: new Map([['organization_admin_no_bypass', '组织管理员（不绕过记录权限）']]) };
    expect(auditSubjectWords(row, sources({ records, catalogLabels }))).toBe('Employee A → 组织管理员（不绕过记录权限）');
    // No label served, or a title of another shape: the title stays.
    expect(grantWords('Employee A → x', 'x', undefined)).toBeNull();
    expect(grantWords('Employee A', 'x', 'X')).toBeNull();
  });

  it('a member title ends in the role label instead of its value', () => {
    const row = { action: 'update', object_name: 'sys_member', record_id: 'm1' };
    const records = new Map([[recordKey('sys_member', 'm1'), { id: 'm1', role: 'admin', display_title: 'Employee A (admin)' }]]);
    const def = { name: 'sys_member', fields: { role: { options: [{ value: 'admin', label: '管理员' }] } } };
    expect(auditSubjectWords(row, sources({ records, objectDefOf: () => def }))).toBe('Employee A (管理员)');
    expect(memberWords('Employee A (owner)', 'admin', '管理员')).toBeNull();
  });

  it('every other row keeps the pointer cell', () => {
    expect(auditSubjectWords({ action: 'update', object_name: 'sys_task', record_id: 't1' }, sources())).toBeNull();
  });
});
