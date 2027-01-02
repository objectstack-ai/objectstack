// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The count behind `SINGLE_DELETE_CONFIRMATION_WINDOW` (`@objectstack/spec/contracts`)
 * on the HTTP `/mcp` door: how many single deletes each person had an AI door
 * run without a confirmation in the last ten minutes. The next one past the
 * allowance is asked about.
 *
 * Each HTTP call is served by a fresh server, on any process, so the count
 * lives in the kernel's `cache` service, the store the other counters use
 * (ADR-0069 D2). What holds where:
 *
 * - a shared cache: one count for every server process, kept over a restart of
 *   any of them. Two processes counting the same person in the same moment may
 *   admit one more, as `ICacheService` has no atomic update;
 * - no cache service: one count per process, gone with it, announced once in
 *   the log;
 * - a cache that fails: the count cannot be read, so the person is asked.
 *
 * A sliding window, not `incrementFixedWindow`: a fixed one lets ten deletes
 * through around its edge.
 */

import { SINGLE_DELETE_CONFIRMATION_WINDOW } from '@objectstack/spec/contracts';
import { createLazyCounterStore, type CounterStore } from '@objectstack/plugin-auth/rate-limit-storage';
import { serializePerKey } from './per-key-serial.js';

const { deletes, minutes } = SINGLE_DELETE_CONFIRMATION_WINDOW;
const WINDOW_SECONDS = minutes * 60;

interface WindowLogger {
    info?(message: string): void;
    warn?(message: string): void;
}

/** One store per kernel, so its per-process fallback counts across requests. */
const stores = new WeakMap<object, () => Promise<CounterStore>>();

/** The store single deletes are counted in for `kernel`, resolved at the first count. */
export function singleDeleteStore(
    kernel: object,
    resolveCache: () => Promise<CounterStore | undefined>,
    logger?: WindowLogger,
): () => Promise<CounterStore> {
    let store = stores.get(kernel);
    if (!store) {
        store = createLazyCounterStore({
            resolveCache,
            ...(logger ? { logger } : {}),
            subject: 'single deletes over MCP per person (#48181)',
            degradedImpact: `Until then each node lets a person's AI client delete ${deletes} records in ${minutes} minutes before it asks them.`,
            logPrefix: '[mcp]',
        });
        stores.set(kernel, store);
    }
    return store;
}

/** The moments stored under a key. A Redis adapter hands the text back, a memory one what was set. */
function momentsOf(raw: unknown): number[] {
    let value: unknown = raw;
    if (typeof raw === 'string') {
        try {
            value = JSON.parse(raw);
        } catch {
            value = undefined;
        }
    }
    return Array.isArray(value) ? value.filter((at): at is number => typeof at === 'number') : [];
}

/**
 * Take one single delete for `key` (an environment and a person): a function
 * that gives it back when the delete did not happen, or `undefined` when the
 * allowance is used up or cannot be read, and the person is asked.
 */
export async function takeSingleDelete(
    resolveStore: () => Promise<CounterStore>,
    key: string,
    logger: WindowLogger | undefined,
    now: () => number = Date.now,
): Promise<(() => Promise<void>) | undefined> {
    const update = (next: (moments: number[]) => number[] | undefined): Promise<boolean> =>
        serializePerKey(key, async () => {
            const store = await resolveStore();
            const since = now() - WINDOW_SECONDS * 1000;
            const moments = next(momentsOf(await store.get(key)).filter((at) => at > since));
            if (!moments) return false;
            await store.set(key, JSON.stringify(moments), WINDOW_SECONDS);
            return true;
        });
    const at = now();
    try {
        if (!(await update((moments) => (moments.length < deletes ? [...moments, at] : undefined)))) return undefined;
    } catch (err) {
        logger?.warn?.(`[mcp] the count of single deletes could not be read, so the person is asked: ${(err as Error)?.message ?? String(err)}`);
        return undefined;
    }
    return async () => {
        try {
            await update((moments) => {
                const index = moments.indexOf(at);
                return index < 0 ? undefined : moments.filter((_, i) => i !== index);
            });
        } catch (err) {
            // The delete did not happen and the person has one single delete less: the safe side.
            logger?.warn?.(`[mcp] a single delete that did not happen stays counted: ${(err as Error)?.message ?? String(err)}`);
        }
    };
}
