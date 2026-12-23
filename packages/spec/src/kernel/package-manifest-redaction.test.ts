// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rule these pins hold: a package answer carries no credential, at the
 * position the item's own metadata type withholds or at one no schema can
 * judge; and a served package saved back keeps what the read withheld.
 */

import { describe, expect, it } from 'vitest';
import { PLURAL_TO_SINGULAR } from '../meta-spelling/manifest-collection-spelling';
import { AssembledPackageBodySchema } from '../stack.zod';
import { InstalledPackageSchema } from './package-registry.zod';
import { getMetadataTypeRedactor, listMetadataTypeRedactorTypes } from './metadata-type-redaction';
import {
  PACKAGE_MANIFEST_SERVED_KEYS,
  PACKAGE_RECORD_SERVED_KEYS,
  restoreWithheldPackageValues,
} from './package-manifest-redaction';

const redact = (item: Record<string, unknown>) => getMetadataTypeRedactor('package')!(item);

const manifest = () => ({
  id: 'com.example.crm',
  name: 'CRM',
  namespace: 'crm',
  version: '1.0.0',
  type: 'app',
  dependencies: { 'com.example.base': '^1.0.0' },
  datasources: [
    { name: 'pg', driver: 'postgres', config: { host: 'h', password: 'S3', url: 'postgres://u:S3@h/db' } },
    { name: 'own', driver: 'com.example.driver', config: { host: 'h', secretThing: 'S3', nested: { a: 'S3' } } },
    'src/datasources/*.ts',
  ],
  connectors: [{ name: 'c', type: 'api', provider: 'rest', auth: { type: 'bearer', token: 'S3' } }],
  webhooks: [{ name: 'w', url: 'https://x.test', secret: 'S3', headers: { Authorization: 'S3' } }],
  picklistExtensions: [{ extend: 'stage', options: [] }],
  data: [{ object: 'crm_lead', externalId: 'name', records: [{ name: 'S3' }] }],
  server: { apiKey: 'S3' },
  devLogins: [{ email: 'a@b.test', password: 'S3' }],
  configuration: { properties: { k: { default: 'S3' } } },
});
const record = () => ({
  manifest: manifest(),
  status: 'installed',
  enabled: true,
  source: 'marketplace',
  settings: { apiKey: 'S3' },
  unknownRecordKey: 'S3',
  writable: true,
  _packageId: 'com.example.crm',
  _diagnostics: { valid: true },
});

describe('the package redactor', () => {
  it('is a built-in, so every composition that serves a package has it', () => {
    expect(listMetadataTypeRedactorTypes()).toContain('package');
  });

  it.each([['a record', record()], ['a bare manifest', manifest()]])('serves %s with no credential in it', (_n, body) => {
    const { item, redactedKeys } = redact(body as Record<string, unknown>);
    expect(JSON.stringify(item)).not.toContain('S3');
    expect(redactedKeys.length).toBeGreaterThan(0);
    expect(redactedKeys).toEqual([...redactedKeys].sort());
  });

  it('keeps the identity, the lifecycle and the parts a package screen reads', () => {
    const { item } = redact(record());
    const served = item.manifest as Record<string, any>;
    expect(item).toMatchObject({
      status: 'installed', enabled: true, source: 'marketplace', writable: true,
      _packageId: 'com.example.crm', _diagnostics: { valid: true },
    });
    expect(served).toMatchObject({
      id: 'com.example.crm', name: 'CRM', namespace: 'crm', version: '1.0.0', type: 'app',
      dependencies: { 'com.example.base': '^1.0.0' },
      picklistExtensions: [{ extend: 'stage', options: [] }],
    });
    expect(served.datasources[0]).toMatchObject({ name: 'pg', driver: 'postgres', config: { host: 'h' } });
    expect(served.datasources[2]).toBe('src/datasources/*.ts');
    expect(served.data).toEqual([{ object: 'crm_lead', externalId: 'name', records: [] }]);
  });

  it('withholds the whole config of a driver whose contract the platform does not hold', () => {
    const { item, redactedKeys } = redact(record());
    expect((item.manifest as any).datasources[1]).toEqual({ name: 'own', driver: 'com.example.driver', config: {} });
    expect(redactedKeys).toContain('manifest.datasources.1.config');
  });

  it('judges a collection written as a map as it judges one written as a list', () => {
    const { item } = redact({ id: 'a', version: '1.0.0', webhooks: { w: { url: 'https://x.test', secret: 'S3' } } });
    expect(item).toEqual({ id: 'a', version: '1.0.0', webhooks: { w: { url: 'https://x.test' } } });
  });

  it('withholds an entry it cannot judge where the entry\'s type has something to withhold', () => {
    const { item } = redact({ id: 'a', version: '1.0.0', webhooks: [[{ secret: 'S3' }], 7], connectors: 'S3' });
    expect(JSON.stringify(item)).not.toContain('S3');
  });

  it('never touches its input, answers a clean one by reference, and is idempotent', () => {
    const body = record();
    const before = structuredClone(body);
    const once = redact(body).item;
    expect(body).toEqual(before);
    expect(redact(once)).toEqual({ item: once, redactedKeys: [] });
    expect(redact(once).item).toBe(once);
  });

  it('serves exactly the declared manifest keys, so a new one is a decision taken here', () => {
    const declared = Object.entries((AssembledPackageBodySchema as unknown as { shape: Record<string, unknown> }).shape)
      .filter(([, schema]) => {
        let node: any = schema;
        while (node?.def?.innerType) node = node.def.innerType;
        return node?.def?.type !== 'never';
      })
      .map(([key]) => key);
    expect([...PACKAGE_MANIFEST_SERVED_KEYS].sort()).toEqual(declared.sort());
    for (const collection of Object.keys(PLURAL_TO_SINGULAR)) {
      expect(PACKAGE_MANIFEST_SERVED_KEYS, collection).toContain(collection);
    }
  });

  it('serves the declared record keys but the settings', () => {
    const declared = Object.keys(InstalledPackageSchema.shape).filter((key) => key !== 'settings');
    expect(PACKAGE_RECORD_SERVED_KEYS).toEqual(expect.arrayContaining(declared));
    expect(PACKAGE_RECORD_SERVED_KEYS).not.toContain('settings');
  });
});

