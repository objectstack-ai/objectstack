// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `datasource` carry-forward retirement for a mongodb option the edit
 * writes in another letter case than the stored one. The client reads both as
 * one option, so what the author wrote stands alone: the stored positions under
 * the old spelling are retired. An edit that names the option in no spelling,
 * or in the stored one, retires nothing. And for a stored address no client can
 * read, once the edit binds a credentials reference.
 */
import { describe, expect, it } from 'vitest';
import { getMetadataTypeCarryForwardRetirement } from './metadata-type-redaction';

const retire = getMetadataTypeCarryForwardRetirement('datasource')!;
const of = (options: unknown, driver = 'mongodb') => ({ name: 'events', driver, config: { url: 'mongodb://svc@db/app', options } });

describe('datasource retirement for a mongodb option in another letter case', () => {
  it('the option written in another case retires the stored spelling', () => {
    expect(retire(of({ proxyPassword: 'entered' }), of({ PROXYPASSWORD: 'stored', replicaSet: 'rs0' })))
      .toEqual(['config.options.PROXYPASSWORD']);
  });

  it('a block written in another case retires every withheld position inside the stored one', () => {
    const block = { kmsProviders: { aws: { secretAccessKey: 's', sessionToken: 't' } } };
    expect(retire(of({ autoEncryption: { kmsProviders: { aws: {} } } }), of({ AutoEncryption: block }))).toEqual([
      'config.options.AutoEncryption.kmsProviders.aws.secretAccessKey',
      'config.options.AutoEncryption.kmsProviders.aws.sessionToken',
    ]);
  });

  it('CONTROL: the option absent, or kept in the stored spelling, retires nothing', () => {
    const stored = of({ PROXYPASSWORD: 'stored', AUTH: { username: 'svc', password: 'stored' } });
    expect(retire(of({ AUTH: { username: 'svc' } }), stored)).toEqual([]);
    expect(retire(of({ AUTH: { username: 'svc' }, auth: { username: 'svc' } }), stored)).toEqual([]);
    expect(retire(of({ AUTH: { username: 'svc' }, proxyPassword: null }), stored)).toEqual([]);
  });

  it('CONTROL: a name below the option is another name in another case', () => {
    const kms = (name: string, provider: unknown) => of({ autoEncryption: { kmsProviders: { [name]: provider } } });
    expect(retire(kms('aws:one', { secretAccessKey: 'entered' }), kms('aws:One', { secretAccessKey: 'stored' }))).toEqual([]);
  });

  it('CONTROL: no stored body, no `options`, and another driver', () => {
    expect(retire(of({ proxyPassword: 'entered' }))).toEqual([]);
    expect(retire(of(undefined), of({ PROXYPASSWORD: 'stored' }))).toEqual([]);
    expect(retire(of({ key: 'entered' }, 'acme-db'), of({ KEY: 'stored' }, 'acme-db'))).toEqual([]);
  });
});

describe('datasource retirement of a stored address no client can read, once a reference is bound', () => {
  const bound = { credentialsRef: 'sys_secret:x' };
  const row = (url: string, external?: unknown) => ({ name: 'orders', driver: 'mysql', config: { url }, external });

  it('the stored address is retired beside the inline slot', () => {
    expect(retire(row('mysql://app@db/app', bound), row('mysql://app:p/w@db/app'))).toEqual(['config.password', 'config.url']);
  });

  it('CONTROL: with no reference bound, or an address a client reads, it is not', () => {
    expect(retire(row('mysql://app@db/app'), row('mysql://app:p/w@db/app'))).toEqual([]);
    expect(retire(row('mysql://app@db/app', bound), row('mysql://app:pw@db/app'))).toEqual(['config.password']);
  });
});
