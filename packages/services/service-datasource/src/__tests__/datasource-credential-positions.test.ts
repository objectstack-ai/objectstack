// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A datasource's login secret lives in the bound secret and its certificates in
 * the datasource-level `ssl` block. Each position of `config` a client reads a
 * secret from, through the real admin service and routes: one that has a slot
 * is refused on write, one that has none stays writable, and a read withholds
 * both, names them, and gives nothing up on an untouched save.
 */

import { describe, it, expect } from 'vitest';
// Pay the SQL driver's first load at collection, not inside a clocked `it()`
// (`check:test-source-alias`).
import '@objectstack/driver-sql';
import type { StoredDatasource } from '../datasource-admin-service.js';
import { mongoResolved, mountDoor, mysqlResolved } from './admin-door.fixture.js';

const SECRET = 'fixture-secret';
const MYSQL = 'mysql://app@db.internal:3306/app';
const ssl = (options: unknown) => `ssl=${encodeURIComponent(JSON.stringify(options))}`;

const create = (driver: string, config: Record<string, unknown>) => ({
  name: 'orders', driver, schemaMode: 'external', external: {}, config,
});
const stored = (driver: string, config: Record<string, unknown>): StoredDatasource =>
  ({ name: 'orders', driver, origin: 'runtime', config }) as StoredDatasource;

/** Create is refused as a bad request, names nothing it was sent, and stores nothing. */
async function expectRefused(driver: string, config: Record<string, unknown>) {
  const { call, records } = mountDoor();
  const res = await call('POST', '', create(driver, config));
  expect(res.status).toBe(400);
  expect(res.body.error.code).toBe('DATASOURCE_ADMIN_ERROR');
  expect(JSON.stringify(res.body)).not.toContain(SECRET);
  expect(records).toEqual([]);
}

/** A stored row is served as `served`, names `withheld`, and an untouched save keeps it. */
async function expectWithheldAndKept(
  row: StoredDatasource, served: Record<string, unknown>, withheld: string[],
) {
  const { call, records } = mountDoor([row]);
  const read = await call('GET', '/orders');
  expect(read.body.data.datasource.config).toEqual(served);
  expect(read.body.data.datasource.redactedConfigKeys).toEqual(withheld);
  expect(JSON.stringify(read.body)).not.toContain(SECRET);
  const save = await call('PATCH', '/orders', { label: 'Orders', config: read.body.data.datasource.config });
  expect(save.status, JSON.stringify(save.body)).toBe(200);
  expect(records[0]).toMatchObject({ label: 'Orders', config: row.config });
  expect(records[0]!.config).toEqual(row.config);
}

