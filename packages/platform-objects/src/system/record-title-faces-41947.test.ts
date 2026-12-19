// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { ObjectSchema } from '@objectstack/spec/data';
import { SysImportJob } from '../audit/sys-import-job.object.js';
import { SysPlatformSetting } from './sys-platform-setting.object.js';
import { SysSetting } from './sys-setting.object.js';

/**
 * #41947 — three objects titled by a machine name declare the face that names
 * it, so the audit log's Record column (and every other title of these rows)
 * reads what a person reads. The stored value is unchanged; the console draws
 * a titling field that declares a `widget` face through that face.
 *
 *  - `sys_import_job` is titled by `object_name`, an object api name: the
 *    `object-ref` face draws the object's label.
 *  - `sys_setting` and `sys_platform_setting` are titled by `key`, a settings
 *    key: the `setting-ref` face draws the manifest's label, read with the
 *    row's `namespace`, which `dependsOn` makes every list fetch.
 *
 * Each object is also parsed whole, so the declaration is one the schema
 * accepts and not merely one this file reads back.
 */
describe('#41947 — the title field of an import job and of a setting declares its face', () => {
  const titleField = (object: { nameField?: string; fields?: Record<string, unknown> }) =>
    object.fields?.[object.nameField ?? ''] as { type?: string; widget?: string; dependsOn?: unknown } | undefined;

  it('sys_import_job is titled by `object_name`, drawn through the object face', () => {
    expect(SysImportJob.nameField).toBe('object_name');
    expect(titleField(SysImportJob)).toMatchObject({ type: 'text', widget: 'object-ref' });
  });

  it.each([
    ['sys_setting', SysSetting],
    ['sys_platform_setting', SysPlatformSetting],
  ])('%s is titled by `key`, drawn through the setting face with its namespace', (_name, object) => {
    expect(object.nameField).toBe('key');
    expect(titleField(object)).toMatchObject({ type: 'text', widget: 'setting-ref', dependsOn: ['namespace'] });
    expect(object.fields?.namespace).toMatchObject({ type: 'text' });
  });

  it.each([
    ['sys_import_job', SysImportJob],
    ['sys_setting', SysSetting],
    ['sys_platform_setting', SysPlatformSetting],
  ])('%s still parses as an object definition', (_name, object) => {
    expect(ObjectSchema.safeParse(object).success).toBe(true);
  });
});
