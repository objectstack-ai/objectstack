// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `installPreviewOf` counts what a served package body adds the way the
 * install door reads that body (objectstack#30325): every package body of the
 * shapes the door accepts, `objects` as a list or a map, `permissions` only as
 * a LIST of sets (the manifest-stage capability grant is an object), sample
 * records from the `data[]` the seed step loads (the top level's, otherwise
 * every package body's), and each `isDefault: true` set as an Everyone
 * suggestion.
 */

import { describe, expect, it } from 'vitest';
import { extensionsBeyondPackage, installPreviewOf, neededRecordsIn } from '../installPreview';

const records = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `r${i}` }));

describe('installPreviewOf (objectstack#30325)', () => {
  it('a flattened bundle: manifest nested, collections at the top', () => {
    expect(installPreviewOf({
      manifest: { id: 'app.acme.crm', version: '6.0.0', type: 'app', permissions: { network: { hosts: ['api.acme.test'] } } },
      objects: [{ name: 'crm_account' }, { name: 'crm_contact' }, { name: 'crm_lead' }],
      permissions: [
        { name: 'crm_user', label: 'CRM User', isDefault: true },
        { name: 'crm_admin', label: 'CRM Admin' },
      ],
      data: [
        { object: 'crm_account', externalId: 'name', records: records(4) },
        { object: 'crm_contact', externalId: 'email', records: records(3) },
      ],
    })).toEqual({ objects: 3, permissionSets: 2, sampleRecords: 7, sampleRecordsAtMost: false, sampleRecordsByLanguage: false, suggestedGrants: ['crm_user'], objectExtensions: [],
      definedObjects: ['crm_account', 'crm_contact', 'crm_lead'],
      suggestedGrantLabels: { crm_user: 'CRM User' }, suggestedGrantTranslations: {},
      neededDatasets: [], neededObjectLabels: {},
      sampleDatasets: [
        { object: 'crm_account', records: 4, fallback: false, envScoped: false },
        { object: 'crm_contact', records: 3, fallback: false, envScoped: false },
      ] });
  });

  it('a flat body whose only `permissions` is the capability grant counts no permission set', () => {
    expect(installPreviewOf({
      id: 'com.acme.tool', version: '1.0.0', type: 'plugin',
      permissions: { network: { hosts: ['x.test'] } },
      objects: { tool_item: { label: 'Item' }, tool_tag: { label: 'Tag' } },
    })).toEqual({ objects: 2, permissionSets: 0, sampleRecords: 0, sampleRecordsAtMost: false, sampleRecordsByLanguage: false, suggestedGrants: [], objectExtensions: [],
      definedObjects: ['tool_item', 'tool_tag'], suggestedGrantLabels: {}, suggestedGrantTranslations: {}, sampleDatasets: [], neededDatasets: [], neededObjectLabels: {} });
  });

  it('a multi-package artifact: objects and sets of every package body', () => {
    expect(installPreviewOf({
      manifest: { id: 'app.acme.suite', version: '1.0.0', type: 'app' },
      packages: [
        { manifest: { id: 'app.acme.suite', type: 'app', objects: [{ name: 'a_one' }], permissions: [{ name: 'suite_user', isDefault: true }] } },
        { manifest: { id: 'app.acme.suite.extra', type: 'module', objects: [{ name: 'b_one' }, { name: 'b_two' }] } },
      ],
    })).toEqual({ objects: 3, permissionSets: 1, sampleRecords: 0, sampleRecordsAtMost: false, sampleRecordsByLanguage: false, suggestedGrants: ['suite_user'], objectExtensions: [],
      definedObjects: ['a_one', 'b_one', 'b_two'], suggestedGrantLabels: {}, suggestedGrantTranslations: {}, sampleDatasets: [], neededDatasets: [], neededObjectLabels: {} });
  });

  it('a dataset scoped by environment makes the count an upper bound', () => {
    const env = installPreviewOf({ id: 'x', data: [{ object: 'o', env: ['dev'], records: records(2) }, { object: 'p', records: records(1) }] });
    expect(env).toMatchObject({ sampleRecords: 3, sampleRecordsAtMost: true, sampleRecordsByLanguage: false });
    const everywhere = installPreviewOf({ id: 'x', data: [{ object: 'o', env: ['prod', 'dev', 'test'], records: records(2) }] });
    expect(everywhere).toMatchObject({ sampleRecords: 2, sampleRecordsAtMost: false, sampleRecordsByLanguage: false });
  });

  it('a dataset scoped by locale: the count depends on the language the install picks, so it is not known before it', () => {
    // One story per language market, the same rows in other words: summing
    // both read as twice what any install loads.
    const twins = installPreviewOf({ id: 'x', data: [
      { object: 'o', locale: ['en', 'ja-JP'], records: records(3) },
      { object: 'o', locale: ['zh-CN'], records: records(3) },
    ] });
    expect(twins).toMatchObject({ sampleRecordsByLanguage: true, sampleRecordsAtMost: false });
    const withEnv = installPreviewOf({ id: 'x', data: [{ object: 'o', locale: ['zh-CN'], env: ['dev'], records: records(2) }] });
    expect(withEnv).toMatchObject({ sampleRecordsByLanguage: true, sampleRecordsAtMost: false });
  });

  it('a multi-package artifact: the datasets of every package body, which is where it carries them', () => {
    const preview = installPreviewOf({
      manifest: { id: 'app.acme.suite', version: '1.0.0', type: 'app' },
      packages: [
        { manifest: { id: 'app.acme.suite', type: 'app', objects: [{ name: 'a_one' }], data: [{ object: 'a_one', records: records(4) }] } },
        { manifest: { id: 'app.acme.suite.extra', type: 'module', objects: [{ name: 'b_one' }], data: [{ object: 'b_one', records: records(5) }] } },
      ],
    });
    expect(preview).toMatchObject({ sampleRecords: 9, sampleRecordsAtMost: false, sampleRecordsByLanguage: false });
  });

  it('a top-level `data` wins over the package bodies\' (it already is their union), as the install reads it', () => {
    const preview = installPreviewOf({
      id: 'app.acme.suite',
      data: [{ object: 'a_one', records: records(2) }],
      packages: [{ manifest: { id: 'app.acme.suite', type: 'app', data: [{ object: 'a_one', records: records(2) }] } }],
    });
    expect(preview).toMatchObject({ sampleRecords: 2 });
  });

  it('a dataset with `sample: false` is no sample data, and is not counted (objectstack#48059)', () => {
    const preview = installPreviewOf({
      id: 'app.acme.erp',
      data: [{ object: 'erp_setting', sample: false, locale: ['en'], records: [{}, {}] }, { object: 'erp_product', records: [{}] }],
    });
    expect(preview).toMatchObject({ sampleRecords: 1, sampleRecordsByLanguage: false });
    expect(preview!.sampleDatasets.map((d) => d.object)).toEqual(['erp_product']);
  });

  it('the records the app needs are counted per object, with its label (objectstack#48059)', () => {
    const preview = installPreviewOf({
      id: 'app.acme.erp',
      objects: [{ name: 'erp_setting', label: 'Setting' }, { name: 'erp_plan' }],
      translations: [{ 'zh-CN': { objects: { erp_setting: { label: '设置' } } } }],
      data: [
        { object: 'erp_setting', sample: false, records: [{}] },
        { object: 'erp_setting', sample: false, locale: ['en'], records: [{}, {}] },
        { object: 'erp_setting', sample: false, locale: ['zh-CN'], records: [{}] },
        { object: 'erp_plan', sample: false, env: ['dev'], records: [{}] },
        { object: 'erp_product', records: [{}] },
      ],
    })!;
    expect(neededRecordsIn(preview, 'zh-CN', 'zh-CN')).toEqual([
      { object: 'erp_setting', label: '设置', count: 2, atMost: false }, { object: 'erp_plan', label: 'erp_plan', count: 1, atMost: true },
    ]);
    // The language is not known yet.
    expect(neededRecordsIn(preview, undefined, 'en')[0]).toEqual({ object: 'erp_setting', label: 'Setting', count: 4, atMost: true });
  });

  it('skips data entries the seed step skips: no object, or no records list', () => {
    expect(installPreviewOf({ id: 'x', data: [{ records: records(5) }, { object: 'o' }, { object: 'p', records: records(1) }] }))
      .toMatchObject({ sampleRecords: 1 });
  });

  it('not a package body: null, so the confirm says it could not read it', () => {
    expect(installPreviewOf(undefined)).toBeNull();
    expect(installPreviewOf('nope')).toBeNull();
    expect(installPreviewOf([])).toBeNull();
  });
});

