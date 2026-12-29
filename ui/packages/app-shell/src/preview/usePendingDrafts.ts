/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#5801 — the ONE pending-drafts data source.
 *
 * "Has unpublished changes" used to be answered by five surfaces with five
 * hand-rolled copies of the same `GET /api/v1/meta/_drafts` fetch (home
 * banner, Studio topbar, chat bar, chat draft-card resolver, preview
 * watermark), each with its own refresh trigger and none of them telling the
 * others when a publish happened — measured live: the home banner reported
 * 1 pending change while the Studio topbar reported none, and a publish from
 * the Studio dock never updated the Studio topbar count.
 *
 * This module is the single copy:
 *  - {@link fetchPendingDrafts} is the fetch + response-shape tolerance
 *    (`[...]`, `{drafts}`, `{data:{drafts}}` — every shape a deployed server
 *    has answered with).
 *  - {@link usePendingDrafts} keeps a live count/entry list for a scope and
 *    subscribes to the assistant bus's metadata-refresh pulse, so ANY
 *    publish/install that announces itself converges every surface at once.
 *
 * Publishing deliberately stays with each surface (their failure handling and
 * toasts differ on purpose); the contract is that every successful publish
 * path calls `emitMetadataRefresh()` — that pulse, plus this hook, is the
 * whole unification mechanism.
 *
 * ## A change made outside this tab (objectstack#32592, phase 1)
 *
 * The pulse is per tab: it reaches nothing written by an agent over MCP, a
 * REST caller or another tab. So while any hook here is mounted, the ledger
 * of each scope it reads is also asked again when the tab becomes visible or
 * the window gains focus, and every {@link PENDING_DRAFTS_POLL_MS} while the
 * tab stays visible. When that answer differs from the one this tab last
 * read, the check sends the tab's own `emitMetadataRefresh()`: every hook
 * re-reads, and so does everything else on that pulse (Studio's item header
 * line and its pillars' re-reads with their draft marks, the package app
 * resolver, `MetadataProvider`), so the badge and the marks move together. An
 * unchanged answer sends nothing more. One read per scope, however many hooks
 * read it.
 *
 * The poll obeys `hooks/hiddenTabPollStop.ts`, and is stricter than it: a
 * hidden tab arms no timer and sends nothing at all, since a poll keeps a
 * scale-to-zero backend awake; coming back to the tab is the one read.
 * Phase 2, the same events pushed by the server, is its own card
 * (objectstack#33023); this check stays its fallback.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { I18nLabel } from '@objectstack/spec/ui';
import {
  ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
  customizationBasePackageId,
  customizationPackageId,
} from '@objectstack/spec/browser-safe';
import { emitMetadataRefresh, subscribeMetadataRefresh } from '../assistant/assistantBus.js';
import { isPollingSuspended } from '../hooks/hiddenTabPollStop.js';
import { consoleApiFetch } from '../views/metadata-admin/metadataClientFactory.js';

export interface PendingDraftEntry {
  /** Raw stored type — callers that build `/meta` URLs must fold it themselves. */
  type: string;
  name: string;
  packageId: string | null;
  /**
   * The bundle member this draft is (objectstack#23073, `ListDraftsResponseSchema`
   * `drafts[].member`): present on every draft of a type whose identity is a
   * pair (today only `email_template`, `(name, locale)`), absent for a type
   * identified by its name alone. Two members of one name are two entries; a
   * caller addressing this draft through a by-name `/meta` door passes it back
   * as `?member=`. Copied as served, never derived from the name or the body.
   */
  member?: string;
  /**
   * The draft body's own label, as `_drafts` served it
   * (objectstack-ai/objectstack#22200, `ListDraftsResponseSchema`
   * `drafts[].label`): a plain string, or on the UI types an inline locale map
   * the reader resolves (`resolveI18nLabel`). Absent when the row's label is
   * `null` — the producer's answer for a body that declares none — so a caller
   * shows the name only where there is truly no label (objectui#11862). Copied
   * as served; never a fallback to the name.
   */
  label?: I18nLabel;
}

/**
 * A `_drafts` row's `label`, as served: a non-blank string or a locale map,
 * else `undefined` (`null` and anything else).
 */
function servedLabel(raw: unknown): I18nLabel | undefined {
  if (typeof raw === 'string') return raw.trim() ? raw : undefined;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as I18nLabel;
  return undefined;
}

/**
 * The `_drafts` requests currently on the wire, per `fetch` and URL
 * (objectui#11797).
 *
 * Opening a package asked the same ledger several times at once: this hook
 * reads on mount, and the surfaces that mount it (the Studio topbar, the chat
 * bar) also call `refresh()` from a mount effect of their own. A caller that
 * arrives while a request for the same URL is pending now waits for that
 * request instead of sending another.
 *
 * ⛔ Not a response cache, deliberately:
 *  - the entry goes the moment the request settles, so a call made after an
 *    answer always reaches the network. There is no reuse window because the
 *    ledger changes on writes this module never sees (a draft save, an
 *    agent's server-side staging), and a window would answer the read after
 *    such a write with the count from before it;
 *  - a failure reaches the callers already waiting and is then forgotten;
 *  - the publish pulse (`emitMetadataRefresh`, the contract every publish path
 *    keeps — see the module doc) drops the pending requests before the hooks
 *    it wakes read again, so their read is never answered by a request sent
 *    before the publish;
 *  - a draft save does the same for the read it asks for
 *    (`refresh({ afterSave: true })`, objectui#11787): a request sent before
 *    the save landed cannot count the draft it wrote.
 *
 * Keyed by the `fetch` the request went through: a request only answers
 * callers of the same transport. Each caller parses the shared payload itself,
 * so every caller still gets its own entry list.
 *
 * objectstack#44574 — while the system starts, a request here is sent again
 * for up to a minute (`consoleApiFetch`). So it counts its readers, and ends
 * once the last one has gone: a request that was dropped, or whose surface
 * closed, is not sent again beside the one that took its place.
 */
const pendingDraftReads = new WeakMap<typeof fetch, Map<string, SharedDraftsRead>>();
let publishPulseObserved = false;

interface SharedDraftsRead {
  answer: Promise<DraftsAnswer>;
  readers: number;
  /** End the request: nobody waits for it any more. */
  stop: () => void;
}

/**
 * A settled `_drafts` read: the payload, and whether it differs from the
 * answer this tab read last for the same URL through the same transport.
 */
interface DraftsAnswer {
  payload: unknown;
  /** False for the first answer of a URL: there was nothing to differ from. */
  moved: boolean;
}

/**
 * The last answer read per transport and URL, as a fingerprint, so a check
 * can tell an answer that moved from one that did not. ⛔ Never read back as
 * an answer: it only compares, so it is no response cache (see above).
 */
const lastDraftAnswers = new WeakMap<typeof fetch, Map<string, string>>();

function answerFingerprint(payload: unknown): string {
  try {
    return JSON.stringify(payload) ?? '';
  } catch {
    // An answer that cannot be compared counts as changed every time.
    return `unserializable:${Math.random()}`;
  }
}

function draftsUrl(packageId?: string | null): string {
  return `/api/v1/meta/_drafts${packageId ? `?package=${encodeURIComponent(packageId)}` : ''}`;
}

/** Wait for `read`, as one more reader of it until `signal` aborts. */
function joinDraftsRead(read: SharedDraftsRead, signal?: AbortSignal): Promise<DraftsAnswer> {
  read.readers += 1;
  const leave = () => {
    read.readers -= 1;
    // A moment later: a surface that asks again at once still joins the request.
    queueMicrotask(() => {
      if (read.readers === 0) read.stop();
    });
  };
  signal?.addEventListener('abort', leave, { once: true });
  return read.answer;
}

function readDraftsAnswer(url: string, signal?: AbortSignal): Promise<DraftsAnswer> {
  // Registered on first use rather than at import, and so before the hook's
  // own pulse subscription (the hook reads first, then subscribes): the drop
  // runs before the refresh that pulse triggers.
  if (!publishPulseObserved) {
    publishPulseObserved = true;
    subscribeMetadataRefresh(() => {
      pendingDraftReads.get(globalThis.fetch)?.clear();
      dropWatchCheck();
    });
  }
  const transport = globalThis.fetch;
  let reads = pendingDraftReads.get(transport);
  if (!reads) {
    reads = new Map();
    pendingDraftReads.set(transport, reads);
  }
  const pending = reads.get(url);
  if (pending) return joinDraftsRead(pending, signal);
  const gone = new AbortController();
  const answer = (async (): Promise<DraftsAnswer> => {
    const res = await consoleApiFetch()(url, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: gone.signal,
    });
    if (!res.ok) throw new Error(`_drafts HTTP ${res.status}`);
    const payload = (await res.json()) as unknown;
    // An answer nobody took is not one this tab has read.
    gone.signal.throwIfAborted();
    let seen = lastDraftAnswers.get(transport);
    if (!seen) {
      seen = new Map();
      lastDraftAnswers.set(transport, seen);
    }
    const before = seen.get(url);
    const after = answerFingerprint(payload);
    seen.set(url, after);
    return { payload, moved: before !== undefined && before !== after };
  })();
  const owner = reads;
  const settle = () => {
    if (owner.get(url) === read) owner.delete(url);
  };
  const read: SharedDraftsRead = {
    answer,
    readers: 0,
    stop: () => {
      settle();
      gone.abort();
    },
  };
  reads.set(url, read);
  answer.then(settle, settle);
  return joinDraftsRead(read, signal);
}

