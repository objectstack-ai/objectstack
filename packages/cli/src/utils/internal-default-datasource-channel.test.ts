// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41907 — `os dev` / `os start` tell their `serve` child that the URL they
 * hand it is the project's declared default datasource, so the child reads
 * that datasource's password variable. The URL alone cannot say it: an
 * operator may type the same one, and that never reads the variable.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  INTERNAL_DEFAULT_DATASOURCE_ENV,
  readDefaultDatasourceChannel,
  writeDefaultDatasourceChannel,
} from './internal-default-datasource-channel.js';

const URL = 'mysql://app@db:3306/crm?allowPublicKeyRetrieval=true';

describe('the default-datasource channel to the serve child', () => {
  it('hands on the name of the declared datasource the URL was resolved from', () => {
    const env: NodeJS.ProcessEnv = { OS_DATABASE_URL: URL };
    writeDefaultDatasourceChannel(env, { url: URL, credentialDatasource: 'crm_primary' });
    expect(readDefaultDatasourceChannel(env)).toBe('crm_primary');
  });

  it('is believed only for the URL it was written for', () => {
    const env: NodeJS.ProcessEnv = {};
    writeDefaultDatasourceChannel(env, { url: URL, credentialDatasource: 'crm_primary' });
    expect(readDefaultDatasourceChannel(env)).toBeUndefined();
    env.OS_DATABASE_URL = 'mysql://app@elsewhere:3306/crm';
    expect(readDefaultDatasourceChannel(env)).toBeUndefined();
  });

  it('the parent owns it: an inherited copy is deleted when the URL is an operator\'s', () => {
    const env: NodeJS.ProcessEnv = { OS_DATABASE_URL: URL, [INTERNAL_DEFAULT_DATASOURCE_ENV]: `crm_primary ${URL}` };
    writeDefaultDatasourceChannel(env, { url: URL });
    expect(INTERNAL_DEFAULT_DATASOURCE_ENV in env).toBe(false);
    expect(readDefaultDatasourceChannel(env)).toBeUndefined();
  });

  it('a malformed value names nothing', () => {
    for (const value of ['', 'crm_primary', ` ${URL}`]) {
      expect(readDefaultDatasourceChannel({ OS_DATABASE_URL: URL, [INTERNAL_DEFAULT_DATASOURCE_ENV]: value })).toBeUndefined();
    }
  });
});

describe('who speaks on it', () => {
  const source = (name: string): string => readFileSync(new globalThis.URL(`../commands/${name}`, import.meta.url), 'utf8');

  it('`os dev` and `os start` write their own resolution of it into the child env', () => {
    for (const name of ['dev.ts', 'start.ts']) {
      expect(source(name)).toContain('writeDefaultDatasourceChannel(localEnv, resolvedDb);');
    }
  });

  it('`os serve` reads it on each of the three routes that declare the `default` datasource', () => {
    expect(source('serve.ts').match(/readDefaultDatasourceChannel\(process\.env\)/g)).toHaveLength(3);
  });
});
