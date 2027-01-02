import {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import {
  deriveInlineRowFormFields,
  expandServedViewContainer,
  fieldGroupsPlaceRelationship,
  isGroupPlaceableRelationship,
} from '@objectstack/spec/browser-safe';
import { ActiveOrganizationStorage, TokenStorage, useAuth } from '@object-ui/auth';
import {
  isMetaItemAbsentError,
  ObjectStackError,
  type AppBundleEntry,
  type AppBundleItems,
  type AppBundlePeek,
  type ObjectStackAdapter,
} from '@object-ui/data-objectstack';
import { applyOwningCompanyOffer, isActionSwitchedOff, markSwitchedOffActions, markSwitchedOffActionsByObject, normalizeSchemaReferenceKeys, subscribeSeveralCompanies } from '@object-ui/core';
import { useObjectTranslation, useReloadAppTranslations } from '@object-ui/i18n';
import { errorCodeIs } from '@object-ui/types';
import { resolveInlineMode } from '@object-ui/plugin-form/core';
import {
  MetadataCtx,
  MetadataStoreCtx,
  answeredLoadFailure,
  classifyLoadError,
  useMetadata,
  type AnsweredLoadFailure,
  type MetadataContextValue,
  type MetadataItemReadOptions,
  type MetadataCacheState,
  type MetadataStore,
  type MetadataTypeStatus,
  useMetadataSelector,
  useMetadataTypeItems,
} from '@object-ui/react';
import { usePreviewDrafts } from '../preview/PreviewModeContext.js';
import { createConsoleMetadataClient, sendMetadataThrough } from '../views/metadata-admin/metadataClientFactory.js';
import { subscribeCanvasInvalidate, subscribeMetadataRefresh } from '../assistant/assistantBus.js';
import {
  BUNDLE_MISS,
  BUNDLE_PENDING,
  BUNDLE_STORE_KEY,
  BundledReadsCtx,
  BundledReadsStoreCtx,
  declaredPointerChildren,
  objectsNamedByReferences,
  type BundledRead,
  type BundledReads,
  type ReferencingRead,
} from './bundledReads.js';
import { KeyedReads } from './keyedReads.js';
import { recordPagesOf } from './recordPagesRead.js';

// `MetadataTypeStatus` is `@object-ui/react`'s, the one authority: the status
// `MetadataContextValue.getTypeStatus` returns is the same four words this
// provider's cache entries carry, so this module re-exports it rather than
// declaring a second copy (objectui#6349, batch 9).
export type { MetadataCacheState, MetadataContextValue, MetadataTypeStatus };
export { useMetadataItem } from '@object-ui/react';
export { useMetadata };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TypeCacheEntry {
  status: MetadataTypeStatus;
  items: any[];
  byName: Map<string, any>;
  error: Error | null;
  fetchedAt: number;
  promise: Promise<any[]> | null;
  /**
   * An answer (a list or a failure) has landed and is still held: set when a
   * fetch settles, cleared only when the entry drops its items (`invalidate`).
   * A refetch in place (`refresh()`, a lapsed TTL) keeps it, so a reader that
   * already drew the old answer is not sent back to waiting while the new one
   * is on the wire (objectstack#35932).
   */
  answered: boolean;
}

/**
 * Whether a type's answer is in hand: ready, failed, or refetching in place
 * over an answer it still holds (`TypeCacheEntry.answered`).
 */
function typeAnswered(entry: TypeCacheEntry): boolean {
  return entry.status === 'ready' || entry.status === 'error' || (entry.status === 'loading' && entry.answered);
}

/**
 * One by-name read's outcome (objectui#13009). `item` is the definition, or
 * `null` when none came back; `failed` tells WHICH `null` it is: `false` when
 * the server answered without one (the item-less envelope, a thrown
 * `RESOURCE_NOT_FOUND`, or a thrown {@link ANSWERED_REFUSAL_CODES} refusal),
 * `true` when no answer was obtained at all (a 5xx, a network drop, a 404
 * carrying no declared code or a code this build does not know).
 * `refusal` names the refusal code when the answer was one (objectui#13052).
 * `answer` (objectstack#29728) is a failed read's server code and sentence
 * when a server did answer it — a 5xx, a 404 with a code this build does not
 * know — and absent when none did ({@link failedReadAnswer}).
 * `getItem` hands its callers `item` alone, as it always has; the object scope
 * needs the difference, because only an answer may record a name as missing.
 */
interface ItemRead {
  item: any | null;
  failed: boolean;
  refusal?: string;
  answer?: AnsweredLoadFailure;
}

/**
 * objectstack#29728 — the server's code and sentence for a failed by-name
 * read, through the one rule the list, record, app page and related list
 * share (`answeredLoadFailure`), so a route can say what the server said
 * instead of "check your connection". `undefined` when no server answered (the
 * route keeps its network sentence), and for a refused read (`forbidden`,
 * `unauthorized`), whose state keeps its fixed copy as `PageView`'s does.
 */
function failedReadAnswer(err: unknown): AnsweredLoadFailure | undefined {
  const kind = classifyLoadError(err);
  if (kind === 'forbidden' || kind === 'unauthorized') return undefined;
  return answeredLoadFailure(err) ?? undefined;
}

/**
 * objectui#13052 — the refusals a by-name read takes as a definite ANSWER
 * besides the plain absence (`isMetaItemAbsentError`, whose published meaning
 * "does not exist" stays exactly that). `OBJECT_PACKAGE_DISABLED` is the
 * ADR-0112 code the metadata route answers for an object whose owning package
 * is disabled: the object exists and is not being served. Classified here, at
 * the console's read site, so a route can say which of the two it was. Any
 * other code is not an answer this build understands: the read failed.
 */
const ANSWERED_REFUSAL_CODES: readonly string[] = ['OBJECT_PACKAGE_DISABLED'];

/** What a by-name read that threw `err` answers: the one classification every by-name read shares. */
function itemReadFailure(err: unknown): ItemRead {
  // A thrown absence is an answer; anything else is not (objectui#13009).
  if (isMetaItemAbsentError(err)) return { item: null, failed: false };
  // objectui#13052 — and so is a definite refusal, named.
  const refusal = ANSWERED_REFUSAL_CODES.find((code) => errorCodeIs(err, code));
  if (refusal) return { item: null, failed: false, refusal };
  return { item: null, failed: true, answer: failedReadAnswer(err) };
}

type ItemPromiseMap = Map<string, Promise<ItemRead>>;

/**
 * One package's object definitions, plus the objects outside it that a reader
 * named (objectui#12811): what `readObjectScope` answers from.
 *
 * `items` is the package list followed by the by-name extras. Like every cache
 * array here it is REPLACED on each write, never mutated, because
 * `composeObjects` keys its composed list on it. No timestamp: an entry is
 * dropped or refetched only with the `object` type (`invalidate`, `refresh`,
 * an organization or preview-mode switch).
 */
interface ObjectScopeEntry {
  status: MetadataTypeStatus;
  items: any[];
  /** The package list has answered once; a refetch keeps this, and the items. */
  answered: boolean;
  /**
   * The names read by name for this scope, and how each read stands.
   * `failed` (objectui#13052): the last read obtained no answer. It is not
   * asked again by a later read, only by `invalidate`, `refresh` or a scope
   * refetch, so a failure settles the route once instead of re-asking on every
   * render it causes.
   */
  names: Map<string, 'pending' | 'answered' | 'failed'>;
  /** The names the server answered without a definition. Replaced on change. */
  missing: string[];
  /**
   * The names in `missing` whose answer was a refusal, with its code
   * (objectui#13052). Replaced on change.
   */
  refused: Readonly<Record<string, string>>;
  /**
   * objectstack#29728 — the names whose last read FAILED although a server
   * answered it, with the server's code and sentence ({@link failedReadAnswer}).
   * A failed name absent here got no answer. Replaced on change.
   */
  answers: Readonly<Record<string, AnsweredLoadFailure>>;
}

const NO_REFUSALS: Readonly<Record<string, string>> = Object.freeze({});
const NO_ANSWERS: Readonly<Record<string, AnsweredLoadFailure>> = Object.freeze({});

/** `record` without `name`: a new record, the stored one is never mutated. */
function withoutName<T>(record: Readonly<Record<string, T>>, name: string): Readonly<Record<string, T>> {
  const next = { ...record };
  delete next[name];
  return next;
}

const NO_NAMES: readonly string[] = Object.freeze([]) as readonly string[];

/**
 * The key of the names-only object scope (objectui#12980): the objects a
 * reader names when it has no package to scope by (a page route in an app
 * item without `_packageId`). A package id is never empty, so it cannot
 * collide with one. It has no package list: each name is read by name.
 */
const NAMES_ONLY_SCOPE = '';

/**
 * objectstack#29444 — the key of the batched names scope: the objects a
 * reader asks only the presence of, outside an app (the console's roster
 * gate on Home), answered by ONE `GET /meta/object?names=a,b,c` per set of
 * names not asked yet, instead of one by-name read each. A symbol, so no
 * package id can collide with it.
 *
 * It is its own entry, never the names-only scope's: a list answer carries no
 * by-name envelope (no `sortability`), shares no request with the adapter's
 * `getObjectSchema` (objectui#13044), and cannot tell an absent object from a
 * refused one (`OBJECT_PACKAGE_DISABLED`), so a route's reader never takes
 * its absences for its own: a name it left out is still asked by name. The
 * one thing a route's reader does take from it is a definition it SERVED
 * (objectstack#35306): the list door serves that definition through the same
 * gate, mask and translation as the by-name door, and the by-name envelope's
 * extras never reach a scope.
 */
const NAMES_BATCH_SCOPE: unique symbol = Symbol('names-batch');

/** A scope's key: a package id, {@link NAMES_ONLY_SCOPE}, or {@link NAMES_BATCH_SCOPE}. */
type ObjectScopeKey = string | typeof NAMES_BATCH_SCOPE;

interface MetadataProviderProps {
  children: ReactNode;
  adapter: ObjectStackAdapter;
  ttlMs?: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_TTL_MS = 5 * 60 * 1000;
/**
 * The types read at mount. `view` is not one of them (objectstack#28645): the
 * views an app page composes come from the app bundle when it holds every
 * object composed (`BundledReads.viewsFor`), and the `/meta/view` list is read
 * only where it does not — beside the whole object registry (`ensureType`),
 * or for a scope holding an object outside the bundle.
 */
const EAGER_TYPES = ['app'] as const;

/**
 * How long a FAILED type stays un-retried (objectui#4042).
 *
 * `entry.promise` already collapses callers that arrive while a request is in
 * flight — but callers that arrive just AFTER a failure found `status: 'error'`
 * with `promise: null` and each started a fresh attempt. That is a real
 * sequence, not a hypothetical: the mount effect walks EAGER_TYPES serially, so
 * by the time it reaches `view` the render-phase read of `view` has already
 * failed, and it re-requested it. Signed out, that was a second doomed 401 per
 * type; signed in, a second doomed request on any transient failure.
 *
 * Deliberately ~1s and NOT `ttlMs`: this exists to collapse the burst of
 * callers that start together during one mount, not to cache failures. A later
 * caller (route change, remount) still retries on its own, and `refresh()` /
 * `invalidate()` — which zero `fetchedAt` / reset the status — retry
 * immediately and unconditionally, so no explicit recovery path is affected.
 */
const ERROR_RETRY_COOLDOWN_MS = 1000;

const TYPE_BY_STATE_KEY: Record<keyof Omit<MetadataCacheState, 'loading' | 'error'>, string> = {
  apps: 'app',
  objects: 'object',
  dashboards: 'dashboard',
  reports: 'report',
  pages: 'page',
};

const SESSION_STORAGE_PREFIX = 'objectui:metadata:';

/**
 * Storage scope for a deployment with no active organization — a single-tenant
 * install, or a brand-new user before provisioning. A real org id can never
 * collide with it (`@` is not produced by the id generator), and the moment an
 * org DOES become active the scope changes, so a list cached with no org is
 * never served to one.
 */
const NO_ORG_SCOPE = '@none';

/**
 * The active organization id, read the SAME way the request that filled this
 * cache reads it (objectui#4486).
 *
 * `createAuthenticatedFetch` stamps `X-Tenant-ID` from
 * `ActiveOrganizationStorage` on every `/api/v1/meta/*` call, so deriving the
 * cache scope from that same storage makes the key equal to the tenant the
 * items were fetched under — the cache cannot describe itself as belonging to
 * an org other than the one the server filtered for.
 *
 * Deliberately NOT `useAuth().activeOrganization?.id`: that resolves
 * ASYNCHRONOUSLY (AuthProvider fetches the membership list after mount), so at
 * seed time — the whole point of this cache — it is still `null` and every boot
 * would miss its own entry. The storage value is already correct at mount
 * because the previous session wrote it.
 */
function activeOrgScope(): string {
  try {
    return ActiveOrganizationStorage.get() || NO_ORG_SCOPE;
  } catch {
    return NO_ORG_SCOPE;
  }
}

/**
 * Storage scope for "nobody is signed in" — see {@link principalScope}. Shares
 * the `@` convention with {@link NO_ORG_SCOPE}; {@link fingerprintToken} emits
 * base-36 digits only, so a real principal can never produce it.
 */
const ANON_PRINCIPAL = '@anon';

/**
 * 64 bits of non-reversible key material derived from the session token — two
 * FNV-1a passes with different constants and finalizers, each emitted as a
 * zero-padded base-36 word so the halves cannot re-associate into a colliding
 * pair.
 *
 * Deliberately NOT `crypto.subtle.digest`: that is ASYNC and this value is
 * needed synchronously on the mount path. It is not standing in for a security
 * primitive either — the token itself already sits in same-origin
 * `localStorage`, so hashing hides nothing from anyone who can read this key.
 * It exists so the key can DISCRIMINATE principals without printing a live
 * credential into a storage key name.
 */
function fingerprintToken(token: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xc2b2ae35;
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 15), 0x2545f491);
  h2 = Math.imul(h2 ^ (h2 >>> 13), 0x27d4eb2f);
  const word = (h: number) => (h >>> 0).toString(36).padStart(7, '0');
  return `${word(h1)}${word(h2)}`;
}

/**
 * Fingerprint of the session this cache was filled under (objectui#5198).
 *
 * `sessionStorage` is per-TAB, not per-session, and no sign-out call site
 * reloads the page — so signing out and signing a DIFFERENT person in inside
 * the same tab used to seed them from the previous user's entry. What sits
 * there is that user's PERMISSION-FILTERED app list (the server filters
 * `GET /api/v1/meta/:type` per session), which makes it a cross-principal
 * disclosure rather than ordinary staleness. Org-scoping does not close it:
 * two users in the SAME org compute the same {@link activeOrgScope}.
 *
 * `AuthProvider.signOut` purges these entries, and that is the commissioned
 * fix; this scope is the half that does not depend on remembering it. An entry
 * written under one session is not AT the key the next session computes, so it
 * is unreadable by construction however sign-out paths evolve.
 *
 * Why the TOKEN rather than `useAuth().user?.id` — the same reason
 * {@link activeOrgScope} reads storage instead of the context: the user
 * resolves ASYNCHRONOUSLY (`AuthProvider` fetches the session after mount), so
 * at seed time, which is the entire point of this cache, it is still `null`
 * and every boot would miss its own entry. `TokenStorage` is the one identity
 * already correct synchronously at mount, and it is the SAME credential the
 * request that filled the cache authenticated with — so, exactly as with the
 * tenant scope, the key cannot claim a principal the server did not filter for.
 *
 * A token ROTATION (impersonation, objectui#4467) changes the fingerprint,
 * which is correct — the principal genuinely changed. The cost of any change
 * here is one cache MISS, i.e. a refetch, never stale data.
 *
 * Client-local by construction: no new field on the session response and no
 * extra request — see the issue's scope ruling.
 */
function principalScope(): string {
  let token: string | null = null;
  try {
    token = TokenStorage.get();
  } catch {
    /* SSR / storage unavailable */
  }
  return token ? fingerprintToken(token) : ANON_PRINCIPAL;
}