/**
 * Foreground cadence of the outside-change check (objectstack#32592): the top
 * of the 15–30 s range the ruling set. The read that matters most, coming back
 * to the tab from the agent or the other tab, is sent at once on
 * `visibilitychange` / `focus`; the timer only covers a Studio left visible
 * beside the client making the change, where half a minute is soon enough and
 * half the requests of 15 s.
 */
export const PENDING_DRAFTS_POLL_MS = 30_000;

/** The scopes (as `_drafts` URLs) the mounted hooks read, with how many read each. */
const watchedDraftScopes = new Map<string, number>();
let watchTimer: ReturnType<typeof setTimeout> | null = null;
let watchListening = false;
let watchCheck: Promise<void> | null = null;
/** Ends the running check's own part in its reads. */
let watchGone = new AbortController();

function documentHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

/**
 * Read every watched scope once and, when any answer moved since this tab
 * last read it, send the tab's metadata-refresh pulse. A check asked for while
 * one is running joins it (a tab switch fires `visibilitychange` and `focus`
 * together).
 */
function checkWatchedLedgers(): Promise<void> {
  if (watchCheck) return watchCheck;
  watchGone = new AbortController();
  const { signal } = watchGone;
  const check = (async () => {
    const answers = await Promise.all(
      [...watchedDraftScopes.keys()].map((url) => readDraftsAnswer(url, signal).then((a) => a.moved, () => false)),
    );
    if (!signal.aborted && answers.some(Boolean)) emitMetadataRefresh();
  })();
  watchCheck = check;
  const settle = () => {
    if (watchCheck === check) watchCheck = null;
  };
  check.then(settle, settle);
  return check;
}

