/**
 * objectstack#42428 — a list starts the record page's first request before
 * the click that opens the record lands.
 *
 * Opening a record from a list waited for the request the record route sends
 * once the click has navigated (`useRecordRouteFirstPaint`,
 * `recordPagePayload.ts`): on a slow link one round trip after the click
 * before any field could paint, measured 1.2 s on a warm click. The list
 * already holds everything that request is built from — the object's
 * definition, the permission answer and the adapter — so it can ask the same
 * request earlier, through the adapter's `prefetchRecordPage`, and the route's
 * own ask then joins the one already on the wire (the adapter keys both by
 * object, record and request, `recordRouteFirstPaintRequestOf` builds both).
 *
 * Two moments ask it:
 *
 * - a press: a primary pointer went down on the record's link. The click
 *   follows on release, so the request is asked at once, whatever else is
 *   out;
 * - a hover: a mouse rested on the link for {@link RECORD_OPEN_HOVER_DWELL_MS}.
 *   A mouse sweeping over a list rests on many rows, so hovers keep at most
 *   ONE request on the wire: a hover that comes to rest while one is out
 *   waits, and a newer one replaces it. The waiting hover is asked when the
 *   one out answers, if the mouse is still on it.
 *
 * The record route also waits for metadata the list's route did not read:
 * the presence of the objects its page's streams need
 * (`warmRecordRouteObjects`, `appObjectScope.ts`). Measured locally under
 * 600 ms of latency, that read, sent after the click, answered after the
 * record did and held the paint. Each ask starts it too
 * ({@link RecordOpenPrefetchInputs.warmRoute}); it is the read the open sends
 * anyway, and once asked it is not asked again.
 *
 * The adapter holds a few answers (`PREFETCHED_RECORD_PAGES`) and a write to
 * the object drops them, so an answer nobody opened costs one read and stays
 * no longer than it is current. An adapter that answers nothing from
 * `prefetchRecordPage` gives no way to tell when a read answered; its hover
 * asks are then each treated as answered at once.
 */

import { recordRouteFirstPaintRequestOf, type RecordExpandPermissions } from './recordPagePayload.js';

/** How long a mouse rests on a record's link before its read starts. */
export const RECORD_OPEN_HOVER_DWELL_MS = 150;

export type RecordOpenIntent = 'press' | 'hover' | 'leave';

/** What the prefetcher reads when it asks: the list's inputs as of that moment. */
export interface RecordOpenPrefetchInputs {
  /**
   * Starts what the record route reads besides the record before it can
   * draw — the metadata buckets it waits for that the list's route did not
   * read. Asked with each request; a bucket already in hand asks nothing.
   */
  warmRoute?: () => void;
  dataSource: unknown;
  objectName: string;
  objectDef: { fields?: Record<string, any> | null } | null | undefined;
  perms: RecordExpandPermissions | null | undefined;
}

export interface RecordOpenPrefetcher {
  /** The list's link reports what the pointer is doing on a record of the listed object. */
  anticipate(recordId: string, intent: RecordOpenIntent): void;
  /** Drop a waiting hover and its timer; a request already out stays out. */
  dispose(): void;
}

type PrefetchHost = {
  prefetchRecordPage(objectName: string, recordId: string, request: unknown): unknown;
};

const settled = (answer: unknown): Promise<void> | null =>
  answer && typeof (answer as { then?: unknown }).then === 'function'
    ? (answer as Promise<unknown>).then(() => undefined, () => undefined)
    : null;

/**
 * The prefetcher a list keeps for as long as it is mounted. `inputs` is read
 * at each ask, so a permission answer or a definition that arrives later
 * shapes the request as it shapes the route's.
 */
export function createRecordOpenPrefetcher(
  inputs: () => RecordOpenPrefetchInputs,
  timers: { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void } = {
    set: (run, ms) => setTimeout(run, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
): RecordOpenPrefetcher {
  /** The record a mouse rests on, and its dwell timer while it runs. */
  let resting: { recordId: string; timer: unknown } | null = null;
  /** Whether a hover's request is on the wire. */
  let hoverOut = false;
  /** The hover that came to rest while one was out: asked when that one answers. */
  let waiting: string | null = null;
  let disposed = false;

  /** Ask the route's first request for `recordId`; the adapter's settling, or `null`. */
  const ask = (recordId: string): Promise<void> | null => {
    const { dataSource, objectName, objectDef, perms, warmRoute } = inputs();
    warmRoute?.();
    const request = recordRouteFirstPaintRequestOf({ objectName, objectDef, perms, dataSource });
    if (!request) return null;
    return settled((dataSource as PrefetchHost).prefetchRecordPage(objectName, recordId, request));
  };

  const askHover = (recordId: string) => {
    if (disposed) return;
    if (hoverOut) {
      waiting = recordId;
      return;
    }
    const answered = ask(recordId);
    if (!answered) return;
    hoverOut = true;
    void answered.then(() => {
      hoverOut = false;
      const next = waiting;
      waiting = null;
      // Only while the mouse still rests there: a row it left is not asked.
      if (next !== null && resting?.recordId === next && resting.timer === null) askHover(next);
    });
  };

  const stopResting = () => {
    if (resting?.timer != null) timers.clear(resting.timer);
    resting = null;
  };

  return {
    anticipate(recordId, intent) {
      if (disposed || !recordId) return;
      if (intent === 'press') {
        stopResting();
        if (waiting === recordId) waiting = null;
        ask(recordId);
        return;
      }
      if (intent === 'leave') {
        if (resting?.recordId === recordId) stopResting();
        if (waiting === recordId) waiting = null;
        return;
      }
      if (resting?.recordId === recordId) return;
      stopResting();
      const entry: { recordId: string; timer: unknown } = { recordId, timer: null };
      entry.timer = timers.set(() => {
        entry.timer = null;
        askHover(recordId);
      }, RECORD_OPEN_HOVER_DWELL_MS);
      resting = entry;
    },
    dispose() {
      disposed = true;
      stopResting();
      waiting = null;
    },
  };
}