describe('mysql `?ssl=` with key material', () => {
  it('a private key is refused, and the refusal names the datasource `ssl` block', async () => {
    await expectRefused('mysql', { url: `${MYSQL}?${ssl({ key: SECRET })}` });
    const res = await mountDoor().call('POST', '', create('mysql', { url: `${MYSQL}?${ssl({ key: SECRET })}` }));
    expect(JSON.stringify(res.body)).toContain('`ssl: { enabled: true');
  });

  it('a passphrase or a bundle, which has no slot, is accepted, withheld and kept', async () => {
    for (const options of [{ passphrase: SECRET, ca: 'ca' }, { pfx: SECRET, ca: 'ca' }]) {
      const url = `${MYSQL}?charset=utf8mb4&${ssl(options)}`;
      expect((await mountDoor().call('POST', '', create('mysql', { url }))).status).toBe(201);
      await expectWithheldAndKept(stored('mysql', { url }), { url: `${MYSQL}?charset=utf8mb4&${ssl({ ca: 'ca' })}` }, ['url']);
    }
  });

  it('a stored row with a private key is served without it, kept by an untouched save, and connects as before', async () => {
    const url = `${MYSQL}?${ssl({ ca: 'ca', cert: 'cert', key: SECRET })}`;
    await expectWithheldAndKept(stored('mysql', { url }), { url: `${MYSQL}?${ssl({ ca: 'ca', cert: 'cert' })}` }, ['url']);
    expect((await mysqlResolved({ config: { url } })).ssl).toMatchObject({ ca: 'ca', cert: 'cert', key: SECRET });
  });

  it('an address served with no TLS option left still opens TLS', async () => {
    // An array opens TLS too, and none of its members is an option; it is served as `{}`.
    for (const options of [{}, [{ passphrase: SECRET, rejectUnauthorized: false }]]) {
      expect((await mysqlResolved({ config: { url: `${MYSQL}?${ssl(options)}` } })).ssl).toMatchObject({ rejectUnauthorized: true });
    }
    expect((await mysqlResolved({ config: { url: MYSQL } })).ssl).toBe(false);
  });

  it('the `ssl` block the refusal names reaches the client as the same TLS options', async () => {
    const pem = (label: string) => `-----BEGIN ${label}-----\nZml4dHVyZQ==\n-----END ${label}-----\n`;
    const block = { enabled: true, rejectUnauthorized: true, ca: pem('CERTIFICATE'), cert: pem('CERTIFICATE'), key: pem('PRIVATE KEY') };
    const { enabled: _enabled, ...options } = block;
    expect((await mysqlResolved({ config: { url: MYSQL }, ssl: block })).ssl).toEqual(options);
    expect((await mysqlResolved({ config: { url: `${MYSQL}?${ssl(options)}` } })).ssl).toEqual(options);
  });

  it('CONTROL: a profile name and an object without key material are stored and served as written', async () => {
    for (const query of ['ssl=Amazon%20RDS', ssl({ rejectUnauthorized: false })]) {
      const { call } = mountDoor();
      const url = `${MYSQL}?${query}`;
      expect((await call('POST', '', create('mysql', { url }))).status).toBe(201);
      const read = await call('GET', '/orders');
      expect(read.body.data.datasource.config).toEqual({ url });
      expect(read.body.data.datasource.redactedConfigKeys).toEqual([]);
    }
  });
});

describe('mongodb `options`: a secret with no slot is accepted, withheld and kept', () => {
  const url = 'mongodb://app@db.internal:27017/app';
  const options = {
    replicaSet: 'rs0',
    pfx: SECRET,
    autoEncryption: {
      keyVaultNamespace: 'encryption.__keyVault',
      kmsProviders: {
        aws: { accessKeyId: 'a', secretAccessKey: SECRET },
        'aws:one': { accessKeyId: 'b', secretAccessKey: SECRET, sessionToken: SECRET },
        azure: { accessToken: SECRET },
        'azure:x': { tenantId: 't', clientId: 'c', clientSecret: SECRET },
        gcp: { accessToken: SECRET },
        'gcp:x': { email: 'e', privateKey: SECRET },
        'local:x': { key: SECRET },
      },
      proxyOptions: { proxyHost: 'proxy.internal', proxyPassword: SECRET },
      tlsOptions: { 'aws:one': { tlsCertificateKeyFile: '/etc/key.pem', tlsCertificateKeyFilePassword: SECRET } },
    },
  };
  const servedOptions = {
    replicaSet: 'rs0',
    autoEncryption: {
      keyVaultNamespace: 'encryption.__keyVault',
      kmsProviders: {
        aws: { accessKeyId: 'a' },
        'aws:one': { accessKeyId: 'b' },
        azure: {},
        'azure:x': { tenantId: 't', clientId: 'c' },
        gcp: {},
        'gcp:x': { email: 'e' },
        'local:x': {},
      },
      proxyOptions: { proxyHost: 'proxy.internal' },
      tlsOptions: { 'aws:one': { tlsCertificateKeyFile: '/etc/key.pem' } },
    },
  };
  const KMS = 'options.autoEncryption.kmsProviders';
  const withheld = [
    `${KMS}.aws.secretAccessKey`, `${KMS}.aws:one.secretAccessKey`, `${KMS}.aws:one.sessionToken`,
    `${KMS}.azure.accessToken`, `${KMS}.azure:x.clientSecret`, `${KMS}.gcp.accessToken`, `${KMS}.gcp:x.privateKey`,
    `${KMS}.local:x.key`, 'options.autoEncryption.proxyOptions.proxyPassword',
    'options.autoEncryption.tlsOptions.aws:one.tlsCertificateKeyFilePassword', 'options.pfx',
  ];

  it('created, read back, and saved untouched', async () => {
    const { call, records } = mountDoor();
    expect((await call('POST', '', create('mongodb', { url, options }))).status).toBe(201);
    expect(records[0]!.config).toEqual({ url, options });
    await expectWithheldAndKept(stored('mongodb', { url, options }), { url, options: servedOptions }, withheld);
  });

  it('a change beside the withheld values keeps them, and a value entered again replaces the stored one', async () => {
    const { call, records } = mountDoor([stored('mongodb', { url, options })]);
    const served = structuredClone((await call('GET', '/orders')).body.data.datasource.config);
    served.options.replicaSet = 'rs1';
    served.options.autoEncryption.kmsProviders['local:x'].key = 'entered-again';
    expect((await call('PATCH', '/orders', { config: served })).status).toBe(200);
    const kept = structuredClone(options);
    kept.replicaSet = 'rs1';
    kept.autoEncryption.kmsProviders['local:x'].key = 'entered-again';
    expect(records[0]!.config).toEqual({ url, options: kept });
  });

  it('`pfx` is read by the client from `options`', async () => {
    expect((await mongoResolved(url, { pfx: SECRET })).pfx).toBe(SECRET);
  });
});