/**
 * Leave the running check: the tab was hidden, the last hook has gone, or a
 * pulse makes every hook read by itself.
 */
function dropWatchCheck(): void {
  watchGone.abort();
  watchCheck = null;
}

function clearWatchTimer(): void {
  if (watchTimer !== null) clearTimeout(watchTimer);
  watchTimer = null;
}

/**
 * Arm the next poll tick — only while a scope is watched and the tab is
 * visible, and never once `hiddenTabPollStop` reports a suspension. The tick
 * asks both again when it fires, so a tick that comes due behind a hide sends
 * nothing and arms nothing.
 */
function armWatchTimer(): void {
  if (watchTimer !== null || watchedDraftScopes.size === 0) return;
  if (documentHidden() || isPollingSuspended()) return;
  watchTimer = setTimeout(() => {
    watchTimer = null;
    if (watchedDraftScopes.size === 0 || documentHidden() || isPollingSuspended()) return;
    void checkWatchedLedgers().finally(armWatchTimer);
  }, PENDING_DRAFTS_POLL_MS);
}

/** Hidden: drop the timer and the running check. Visible again (or focused): read now, then re-arm. */
function onWatchVisibility(): void {
  if (documentHidden()) {
    clearWatchTimer();
    dropWatchCheck();
    return;
  }
  if (watchedDraftScopes.size === 0) return;
  clearWatchTimer();
  void checkWatchedLedgers().finally(armWatchTimer);
}

function startWatching(): void {
  if (!watchListening && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onWatchVisibility);
    if (typeof window !== 'undefined') window.addEventListener('focus', onWatchVisibility);
    watchListening = true;
  }
  armWatchTimer();
}

function stopWatching(): void {
  clearWatchTimer();
  dropWatchCheck();
  if (!watchListening) return;
  document.removeEventListener('visibilitychange', onWatchVisibility);
  if (typeof window !== 'undefined') window.removeEventListener('focus', onWatchVisibility);
  watchListening = false;
}

