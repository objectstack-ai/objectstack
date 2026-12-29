/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The app metadata bundle (objectstack#27627): one read, when the console
 * enters an app, answers the by-name metadata reads of everything that app
 * reaches — the app, the objects its navigation and their inbound relations
 * reach, and their views, pages and dashboards.
 *
 * The bundle is the caller's own: the server builds every part through the
 * same per-caller read gate as the by-name read it replaces, and an item the
 * caller cannot read is simply absent from it. So:
 *
 *   - an item the bundle HOLDS is answered from it, and never by a by-name
 *     read (no dual path for a bundled item);
 *   - an item it does NOT hold is the by-name route's to answer, refusal
 *     included (Studio, objects outside the app, an item withheld from the
 *     caller);
 *   - re-entering an app asks again with `If-None-Match`, the validator sent
 *     back byte-for-byte: a `304` keeps what is held;
 *   - reading past the adapter's cache lifetime asks again the same way, in
 *     the background: what is held keeps answering, and the request leaves
 *     once the record pages on the wire have answered (objectstack#42437), so
 *     a record opened after a pause is read ahead of the revalidation;
 *   - a bundle served `no-store` answers the reads that waited on it and is
 *     not kept: later reads go by name until the app is entered again;
 *   - a metadata write the adapter sees, or an invalidation a host asks for,
 *     marks the bundles stale, and the next bundled read asks again first.
 *
 * Nothing here knows the transport: the adapter hands in one function that
 * asks the server and reports what it answered.
 */

import type { AppMetadataBundleResponse } from '@objectstack/spec/api';

/** One bundled item. */
export interface AppBundleEntry {
  /** The item's document (the envelope's `item`). */
  item: unknown;
  /** The whole envelope its by-name read answers (`type`, `name`, `item`, an object's `sortability`, …). */
  envelope: Record<string, unknown>;
}

/** The bundle's items, by metadata type then name. */
export type AppBundleItems = Map<string, Map<string, AppBundleEntry>>;

/** What one bundle request obtained. */
export type AppBundleAnswer =
  /**
   * A `200`: the bundle, and its validator when the server sent one.
   * `noStore`: served `no-store`, so it answers the reads waiting on it and is not kept.
   */
  | { status: 'fresh'; etag?: string; items: AppBundleItems; noStore?: boolean }
  /** A `304`: what is held is current. */
  | { status: 'unchanged' }
  /** No bundle for this app: refused, unknown, or no such route on this server. */
  | { status: 'absent' };

export type AppBundleRequest = (appId: string, etag: string | undefined) => Promise<AppBundleAnswer>;

/**
 * The active bundle as it stands, read without waiting (objectstack#28645):
 *
 *   - `none` — no app was entered this session;
 *   - `pending` — the active app's bundle has no answer in hand yet (its first
 *     load, or a reload after a {@link AppBundleStore.clear}); `settled`
 *     settles when it lands;
 *   - `ready` — its items as held, empty when the app has no bundle. A
 *     revalidation on the wire rides along as `settled`: the held items answer
 *     until it lands.
 *
 * `settled` is the load's own promise, so two peeks of one load hand out the
 * same one. It never rejects.
 */
export type AppBundlePeek =
  | { status: 'none' }
  | { status: 'pending'; settled: Promise<unknown> }
  | { status: 'ready'; items: AppBundleItems; settled?: Promise<unknown> };

interface AppBundleState {
  appId: string;
  etag?: string;
  items: AppBundleItems;
  /** When the server last answered for this bundle (a `200` or a `304`). */
  checkedAt: number;
  stale: boolean;
  /** The load on the wire; it settles with the items its answer gives the reads waiting on it. */
  inflight: Promise<AppBundleItems> | null;
  /**
   * [objectstack#42437] A revalidation past the lifetime, waiting for its turn
   * or on the wire. Nothing waits on it: the held items answer until it lands.
   */
  background: Promise<AppBundleItems> | null;
  /** Counts the loads asked, so an answer that a later load overtook is dropped. */
  asked: number;
}

/** A fresh state: nothing held, asked before its first answer. */
function unanswered(appId: string): AppBundleState {
  return { appId, items: new Map(), checkedAt: 0, stale: true, inflight: null, background: null, asked: 0 };
}

/**
 * The bundles one adapter has loaded, one per app entered this session; the
 * last app entered is the one bundled reads are answered from. The others are
 * kept so re-entering one revalidates instead of downloading it again.
 */
export class AppBundleStore {
  private readonly bundles = new Map<string, AppBundleState>();
  private active: string | null = null;

  constructor(
    private readonly request: AppBundleRequest,
    /** How long an answer stands before a bundled read asks again (the adapter cache's lifetime). */
    private readonly ttlMs: number,
    /**
     * [objectstack#42437] What a revalidation past the lifetime waits for
     * before it leaves: the adapter's record page reads on the wire. A record
     * opened after a pause is the request the person is waiting on, and the
     * revalidation would share the server (and its store) with it.
     */
    private readonly holdRevalidation: () => Promise<unknown> = () => Promise.resolve(),
  ) {}

  /**
   * Enter `appId`: load its bundle, or revalidate the one held. Joins a load
   * already in flight. Never rejects — a bundle that could not be had leaves
   * every read to its by-name route.
   */
  enter(appId: string): Promise<void> {
    if (!appId) return Promise.resolve();
    this.active = appId;
    const state = this.bundles.get(appId);
    return (state?.inflight ?? this.ask(appId)).then(() => undefined);
  }

  /**
   * The bundled answer for `type` / `name`, or `undefined` when the active
   * bundle does not hold it (or no app was entered). Waits for a load in
   * flight, and asks again first when the bundle is stale. Past its lifetime
   * it answers from what it holds and asks again in the background
   * ({@link revalidate}).
   */
  async read(type: string, name: string): Promise<AppBundleEntry | undefined> {
    const appId = this.active;
    if (!appId) return undefined;
    const state = this.bundles.get(appId);
    if (!state) return undefined;
    let items = state.items;
    if (state.inflight) items = await state.inflight;
    else if (state.stale) items = await this.ask(appId);
    else if (Date.now() - state.checkedAt >= this.ttlMs) this.revalidate(appId, state);
    return items.get(type)?.get(name);
  }

  /**
   * The active bundle without waiting for it ({@link AppBundlePeek}). A bundle
   * that is stale or past its lifetime is asked again here, as {@link read}
   * asks it, but its held items keep answering until the answer lands.
   */
  peek(): AppBundlePeek {
    const appId = this.active;
    const state = appId ? this.bundles.get(appId) : undefined;
    if (!appId || !state) return { status: 'none' };
    // `ask` keeps this state (it is the one held) and sets its `inflight`.
    if (!state.inflight) {
      if (state.stale) this.ask(appId);
      else if (Date.now() - state.checkedAt >= this.ttlMs) this.revalidate(appId, state);
    }
    const inflight = state.inflight ?? state.background;
    // Never answered (a first load, or a reload after `clear()`, both start at
    // 0) is `pending`. An answer that held nothing (no bundle for this app) is
    // still an answer: its revalidation rides along as `settled`.
    if (inflight && state.checkedAt === 0) return { status: 'pending', settled: inflight };
    return inflight ? { status: 'ready', items: state.items, settled: inflight } : { status: 'ready', items: state.items };
  }

  /** Whether any bundle held this session holds `type` / `name`. */
  holds(type: string, name: string): boolean {
    for (const state of this.bundles.values()) {
      if (state.items.get(type)?.has(name)) return true;
    }
    return false;
  }

  /** Whether any bundle held this session holds an item of `type`. */
  holdsType(type: string): boolean {
    for (const state of this.bundles.values()) {
      if ((state.items.get(type)?.size ?? 0) > 0) return true;
    }
    return false;
  }

  /** Every held bundle asks again before it answers its next read. */
  markStale(): void {
    for (const state of this.bundles.values()) state.stale = true;
  }

  /**
   * Forget every bundle's items and validator, keeping the apps entered: the
   * world they were read in is gone (an organization, session or locale
   * switch), so the next bundled read downloads the active bundle again.
   */
  clear(): void {
    for (const appId of Array.from(this.bundles.keys())) {
      this.bundles.set(appId, unanswered(appId));
    }
  }

  /**
   * [objectstack#42437] Ask again past the lifetime without anyone waiting:
   * the held items keep answering. The request leaves once
   * {@link holdRevalidation} settles, unless a load (an entry, a write's
   * re-read) or a `clear()` has taken its place by then.
   */
  private revalidate(appId: string, state: AppBundleState): void {
    if (state.background) return;
    const askedBefore = state.asked;
    const background: Promise<AppBundleItems> = Promise.resolve()
      .then(() => this.holdRevalidation())
      .catch(() => undefined)
      .then(() => {
        if (this.bundles.get(appId) !== state) return state.items;
        if (state.inflight) return state.inflight;
        // Marked stale while it waited: the next read asks, and waits for it.
        // Asked meanwhile (that load answered already): nothing left to ask.
        if (state.stale || state.asked !== askedBefore) return state.items;
        return this.ask(appId, true);
      })
      .finally(() => {
        if (state.background === background) state.background = null;
      });
    state.background = background;
  }

  private ask(appId: string, inBackground = false): Promise<AppBundleItems> {
    const held = this.bundles.get(appId);
    const state: AppBundleState = held ?? unanswered(appId);
    this.bundles.set(appId, state);
    const asked = ++state.asked;
    const inflight = this.request(appId, state.items.size > 0 ? state.etag : undefined)
      .catch((): AppBundleAnswer => ({ status: 'absent' }))
      .then((answer) => {
        // A `clear()` while this was out replaced the state: this answer
        // belongs to the world it left, so it is dropped.
        const current = this.bundles.get(appId);
        if (current !== state) return current?.items ?? new Map();
        // [objectstack#42437] A background answer that a later load overtook,
        // or that a write marked stale while it was out, is dropped too: it
        // may describe the world before that write.
        if (inBackground && (asked !== state.asked || state.stale)) return state.items;
        if (!inBackground) state.inflight = null;
        state.checkedAt = Date.now();
        state.stale = false;
        if (answer.status === 'fresh' && answer.noStore) {
          state.items = new Map();
          state.etag = undefined;
          return answer.items;
        }
        if (answer.status === 'fresh') {
          state.items = answer.items;
          state.etag = answer.etag;
        } else if (answer.status === 'absent') {
          state.items = new Map();
          state.etag = undefined;
        }
        return state.items;
      });
    if (!inBackground) state.inflight = inflight;
    return inflight;
  }
}

/** Where the bundle lists each metadata type. */
const BUNDLE_LISTS: ReadonlyArray<readonly [key: string, type: string]> = [
  ['objects', 'object'],
  ['views', 'view'],
  ['pages', 'page'],
  ['dashboards', 'dashboard'],
];

/**
 * Index the bundle's answer (`AppMetadataBundleResponseSchema`, `@objectstack/spec/api`)
 * by type and name. The answer is bare, as the `/meta` item reads answer: the
 * app under `app`, and the other items listed under `objects`, `views`,
 * `pages` and `dashboards`. Every member is the envelope its own
 * `GET /meta/{type}/{name}` answers (`GetMetaItemResponse`), so it is kept
 * whole and handed back as that read's answer.
 */
export function indexAppBundle(body: AppMetadataBundleResponse): AppBundleItems {
  const items: AppBundleItems = new Map();
  if (!body || typeof body !== 'object') return items;
  const bag = body as unknown as Record<string, unknown>;
  const put = (type: string, member: unknown) => {
    if (!member || typeof member !== 'object') return;
    const envelope = member as Record<string, unknown>;
    if (typeof envelope.name !== 'string' || !envelope.name) return;
    let byName = items.get(type);
    if (!byName) items.set(type, (byName = new Map()));
    byName.set(envelope.name, { item: envelope.item, envelope });
  };
  put('app', bag.app);
  for (const [key, type] of BUNDLE_LISTS) {
    const list = bag[key];
    if (Array.isArray(list)) for (const member of list) put(type, member);
  }
  return items;
}