describe('installPreviewOf reads what a package extends (objectstack#31542)', () => {
  // The catalog's `object_extensions` shape, read from the served body for a
  // catalog that does not serve the key: one entry per target, platform first.
  it('a business and a platform target: both listed, the platform one first, each with what it adds', () => {
    const preview = installPreviewOf({
      manifest: { id: 'app.acme.ticket', version: '1.0.0', type: 'app' },
      objects: [{ name: 'ext_ticket' }],
      objectExtensions: [
        { extend: 'crm_account', fields: { ticket_count: { type: 'number' } }, indexes: [{ fields: ['ticket_count'] }] },
        {
          extend: 'sys_user',
          fields: { name: { type: 'text' } },
          fieldPatches: { email: { label: 'Work email' } },
          validations: [{ name: 'name_required', type: 'script' }, { type: 'script' }],
          label: 'Member',
        },
      ],
    });
    expect(preview?.objects).toBe(1);
    expect(preview?.objectExtensions).toEqual([
      { object: 'sys_user', platform: true, fields: ['name'], field_patches: ['email'], validations: ['name_required', '(unnamed)'], indexes: 0, relabels: true },
      { object: 'crm_account', platform: false, fields: ['ticket_count'], field_patches: [], validations: [], indexes: 1, relabels: false },
    ]);
  });

  it('reads the body\'s `metadata` and every `packages[]` body, one entry per target object', () => {
    const preview = installPreviewOf({
      manifest: { id: 'app.acme.suite', version: '1.0.0', type: 'app' },
      metadata: { objectExtensions: [{ extend: 'crm_account', fields: { a: {} } }] },
      packages: [
        { manifest: { id: 'app.acme.suite.extra', type: 'module', objectExtensions: [{ extend: 'crm_account', fields: { b: {} }, description: 'x' }, { extend: 'sys_session', validations: [{ name: 'deny' }] }] } },
      ],
    });
    expect(preview?.objectExtensions).toEqual([
      { object: 'sys_session', platform: true, fields: [], field_patches: [], validations: ['deny'], indexes: 0, relabels: false },
      { object: 'crm_account', platform: false, fields: ['a', 'b'], field_patches: [], validations: [], indexes: 0, relabels: true },
    ]);
  });

  it('a body that extends nothing: `[]`, never `null`', () => {
    expect(installPreviewOf({ id: 'x', objects: [{ name: 'x_one' }] })?.objectExtensions).toEqual([]);
  });
});

