// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The deployment-level AI signal Studio reads (objectstack#42404, card item 4,
 * option b): discovery first, then one `GET` whose `501` alone says the AI
 * routes are not served; everything else leaves the AI types shown.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AI_SERVICE_PROBE_PATH,
  aiServicePresenceOfDiscovery,
  aiServicePresenceOfProbeStatus,
  isAiServiceNavItem,
  isAiServiceType,
  readAiServicePresence,
  resetAiServicePresenceCache,
  withoutAiServiceTypes,
} from './useAiService';

/** The open edition's document: no `ai` service registered, no `ai` route. */
const OPEN_EDITION = {
  routes: { data: '/api/v1/data', metadata: '/api/v1/meta' },
  services: { ai: { enabled: false, status: 'unavailable', handlerReady: false } },
};
/**
 * What an image whose AI service is registered with its routes turned off
 * reports — the same document a licensed deployment reports.
 */
const AI_ADVERTISED = {
  routes: { data: '/api/v1/data', metadata: '/api/v1/meta', ai: '/api/v1/ai' },
  services: { ai: { enabled: true, status: 'available', handlerReady: true, route: '/api/v1/ai' } },
};

function adapterWith(discovery: unknown) {
  return { getDiscovery: vi.fn(async () => discovery) };
}

function fetchAnswering(status: number) {
  return vi.fn(async () => new Response(JSON.stringify({ success: false }), { status })) as unknown as typeof fetch;
}

beforeEach(() => {
  resetAiServicePresenceCache();
});

describe('aiServicePresenceOfDiscovery', () => {
  it('reads the open edition as absent (unusable entry, no route)', () => {
    expect(aiServicePresenceOfDiscovery(OPEN_EDITION)).toBe('absent');
  });

  it('reads a document that withholds the ai route as absent even with no service entry', () => {
    expect(aiServicePresenceOfDiscovery({ routes: { data: '/api/v1/data' } })).toBe('absent');
  });

  it('says nothing for a document that advertises AI, or for no document', () => {
    expect(aiServicePresenceOfDiscovery(AI_ADVERTISED)).toBeNull();
    expect(aiServicePresenceOfDiscovery(null)).toBeNull();
    // A server that reports neither services nor routes says nothing either way.
    expect(aiServicePresenceOfDiscovery({ name: 'old server' })).toBeNull();
  });
});

describe('aiServicePresenceOfProbeStatus', () => {
  it('reads 501 alone as absent', () => {
    expect(aiServicePresenceOfProbeStatus(501)).toBe('absent');
    for (const status of [200, 401, 403, 404, 500, 503]) {
      expect(aiServicePresenceOfProbeStatus(status)).toBe('present');
    }
  });
});

describe('readAiServicePresence', () => {
  it('answers from discovery with no request when discovery already says no AI', async () => {
    const fetchImpl = fetchAnswering(404);
    await expect(readAiServicePresence(adapterWith(OPEN_EDITION), { base: '/x/api/v1', fetchImpl })).resolves.toBe('absent');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads 501 from the probe as absent where discovery advertises AI', async () => {
    const fetchImpl = fetchAnswering(501);
    await expect(readAiServicePresence(adapterWith(AI_ADVERTISED), { base: '/x/api/v1', fetchImpl })).resolves.toBe('absent');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(`/x/api/v1/ai${AI_SERVICE_PROBE_PATH}`);
  });

  it('reads a served route table (the probe path matches no route: 404) as present', async () => {
    const fetchImpl = fetchAnswering(404);
    await expect(readAiServicePresence(adapterWith(AI_ADVERTISED), { base: '/x/api/v1', fetchImpl })).resolves.toBe('present');
  });

  it('keeps the AI types shown when nothing can be read', async () => {
    const failing = vi.fn(async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    const unreadable = { getDiscovery: vi.fn(async () => Promise.reject(new Error('no discovery'))) };
    await expect(readAiServicePresence(unreadable, { base: '/x/api/v1', fetchImpl: failing })).resolves.toBe('present');
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it('asks nothing with no adapter (a host outside the console shell)', async () => {
    const fetchImpl = fetchAnswering(501);
    await expect(readAiServicePresence(null, { base: '/y/api/v1', fetchImpl })).resolves.toBe('present');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads once per AI base for the page load', async () => {
    const fetchImpl = fetchAnswering(501);
    const adapter = adapterWith(AI_ADVERTISED);
    const first = readAiServicePresence(adapter, { base: '/x/api/v1', fetchImpl });
    const second = readAiServicePresence(adapter, { base: '/x/api/v1', fetchImpl });
    expect(second).toBe(first);
    await first;
    expect(adapter.getDiscovery).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('the AI-service types', () => {
  it('are agent, tool and skill — and not the other AI-group types', () => {
    expect(['agent', 'tool', 'skill'].every(isAiServiceType)).toBe(true);
    expect(isAiServiceType('ai_context')).toBe(false);
    expect(isAiServiceType('knowledge_source')).toBe(false);
    expect(isAiServiceType(undefined)).toBe(false);
  });

  it('are dropped from a type list only when absent', () => {
    const entries = [{ type: 'object' }, { type: 'agent' }, { type: 'tool' }, { type: 'skill' }, { type: 'flow' }];
    expect(withoutAiServiceTypes(entries, false)).toBe(entries);
    expect(withoutAiServiceTypes(entries, true).map((e) => e.type)).toEqual(['object', 'flow']);
  });

  it('name the Studio app navigation entries that open their lists', () => {
    expect(isAiServiceNavItem({ componentRef: 'metadata:resource', params: { type: 'agent' } })).toBe(true);
    expect(isAiServiceNavItem({ componentRef: 'metadata:resource', params: { type: 'flow' } })).toBe(false);
    expect(isAiServiceNavItem({ componentRef: 'developer:api-console', params: { type: 'agent' } })).toBe(false);
    expect(isAiServiceNavItem({ type: 'group', children: [] })).toBe(false);
  });
});
