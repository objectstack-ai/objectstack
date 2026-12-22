// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A row stored before the hosting platform managed its key is not in force on
 * a cloud-managed process (#41149, maintainer ruling: ignore it in code, delete
 * nothing).
 *
 * No door shows or clears such a row, so before this rule an environment kept
 * running on, for example, an AI provider its administrators could no longer
 * see. Every resolution entry is pinned here, over both stores (the data engine
 * and the in-memory fallback), hosted and self-hosted (the control).
 */

import { afterEach, describe, expect, it } from 'vitest';
import { resetCloudManagedForTesting } from '@objectstack/core';
import { NoopCryptoAdapter } from './crypto-adapter.js';
import { SettingsService } from './settings-service.js';
import { builtinSettingsManifests, withAiEmbedderSection } from './manifests/index.js';

function hosted(on: boolean): void {
  if (on) process.env.OS_CLOUD_MANAGED = '1';
  else delete process.env.OS_CLOUD_MANAGED;
  resetCloudManagedForTesting();
}

const STORED = [
  { namespace: 'ai', key: 'provider', value: 'openai' },
  { namespace: 'ai', key: 'openai_base_url', value: 'https://own-provider.example.test/v1' },
  { namespace: 'ai', key: 'title_max_length', value: 24 },
  { namespace: 'storage', key: 'max_upload_mb', value: 5 },
];

interface StoredRow { id: string; namespace: string; key: string; value: unknown; encrypted: boolean }

/** A data engine holding `rows` in the deployment-wide store and nothing in the scoped one. */
function engineOver(rows: StoredRow[]) {
  const tables: Record<string, any[]> = { sys_platform_setting: rows, sys_setting: [] };
  return {
    async find(object: string, query: { where?: Record<string, unknown>; limit?: number }) {
      const where = Object.entries(query.where ?? {});
      const found = (tables[object] ?? []).filter((row) => where.every(([k, v]) => row[k] === v));
      return typeof query.limit === 'number' ? found.slice(0, query.limit) : found;
    },
  };
}

/** A service whose store already holds {@link STORED}, saved while nothing was managed. */
async function boot(store: 'engine' | 'memory', declared: Record<string, string> = {}) {
  hosted(false);
  const rows = STORED.map((r, i) => ({ id: `s${i}`, encrypted: false, ...r }));
  // Filled in after the rows are saved: a variable already set locks the save.
  const env: Record<string, string> = {};
  // The own provider needs a key saved with it; the value is a fake.
  const crypto = Object.assign(new NoopCryptoAdapter(), { confidential: true });
  const service = new SettingsService({ env, crypto, ...(store === 'engine' ? { engine: engineOver(rows) as any } : {}) });
  for (const m of builtinSettingsManifests) {
    service.registerManifest((m.namespace === 'ai' ? withAiEmbedderSection(m) : m) as any);
  }
  if (store === 'memory') {
    await service.setMany('ai', { openai_api_key: 'sk-test', openai_base_url: STORED[1].value, provider: 'openai', title_max_length: 24 });
    await service.setMany('storage', { max_upload_mb: 5 });
  }
  Object.assign(env, declared);
  return { service, rows };
}

for (const store of ['engine', 'memory'] as const) {
  describe(`rows stored before the platform managed the key (${store} store)`, () => {
    afterEach(() => hosted(false));

    it('self-hosted (control): every stored row answers', async () => {
      const { service } = await boot(store);
      expect(await service.get('ai', 'provider')).toMatchObject({ value: 'openai', source: 'global' });
      expect(await service.get('storage', 'max_upload_mb')).toMatchObject({ value: 5, source: 'global' });
    });

    it('hosted: get, getWithRow, getMany and getNamespace answer the default of a hidden key', async () => {
      const { service, rows } = await boot(store);
      hosted(true);
      expect((await service.get('ai', 'provider')).source).toBe('default');
      expect((await service.get('ai', 'openai_base_url')).value ?? null).toBeNull();
      const withRow = await service.getWithRow('ai', 'provider');
      expect(withRow.resolved.source).toBe('default');
      expect(withRow.row).toBeUndefined();
      expect((await service.getMany('ai', ['provider'])).provider.source).toBe('default');
      expect((await service.getNamespace('ai')).values.provider.source).toBe('default');
      const limit = (await service.getNamespace('storage')).values.max_upload_mb;
      expect(limit).toMatchObject({ value: 100, source: 'default' });
      expect(limit.cascadeChain?.map((e) => e.scope)).toEqual(['default']);
      // Nothing is deleted: the same store answers in full once not managed.
      expect(rows).toHaveLength(STORED.length);
      hosted(false);
      expect((await service.get('ai', 'provider')).value).toBe('openai');
    });

    it('hosted: a key the environment still serves keeps its stored value', async () => {
      const { service } = await boot(store);
      hosted(true);
      expect(await service.get('ai', 'title_max_length')).toMatchObject({ value: 24, source: 'global' });
      expect((await service.getNamespace('ai')).values.title_max_length.value).toBe(24);
    });

    it('hosted: the platform\'s environment variable answers, with no stored row listed beneath it', async () => {
      const { service } = await boot(store, { OS_STORAGE_MAX_UPLOAD_MB: '50' });
      hosted(true);
      expect(await service.get('storage', 'max_upload_mb')).toMatchObject({ value: 50, source: 'env' });
      const chain = (await service.getNamespace('storage')).values.max_upload_mb.cascadeChain ?? [];
      expect(chain.map((e) => e.scope)).not.toContain('global');
    });
  });
}
