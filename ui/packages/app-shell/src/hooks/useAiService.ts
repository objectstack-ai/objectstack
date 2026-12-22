// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Does THIS DEPLOYMENT serve AI at all? (objectstack#42404)
 *
 * The maintainer's decision of 2026-12-20 on the card: the open edition's AI is
 * "your AI connects to us" over MCP, and the paid editions' is "AI works inside
 * the product". Where nothing inside the product can run an agent, Studio does
 * not show the AI types that only such a service uses — agents, tool records
 * and skills (ADR-0164 D4, ADR-0165 D3). Their metadata still loads, validates
 * and packages; only Studio's surfaces for them are withheld.
 *
 * ## Why not the agent catalogue
 *
 * `useAiSurfaceEnabled` (`./useAiSurface.ts`) reads the access-filtered agent
 * catalogue, and that is right for the chat surface: it is PER USER, so a
 * person with no AI seat on an Enterprise deployment gets an empty list. For
 * Studio's types that same per-user answer would be wrong — the card's last
 * acceptance line keeps their entries for such a person. The question here is
 * the deployment's, and it has the same answer for every user.
 *
 * ## The signal (card item 4, option b)
 *
 * 1. The discovery document the shell already holds (`getDiscovery()` hands
 *    back what `connect()` read, so asking costs no request). When its `ai`
 *    service entry is not usable, or it advertises no `ai` route, the
 *    deployment has no AI service: the open edition registers none, and the
 *    entry reads `enabled: false` / `unavailable`.
 * 2. Otherwise ONE authenticated `GET` of {@link AI_SERVICE_PROBE_PATH} under
 *    the AI routes. The runtime's AI domain answers `501` for ANY `/ai/*` path
 *    once the kernel is ready and no route table was published
 *    (`packages/runtime/src/domains/ai.ts`, #31905) — which is what an image
 *    whose AI service is registered with its routes turned off (an Enterprise
 *    image without a licence) serves, while its discovery entry still reads
 *    `available`. With a route table, the path matches no route and the same
 *    domain answers `404`, so the probe never reaches an AI handler.
 *
 * Only those two readings say "no AI service". Everything else — no adapter
 * (a host outside the console shell; nothing is asked), discovery not answered
 * or unreadable, a `401`, a `5xx` other than `501`, a
 * network failure — leaves the AI types shown: a licensed deployment must look
 * exactly as it did before (the card's acceptance), so the doubt falls on the
 * side of showing.
 *
 * The answer is read once per page load and per AI base, and shared by every
 * caller ({@link readAiServicePresence} caches the promise).
 */

import * as React from 'react';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { isServiceUsable, isRouteWithheld, useAdapter, type DiscoveryInfo } from '@object-ui/react';
import { apiBase } from '../utils/apiBase.js';

/** The metadata types Studio withholds where the deployment has no AI service. */
export const AI_SERVICE_TYPES: ReadonlySet<string> = new Set(['agent', 'tool', 'skill']);

/** Whether `type` (a served, singular spelling) is one of {@link AI_SERVICE_TYPES}. */
export function isAiServiceType(type: string | null | undefined): boolean {
  return typeof type === 'string' && AI_SERVICE_TYPES.has(type);
}

/**
 * A path under the AI routes that no AI route table declares: answered by the
 * runtime's AI domain itself — `501` without a table, `404` with one — and
 * never by a handler. Its name says what it is to anyone reading a log.
 */
export const AI_SERVICE_PROBE_PATH = '/_deployment-probe';

/** `absent`: proven no AI service; `present`: not proven absent (shown). */
export type AiServicePresence = 'absent' | 'present';

/**
 * What the discovery document alone says: `absent` when its `ai` entry is not
 * usable or no `ai` route is advertised; `null` when it says nothing either
 * way (no document, or a document that names AI as served).
 */
export function aiServicePresenceOfDiscovery(discovery: unknown): AiServicePresence | null {
  if (!discovery || typeof discovery !== 'object') return null;
  const doc = discovery as DiscoveryInfo;
  const entry = doc.services?.ai;
  if (entry && !isServiceUsable(entry)) return 'absent';
  if (isRouteWithheld(doc, 'ai')) return 'absent';
  return null;
}

/** What the probe's status says: only `501` proves the AI routes are not served. */
export function aiServicePresenceOfProbeStatus(status: number): AiServicePresence {
  return status === 501 ? 'absent' : 'present';
}

const cache = new Map<string, Promise<AiServicePresence>>();

/**
 * The answers of {@link cache} that are in, readable during a render
 * (objectstack#43258): a caller that starts asking after another one was
 * answered (the AI type gate, under a Studio menu that asked at mount) is
 * settled on its first render, so the page it gates is never taken down for
 * the tick a promise takes to say what is already known.
 */
const answers = new Map<string, AiServicePresence>();

/** Forget every cached answer (tests). */
export function resetAiServicePresenceCache(): void {
  cache.clear();
  answers.clear();
}

/** The routes' base an answer is kept under. */
function aiBase(base?: string): string {
  return `${base ?? apiBase()}/ai`;
}

interface DiscoveryReader {
  getDiscovery?: () => Promise<unknown>;
}

/**
 * The deployment's answer, read once per AI base for the life of the page.
 * `adapter` is the shell's data adapter, whose `getDiscovery()` answers from
 * the document `connect()` already read.
 */
export function readAiServicePresence(
  adapter: DiscoveryReader | null | undefined,
  options: { base?: string; fetchImpl?: typeof fetch } = {},
): Promise<AiServicePresence> {
  // No adapter: a host outside the console shell, which knows nothing of a
  // deployment. Not cached, so the shell's adapter, once there, is asked.
  if (!adapter) return Promise.resolve('present');
  const base = aiBase(options.base);
  const cached = cache.get(base);
  if (cached) return cached;
  const read = (async (): Promise<AiServicePresence> => {
    let discovery: unknown;
    try {
      discovery = typeof adapter.getDiscovery === 'function' ? await adapter.getDiscovery() : null;
    } catch {
      discovery = null;
    }
    const fromDiscovery = aiServicePresenceOfDiscovery(discovery);
    if (fromDiscovery) return fromDiscovery;
    try {
      const doFetch = options.fetchImpl ?? createAuthenticatedFetch();
      const res = await doFetch(`${base}${AI_SERVICE_PROBE_PATH}`, {
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      return aiServicePresenceOfProbeStatus(res.status);
    } catch {
      return 'present';
    }
  })();
  cache.set(base, read);
  // Not after a reset: only the read the cache still holds is the answer.
  void read.then((presence) => {
    if (cache.get(base) === read) answers.set(base, presence);
  });
  return read;
}

export interface AiServiceState {
  /** True once the deployment is proven to serve no AI. */
  absent: boolean;
  /** True once the answer is in; callers that would say "no AI" wait for it. */
  settled: boolean;
}

/**
 * The deployment's AI presence for a component. Reads `absent: false` until
 * the answer is in, so an entry that a licensed deployment shows is never
 * hidden on a guess; a page that would replace itself with the "no AI
 * service" notice waits for `settled`. `enabled: false` asks nothing and reads
 * as not settled.
 */
export function useAiServiceState(options: { enabled?: boolean } = {}): AiServiceState {
  const enabled = options.enabled ?? true;
  const adapter = useAdapter() as DiscoveryReader | null;
  // The read follows whether there is an adapter, not the adapter object: a
  // host may hand a fresh object on every render, and keying the effect on it
  // would ask, answer and re-render without end. The answer is the
  // deployment's and is cached per AI base, so the newest adapter is read
  // through a ref, updated before the read below runs.
  const adapterRef = React.useRef(adapter);
  React.useEffect(() => {
    adapterRef.current = adapter;
  });
  const hasAdapter = adapter != null;
  const [answer, setAnswer] = React.useState<{ hasAdapter: boolean; presence: AiServicePresence } | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    readAiServicePresence(adapterRef.current).then((presence) => {
      if (!cancelled) setAnswer({ hasAdapter, presence });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, hasAdapter]);
  // An answer read before the shell's adapter arrived is not the deployment's.
  const own = answer && answer.hasAdapter === hasAdapter ? answer.presence : undefined;
  // An answer another caller already has is this one's too. None is kept for a
  // host with no adapter, which is not asked about a deployment.
  const presence = enabled ? (own ?? (hasAdapter ? answers.get(aiBase()) : undefined)) : undefined;
  return { absent: presence === 'absent', settled: presence !== undefined };
}

/** `entries` without the AI service types when `absent`; the same array otherwise. */
export function withoutAiServiceTypes<T extends { type: string }>(entries: readonly T[], absent: boolean): readonly T[] {
  return absent ? entries.filter((e) => !isAiServiceType(e.type)) : entries;
}

/**
 * A navigation entry that opens an AI-service type's list through the
 * `metadata:resource` component (the Studio app's own navigation): withheld
 * with the types when the deployment has no AI service.
 */
export function isAiServiceNavItem(item: unknown): boolean {
  if (!item || typeof item !== 'object') return false;
  const entry = item as { componentRef?: unknown; params?: { type?: unknown } | null };
  return entry.componentRef === 'metadata:resource' && typeof entry.params?.type === 'string' && isAiServiceType(entry.params.type);
}
