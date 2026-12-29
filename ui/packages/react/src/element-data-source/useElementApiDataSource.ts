/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The renderer half of the spec's API binding of a page element (objectui#12197):
 * `PageComponentSchema.dataSource` as `ElementApiDataSourceSchema`,
 *
 * ```json
 * { "provider": "api", "read": { "url": "/api/v1/cloud/home" }, "path": "data" }
 * ```
 *
 * The spec states what a renderer does with it: the element reads ONE
 * same-origin endpoint with the console's signed-in fetch and binds the selected
 * value, "which the element reads as `data` in its expression holes and its
 * `visibleWhen`". `SchemaRenderer` is the one place both of those are evaluated,
 * so it calls {@link useElementApiDataSource} for every node and binds the
 * answer as the `data` root (see "The API binding" there). This module owns the
 * read itself.
 *
 * ## The binding is judged by the spec's own schema
 *
 * A node's `dataSource` reaches the renderer as stored metadata, unparsed. The
 * hook parses it with `ElementApiDataSourceSchema` before it reads anything,
 * so a binding the spec refuses — an absolute or protocol-relative `url`, a
 * credential key, a `method` other than `GET`, a malformed `path` — is
 * `refused` here with the spec's own message, and no request is sent. There is
 * no second, hand-kept same-origin rule in this repo to drift from the
 * contract's. The schema is loaded on demand (`useSpecUiRenderSchemas`,
 * #40029): a node that carries an API binding suspends until it has loaded;
 * a node without one never waits for it.
 *
 * A `dataSource` that is not an API binding (absent, or the object binding
 * `useElementDataSource` reads) is `absent` here: the two shapes are told apart
 * by `provider: 'api'`, the spec's discriminator.
 *
 * ## The read
 *
 * Through `SchemaRendererContext.apiFetch`, the host's authenticated fetch the
 * console hands every renderer (`ConsoleShell`), falling back to the global
 * fetch only when no host supplies one — the rule every `apiFetch` reader in
 * the tree follows. `GET`, `Accept: application/json`, `credentials: 'include'`.
 * A non-2xx answer, a body that is not JSON, or a `path` that selects nothing
 * is `error`, with a sentence naming which; the value is never guessed.
 *
 * That sentence is for the developer: it names the endpoint, in English, and
 * goes to the console log. What the person who uses the page reads is decided
 * from `failure` beside it: the sentence the server marked for them
 * (`userMessage`), else one in the page's language for the failure's kind
 * (`ElementApiDataSourcePanel`, objectstack#45350).
 *
 * Concurrent elements that bind the same URL share ONE request: {@link
 * readElementApi} keeps a pending request per URL and forgets it the moment it
 * settles (the shape `readStorageUsage` uses).
 *
 * ## One read per open (objectui#13323)
 *
 * A host that knows what "one open" of a page is mounts {@link
 * ElementApiOpenScope} around everything that reads a binding, naming the open
 * it is in. Inside it, a read that has already answered in the SAME open is
 * answered again from that answer, with no request: a navigation entry's
 * `visible` and a page element bound to the same URL make one request, even
 * when the entry's read settled before the element mounted (the case the
 * in-flight sharing misses). A failed read is not kept, so the next reader
 * asks again; and an answer read in another open is never handed out, so a new
 * open reads again. The scope changes no read's timing: a reader asks exactly
 * when it asked before, and only whether that ask reaches the network moves.
 * And a write ends the reuse: once anything declares a data change
 * (`notifyDataChanged`, the bus every action and save reports to), nothing
 * read before it is handed out again, so a read after an action asks the
 * server. The one exception is the shell's own UI state: a save of the
 * person's preference rows (the recent items, the last app) is bookkeeping,
 * not a change to the data a page reads, and leaves the open's reads in place
 * (objectstack#36497).
 *
 * Without a scope, nothing is kept beyond the request in flight, as before.
 *
 * ## Reading again after the page's own action
 *
 * A mounted reader asks once per binding. The bus above cannot ask it again:
 * an endpoint names no object, and the bus's unknown-scope change is declared
 * from every surface of the app, so a reader that read again on it would read
 * again on every unrelated write. The page that ran the action is the scope
 * that knows its own data changed. A host that runs a page's actions mounts
 * {@link ElementApiRereadScope} around the page with a signal from {@link
 * createElementApiReread}, and calls `reread()` after an action on that page
 * succeeds; every reader below reads again, and no reader outside it does.
 *
 *  - The answer on screen stays while the new read is in flight: the element
 *    never falls back to its loading state, and whatever it holds (a row's
 *    button in the middle of its own run) stays mounted.
 *  - The new answer replaces it in place; a failed read draws the binding's
 *    error face, never the answer from before the write.
 *  - A read asked after `reread()` never joins a request that was already in
 *    flight when it was called: that request may have been answered before the
 *    write landed. Readers that ask after it share one request, as before.
 *
 * Without a re-read scope a reader asks once per binding, as before.
 *
 * @module
 */

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { ElementApiDataSource } from '@objectstack/spec/ui';
import { useSpecUiRenderSchemasWhen, type SpecUiRenderSchemas } from '../useSpecUiRenderSchemas.js';
import { SchemaRendererContext, type ApiFetch } from '../context/SchemaRendererContext.js';
import { isConfigBag } from '../utils/configBag.js';
import { declaredUserMessage } from '../utils/error-message.js';
import { subscribeDataChanges } from '../data-invalidation.js';

/**
 * Where an API binding stands.
 *
 *  - `absent` — the node carries no API binding; nothing is read.
 *  - `refused` — the node carries one the spec refuses; nothing is read.
 *  - `loading` — the read is in flight.
 *  - `ready` — the read answered and `path` selected a value.
 *  - `error` — the read failed, or `path` selected nothing.
 */
export type ElementApiDataSourceStatus = 'absent' | 'refused' | 'loading' | 'ready' | 'error';

/**
 * Why a read failed, as far as the person who uses the page is concerned.
 *
 *  - `unauthorized`: the server answered 401, nobody is signed in.
 *  - `forbidden`: it answered 403.
 *  - `not-found`: it answered 404 or 410.
 *  - `unreachable`: no answer came, or one that may differ on another try
 *    (408, 429, any 5xx).
 *  - `unreadable`: the server answered, and the answer cannot be used (any
 *    other status, a body that is not JSON, a `path` that selects nothing).
 */
export type ElementApiFailureKind = 'unauthorized' | 'forbidden' | 'not-found' | 'unreachable' | 'unreadable';

/** What a failed read tells the person; the developer's line is `error`. */
export interface ElementApiFailure {
  kind: ElementApiFailureKind;
  /** The sentence the server marked for the person, shown word for word. */
  userMessage?: string;
}

export interface UseElementApiDataSourceResult {
  status: ElementApiDataSourceStatus;
  /** The parsed binding, for every status but `absent` and `refused`. */
  config?: ElementApiDataSource;
  /** The selected value, set only for `ready`. */
  data?: unknown;
  /** Author-facing explanation, set for `refused` and `error`. */
  error?: string;
  /** What the person is told, set for `error`. */
  failure?: ElementApiFailure;
}

/**
 * Is this `dataSource` value the API binding — whatever it says beyond
 * `provider`? `provider: 'api'` is the spec's discriminator between the two
 * shapes of `PageComponentSchema.dataSource`; the object binding carries no
 * `provider`.
 */
export function isElementApiDataSourceShape(value: unknown): boolean {
  return isConfigBag(value) && value.provider === 'api';
}

/** What {@link judgeElementApiDataSourceWith} answers. */
export type ElementApiDataSourceVerdict =
  | { status: 'absent' }
  | { status: 'refused'; error: string }
  | { status: 'parsed'; config: ElementApiDataSource };

/**
 * Judge a node's `dataSource` as an API binding: `absent` when it is not one,
 * `refused` with the spec's message when the spec refuses it, otherwise the
 * parsed binding.
 *
 * The schema is handed in, loaded on demand (`useSpecUiRenderSchemas` in a
 * render, `await loadSpecUiRenderSchemas()` elsewhere), so the spec's schema
 * graph stays off the first load (#40029). This replaces
 * `judgeElementApiDataSource(value)`, which read the schema through a static
 * import: that import alone kept the whole `@objectstack/spec/ui` graph on the
 * console's first load, though nothing called it.
 */
export function judgeElementApiDataSourceWith(
  schemas: Pick<SpecUiRenderSchemas, 'ElementApiDataSourceSchema'>,
  value: unknown,
): ElementApiDataSourceVerdict {
  if (!isElementApiDataSourceShape(value)) return { status: 'absent' };
  const parsed = schemas.ElementApiDataSourceSchema.safeParse(value);
  if (!parsed.success) {
    return {
      status: 'refused',
      error: parsed.error.issues.map((issue) => issue.message).join(' '),
    };
  }
  return { status: 'parsed', config: parsed.data };
}

/**
 * Select `path` (dotted segments; a numeric segment indexes an array) from a
 * response body. `found: false` when any segment has nothing under it — an
 * absent key, not a key whose value is `undefined`, is what "selects nothing"
 * means.
 */
export function selectElementApiPath(
  body: unknown,
  path: string | undefined,
): { found: true; value: unknown } | { found: false; segment: string } {
  if (!path) return { found: true, value: body };
  let current: unknown = body;
  for (const segment of path.split('.')) {
    if (Array.isArray(current) && /^\d+$/.test(segment)) {
      const index = Number(segment);
      if (index >= current.length) return { found: false, segment };
      current = current[index];
      continue;
    }
    if (!isConfigBag(current) || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return { found: false, segment };
    }
    current = current[segment];
  }
  return { found: true, value: current };
}

/** Pending reads, keyed by URL. An entry lives exactly as long as its request. */
const IN_FLIGHT = new Map<string, Promise<unknown>>();

/**
 * Bumped by every `reread()` of every {@link ElementApiReread}, before its
 * readers are told. A request asked in an earlier epoch is neither joined nor
 * handed out again from an open, because it may have been answered before the
 * write the re-read follows.
 */
let rereadEpoch = 0;

/** The epoch each request was asked in. */
const REQUEST_EPOCH = new WeakMap<Promise<unknown>, number>();

/** Was `read` asked after the latest re-read? */
function askedThisEpoch(read: Promise<unknown>): boolean {
  return REQUEST_EPOCH.get(read) === rereadEpoch;
}

/**
 * The open a read is asked in (objectui#13323): its name, and the reads asked
 * in it, by URL. {@link ElementApiOpenScope} provides it; {@link
 * readElementApi} takes it.
 */
export interface ElementApiOpen {
  /** Names the open. A read asked under another name is never reused. */
  readonly open: string;
  /**
   * The reads asked in the open, by URL, each with the name of the open it was
   * asked in. Owned by the scope; never shared across scopes.
   */
  readonly reads: Map<string, { open: string; read: Promise<unknown> }>;
}

const ElementApiOpenContext = createContext<ElementApiOpen | null>(null);

/**
 * The objects the shell writes as its own UI state during an open
 * (objectstack#36497): `sys_user_preference`, the person's preference rows
 * (ADR-0120 D1), where the console keeps the recent items, the last app, the
 * favorites and the record-page choices as the person works. Opening a page
 * writes some of them, and the data source reports each write on the
 * data-invalidation bus like any other.
 *
 * Such a write is bookkeeping about the person, not a change to data an
 * endpoint answers with, so it does not end an open's reuse: a navigation
 * entry and a page element bound to the same URL still make one request when
 * a preference save lands between them. The bus still carries the change to
 * the readers that name the object (the User page's Preferences list reads
 * those rows), so the write is not hidden from the one surface that shows it;
 * only the open's kept reads, which name no object, let it go by.
 */
const UI_STATE_OBJECTS: ReadonlySet<string> = new Set(['sys_user_preference']);

/**
 * Keep the API reads asked under `open` for as long as `open` names the page's
 * open: a reader below that asks for a URL the open has already read gets that
 * read's answer, with no request (see "One read per open" above). The host
 * decides what one open is; the console names it by history entry.
 */
export function ElementApiOpenScope({ open, children }: { open: string; children?: ReactNode }) {
  // The reads live as long as the scope does; `open` is what tells one open's
  // reads from the next one's.
  const [reads] = useState<ElementApiOpen['reads']>(() => new Map());
  // An endpoint names no object, so a declared change to data may have moved
  // its answer: every kept read is dropped, and the next reader asks again.
  // A change to the shell's own UI state is not one (see UI_STATE_OBJECTS).
  useEffect(
    () =>
      subscribeDataChanges((change) => {
        if (!UI_STATE_OBJECTS.has(change.objectName)) reads.clear();
      }),
    [reads],
  );
  const value = useMemo<ElementApiOpen>(() => ({ open, reads }), [open, reads]);
  return createElement(ElementApiOpenContext.Provider, { value }, children);
}

/**
 * The open the reader is in, or `null` outside an {@link ElementApiOpenScope}.
 * Read its `open` and `reads` members, never its identity (AGENTS.md #10).
 */
export function useElementApiOpen(): ElementApiOpen | null {
  return useContext(ElementApiOpenContext);
}

/**
 * `GET url` through `doFetch`, resolving with the parsed JSON body. Rejects on
 * a network failure, a non-2xx answer or a body that is not JSON. A refused
 * answer's producer-marked `userMessage` rides on the rejection under the same
 * name (`declaredUserMessage` reads it), and the status of any answer rides on
 * it as `httpStatus`; a rejection without one got no answer. Callers that
 * ask while a read of the same URL is pending share it.
 *
 * Given the `open` the caller is in, a read that open has already asked for
 * the URL is returned instead, settled or not, unless it failed
 * (objectui#13323).
 *
 * Neither is shared across a re-read: a read asked before the latest
 * `reread()` of any {@link ElementApiReread} is not joined and not handed out
 * again, so the caller reaches the network.
 */
export function readElementApi(url: string, doFetch: ApiFetch, open?: ElementApiOpen | null): Promise<unknown> {
  const kept = open?.reads.get(url);
  if (open && kept?.open === open.open && askedThisEpoch(kept.read)) return kept.read;
  const pending = IN_FLIGHT.get(url);
  const read = pending && askedThisEpoch(pending) ? pending : requestElementApi(url, doFetch);
  if (open) keepRead(open, url, read);
  return read;
}

/** Keep `read` as `open`'s read of `url`, dropping what an earlier open kept. */
function keepRead(open: ElementApiOpen, url: string, read: Promise<unknown>): void {
  for (const [keptUrl, kept] of open.reads) {
    if (kept.open !== open.open) open.reads.delete(keptUrl);
  }
  open.reads.set(url, { open: open.open, read });
  // A failed read is not an answer: the next reader in the open asks again.
  read.catch(() => {
    if (open.reads.get(url)?.read === read) open.reads.delete(url);
  });
}

/**
 * Cancel the body of an answer the reader will not read. A response whose body
 * is never read or cancelled keeps its connection open, so a page that asked
 * for a refused URL never reaches network idle. A host fetch may hand back a
 * Response-like without a `body`, and a body already locked or used refuses
 * the cancel: neither is the reader's failure, so both are left as they are.
 */
async function releaseBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // Nothing left to release.
  }
}