describe('a served package saved back', () => {
  const stored = manifest();
  const served = redact(manifest()).item as any;

  it('keeps every withheld value when nothing was changed', () => {
    expect(restoreWithheldPackageValues(structuredClone(served), stored, served)).toEqual(stored);
  });

  it('keeps the author\'s changes, and the withheld value beside each', () => {
    const edited = structuredClone(served);
    edited.name = 'CRM 2';
    edited.datasources[0].config.host = 'h2';
    edited.datasources.reverse();
    const kept = restoreWithheldPackageValues(edited, stored, served) as any;
    expect(kept.name).toBe('CRM 2');
    const pg = kept.datasources.find((d: any) => d.name === 'pg');
    expect(pg.config).toEqual({ host: 'h2', password: 'S3', url: 'postgres://u:S3@h/db' });
  });

  it('takes a new value the author sends, and lets an entry the author removed go', () => {
    const edited = structuredClone(served);
    edited.connectors = [];
    edited.webhooks[0].secret = 'NEW';
    const kept = restoreWithheldPackageValues(edited, stored, served) as any;
    expect(kept.connectors).toEqual([]);
    expect(kept.webhooks[0]).toEqual({ name: 'w', url: 'https://x.test', secret: 'NEW', headers: { Authorization: 'S3' } });
  });

  it('keeps a whole part or entry this caller was not served', () => {
    const { datasources: _none, ...narrowed } = structuredClone(served);
    narrowed.webhooks = [];
    const kept = restoreWithheldPackageValues(structuredClone(narrowed), stored, narrowed) as any;
    expect(kept.datasources).toEqual(stored.datasources);
    expect(kept.webhooks).toEqual(stored.webhooks);
  });

  it('carries no credential of one driver to another, nor beside a bound reference', () => {
    const edited = structuredClone(served);
    edited.datasources[0] = { name: 'pg', driver: 'mysql', config: { host: 'h' } };
    edited.datasources[1].driver = 'com.example.other';
    const moved = restoreWithheldPackageValues(edited, stored, served) as any;
    expect(JSON.stringify(moved.datasources)).not.toContain('S3');

    const bound = structuredClone(served);
    bound.datasources[0].external = { credentialsRef: 'sys_secret:1' };
    const kept = restoreWithheldPackageValues(bound, stored, served) as any;
    expect(kept.datasources[0].config).not.toHaveProperty('password');
  });

  it('mutates none of its three inputs', () => {
    const incoming = structuredClone(served);
    const before = structuredClone([incoming, stored, served]);
    restoreWithheldPackageValues(incoming, stored, served);
    expect([incoming, stored, served]).toEqual(before);
  });
});
