// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42357 — a stored blank under a declared `valueDomain` reads as
 * unset.
 *
 * The write door refuses a blank for such a key, but a row saved before it did
 * still holds one. Every row here is therefore planted in the store, never
 * written through `set`, which would refuse it.
 */

import { describe, it, expect } from 'vitest';
import type { SettingsManifest } from '@objectstack/spec/system';
import { SettingsService } from './settings-service.js';
import type { SettingsRow } from './settings-service.types.js';
import { localizationSettingsManifest } from './manifests/localization.manifest.js';

const NS = 'blank_probe';
const USER = 'u1';

/** `scope: 'user'`, so the global, tenant and user rungs can all hold a row. */
const MANIFEST: SettingsManifest = {
  namespace: NS,
  version: 1,
  label: 'Blank probe',
  scope: 'user',
  readPermission: 'setup.access',
  writePermission: 'setup.write',
  specifiers: [
    { type: 'text', key: 'zone', label: 'Zone', required: false, default: 'UTC', valueDomain: 'iana_time_zone' },
    // The control: the same key without a declared domain.
    { type: 'text', key: 'note', label: 'Note', required: false, default: 'none' },
  ],
};

type Rung = 'global' | 'tenant' | 'user';

function boot(env: Record<string, string> = {}) {
  const svc = new SettingsService({ env });
  svc.registerManifest(MANIFEST);
  svc.registerManifest(localizationSettingsManifest);
  const memory = (svc as any).memory as SettingsRow[];
  const plant = (scope: Rung, value: unknown, over: Partial<SettingsRow> = {}) => {
    memory.push({
      namespace: NS, key: 'zone', scope, user_id: scope === 'user' ? USER : null, organization_id: null,
      value, value_enc: null, encrypted: false, ...over,
    });
  };
  return { svc, memory, plant };
}

const rungsOf = (r: { cascadeChain?: Array<{ scope: string; value: unknown }> }) =>
  r.cascadeChain?.map((e) => [e.scope, e.value]);

describe('a stored blank for a key that declares a valueDomain reads as unset', () => {
  for (const scope of ['global', 'tenant', 'user'] as const) {
    for (const blank of ['', ' \t ']) {
      it(`${scope} rung, ${JSON.stringify(blank)}: the default answers, with source default`, async () => {
        const { svc, plant } = boot();
        plant(scope, blank);

        const got = await svc.get(NS, 'zone', { userId: USER });
        expect(got).toMatchObject({ value: 'UTC', source: 'default', locked: false });
        // The rung is listed as a cleared row's is: present, holding nothing.
        expect(rungsOf(got)).toEqual([[scope, null], ['default', 'UTC']]);
      });
    }
  }

  it('the batched reads and the row read give the same answer', async () => {
    const { svc, plant } = boot();
    plant('tenant', '');
    const ctx = { userId: USER };

    const one = await svc.get(NS, 'zone', ctx);
    expect(one.source).toBe('default');
    expect((await svc.getMany(NS, ['zone'], ctx)).zone).toEqual(one);
    expect((await svc.getNamespace(NS, ctx)).values.zone).toEqual(one);
    // No stored row answers, so none is named.
    expect(await svc.getWithRow(NS, 'zone', ctx)).toEqual({ resolved: one });
  });

  it('a shipped key: a tenant localization.timezone saved as "" reads UTC from the default', async () => {
    const { svc, plant } = boot();
    plant('tenant', '', { namespace: 'localization', key: 'timezone' });

    expect(await svc.get('localization', 'timezone')).toMatchObject({ value: 'UTC', source: 'default' });
  });
});

describe('the cascade around a blank rung', () => {
  it('a real value above the blank answers, and one below it is reached', async () => {
    const above = boot();
    above.plant('global', 'Asia/Tokyo');
    above.plant('tenant', '');
    expect(await above.svc.get(NS, 'zone', { userId: USER })).toMatchObject({ value: 'Asia/Tokyo', source: 'global' });

    const below = boot();
    below.plant('global', '');
    below.plant('tenant', '');
    below.plant('user', 'Europe/Zurich', { updated_by: 'writer_of_user_row' });
    expect(await below.svc.get(NS, 'zone', { userId: USER })).toMatchObject({ value: 'Europe/Zurich', source: 'user' });
    // The row named is the one that answers, not a blank one above it.
    expect((await below.svc.getWithRow(NS, 'zone', { userId: USER })).row?.updatedBy).toBe('writer_of_user_row');
  });

  it('beneath an env pin the blank is listed as nothing stored', async () => {
    const { svc, plant } = boot({ OS_BLANK_PROBE_ZONE: 'Asia/Tokyo' });
    plant('user', '');

    const { zone } = (await svc.getNamespace(NS, { userId: USER })).values;
    expect(zone).toMatchObject({ value: 'Asia/Tokyo', source: 'env', locked: true });
    expect(rungsOf(zone)).toEqual([['env', 'Asia/Tokyo'], ['user', null], ['default', 'UTC']]);
  });
});

describe('a locked row that holds a blank', () => {
  for (const scope of ['global', 'tenant'] as const) {
    it(`${scope} rung: the read reports the default as locked, and a write below is refused`, async () => {
      const { svc, memory, plant } = boot();
      plant(scope, '', { locked: true, locked_reason: 'One zone for everyone.' });
      const before = structuredClone(memory);

      expect(await svc.get(NS, 'zone', { userId: USER })).toMatchObject({
        value: 'UTC', source: 'default', locked: true, lockedReason: 'One zone for everyone.',
      });
      await expect(svc.set(NS, 'zone', 'Asia/Tokyo', { userId: USER })).rejects.toMatchObject({
        code: 'SETTINGS_LOCKED', reason: `locked-by-${scope}`,
      });
      expect(memory).toEqual(before);
    });
  }
});

describe('what stays as it was', () => {
  it('a key with no valueDomain keeps a stored blank as its effective value', async () => {
    for (const blank of ['', '  ']) {
      const { svc, plant } = boot();
      plant('tenant', blank, { key: 'note' });
      expect(await svc.get(NS, 'note', { userId: USER })).toMatchObject({ value: blank, source: 'tenant' });
    }
  });

  it('a clear still nulls the stored blank', async () => {
    const { svc, memory, plant } = boot();
    plant('user', '');
    await svc.set(NS, 'zone', null, { userId: USER });
    expect(memory.map((r) => r.value)).toEqual([null]);
  });
});