/**
 * `objectui:metadata:<type>:<orgId>:<principal>` — see {@link activeOrgScope}
 * and {@link principalScope}. Both scopes come from the same client-local
 * storage the request that filled the entry tenanted and authenticated itself
 * with, so a key can never describe a principal/tenant pair the server did not
 * filter for.
 */
function sessionKeyForOrg(type: string, orgScope: string): string {
  return `${SESSION_STORAGE_PREFIX}${type}:${orgScope}:${principalScope()}`;
}

function sessionKeyFor(type: string): string {
  return sessionKeyForOrg(type, activeOrgScope());
}

/**
 * Delete every seed entry belonging to a principal other than the one reading
 * now — the pre-#4486 unscoped entry (`objectui:metadata:<type>`), the
 * pre-#5198 principal-blind one (`objectui:metadata:<type>:<orgId>`), and
 * anything a previous user of this tab left behind.
 *
 * Re-keying alone only fixes tabs going FORWARD: a tab already open across the
 * upgrade — or across a sign-out on a build without the purge — still holds
 * the older blob under its old key. Nothing reads those keys any more, so they
 * are inert; but an inert blob is still another organization's (objectui#4486)
 * or another person's (objectui#5198) app list sitting in storage, and the
 * cheapest correct answer to "does already cached data need invalidating" is to
 * delete it the first time the new code looks.
 *
 * Entries of the CURRENT principal are kept whatever their org: those are this
 * user's own other workspaces, which #4486 already keys correctly and which a
 * switch back is entitled to seed from.
 */
function dropForeignPrincipalEntries(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    const mine = `:${principalScope()}`;
    // Snapshot the keys first (`Object.keys`) — removing entries during a live
    // index walk shifts the ones behind it, skipping half of them. Same idiom
    // as the `MarketplacePackagePage` purge loop.
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(SESSION_STORAGE_PREFIX) && !key.endsWith(mine)) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {
    /* storage unavailable */
  }
}

function isDev(): boolean {
  try {
    const meta: any = (import.meta as any);
    if (meta && meta.env && typeof meta.env.MODE === 'string') {
      return meta.env.MODE !== 'production';
    }
  } catch {
    /* import.meta unavailable */
  }
  if (typeof process !== 'undefined' && process.env && typeof process.env.NODE_ENV === 'string') {
    return process.env.NODE_ENV !== 'production';
  }
  return false;
}
const DEV = isDev();
function debug(...args: unknown[]) {
  if (DEV) {
    // eslint-disable-next-line no-console
    console.debug('[MetadataProvider]', ...args);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Exported for tests — both metadata sources must normalize identically. */
export function extractItems(res: unknown): any[] {
  // Both source shapes must parse: the adapter SDK returns the wrapped
  // `{ type, items: [...] }` envelope, while the ADR-0037 preview path's
  // MetadataClient.list() returns the already-unwrapped array. Dropping the
  // bare-array shape silently emptied the ENTIRE draft-preview world (every
  // type read 0 items), stranding the Live Canvas on "No Apps Configured".
  if (Array.isArray(res)) return res;
  if (res && typeof res === 'object' && 'items' in res && Array.isArray((res as { items: unknown[] }).items)) {
    return (res as { items: unknown[] }).items;
  }
  return [];
}

/**
 * The ingestion every OBJECT list read runs — the whole list and a package
 * scope's alike, so a scoped definition is shaped exactly like the same object
 * in `objects`. In place.
 *
 * 1. a legacy `reference_to` / `referenceTo` is folded onto `reference`;
 * 2. [objectstack#27504] the envelope's `disabledActions`, keyed by object:
 *    each object's switched-off action entries are stamped (symbol key), so
 *    the action gates stop offering them;
 * 3. [objectstack#44083] the company column is shown or hidden by the session's
 *    answer (`applyOwningCompanyOffer`).
 */
function ingestObjectList(items: any[], res: unknown): void {
  for (const it of items) applyOwningCompanyOffer(normalizeSchemaReferenceKeys(it));
  if (res && typeof res === 'object' && !Array.isArray(res)) {
    markSwitchedOffActionsByObject(items, (res as { disabledActions?: unknown }).disabledActions);
  }
}

/**
 * A private copy of an adapter-served object schema. `structuredClone` drops
 * symbol-keyed properties, so the switched-off stamps the adapter put on the
 * action entries (objectstack#27504) are carried onto the copy by name.
 */
function cloneServedObject(schema: unknown): unknown {
  const copy = structuredClone(schema);
  const actions = (schema as { actions?: unknown }).actions;
  if (Array.isArray(actions)) {
    markSwitchedOffActions(copy, actions.filter(isActionSwitchedOff).map((a: { name?: unknown }) => a.name));
  }
  return copy;
}

function extractItem(res: unknown): any | null {
  if (res == null) return null;
  if (typeof res === 'object' && 'item' in res) {
    return (res as { item: any }).item ?? null;
  }
  return res;
}

function isNamedItem(item: unknown): item is { name: string } {
  return (
    !!item &&
    typeof item === 'object' &&
    'name' in item &&
    typeof (item as { name: unknown }).name === 'string'
  );
}

/**
 * Merge `view` metadata into object definitions so that `objectDef.listViews`
 * is populated for the renderer (`@object-ui/plugin-view`) which expects it.
 *
 * Two view shapes coexist in the `view` metadata type — **both deliberate, and
 * neither one a leftover** (objectstack#4959 settled this end-to-end; see
 * framework `objectql/engine.ts` registration). Each belongs to a different
 * authoring gate, so this merge has to read both:
 *
 *  1. Independent **ViewItem** — the RECORD gate (ADR-0017, "Object has-many
 *     View"): one first-class metadata record per named view, as authored by
 *     `defineViewItem` or written through the runtime `/meta` seam.
 *       { name: '<object>.<key>', object, viewKind: 'list',
 *         label, isDefault?, config: { type, data, columns, … } }
 *     The view body lives under `config`, and every item is routed into
 *     `listViews`. A view item is a list: `@objectstack/spec` 19 retired the
 *     `form` member of `viewKind` (ADR-0159 D7), a form is a `form` metadata
 *     item, and the `view` read serves lists only.
 *
 *  2. Aggregated **container** `{ list?, listViews? }` keyed
 *     by the bare object name — the STACK gate's packaging shape: what
 *     `defineView` emits and what a stack carries in
 *     `defineStack({ views: [...] })`. The spec treats it as first class
 *     (`isAggregatedViewContainer` / `expandServedViewContainer` in
 *     `@objectstack/spec/ui`), so it is NOT legacy and this branch is NOT dead
 *     code — delete it and stack-packaged views stop reaching the renderer.
 *     A container is served UNEXPANDED on purpose (the platform's write
 *     chokepoint states it: "container bodies are left untouched —
 *     `expandViewContainer` derives identity itself"), so this branch asks the
 *     composer for each view's identity rather than deriving one of its own
 *     (objectui#3770). Both gates therefore produce the same canonical
 *     `<object>.<key>` ids — including the default `list`'s implicit
 *     `<object>.default` — and the container inherits the composer's folding and
 *     collision-renaming rules for free. The served expansion is the one read
 *     here (ADR-0159 D7): a stored container that still names the retired
 *     `form` / `formViews` members contributes its lists and nothing else.
 *     When an object already has expanded ViewItems the container is skipped for
 *     THAT object: it restates the same identities, and the ViewItem rows are
 *     the authoritative ones (the runtime heals personalization overlays onto
 *     them).
 *
 * Existing `obj.listViews` / `obj.list_views` win to preserve overrides.
 */
interface ViewBucket {
  primary?: any;
  listViews: Record<string, any>;
  /** The package each of the lists above came from (`packageOf`). */
  packages: Set<string | undefined>;
}

/**
 * Is this row a view item BOUND to an object — either persisted ViewItem spelling?
 *
 * This answers binding only ("does it belong in an object's bucket?"). WHERE
 * its body lives is a separate question with a separate answer, {@link
 * viewItemBody} — and conflating the two is exactly what silently ate a flat
 * overlay's author-written `columns` (objectui#8411).
 *
 * `viewKind: 'list'` with an `object` is sound for binding, and that is
 * measured against `ViewMetadataSchema` rather than assumed: both
 * ViewItem-family members carry both keys, so neither can be dropped to widen
 * this. A body with a nested `config` but no `viewKind` is refused by the
 * record member's `viewKind` discriminator, and a flat overlay without `object`
 * is refused as well. The aggregated container carries neither key and still
 * falls through to the stack gate below.
 *
 * `list` is the one member `ViewKindSchema` holds since `@objectstack/spec` 19
 * (ADR-0159 D7). A row of any other family is no view item: the `view` read
 * serves none, and one handed in here binds to no object.
 */
function isViewItem(view: any): boolean {
  return !!view && typeof view === 'object' && view.viewKind === 'list' && !!view.object;
}

/**
 * WHERE a bound row's body lives — `ViewMetadataSchema`'s OWN discriminant,
 * asked in ONE place (objectui#8411).
 *
 * The spec union spells one view body three ways and tells them apart by shape.
 * Two of those three reach this merge as bound rows:
 *
 *  - **standalone ViewItem record** — recognised by a nested `config`, which
 *    holds the body (`type`/`data`/`columns`/`sections`);
 *  - **flattened runtime overlay** — spec's own table recognises it as "an
 *    inline view config; no `config`, no container slot". There is nothing to
 *    unwrap: the row IS the body, and its `object` / `viewKind` / `name` /
 *    `label` ride along on it.
 *
 * (The third, the aggregated container, is not bound and never reaches here.)
 *
 * This used to be a `{}` fallback, so the overlay's branch read a `config` it
 * does not have and the entry collapsed to `{ name, label, isDefault }` — every
 * top-level `columns` / `type` / `data` the author wrote was dropped, with no
 * diagnostic, while the tab still rendered (binding is by `object` +
 * `viewKind`, which is why nothing looked broken from the outside).
 *
 * Reading the `config` discriminant here closes a drift rather than opening a
 * new dialect: the sibling read paths already ask it this way — `listViews` in
 * `@object-ui/data-objectstack` unwraps a nested `config` and returns a flat
 * row verbatim, and `viewDisplayType` (metadata-admin) reads `config.type`
 * first and top-level `type` second.
 */
function viewItemBody(view: any): Record<string, any> {
  return view.config && typeof view.config === 'object' ? view.config : view;
}

/**
 * Route ONE view identity into its object's bucket — shared by both gates: the
 * record gate's stored ViewItems and the views `expandServedViewContainer`
 * materialises out of a stack-packaged container. Both shapes are
 * `{ name, object, viewKind, label?, isDefault?, config }`, so both are keyed by
 * the canonical `<object>.<key>` name the composer owns.
 *
 * The body is resolved by {@link viewItemBody} — a record's nested `config` is
 * flattened to the NamedListView shape the renderer consumes
 * (type/data/columns at top level), and a flat overlay is already in
 * that shape — the item-level label/isDefault ride along and `name` is stamped
 * with the id so primary-view promotion (which matches on `list.name`) finds
 * this entry by its listViews key.
 *
 * Every identity routed here is a list (ADR-0159 D7): a form is a `form`
 * metadata item, read by its own name through `/meta/form`, and no object
 * carries one merged from a `view`.
 *
 * `from` is the package the served document belongs to: a container's for each
 * list it expands to.
 */
function applyViewItem(bucket: ViewBucket, view: any, from: string | undefined): void {
  const key = view.name || `${view.object}.${view.viewKind}`;
  const body = viewItemBody(view);
  const entry = {
    ...body,
    name: key,
    label: view.label ?? (body as any).label,
    isDefault: !!view.isDefault,
  };
  bucket.listViews[key] = entry;
  bucket.packages.add(from);
  if (view.isDefault) bucket.primary = entry;
}

/**
 * The package a served object or view belongs to, or `undefined` for none: the
 * key is absent or empty, or `sys_metadata`, the server's stamp for a
 * definition bound to no package. `deriveRelatedLists` reads it the same way;
 * it is not imported from there, because this provider loads with every page
 * and that module's graph must not.
 */
function packageOf(served: { _packageId?: unknown } | null | undefined): string | undefined {
  const id = served?._packageId;
  return typeof id === 'string' && id !== '' && id !== 'sys_metadata' ? id : undefined;
}

const newViewBucket = (): ViewBucket => ({ listViews: {}, packages: new Set() });

export function mergeViewsIntoObjects(objects: any[], views: any[]): any[] {
  if (!objects.length || !views.length) return objects;
  const byObject: Record<string, ViewBucket> = {};
  // Objects that received expanded ViewItems — the aggregated container for
  // those objects (also present in the `view` list) restates the same views, so
  // it is skipped per-object. Other objects still depend on it.
  const hasViewItems = new Set<string>();
  for (const view of views) {
    if (isViewItem(view)) hasViewItems.add(view.object);
  }
  for (const view of views) {
    // ── Record gate: independent ViewItem ({ name, object, viewKind, config }) ──
    if (isViewItem(view)) {
      // The canonical `<object>.<key>` name doubles as the view id, so
      // `/view/<name>` URLs resolve directly against the switcher tab ids.
      applyViewItem((byObject[view.object] ||= newViewBucket()), view, packageOf(view));
      continue;
    }
    // ── Stack gate: aggregated container ({ list, listViews }) ──
    const objName = view?.name || view?.list?.data?.object;
    if (!objName) continue;
    // Expanded ViewItems supersede the bare container for this object.
    if (hasViewItems.has(objName)) continue;
    const bucket = (byObject[objName] ||= newViewBucket());
    // Ask the composer which views this container declares and what each one's
    // runtime identity is (objectui#3770) — the default `list` implicitly claims
    // `<object>.default`, and a `listViews` entry that merely restates it folds
    // into that entry's own name. The primary list keeps arriving on `obj.list`
    // per @objectstack/spec ViewSchema (below) AND is mirrored into `listViews`
    // under that identity, so consumers that only iterate `listViews` still see
    // it and consumers honoring `obj.list` dedup by the same id.
    for (const item of expandServedViewContainer(objName, view)) {
      applyViewItem(bucket, item, packageOf(view));
    }
  }
  return objects.map(obj => {
    const extra = byObject[obj.name];
    if (!extra) return obj;
    // `listViews` is canonical (#5362; @objectstack/spec declares only camelCase). The
    // `list_views` leg is a compatibility READ for stored pre-settlement
    // documents (that stock has never been censused: objectstack#7917). Never WRITE snake keys
    // — the merge below emits camelCase only.
    const existingListViews = obj.listViews || obj.list_views || {};
    const merged: any = {
      ...obj,
      // The first list is the one that opens when none is the default
      // (`ObjectView`). With no default among the merged views, that is the
      // object's own first list, never one another package adds to it
      // (objectstack#45030); on one name the object's own body wins either way.
      listViews: extra.primary || obj.list
        ? { ...extra.listViews, ...existingListViews }
        : { ...existingListViews, ...extra.listViews, ...existingListViews },
    };
    if (extra.primary && !obj.list) {
      merged.list = extra.primary;
    }
    // objectstack#46897 — the object declares no list and its own package has
    // none for it: each one was added by another package, or saved in the
    // environment. The generated "All records" stays beside them
    // (`buildViewTabs`), which reads this mark.
    if (!obj.list && Object.keys(existingListViews).length === 0 && !extra.packages.has(packageOf(obj))) {
      merged._onlyAddedLists = true;
    }
    return merged;
  });
}

/**
 * The first of a parent's field groups that places the related list
 * `child.field`, by the rule `fieldGroupsPlaceRelationship` applies (a bare
 * child name names every FK of that child, `object.field` one), or
 * `undefined`. Its table keys are form layout the placement owns:
 * `initialRows` (objectstack#41374), and `formColumns`, `inlineEdit` and
 * `amountField` (objectstack#41414, ruling 7732150933 Q4/Q5).
 */
function placingGroupOf(fieldGroups: unknown, child: string, field: string): Record<string, unknown> | undefined {
  if (!Array.isArray(fieldGroups)) return undefined;
  for (const group of fieldGroups) {
    if (!fieldGroupsPlaceRelationship([group], child, field)) continue;
    return group as Record<string, unknown>;
  }
  return undefined;
}

/**
 * objectstack#41374 — the placing group's `initialRows`, the starting line
 * count handed to the form (read on create only); `undefined` when the group
 * declares none.
 */
function placingGroupInitialRows(group: Record<string, unknown> | undefined): number | undefined {
  const count = group?.initialRows;
  return typeof count === 'number' ? count : undefined;
}

/** A declared `'grid'` / `'form'`, else `undefined`. */
const declaredInlineMode = (value: unknown): 'grid' | 'form' | undefined =>
  value === 'grid' || value === 'form' ? value : undefined;

/**
 * Relationship-driven master-detail: a parent object's field group can name a
 * child list (`fieldGroups[].relatedList`) to declare "these rows are part of
 * me". This pass scans every object for such children and sets the
 * resulting child collections on each parent object as `groupSubforms` — so
 * the parent's standard create/edit form renders an atomic master-detail form
 * with NO view config and NO bespoke page (`recordFormSubforms` in
 * `utils/recordFormNavigation`). The intent lives in the data model (where
 * it's defined once, e.g. by an AI modelling the schema); forms just follow.
 *
 * objectstack-ai/objectstack#36425 — this is the ONLY source of a record
 * form's child collections. An internal form view's `subforms` is not read:
 * the create and edit forms no longer load an object's internal form views,
 * and the derived list is no longer merged into `form`.
 *
 * objectstack#35889 (maintainer ruling B, 「明细表应该改成指看分组的定义了」) —
 * a child is inlined in its parent's form ONLY when a field group of the
 * PARENT names it (`fieldGroups[].relatedList`) and a group may place it
 * (`@objectstack/spec`'s `isGroupPlaceableRelationship`: a `lookup` or
 * `master_detail` FK not declaring `relatedList: false`, objectstack#41413). That is the same
 * test that puts its table into the record page's body, so the record page,
 * its forms and the record page's edit state carry the same tables.
 * The form factor never pulls a child in by itself: it only picks
 * `'grid'` / `'form'` (absent, or anything else, is `'grid'` — ruling Q2 of
 * 7732150933 on objectstack#41407).
 *
 * objectstack#41561 — a placement that authors `formColumns` keeps them as
 * the grid's `columns`, exactly as authored. When the resolved mode is
 * `'grid'` its entry also carries the child's row-form fields
 * (`@objectstack/spec`'s `deriveInlineRowFormFields`, the rule
 * `deriveFormFields` reads). The renderer keeps an authored entry's own
 * `formFields` and derives none for it, so without them
 * `isInlineRowFormOffered` answered false under the grid default. It offers
 * the row form when any of the child's row-form fields is missing from the
 * grid's columns, compared by field name. A declared `'form'` gets no `formFields`, so
 * its row editor stays the child's full ObjectForm.
 *
 * objectstack#41414 (ruling 7732150933 Q4/Q5) — the grid's layout is the
 * placement's: the placing group's `formColumns`, `inlineEdit` and
 * `amountField` are the only place they are read. The FK's `inlineColumns`,
 * `inlineEdit` and `inlineAmountField` were retired in spec 19.1.0 (the
 * ADR-0087 conversion `field-inline-grid-keys-to-placing-group` moved each
 * onto this group); a key the group leaves out takes the default: derived
 * columns, the grid, no total.
 */
export function attachInlineSubforms(objects: any[]): any[] {
  if (!objects?.length) return objects;
  const inlineByParent: Record<string, any[]> = {};
  // objectstack#35889 — each parent's field groups, by name.
  const groupsByParent = new Map<string, unknown>();
  for (const obj of objects) {
    if (obj?.name && Array.isArray(obj.fieldGroups)) groupsByParent.set(obj.name, obj.fieldGroups);
  }
  for (const child of objects) {
    const fields = child?.fields;
    if (!fields) continue;
    const entries: Array<[string, any]> = Array.isArray(fields)
      ? fields.map((f: any) => [f?.name, f])
      : Object.entries(fields);
    // The child's field map, keyed by name whichever way `fields` is spelled:
    // the row-form rule reads a map.
    const fieldMap = Object.fromEntries(entries.filter(([name]) => !!name));
    for (const [fname, fdef] of entries) {
      const d: any = fdef;
      if (!fname || !d) continue;
      if (d.type !== 'master_detail' && d.type !== 'lookup') continue;
      // `reference` is the only target spelling read (objectui#11070 round 4);
      // a legacy def was folded onto it at ingestion (`ensureType` runs
      // `normalizeSchemaReferenceKeys` over every `object` item it stores).
      const parent = d.reference;
      if (!parent) continue;
      const placedByGroup = isGroupPlaceableRelationship(d)
        && fieldGroupsPlaceRelationship(groupsByParent.get(parent), child.name, fname);
      if (!placedByGroup) continue;
      const group = placingGroupOf(groupsByParent.get(parent), child.name, fname);
      // objectstack#41374 — the placing group's starting line count, handed to
      // the form as the collection's `initialRows` (read on create only).
      const initialRows = placingGroupInitialRows(group);
      // Resolve the inline-edit form factor (grid vs per-row form) from the
      // declared value: the placing group's `inlineEdit` (objectstack#41414);
      // absent = 'grid' (ruling Q2 of 7732150933 on objectstack#41407). It is
      // never inferred from the child's shape.
      const inlineMode = resolveInlineMode(
        child,
        declaredInlineMode(group?.inlineEdit),
        { relationshipField: fname },
      );
      // objectstack#41414 — the entry columns and the totals column: the
      // placing group's `formColumns` / `amountField`.
      const columns = Array.isArray(group?.formColumns) && group.formColumns.length > 0
        ? group.formColumns
        : undefined;
      const amountField = typeof group?.amountField === 'string' && group.amountField
        ? group.amountField
        : undefined;
      (inlineByParent[parent] ||= []).push({
        childObject: child.name,
        relationshipField: fname,
        inlineMode,
        // objectstack#41561 — authored columns (the group's `formColumns`)
        // stay exactly as authored. In
        // 'grid' mode the entry also carries the child's row-form fields,
        // which the renderer derives for no authored entry, so the row form
        // is offered when any row-form field is missing from the grid's
        // columns (`isInlineRowFormOffered` compares them by field name). A
        // declared 'form' gets none: its row editor stays the child's full
        // ObjectForm, as before.
        ...(columns
          ? {
              columns,
              ...(inlineMode === 'grid'
                ? { formFields: deriveInlineRowFormFields({ fields: fieldMap }, { relationshipField: fname }) }
                : {}),
            }
          : {}),
        ...(amountField !== undefined ? { amountField } : {}),
        ...(initialRows !== undefined ? { initialRows } : {}),
      });
    }
  }
  if (!Object.keys(inlineByParent).length) return objects;
  return objects.map((obj) => {
    const derived = inlineByParent[obj.name];
    if (!derived?.length) return obj;
    return { ...obj, groupSubforms: derived };
  });
}

/**
 * The composed object list, keyed on the two STORED arrays it is built from
 * (objectui#11699).
 *
 * The context value's `objects` getter used to run `mergeViewsIntoObjects` +
 * `attachInlineSubforms` on every READ, and both hand back a new wrapper for
 * every object they touch. So each re-render of a host that reads `objects`
 * handed its children a new object for an unchanged definition — measured on a
 * showcase record page, where the record-load effect read the record a second
 * time for a definition that was JSON-equal, from the same context version.
 * AGENTS.md #10: a provider may not republish an equal payload as a new
 * object.
 *
 * The key is the payload, not a React memo: `entry.items` for `object` and for
 * `view`. Every write to a cache entry REPLACES that array (a landed fetch, a
 * by-name or whole-type invalidation, an org or preview-mode clear), and none
 * mutates it in place, so a new array is exactly "this input changed" and the
 * same array is exactly "it did not". ⚠️ Nothing re-checks that (AGENTS.md
 * #9): it was read off this file and the list's readers once, when this cache
 * was written. A write that pushes, splices, sorts or index-assigns into a
 * stored `object` / `view` array would make this hand out the list as it was
 * — replace the array instead. A discarded `useMemo` around the context
 * value cannot move either array, so it cannot move the composed list.
 * Module-level and weak, so an entry lives only as long as the stored list it
 * was built from.
 */
const COMPOSED_OBJECTS = new WeakMap<unknown[], { views: unknown[]; composed: unknown[] }>();

// ---------------------------------------------------------------------------
// objectstack#28645 — bundle-first reads, answered in render
// ---------------------------------------------------------------------------

/**
 * One copy of each bundled document, handed out read after read so a reader's
 * memo on it holds: the bundle's own entry is never handed out, as the
 * adapter's by-name read never hands it out either.
 */
const BUNDLED_HITS = new WeakMap<AppBundleEntry, BundledRead<unknown>>();
function bundledHit(entry: AppBundleEntry): BundledRead<unknown> {
  let hit = BUNDLED_HITS.get(entry);
  if (!hit) {
    hit = Object.freeze({ state: 'hit' as const, value: structuredClone(entry.item) });
    BUNDLED_HITS.set(entry, hit);
  }
  return hit;
}

/** The bundle's view documents, one array per held answer (`composeObjects` keys on its identity). */
const BUNDLED_VIEWS = new WeakMap<AppBundleItems, BundledRead<unknown[]>>();
function bundledViews(items: AppBundleItems): BundledRead<unknown[]> {
  let hit = BUNDLED_VIEWS.get(items);
  if (!hit) {
    const views = Array.from(items.get('view')?.values() ?? [], (entry) => structuredClone(entry.item));
    hit = Object.freeze({ state: 'hit' as const, value: views });
    BUNDLED_VIEWS.set(items, hit);
  }
  return hit;
}

/**
 * objectstack#29552 — whether an app document's navigation reaches
 * `objectName`: an `object` entry naming it in the trees the server's bundle
 * walks (`appNavigationReach` in `@objectstack/rest`): top-level `navigation`,
 * each area's `navigation`, and `children` at any depth.
 */
function navigationReachesObject(app: unknown, objectName: string): boolean {
  const walk = (entries: unknown): boolean =>
    Array.isArray(entries) &&
    entries.some((entry) => {
      if (!entry || typeof entry !== 'object') return false;
      const e = entry as Record<string, unknown>;
      return (e.type === 'object' && e.objectName === objectName) || walk(e.children);
    });
  if (!app || typeof app !== 'object') return false;
  const a = app as Record<string, unknown>;
  return (
    walk(a.navigation) ||
    (Array.isArray(a.areas) && a.areas.some((area) => walk((area as Record<string, unknown> | null)?.navigation)))
  );
}

/**
 * objectstack#29552 — the names of the bundled objects with a `lookup` /
 * `master_detail` field whose `reference` names `objectName`, the reading of
 * "points at" the server's `inboundRelationObjects` and the record page's
 * `deriveRelatedLists` both make. One array per (bundle answer, object), so a
 * reader's memo on it holds.
 *
 * objectstack#40888 — plus each child the object's own `relatedLists` names
 * ({@link declaredPointerChildren}): the bundle cannot see a record pointer
 * pointing at this object, and a platform child (`sys_task`, `sys_note`) is
 * not in the bundle at all. Each is read by name.
 */
const BUNDLED_REFERENCING = new WeakMap<AppBundleItems, Map<string, BundledRead<readonly string[]>>>();
export function bundledReferencing(items: AppBundleItems, objectName: string): BundledRead<readonly string[]> {
  let byObject = BUNDLED_REFERENCING.get(items);
  if (!byObject) BUNDLED_REFERENCING.set(items, (byObject = new Map()));
  let hit = byObject.get(objectName);
  if (!hit) {
    const names: string[] = [];
    for (const [name, entry] of items.get('object') ?? []) {
      if (name === objectName) continue;
      const fields = (entry.item as { fields?: unknown } | null)?.fields;
      const defs: Array<{ type?: unknown; reference?: unknown } | null> = Array.isArray(fields)
        ? fields
        : fields && typeof fields === 'object'
          ? Object.values(fields)
          : [];
      if (defs.some((f) => (f?.type === 'lookup' || f?.type === 'master_detail') && f.reference === objectName)) {
        names.push(name);
      }
    }
    for (const child of declaredPointerChildren(items.get('object')?.get(objectName)?.item, objectName)) {
      if (!names.includes(child)) names.push(child);
    }
    hit = Object.freeze({ state: 'hit' as const, value: Object.freeze(names) });
    byObject.set(objectName, hit);
  }
  return hit;
}

/** What a reader that has no views to compose with yet holds. */
const NO_VIEWS: unknown[] = [];

/**
 * objectstack#42692 — the most objects outside the app bundle whose views are
 * asked object by object. Past it the `/meta/view` list is the cheaper read:
 * one request in place of one per object.
 */
const VIEWS_BY_OBJECT_LIMIT = 16;

/** One array per set of by-object view answers, so what is composed with it keeps its identity. */
const JOINED_VIEWS = new WeakMap<readonly unknown[][], unknown[]>();
function joinedViews(answers: readonly unknown[][]): unknown[] {
  let joined = JOINED_VIEWS.get(answers);
  if (!joined) JOINED_VIEWS.set(answers, (joined = answers.flat()));
  return joined;
}

/** One `hit` per answered list of names, so a reader's memo on it holds. */
const REFERENCING_HITS = new WeakMap<readonly string[], ReferencingRead>();
function referencingHit(names: readonly string[]): ReferencingRead {
  let hit = REFERENCING_HITS.get(names);
  if (!hit) REFERENCING_HITS.set(names, (hit = Object.freeze({ state: 'hit' as const, value: names, byServer: true as const })));
  return hit;
}

/** The same names in the same order. */
function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, i) => name === b[i]);
}

