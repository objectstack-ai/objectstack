// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `config.allowPublicKeyRetrieval` of a mysql datasource, read as `mysql2`
 * resolves it (`ConnectionConfig`, no connection opened): off unless declared,
 * and a declared value holds beside a url, whatever the url says.
 */

import { describe, expect, it } from 'vitest';
// The factory loads the driver lazily; loaded here, the first case does not pay for it.
import '@objectstack/driver-sql';
import { MysqlConfigSchema } from '@objectstack/spec/data';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';

const URL_ONLY = { url: 'mysql://app@db.internal:3306/app' };
const URL_ON = { url: 'mysql://app@db.internal:3306/app?allowPublicKeyRetrieval=true' };
const FIELDS = { host: 'db.internal', port: 3306, database: 'app', username: 'app' };

async function resolved(config: Record<string, unknown>, secret?: string): Promise<any> {
  const handle: any = await createDefaultDatasourceDriverFactory({ dev: false }).create({ driver: 'mysql', config, secret } as any);
  const { client } = (handle.driver ?? handle).knex;
  try {
    return new client.driver.ConnectionConfig(client.connectionSettings);
  } finally {
    await handle.disconnect?.();
  }
}

describe('a mysql datasource and allowPublicKeyRetrieval', () => {
  it.each([
    ['fields, not declared', FIELDS, undefined, false],
    ['fields, true', FIELDS, true, true],
    ['fields, false', FIELDS, false, false],
    ['a url, not declared', URL_ONLY, undefined, false],
    ['a url, true', URL_ONLY, true, true],
    ['a url that says true, not declared', URL_ON, undefined, true],
    ['a url that says true, false', URL_ON, false, false],
  ])('%s', async (_name, base, declared, expected) => {
    const config = { ...base, ...(declared === undefined ? {} : { allowPublicKeyRetrieval: declared }) };
    expect(MysqlConfigSchema.safeParse(config).success).toBe(true);
    for (const secret of [undefined, 'bound']) {
      const client = await resolved(config, secret);
      expect(client.allowPublicKeyRetrieval).toBe(expected);
      expect([client.host, client.user, client.password ?? undefined]).toEqual(['db.internal', 'app', secret]);
    }
  });

  it('is a boolean in the config contract', () => {
    expect(MysqlConfigSchema.safeParse({ ...FIELDS, allowPublicKeyRetrieval: 'true' }).success).toBe(false);
  });
});