/** Count one more reader of `url`'s scope; the returned function un-counts it. */
function watchDraftScope(url: string): () => void {
  watchedDraftScopes.set(url, (watchedDraftScopes.get(url) ?? 0) + 1);
  startWatching();
  let counted = true;
  return () => {
    if (!counted) return;
    counted = false;
    const left = (watchedDraftScopes.get(url) ?? 1) - 1;
    if (left > 0) watchedDraftScopes.set(url, left);
    else watchedDraftScopes.delete(url);
    if (watchedDraftScopes.size === 0) stopWatching();
  };
}

export async function fetchPendingDrafts(
  packageId?: string | null,
  /** Aborted when the caller no longer wants the answer. */
  signal?: AbortSignal,
): Promise<PendingDraftEntry[]> {
  const data = (await readDraftsAnswer(draftsUrl(packageId), signal)).payload as
    | Array<Record<string, unknown>>
    | { drafts?: Array<Record<string, unknown>>; data?: { drafts?: Array<Record<string, unknown>> } };
  const list = Array.isArray(data) ? data : (data?.drafts ?? data?.data?.drafts ?? []);
  return (Array.isArray(list) ? list : [])
    .filter((d) => typeof d?.type === 'string' && typeof d?.name === 'string')
    .map((d) => {
      // objectui#11862 — the label, read off the row it arrived on.
      const label = servedLabel(d.label);
      return {
        type: d.type as string,
        name: d.name as string,
        packageId: typeof d.packageId === 'string' && d.packageId ? (d.packageId as string) : null,
        // Only when served: an entry without `member` stays without one, so no
        // caller ever sends an empty `?member=` (a blank selector is a 400).
        ...(typeof d.member === 'string' && d.member ? { member: d.member as string } : {}),
        ...(label !== undefined ? { label } : {}),
      };
    });
}

/**
 * objectstack#34610 — the packages ONE APP's drafts are saved to: the app's
 * package and, when that package can be a read-only base, its paired
 * customization package (ADR-0146 D1/D3, `<base>.custom`). An edit to a
 * code-shipped app is drafted into the pair, and `_drafts?package=<base>` does
 * not list it, so a count scoped to the base alone reads 0 while the app has
 * pending changes. The base comes first; either id in gives the same answer.
 */
export function appDraftPackages(packageId: string): readonly string[] {
  const base = customizationBasePackageId(packageId) ?? packageId;
  const pair = customizationPackageId(base);
  return pair.ok ? [base, pair.value] : [base];
}

/** The app a package's drafts belong to: the base of a customization pair, else the package itself. */
export function appPackageOf(packageId: string): string {
  return appDraftPackages(packageId)[0];
}

/**
 * objectstack#34610 — the entries of `drafts`, the environment-wide feed, that
 * are ONE APP's: those in {@link appDraftPackages}. objectstack#42776 — an app
 * the platform ships has no pair, and what a customer adds to it is saved into
 * the organization customization package (`customerPackageOf`), so that
 * package's drafts are the app's too. All of them, whatever their type: one
 * publish promotes the package whole.
 *
 * Whether the platform ships the app is the package list's answer, asked only
 * when the feed holds a draft of that package; no other feed depends on it. A
 * list that cannot be read leaves those drafts out of the app.
 */
export async function draftsOfApp<D extends { packageId?: string | null }>(
  appPackageId: string,
  drafts: readonly D[],
): Promise<D[]> {
  const scope = new Set<string>(appDraftPackages(appPackageId));
  if (
    !scope.has(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID) &&
    drafts.some((d) => d.packageId === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID) &&
    (await isPlatformApp(appPackageId))
  ) {
    scope.add(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID);
  }
  return drafts.filter((d) => typeof d.packageId === 'string' && scope.has(d.packageId));
}

/** Whether the platform ships `appPackageId`; `false` when the package list cannot be read. */
async function isPlatformApp(appPackageId: string): Promise<boolean> {
  try {
    // Loaded when asked: the draft bar is in every route's eager graph, and
    // the package reads are not.
    const [{ fetchListedPackageSummaries }, { customerPackageOf }] = await Promise.all([
      import('../views/studio-design/packageSummaryRead.js'),
      import('../views/studio-design/packages-io.js'),
    ]);
    const listed = (await fetchListedPackageSummaries()).get(appPackageId);
    return listed !== undefined && customerPackageOf(listed, appPackageId) === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;
  } catch (err) {
    console.warn('[drafts] the package list could not be read; the organization’s own drafts are not counted here:', err);
    return false;
  }
}

/**
 * objectstack#34610 — one app's pending drafts ({@link draftsOfApp}), read off
 * the environment-wide feed: the pair may not be installed yet, and
 * `_drafts?package=` refuses a package that is not.
 */