describe('installPreviewOf leaves out what the package extends of its own objects (objectstack#39437)', () => {
  it('one module extends another module\'s object: no existing object is changed, `[]`', () => {
    const preview = installPreviewOf({
      manifest: { id: 'app.acme.suite', version: '1.0.0', type: 'app' },
      packages: [
        { manifest: { id: 'app.acme.suite.sales', type: 'module', objects: [{ name: 'crm_sales_order' }, { name: 'crm_account' }] } },
        { manifest: { id: 'app.acme.suite.finance', type: 'module', objects: { crm_billing_milestone: { label: 'Milestone' } },
          objectExtensions: [
            { extend: 'crm_sales_order', fields: { invoiced_amount: {} }, validations: [{ name: 'reconfirm_total_below_received' }] },
            { extend: 'crm_account', fields: { credit_limit: {} } },
          ] } },
      ],
    });
    expect(preview?.definedObjects).toEqual(['crm_sales_order', 'crm_account', 'crm_billing_milestone']);
    expect(preview?.objectExtensions).toEqual([]);
  });

  it('CONTROL: a platform object and another package\'s object are still listed beside an own one', () => {
    const preview = installPreviewOf({
      id: 'app.acme.ticket', version: '1.0.0', type: 'app',
      objects: [{ name: 'ext_ticket' }],
      objectExtensions: [
        { extend: 'ext_ticket', fields: { a: {} } },
        { extend: 'hr_employee', fields: { ticket_count: {} } },
        { extend: 'sys_user', fields: { b: {} } },
      ],
    });
    expect(preview?.objectExtensions.map((e) => e.object)).toEqual(['sys_user', 'hr_employee']);
  });
});

describe('extensionsBeyondPackage (objectstack#39437)', () => {
  const ext = (object: string) => ({ object, platform: object.startsWith('sys_') });
  it('drops the targets the package defines and keeps the order of the rest', () => {
    expect(extensionsBeyondPackage([ext('sys_user'), ext('crm_account'), ext('hr_employee')], ['crm_account']))
      .toEqual([ext('sys_user'), ext('hr_employee')]);
  });
  it('a package that defines nothing keeps every target', () => {
    expect(extensionsBeyondPackage([ext('crm_account')], [])).toEqual([ext('crm_account')]);
  });
});
