// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #30120 (ruling A3) — the pieces `os start` decides the image refusal and the
 * boot block with. The real boots, refusal and block included, are pinned end
 * to end in `test/start-deployment-durability.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
// Paid during collection, never inside a case's clock: `start.ts` loads these
// lazily, and `check:test-source-alias` reads every one it can reach.
import '@objectstack/cloud-connection';
import '@objectstack/runtime';
import '@objectstack/service-settings';
import {
  DURABILITY_CHECK_ENV,
  INTERNAL_DEPLOYMENT_FINDINGS_ENV,
  MULTI_REPLICA_AUTH_SECRET_REFUSAL,
  formatDurabilityBootBlock,
  formatDurabilityRefusal,
  isDefaultedDatabase,
  missingDurableVariables,
  readDurabilityCheckSignal,
  declaresReplicasSharingState,
  sqliteFileOf,
  writeDeploymentFindingsChannel,
} from './start.js';

describe('the image switch', () => {
  it.each([
    [undefined, 'off'],
    ['', 'off'],
    ['  ', 'off'],
    ['false', 'off'],
    ['0', 'off'],
    ['true', 'on'],
    ['TRUE', 'on'],
    [' 1 ', 'on'],
    ['yes', 'invalid'],
    ['enabled', 'invalid'],
  ])('%j reads %s', (raw, verdict) => {
    expect(readDurabilityCheckSignal({ [DURABILITY_CHECK_ENV]: raw })).toBe(verdict);
  });

  it('is not NODE_ENV: os start sets production on every boot, so production alone never refuses', () => {
    expect(readDurabilityCheckSignal({ NODE_ENV: 'production' })).toBe('off');
  });
});

describe('which variables the image requires and this boot did not get', () => {
  it('a database nobody chose is missing; one from the flag, the environment or the project config is not', () => {
    expect(isDefaultedDatabase('unified-default')).toBe(true);
    expect(isDefaultedDatabase('legacy-file')).toBe(true);
    for (const source of ['explicit', 'env', 'config-datasource'] as const) {
      expect(isDefaultedDatabase(source)).toBe(false);
    }
  });

  it('names each one missing, in the order the refusal lists them', () => {
    expect(missingDurableVariables({ databaseSource: 'unified-default', authSecretSet: false, secretKeySet: false })).toEqual([
      'OS_DATABASE_URL',
      'OS_AUTH_SECRET',
      'OS_SECRET_KEY',
    ]);
    expect(missingDurableVariables({ databaseSource: 'env', authSecretSet: true, secretKeySet: false })).toEqual(['OS_SECRET_KEY']);
    expect(missingDurableVariables({ databaseSource: 'env', authSecretSet: true, secretKeySet: true })).toEqual([]);
  });

  it('reads the file of a file: URL, and nothing of any other', () => {
    expect(sqliteFileOf('file:/data/app.db')).toBe('/data/app.db');
    expect(sqliteFileOf('file:///data/app.db')).toBe('/data/app.db');
    expect(sqliteFileOf('file:')).toBeUndefined();
    expect(sqliteFileOf('postgres://u:p@h:5432/db')).toBeUndefined();
  });
});

describe('the refusal', () => {
  const where = {
    authSecretFile: '/home/node/.objectstack/auth-secret',
    dataKeyFile: '/home/node/.objectstack/dev-crypto-key',
    defaultDatabaseFile: '/home/node/.objectstack/data/objectstack.db',
    exists: (f: string) => f.endsWith('auth-secret'),
  };

  it('names exactly the missing variables, and says how to set each', () => {
    const all = formatDurabilityRefusal(['OS_DATABASE_URL', 'OS_AUTH_SECRET', 'OS_SECRET_KEY'], where);
    expect(all).toContain('OS_DATABASE_URL, OS_AUTH_SECRET and OS_SECRET_KEY are not set');
    expect(all).toMatch(/^ {4}OS_DATABASE_URL {2}your database/m);
    expect(all).toContain('file:/path/on/a/mounted/volume/app.db');
    expect(all).toMatch(/^ {4}OS_AUTH_SECRET {3}a long random value/m);
    expect(all).toMatch(/^ {4}OS_SECRET_KEY {4}32 random bytes/m);

    const one = formatDurabilityRefusal(['OS_SECRET_KEY'], where);
    expect(one).toContain(': OS_SECRET_KEY is not set');
    expect(one).not.toContain('OS_DATABASE_URL');
    expect(one).not.toContain('OS_AUTH_SECRET');
  });

  it('says how a deployment on generated values carries them over, marking what this container holds', () => {
    const text = formatDurabilityRefusal(['OS_DATABASE_URL', 'OS_AUTH_SECRET', 'OS_SECRET_KEY'], where);
    expect(text).toContain('Carry them over before you set new ones');
    expect(text).toContain('docker exec <container> cat <file>');
    expect(text).toContain('OS_AUTH_SECRET   the contents of /home/node/.objectstack/auth-secret (present in this container)');
    expect(text).toContain('OS_SECRET_KEY    the contents of /home/node/.objectstack/dev-crypto-key\n');
    expect(text).toContain('file:/home/node/.objectstack/data/objectstack.db, if your data is that file on a kept volume');
  });
});

describe('the boot block', () => {
  it('lists each thing kept on this disk, with its file and the variable that moves it', () => {
    const block = formatDurabilityBootBlock({
      databaseFile: '/srv/.objectstack/data/objectstack.db',
      authSecretFile: '/srv/.objectstack/auth-secret',
      dataKeyFile: '/srv/.objectstack/dev-crypto-key',
    })!;
    expect(block).toContain('Production mode, and this server keeps these on its own disk');
    expect(block).toContain('Database: a SQLite file, /srv/.objectstack/data/objectstack.db (OS_DATABASE_URL is not set)');
    expect(block).toContain('Sign-in secret: generated and kept in /srv/.objectstack/auth-secret (OS_AUTH_SECRET is not set)');
    expect(block).toContain('kept in /srv/.objectstack/dev-crypto-key (OS_SECRET_KEY is not set)');
    expect(block).toContain('set OS_DATABASE_URL, OS_AUTH_SECRET and OS_SECRET_KEY');
    expect(block).toContain('Administrators see this notice in the Console too.');
  });

  it('a secret generated for this process only says so', () => {
    expect(formatDurabilityBootBlock({ authSecretFile: null })).toContain('generated for this process only');
  });

  // [#47139] The declared default is a server: the data is there, not in the file.
  it('beside a declared default it names both databases, and advises only what keeps the data', () => {
    const declared = { datasource: 'home', database: 'db.internal:5432/app', localObjects: false, yields: true, file: '/srv/o.db' };
    const block = formatDurabilityBootBlock({ dataKeyFile: '/srv/key' }, declared)!;
    expect(block).not.toContain('Database: a SQLite file');
    expect(block).not.toContain('they are lost: the data');
    expect(block).toContain('Local database file: /srv/o.db, which holds the package registry, sys_packages (OS_DATABASE_URL is not set)');
    expect(block).toContain('The other data is in db.internal:5432/app');
    expect(block).toContain('set OS_DATABASE_URL and OS_SECRET_KEY');
    expect(block).toContain('OS_DATABASE_URL has to be the URL of that same database, db.internal:5432/app');
    expect(block).toContain('every object the default rule');
    expect(block).toContain('Rows already in the local file are not moved.');
    // Nothing is handed to the Console when the file is all there is to say.
    expect(formatDurabilityBootBlock({}, declared)).not.toContain('Console');
  });

  it("beside a rule for objectPattern: '*' it asks for a default rule before OS_DATABASE_URL", () => {
    const declared = { datasource: 'home', database: 'db.internal:5432/app', localObjects: false, yields: false, file: '/srv/o.db' };
    const block = formatDurabilityBootBlock({ dataKeyFile: '/srv/key' }, declared)!;
    expect(block).toContain('To move them off this disk, set OS_SECRET_KEY, carrying');
    expect(block).toContain("first replace objectPattern: '*' with default: true in the datasourceMapping rule for\n    \"home\"");
    expect(block).toContain('do not set OS_DATABASE_URL');
    expect(block).not.toContain('OS_DATABASE_URL is not set');
    expect(block).not.toContain('OS_DATABASE_URL has to be');
    expect(formatDurabilityBootBlock({}, declared)).not.toContain('To move them off this disk');
  });

  it('a boot that keeps nothing on its disk by default prints nothing', () => {
    expect(formatDurabilityBootBlock({})).toBeUndefined();
  });
});

describe('the channel to the server process', () => {
  // The reader (`service-settings` `deployment-notice.ts`) spells the name in
  // its own module: the end-to-end pin reads the findings a real boot hands it.
  it('carries the findings as JSON, and is removed when there are none', () => {
    const env: Record<string, string | undefined> = { [INTERNAL_DEPLOYMENT_FINDINGS_ENV]: 'stale' };
    writeDeploymentFindingsChannel(env, { databaseFile: '/d.db', authSecretFile: null });
    expect(JSON.parse(env[INTERNAL_DEPLOYMENT_FINDINGS_ENV]!)).toEqual({ databaseFile: '/d.db', authSecretFile: null });
    writeDeploymentFindingsChannel(env, {});
    expect(INTERNAL_DEPLOYMENT_FINDINGS_ENV in env).toBe(false);
    env[INTERNAL_DEPLOYMENT_FINDINGS_ENV] = 'inherited';
    writeDeploymentFindingsChannel(env, undefined);
    expect(INTERNAL_DEPLOYMENT_FINDINGS_ENV in env).toBe(false);
  });
});

describe('a declared multi-replica start on the redis cluster driver mints no sign-in secret of its own', () => {
  const asks = (env: Record<string, string | undefined>) => declaresReplicasSharingState(env as NodeJS.ProcessEnv);

  it('refuses when several replicas are declared over the redis driver, by either declaration', async () => {
    expect(await asks({ OS_CLUSTER_REPLICAS: '3', OS_CLUSTER_DRIVER: 'redis' })).toBe(true);
    expect(await asks({ OS_EXPECT_MULTI_NODE: 'true', OS_CLUSTER_DRIVER: ' redis ' })).toBe(true);
  });

  it('CONTROL: a single node keeps minting, on the redis driver too', async () => {
    expect(await asks({})).toBe(false);
    expect(await asks({ OS_CLUSTER_DRIVER: 'redis' })).toBe(false);
    expect(await asks({ OS_CLUSTER_REPLICAS: '1', OS_CLUSTER_DRIVER: 'redis' })).toBe(false);
  });

  it('CONTROL: replicas declared over the memory driver, or none named, keep the boot they had', async () => {
    expect(await asks({ OS_CLUSTER_REPLICAS: '3', OS_CLUSTER_DRIVER: 'memory' })).toBe(false);
    expect(await asks({ OS_CLUSTER_REPLICAS: '3' })).toBe(false);
  });

  it('the refusal is one line naming OS_AUTH_SECRET and how to generate it, and carries no value', () => {
    expect(MULTI_REPLICA_AUTH_SECRET_REFUSAL).not.toContain('\n');
    expect(MULTI_REPLICA_AUTH_SECRET_REFUSAL).toMatch(/^\[auth\] Refusing to start: several replicas are declared/);
    expect(MULTI_REPLICA_AUTH_SECRET_REFUSAL).toContain('but OS_AUTH_SECRET is not set');
    expect(MULTI_REPLICA_AUTH_SECRET_REFUSAL).toContain('set the same value on every replica, e.g. OS_AUTH_SECRET=$(openssl rand -hex 32)');
  });
});
