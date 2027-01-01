/**
 * FavoritesProvider
 *
 * React Context + Provider for shared favorites state across all consumers
 * (HomePage, AppCard, UnifiedSidebar, StarredApps).
 *
 * Persistence is **localStorage-first** with optional backend hydration:
 * - On mount we render synchronously from localStorage (no flash of empty UI).
 * - If a `UserDataAdapter<FavoriteItem>` is attached via `UserStateAdaptersProvider`
 *   (see `./UserStateAdapters`), the provider hydrates from the backend and
 *   writes-through every mutation through a debounced `adapter.save()`.
 * - localStorage stays in sync so offline / pre-auth sessions still work and
 *   gives an instant first paint after sign-in.
 * - The local key is scoped per `user.id` so different accounts on the same
 *   browser don't cross-contaminate, and per active organization, like the
 *   server row it mirrors, so one person's organizations don't either
 *   (objectstack#36244).
 *
 * @module
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { toast } from 'sonner';
import {
  createDebouncedFlush,
  readScopedCopy,
  scopedKey,
  useOrganizationScope,
  useStorageSync,
  useUserStateAdapter,
} from './UserStateAdapters.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FavoriteItem {
  /** Unique key, e.g. "object:contact" or "dashboard:sales_overview" or "nav:<app>:<navId>" */
  id: string;
  label: string;
  href: string;
  /**
   * Item kind.
   *
   * - `object` / `dashboard` / `page` / `report` / `record` / `view` — content
   *   favorites surfaced on Home (Starred Apps) and the sidebar Favorites
   *   section. A `view` is one list view of an object (objectstack#27594), id
   *   `view:OBJECT:VIEW`; the sidebar draws it only in the app its `href` names.
   * - `conversation` — an AI conversation the user starred in the assistant
   *   drawer's header (objectstack#37863), id `conversation:ID`. The sidebar
   *   row opens it in the drawer in place; `href` is its `/ai…` address, the
   *   fallback where no drawer can take it. It counts against the content cap.
   * - `nav` — a sidebar navigation entry the member starred in its app (see
   *   `useNavPins`), id `nav:APP:NAVID` with the app also in {@link app}
   *   (objectstack#47342); one stored before that carries `nav:NAVID` and no
   *   `app`, and is read as it is, never rewritten. An app's own sidebar draws
   *   it in its pinned section; the workbench lists every app's. Excluded from
   *   Home/Starred and from an app's own content rows.
   */
  type: 'object' | 'dashboard' | 'page' | 'report' | 'record' | 'view' | 'conversation' | 'nav';
  /** ISO timestamp of when the item was favorited */
  favoritedAt: string;
  /**
   * The icon the sidebar draws for the item, a Lucide name. Set for a `view`
   * favorite: the icon of the object the view lists (objectstack#27594).
   */
  icon?: string;
  /**
   * When true, the item is pinned to the top of the sidebar (Pinned section).
   * `nav`-type items are always pinned by construction; other types may also
   * carry this flag if the user explicitly promotes a content favorite — that
   * behaviour is reserved for a future iteration.
   */
  pinned?: boolean;
  /**
   * For `type === 'nav'` items: the originating `NavigationItem.id` in the
   * application's nav tree. Used by `useNavPins.applyPins` to flag the live
   * tree node without leaking the synthesized favorite into other UIs.
   */
  navId?: string;
  /**
   * For `type === 'nav'` items: the app whose menu holds the entry, by its
   * address segment (`/apps/SEGMENT`). Absent on a pin stored before
   * objectstack#47342, whose app is read from its `href` (`navPinOwner`).
   */
  app?: string;
  /** For `type === 'conversation'` items: the conversation the drawer opens. */
  conversationId?: string;
  /** For `type === 'conversation'` items: the agent the conversation is with, by route name. */
  agent?: string;
}

