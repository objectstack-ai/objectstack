/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#27052 — the console's one workspace-preference store: a
 * preference × scope keyed `localStorage` entry holding a small versioned
 * record, read as "no choice" whenever it cannot be read. This file runs in
 * the node project (no `window`); the live hook and its cross-tab path are
 * driven in `workspacePreference.hook.test.tsx`.
 */

import { describe, it, expect } from 'vitest';
import {
  RECORD_RELATED_ARRANGEMENT_PREFERENCE,
  APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE,
  RECORD_DETAILS_WIDTH_PREFERENCE,
  defineWorkspacePreference,
  objectPreferenceScope,
  readWorkspacePreference,
  versionedPreferenceCodec,
  workspacePreferenceStorageKey,
  writeWorkspacePreference,
} from './workspacePreference';

const memoryStorage = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
};

describe('workspacePreference keys (objectstack#27052)', () => {
  it('one key per preference × scope; the per-object scope names the object', () => {
    expect(objectPreferenceScope('crm_lead')).toBe('object:crm_lead');
    expect(workspacePreferenceStorageKey(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, objectPreferenceScope('crm_lead'))).toBe(
      'os:pref:approvals.queue.open-next@object:crm_lead',
    );
    const userScoped = defineWorkspacePreference({ name: 'demo.user', codec: { decode: (s) => s, encode: (v: string) => v } });
    expect(workspacePreferenceStorageKey(userScoped)).toBe('os:pref:demo.user');
  });

  it('a preference with a spelling of its own keeps it', () => {
    const legacy = defineWorkspacePreference({
      name: 'demo.legacy',
      storageKey: () => 'os:demo-legacy',
      codec: { decode: (s) => s, encode: (v: string) => v },
    });
    const storage = memoryStorage();
    writeWorkspacePreference(legacy, 'user', 'kept', storage);
    expect(storage.kept.get('os:demo-legacy')).toBe('kept');
  });
});

describe('the column switch — a versioned record (objectstack#27052)', () => {
  const lead = objectPreferenceScope('crm_lead');
  const product = objectPreferenceScope('crm_product');

  it('stores a record carrying `v`, and reads it back per object', () => {
    const storage = memoryStorage();
    writeWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead, 'off', storage);
    const stored = JSON.parse(storage.kept.get('os:pref:approvals.queue.open-next@object:crm_lead')!);
    expect(stored).toEqual({ value: 'off', v: 1 });
    expect(readWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead, storage)).toBe('off');
    // Another object, and another preference, have no choice.
    expect(readWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, product, storage)).toBeUndefined();
    expect(readWorkspacePreference(RECORD_RELATED_ARRANGEMENT_PREFERENCE, lead, storage)).toBeUndefined();
    writeWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead, 'on', storage);
    expect(readWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead, storage)).toBe('on');
  });

  it('reads no choice from a record of another version, a value it does not know, or a spelling that is not a record', () => {
    const key = 'os:pref:approvals.queue.open-next@object:crm_lead';
    const storageWith = (value: string) => ({ getItem: (k: string) => (k === key ? value : null) });
    for (const spelling of ['{"value":"off","v":2}', '{"value":"off"}', '{"value":"hidden","v":1}', 'off', '[1]', 'null', '{']) {
      expect(readWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead, storageWith(spelling))).toBeUndefined();
    }
  });

  it('reads no choice with no storage, or with one that throws; a write to either throws nothing', () => {
    expect(readWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead, null)).toBeUndefined();
    const throwing = { getItem: () => { throw new Error('SecurityError'); } };
    expect(readWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead, throwing)).toBeUndefined();
    expect(() => writeWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead, 'off', null)).not.toThrow();
    const refusing = { setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(() => writeWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, product, 'off', refusing)).not.toThrow();
  });

  it('with no `window` (SSR — this file runs in the node project), the default storage is absent: no choice', () => {
    expect(typeof window).toBe('undefined');
    expect(readWorkspacePreference(APPROVAL_QUEUE_OPEN_NEXT_PREFERENCE, lead)).toBeUndefined();
  });
});

describe('the pinned details\' width — per person, per object (objectstack#35890)', () => {
  const lead = objectPreferenceScope('crm_lead');

  it('stores `{ width, v: 1 }` per object and reads it back', () => {
    const storage = memoryStorage();
    writeWorkspacePreference(RECORD_DETAILS_WIDTH_PREFERENCE, lead, 520, storage);
    expect(JSON.parse(storage.kept.get('os:pref:record.columns.details-width@object:crm_lead')!)).toEqual({ width: 520, v: 1 });
    expect(readWorkspacePreference(RECORD_DETAILS_WIDTH_PREFERENCE, lead, storage)).toBe(520);
    expect(readWorkspacePreference(RECORD_DETAILS_WIDTH_PREFERENCE, objectPreferenceScope('crm_product'), storage)).toBeUndefined();
  });

  it('reads no width from a value that is not a positive finite number', () => {
    const key = 'os:pref:record.columns.details-width@object:crm_lead';
    const storageWith = (value: string) => ({ getItem: (k: string) => (k === key ? value : null) });
    for (const spelling of ['{"width":0,"v":1}', '{"width":-5,"v":1}', '{"width":"400","v":1}', '{"width":400,"v":2}', '{"width":null,"v":1}', '400']) {
      expect(readWorkspacePreference(RECORD_DETAILS_WIDTH_PREFERENCE, lead, storageWith(spelling))).toBeUndefined();
    }
  });
});

describe('versionedPreferenceCodec (objectstack#27052)', () => {
  it('a record-shaped value round-trips; `v` is written last and always', () => {
    const codec = versionedPreferenceCodec<{ order: string[]; collapsed: string[] }>({
      version: 3,
      toRecord: (value) => ({ ...value }),
      fromRecord: (record) =>
        Array.isArray(record.order) && Array.isArray(record.collapsed)
          ? { order: record.order as string[], collapsed: record.collapsed as string[] }
          : undefined,
    });
    const spelling = codec.encode({ order: ['a', 'b'], collapsed: ['b'] });
    expect(JSON.parse(spelling)).toEqual({ order: ['a', 'b'], collapsed: ['b'], v: 3 });
    expect(codec.decode(spelling)).toEqual({ order: ['a', 'b'], collapsed: ['b'] });
    expect(codec.decode('{"order":[],"collapsed":[],"v":2}')).toBeUndefined();
  });
});