/** The names of a list's named items. */
function itemNames(items: readonly unknown[]): string[] {
  const names: string[] = [];
  for (const it of items) if (isNamedItem(it)) names.push(it.name);
  return names;
}

/** The object a view document belongs to, as `mergeViewsIntoObjects` reads it. */
function viewObjectName(view: any): string | undefined {
  if (isViewItem(view)) return view.object;
  const name = view?.name || view?.list?.data?.object;
  return typeof name === 'string' && name ? name : undefined;
}

/**
 * The bundle's views, plus the listed views of the objects the bundle does not
 * hold (objectstack#28645): an object the bundle holds always composes with the
 * bundle's views, so it does not change when the `/meta/view` list lands. One
 * array per (bundle views, list) pair, so `composeObjects` keeps its identity
 * across renders.
 */
const BUNDLED_WITH_LISTED = new WeakMap<unknown[], { listed: unknown[]; views: unknown[] }>();
function bundledWithListed(
  bundled: unknown[],
  bundledObjects: ReadonlyMap<string, unknown> | undefined,
  listed: unknown[],
): unknown[] {
  if (listed.length === 0) return bundled;
  const cached = BUNDLED_WITH_LISTED.get(bundled);
  if (cached && cached.listed === listed) return cached.views;
  const rest = listed.filter((view) => {
    const object = viewObjectName(view);
    return !!object && !bundledObjects?.has(object);
  });
  const views = rest.length > 0 ? [...bundled, ...rest] : bundled;
  BUNDLED_WITH_LISTED.set(bundled, { listed, views });
  return views;
}

function composeObjects(objs: unknown[], views: unknown[]): unknown[] {
  const cached = COMPOSED_OBJECTS.get(objs);
  if (cached && cached.views === views) return cached.composed;
  const merged = views.length ? keepComposed(objs, mergeViewsIntoObjects(objs, views), mergedFor(views)) : objs;
  const composed = keepSubformed(merged, attachInlineSubforms(merged));
  COMPOSED_OBJECTS.set(objs, { views, composed });
  return composed;
}