interface FavoritesContextValue {
  favorites: FavoriteItem[];
  addFavorite: (item: Omit<FavoriteItem, 'favoritedAt'>) => void;
  removeFavorite: (id: string) => void;
  toggleFavorite: (item: Omit<FavoriteItem, 'favoritedAt'>) => void;
  isFavorite: (id: string) => boolean;
  clearFavorites: () => void;
  /**
   * Self-heal a stored label for an existing favorite without re-ordering
   * or resetting `favoritedAt`. Used by record pages once the human-readable
   * title resolves so stale "raw id" labels (e.g. saved before the title
   * loaded) get rewritten transparently on the next visit.
   */
  refreshLabel: (id: string, label: string) => void;
  /**
   * Flip the `pinned` flag on an existing favorite. No-op if the id is not
   * present. Used by `useNavPins` for nav-tree pin toggles backed by the
   * unified favorites store (same backend sync channel).
   */
  setPinned: (id: string, pinned: boolean) => void;
  /**
   * Returns true when a favorite with the given id is currently `pinned`.
   * Use `isFavorite` for membership-only queries.
   */
  isPinned: (id: string) => boolean;
  /**
   * Set of NavigationItem ids that are currently pinned via a `type === 'nav'`
   * favorite, in the user's pinned order (objectui#12059): the order of the
   * nav favorites in `favorites`. Memoised; safe to use as a dependency.
   */
  pinnedNavIds: Set<string>;
  /**
   * Put the named nav pins in this order (objectui#12059). `navIds` lists nav
   * favorites as the user arranged them, each by its favorite `id` or by its
   * `navId` (the first favorite of that `navId`); they take the
   * positions those favorites already hold, in the order given, so a pin that
   * is not named (one another app's sidebar draws, say) and every content
   * favorite keep their places. An id with no nav favorite is ignored.
   */
  reorderNavPins: (navIds: string[]) => void;
  /**
   * Put the named content favorites (not `nav` pins) in this order
   * (objectstack#27594): the sidebar's Favorites rows after the pinned
   * entries, as the user dragged them. Like {@link reorderNavPins}, the named
   * favorites take the positions they already hold, so a favorite that is not
   * named (one the sidebar of another app draws, say) keeps its place. An id
   * with no content favorite is ignored.
   */
  reorderFavorites: (ids: string[]) => void;
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

const STORAGE_BASE_KEY = 'objectui-favorites';
/** Legacy key used by the standalone `useNavPins` hook before it was merged
 * into Favorites. Migrated once at provider mount, then deleted. */
const LEGACY_NAV_PINS_KEY = 'objectui-nav-pins';
/**
 * Cap for user-visible content favorites (every type but `nav`). The full
 * favorites list shows the count against it (objectstack#39947).
 */
export const MAX_FAVORITES = 20;
/**
 * Independent cap for nav-pin favorites — they live in a separate bucket. The
 * workbench's full list shows their count against it (objectstack#47342).
 */
export const MAX_NAV_PINS = 20;

/**
 * Enforce per-bucket caps while preserving order within each bucket. Content
 * favorites (`type !== 'nav'`) cap at `MAX_FAVORITES`; nav-pin favorites
 * (`type === 'nav'`) cap at `MAX_NAV_PINS`. Returns the original array when
 * neither bucket overflows so memoized consumers aren't invalidated.
 */
function capByBucket(items: FavoriteItem[]): FavoriteItem[] {
  let contentCount = 0;
  let navCount = 0;
  let overflowed = false;
  for (const it of items) {
    if (it.type === 'nav') {
      navCount++;
      if (navCount > MAX_NAV_PINS) overflowed = true;
    } else {
      contentCount++;
      if (contentCount > MAX_FAVORITES) overflowed = true;
    }
  }
  if (!overflowed) return items;
  const result: FavoriteItem[] = [];
  let c = 0, n = 0;
  for (const it of items) {
    if (it.type === 'nav') {
      if (n < MAX_NAV_PINS) { result.push(it); n++; }
    } else {
      if (c < MAX_FAVORITES) { result.push(it); c++; }
    }
  }
  return result;
}

/**
 * `items` with `entry` added. A content favorite goes first (the most recent
 * star leads). A nav pin goes LAST: the nav favorites' order is the user's
 * pinned order, and a new pin joins it at the end (objectui#12059). When that
 * takes the nav bucket past its cap, the earliest-pinned nav favorite rolls
 * off, as the oldest did when pins were prepended.
 */
function withAddedFavorite(items: FavoriteItem[], entry: FavoriteItem): FavoriteItem[] {
  if (entry.type !== 'nav') return capByBucket([entry, ...items]);
  const next = [...items, entry];
  const navPins = next.filter(f => f.type === 'nav');
  if (navPins.length <= MAX_NAV_PINS) return capByBucket(next);
  const earliest = navPins
    .slice(0, -1)
    .reduce((a, b) => (b.favoritedAt < a.favoritedAt ? b : a));
  return capByBucket(next.filter(f => f !== earliest));
}

/**
 * A content favorite the cap pushed out when another one was starred
 * (objectstack#39947): the star still lands, and the member is told which
 * favorite left and may take the star back.
 */
export interface FavoriteEviction {
  /** The favorite whose star took the place. */
  added: FavoriteItem;
  /** The favorite that left. */
  evicted: FavoriteItem;
  /** Where `evicted` stood in the list before the star. */
  index: number;
}

/**
 * `items` with `entry` starred, and the content favorite the cap pushed out to
 * make room, if one was. Nav pins roll off within their own bucket, as before,
 * and are not reported.
 */
export function withStarredFavorite(
  items: FavoriteItem[],
  entry: FavoriteItem,
): { next: FavoriteItem[]; eviction?: FavoriteEviction } {
  const next = withAddedFavorite(items, entry);
  if (entry.type === 'nav') return { next };
  const kept = new Set(next);
  const index = items.findIndex((f) => f.type !== 'nav' && !kept.has(f));
  return index < 0 ? { next } : { next, eviction: { added: entry, evicted: items[index], index } };
}

/**
 * `items` with an eviction taken back: the favorite whose star caused it is
 * removed and the one that left returns to the place it held. When the member
 * has starred it again meanwhile it is not added twice, and when the content
 * favorites are full again it is not added at all, since another favorite
 * would then leave without notice. `items` itself when nothing changes.
 */
export function withEvictionUndone(items: FavoriteItem[], eviction: FavoriteEviction): FavoriteItem[] {
  const without = items.filter((f) => f.id !== eviction.added.id);
  const base = without.length === items.length ? items : without;
  if (base.some((f) => f.id === eviction.evicted.id)) return base;
  if (base.filter((f) => f.type !== 'nav').length >= MAX_FAVORITES) return base;
  const at = Math.min(eviction.index, base.length);
  return [...base.slice(0, at), eviction.evicted, ...base.slice(at)];
}

/**
 * `items` with the nav favorites named by `navIds` (favorite ids, else nav
 * ids) put in that order, in the positions they already hold; `items` itself
 * when nothing moves.
 */
function withNavPinOrder(items: FavoriteItem[], navIds: string[]): FavoriteItem[] {
  const byId = new Map<string, FavoriteItem>();
  const byNavId = new Map<string, FavoriteItem>();
  for (const f of items) {
    if (f.type !== 'nav') continue;
    if (!byId.has(f.id)) byId.set(f.id, f);
    if (f.navId && !byNavId.has(f.navId)) byNavId.set(f.navId, f);
  }
  const ids = navIds.map((key) => (byId.has(key) ? key : (byNavId.get(key)?.id ?? key)));
  return withNamedOrder(items, ids, byId);
}

/** The app a nav pin names: the one it records, else the one its address names. */
function navPinApp(pin: FavoriteItem): string | undefined {
  return pin.app ?? /^\/apps\/([^/?#]+)/.exec(pin.href ?? '')?.[1];
}

/**
 * Whether two nav pins are of one entry: the same `navId`, in the same app
 * where both name one (objectstack#47342: two apps may use one id).
 */
function isSameNavPin(a: FavoriteItem, b: FavoriteItem): boolean {
  if (a.id === b.id) return true;
  if (a.navId !== b.navId) return false;
  const [appA, appB] = [navPinApp(a), navPinApp(b)];
  return appA === undefined || appB === undefined || appA === appB;
}

/**
 * `items` with the content favorites (every type but `nav`) named by `ids` put
 * in that order, in the positions they already hold; `items` itself when
 * nothing moves (objectstack#27594).
 */
export function withFavoriteOrder(items: FavoriteItem[], ids: string[]): FavoriteItem[] {
  const byId = new Map<string, FavoriteItem>();
  for (const f of items) {
    if (f.type !== 'nav' && !byId.has(f.id)) byId.set(f.id, f);
  }
  return withNamedOrder(items, ids, byId);
}

/**
 * The `record` favorite of record `recordId` of `objectName`, opened under the
 * app at `appSegment` and named `title` (the record id until its title is
 * known; the record page heals the label on its next visit). The record page's
 * star and the ⌘K palette's current-page row (objectstack#36286) both toggle
 * this one entry.
 */
export function recordFavoriteItem(
  appSegment: string | undefined,
  objectName: string,
  recordId: string,
  title: string | undefined,
): Omit<FavoriteItem, 'favoritedAt'> {
  return {
    id: `record:${objectName}:${recordId}`,
    label: title || recordId || '',
    href: `/apps/${appSegment}/${objectName}/record/${recordId}`,
    type: 'record',
  };
}

/** `items` with the entries `byKey` finds for `keys` put in that order, in the positions they hold. */
function withNamedOrder(
  items: FavoriteItem[],
  keys: string[],
  byKey: Map<string, FavoriteItem>,
): FavoriteItem[] {
  const wanted: FavoriteItem[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const f = byKey.get(key);
    if (f && !seen.has(key)) { wanted.push(f); seen.add(key); }
  }
  const moving = new Set(wanted);
  let k = 0;
  let changed = false;
  const next = items.map(f => {
    if (!moving.has(f)) return f;
    const placed = wanted[k++];
    if (placed !== f) changed = true;
    return placed;
  });
  return changed ? next : items;
}

function loadFavorites(userId?: string | null, orgId?: string | null): FavoriteItem[] {
  try {
    const raw = readScopedCopy(STORAGE_BASE_KEY, userId, orgId);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveFavorites(items: FavoriteItem[], userId?: string | null, orgId?: string | null) {
  try {
    localStorage.setItem(scopedKey(STORAGE_BASE_KEY, userId, orgId), JSON.stringify(items));
  } catch {
    // Storage full — silently ignore
  }
}

/**
 * One-shot migration of legacy `objectui-nav-pins` (a `string[]` of
 * NavigationItem ids) into the unified favorites list as `type: 'nav'`
 * entries. The label/href fields are placeholders because at migration time
 * we only have the raw nav id — the live nav tree resolves the real label
 * when it renders the Pinned section (see `useNavPins.applyPins`).
 *
 * Idempotent: runs only when the legacy key exists. Once consumed, the
 * legacy key is removed so the next launch is a no-op. Existing nav-pinned
 * favorites (e.g. on a subsequent device after backend hydration) are not
 * duplicated.
 */
function migrateLegacyNavPins(current: FavoriteItem[]): {
  migrated: FavoriteItem[];
  didMigrate: boolean;
} {
  let raw: string | null;
  try {
    raw = localStorage.getItem(LEGACY_NAV_PINS_KEY);
  } catch {
    return { migrated: current, didMigrate: false };
  }
  if (!raw) return { migrated: current, didMigrate: false };

  let legacyIds: string[] = [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      legacyIds = parsed.filter((id): id is string => typeof id === 'string');
    }
  } catch {
    /* fall through — treat as empty */
  }

  // Always clear the legacy key, even on empty/corrupt payload, so we never
  // re-enter this branch on the next mount.
  try { localStorage.removeItem(LEGACY_NAV_PINS_KEY); } catch { /* noop */ }

  if (legacyIds.length === 0) return { migrated: current, didMigrate: false };

  const existingNavIds = new Set(
    current.filter(f => f.type === 'nav' && f.navId).map(f => f.navId!),
  );

  const now = new Date().toISOString();
  const additions: FavoriteItem[] = [];
  for (const navId of legacyIds) {
    if (existingNavIds.has(navId)) continue;
    additions.push({
      id: `nav:${navId}`,
      label: navId, // placeholder — sidebar uses live nav tree label
      href: '',     // placeholder — sidebar uses live nav tree href
      type: 'nav',
      navId,
      pinned: true,
      favoritedAt: now,
    });
  }
  if (additions.length === 0) return { migrated: current, didMigrate: true };

  // Nav pins do not count against the user-visible favorites cap — they are
  // a separate logical bucket. Append after content favorites so a user with
  // 20 stars keeps them all visible on Home/Starred.
  return { migrated: [...current, ...additions], didMigrate: true };
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

interface FavoritesProviderProps {
  children: ReactNode;
}

export function FavoritesProvider({ children }: FavoritesProviderProps) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const orgId = useOrganizationScope();
  const adapter = useUserStateAdapter<FavoriteItem>('favorites');

  const [favorites, setFavorites] = useState<FavoriteItem[]>(() => loadFavorites(userId, orgId));

  // Re-load from localStorage whenever the active user or organization
  // changes (sign-in / account switch / the organization becoming known).
  // Prevents one account, or one organization, from seeing another's favorites.
  useEffect(() => {
    setFavorites(loadFavorites(userId, orgId));
  }, [userId, orgId]);

  // Cross-tab sync: when another tab writes the same scoped key, mirror the
  // change locally. `storage` events do not fire in the tab that wrote them,
  // so this never echoes our own mutations.
  useStorageSync<FavoriteItem[]>(scopedKey(STORAGE_BASE_KEY, userId, orgId), value => {
    setFavorites(
      Array.isArray(value)
        ? capByBucket(value.filter(it => it && typeof (it as any).id === 'string'))
        : [],
    );
  });

  // Hydrate from backend whenever an adapter is attached (or user changes).
  // Backend is the baseline, but we *merge in* any locally-known nav-pin
  // favorites the backend doesn't have yet — this preserves pins added
  // offline / pre-auth, and pins recovered from the legacy `objectui-nav-pins`
  // key by the offline migration effect below. Legacy migration also runs
  // here as a safety net if the offline effect hasn't yet fired in time.
  const hydrationToken = useRef(0);
  useEffect(() => {
    if (!adapter) return;
    const token = ++hydrationToken.current;
    let cancelled = false;
    void (async () => {
      try {
        const remote = await adapter.load();
        if (cancelled || token !== hydrationToken.current) return;
        // Defensive sanitize: drop unparseable shapes, enforce cap.
        const sane = capByBucket(
          (Array.isArray(remote) ? remote : []).filter(it => it && typeof (it as any).id === 'string'),
        );

        // Re-read the local snapshot — it may contain nav-pin favorites that
        // were added (or migrated) before the adapter arrived. Without this
        // merge, signing in would silently wipe a user's offline pins. It is
        // THIS organization's copy, so the push-back below can only carry this
        // organization's own extras into its row (objectstack#36244).
        const local = loadFavorites(userId, orgId);
        const remotePins = sane.filter(f => f.type === 'nav' && f.navId);
        const localNavExtras = local.filter(
          f => f.type === 'nav' && f.navId && !remotePins.some(pin => isSameNavPin(pin, f)),
        );

        let merged = sane;
        let pushBack = false;
        if (localNavExtras.length > 0) {
          merged = capByBucket([...sane, ...localNavExtras]);
          pushBack = true;
        }

        const { migrated, didMigrate } = migrateLegacyNavPins(merged);
        if (didMigrate) {
          merged = capByBucket(migrated);
          pushBack = true;
        }

        setFavorites(merged);
        saveFavorites(merged, userId, orgId);
        if (pushBack) flusher.schedule(merged);
      } catch {
        // Keep localStorage state — adapter degrade-to-noop is acceptable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [adapter, userId, orgId]);

  // Offline / pre-auth migration: when there is no adapter to push to, fold
  // legacy nav-pins into the localStorage baseline immediately so the very
  // first render after upgrade already includes them. If an adapter later
  // attaches, the hydrate effect above merges these into the backend.
  useEffect(() => {
    if (adapter) return; // adapter path handles migration above
    setFavorites(prev => {
      const { migrated, didMigrate } = migrateLegacyNavPins(prev);
      if (!didMigrate) return prev;
      const next = capByBucket(migrated);
      saveFavorites(next, userId, orgId);
      return next;
    });
  }, [adapter, userId, orgId]);

  // Debounced write-through to backend.
  const flusher = useMemo(
    () => createDebouncedFlush<FavoriteItem[]>(async items => {
      if (adapter) await adapter.save(items);
    }, 500),
    [adapter],
  );
  // Flush pending writes when the adapter detaches / user changes.
  useEffect(() => () => { void flusher.flush(); }, [flusher]);

  const commit = useCallback(
    (next: FavoriteItem[]) => {
      saveFavorites(next, userId, orgId);
      if (adapter) flusher.schedule(next);
    },
    [userId, orgId, adapter, flusher],
  );

  // objectstack#39947 — a star past the cap still lands, and the favorite it
  // pushed out is announced once the new list has rendered, with an undo. The
  // updater only records the eviction (keyed by the starred id, so running it
  // twice records it once); the effect announces it.
  const { t } = useObjectTranslation();
  const pendingEvictions = useRef(new Map<string, FavoriteEviction>());
  const star = useCallback(
    (prev: FavoriteItem[], entry: FavoriteItem) => {
      const { next, eviction } = withStarredFavorite(prev, entry);
      if (eviction) pendingEvictions.current.set(entry.id, eviction);
      commit(next);
      return next;
    },
    [commit],
  );
  const undoEviction = useCallback(
    (eviction: FavoriteEviction) => {
      setFavorites(prev => {
        const updated = withEvictionUndone(prev, eviction);
        if (updated === prev) return prev;
        commit(updated);
        return updated;
      });
    },
    [commit],
  );
  useEffect(() => {
    if (pendingEvictions.current.size === 0) return;
    const evictions = [...pendingEvictions.current.values()];
    pendingEvictions.current.clear();
    for (const eviction of evictions) {
      toast(
        t('sidebar.favoriteEvicted', {
          defaultValue: 'Reached the limit of {{max}} favorites: “{{name}}” was removed from favorites',
          max: MAX_FAVORITES,
          name: eviction.evicted.label,
        }),
        {
          duration: 8000,
          action: {
            label: t('actions.undo', { defaultValue: 'Undo' }),
            onClick: () => undoEviction(eviction),
          },
        },
      );
    }
  }, [favorites, t, undoEviction]);

  const addFavorite = useCallback(
    (item: Omit<FavoriteItem, 'favoritedAt'>) => {
      const entry = { ...item, favoritedAt: new Date().toISOString() };
      setFavorites(prev => (prev.some(f => f.id === item.id) ? prev : star(prev, entry)));
    },
    [star],
  );

  const removeFavorite = useCallback(
    (id: string) => {
      setFavorites(prev => {
        const updated = prev.filter(f => f.id !== id);
        commit(updated);
        return updated;
      });
    },
    [commit],
  );

  const toggleFavorite = useCallback(
    (item: Omit<FavoriteItem, 'favoritedAt'>) => {
      const entry = { ...item, favoritedAt: new Date().toISOString() };
      setFavorites(prev => {
        if (!prev.some(f => f.id === item.id)) return star(prev, entry);
        const updated = prev.filter(f => f.id !== item.id);
        commit(updated);
        return updated;
      });
    },
    [commit, star],
  );

  const clearFavorites = useCallback(() => {
    setFavorites([]);
    commit([]);
  }, [commit]);

  const refreshLabel = useCallback(
    (id: string, label: string) => {
      if (!id || !label) return;
      setFavorites(prev => {
        let changed = false;
        const updated = prev.map(f => {
          if (f.id === id && f.label !== label) {
            changed = true;
            return { ...f, label };
          }
          return f;
        });
        if (!changed) return prev;
        commit(updated);
        return updated;
      });
    },
    [commit],
  );

  const setPinned = useCallback(
    (id: string, pinned: boolean) => {
      setFavorites(prev => {
        let changed = false;
        const updated = prev.map(f => {
          if (f.id !== id) return f;
          const cur = !!f.pinned;
          if (cur === pinned) return f;
          changed = true;
          return { ...f, pinned };
        });
        if (!changed) return prev;
        commit(updated);
        return updated;
      });
    },
    [commit],
  );

  const reorderNavPins = useCallback(
    (navIds: string[]) => {
      setFavorites(prev => {
        const updated = withNavPinOrder(prev, navIds);
        if (updated === prev) return prev;
        commit(updated);
        return updated;
      });
    },
    [commit],
  );

  const reorderFavorites = useCallback(
    (ids: string[]) => {
      setFavorites(prev => {
        const updated = withFavoriteOrder(prev, ids);
        if (updated === prev) return prev;
        commit(updated);
        return updated;
      });
    },
    [commit],
  );

  const value = useMemo<FavoritesContextValue>(() => {
    const pinnedNavIds = new Set<string>();
    for (const f of favorites) {
      if (f.pinned && f.type === 'nav' && f.navId) pinnedNavIds.add(f.navId);
    }
    return {
      favorites,
      addFavorite,
      removeFavorite,
      toggleFavorite,
      isFavorite: (id: string) => favorites.some(f => f.id === id),
      clearFavorites,
      refreshLabel,
      setPinned,
      isPinned: (id: string) => favorites.some(f => f.id === id && !!f.pinned),
      pinnedNavIds,
      reorderNavPins,
      reorderFavorites,
    };
  }, [favorites, addFavorite, removeFavorite, toggleFavorite, clearFavorites, refreshLabel, setPinned, reorderNavPins, reorderFavorites]);

  return (
    <FavoritesContext.Provider value={value}>
      {children}
    </FavoritesContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Access shared favorites state.
 *
 * Must be used inside `<FavoritesProvider>`.
 */
export function useFavorites(): FavoritesContextValue {
  const ctx = useContext(FavoritesContext);
  if (!ctx) {
    // Graceful fallback: when a consumer is rendered outside a
    // FavoritesProvider — common in unit tests that only need to assert on
    // navigation rendering — return a no-op implementation rather than crash.
    return {
      favorites: [],
      addFavorite: () => {},
      removeFavorite: () => {},
      toggleFavorite: () => {},
      isFavorite: () => false,
      clearFavorites: () => {},
      refreshLabel: () => {},
      setPinned: () => {},
      isPinned: () => false,
      pinnedNavIds: new Set<string>(),
      reorderNavPins: () => {},
      reorderFavorites: () => {},
    };
  }
  return ctx;
}

