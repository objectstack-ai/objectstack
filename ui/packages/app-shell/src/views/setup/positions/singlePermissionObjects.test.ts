import { describe, expect, it } from 'vitest';
import { singlePermissionObjectOptions } from './singlePermissionObjects.js';

describe('objectstack#42595 — the objects 只加单项权限 offers', () => {
  const items = [
    { name: 'showcase_task', label: '任务' },
    { name: 'crm_task', label: '任务' },
    { name: 'showcase_project', label: '项目' },
    { name: 'showcase_note' },
    { name: 'sys_jwks', label: '签名密钥' },
    { name: 'sys_oauth_access_token', label: 'OAuth 访问令牌' },
    { name: 'sys_audit_signing_key', label: 'Audit Signing Key' },
    { name: 'sys_member', label: '成员' },
    { name: 'cloud_tenant', label: 'Tenant' },
    { name: 'ai_conversation', label: 'Conversation' },
    { name: '*', label: 'All objects' },
    null,
    { label: 'no name' },
  ];

  it('offers no platform object, key or token store, and not the all-objects entry, as 添加对象 does', () => {
    const names = singlePermissionObjectOptions(items).map((o) => o.name);
    expect(names).toEqual(expect.arrayContaining(['showcase_task', 'crm_task', 'showcase_project', 'showcase_note']));
    expect(names).toHaveLength(4);
    for (const hidden of ['sys_jwks', 'sys_oauth_access_token', 'sys_audit_signing_key', 'sys_member', 'cloud_tenant', 'ai_conversation', '*']) {
      expect(names).not.toContain(hidden);
    }
  });

  it('tells a shared label apart by API name, and leaves a unique label alone', () => {
    const options = singlePermissionObjectOptions(items);
    expect(options.find((o) => o.name === 'showcase_task')?.label).toBe('任务 (showcase_task)');
    expect(options.find((o) => o.name === 'crm_task')?.label).toBe('任务 (crm_task)');
    expect(options.find((o) => o.name === 'showcase_project')?.label).toBe('项目');
    expect(options.find((o) => o.name === 'showcase_note')?.label).toBe('showcase_note');
    expect(new Set(options.map((o) => o.label)).size).toBe(options.length);
  });

  it('is sorted by label and reads a list that is not there as empty', () => {
    const labels = singlePermissionObjectOptions(items).map((o) => o.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
    expect(singlePermissionObjectOptions(undefined)).toEqual([]);
  });
});