export async function fetchAppPendingDrafts(appPackageId: string, signal?: AbortSignal): Promise<PendingDraftEntry[]> {
  return draftsOfApp(appPackageId, await fetchPendingDrafts(null, signal));
}

export interface UsePendingDraftsOptions {
  /** Scope: a packageId for per-app surfaces, undefined/null for env-wide. */
  packageId?: string | null;
  /**
   * objectstack#34610 — scope to ONE APP's drafts instead: those in its
   * package or the one its customizations are saved in ({@link draftsOfApp}).
   * Takes precedence over `packageId`. The console's draft bar and the chat's
   * drafts line read this, so their counts agree for a code-shipped app too.
   */
  appPackageId?: string | null;
  /** False = hold fetching (e.g. no bound package yet). Default true. */
  enabled?: boolean;
}

export interface UsePendingDraftsResult {
  /** null until the first successful read (lets callers hold rendering). */
  count: number | null;
  entries: PendingDraftEntry[];
  /**
   * Manual refetch — for surface-local triggers (draft saved, turn idle).
   *
   * objectui#11787 — `afterSave`: a draft save in this scope has just landed.
   * The read is then sent fresh rather than joining one already on the wire,
   * which was sent before the save and cannot count its draft, and
   * {@link UsePendingDraftsResult.behindSave} holds until a read sent after it
   * answers.
   */
  refresh: (opts?: { afterSave?: boolean }) => Promise<void>;
  /**
   * objectui#11787 — a draft save reported through `refresh({ afterSave: true })`
   * has landed, and no read sent after it has answered yet. The draft it wrote
   * exists, so a surface showing the count knows it is at least one: a header
   * that said "nothing to publish" beside an item's "unpublished draft" chip
   * was showing a count from before the save. Stays true when that read fails,
   * since the save itself is not in doubt; a later answer clears it.
   */
  behindSave: boolean;
}

export function usePendingDrafts(opts: UsePendingDraftsOptions = {}): UsePendingDraftsResult {
  const { packageId: packageScope, appPackageId, enabled = true } = opts;
  // The URL this scope reads: one app's drafts come off the env-wide feed.
  const packageId = appPackageId ? null : packageScope;
  const [entries, setEntries] = useState<PendingDraftEntry[]>([]);
  const [count, setCount] = useState<number | null>(null);
  // The one read this hook waits for. A later refresh, a scope change and the
  // unmount abort it, so a stale answer never lands on the new scope.
  const readRef = useRef<AbortController | null>(null);
  // objectui#11787 — draft saves reported (`savesRef`, mirrored in `saves`
  // for render), and how many of them the installed answer was sent after.
  const savesRef = useRef(0);
  const [saves, setSaves] = useState(0);
  const [counted, setCounted] = useState(0);

  const refresh = useCallback(async (opts?: { afterSave?: boolean }) => {
    if (!enabled) return;
    if (opts?.afterSave) {
      savesRef.current += 1;
      setSaves(savesRef.current);
      // Never joined to a request sent before the save (objectui#11787).
      pendingDraftReads.get(globalThis.fetch)?.delete(draftsUrl(packageId));
    }
    const sentAfter = savesRef.current;
    readRef.current?.abort();
    const { signal } = (readRef.current = new AbortController());
    try {
      const list = appPackageId
        ? await fetchAppPendingDrafts(appPackageId, signal)
        : await fetchPendingDrafts(packageId, signal);
      if (signal.aborted) return;
      setEntries(list);
      setCount(list.length);
      setCounted(sentAfter);
    } catch {
      // An errored read means UNKNOWN, not zero: count stays null so surfaces
      // that must fail SAFE on unknown (the preview bar keeps its Publish
      // visible) can tell the difference from a known-empty ledger; count-only
      // banners hide on null exactly as they hide on 0.
      if (signal.aborted) return;
      setEntries([]);
      setCount(null);
    }
  }, [packageId, appPackageId, enabled]);

  useEffect(() => {
    if (!enabled) {
      setEntries([]);
      setCount(null);
      return;
    }
    void refresh();
    const unwatch = watchDraftScope(draftsUrl(packageId));
    const unsubscribe = subscribeMetadataRefresh(() => {
      void refresh();
    });
    return () => {
      unsubscribe();
      unwatch();
      readRef.current?.abort();
    };
  }, [refresh, enabled, packageId]);

  return { count, entries, refresh, behindSave: counted < saves };
}
