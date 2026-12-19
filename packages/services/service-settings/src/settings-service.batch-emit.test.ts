// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `setMany` announces a batch once every row of it is written.
 *
 * Subscribers of `settings:changed` re-read the namespace on each event:
 * plugin-auth starts a settings pass per event and rebuilds the whole
 * audience from what it reads. An event fired between two rows of one batch
 * hands that pass a state nobody wrote — the new posture with the old
 * sibling — and it runs until a later pass lands.
 *
 * The second key here is secret-valued, so its write passes through the
 * secret store, which yields a macrotask before it stores. That makes the
 * window between the two rows real and deterministic: with an event per
 * row, the first event's handler finishes reading before the second row
 * exists.
 */

import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { IPubSub } from '@objectstack/spec/contracts';
import type { SettingsChangeEvent } from '@objectstack/spec/system';
import { SettingsService } from './settings-service.js';
import { LocalCryptoProvider } from './local-crypto-provider.js';
import type { SettingsSecretStore } from './settings-service.types.js';

const NS = 'batch_probe';

const PROBE_MANIFEST = {
  namespace: NS,
  label: 'Batch probe',
  specifiers: [
    { type: 'text', key: 'audience_posture', label: 'Posture', scope: 'global', default: 'invite_only' },
    { type: 'password', key: 'access_key', label: 'Access key', scope: 'global' },
  ],
} as any;

/** A secret store that yields a macrotask before each insert; `failFor` keys reject. */
function slowSecretStore(failFor: ReadonlySet<string> = new Set()): SettingsSecretStore {
  const rows = new Map<string, any>();
  return {
    async insert(row) {
      await new Promise((r) => setImmediate(r));
      if (failFor.has(row.key)) throw new Error(`secret store unavailable for ${row.key}`);
      rows.set(row.id, row);
      return { id: row.id };
    },
    async get(id) {
      return rows.get(id) ?? null;
    },
    async update(id, patch) {
      rows.set(id, { ...rows.get(id), ...patch });
    },
  };
}

function boot(failFor?: ReadonlySet<string>) {
  const svc = new SettingsService({
    env: {},
    cryptoProvider: new LocalCryptoProvider({ key: randomBytes(32) }),
    secretStore: slowSecretStore(failFor),
  });
  svc.registerManifest(PROBE_MANIFEST);
  return svc;
}

/** What a subscriber reads for both keys, started inside the event's handler. */
async function readBoth(svc: SettingsService) {
  const [posture, accessKey] = await Promise.all([
    svc.get(NS, 'audience_posture'),
    svc.get(NS, 'access_key'),
  ]);
  return { audience_posture: posture.value, access_key: accessKey.value };
}

describe('SettingsService.setMany — the batch is announced once it is written', () => {
  it("a subscriber reading both keys in the first event's handler reads the whole batch", async () => {
    const svc = boot();
    await svc.setMany(NS, { audience_posture: 'invite_only', access_key: 'old-key' });

    const reads: Array<Promise<Record<string, unknown>>> = [];
    svc.subscribe(NS, () => {
      reads.push(readBoth(svc));
    });

    await svc.setMany(NS, { audience_posture: 'open', access_key: 'new-key' });

    expect(reads).toHaveLength(2);
    expect(await reads[0]).toEqual({ audience_posture: 'open', access_key: 'new-key' });
    expect(await reads[1]).toEqual({ audience_posture: 'open', access_key: 'new-key' });
  });

  it('peer replicas are told only once the batch is written', async () => {
    const svc = boot();
    await svc.setMany(NS, { audience_posture: 'invite_only', access_key: 'old-key' });

    const reads: Array<Promise<Record<string, unknown>>> = [];
    const published: string[] = [];
    const pubsub = {
      async publish(_channel: string, payload: { key: string }) {
        published.push(payload.key);
        reads.push(readBoth(svc));
      },
      subscribe: () => () => {},
      close: async () => {},
    } as unknown as IPubSub;
    svc.attachSettingsChangePubSub(pubsub, 'node-a');

    await svc.setMany(NS, { audience_posture: 'open', access_key: 'new-key' });

    expect(published).toEqual(['audience_posture', 'access_key']);
    expect(await reads[0]).toEqual({ audience_posture: 'open', access_key: 'new-key' });
  });

  it('fires one event per key, in patch order, with the unchanged event shape', async () => {
    const svc = boot();
    await svc.setMany(NS, { audience_posture: 'open' });

    const events: SettingsChangeEvent[] = [];
    svc.subscribe(NS, (e) => {
      events.push(e);
    });

    await svc.setMany(NS, { access_key: 'k', audience_posture: null });

    expect(events.map((e) => [e.key, e.action])).toEqual([
      ['access_key', 'set'],
      ['audience_posture', 'reset'],
    ]);
    for (const e of events) {
      expect(Object.keys(e).sort()).toEqual(['action', 'at', 'key', 'namespace', 'scope']);
      expect(e).toMatchObject({ namespace: NS, scope: 'global' });
    }
  });

  it('a write failing on the second key still announces the first', async () => {
    const svc = boot(new Set(['access_key']));

    const events: SettingsChangeEvent[] = [];
    const reads: Array<Promise<Record<string, unknown>>> = [];
    svc.subscribe(NS, (e) => {
      events.push(e);
      reads.push(readBoth(svc));
    });

    await expect(svc.setMany(NS, { audience_posture: 'open', access_key: 'new-key' })).rejects.toThrow(
      /secret store unavailable for access_key/,
    );

    expect(events.map((e) => [e.key, e.action])).toEqual([['audience_posture', 'set']]);
    expect(await reads[0]).toEqual({ audience_posture: 'open', access_key: null });
  });
});
