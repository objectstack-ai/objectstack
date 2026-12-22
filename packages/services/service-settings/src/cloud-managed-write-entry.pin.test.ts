// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * On a cloud-managed process no new settings-history row can name a key the
 * hosting platform manages (`cloud-managed-settings.ts`, "Settings history").
 *
 * The HTTP doors are pinned in `cloud-managed-settings.pin.test.ts`. This suite
 * pins the claim where it is decided: `SettingsService.setMany`, the write
 * entry every stored settings value passes, driven IN PROCESS by a trusted
 * caller (no `enforced`), the way a platform-side writer would call it. A
 * refusal is judged by what did not happen as much as by the error: no stored
 * value, no `config_change` row (`audit`), no settings audit row
 * (`auditWriter`), no change event.
 *
 * Every case runs twice on the same composition: hosted (`OS_CLOUD_MANAGED=1`)
 * and self-hosted, the control, where the same write lands and is recorded.
 */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCloudManagedForTesting } from '@objectstack/core';
import { INTERNAL_RECORD_NAMESPACE_PREFIX, SettingsService } from './settings-service.js';
import { builtinSettingsManifests, withAiEmbedderSection } from './manifests/index.js';
import {
  CLOUD_MANAGED_HIDDEN_SETTINGS,
  SettingsCloudManagedError,
} from './cloud-managed-settings.js';
import {
  SettingsCloudManagedError as EntrySettingsCloudManagedError,
  type SettingsCloudManagedDetails as EntrySettingsCloudManagedDetails,
} from './index.js';

function hosted(on: boolean): void {
  if (on) process.env.OS_CLOUD_MANAGED = '1';
  else delete process.env.OS_CLOUD_MANAGED;
  resetCloudManagedForTesting();
}

interface Booted {
  service: SettingsService;
  audit: ReturnType<typeof vi.fn>;
  auditWriter: ReturnType<typeof vi.fn>;
  events: ReturnType<typeof vi.fn>;
}

function boot(): Booted {
  const audit = vi.fn(async () => {});
  const auditWriter = vi.fn(async () => {});
  const service = new SettingsService({
    env: {},
    audit: { record: audit } as any,
    auditWriter: { write: auditWriter } as any,
  });
  for (const m of builtinSettingsManifests) {
    service.registerManifest((m.namespace === 'ai' ? withAiEmbedderSection(m) : m) as any);
  }
  const events = vi.fn();
  service.subscribe(undefined, events);
  return { service, audit, auditWriter, events };
}

/** Nothing was recorded anywhere a history row comes from. */
function expectNothingRecorded(b: Booted): void {
  expect(b.audit).not.toHaveBeenCalled();
  expect(b.auditWriter).not.toHaveBeenCalled();
  expect(b.events).not.toHaveBeenCalled();
}

function expectRecorded(b: Booted, namespace: string, key: string): void {
  expect(b.audit).toHaveBeenCalledWith(expect.objectContaining({ namespace, key }));
  expect(b.auditWriter).toHaveBeenCalledWith(expect.objectContaining({ namespace, key }));
  expect(b.events).toHaveBeenCalledWith(expect.objectContaining({ namespace, key }));
}

async function refusal(write: Promise<unknown>): Promise<SettingsCloudManagedError> {
  const err = await write.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(SettingsCloudManagedError);
  return err as SettingsCloudManagedError;
}

