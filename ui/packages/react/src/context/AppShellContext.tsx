import { createContext, use, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { DataSource } from '@object-ui/types';

// ---------------------------------------------------------------------------
// AdapterContext
// ---------------------------------------------------------------------------

/**
 * Where a host declares the concrete adapter it puts into {@link AdapterCtx}.
 *
 * The runtime types the context by the protocol-level `DataSource` interface
 * from `@object-ui/types`, never by one concrete adapter (AGENTS #1: inject a
 * `DataSource`, don't hard-code a backend). So `@object-ui/react` installs
 * without any adapter package, and a bring-your-own backend learns at the type
 * level which members it lacks instead of at runtime.
 *
 * A host whose provider installs a concrete adapter, and whose own code reads
 * members beyond `DataSource`, declares that adapter here by module
 * augmentation, in its own package, which already depends on the adapter:
 *
 * ```ts
 * import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
 * declare module '@object-ui/react' {
 *   interface AdapterContextRegister { adapter: ObjectStackAdapter }
 * }
 * ```
 *
 * The augmentation is the host's claim about what its provider installs; the
 * `AdapterCtx.Provider` value is then checked against the declared type.
 */
// Deliberately empty: an EXTENSION POINT that hosts fill by augmentation.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- see above
export interface AdapterContextRegister {}

/**
 * The adapter type {@link AdapterCtx} carries: the host's declared adapter
 * when {@link AdapterContextRegister} names one, otherwise `DataSource`.
 */
export type ContextAdapter = AdapterContextRegister extends { adapter: infer A extends DataSource }
  ? A
  : DataSource;

export const AdapterCtx = createContext<ContextAdapter | null>(null);

export function useAdapter(): ContextAdapter | null {
  return useContext(AdapterCtx);
}

// ---------------------------------------------------------------------------
// MetadataContext
// ---------------------------------------------------------------------------

/**
 * The metadata PROVIDER's cache — the collections `<MetadataProvider>` holds in
 * React state, plus its aggregate load flags.
 *
 * Renamed from `MetadataState` in objectui#4167. `@objectstack/spec` 17.0.0-rc.6
 * publishes `MetadataState` from `@objectstack/spec/system`, and it names a
 * different thing in the SAME domain and the SAME two words: a metadata item's
 * LIFECYCLE state, `'draft' | 'active' | 'deprecated' | 'archived'`
 * (`MetadataStateSchema`). That is the `AuthProviderConfig` judgement from
 * objectstack#4115 batch 5, not the `AuthProvider` one — nothing about a JSX
 * element can be mistaken for a zod enum, but "the metadata state" absolutely
 * can be read as canonical for the lifecycle enum by the next agent, and the
 * two are mutually unassignable (an object of five arrays vs a string union),
 * so nothing would have caught the misreading at the point it was made.
 *
 * `Cache` rather than a bare disambiguating prefix because it is what this is:
 * `MetadataProvider` is a TTL cache with per-type entries, and these five
 * arrays are its materialized contents.
 */
export interface MetadataCacheState {
  apps: any[];
  objects: any[];
  dashboards: any[];
  reports: any[];
  pages: any[];
  loading: boolean;
  error: Error | null;
}

export type MetadataTypeStatus = 'idle' | 'loading' | 'ready' | 'error';

/** The qualifier of one {@link MetadataContextValue.getItem} read. */
export interface MetadataItemReadOptions {
  /**
   * [ADR-0150 D5] The id of the package that holds the item, sent as
   * `?package=`, the exact qualifier: that package's item, or the server's
   * refusal naming the holders, never another package's item. Pass it when the
   * reader holds the package (a nav item of a packaged app): a bare name two
   * enabled packages hold is refused `409 RESOURCE_CONFLICT`. Leave it out for
   * the bare read.
   */
  packageId?: string;
}

export interface MetadataContextValue extends MetadataCacheState {
  refresh: (type?: string) => Promise<void>;
  invalidate: (type: string, name?: string) => void;
  ensureType: (type: string) => Promise<any[]>;
  getItem: (type: string, name: string, options?: MetadataItemReadOptions) => Promise<any | null>;
  getItemsByType: (type: string) => any[];
  /**
   * Per-type load status. Lazy types ('page', 'dashboard', …) return their
   * items array immediately — empty or stale while a (re)fetch is in flight —
   * so consumers that DIFF the list over time must distinguish "empty because unloaded" from "actually empty" and only
   * trust snapshots taken while the type is 'ready'. Optional so hand-rolled
   * context values in tests keep working; absent means "always ready".
   */
  getTypeStatus?: (type: string) => MetadataTypeStatus;
  /**
   * The object definitions one app reads (objectui#12811): the objects of
   * `packageId` (`GET /api/v1/meta/object?package=`), plus each of `names`
   * that package does not hold, fetched by name. Each is shaped exactly as the
   * same definition in `objects`; `served` holds the same definitions as the
   * server served them, before views are merged (as `getItemsByType('object')`
   * holds the whole list). `missing` lists the `names` the server answered
   * without a definition; `settled` is true once the package list and every
   * name have been answered.
   *
   * With `names` and no `packageId` it is a names-only scope (objectui#12980):
   * no package list, each of `names` fetched by name, for a reader with no
   * package to scope by (a page route in an app item without `_packageId`).
   * With neither it is the whole registry, as `objects` is; `objects` keeps
   * that meaning everywhere. Optional, as `getTypeStatus` is: a
   * hand-rolled context without it has nothing narrower to offer, and its
   * readers read `objects`.
   */
  readObjectScope?: (scope: { packageId?: string; names?: readonly string[] }) => {
    objects: any[];
    served: any[];
    missing: readonly string[];
    settled: boolean;
  };
  /**
   * The pages bound to one object (`PageSchema.object === objectName`), the
   * pages a record page of that object is picked from (objectstack#42128).
   * Answered from the app bundle when the bundle in hand holds the object: the
   * bundle carries every page bound to an object it holds, each as
   * `GET /meta/page/{name}` answers this caller, so no `/meta/page` list is
   * read. Otherwise it is cut from the `page` list, which reading it starts.
   * `settled` is true once the answer is in hand: the bundle that holds the
   * object, or the page list (loaded or failed). While the bundle is still to
   * answer it is `false` and nothing is read.
   *
   * Optional, as `readObjectScope` is: a hand-rolled context without it has
   * nothing narrower to offer, and its readers read `pages`, which keeps its
   * meaning (the whole page list) everywhere.
   */
  readRecordPages?: (objectName: string) => {
    pages: any[];
    settled: boolean;
  };
}

export const MetadataCtx = createContext<MetadataContextValue | null>(null);

/** Shared frozen empty list for the fallback below — see {@link NO_METADATA_PROVIDER}. */
const NO_ITEMS = Object.freeze([]) as unknown as any[];

/**
 * The no-provider fallback, as a MODULE-LEVEL SINGLETON.
 *
 * Identity matters here, not just shape. `useMetadata()` used to build this
 * object inline on every call, so outside a `<MetadataProvider>` every render
 * produced a new `getItem` — and `useMetadataItem` lists `getItem` in its
 * effect deps and calls `setState({...})` with a fresh object on every run. New
 * identity → effect re-runs → new state object → re-render → new identity: an
 * unbreakable render loop, synchronous enough to hang inside `render()`.
 *
 * So the fallback documented as the graceful path for consumers mounted outside
 * a provider was the one thing that made those consumers impossible to mount —
 * `record:alert` and `record:quick_actions` both call `useMetadataItem`
 * unconditionally, and both spin. Found by
 * `apps/console/src/__tests__/record-block-record-reach.test.tsx`
 * (objectui#3149), which could not mount them at all until this was frozen.
 *
 * Frozen so a consumer cannot mutate the shared fallback out from under every
 * other consumer of it.
 */
const NO_METADATA_PROVIDER: MetadataContextValue = Object.freeze({
  apps: NO_ITEMS,
  objects: NO_ITEMS,
  dashboards: NO_ITEMS,
  reports: NO_ITEMS,
  pages: NO_ITEMS,
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
  getTypeStatus: () => 'ready' as const,
});

export function useMetadata(): MetadataContextValue {
  const ctx = useContext(MetadataCtx);
  // Graceful fallback: a consumer rendered outside a MetadataProvider (unit
  // tests that only assert on rendering, standalone previews) gets an empty
  // no-op implementation rather than a crash. Production code paths should
  // always wrap in <MetadataProvider>.
  return ctx ?? NO_METADATA_PROVIDER;
}

// ---------------------------------------------------------------------------
// MetadataStore — selector subscriptions (objectstack#37903)
// ---------------------------------------------------------------------------

/**
 * What a metadata provider publishes for readers that subscribe by selector
 * instead of re-rendering with every change of {@link MetadataCtx}.
 *
 * `MetadataCtx`'s value is a new object each time the provider's cache
 * changes, whatever changed, so every `useMetadata()` reader re-renders on
 * every change: a reader of `dashboards` when the object list lands, a reader
 * that only holds `getItem` when the app bundle lands. A store is ONE object
 * for the provider's lifetime, published on {@link MetadataStoreCtx}; a reader
 * of {@link useMetadataSelector} re-renders when its own selection changes.
 *
 * `useMetadata()` itself is unchanged: it still reads `MetadataCtx` and still
 * re-renders on every change. Readers move to selectors family by family.
 */
export interface MetadataStore {
  /**
   * The value `useMetadata()` reads under the same provider, as of the
   * provider's latest commit: the collections, the load flags and the same
   * functions.
   */
  getValue(): MetadataContextValue;
  /**
   * Calls `listener` after each provider commit that changed what the store
   * answers. With `types`, only when one of those metadata types changed, or
   * the whole store did (a preview or organization switch). Returns the
   * unsubscribe.
   */
  subscribe(listener: () => void, types?: readonly string[]): () => void;
  /**
   * How many times `type`'s answer has changed: its list landing, failing or
   * being invalidated, and every change of the whole store. Diagnostic and
   * test reading; a reader selects the answer itself.
   */
  getRevision(type: string): number;
}

/**
 * The provider's {@link MetadataStore}, or `null` outside one. A host or test
 * that puts a value into {@link MetadataCtx} by hand publishes no store, and
 * the selector hooks then read that value, re-rendering with it as
 * `useMetadata()` does.
 */
export const MetadataStoreCtx = createContext<MetadataStore | null>(null);

const NO_STORE_SUBSCRIBE = (): (() => void) => () => {};
/** Joins a reader's types into one dependency; no metadata type name holds it. */
const TYPES_SEPARATOR = '\u0000';

/**
 * The last selection a reader made: the value it was read from, the selector
 * it was read with, and what that selector answered. A cache only: a miss
 * reads the value again, so nothing depends on these identities but speed.
 */
interface Selection<T> {
  source: MetadataContextValue;
  select: unknown;
  value: T;
}

/**
 * The subscription under {@link useMetadataSelector} and
 * {@link useMetadataTypeSelection}. `types` narrows which store commits wake
 * the reader; only a selection that reads exactly those types may narrow it.
 */
function useStoreSelection<T>(
  select: (metadata: MetadataContextValue) => T,
  isEqual: ((a: T, b: T) => boolean) | undefined,
  types: readonly string[] | undefined,
): T {
  const store = useContext(MetadataStoreCtx);
  // No store: read `MetadataCtx` as `useMetadata()` does. `use` reads a
  // context conditionally, so a reader under a store never subscribes to
  // `MetadataCtx`, whose value is new on every provider change.
  const legacy = store ? null : (use(MetadataCtx) ?? NO_METADATA_PROVIDER);
  // `types` is read through its joined key: a caller may pass a new array each render.
  const typesKey = types ? types.join(TYPES_SEPARATOR) : null;
  const subscribe = useCallback(
    (listener: () => void) =>
      store ? store.subscribe(listener, typesKey === null ? undefined : typesKey.split(TYPES_SEPARATOR)) : NO_STORE_SUBSCRIBE(),
    [store, typesKey],
  );
  const lastRef = useRef<Selection<T> | null>(null);
  const getSnapshot = (): T => {
    const source = legacy ?? store!.getValue();
    const last = lastRef.current;
    if (last && last.source === source && last.select === select) return last.value;
    const next = select(source);
    const value = last && (isEqual ? isEqual(last.value, next) : Object.is(last.value, next)) ? last.value : next;
    lastRef.current = { source, select, value };
    return value;
  };
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Read one answer out of the metadata store, re-rendering only when that
 * answer changes (objectstack#37903).
 *
 * `select` is called with the value `useMetadata()` returns and may be a new
 * function each render. Its result is compared with the previous one by
 * `isEqual`, `Object.is` by default: a selector that builds a new array or
 * object each call passes an `isEqual` that compares what it reads, or the
 * reader re-renders on every store commit as a `useMetadata()` reader does.
 * The functions on the value (`getItem`, `ensureType`, `refresh`, …) keep
 * their identity across commits, so selecting one re-renders nothing.
 *
 * Outside a {@link MetadataStore} (no provider, or a hand-rolled
 * `MetadataCtx` value), it reads that value and re-renders with it.
 */
export function useMetadataSelector<T>(
  select: (metadata: MetadataContextValue) => T,
  isEqual?: (a: T, b: T) => boolean,
): T {
  return useStoreSelection(select, isEqual, undefined);
}

/**
 * The items of one metadata type, re-rendering only when that type's list
 * changes (objectstack#37903). The same list `getItemsByType(type)` returns,
 * and like it, a first read of a type not yet asked starts its fetch.
 */
export function useMetadataTypeItems(type: string): any[] {
  const select = useCallback((metadata: MetadataContextValue) => metadata.getItemsByType(type), [type]);
  return useStoreSelection(select, undefined, [type]);
}

/**
 * The load status of one metadata type, re-rendering only when it changes
 * (objectstack#37903). `'ready'` outside a provider that reports statuses, as
 * `getTypeStatus` documents. The object registry answers once its views have
 * too, so `'object'` also listens to `'view'`.
 */
export function useMetadataTypeStatus(type: string): MetadataTypeStatus {
  const select = useCallback(
    (metadata: MetadataContextValue): MetadataTypeStatus => metadata.getTypeStatus?.(type) ?? 'ready',
    [type],
  );
  return useStoreSelection(select, undefined, type === 'object' ? ['object', 'view'] : [type]);
}

const selectGetItem = (metadata: MetadataContextValue) => metadata.getItem;

export function useMetadataItem(
  type: string,
  name: string | undefined | null,
): { item: any | null; loading: boolean; error: Error | null } {
  // The function alone: it keeps its identity across store commits, so this
  // reader re-renders for its own state, not for every metadata change.
  const getItem = useMetadataSelector(selectGetItem);
  const [state, setState] = useState<{ item: any | null; loading: boolean; error: Error | null }>({
    item: null,
    loading: !!name,
    error: null,
  });

  useEffect(() => {
    if (!name) {
      // Bail out when already cleared instead of installing a fresh object.
      // Belt-and-braces against the loop the frozen fallback above fixes at the
      // source: `getItem` is an effect dep, so ANY caller whose context value
      // is rebuilt per render — a hand-rolled one in a test, which this
      // interface explicitly invites — would otherwise re-run this effect,
      // re-set an equal-but-new state object, and re-render forever.
      setState((s) => (s.item === null && !s.loading && s.error === null
        ? s
        : { item: null, loading: false, error: null }));
      return;
    }
    let cancelled = false;
    setState(s => ({ ...s, loading: true, error: null }));
    getItem(type, name)
      .then(item => {
        if (!cancelled) setState({ item, loading: false, error: null });
      })
      .catch(err => {
        if (!cancelled) {
          setState({
            item: null,
            loading: false,
            error: err instanceof Error ? err : new Error(String(err)),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [type, name, getItem]);

  return state;
}
