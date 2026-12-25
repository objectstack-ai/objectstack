// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { pullJobTargets, writesSameRecords, type PullJobTarget } from './shared-sync-target.js';

const mapping = (more: Record<string, unknown> = {}) => ({
  targetObject: 'erp_order', upsertKey: ['external_id'],
  connectorSource: { connector: 'erp', action: 'request', input: { method: 'GET', path: '/orders' } }, ...more,
});
/** The one job `j` of package `pkg`, pulling `item`. */
const target = (pkg: string | undefined, item: unknown, job: Record<string, unknown> = {}): PullJobTarget | undefined =>
  pullJobTargets(
    [{ name: 'j', pull: { mapping: 'm' }, ...(pkg ? { _packageId: pkg } : {}), ...job }],
    (_name, packageId) => ({ item, ...(packageId ? { packageId } : {}) }),
  )[0];

describe('pullJobTargets', () => {
  it('says what a switched-on pull job writes', () => {
    expect(target('com.a', mapping({ upsertKey: ['no', 'company'] }), { organization: 'org_1' })).toMatchObject({
      name: 'j', packageId: 'com.a', organization: 'org_1', mapping: 'm', mappingPackage: 'com.a',
      object: 'erp_order', upsertKey: ['company', 'no'],
    });
  });

  it('reads a stored row bound to no package as the environment\'s own', () => {
    expect(target('sys_metadata', mapping())).not.toHaveProperty('packageId');
  });

  it.each([
    ['a job that is switched off', mapping(), { enabled: false }],
    ['a job that pulls nothing', mapping(), { pull: undefined }],
    ['a mapping that names no key', mapping({ upsertKey: undefined }), {}],
    ['a mapping that names no source', mapping({ connectorSource: undefined }), {}],
    ['a mapping nothing answers', undefined, {}],
  ])('leaves out %s', (_what, item, job) => {
    expect(target('com.a', item, job)).toBeUndefined();
  });
});

describe('writesSameRecords', () => {
  const a = target('com.a', mapping())!;
  it.each<[string, PullJobTarget | undefined, boolean]>([
    ['a second mapping with the same object and key', target('com.b', mapping()), true],
    ['the environment\'s mapping of the same name', target(undefined, mapping()), true],
    ['another source, the same object and key', target('com.b', mapping({ connectorSource: undefined, datasourceSource: { object: 'wh_order' } })), true],
    ['another object', target('com.b', mapping({ targetObject: 'erp_invoice' })), false],
    ['another key', target('com.b', mapping({ upsertKey: ['no'] })), false],
    ['a key with one more field', target('com.b', mapping({ upsertKey: ['external_id', 'no'] })), false],
    ['a second job on the same mapping', target('com.a', mapping(), { name: 'k' }), false],
  ])('%s: %s', (_what, b, same) => {
    expect(writesSameRecords(a, b!)).toBe(same);
    expect(writesSameRecords(b!, a)).toBe(same);
  });

  it('tells organizations apart only where both jobs declare one', () => {
    const [one, two] = ['org_1', 'org_2'].map((organization, i) => target(`com.${i}`, mapping(), { organization })!);
    expect(writesSameRecords(one!, two!)).toBe(false);
    expect(writesSameRecords(one!, a)).toBe(true);
  });

  it.each<[string, string[], unknown, boolean]>([
    ['the mapping\'s name in the key, two mappings of one name', ['_sync_source', 'no'], target('com.b', mapping({ upsertKey: ['_sync_source', 'no'] })), true],
    ['the mapping\'s name in the key, two names', ['_sync_source', 'no'], target('com.b', mapping({ upsertKey: ['_sync_source', 'no'] }), { pull: { mapping: 'n' } }), false],
    ['the mapping\'s package in the key', ['_sync_source_package', 'no'], target('com.b', mapping({ upsertKey: ['_sync_source_package', 'no'] })), false],
  ])('%s', (_what, upsertKey, b, same) => {
    expect(writesSameRecords(target('com.a', mapping({ upsertKey }))!, b as PullJobTarget)).toBe(same);
  });

  it('reads one source however its input is spelled, and whatever the paging or the watermark', () => {
    const nightly = target('com.b', mapping({ connectorSource: {
      action: 'request', connector: 'erp', input: { path: '/orders', method: 'GET' }, paging: { style: 'none' }, watermark: { field: 'at', param: 'since' },
    } }))!;
    expect(nightly.source).toBe(a.source);
    expect(target('com.b', mapping({ connectorSource: { connector: 'erp', action: 'request', input: { method: 'GET', path: '/b' } } }))!.source).not.toBe(a.source);
  });

  it('reads two sources where one answer is read at two paths, or through two connectors set up differently', () => {
    const at = (recordsPath: string) => target('com.b', mapping({ connectorSource: { connector: 'erp', action: 'request', input: {}, recordsPath } }))!.source;
    expect(at('body.open')).toBe(at('body.open'));
    expect(at('body.open')).not.toBe(at('body.closed'));
    expect(at('body'), 'an omitted path is `body`').toBe(target('com.b', mapping({ connectorSource: { connector: 'erp', action: 'request' } }))!.source);
    const erp = { name: 'erp', provider: 'rest', providerConfig: { baseUrl: 'https://a.test' }, auth: { type: 'bearer', credentialRef: 'erp_key' } };
    const through = (connector: Record<string, unknown>) => pullJobTargets([{ name: 'j', pull: { mapping: 'm' } }], () => ({
      item: mapping({ connectorSource: { connector: connector.name, action: 'request' } }), connector,
    }))[0]!.source;
    expect(through({ ...erp, name: 'copy_erp', _packageId: 'com.copy' }), 'a copy under its own name').toBe(through(erp));
    expect(through({ ...erp, providerConfig: { baseUrl: 'https://b.test' } })).not.toBe(through(erp));
    expect(through({ ...erp, auth: { type: 'bearer', credentialRef: 'other_key' } })).not.toBe(through(erp));
    expect(through({ name: 'erp' }), 'nothing to compare but the name').not.toBe(through({ name: 'erp_2' }));
  });
});