/**
 * objectstack#39929 — one composed object per unchanged definition, across
 * stored lists. {@link COMPOSED_OBJECTS} keeps the LIST's identity while its
 * stored arrays do not move; when one does (a package list landing beside the
 * definitions a route already drew from the app bundle, a lookup target
 * joining the scope), every object the composers touch would come back as a
 * new wrapper, so a drawn route's object changed identity for an unchanged
 * definition (AGENTS.md #10) and its readers re-derived from it. These keep
 * the wrapper an earlier composition made for the same inputs:
 *
 * - `mergeViewsIntoObjects`' wrapper depends on the object and the views
 *   array alone, so it is kept per (views array, object), both by identity;
 * - `attachInlineSubforms`' depends on the merged object and the subforms it
 *   derives from the other objects, so it is kept per merged object while
 *   those subforms serialise the same.
 */
const MERGED_BY_VIEWS = new WeakMap<unknown[], WeakMap<object, unknown>>();
function mergedFor(views: unknown[]): WeakMap<object, unknown> {
  let byObject = MERGED_BY_VIEWS.get(views);
  if (!byObject) {
    byObject = new WeakMap();
    MERGED_BY_VIEWS.set(views, byObject);
  }
  return byObject;
}

function keepComposed(objs: unknown[], merged: unknown[], kept: WeakMap<object, unknown>): unknown[] {
  if (merged === objs) return merged;
  return merged.map((out, i) => {
    const base = objs[i];
    if (out === base || !base || typeof base !== 'object') return out;
    const earlier = kept.get(base);
    if (earlier) return earlier;
    kept.set(base, out);
    return out;
  });
}

const SUBFORMED = new WeakMap<object, { subforms: string; composed: unknown }>();
function keepSubformed(merged: unknown[], composed: unknown[]): unknown[] {
  if (composed === merged) return composed;
  return composed.map((out, i) => {
    const base = merged[i];
    if (out === base || !base || typeof base !== 'object') return out;
    const subforms = JSON.stringify((out as { groupSubforms?: unknown }).groupSubforms ?? null);
    const earlier = SUBFORMED.get(base);
    if (earlier && earlier.subforms === subforms) return earlier.composed;
    SUBFORMED.set(base, { subforms, composed: out });
    return out;
  });
}

function emptyEntry(): TypeCacheEntry {
  return {
    status: 'idle',
    items: [],
    byName: new Map(),
    error: null,
    fetchedAt: 0,
    promise: null,
    answered: false,
  };
}

function loadFromSession(type: string): any[] | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(sessionKeyFor(type));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function saveToSession(type: string, items: any[], orgScope: string = activeOrgScope()): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(sessionKeyForOrg(type, orgScope), JSON.stringify(items));
  } catch {
    /* quota or serialization failure */
  }
}

/**
 * Delete the entry a type wrote while the active organization was still
 * unknown — see {@link NO_ORG_SCOPE} and objectui#5243.
 */
