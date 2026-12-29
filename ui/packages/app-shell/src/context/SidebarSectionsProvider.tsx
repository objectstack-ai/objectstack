// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * SidebarSectionsProvider
 *
 * Whether the sidebar's Favorites and Recent sections, and the home menu's
 * Apps (objectstack#46560), are open (objectstack#39948). One choice per person, the same in every app:
 * one `sys_user_preference` row, `ui.sidebar.sections`, through the same
 * adapter channel and the same one shared read as the other console
 * preferences (objectui#12187). The browser keeps a copy, scoped to the user
 * and organization, for the first frame and for a session with no adapter.
 *
 * With no stored choice, Favorites and Apps are open and Recent is closed. The row is
 * written only when the person toggles a section, never to record the
 * defaults, so a fresh member has no row until they choose.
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
import {
  createDebouncedFlush,
  readScopedCopy,
  scopedKey,
  useOrganizationScope,
  useStorageSync,
  useUserStateAdapter,
} from './UserStateAdapters.js';

/** The preference row's key, and the browser copy's base key. */
export const SIDEBAR_SECTIONS_PREFERENCE_KEY = 'ui.sidebar.sections';

/** The sidebar sections whose open state is kept. */
export type SidebarSection = 'favorites' | 'recent' | 'apps';

/** Each section's open state: `true` is open. */
export type SidebarSectionsState = Readonly<Record<SidebarSection, boolean>>;

/** What a person who never toggled a section sees. */
export const DEFAULT_SIDEBAR_SECTIONS: SidebarSectionsState = { favorites: true, recent: false, apps: true };

export interface SidebarSectionsValue {
  sections: SidebarSectionsState;
  /** Open or close one section, and keep the choice. */
  setSectionOpen: (section: SidebarSection, open: boolean) => void;
}

/**
 * The stored value, read leniently: the row is a list holding one object (the
 * adapter's list shape, as `ui.app.last` holds one name); a section the object
 * does not name as a boolean keeps its default. `null` when nothing usable is
 * stored, so the defaults apply.
 */
export function readSidebarSections(value: unknown): SidebarSectionsState | null {
  const first = Array.isArray(value) ? value[0] : value;
  if (!first || typeof first !== 'object') return null;
  const stored = first as Partial<Record<SidebarSection, unknown>>;
  return {
    favorites: typeof stored.favorites === 'boolean' ? stored.favorites : DEFAULT_SIDEBAR_SECTIONS.favorites,
    recent: typeof stored.recent === 'boolean' ? stored.recent : DEFAULT_SIDEBAR_SECTIONS.recent,
    apps: typeof stored.apps === 'boolean' ? stored.apps : DEFAULT_SIDEBAR_SECTIONS.apps,
  };
}

function loadLocal(userId: string | null, orgId: string | null): SidebarSectionsState | null {
  try {
    const raw = readScopedCopy(SIDEBAR_SECTIONS_PREFERENCE_KEY, userId, orgId);
    return raw ? readSidebarSections(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveLocal(sections: SidebarSectionsState, userId: string | null, orgId: string | null) {
  try {
    localStorage.setItem(scopedKey(SIDEBAR_SECTIONS_PREFERENCE_KEY, userId, orgId), JSON.stringify([sections]));
  } catch {
    // storage full / privacy mode: the server row still carries it
  }
}

const SidebarSectionsContext = createContext<SidebarSectionsValue | null>(null);

export function SidebarSectionsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const orgId = useOrganizationScope();
  const adapter = useUserStateAdapter<SidebarSectionsState>('sidebarSections');

  const [local, setLocal] = useState<{ userId: string | null; orgId: string | null; sections: SidebarSectionsState | null }>(
    () => ({ userId, orgId, sections: loadLocal(userId, orgId) }),
  );
  const [remote, setRemote] = useState<{ adapter: unknown; sections: SidebarSectionsState | null } | null>(null);
  // A toggle made in this session beats any read that lands after it.
  const [picked, setPicked] = useState<SidebarSectionsState | null>(null);
  const pickedRef = useRef<SidebarSectionsState | null>(null);
  useEffect(() => {
    pickedRef.current = picked;
  }, [picked]);

  if (local.userId !== userId || local.orgId !== orgId) {
    // Adjusted while rendering, on the signed-in user or organization changing.
    setLocal({ userId, orgId, sections: loadLocal(userId, orgId) });
    setPicked(null);
  }

  useStorageSync<unknown>(scopedKey(SIDEBAR_SECTIONS_PREFERENCE_KEY, userId, orgId), (value) => {
    setLocal({ userId, orgId, sections: readSidebarSections(value) });
    setPicked(null);
  });

  const flusher = useMemo(
    () =>
      createDebouncedFlush<SidebarSectionsState[]>(async (items) => {
        if (adapter) await adapter.save(items);
      }, 500),
    [adapter],
  );
  useEffect(() => () => void flusher.flush(), [flusher]);

  useEffect(() => {
    if (!adapter) return;
    let cancelled = false;
    void adapter
      .load()
      .catch(() => [])
      .then((items) => {
        if (cancelled) return;
        const sections = readSidebarSections(items);
        setRemote({ adapter, sections });
        if (sections && !pickedRef.current) saveLocal(sections, userId, orgId);
      });
    return () => {
      cancelled = true;
    };
  }, [adapter, userId, orgId]);

  const remoteSections = remote && remote.adapter === adapter ? remote.sections : null;
  const sections = picked ?? remoteSections ?? local.sections ?? DEFAULT_SIDEBAR_SECTIONS;

  const setSectionOpen = useCallback(
    (section: SidebarSection, open: boolean) => {
      if (sections[section] === open) return;
      const next: SidebarSectionsState = { ...sections, [section]: open };
      setPicked(next);
      saveLocal(next, userId, orgId);
      if (adapter) flusher.schedule([next]);
    },
    [sections, userId, orgId, adapter, flusher],
  );

  const value = useMemo<SidebarSectionsValue>(() => ({ sections, setSectionOpen }), [sections, setSectionOpen]);
  return <SidebarSectionsContext.Provider value={value}>{children}</SidebarSectionsContext.Provider>;
}

/**
 * The sections' open state and the toggle that keeps it. Outside a provider
 * (unit tests, previews) the defaults apply and a toggle lasts as long as the
 * caller: nothing is kept.
 */
export function useSidebarSections(): SidebarSectionsValue {
  const kept = useContext(SidebarSectionsContext);
  const [unkept, setUnkept] = useState<SidebarSectionsState>(DEFAULT_SIDEBAR_SECTIONS);
  const setUnkeptOpen = useCallback((section: SidebarSection, open: boolean) => {
    setUnkept((prev) => (prev[section] === open ? prev : { ...prev, [section]: open }));
  }, []);
  const fallback = useMemo<SidebarSectionsValue>(
    () => ({ sections: unkept, setSectionOpen: setUnkeptOpen }),
    [unkept, setUnkeptOpen],
  );
  return kept ?? fallback;
}
