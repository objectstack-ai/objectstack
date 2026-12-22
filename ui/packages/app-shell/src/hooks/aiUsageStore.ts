/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * aiUsageStore — the ONE `GET {apiBase}/usage` reading the console holds per
 * address, whoever draws it (objectstack#43224).
 *
 * The "AI has stopped" banner is up on every page and the chat header draws the
 * same answer, so a request per reader would ask the same question twice on
 * every page, turn and tab focus. Every {@link useAiUsage} joins the reading
 * here instead: one request, one answer, handed to all of them.
 *
 * - A reader that joins while a request is out waits for that one.
 * - A reader that joins later gets the held answer at once, and a new request
 *   leaves only when that answer is older than {@link HELD_FRESH_MS}.
 * - A refresh (the chat engine's nudge, a tab re-focus, `refetch`) always asks
 *   again, and an answer to an earlier request is then dropped: it may predate
 *   the turn the refresh is about.
 * - The reading is forgotten when its last reader leaves, so nothing outlives
 *   the session that asked.
 */
import { AI_USAGE_REFRESH_EVENT } from '@object-ui/plugin-chatbot/core';
import { createAuthenticatedFetch } from '@object-ui/auth';

/** How long a held answer serves a reader that joins later without asking again. */
export const HELD_FRESH_MS = 30_000;

export interface AiUsageSnapshot<T> {
  usage: T | null;
  loading: boolean;
  error: Error | undefined;
}

type Listener<T> = (snapshot: AiUsageSnapshot<T>) => void;

interface Reading<T> {
  snapshot: AiUsageSnapshot<T>;
  listeners: Set<Listener<T>>;
  /** When the held answer landed; undefined until one has. */
  answeredAt?: number;
  /** The request whose answer counts; an earlier one's is dropped. */
  request: number;
  read: () => void;
  stop: () => void;
}

/** Builds the reader for one wire shape. `parse` returns null for an answer that is not that shape. */
export function createAiUsageStore<T>(parse: (payload: unknown) => T | null) {
  const readings = new Map<string, Reading<T>>();

  function open(url: string): Reading<T> {
    const publish = (snapshot: AiUsageSnapshot<T>) => {
      reading.snapshot = snapshot;
      for (const listener of [...reading.listeners]) listener(snapshot);
    };
    const read = () => {
      const request = ++reading.request;
      publish({ ...reading.snapshot, loading: true });
      // Built per request: the bearer token belongs to the session of the moment.
      createAuthenticatedFetch()(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'include',
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(`Failed to load AI usage (${res.status})`);
          const usage = parse(await res.json());
          if (!usage) throw new Error('Unrecognized AI usage response shape');
          return usage;
        })
        .then(
          (usage): AiUsageSnapshot<T> => ({ usage, loading: false, error: undefined }),
          // Fail-soft: no data, so whoever draws it draws nothing.
          (err): AiUsageSnapshot<T> => ({
            usage: null,
            loading: false,
            error: err instanceof Error ? err : new Error(String(err)),
          }),
        )
        .then((snapshot) => {
          if (request !== reading.request) return;
          reading.answeredAt = Date.now();
          publish(snapshot);
        });
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') read();
    };
    const reading: Reading<T> = {
      snapshot: { usage: null, loading: false, error: undefined },
      listeners: new Set(),
      request: 0,
      read,
      stop: () => {
        reading.request += 1;
        window.removeEventListener(AI_USAGE_REFRESH_EVENT, read);
        document.removeEventListener('visibilitychange', onVisible);
      },
    };
    window.addEventListener(AI_USAGE_REFRESH_EVENT, read);
    document.addEventListener('visibilitychange', onVisible);
    return reading;
  }

  return {
    /** Join the reading of `url`; `listener` is called at once and on every change. Returns the leave. */
    join(url: string, listener: Listener<T>): () => void {
      let reading = readings.get(url);
      if (!reading) {
        reading = open(url);
        readings.set(url, reading);
      }
      const joined = reading;
      joined.listeners.add(listener);
      const { answeredAt, snapshot } = joined;
      const fresh = answeredAt !== undefined && Date.now() - answeredAt < HELD_FRESH_MS;
      if (fresh || snapshot.loading) listener(snapshot);
      else joined.read();
      return () => {
        joined.listeners.delete(listener);
        if (joined.listeners.size > 0) return;
        joined.stop();
        if (readings.get(url) === joined) readings.delete(url);
      };
    },
    /** Ask again for `url`, for every reader of it. */
    refresh(url: string): void {
      readings.get(url)?.read();
    },
  };
}