/**
 * The sentence a refused answer carries for the person: the producer-marked
 * `userMessage` of its error envelope, or of a flat `{ code, message }` body.
 * Only an answer that declares JSON is read; any other body is released.
 */
async function refusalSentence(res: Response): Promise<string | null> {
  if (!/\bjson\b/i.test(res.headers?.get('Content-Type') ?? '')) {
    await releaseBody(res);
    return null;
  }
  try {
    const body = (await res.json()) as { error?: unknown } | null;
    return declaredUserMessage(body?.error) ?? declaredUserMessage(body);
  } catch {
    return null;
  }
}

/** Read a rejection of {@link readElementApi} for the person: see {@link ElementApiFailure}. */
function failureOf(error: unknown): ElementApiFailure {
  const status = (error as { httpStatus?: unknown } | null | undefined)?.httpStatus;
  const userMessage = declaredUserMessage(error);
  return { kind: failureKind(status), ...(userMessage ? { userMessage } : {}) };
}

function failureKind(status: unknown): ElementApiFailureKind {
  if (typeof status !== 'number') return 'unreachable';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404 || status === 410) return 'not-found';
  return status === 408 || status === 429 || status >= 500 ? 'unreachable' : 'unreadable';
}

function requestElementApi(url: string, doFetch: ApiFetch): Promise<unknown> {
  const request: Promise<unknown> = doFetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'include',
  })
    .then(async (res): Promise<unknown> => {
      if (!res.ok) {
        const userMessage = await refusalSentence(res);
        throw Object.assign(new Error(`GET ${url} answered ${res.status}.`), {
          httpStatus: res.status,
          ...(userMessage ? { userMessage } : {}),
        });
      }
      try {
        return await res.json();
      } catch {
        throw Object.assign(new Error(`GET ${url} did not answer JSON.`), { httpStatus: res.status });
      }
    })
    .finally(() => {
      // A request from an earlier epoch may have been replaced by a newer one.
      if (IN_FLIGHT.get(url) === request) IN_FLIGHT.delete(url);
    });
  REQUEST_EPOCH.set(request, rereadEpoch);
  IN_FLIGHT.set(url, request);
  return request;
}