describe('mongodb `options`: an option name in another letter case is the same option', () => {
  const url = 'mongodb://app@db.internal:27017/app';

  it('the client reads it, so the login position is refused under any spelling and named as written', async () => {
    expect((await mongoResolved(url, { AUTH: { username: 'app', password: SECRET } })).credentials.password).toBe(SECRET);
    for (const name of ['Auth', 'AUTH']) {
      const options = { [name]: { username: 'app', password: SECRET } };
      await expectRefused('mongodb', { url, options });
      const res = await mountDoor().call('POST', '', create('mongodb', { url, options }));
      expect(JSON.stringify(res.body)).toContain(`options.${name}.password`);
    }
  });

  it('a stored row is served without it, names it as written, and an untouched save keeps it', async () => {
    await expectWithheldAndKept(
      stored('mongodb', { url, options: { AUTH: { username: 'app', password: SECRET }, PROXYPASSWORD: SECRET, replicaSet: 'rs0' } }),
      { url, options: { AUTH: { username: 'app' }, replicaSet: 'rs0' } },
      ['options.AUTH.password', 'options.PROXYPASSWORD'],
    );
    // One option in two spellings: both withheld, both kept.
    await expectWithheldAndKept(
      stored('mongodb', { url, options: { proxyPassword: SECRET, PROXYPASSWORD: `${SECRET}-2` } }),
      { url, options: {} }, ['options.PROXYPASSWORD', 'options.proxyPassword'],
    );
  });

  it('a value entered under another spelling stands alone and is the one the client reads', async () => {
    const { call, records } = mountDoor([stored('mongodb', { url, options: { PROXYPASSWORD: SECRET, proxyHost: 'p', proxyUsername: 'u' } })]);
    const options = { proxyHost: 'p', proxyUsername: 'u', proxyPassword: 'entered-again' };
    expect((await call('PATCH', '/orders', { config: { url, options } })).status).toBe(200);
    expect(records[0]!.config).toEqual({ url, options });
    expect((await mongoResolved(url, options)).proxyPassword).toBe('entered-again');
  });

  it('two spellings side by side: the client takes the last one', async () => {
    const proxy = { proxyHost: 'p', proxyUsername: 'u' };
    expect((await mongoResolved(url, { ...proxy, proxyPassword: 'a', PROXYPASSWORD: 'b' })).proxyPassword).toBe('b');
    expect((await mongoResolved(url, { ...proxy, PROXYPASSWORD: 'b', proxyPassword: 'a' })).proxyPassword).toBe('a');
  });

  it('the migration refuses the row and names the position as written', async () => {
    const { call, records } = mountDoor([stored('mongodb', { url, options: { AUTH: { username: 'app', password: SECRET } } })]);
    const { result } = (await call('POST', '/orders/migrate-credential')).body.data;
    expect(result).toMatchObject({ name: 'orders', status: 'refused' });
    expect(JSON.stringify(result)).toContain('config.options.AUTH.password');
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(records[0]!.config).toEqual({ url, options: { AUTH: { username: 'app', password: SECRET } } });
  });
});

