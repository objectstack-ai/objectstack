// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
import { describe, it, expect } from 'vitest';
import { OwnerScopeCache } from './cache.js';

const K = OwnerScopeCache.key;

describe('OwnerScopeCache', () => {
  it('key() is component-injective (org / scope / user never collide)', () => {
    // Distinct triples must never produce the same key.
    const keys = new Set([
      K('org1', 'unit', 'a'),
      K('org1', 'unit', 'ab'),
      K('org1', 'unit_and_below', 'a'),
      K('org2', 'unit', 'a'),
      K('-', 'own_and_reports', 'a'),
    ]);
    expect(keys.size).toBe(5);
  });

  it('stores and returns a COPY (caller mutation cannot poison the cache)', () => {
    const c = new OwnerScopeCache();
    c.set(K('-', 'unit', 'a'), ['a', 'b']);
    const first = c.get(K('-', 'unit', 'a'))!;
    expect(first.sort()).toEqual(['a', 'b']);
    first.push('EVIL');
    expect(c.get(K('-', 'unit', 'a'))!.sort()).toEqual(['a', 'b']); // unchanged
  });

  it('set() copies its input (later mutation of the source array does not leak in)', () => {
    const c = new OwnerScopeCache();
    const src = ['a', 'b'];
    c.set(K('-', 'unit', 'a'), src);
    src.push('EVIL');
    expect(c.get(K('-', 'unit', 'a'))!.sort()).toEqual(['a', 'b']);
  });

  it('miss returns undefined and counts', () => {
    const c = new OwnerScopeCache();
    expect(c.get(K('-', 'unit', 'nope'))).toBeUndefined();
    expect(c.stats().misses).toBe(1);
    expect(c.stats().hits).toBe(0);
  });

  it('expires entries past the TTL (injected clock)', () => {
    let t = 1_000;
    const c = new OwnerScopeCache({ ttlMs: 100, now: () => t });
    c.set(K('-', 'unit', 'a'), ['a']);
    t = 1_099;
    expect(c.get(K('-', 'unit', 'a'))).toEqual(['a']); // still fresh
    t = 1_100;
    expect(c.get(K('-', 'unit', 'a'))).toBeUndefined(); // expired at boundary
  });

  it('ttlMs: 0 disables TTL expiry (only explicit invalidation clears)', () => {
    let t = 0;
    const c = new OwnerScopeCache({ ttlMs: 0, now: () => t });
    c.set(K('-', 'unit', 'a'), ['a']);
    t = 10_000_000;
    expect(c.get(K('-', 'unit', 'a'))).toEqual(['a']);
  });

  it('invalidateAll() drops every entry', () => {
    const c = new OwnerScopeCache();
    c.set(K('-', 'unit', 'a'), ['a']);
    c.set(K('-', 'unit', 'b'), ['b']);
    c.invalidateAll();
    expect(c.get(K('-', 'unit', 'a'))).toBeUndefined();
    expect(c.get(K('-', 'unit', 'b'))).toBeUndefined();
    expect(c.stats().size).toBe(0);
  });

  it('evicts least-recently-used entries past maxEntries', () => {
    const c = new OwnerScopeCache({ maxEntries: 2 });
    c.set(K('-', 'unit', 'a'), ['a']);
    c.set(K('-', 'unit', 'b'), ['b']);
    // Touch 'a' so 'b' becomes the LRU victim on the next insert.
    expect(c.get(K('-', 'unit', 'a'))).toEqual(['a']);
    c.set(K('-', 'unit', 'c'), ['c']);
    expect(c.stats().size).toBe(2);
    expect(c.get(K('-', 'unit', 'b'))).toBeUndefined(); // evicted
    expect(c.get(K('-', 'unit', 'a'))).toEqual(['a']);
    expect(c.get(K('-', 'unit', 'c'))).toEqual(['c']);
  });

  it('counts hits on a live entry', () => {
    const c = new OwnerScopeCache();
    c.set(K('-', 'unit', 'a'), ['a']);
    c.get(K('-', 'unit', 'a'));
    c.get(K('-', 'unit', 'a'));
    expect(c.stats().hits).toBe(2);
  });
});