for (const managed of [true, false]) {
  describe(`the settings write entry, in process, ${managed ? 'cloud-managed' : 'self-hosted (control)'}`, () => {
    afterEach(() => hosted(false));

    it('a trusted write of a hidden ai key, beside a served one, is refused whole when hosted; nothing stored or recorded', async () => {
      hosted(managed);
      const b = boot();
      const write = b.service.setMany('ai', { temperature: 0.2, title_max_length: 20 });
      if (managed) {
        const err = await refusal(write);
        expect(err.details).toEqual({ namespace: 'ai', managedBy: 'platform', keys: ['temperature'] });
        expect((await b.service.get('ai', 'temperature')).source).toBe('default');
        expect((await b.service.get('ai', 'title_max_length')).value).not.toBe(20);
        expectNothingRecorded(b);
      } else {
        await write;
        expect((await b.service.get('ai', 'temperature')).value).toBe(0.2);
        expectRecorded(b, 'ai', 'temperature');
      }
    });

    it('set() of a whole-hidden namespace (storage) is refused when hosted; nothing stored or recorded', async () => {
      hosted(managed);
      const b = boot();
      const write = b.service.set('storage', 'local_root', '/srv/files');
      if (managed) {
        const err = await refusal(write);
        expect(err.details).toEqual({ namespace: 'storage', managedBy: 'platform' });
        expect((await b.service.get('storage', 'local_root')).value).not.toBe('/srv/files');
        expectNothingRecorded(b);
      } else {
        await write;
        expect((await b.service.get('storage', 'local_root')).value).toBe('/srv/files');
        expectRecorded(b, 'storage', 'local_root');
      }
    });

    describe('a clear of a row stored before the platform managed the key', () => {
      // The row an administrator saved while the environment was self-hosted.
      let b: Booted;
      beforeEach(async () => {
        hosted(false);
        b = boot();
        await b.service.setMany('ai', { temperature: 0.4, max_tokens: 2048 });
        b.audit.mockClear();
        b.auditWriter.mockClear();
        b.events.mockClear();
        hosted(managed);
      });

      it('resetNamespace() is refused when hosted: the stored row stays, and no row records its value again', async () => {
        const reset = b.service.resetNamespace('ai');
        if (managed) {
          const err = await refusal(reset);
          expect(err.details.keys).toEqual(expect.arrayContaining(['temperature', 'max_tokens']));
          expect((await b.service.get('ai', 'temperature')).value).toBe(0.4);
          expectNothingRecorded(b);
        } else {
          expect(await reset).toBeGreaterThan(0);
          expect((await b.service.get('ai', 'temperature')).source).toBe('default');
          expectRecorded(b, 'ai', 'temperature');
        }
      });

      it('the built-in reset action, run in process, is refused when hosted', async () => {
        const run = b.service.runAction('ai', 'reset', {});
        if (managed) {
          await refusal(run);
          expect((await b.service.get('ai', 'temperature')).value).toBe(0.4);
          expectNothingRecorded(b);
        } else {
          expect((await run).ok).toBe(true);
          expectRecorded(b, 'ai', 'temperature');
        }
      });

      it('a registered reset handler that clears the namespace (the AI service\'s shape) writes nothing when hosted', async () => {
        b.service.registerAction('ai', 'reset', async ({ ctx }) => {
          const cleared = await b.service.resetNamespace('ai', ctx ?? {});
          return { ok: true, severity: 'info', message: `cleared ${cleared}` };
        });
        const answer = await b.service.runAction('ai', 'reset', {});
        if (managed) {
          expect(answer.ok).toBe(false);
          expect((await b.service.get('ai', 'temperature')).value).toBe(0.4);
          expectNothingRecorded(b);
        } else {
          expect(answer.ok).toBe(true);
          expectRecorded(b, 'ai', 'temperature');
        }
      });
    });

    it('a trusted write of served ai keys only is stored and recorded either way', async () => {
      hosted(managed);
      const b = boot();
      await b.service.setMany('ai', { title_max_length: 24, trace_enabled: false });
      expect((await b.service.get('ai', 'title_max_length')).value).toBe(24);
      expectRecorded(b, 'ai', 'title_max_length');
    });
  });
}

/**
 * The writer census the header states, held to the source: if a second path
 * to a stored row or a history row appears, the claim "one write entry"
 * stops being true and this fails, naming where to look.
 */
describe('the write entry is the only writer of a settings row or a settings-history row', () => {
  const source = readFileSync(new URL('./settings-service.ts', import.meta.url), 'utf8');
  const count = (needle: string): number => source.split(needle).length - 1;
  const setManyStart = source.indexOf('  async setMany(');
  const setManyEnd = source.indexOf('\n  }\n', setManyStart);

  it('upsertRow, the audit sink and the audit writer each have exactly one call site, inside setMany, after the hosted refusal', () => {
    expect(setManyStart).toBeGreaterThan(0);
    const refusalAt = source.indexOf('assertWriteServed(namespace, Object.keys(patch))', setManyStart);
    expect(refusalAt, 'setMany refuses a hidden key').toBeGreaterThan(setManyStart);
    expect(refusalAt).toBeLessThan(setManyEnd);
    for (const call of ['this.upsertRow(', 'this.audit.record(', 'this.auditWriter.write(']) {
      expect(count(call), call).toBe(1);
      const at = source.indexOf(call);
      expect(at, `${call} lies inside setMany`).toBeGreaterThan(refusalAt);
      expect(at, `${call} lies inside setMany`).toBeLessThan(setManyEnd);
    }
  });

  it('recordOnce, the one other store write, cannot reach a hidden namespace', () => {
    for (const namespace of Object.keys(CLOUD_MANAGED_HIDDEN_SETTINGS)) {
      expect(namespace.startsWith(INTERNAL_RECORD_NAMESPACE_PREFIX), namespace).toBe(false);
    }
  });
});

/**
 * The refusal is importable from the package entry, so an in-process caller
 * of `setMany` branches with `instanceof` instead of matching `err.name`.
 */
describe('the cloud-managed refusal, as the package entry exports it', () => {
  afterEach(() => hosted(false));

  it('a hosted in-process refusal is an instance of the entry-exported class, carrying the entry-exported details', async () => {
    hosted(true);
    const b = boot();
    const err = await b.service.setMany('storage', { local_root: '/srv/files' }).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(EntrySettingsCloudManagedError);
    const details: EntrySettingsCloudManagedDetails = (err as EntrySettingsCloudManagedError).details;
    expect(details).toEqual({ namespace: 'storage', managedBy: 'platform' });
  });
});