describe('a stored object in the config-level `ssl` key', () => {
  it.each(['mysql', 'postgres', 'mssql'])('%s: read without its secret members; the admin service refuses a save that sends it back and keeps the record', async (driver) => {
    const beside = { host: 'db.internal', database: 'app' };
    const ssl = { ca: 'ca', cert: 'cert', rejectUnauthorized: false };
    const row = stored(driver, { ...beside, ssl: { ...ssl, key: SECRET, passphrase: SECRET, pfx: SECRET } });
    const { call, records } = mountDoor([row]);
    const read = await call('GET', '/orders');
    expect(read.body.data.datasource.config).toEqual({ ...beside, ssl });
    expect(read.body.data.datasource.redactedConfigKeys).toEqual(['ssl.key', 'ssl.passphrase', 'ssl.pfx']);
    expect(JSON.stringify(read.body)).not.toContain(SECRET);
    // The write door is as it was: the key is a switch, and an object there is
    // refused with nothing stored. (The metadata save refuses such a row on any
    // edit; pinned over the real save in `@objectstack/runtime`.)
    const save = await call('PATCH', '/orders', { label: 'Again', config: read.body.data.datasource.config });
    expect(save.status).toBe(400);
    expect(JSON.stringify(save.body)).toContain('config.ssl');
    expect(records[0]).toEqual(row);
  });

  it('CONTROL: the switch is stored and served as written', async () => {
    for (const ssl of [true, false]) {
      const config = { host: 'db.internal', database: 'app', ssl };
      await expectWithheldAndKept(stored('postgres', config), config, []);
    }
  });
});

describe('an address no client can read because its login holds a reserved character as it is', () => {
  it.each([
    ['postgres', 'url', 'postgresql'],
    ['mysql', 'url', 'mysql'],
    ['mongodb', 'url', 'mongodb'],
    ['turso', 'url', 'libsql'],
    ['turso', 'syncUrl', 'libsql'],
  ])('%s `%s`: refused on create; a stored row is served without its login and kept by an untouched save', async (driver, key, scheme) => {
    const beside = key === 'syncUrl' ? { url: 'file:./replica.db' } : {};
    for (const mark of ['/', '#', '?']) {
      const address = `${scheme}://app:p${mark}${SECRET}@db.internal:1234/app`;
      await expectRefused(driver, { ...beside, [key]: address });
      await expectWithheldAndKept(
        stored(driver, { ...beside, [key]: address }),
        { ...beside, [key]: `${scheme}://app@db.internal:1234/app` }, [key],
      );
    }
  });

  it('the edit the refusal asks for, the served address and the password in the secret field, replaces the stored address', async () => {
    const { call, records, secrets } = mountDoor([stored('mysql', { url: `mysql://app:p/${SECRET}@db.internal/app` })]);
    const served = (await call('GET', '/orders')).body.data.datasource.config;
    expect((await call('PATCH', '/orders', { config: served, secret: { value: 'entered-again' } })).status).toBe(200);
    expect(records[0]!.config).toEqual({ url: 'mysql://app@db.internal/app' });
    expect(secrets.get(records[0]!.external!.credentialsRef!)).toBe('entered-again');
  });

  it('the migration refuses the row and sends the admin to the secret field', async () => {
    const { call, records } = mountDoor([stored('mysql', { url: `mysql://app:p/${SECRET}@db.internal/app` })]);
    const { result } = (await call('POST', '/orders/migrate-credential')).body.data;
    expect(result).toMatchObject({ name: 'orders', status: 'refused' });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(records[0]!.config).toEqual({ url: `mysql://app:p/${SECRET}@db.internal/app` });
  });
});

describe('a credential name the driver\'s own contract does not list', () => {
  it.each([
    ['postgres', 'authToken', { host: 'db.internal', database: 'app' }],
    ['mysql', 'authToken', { host: 'db.internal', database: 'app' }],
    ['mongodb', 'authToken', { host: 'db.internal', database: 'app' }],
    ['turso', 'password', { url: 'libsql://x.turso.io' }],
  ])('%s `%s`: refused on create; a stored row is served without it and kept by an untouched save', async (driver, key, config) => {
    await expectRefused(driver, { ...config, [key]: SECRET });
    await expectWithheldAndKept(stored(driver, { ...config, [key]: SECRET }), config, [key]);
  });
});