function removeNoOrgSeedEntry(type: string): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(sessionKeyForOrg(type, NO_ORG_SCOPE));
  } catch {
    /* storage unavailable */
  }
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The selector store (objectstack#37903)
// ---------------------------------------------------------------------------

/**
 * The key a change to the object scopes (`readObjectScope`) is recorded
 * under. No metadata type is named this, so a per-type reader of `object` is
 * not woken by a scope landing it does not read.
 */
const SCOPE_STORE_KEY = '#scope';
const SCOPE_KEYS: readonly string[] = [SCOPE_STORE_KEY];
const BUNDLE_KEYS: readonly string[] = [BUNDLE_STORE_KEY];
/** The key the aggregate load flags (`loading`, `error`) are recorded under. */
const STATUS_STORE_KEY = '#status';

/** The provider's {@link MetadataStore}, plus the two calls only the provider makes. */
interface ProviderStore extends MetadataStore {
  /** Record that `types` changed, or the whole store with none; woken at the next {@link flush}. */
  mark(types?: readonly string[]): void;
  /** Hand the store the value of this render, read by {@link MetadataStore.getValue}. */
  setValue(value: MetadataContextValue): void;
  /** After a commit: count what changed and wake the readers it concerns. */
  flush(): void;
}

interface StoreListener {
  listener: () => void;
  types: readonly string[] | undefined;
}

/**
 * One store per provider instance. Its state lives here, outside React's
 * memo caches (ui/AGENTS.md #10): the revisions, the pending changes and the
 * listeners. A change is only recorded by {@link ProviderStore.mark}; readers
 * are woken by {@link ProviderStore.flush}, after the provider's commit, so a
 * reader always selects from the value that commit rendered.
 */
function createProviderStore(): ProviderStore {
  let value: MetadataContextValue | null = null;
  let wholeStoreRevision = 0;
  const revisions = new Map<string, number>();
  let pendingWhole = false;
  const pending = new Set<string>();
  const listeners = new Set<StoreListener>();
  return {
    getValue() {
      if (value === null) throw new Error('MetadataProvider: the store is read before the provider rendered');
      return value;
    },
    subscribe(listener, types) {
      const entry: StoreListener = { listener, types: types ? [...types] : undefined };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    getRevision(type) {
      return wholeStoreRevision + (revisions.get(type) ?? 0);
    },
    mark(types) {
      if (!types) pendingWhole = true;
      else for (const type of types) pending.add(type);
    },
    setValue(next) {
      value = next;
    },
    flush() {
      if (!pendingWhole && pending.size === 0) return;
      const whole = pendingWhole;
      const changed = new Set(pending);
      pendingWhole = false;
      pending.clear();
      if (whole) wholeStoreRevision += 1;
      else for (const type of changed) revisions.set(type, (revisions.get(type) ?? 0) + 1);
      for (const entry of Array.from(listeners)) {
        if (!listeners.has(entry)) continue;
        if (whole || !entry.types || entry.types.some((type) => changed.has(type))) entry.listener();
      }
    },
  };
}

export function MetadataProvider({ children, adapter, ttlMs = DEFAULT_TTL_MS }: MetadataProviderProps) {
  const cacheRef = useRef<Map<string, TypeCacheEntry>>(new Map());
  const itemPromisesRef = useRef<Map<string, ItemPromiseMap>>(new Map());
  // objectui#12811 — the package-scoped object reads, keyed by package id,
  // and the names-only scope under NAMES_ONLY_SCOPE (objectui#12980), and
  // the batched names scope under NAMES_BATCH_SCOPE (objectstack#29444).
  const scopesRef = useRef<Map<ObjectScopeKey, ObjectScopeEntry>>(new Map());
  // objectstack#41809 — the presence read's names asked in this task, not
  // sent yet (`queueScopeNames`), and the answer each asked name waits for.
  const presenceQueueRef = useRef<{ entry: ObjectScopeEntry; names: string[]; sent: Promise<void> } | null>(null);
  const presenceReadsRef = useRef<Map<string, Promise<void>>>(new Map());
  // Types whose session entry this boot wrote under NO_ORG_SCOPE because the
  // active organization had not resolved yet (objectui#5243).
  const unscopedSeedTypesRef = useRef<Set<string>>(new Set<string>());
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;
  // objectstack#44285 — a layout effect: it runs before any page below reads.
  useLayoutEffect(() => sendMetadataThrough(adapter), [adapter]);

  // ADR-0037 Live Canvas: when the tree is in draft-preview mode, metadata
  // reads come from the REST `?preview=draft` overlay (pending ADR-0033
  // drafts win over active) instead of the adapter SDK. The MetadataClient
  // is used because the SDK's meta API doesn't carry the preview flag; same
  // endpoints, same authenticated fetch (Bearer token) as every other console
  // client — see `createConsoleMetadataClient`. Reads only — every write path
  // is unchanged.
  const previewDrafts = usePreviewDrafts();
  const previewClient = useMemo(() => {
    if (!previewDrafts) return null;
    return createConsoleMetadataClient({ previewDrafts: true });
  }, [previewDrafts]);
  const previewClientRef = useRef(previewClient);
  previewClientRef.current = previewClient;

  // ── objectui#13044 — one request per object document ─────────────────────
  //
  // `GET /meta/object/NAME` is also what the adapter's `getObjectSchema` reads,
  // and the record form, `useSettledSchema` and the field widgets read it
  // there, so one page open asked the server for the same document twice: once
  // here for the page's object scope, once there. The published by-name object
  // read therefore goes through `getObjectSchema`, and the two share its cache
  // entry, its in-flight request and its revalidating fetch (`cache:
  // 'no-cache'`), whichever asks first.
  //
  // What a reader of THIS context sees is unchanged. The answer is copied, so
  // it does not carry the adapter's per-column sortability projection (a
  // non-enumerable symbol on the adapter's copy) and nothing done to one copy
  // reaches the other; it is handed back in the `{ item }` envelope the
  // client's `getItem` answered, so `extractItem` below unwraps it exactly as
  // before. A 404 reaches the catch below as the transport's own error, which
  // `getObjectSchema` keeps as the cause of its `MetadataNotFoundError`, so an
  // absence is still told apart from a failure by the declared code.
  //
  // Every name read through the adapter is remembered, so a path below that
  // asks this context to read objects again also drops the adapter's entry for
  // each: otherwise the next read would be answered from that entry instead of
  // the server. The preview client's reads never touch the adapter.
  //
  // objectstack#29728 — any other failure reaches the catch as the transport's
  // own error too, which `getObjectSchema` keeps as the cause of the wrapper it
  // throws: the wrapper swaps the server's code for its own and stamps a status
  // on a request that got no answer, so only the cause can say whether, and
  // what, the server answered.
  const adapterObjectNamesRef = useRef<Set<string>>(new Set());
  const readObjectThroughAdapter = useCallback((name: string): Promise<unknown> => {
    adapterObjectNamesRef.current.add(name);
    return adapterRef.current.getObjectSchema(name).then(
      (schema: unknown) => ({ item: schema == null ? schema : cloneServedObject(schema) }),
      (err: unknown) => {
        throw err instanceof ObjectStackError ? (err.details?.originalError ?? err) : err;
      },
    );
  }, []);
  /** Drop the adapter's entry for `name`, or for every name read through it. */
  const dropAdapterObjectReads = useCallback((name?: string): void => {
    const names = name ? [name] : Array.from(adapterObjectNamesRef.current);
    for (const n of names) {
      adapterObjectNamesRef.current.delete(n);
      try { adapterRef.current?.invalidateCache?.(n); } catch { /* adapter mid-swap */ }
    }
  }, []);
  /**
   * An organization or session switch swaps the world every `/meta/*` request
   * resolves in. The adapter's own metadata cache is the one the provider now
   * reads objects through, so it is dropped whole (objectui#13044, ruling
   * 6268839381): one organization's documents, or a request in flight for one,
   * must not answer a read made in another.
   */
  const dropAdapterWorld = useCallback((): void => {
    adapterObjectNamesRef.current.clear();
    answeredBundleRef.current = null;
    pulsedBundleRef.current = null;
    pagesByObjectRef.current?.clear();
    viewsByObjectRef.current?.clear();
    referencingRef.current?.clear();
    try { adapterRef.current?.clearCache?.(); } catch { /* adapter mid-swap */ }
  }, []);
  /**
   * objectstack#35932 — the items of the last app bundle that answered in this
   * world. A refresh pulse drops the adapter's bundle, which then answers
   * `pending` until its reload lands; the scope's views keep answering from
   * these meanwhile (`viewsForObjects`), as a `/meta/view` list refetching in
   * place does. A world switch forgets them (`dropAdapterWorld`).
   */
  const answeredBundleRef = useRef<AppBundleItems | null>(null);
  /**
   * objectstack#43577 — {@link answeredBundleRef} as a refresh pulse found it,
   * until a bundle answers again: what a by-name read (`readBundledItem`) and
   * what points at an object (`readBundledReferencing`, objectstack#46501) keep
   * answering while the pulse's reload is on the wire. Set by the pulse alone,
   * so an app entered meanwhile without one is still waited for.
   */
  const pulsedBundleRef = useRef<AppBundleItems | null>(null);
  // objectstack#39929 — the bundle items a whole-type `object` invalidation found in hand.
  const staleBundleItemsRef = useRef<unknown>(null);

  const [version, setVersion] = useState(0);
  // objectstack#37903 — the store selector readers subscribe to. It records
  // which types each bump changed and wakes their readers after the commit.
  const storeRef = useRef<ProviderStore | null>(null);
  if (storeRef.current === null) storeRef.current = createProviderStore();
  const store = storeRef.current;
  // Defer state bumps so they never occur synchronously during a consumer's
  // render phase. `ensureType` may be invoked from inside `useMemo` getters
  // (e.g. when a list-page renders and triggers a lazy fetch), and React
  // forbids cross-component setState during render. queueMicrotask schedules
  // the update after the current render has committed.
  //
  // `types` names what changed, for the store's per-type readers; a bump that
  // names nothing (or is handed a promise's value) changed the whole store.
  const bump = useCallback((types?: readonly string[]) => {
    store.mark(Array.isArray(types) ? types : undefined);
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(() => setVersion(v => v + 1));
    } else {
      Promise.resolve().then(() => setVersion(v => v + 1));
    }
  }, [store]);

  // objectstack#44083 — a definition held before the session's answer about the
  // organization's companies landed, or read under another organization's
  // answer, follows the answer in place. Nothing is asked again.
  useEffect(() => subscribeSeveralCompanies(() => {
    const entry = cacheRef.current.get('object');
    for (const item of [...(entry?.items ?? []), ...(entry?.byName.values() ?? [])]) applyOwningCompanyOffer(item);
    for (const scope of scopesRef.current.values()) for (const item of scope.items) applyOwningCompanyOffer(item);
    bump(['object']);
  }), [bump]);

  // ── objectstack#42692 — reads about one object ───────────────────────────
  //
  // An object outside the app bundle (another app's, a platform one such as
  // `sys_approval_request`) has its pages, its views and the objects that point
  // at it asked for by that object, in place of the whole list of each. Never
  // under the draft preview, whose client answers the draft world by list. A
  // read that cannot be made or fails leaves its reader on the whole list.
  const pagesByObjectRef = useRef<KeyedReads<any[]> | null>(null);
  const viewsByObjectRef = useRef<KeyedReads<unknown[]> | null>(null);
  const referencingRef = useRef<KeyedReads<readonly string[]> | null>(null);
  pagesByObjectRef.current ??= new KeyedReads<any[]>(() => bump(['page']));
  viewsByObjectRef.current ??= new KeyedReads<unknown[]>(() => bump(['view', SCOPE_STORE_KEY]));
  referencingRef.current ??= new KeyedReads<readonly string[]>(() => bump([BUNDLE_STORE_KEY, SCOPE_STORE_KEY]), sameNames);
  const pagesByObject = pagesByObjectRef.current;
  const viewsByObject = viewsByObjectRef.current;
  const referencing = referencingRef.current;
  /** Another world (an organization, a session, the draft preview): none of the answers above belong to it. */
  const dropReadsByObject = useCallback((): void => {
    pagesByObject.clear();
    viewsByObject.clear();
    referencing.clear();
  }, [pagesByObject, viewsByObject, referencing]);
  /** The adapter's read of one object's pages or views, or `null` when it cannot be made. */
  const itemsOfObjectReader = useCallback((type: 'page' | 'view') => {
    if (previewClientRef.current) return null;
    const host = adapterRef.current as Partial<Pick<ObjectStackAdapter, 'readItemsOfObject'>> | undefined;
    if (typeof host?.readItemsOfObject !== 'function') return null;
    return (objectName: string) =>
      (adapterRef.current as Pick<ObjectStackAdapter, 'readItemsOfObject'>).readItemsOfObject(type, objectName);
  }, []);

  // ── objectstack#28645 — the app bundle, read in render ───────────────────
  //
  // `AppContent` enters the app the URL names from an effect, and a parent's
  // effects run after its children's, so a reader rendering in the same
  // commit can find no app entered yet. That is not an answer: the read stays
  // pending, and this provider's own effect (below, after every descendant's)
  // looks again — an app entered by then is waited for, none means no bundle
  // will answer, and the readers read their lists.
  const bundleNoneAskedRef = useRef(false);
  const bundleNoneFinalRef = useRef(false);
  const watchedBundleLoadsRef = useRef(new WeakSet<Promise<unknown>>());
  const peekBundle = useCallback((): AppBundlePeek | null => {
    // Draft preview reads its own world; the bundle is the published one.
    if (previewClientRef.current) return null;
    const host = adapterRef.current as Partial<Pick<ObjectStackAdapter, 'peekAppBundle'>> | undefined;
    if (typeof host?.peekAppBundle !== 'function') return null;
    let peek: AppBundlePeek;
    try {
      peek = host.peekAppBundle();
    } catch {
      return null;
    }
    if (peek.status === 'none') {
      if (bundleNoneFinalRef.current) return null;
      bundleNoneAskedRef.current = true;
      return peek;
    }
    // A load on the wire re-renders the readers when it lands, once per load.
    if (peek.settled && !watchedBundleLoadsRef.current.has(peek.settled)) {
      watchedBundleLoadsRef.current.add(peek.settled);
      const landed = () => bump(BUNDLE_KEYS);
      void peek.settled.then(landed, landed);
    }
    if (peek.status === 'ready') {
      answeredBundleRef.current = peek.items;
      pulsedBundleRef.current = null;
    }
    return peek;
  }, [bump]);
  useEffect(() => {
    if (!bundleNoneAskedRef.current) return;
    bundleNoneAskedRef.current = false;
    const peek = peekBundle();
    if (peek && peek.status !== 'none') return;
    // `peekBundle` re-marked the ask; none is now the answer.
    bundleNoneAskedRef.current = false;
    bundleNoneFinalRef.current = true;
    bump(BUNDLE_KEYS);
  });
  const readBundledItem = useCallback(
    (type: string, name: string, ownerPackageId?: unknown): BundledRead<any> => {
      const peek = peekBundle();
      if (!peek) return BUNDLE_MISS;
      // objectstack#43577 — a bundle reloading after a refresh pulse still
      // answers an item it last answered, as `viewsForObjects` does, so the
      // pulse never sends a drawn dashboard or page back to its skeleton: that
      // remounts it, and drops what its editor holds (the selected card, the
      // dataset about to be picked for it). An item those items lack is read
      // from its type's list when that is in hand, which refetches in place
      // too; otherwise it waits for the reload.
      const listed = cacheRef.current.get(type);
      const listInHand = listed?.status === 'ready' || (listed?.status === 'loading' && listed.answered);
      const reloading = peek.status !== 'ready' && !(pulsedBundleRef.current && listInHand);
      const items = peek.status === 'ready' ? peek.items : pulsedBundleRef.current;
      const entry = items?.get(type)?.get(name);
      const hit = entry ? bundledHit(entry) : BUNDLE_MISS;
      const answers =
        hit.state === 'hit' &&
        (!ownerPackageId || (hit as { value?: { _packageId?: unknown } }).value?._packageId === ownerPackageId);
      if (answers) return hit;
      return reloading ? BUNDLE_PENDING : BUNDLE_MISS;
    },
    [peekBundle],
  );
  const readBundledViews = useCallback(
    (objectNames: readonly string[]): BundledRead<unknown[]> => {
      const peek = peekBundle();
      if (!peek) return BUNDLE_MISS;
      if (peek.status !== 'ready') return BUNDLE_PENDING;
      const bundledObjects = peek.items.get('object');
      for (const name of objectNames) if (!bundledObjects?.has(name)) return BUNDLE_MISS;
      return bundledViews(peek.items);
    },
    [peekBundle],
  );
  // objectstack#29552 — `objectsReferencing` asked for an app whose bundle is
  // not the one held, and the apps a held bundle answered without.
  const bundleAppAskedRef = useRef<string | null>(null);
  const bundleAppMissRef = useRef(new Set<string>());
  useEffect(() => {
    const asked = bundleAppAskedRef.current;
    if (!asked) return;
    bundleAppAskedRef.current = null;
    const peek = peekBundle();
    // No bundle at all: the readers' next read misses on its own.
    if (!peek) {
      bump(BUNDLE_KEYS);
      return;
    }
    // Not entered yet (the effect above settles that), or a load on the wire,
    // which re-renders the readers when it lands.
    if (peek.status !== 'ready' || peek.settled) return;
    if (!peek.items.get('app')?.has(asked)) bundleAppMissRef.current.add(asked);
    bump(BUNDLE_KEYS);
  });
  const readBundledReferencing = useCallback(
    (appName: string | undefined, objectName: string): BundledRead<readonly string[]> => {
      const peek = appName ? peekBundle() : null;
      if (!peek || !appName) return BUNDLE_MISS;
      // objectstack#46501 — a bundle reloading after a refresh pulse still
      // answers what it last answered, as `readBundledItem` does, so the pulse
      // never sends a drawn record back to its skeleton: that remounts it, and
      // drops what was typed there and not saved.
      const items = peek.status === 'ready' ? peek.items : pulsedBundleRef.current;
      if (!items) return BUNDLE_PENDING;
      const app = items.get('app')?.get(appName);
      if (!app) {
        // The bundle held is not `appName`'s: it is entered from an effect of
        // this same commit, so the read stays pending, and this provider's
        // effect below looks again once it is. Only a bundle that has answered
        // without the app, with nothing on the wire, is the answer: none.
        if (bundleAppMissRef.current.has(appName)) return BUNDLE_MISS;
        bundleAppAskedRef.current = appName;
        return BUNDLE_PENDING;
      }
      if (!navigationReachesObject(app.item, objectName) || !items.get('object')?.has(objectName)) {
        return BUNDLE_MISS;
      }
      return bundledReferencing(items, objectName);
    },
    [peekBundle],
  );

  // Entering/leaving preview swaps the entire metadata source — the published
  // and draft-overlaid worlds must never mix in one cache. Drop everything and
  // let consumers refetch through the new source.
  //
  // ⚠️ Deliberately skipped on MOUNT (objectui#4042). Consumers read metadata
  // during the FIRST render — a reader of `objects` (as `useActionModal` was
  // until objectui#12811) kicks
  // `ensureType('object')` and `ensureType('view')` from a render-phase getter,
  // before any effect has run. Clearing unconditionally in this mount effect
  // threw those two entries away while their requests were still in flight, so
  // the very next render found them `idle` again and refetched BOTH. That is
  // the "same round, `meta/object` / `meta/view` each fired twice" the card
  // reported — and it is not an unauthenticated-only artefact: it doubled the
  // two requests on every mount, signed in as well. There is nothing to drop on
  // mount anyway (the cache is per-provider-instance and starts empty), so the
  // clear only ever had meaning on a LATER `previewDrafts` change.
  const previewModeMounted = useRef(false);
  useEffect(() => {
    if (!previewModeMounted.current) {
      previewModeMounted.current = true;
      return;
    }
    cacheRef.current.clear();
    itemPromisesRef.current.clear();
    scopesRef.current.clear();
    dropReadsByObject();
    dropAdapterObjectReads();
    bump();
  }, [previewDrafts, bump, dropAdapterObjectReads, dropReadsByObject]);

  const getEntry = useCallback((type: string): TypeCacheEntry => {
    let entry = cacheRef.current.get(type);
    if (!entry) {
      entry = emptyEntry();
      cacheRef.current.set(type, entry);
    }
    return entry;
  }, []);

  const ensureOwnType = useCallback(
    (type: string): Promise<any[]> => {
      const entry = getEntry(type);

      if (entry.promise) return entry.promise;

      if (entry.status === 'ready' && Date.now() - entry.fetchedAt < ttlMs) {
        debug(`cache hit (fresh) type=${type} items=${entry.items.length}`);
        return Promise.resolve(entry.items);
      }

      // Just failed — see ERROR_RETRY_COOLDOWN_MS. `refresh()`/`invalidate()`
      // zero `fetchedAt` / reset the status, so explicit retries fall straight
      // through this.
      if (entry.status === 'error' && Date.now() - entry.fetchedAt < ERROR_RETRY_COOLDOWN_MS) {
        debug(`cache hit (recent failure) type=${type}`);
        return Promise.resolve(entry.items);
      }

      const started = Date.now();
      entry.status = 'loading';
      entry.error = null;
      // Preview mode reads the draft-overlaid world (`?preview=draft`);
      // normal mode reads the adapter SDK as before.
      const preview = previewClientRef.current;
      const fetchItems: Promise<unknown> = preview
        ? preview.list(type)
        : adapterRef.current.getClient().meta.getItems(type);
      const promise = fetchItems
        .then((res: unknown) => {
          const items = extractItems(res);
          // Fold a legacy `reference_to` / `referenceTo` onto `reference` on
          // object field defs at ingestion (the store-side choke point,
          // mirroring the adapter's getObjectSchema pass), so
          // `useMetadata().objects` consumers read `reference` alone
          // (objectui#11070 round 4), and stamp the switched-off actions
          // (objectstack#27504) — `ingestObjectList`. Idempotent, in place.
          if (type === 'object') ingestObjectList(items, res);
          entry.items = items;
          entry.status = 'ready';
          entry.answered = true;
          entry.error = null;
          entry.fetchedAt = Date.now();
          entry.promise = null;
          entry.byName.clear();
          for (const it of items) {
            if (isNamedItem(it)) {
              entry.byName.set(it.name, it);
            }
          }
          // Never let the draft-overlaid world poison the published session
          // cache — preview is ephemeral by design.
          if (type === 'app' && !preview) {
            const orgScope = activeOrgScope();
            saveToSession(type, items, orgScope);
            // objectui#5243 — remember that THIS boot wrote the entry before
            // the active organization was known, so the org-resolution effect
            // below can move it onto the key the next boot will look under.
            // Recorded per write (not per mount) because it is the write that
            // either did or did not know its scope; a later write that DOES
            // know it retires the note.
            if (orgScope === NO_ORG_SCOPE) {
              unscopedSeedTypesRef.current.add(type);
            } else {
              unscopedSeedTypesRef.current.delete(type);
            }
          }
          debug(`fetched type=${type} items=${items.length} in ${Date.now() - started}ms`);
          bump([type]);
          return items;
        })
        .catch((err: unknown) => {
          const error = err instanceof Error ? err : new Error(String(err));
          entry.status = 'error';
          entry.answered = true;
          entry.error = error;
          entry.promise = null;
          // Stamped on failure too, so ERROR_RETRY_COOLDOWN_MS has a clock to
          // measure from. `refresh()` zeroes it, which is what makes an
          // explicit retry immediate.
          entry.fetchedAt = Date.now();
          debug(`fetch failed type=${type}`, error);
          bump([type]);
          return [] as any[];
        });

      entry.promise = promise;
      // No synchronous bump here: the only externally-visible state change at
      // this point is `status: 'loading'`, which no consumer reads. Bumping
      // from inside a render-phase getter (see useMemo below) would trigger
      // React's "Cannot update a component while rendering" warning.
      return promise;
    },
    [bump, getEntry, ttlMs],
  );

  // The whole object registry is composed with the whole `/meta/view` list, so
  // the two are read together and the registry answers once both have: with
  // `view` no longer read at mount (objectstack#28645), a reader of `objects`
  // never sees a registry whose views are still on the wire.
  const ensureType = useCallback(
    (type: string): Promise<any[]> => {
      if (type !== 'object') return ensureOwnType(type);
      return Promise.all([ensureOwnType('object'), ensureOwnType('view')]).then(([items]) => items);
    },
    [ensureOwnType],
  );

  const readItem = useCallback(
    (type: string, name: string): Promise<ItemRead> => {
      const entry = getEntry(type);

      if (entry.byName.has(name)) {
        debug(`item cache hit type=${type} name=${name}`);
        return Promise.resolve({ item: entry.byName.get(name) ?? null, failed: false });
      }

      let pending = itemPromisesRef.current.get(type);
      if (!pending) {
        pending = new Map();
        itemPromisesRef.current.set(type, pending);
      }
      const existing = pending.get(name);
      if (existing) return existing;

      const started = Date.now();
      const preview = previewClientRef.current;
      // objectstack#41809 — an object the presence read (the batched names
      // scope) answered served is answered with the definition it carried,
      // and one that read is still asking waits for it, rather than being read
      // by name (objectstack#35306: the list door serves it through the same
      // gate, mask and translation; the by-name envelope's extras ride the
      // adapter's own copy, which `cloneServedObject` drops here anyway). So a
      // lookup cell reading its target here (`getItem`) costs no request of
      // its own. A name that read left out, absent or refused, is read by name.
      const presence = type === 'object' && !preview ? scopesRef.current.get(NAMES_BATCH_SCOPE) : undefined;
      const presenceState = presence?.names.get(name);
      const fetchItem: Promise<unknown> = preview
        ? preview.get(type, name)
        : presence && (presenceState === 'answered' || presenceState === 'pending')
          ? Promise.resolve(presenceState === 'pending' ? presenceReadsRef.current.get(name) : undefined).then(() => {
              const served = presence.names.get(name) === 'answered' ? presence.items.find((it: any) => it?.name === name) : undefined;
              return served ? { item: served } : readObjectThroughAdapter(name);
            })
          : type === 'object'
            ? readObjectThroughAdapter(name)
            : adapterRef.current.getClient().meta.getItem(type, name);
      const promise = fetchItem
        .then((res: unknown) => {
          const item = extractItem(res);
          // objectui#7650 — the BY-NAME serve path needs the same
          // canonicalization the LIST path applies in `ensureType` above.
          //
          // `extractItem` only unwraps the `{ item }` envelope; it normalizes
          // nothing. So an object def fetched by name reached readers carrying
          // whichever single spelling its producer stored, while the very same
          // def arriving through `ensureType` carried both. Which one a reader
          // got depended on cache order, not on the document — a cold
          // `useMetadataItem('object', name)` took this path, a warm one hit
          // the list-populated `byName` entry above and saw the stamped def.
          //
          // This is a serve path, not an ingestion path in miniature: the
          // published `useMetadataItem` hook is exported from
          // `@object-ui/app-shell`, so the raw def reaches out-of-repo
          // consumers too. Idempotent and in place, so a def the list pass
          // already stamped is untouched.
          if (type === 'object' && item) applyOwningCompanyOffer(normalizeSchemaReferenceKeys(item));
          if (item) entry.byName.set(name, item);
          debug(`fetched item type=${type} name=${name} in ${Date.now() - started}ms`);
          pending!.delete(name);
          return { item, failed: false };
        })
        .catch((err: unknown) => {
          pending!.delete(name);
          debug(`fetch item failed type=${type} name=${name}`, err);
          return itemReadFailure(err);
        });

      pending.set(name, promise);
      return promise;
    },
    [getEntry, readObjectThroughAdapter],
  );

  // [ADR-0150 D5] The read that names the package holding the item
  // (`?package=`, the exact qualifier): the item that package holds, or the
  // door's refusal naming the holders. A bare name two enabled packages hold
  // answers `409 RESOURCE_CONFLICT`, so a reader that holds the package (a
  // nav item of a packaged app) reads it this way. Not cached: `byName` holds
  // the BARE name's answer, and a package's item stored there would answer
  // every bare reader of the name with that one package's item.
  const readPackagedItem = useCallback(
    (type: string, name: string, packageId: string): Promise<ItemRead> => {
      const preview = previewClientRef.current;
      const fetchItem: Promise<unknown> = preview
        ? preview.get(type, name, { packageId })
        : adapterRef.current.getClient().meta.getItem(type, name, { packageId });
      return fetchItem.then(
        (res: unknown) => {
          const item = extractItem(res);
          // The by-name serve path's object canonicalization (objectui#7650), as above.
          if (type === 'object' && item) applyOwningCompanyOffer(normalizeSchemaReferenceKeys(item));
          debug(`fetched item type=${type} name=${name} package=${packageId}`);
          return { item, failed: false };
        },
        (err: unknown) => {
          debug(`fetch item failed type=${type} name=${name} package=${packageId}`, err);
          return itemReadFailure(err);
        },
      );
    },
    [],
  );

  // The published read: `null` for "none came back", whichever way.
  const getItem = useCallback(
    (type: string, name: string, options?: MetadataItemReadOptions): Promise<any | null> =>
      (options?.packageId ? readPackagedItem(type, name, options.packageId) : readItem(type, name)).then(
        (read) => read.item,
      ),
    [readItem, readPackagedItem],
  );

  // ── objectui#12811 — package-scoped object reads ─────────────────────────
  //
  // The list goes through the same ingestion as the whole list
  // (`normalizeSchemaReferenceKeys` here, `composeObjects` on read), and a
  // by-name extra through `getItem`, which applies the same normalization. So
  // a scoped definition is shaped exactly like the same object in `objects`.
  // A landing for an entry that was dropped meanwhile (an invalidation, an
  // organization switch) is discarded: the entry it would write to is gone.
  const fetchScopeList = useCallback(
    (packageId: string, entry: ObjectScopeEntry): Promise<void> => {
      entry.status = 'loading';
      const preview = previewClientRef.current;
      const fetchItems: Promise<unknown> = preview
        ? preview.list('object', { packageId })
        : adapterRef.current.getClient().meta.getItems('object', { packageId });
      return fetchItems
        .then((res: unknown) => {
          if (scopesRef.current.get(packageId) !== entry) return;
          const listedItems = extractItems(res);
          ingestObjectList(listedItems, res);
          // objectstack#39929 — on the list's first answer, an object already
          // answered from the app bundle (`readObjectScope`) keeps the
          // definition it was answered with: a route may have drawn it, and a
          // new copy of an unchanged definition would hand its readers a new
          // object (AGENTS.md #10) and its grid a second first-page read. A
          // refetch (`answered` already) replaces them, as before.
          const inHand = entry.answered ? undefined : new Map(entry.items.map((it: any) => [it?.name, it]));
          const items = inHand ? listedItems.map((it: any) => inHand.get(it?.name) ?? it) : listedItems;
          const listed = new Set(items.map((it: any) => it?.name));
          // The by-name extras stay until their own answer replaces them.
          const extras = entry.items.filter((it: any) => !listed.has(it?.name) && entry.names.has(it?.name));
          entry.items = [...items, ...extras];
          entry.status = 'ready';
          entry.answered = true;
          debug(`fetched object scope package=${packageId} items=${items.length}`);
          bump(SCOPE_KEYS);
        })
        .catch((err: unknown) => {
          if (scopesRef.current.get(packageId) !== entry) return;
          entry.status = 'error';
          entry.answered = true;
          debug(`fetch failed object scope package=${packageId}`, err);
          bump(SCOPE_KEYS);
        });
    },
    [bump],
  );

  const fetchScopeName = useCallback(
    (packageId: ObjectScopeKey, entry: ObjectScopeEntry, name: string): Promise<void> => {
      entry.names.set(name, 'pending');
      return readItem('object', name).then(({ item, failed, refusal, answer }) => {
        if (scopesRef.current.get(packageId) !== entry) return;
        // objectui#13009 — a read that obtained no answer records no answer:
        // the name is not missing (so the scope stays unsettled and
        // `useObjectPresence` reads `unknown`, never `absent`).
        //
        // objectui#13052 — it records the failure instead, once, so a route
        // waiting on the name can stop waiting and say so. A failed name is
        // not asked again by the re-render this bump causes (`readObjectScope`
        // skips it), so there is no retry loop paced by the failures
        // themselves; `invalidate`, `refresh` and a scope refetch ask it again.
        if (failed) {
          entry.names.set(name, 'failed');
          // objectstack#29728 — and what the server said, when one answered.
          if (answer) entry.answers = { ...entry.answers, [name]: answer };
          else if (name in entry.answers) entry.answers = withoutName(entry.answers, name);
          bump(SCOPE_KEYS);
          return;
        }
        entry.names.set(name, 'answered');
        if (name in entry.answers) entry.answers = withoutName(entry.answers, name);
        const rest = entry.items.filter((it: any) => it?.name !== name);
        if (item) {
          entry.items = [...rest, item];
          if (entry.missing.includes(name)) entry.missing = entry.missing.filter(n => n !== name);
        } else {
          if (rest.length !== entry.items.length) entry.items = rest;
          if (!entry.missing.includes(name)) entry.missing = [...entry.missing, name];
        }
        if (refusal ? entry.refused[name] !== refusal : name in entry.refused) {
          entry.refused = refusal ? { ...entry.refused, [name]: refusal } : withoutName(entry.refused, name);
        }
        bump(SCOPE_KEYS);
      });
    },
    [bump, readItem],
  );

  // objectstack#29444 — the batched names scope's read: `names` in ONE
  // `GET /meta/object?names=a,b,c` (`meta.getItems`, ruling A of
  // objectstack#29236). The list door answers each name through the same
  // per-caller gate, object mask and translation as the by-name read, and
  // leaves out an object of a disabled package as that read refuses it.
  //
  //  - A name the answer holds is answered with its definition.
  //  - A name the answer leaves out is answered MISSING, as a by-name 404 is:
  //    the door answers an unknown name by its absence, never a 404.
  //  - A read that obtained no answer fails EVERY name it asked, as a failed
  //    by-name read fails its one (objectui#13009, objectui#13052): no name is
  //    recorded missing, and none is asked again until `invalidate`,
  //    `refresh` or an organization switch.
  //
  // Only the asked names are read out of the answer, so an item the request
  // did not name never lands in the scope.
  const fetchScopeNames = useCallback(
    (entry: ObjectScopeEntry, names: readonly string[]): Promise<void> => {
      for (const name of names) entry.names.set(name, 'pending');
      return adapterRef.current
        .getClient()
        .meta.getItems('object', { names })
        .then(
          (res: unknown) => {
            if (scopesRef.current.get(NAMES_BATCH_SCOPE) !== entry) return;
            const asked = new Set(names);
            const items = extractItems(res).filter((it: any) => asked.has(it?.name));
            ingestObjectList(items, res);
            const served = new Set(items.map((it: any) => it.name as string));
            entry.items = [...entry.items.filter((it: any) => !asked.has(it?.name)), ...items];
            const missing = entry.missing.filter((name) => !asked.has(name));
            for (const name of names) {
              entry.names.set(name, 'answered');
              if (!served.has(name)) missing.push(name);
            }
            entry.missing = missing;
            const answers = { ...entry.answers };
            for (const name of names) delete answers[name];
            entry.answers = answers;
            debug(`fetched object names scope names=${names.length} items=${items.length}`);
            bump(SCOPE_KEYS);
          },
          (err: unknown) => {
            if (scopesRef.current.get(NAMES_BATCH_SCOPE) !== entry) return;
            debug(`fetch failed object names scope names=${names.length}`, err);
            const answer = failedReadAnswer(err);
            const answers = { ...entry.answers };
            for (const name of names) {
              entry.names.set(name, 'failed');
              if (answer) answers[name] = answer;
              else delete answers[name];
            }
            entry.answers = answers;
            bump(SCOPE_KEYS);
          },
        );
    },
    [bump],
  );

  // objectstack#41809 — the names the presence read is asked in one task (the
  // sidebar's capability gate, the account menu, a route's lookup targets,
  // all rendering on the same landing) leave in ONE `?names=` request: each
  // is pending at once, so no reader asks it twice, and the request goes out
  // once the task that asked them is done.
  const queueScopeNames = useCallback(
    (entry: ObjectScopeEntry, names: readonly string[]): void => {
      for (const name of names) entry.names.set(name, 'pending');
      let queued = presenceQueueRef.current;
      if (!queued || queued.entry !== entry) {
        const next = { entry, names: [] as string[], sent: Promise.resolve() };
        next.sent = Promise.resolve().then(() => {
          if (presenceQueueRef.current === next) presenceQueueRef.current = null;
          if (scopesRef.current.get(NAMES_BATCH_SCOPE) === entry) return fetchScopeNames(entry, next.names);
        });
        presenceQueueRef.current = queued = next;
      }
      queued.names.push(...names);
      for (const name of names) presenceReadsRef.current.set(name, queued.sent);
    },
    [fetchScopeNames],
  );

  // objectstack#42692 — the names of the objects that point at `objectName`,
  // asked of the server's reference read, then of ONE `?names=` read that
  // carries their definitions. The second read does two things the first
  // cannot: it leaves out an object this caller may not read, and it answers in
  // the object list's order, which is the order a record page draws its related
  // lists in. Its definitions join the presence scope, so the route that asks
  // these names next sends nothing for them.
  const fetchReferencing = useCallback(async (objectName: string): Promise<readonly string[]> => {
    const { meta } = adapterRef.current.getClient();
    const names = objectsNamedByReferences(await meta.getReferences('object', objectName), objectName);
    if (!names) throw new Error(`The references of object '${objectName}' answered no list.`);
    if (names.length === 0) return Object.freeze([]);
    let presence = scopesRef.current.get(NAMES_BATCH_SCOPE);
    if (!presence) {
      presence = { status: 'ready', items: [], answered: true, names: new Map(), missing: [], refused: NO_REFUSALS, answers: NO_ANSWERS };
      scopesRef.current.set(NAMES_BATCH_SCOPE, presence);
    }
    const res: unknown = await meta.getItems('object', { names });
    const asked = new Set(names);
    const items = extractItems(res).filter((it: any) => asked.has(it?.name));
    ingestObjectList(items, res);
    // Dropped meanwhile (an invalidation, another organization): the answer is
    // no longer this world's, and `KeyedReads` drops the names the same way.
    if (scopesRef.current.get(NAMES_BATCH_SCOPE) === presence) {
      const held = presence;
      const fresh = items.filter((it: any) => held.names.get(it.name) !== 'answered');
      for (const it of fresh) held.names.set(it.name, 'answered');
      if (fresh.length > 0) {
        const landed = new Set(fresh.map((it: any) => it.name));
        held.items = [...held.items.filter((it: any) => !landed.has(it?.name)), ...fresh];
        held.missing = held.missing.filter((name) => !landed.has(name));
      }
    }
    // objectstack#46501 — asked again, the answer may name an object that
    // began to point here (a publish added it). A drawn record waits for the
    // views of every object it lists, so that object's are read before it is
    // named, the way `viewsForObjects` reads them: by the object, else the
    // `/meta/view` list. The record keeps the answer it has until then. A read
    // that fails holds nothing back, and one dropped meanwhile (another
    // organization, an invalidation) is not made up for by the list.
    const before = referencing.peek(objectName);
    const added = before?.state === 'ready'
      ? items.map((it: any) => it.name as string).filter((name) => !before.value.includes(name))
      : [];
    if (before?.state === 'ready' && added.length > 0) {
      const listed = getEntry('view');
      const readViewsOf = listed.status === 'idle' && before.value.length + added.length < VIEWS_BY_OBJECT_LIMIT ? itemsOfObjectReader('view') : null;
      if (readViewsOf) for (const name of added) viewsByObject.read(name, () => readViewsOf(name));
      await Promise.all(added.map((name) => viewsByObject.atRest(name)));
      const wantsList = (name: string) => {
        const views = viewsByObject.peek(name);
        return views ? views.state === 'failed' : !readViewsOf;
      };
      if (!typeAnswered(listed) && added.some(wantsList)) await ensureType('view');
    }
    return Object.freeze(items.map((it: any) => it.name as string));
  }, [ensureType, getEntry, itemsOfObjectReader, referencing, viewsByObject]);

  /** See `BundledReads.objectsReferencing`: the app bundle's answer, else the server's. */
  const readObjectsReferencing = useCallback(
    (appName: string | undefined, objectName: string): ReferencingRead => {
      const bundled = readBundledReferencing(appName, objectName);
      if (bundled.state !== 'miss' || previewClientRef.current) return bundled;
      if (!referencing.peek(objectName)) {
        // The whole list in hand, or on the wire for another reader, says it too.
        const whole = getEntry('object').status;
        if (whole === 'ready' || whole === 'loading') return BUNDLE_MISS;
        // Not asked yet while the bundle reloads after a refresh pulse: the
        // new one may say it, so it is waited for (`peekBundle`, read above).
        if (appName && pulsedBundleRef.current) return BUNDLE_PENDING;
        const client = (adapterRef.current as Partial<ObjectStackAdapter> | undefined)?.getClient?.();
        if (typeof client?.meta?.getReferences !== 'function') return BUNDLE_MISS;
      }
      const read = referencing.read(objectName, () => fetchReferencing(objectName));
      if (read.state === 'failed') return BUNDLE_MISS;
      return read.state === 'pending' ? BUNDLE_PENDING : referencingHit(read.value);
    },
    [fetchReferencing, getEntry, readBundledReferencing, referencing],
  );

  /** Refetch every scope in place: the items stay until the answers replace them. */
  const refreshScopes = useCallback((): Promise<void>[] => {
    // `getItem` answers from the `object` entry's by-name cache; a refresh
    // must ask the server again.
    getEntry('object').byName.clear();
    itemPromisesRef.current.get('object')?.clear();
    dropAdapterObjectReads();
    const pending: Promise<void>[] = [];
    for (const [packageId, entry] of scopesRef.current) {
      if (entry.status === 'idle') continue;
      if (packageId === NAMES_BATCH_SCOPE) {
        // objectstack#29444 — its names are asked again in one request, as they were asked.
        const names = Array.from(entry.names.keys());
        if (names.length > 0) pending.push(fetchScopeNames(entry, names));
        continue;
      }
      if (packageId !== NAMES_ONLY_SCOPE) pending.push(fetchScopeList(packageId, entry));
      for (const name of Array.from(entry.names.keys())) pending.push(fetchScopeName(packageId, entry, name));
    }
    return pending;
  }, [dropAdapterObjectReads, fetchScopeList, fetchScopeName, fetchScopeNames, getEntry]);

  const refresh = useCallback(
    async (type?: string): Promise<void> => {
      if (type) {
        const entry = getEntry(type);
        entry.fetchedAt = 0;
        entry.byName.clear();
        const scoped = type === 'object' ? refreshScopes() : [];
        // objectstack#42692 — the reads by object are asked again in place too.
        const byObject =
          type === 'object' ? referencing.refetch()
            : type === 'page' ? pagesByObject.refetch()
              : type === 'view' ? viewsByObject.refetch() : [];
        await Promise.all([ensureType(type), ...scoped, ...byObject]);
        return;
      }
      const types = Array.from(cacheRef.current.keys()).filter(
        t => cacheRef.current.get(t)!.status !== 'idle',
      );
      const scoped = refreshScopes();
      await Promise.all([
        ...types.map(t => {
          const entry = cacheRef.current.get(t)!;
          entry.fetchedAt = 0;
          entry.byName.clear();
          return ensureType(t);
        }),
        ...scoped,
        ...referencing.refetch(),
        ...pagesByObject.refetch(),
        ...viewsByObject.refetch(),
      ]);
    },
    [ensureType, getEntry, pagesByObject, referencing, refreshScopes, viewsByObject],
  );

  const invalidate = useCallback(
    (type: string, name?: string): void => {
      // objectstack#42692 — a page or a view names its object in its document,
      // not in this call, so every read by object of that type is dropped. What
      // points at an object may move with any object's fields: a named object
      // asks those again in place, a whole invalidation drops them.
      const byObject = type === 'page' ? pagesByObject : type === 'view' ? viewsByObject : null;
      if (byObject) {
        byObject.clear();
        if (!cacheRef.current.get(type)) bump([type, SCOPE_STORE_KEY]);
      } else if (type === 'object') {
        if (name) void Promise.all(referencing.refetch());
        else referencing.clear();
      }
      const entry = type === 'object' ? getEntry(type) : cacheRef.current.get(type);
      if (!entry) return;
      if (name) {
        entry.byName.delete(name);
        entry.items = entry.items.filter((it: any) => it?.name !== name);
        if (type === 'object') {
          dropAdapterObjectReads(name);
          for (const scope of scopesRef.current.values()) {
            if (scope.items.some((it: any) => it?.name === name)) {
              scope.items = scope.items.filter((it: any) => it?.name !== name);
            }
            scope.names.delete(name);
            if (scope.missing.includes(name)) scope.missing = scope.missing.filter(n => n !== name);
            if (name in scope.refused) scope.refused = withoutName(scope.refused, name);
            if (name in scope.answers) scope.answers = withoutName(scope.answers, name);
          }
        }
        debug(`invalidated type=${type} name=${name}`);
      } else {
        if (type === 'object') {
          scopesRef.current.clear();
          dropAdapterObjectReads();
          // objectstack#39929 — the bundle in hand predates this: no scope
          // answers an object from it until a bundle answers again.
          const peek = peekBundle();
          staleBundleItemsRef.current = peek?.status === 'ready' ? peek.items : answeredBundleRef.current;
        }
        entry.status = 'idle';
        entry.answered = false;
        entry.items = [];
        entry.byName.clear();
        entry.error = null;
        entry.fetchedAt = 0;
        debug(`invalidated type=${type}`);
      }
      bump(type === 'object' ? [type, SCOPE_STORE_KEY] : [type]);
    },
    [bump, dropAdapterObjectReads, getEntry, pagesByObject, peekBundle, referencing, viewsByObject],
  );

  // ADR-0037 P2.5 — same-document live refresh: while this tree renders the
  // draft overlay, chat hosts announce each drafted artifact on the assistant
  // bus; drop that type's cache entry so the next read refetches the updated
  // draft world. Published-mode trees ignore the events entirely.
  useEffect(() => {
    if (!previewDrafts) return;
    return subscribeCanvasInvalidate(({ type }) => {
      invalidate(type);
    });
  }, [previewDrafts, invalidate]);

  // Live-metadata-changed refresh: a publish (drafts → live) or a marketplace
  // install changed the registry out-of-band, so the schema this tree cached
  // is stale. Refetch every loaded type — open forms/views/nav then reflect
  // the new live world without a manual page reload (the chat-card "Publish"
  // and Browse-page install paths do not reload, unlike the DraftPreviewBar).
  // NOT gated to preview-drafts mode: the live world every tree reads changed.
  //
  // objectstack#48305 — so did the app's translations, which are read once per
  // language. What only they hold (a form's section headings) stays in the
  // authored language until they are read again.
  const { language } = useObjectTranslation();
  const reloadAppTranslations = useReloadAppTranslations();
  const rereadTranslationsRef = useRef(() => {});
  useLayoutEffect(() => {
    rereadTranslationsRef.current = () => void reloadAppTranslations(language);
  });
  useEffect(() => {
    return subscribeMetadataRefresh(() => {
      rereadTranslationsRef.current();
      // The adapter keeps its OWN object-schema cache (getObjectSchema) that the
      // context refresh below does not touch. A publish/install just changed the
      // live schema, so drop it too — otherwise create/edit forms (which read
      // the adapter's getObjectSchema, NOT this context) keep showing the
      // pre-publish field set until the adapter cache's 5-minute TTL lapses.
      // The same world, so the served labels on screen stay until read again
      // (objectstack#46634): not every page reads its objects on this pulse.
      try { adapterRef.current?.clearCache?.({ keepServed: true }); } catch { /* adapter mid-swap */ }
      pulsedBundleRef.current ??= answeredBundleRef.current;
      void refresh();
    });
  }, [refresh]);

  const [initialLoading, setInitialLoading] = useState(true);
  const [initialError, setInitialError] = useState<Error | null>(null);

  // ── An org change drops the whole cache (objectui#4486) ───────────────────
  //
  // Scoping the sessionStorage seed by org covers the RELOADING switch paths
  // (`WorkspaceSwitcher` and `OrganizationsPage` both full-page-navigate to the
  // console root after `switchOrganization` resolves). It does NOT cover the
  // switch path that stays inside the SPA:
  // `console/organizations/manage/OrganizationLayout` calls `switchOrganization`
  // from an effect whenever the `/organizations/:slug` segment names a
  // different org, with no reload at all. On that path the IN-MEMORY cache
  // below is what answers `useMetadata().apps`, and it would keep serving the
  // previous org's items until the 5-minute TTL lapsed.
  //
  // The card's invariant is about the data, not the storage key, so it is
  // enforced where the data actually lives: one organization's metadata never
  // survives into another organization's reads. Same shape as the preview-mode
  // clear above — swapping the active org swaps the world every `/meta/*`
  // request resolves in.
  const { activeOrganization, user } = useAuth();
  const activeOrgId = activeOrganization?.id ?? null;
  const lastOrgId = useRef<string | null>(null);
  useEffect(() => {
    const previous = lastOrgId.current;
    lastOrgId.current = activeOrgId;
    // The FIRST resolution (unknown → known) is NOT a switch. AuthProvider
    // resolves the active organization asynchronously after mount, so this
    // effect sees `null → <id>` on every normal boot; clearing there would
    // throw away the eager `app`/`object`/`view` fetches while they are still
    // in flight and make the next render refetch all three — precisely the
    // doubled-request regression objectui#4042 pinned.
    if (previous === null || previous === activeOrgId) {
      // ── The seed written before the org was known (objectui#5243) ────────
      //
      // Not a switch, but it IS the moment the scope of this boot's own seed
      // entry becomes known. On a browser that has never signed in,
      // `ActiveOrganizationStorage` is empty at mount and the eager `app`
      // fetch — one round trip — lands long before AuthProvider's
      // `getSession` → `listOrganizations` → `getActiveOrganization` chain
      // stamps it. So the entry goes to `…:@none:…`, every later boot computes
      // the real org id, and the seed misses the boot right after a first
      // login while the `@none` entry is orphaned until the tab closes.
      //
      // Moving the label is sound because the entry is correctly SCOPED and
      // merely mislabelled: that first request carried no `X-Tenant-ID` (same
      // empty storage), and the server does not read that header for tenant
      // scoping — `resolveAuthzContext` takes `tenantId` from
      // `session.activeOrganizationId` and nothing else, and the environment
      // chain reads only the hostname and `X-Environment-Id`. The response was
      // therefore computed for exactly the organization being stamped here.
      //
      // Deliberately NOT "wait for the org before seeding": the docblock on
      // `activeOrgScope` already records why the async context value cannot
      // gate the seed — it resolves after mount, so gating on it makes EVERY
      // boot miss its own entry, which is the optimization's whole point.
      // And deliberately not a refetch: that would trade this card's miss for
      // the objectui#4042 request-budget regression.
      if (previous === null && activeOrgId && unscopedSeedTypesRef.current.size > 0) {
        for (const type of unscopedSeedTypesRef.current) {
          const entry = cacheRef.current.get(type);
          if (entry && entry.status === 'ready' && entry.items.length > 0) {
            // Written from the LIVE entry rather than copied through storage:
            // the items are already in hand, so no parse, and a cached EMPTY
            // list stays a miss exactly as objectui#4486 requires.
            saveToSession(type, entry.items, activeOrgId);
          }
          removeNoOrgSeedEntry(type);
        }
        unscopedSeedTypesRef.current.clear();
      }
      return;
    }

    let cancelled = false;
    cacheRef.current.clear();
    itemPromisesRef.current.clear();
    scopesRef.current.clear();
    dropAdapterWorld();
    // `apps` is the one collection read straight off the entry
    // (`getEntry('app').items`) instead of through `readType`, so unlike every
    // lazy type it is NOT re-armed by a consumer reading it. Without this kick
    // the clear above would leave the nav permanently empty on the no-reload
    // path. And `initialLoading` goes back up for the same reason the cached-
    // empty case is a miss: while the new org's list is in flight, "no apps" is
    // not yet an answer.
    setInitialLoading(true);
    void ensureType('app').finally(() => {
      if (!cancelled) setInitialLoading(false);
    });
    bump();
    return () => {
      cancelled = true;
    };
  }, [activeOrgId, bump, dropAdapterWorld, ensureType]);

  // ── A session switch drops the adapter's metadata too (objectui#13044) ────
  //
  // Same reasoning as the organization switch above, for the principal: the
  // first resolution (unknown → known) is not a switch, any later change of
  // the signed-in user (another user, or none) is. Only the adapter's cache is
  // dropped here — the provider's own cache keeps the behaviour it had.
  const sessionUserId = user?.id ?? null;
  const lastSessionUserId = useRef<string | null>(null);
  useEffect(() => {
    const previous = lastSessionUserId.current;
    lastSessionUserId.current = sessionUserId;
    if (previous === null || previous === sessionUserId) return;
    dropAdapterWorld();
  }, [sessionUserId, dropAdapterWorld]);

  useEffect(() => {
    let cancelled = false;

    // Session-cached apps are PUBLISHED-world data — seeding them while in
    // draft preview would flash the wrong universe before the fetch lands.
    const cached = previewDrafts ? null : loadFromSession('app');
    dropForeignPrincipalEntries();
    // A cached EMPTY list is a MISS, not a hit (objectui#4486).
    //
    // `[]` is truthy, so an empty cached list used to take this branch and
    // clear `initialLoading` — which made "no apps (cached, possibly stale)"
    // indistinguishable from "no apps (fresh)" for every consumer that gates on
    // `loading`. There is also nothing to gain: seeding zero items saves no
    // render, while the `status: 'ready'` it stamped made `getTypeStatus('app')`
    // claim a settled answer the provider did not have. Falling through leaves
    // the entry `idle` and `initialLoading` true until the fetch below lands.
    if (cached && cached.length > 0) {
      const entry = getEntry('app');
      entry.items = cached;
      entry.status = 'ready';
      entry.answered = true;
      entry.fetchedAt = 0;
      for (const it of cached) {
        if (isNamedItem(it)) {
          entry.byName.set(it.name, it);
        }
      }
      bump(['app']);
      setInitialLoading(false);
    }

    (async () => {
      for (const type of EAGER_TYPES) {
        try {
          await ensureType(type);
          if (!cancelled) setInitialError(null);
        } catch (err) {
          if (!cancelled) {
            setInitialError(err instanceof Error ? err : new Error(String(err)));
          }
        }
      }
      if (!cancelled) setInitialLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [adapter, ensureType, getEntry, bump, previewDrafts]);

  const readType = useCallback(
    (type: string): any[] => {
      const entry = getEntry(type);
      if (entry.status === 'idle') {
        void ensureType(type);
      }
      return entry.items;
    },
    [ensureType, getEntry],
  );

  /**
   * The views to compose a scope's objects with (objectstack#28645), and
   * whether they are in hand. `asked` are the names the scope's reader asked
   * for (a names-only scope: those of them it holds).
   *
   *   - The app bundle in hand: an object it holds composes with its views (it
   *     carries every view of every object it holds). When an asked name is
   *     outside it, the scope also reads that object's views, and settles once
   *     they are in hand: by the object (objectstack#42692), or from the
   *     `/meta/view` list when it is in hand or on the wire, when the by-object
   *     read cannot be made or failed, or for more than
   *     {@link VIEWS_BY_OBJECT_LIMIT} such objects. A package object outside
   *     the bundle that no reader asked by name composes from what is already
   *     in hand, and asks for none: a reader of its views names it.
   *   - The bundle still loading, or the app about to be entered in this
   *     commit: a list already in hand answers, so a scope never unsettles
   *     because an app was entered after it; so does the bundle that last
   *     answered, when it holds every asked name (a reload after a refresh
   *     pulse, objectstack#35932); otherwise the scope waits.
   *   - No bundle (no app entered, or a host without one): the list, as before.
   */
  const viewsForObjects = useCallback(
    (asked: readonly string[]): { views: unknown[]; settled: boolean } => {
      const listed = getEntry('view');
      const peek = peekBundle();
      // objectstack#35932 — a bundle reloading after a refresh pulse still
      // answers with the items it last answered (`answeredBundleRef`), so the
      // pulse never sends a drawn route back to its skeleton (which remounts it).
      // Only when those items hold every asked object, or the object's own
      // read answered it (objectstack#46501: a drawn record of another app):
      // any other waits for the reload, as before, rather than asking the
      // `/meta/view` list.
      const answered = peek?.status === 'pending' ? answeredBundleRef.current : null;
      const answers = (name: string) => answered?.get('object')?.has(name) || viewsByObject.peek(name)?.state === 'ready';
      const items = peek?.status === 'ready'
        ? peek.items
        : answered && asked.every(answers) ? answered : null;
      if (items) {
        const bundledObjects = items.get('object');
        const fromBundle = (bundledViews(items) as { value: unknown[] }).value;
        const outside = asked.filter((name) => !bundledObjects?.has(name));
        const listInHand = listed.status === 'ready' || (listed.status === 'loading' && listed.answered);
        // objectstack#42692 — every scope composes with every by-object answer
        // in hand, its own objects' or not, as with the list: one array for all
        // of them, so two readers of one scope never swap its composed objects.
        const composedByObject = () => bundledWithListed(fromBundle, bundledObjects, joinedViews(viewsByObject.answers()));
        if (outside.length === 0) {
          return { views: listInHand ? bundledWithListed(fromBundle, bundledObjects, listed.items) : composedByObject(), settled: true };
        }
        if (!listInHand) {
          // One already asked keeps answering while the list is on the wire for
          // another reader; a new one is asked only when no list is.
          const readViewsOf = listed.status === 'idle' && outside.length <= VIEWS_BY_OBJECT_LIMIT ? itemsOfObjectReader('view') : null;
          const reads = outside.map((name) =>
            viewsByObject.peek(name) ?? (readViewsOf ? viewsByObject.read(name, () => readViewsOf(name)) : undefined));
          if (reads.every((read) => read !== undefined && read.state !== 'failed')) {
            return { views: composedByObject(), settled: reads.every((read) => read?.state === 'ready') };
          }
        }
        const list = readType('view');
        return { views: bundledWithListed(fromBundle, bundledObjects, list), settled: typeAnswered(getEntry('view')) };
      }
      // objectstack#35932 — a list refetching in place still answers: the
      // scope stays settled on the views it holds, so a refresh pulse never
      // sends a drawn route back to its skeleton (which remounts it). So does
      // one that a pulse could not read again (objectstack#46501); one that
      // never answered waits for an app's bundle.
      if (typeAnswered(listed) && (listed.status !== 'error' || listed.items.length > 0 || pulsedBundleRef.current)) return { views: listed.items, settled: true };
      // `none` here is an app not entered YET: `peekBundle` answers null once
      // the commit has settled without one.
      if (peek) return { views: NO_VIEWS, settled: false };
      const views = readType('view');
      return { views, settled: typeAnswered(getEntry('view')) };
    },
    [getEntry, itemsOfObjectReader, peekBundle, readType, viewsByObject],
  );

  // objectstack#42128 — see `MetadataContextValue.readRecordPages`; the order
  // of its answers is `recordPagesRead.ts`'s. A bundle reloading after a
  // refresh pulse answers with the items it last answered when they hold the
  // object, as `viewsForObjects` does, so the pulse never unsettles a route.
  // Nor does it wait for the reload where the object's own read answered
  // (objectstack#46501: an approval request drawn in the inbox).
  const readRecordPages = useCallback(
    (objectName: string) => {
      const peek = peekBundle();
      const answered = peek?.status === 'pending' ? answeredBundleRef.current : null;
      const listed = getEntry('page');
      return recordPagesOf(objectName, {
        bundle: peek?.status === 'ready' ? peek.items : answered?.get('object')?.has(objectName) ? answered : null,
        bundlePending: !!peek && peek.status !== 'ready' && pagesByObject.peek(objectName)?.state !== 'ready',
        listInHand: listed.status === 'ready' || (listed.status === 'loading' && listed.answered) ? listed.items : null,
        readByObject: () => {
          const asked = pagesByObject.peek(objectName);
          const readPagesOf = !asked && listed.status === 'idle' ? itemsOfObjectReader('page') : null;
          return asked ?? (readPagesOf ? pagesByObject.read(objectName, () => readPagesOf(objectName)) : null);
        },
        readList: () => ({ pages: readType('page'), settled: typeAnswered(getEntry('page')) }),
        bundledDocument: (entry) => (bundledHit(entry) as { value: unknown }).value,
      });
    },
    [getEntry, itemsOfObjectReader, pagesByObject, peekBundle, readType],
  );

  // objectui#12811 — see `MetadataContextValue.readObjectScope`. Reading it
  // starts what it needs and nothing more: the package list once, and a name
  // by name only after that list has answered without it. When the whole
  // registry is already loaded (Studio was opened, say), the scope is cut from
  // it and nothing is requested. With `names` and no `packageId` it is the
  // names-only scope (objectui#12980): no package list, each name by name.
  //
  // objectstack#29444 — `batch: true`, this package's own hand-off beside
  // `views: false` (`useNavMemberGates`, outside an app), reads a names-only
  // scope from the batched names scope: the names not asked yet are asked in
  // one `?names=` request. Under the draft preview, whose client has no
  // names filter, it is the names-only scope, each name by name.
  const readObjectScope = useCallback(
    (scope: { packageId?: string; names?: readonly string[]; views?: false; batch?: true }) => {
      const namesOnly = !scope.packageId && !!scope.names && scope.names.length > 0;
      const batched = namesOnly && scope.views === false && scope.batch === true && !previewClientRef.current;
      const packageId: ObjectScopeKey | undefined = batched
        ? NAMES_BATCH_SCOPE
        : scope.packageId || (namesOnly ? NAMES_ONLY_SCOPE : undefined);
      if (packageId === undefined) {
        const served = readType('object');
        const views = readType('view');
        return {
          objects: composeObjects(served, views) as any[],
          served,
          missing: NO_NAMES,
          settled: typeAnswered(getEntry('object')) && (getEntry('view').status !== 'loading' || getEntry('view').answered),
          views,
        };
      }
      let entry = scopesRef.current.get(packageId);
      if (!entry) {
        entry = { status: 'idle', items: [], answered: false, names: new Map(), missing: [], refused: NO_REFUSALS, answers: NO_ANSWERS };
        scopesRef.current.set(packageId, entry);
      }
      const whole = getEntry('object');
      // The whole list in hand answers the scope; one in flight is waited for
      // (a record route reads it), rather than asked for twice.
      if (entry.status === 'idle') {
        if (whole.status === 'ready') {
          entry.items = namesOnly ? [] : whole.items.filter((it: any) => it?._packageId === packageId);
          entry.status = 'ready';
          entry.answered = true;
        } else if (whole.status !== 'loading') {
          if (namesOnly) {
            // No package list to wait for: the names are asked at once.
            entry.status = 'ready';
            entry.answered = true;
          } else if (typeof packageId === 'string') {
            void fetchScopeList(packageId, entry);
          }
        }
      }
      // objectstack#35306 — the definition the presence read (the batched
      // names scope) answered for `name`, once that read has answered it
      // served; `undefined` while it is asked, absent, failed or never asked.
      const presence = batched ? undefined : scopesRef.current.get(NAMES_BATCH_SCOPE);
      const presentDefinition = (name: string): unknown =>
        presence?.names.get(name) === 'answered' ? presence.items.find((it: any) => it?.name === name) : undefined;
      // A reader that asks a name for its side effect and reads the scope
      // through an earlier read (a route's lookup targets) learns of a name
      // answered here only on the render this bump causes, as it would of a
      // by-name answer landing.
      let answeredFromPresence = false;
      let namesSettled = true;
      const failedNames: string[] = [];
      const toBatch: string[] = [];
      // objectstack#39929 — whether every asked name is in hand while the
      // package list is still on the wire: answered from the app bundle below.
      let answeredBeforeList = false;
      if (scope.names && scope.names.length > 0) {
        if (!entry.answered) {
          // objectstack#39929 — bundle-first, as a page or a dashboard is read
          // (objectstack#28645, objectstack#28784): a name the entered app's
          // bundle holds as THIS package's object is answered with the
          // bundle's definition, which is the by-name answer itself (the
          // bundle's members are the item read's answers, `meta-app-bundle-
          // routes.ts`), so an object route need not wait for the whole
          // package list to draw its object. Any other name waits for the
          // list and is not asked by name before it, as before. The list,
          // when it lands, keeps the definition answered here
          // (`fetchScopeList`). Never under the draft preview, whose reads
          // must see the drafts, and never for the names-only scopes, which
          // have no list to wait for.
          // A whole-type `object` invalidation (`invalidate`) left the bundle
          // in hand stale: it answers again only once a bundle has answered
          // after it.
          const peek = peekBundle();
          const bundleFirst =
            typeof packageId === 'string' &&
            !namesOnly &&
            !previewClientRef.current &&
            !(peek?.status === 'ready' && peek.items === staleBundleItemsRef.current);
          let allInHand = bundleFirst;
          for (const name of scope.names) {
            if (!name || entry.items.some((it: any) => it?.name === name)) continue;
            const bundled = bundleFirst ? readBundledItem('object', name, packageId) : undefined;
            if (bundled?.state === 'hit') {
              entry.names.set(name, 'answered');
              entry.items = [...entry.items, bundled.value];
              continue;
            }
            allInHand = false;
          }
          namesSettled = false;
          answeredBeforeList = allInHand;
        } else {
          for (const name of scope.names) {
            if (!name || entry.items.some((it: any) => it?.name === name)) continue;
            const state = entry.names.get(name);
            if (state === 'answered') continue;
            if (state === 'pending') {
              // objectstack#46501 — a name last answered missing, asked again
              // in place by a refresh, keeps that answer until the new one
              // lands, as a served one keeps its item above: a drawn page that
              // names it stays. One that then fails is reported below: a read
              // that got no answer never says `missing`.
              if (entry.missing.includes(name)) continue;
              namesSettled = false;
              continue;
            }
            // objectui#13052 — failed once: reported, not asked again here.
            if (state === 'failed') {
              failedNames.push(name);
              continue;
            }
            if (whole.status === 'ready') {
              const item = whole.byName.get(name);
              entry.names.set(name, 'answered');
              if (item) {
                entry.items = [...entry.items, item];
                // objectstack#47919 — a component below the route asks here
                // for an object the route's page must hold: nothing else
                // renders the route again once no request is sent.
                if (!batched) answeredFromPresence = true;
              } else entry.missing = [...entry.missing, name];
              continue;
            }
            // objectstack#34211 — a presence read (the batched names scope)
            // asks only whether this runtime registers the object: one the
            // entered app's bundle holds is registered, and is answered with
            // the bundle's definition, as a by-name read of it is. A name the
            // bundle does not hold, or a bundle not yet in hand, is asked.
            if (batched) {
              const bundled = readBundledItem('object', name);
              if (bundled.state === 'hit') {
                entry.names.set(name, 'answered');
                entry.items = [...entry.items, bundled.value];
                continue;
              }
              // objectstack#41809 — a bundle on the wire is waited for, so a
              // name it holds is never asked, and the names asked once it lands
              // leave together (`queueScopeNames`).
              if (bundled.state === 'pending') {
                namesSettled = false;
                continue;
              }
            } else {
              // objectstack#41809 — the names-only scope answers a name the
              // entered app's bundle holds with the bundle's definition (the
              // by-name answer itself) in the read that asks it, so a route
              // reading its object here knows that object's lookup targets on
              // the same render, and asks them with the chrome's names. Not
              // from a bundle a whole-type invalidation left stale.
              const peek = packageId === NAMES_ONLY_SCOPE ? peekBundle() : null;
              const fresh = !!peek && !(peek.status === 'ready' && peek.items === staleBundleItemsRef.current);
              const bundled = fresh ? readBundledItem('object', name) : BUNDLE_MISS;
              if (bundled.state === 'hit') {
                entry.names.set(name, 'answered');
                entry.items = [...entry.items, bundled.value];
                answeredFromPresence = true;
                continue;
              }
              // objectstack#35306 — the other way round: a name the presence
              // read has answered SERVED is answered with the definition that
              // read carried, and not asked again by name. The list door
              // serves an object's definition through the same per-caller
              // gate, mask and translation as the by-name door, and its
              // switched-off actions beside it (`ingestObjectList`); what the
              // by-name envelope adds (`sortability`, `cascadeDeleteObjects`)
              // rides the adapter's own copy, never a scope's
              // (`cloneServedObject`). So a lookup target the presence read
              // answered costs no second request. Only a served answer is
              // taken: a name the presence read left out may be
              // absent or refused, which only a by-name read tells apart
              // (`NAMES_BATCH_SCOPE`), so it is asked by name as before. Never
              // under the draft preview, whose reads must see the drafts.
              const present = previewClientRef.current ? undefined : presentDefinition(name);
              if (present) {
                entry.names.set(name, 'answered');
                entry.items = [...entry.items, present];
                if (entry.missing.includes(name)) entry.missing = entry.missing.filter((n) => n !== name);
                answeredFromPresence = true;
                continue;
              }
            }
            namesSettled = false;
            if (batched) toBatch.push(name);
            else void fetchScopeName(packageId, entry, name);
          }
        }
      }
      if (toBatch.length > 0) queueScopeNames(entry, toBatch);
      if (answeredFromPresence) bump(SCOPE_KEYS);
      // objectui#13052 — `settled` stays false while a name's read has
      // failed (a failure is not an answer, objectui#13009); `failed` names
      // those reads once nothing else is still in flight, so a reader can stop
      // waiting on them. `refused` maps each refused name in `missing` to its
      // code; `answers` (objectstack#29728) each failed name a server answered
      // to its code and sentence. They ride beside the published shape: this
      // package's own readers read them (`appObjectScope.ts`), other readers
      // never see them.
      const atRest = entry.answered && namesSettled;
      // objectstack#28645 — the scope's views (see `viewsForObjects`). The
      // scope is not settled until they are in hand, so a route never draws its
      // objects without the views they carry. `views` rides beside the
      // published shape for this package's own readers (`useServedViewItems`).
      // `views: false`, this package's own hand-off too, is a reader that only
      // asks which objects there are (`useObjectPresence`): it reads no views,
      // and its `objects` are the served items, not composed.
      if (scope.views === false) {
        return {
          objects: entry.items,
          served: entry.items,
          missing: entry.missing as readonly string[],
          settled: atRest && failedNames.length === 0,
          failed: atRest && failedNames.length > 0 ? (failedNames as readonly string[]) : NO_NAMES,
          refused: entry.refused,
          answers: entry.answers,
          answeredBeforeList,
          views: NO_VIEWS,
        };
      }
      // objectstack#29416 — a names-only scope composes the views of the names
      // THIS reader asked, never of every name in the shared entry: the nav
      // gate's cross-app `requiresObject` union lands there too (`views:
      // false`), and an object of another app outside the bundle read the whole
      // `/meta/view` list for a reader that never asked about it.
      const asked = scope.names ?? NO_NAMES;
      const scopeViews = viewsForObjects(namesOnly ? itemNames(entry.items).filter((name) => asked.includes(name)) : asked);
      return {
        objects: composeObjects(entry.items, scopeViews.views) as any[],
        served: entry.items,
        missing: entry.missing as readonly string[],
        settled: atRest && failedNames.length === 0 && scopeViews.settled,
        failed: atRest && failedNames.length > 0 ? (failedNames as readonly string[]) : NO_NAMES,
        refused: entry.refused,
        answers: entry.answers,
        // objectstack#39929 — every asked name answered from the bundle while
        // the package list is unanswered, with the views they carry; a package
        // hand-off to `appObjectScope.ts`, beside `settled`, which still means
        // the list has answered too.
        answeredBeforeList: answeredBeforeList && scopeViews.settled,
        views: scopeViews.views,
      };
    },
    [bump, fetchScopeList, fetchScopeName, getEntry, peekBundle, queueScopeNames, readBundledItem, readType, viewsForObjects],
  );

  const value = useMemo<MetadataContextValue>(() => {
    void version;

    const getItemsByType = (type: string): any[] => readType(type);

    const base: MetadataContextValue = {
      apps: getEntry('app').items,
      // The same list for the same stored inputs, read after read (objectui#11699).
      get objects() {
        return composeObjects(readType(TYPE_BY_STATE_KEY.objects), readType('view'));
      },
      get dashboards() {
        return readType(TYPE_BY_STATE_KEY.dashboards);
      },
      get reports() {
        return readType(TYPE_BY_STATE_KEY.reports);
      },
      get pages() {
        return readType(TYPE_BY_STATE_KEY.pages);
      },
      loading: initialLoading,
      error: initialError ?? getEntry('app').error,
      refresh,
      invalidate,
      ensureType,
      getItem,
      getItemsByType,
      readObjectScope,
      readRecordPages,
      // Pure read — must NOT kick a fetch, so render-phase status checks
      // can't recurse into ensureType.
      // objectstack#28645 — the registry answers once its views have too
      // (`ensureType` reads them together).
      getTypeStatus: (type: string) => {
        const status = getEntry(type).status;
        if (type === 'object' && (status === 'ready' || status === 'error') && getEntry('view').status === 'loading') {
          return 'loading';
        }
        return status;
      },
    };

    return base;
  }, [version, initialLoading, initialError, ensureType, getItem, getEntry, refresh, invalidate, readType, readObjectScope, readRecordPages]);
  // The store answers what this render answers (objectstack#37903).
  store.setValue(value);

  // The aggregate load flags are React state, not a bump: record their change
  // too, so a selector of `loading` or `error` is woken by it. A new adapter
  // is a new world for every read (the bundle included): the whole store.
  const committedRef = useRef({ initialLoading, initialError, adapter });
  useLayoutEffect(() => {
    const previous = committedRef.current;
    committedRef.current = { initialLoading, initialError, adapter };
    if (previous.adapter !== adapter) store.mark();
    if (previous.initialLoading !== initialLoading || previous.initialError !== initialError) {
      store.mark([STATUS_STORE_KEY]);
    }
    // Keyed on the state that changes, never on the memoised value's
    // identity (ui/AGENTS.md #10): a flush with nothing recorded does nothing.
    store.flush();
  }, [store, version, initialLoading, initialError, adapter]);

  // A new identity per version, so a reader re-renders when the bundle lands.
  const bundledReads = useMemo<BundledReads>(() => {
    void version;
    return { item: readBundledItem, viewsFor: readBundledViews, objectsReferencing: readObjectsReferencing };
  }, [version, readBundledItem, readBundledViews, readObjectsReferencing]);
  // objectstack#37903 — the same reads behind ONE object for the provider's
  // lifetime, for `useBundledItem`, which is woken by the store instead.
  const bundledReadsRef = useRef(bundledReads);
  bundledReadsRef.current = bundledReads;
  const stableBundledReadsRef = useRef<BundledReads | null>(null);
  if (stableBundledReadsRef.current === null) {
    stableBundledReadsRef.current = {
      item: (type, name, ownerPackageId) => bundledReadsRef.current.item(type, name, ownerPackageId),
      viewsFor: (objectNames) => bundledReadsRef.current.viewsFor(objectNames),
      objectsReferencing: (appName, objectName) => bundledReadsRef.current.objectsReferencing(appName, objectName),
    };
  }

  return (
    <MetadataStoreCtx.Provider value={store}>
      <MetadataCtx.Provider value={value}>
        <BundledReadsStoreCtx.Provider value={stableBundledReadsRef.current}>
          <BundledReadsCtx.Provider value={bundledReads}>{children}</BundledReadsCtx.Provider>
        </BundledReadsStoreCtx.Provider>
      </MetadataCtx.Provider>
    </MetadataStoreCtx.Provider>
  );
}

/**
 * One type's items with the aggregate load flags. Reads through the store
 * (objectstack#37903): it re-renders when `type`'s list or a flag it returns
 * changes, not on every metadata change.
 */
export function useMetadataType(type: string): { items: any[]; loading: boolean; error: Error | null } {
  const items = useMetadataTypeItems(type);
  const loading = useMetadataSelector((metadata) => metadata.loading && type === 'app');
  const error = useMetadataSelector(selectError);
  return { items, loading, error };
}

const selectError = (metadata: MetadataContextValue): Error | null => metadata.error;