/**
 * A page's re-read signal: `reread()` asks every reader below the {@link
 * ElementApiRereadScope} that holds it to read again (see "Reading again after
 * the page's own action" above). Create one per page mount and keep it for
 * the page's life.
 */
export interface ElementApiReread {
  /** Ask every reader below the scope to read again. */
  reread(): void;
  /** How many re-reads were asked: the readers key their read on it. */
  generation(): number;
  /** Subscribe to `reread()`. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** Create a page's re-read signal; see {@link ElementApiReread}. */
export function createElementApiReread(): ElementApiReread {
  let generation = 0;
  const listeners = new Set<() => void>();
  return {
    reread() {
      rereadEpoch += 1;
      generation += 1;
      for (const listener of Array.from(listeners)) listener();
    },
    generation: () => generation,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const ElementApiRereadContext = createContext<ElementApiReread | null>(null);

/**
 * Make the readers below read again whenever `reread` is asked to. The host
 * owns the signal and decides when its page's data changed.
 */
export function ElementApiRereadScope({ reread, children }: { reread: ElementApiReread; children?: ReactNode }) {
  return createElement(ElementApiRereadContext.Provider, { value: reread }, children);
}

/**
 * The re-read signal of the page this component is on, or `null` outside an
 * {@link ElementApiRereadScope}. For a block that runs a write itself and must
 * have the page's bound elements read again when the host's own action runtime
 * did not ask them to: compare `generation()` before and after the run, so the
 * page reads again once, not twice (`row-table`'s object row actions,
 * objectstack#41401).
 */
export function useElementApiReread(): ElementApiReread | null {
  return useContext(ElementApiRereadContext);
}

const NO_REREAD_SUBSCRIBE = (): (() => void) => () => {};
const NO_REREAD_GENERATION = (): number => 0;

/**
 * Resolve a node's API binding: read its endpoint and select its `path`.
 *
 * Called unconditionally by `SchemaRenderer` for every node; a node without an
 * API binding costs one `isPlainObject` test and issues no request.
 */
export function useElementApiDataSource(schema: unknown): UseElementApiDataSourceResult {
  const context = useContext(SchemaRendererContext);
  const doFetch: ApiFetch = context?.apiFetch ?? fetch;
  const scope = useElementApiOpen();
  const open = scope?.open;
  const reads = scope?.reads;
  // The page's re-read signal: a new generation is a new read of the same
  // binding, with the answer it replaces kept on screen until it lands.
  const reread = useContext(ElementApiRereadContext);
  const generation = useSyncExternalStore(
    reread ? reread.subscribe : NO_REREAD_SUBSCRIBE,
    reread ? reread.generation : NO_REREAD_GENERATION,
    reread ? reread.generation : NO_REREAD_GENERATION,
  );
  const raw = isConfigBag(schema) ? schema.dataSource : undefined;
  // Keyed on the binding's CONTENT, never on its identity (AGENTS.md #10): a
  // re-render that hands over an equal binding is the same read.
  const bindingKey = isElementApiDataSourceShape(raw) ? JSON.stringify(raw) : '';
  // The binding is judged by the spec's schema, loaded on demand (#40029): a
  // node that carries an API binding suspends until it has loaded, and a node
  // without one never waits for it.
  const schemas = useSpecUiRenderSchemasWhen(bindingKey !== '');
  const judged = useMemo<ElementApiDataSourceVerdict>(
    () => (bindingKey && schemas ? judgeElementApiDataSourceWith(schemas, JSON.parse(bindingKey)) : { status: 'absent' }),
    [bindingKey, schemas],
  );
  const url = judged.status === 'parsed' ? judged.config.read.url : '';
  const path = judged.status === 'parsed' ? judged.config.path : undefined;
  const requestKey = url ? JSON.stringify([url, path ?? null]) : '';

  // The settled answer carries its own key instead of being cleared when the
  // binding changes, so the effect never sets state synchronously; an answer
  // whose key no longer matches reads as `loading` (useElementDataSource's rule).
  // The re-read generation is not part of the key: a re-read keeps the answer
  // it replaces on screen until its own answer lands.
  const [settled, setSettled] = useState<
    { key: string; ok: true; data: unknown } | { key: string; ok: false; error: string; failure: ElementApiFailure } | null
  >(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    // The developer's line goes to the console: the person's screen does not
    // carry it (objectstack#45350).
    const fail = (error: string, failure: ElementApiFailure) => {
      console.warn(`[ObjectUI] API data source: ${error}`);
      setSettled({ key: requestKey, ok: false, error, failure });
    };
    // The open this read is asked in (objectui#13323). A change of open does
    // not re-read on its own: the read is asked when the binding asks, as
    // before, and the open only decides whether that ask reaches the network.
    readElementApi(url, doFetch, reads && open !== undefined ? { open, reads } : null).then(
      (body) => {
        if (cancelled) return;
        const selected = selectElementApiPath(body, path);
        if (selected.found) {
          setSettled({ key: requestKey, ok: true, data: selected.value });
          return;
        }
        fail(
          `dataSource.path "${path}" selects nothing in the answer of GET ${url}: it has no "${selected.segment}".`,
          { kind: 'unreadable' },
        );
      },
      (error: unknown) => {
        if (cancelled) return;
        fail(error instanceof Error ? error.message : `GET ${url} failed.`, failureOf(error));
      },
    );
    return () => {
      cancelled = true;
    };
    // `open` is left out on purpose: see the comment on the read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, path, requestKey, doFetch, reads, generation]);

  if (judged.status === 'absent') return { status: 'absent' };
  if (judged.status === 'refused') return { status: 'refused', error: judged.error };
  if (settled?.key !== requestKey) return { status: 'loading', config: judged.config };
  if (!settled.ok) {
    return { status: 'error', config: judged.config, error: settled.error, failure: settled.failure };
  }
  return { status: 'ready', config: judged.config, data: settled.data };
}
