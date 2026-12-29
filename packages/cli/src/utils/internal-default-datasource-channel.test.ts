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
  INTERNAL_PROJECT_DATABASE_ENV,
  readDefaultDatasourceChannel,
  readProjectDatabaseChannel,
  readDefaultDatasourceDeclared,
  writeDefaultDatasourceChannel,
  writeProjectDatabaseChannel,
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

  it('says that a URL is declared, also when the declaration brings its own credential, and never carries that', () => {
    const own = 'postgres://app:hunter2@db:5432/crm';
    const env: NodeJS.ProcessEnv = { OS_DATABASE_URL: own };
    writeDefaultDatasourceChannel(env, { url: own, datasourceName: 'crm_primary' });
    expect(env[INTERNAL_DEFAULT_DATASOURCE_ENV]).not.toContain('hunter2');
    expect(readDefaultDatasourceDeclared(env)).toBe('crm_primary');
    expect(readDefaultDatasourceChannel(env)).toBeUndefined();

    env.OS_DATABASE_URL = 'postgres://app@elsewhere:5432/crm';
    expect(readDefaultDatasourceDeclared(env)).toBeUndefined();

    env.OS_DATABASE_URL = URL;
    writeDefaultDatasourceChannel(env, { url: URL, datasourceName: 'crm_primary', credentialDatasource: 'crm_primary' });
    expect(readDefaultDatasourceDeclared(env)).toBe('crm_primary');
    expect(readDefaultDatasourceChannel(env)).toBe('crm_primary');
  });

  it('a URL the project resolved without a name is declared, unnamed; an operator\'s is not', () => {
    const env: NodeJS.ProcessEnv = { OS_DATABASE_URL: URL };
    expect(readDefaultDatasourceDeclared(env)).toBeUndefined();
    writeDefaultDatasourceChannel(env, { url: URL, datasourceName: '' });
    writeProjectDatabaseChannel(env, { url: URL, source: 'config-datasource' });
    expect(readDefaultDatasourceDeclared(env)).toBe('');
    expect(readDefaultDatasourceChannel(env)).toBeUndefined();
  });

  it('a parameter that reads hide and no login needs: whole beside a name with a variable, redacted without one', () => {
    const url = 'mysql://app@db:3306/crm?password2=second-factor';
    const env: NodeJS.ProcessEnv = { OS_DATABASE_URL: url };
    writeDefaultDatasourceChannel(env, { url, datasourceName: 'crm_primary', credentialDatasource: 'crm_primary' });
    expect(env[INTERNAL_DEFAULT_DATASOURCE_ENV]).toBe(`crm_primary ${url}`);
    expect(readDefaultDatasourceChannel(env)).toBe('crm_primary');

    writeDefaultDatasourceChannel(env, { url, datasourceName: 'crm_primary' });
    expect(env[INTERNAL_DEFAULT_DATASOURCE_ENV]).toMatch(/^-crm_primary /);
    expect(env[INTERNAL_DEFAULT_DATASOURCE_ENV]).not.toContain('second-factor');
    expect(readDefaultDatasourceDeclared(env)).toBe('crm_primary');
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

describe('[#46604] the channel that says the project itself resolved the URL', () => {
  it('speaks for the project\'s own answers and never for an operator\'s', () => {
    for (const [source, project] of [
      ['explicit', false], ['env', false], ['config-datasource', true], ['legacy-file', true], ['unified-default', true],
    ] as const) {
      const env: NodeJS.ProcessEnv = { OS_DATABASE_URL: URL, [INTERNAL_PROJECT_DATABASE_ENV]: URL };
      writeProjectDatabaseChannel(env, { url: URL, source });
      expect(readProjectDatabaseChannel(env), source).toBe(project);
      expect(INTERNAL_PROJECT_DATABASE_ENV in env, source).toBe(project);
    }
  });

  it('is believed only for the URL it was written for', () => {
    expect(readProjectDatabaseChannel({ [INTERNAL_PROJECT_DATABASE_ENV]: URL })).toBe(false);
    expect(readProjectDatabaseChannel({ [INTERNAL_PROJECT_DATABASE_ENV]: '', OS_DATABASE_URL: '' })).toBe(false);
    expect(readProjectDatabaseChannel({ [INTERNAL_PROJECT_DATABASE_ENV]: URL, OS_DATABASE_URL: 'mysql://app@elsewhere/crm' })).toBe(false);
  });
});

describe('who speaks on it', () => {
  const source = (name: string): string => readFileSync(new globalThis.URL(`../commands/${name}`, import.meta.url), 'utf8');

  it('`os dev` and `os start` write their own resolution of it into the child env', () => {
    for (const name of ['dev.ts', 'start.ts']) {
      expect(source(name)).toContain('writeDefaultDatasourceChannel(localEnv, resolvedDb);');
      expect(source(name)).toContain('writeProjectDatabaseChannel(localEnv, resolvedDb);');
    }
  });

  it('`os serve` reads it on each of the three routes that declare the `default` datasource', () => {
    expect(source('serve.ts').match(/readDefaultDatasourceChannel\(process\.env\)/g)).toHaveLength(3);
    expect(source('serve.ts').match(/readProjectDatabaseChannel\(process\.env\)/g)).toHaveLength(3);
    expect(source('serve.ts').match(/readDefaultDatasourceDeclared\(process\.env\)/g)).toHaveLength(3);
  });
});
