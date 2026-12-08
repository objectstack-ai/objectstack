// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * LandingPreferenceProvider
 *
 * Where this person wants to start after signing in (objectstack#39887): the
 * workbench, or the app they used last. One `sys_user_preference` row,
 * `ui.landing`, through the same adapter channel and the same one shared read
 * as the other console preferences (objectui#12187). The browser keeps a copy,
 * scoped to the user and organization, for the first frame and for a session
 * with no adapter.
 *
 * Read by both landing resolvers — `resolveLandingPath` (`/` and `/home`, in
 * the console app) and `resolveHomePath` (the chrome's Home) — where it sits
 * after the product's `isDefault` and a held permission set's `default_on`,
 * and before the plain order: `workbench` puts the workbench ahead of the last
 * app, `last_app` keeps the order as it is. With no stored choice the order is
 * the one every person had before this preference: the last app, then the
 * workbench. The row is written only when the person picks, never to record
 * the default.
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
import type { LandingPreference } from '../utils/homePath.js';

/** The preference row's key, and the browser copy's base key. */
export const LANDING_PREFERENCE_KEY = 'ui.landing';

/**
 * Where a sign-in starts: `workbench` — the workbench, ahead of the last app;
 * `last_app` — the app used last, as before. Spelled once, beside the resolver
 * (`utils/homePath.ts`).
 */
export type { LandingPreference };

const LANDING_PREFERENCES: ReadonlySet<string> = new Set<LandingPreference>(['workbench', 'last_app']);

/**
 * The stored value: the row is a list holding one word (the adapter's list
 * shape, as `ui.app.last` holds one name). `null` when nothing usable is
 * stored, so the plain order applies.
 */
export function readLandingPreference(value: unknown): LandingPreference | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && LANDING_PREFERENCES.has(first) ? (first as LandingPreference) : null;
}

export interface LandingPreferenceValue {
  /** The person's choice, or `null` when they have made none. */
  landing: LandingPreference | null;
  /**
   * Whether `landing` is an answer: the person's row has been read, or the
   * browser already held a copy. Before that, `/` waits rather than landing
   * someone who chose the workbench in their last app.
   */
  settled: boolean;
  /** Keep a choice. */
  setLanding: (landing: LandingPreference) => void;
}

function loadLocal(userId: string | null, orgId: string | null): LandingPreference | null {
  try {
    const raw = readScopedCopy(LANDING_PREFERENCE_KEY, userId, orgId);
    return raw ? readLandingPreference(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveLocal(landing: LandingPreference, userId: string | null, orgId: string | null) {
  try {
    localStorage.setItem(scopedKey(LANDING_PREFERENCE_KEY, userId, orgId), JSON.stringify([landing]));
  } catch {
    // storage full / privacy mode: the server row still carries it
  }
}

const LandingPreferenceContext = createContext<LandingPreferenceValue | null>(null);

export function LandingPreferenceProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  // Kept per organization, like the server row it mirrors (objectstack#36244).
  const orgId = useOrganizationScope();
  const adapter = useUserStateAdapter<LandingPreference>('landing');

  const [local, setLocal] = useState<{ userId: string | null; orgId: string | null; landing: LandingPreference | null }>(
    () => ({ userId, orgId, landing: loadLocal(userId, orgId) }),
  );
  const [remote, setRemote] = useState<{ adapter: unknown; landing: LandingPreference | null } | null>(null);
  // A pick made in this session beats any read that lands after it.
  const [picked, setPicked] = useState<LandingPreference | null>(null);
  const pickedRef = useRef<LandingPreference | null>(null);
  useEffect(() => {
    pickedRef.current = picked;
  }, [picked]);

  if (local.userId !== userId || local.orgId !== orgId) {
    // Adjusted while rendering, on the signed-in user or organization changing.
    setLocal({ userId, orgId, landing: loadLocal(userId, orgId) });
    setPicked(null);
  }

  useStorageSync<unknown>(scopedKey(LANDING_PREFERENCE_KEY, userId, orgId), (value) => {
    setLocal({ userId, orgId, landing: readLandingPreference(value) });
    setPicked(null);
  });

  const flusher = useMemo(
    () =>
      createDebouncedFlush<LandingPreference[]>(async (items) => {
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
        const landing = readLandingPreference(items);
        setRemote({ adapter, landing });
        if (landing && !pickedRef.current) saveLocal(landing, userId, orgId);
      });
    return () => {
      cancelled = true;
    };
  }, [adapter, userId, orgId]);

  const remoteRead = !!remote && remote.adapter === adapter;
  const remoteLanding = remoteRead ? remote.landing : null;
  const landing = picked ?? remoteLanding ?? local.landing;
  const settled = remoteRead || local.landing !== null || picked !== null;

  const setLanding = useCallback(
    (next: LandingPreference) => {
      if (!LANDING_PREFERENCES.has(next) || next === landing) return;
      setPicked(next);
      saveLocal(next, userId, orgId);
      if (adapter) flusher.schedule([next]);
    },
    [landing, userId, orgId, adapter, flusher],
  );

  const value = useMemo<LandingPreferenceValue>(
    () => ({ landing, settled, setLanding }),
    [landing, settled, setLanding],
  );
  return <LandingPreferenceContext.Provider value={value}>{children}</LandingPreferenceContext.Provider>;
}

/** Outside a provider (unit tests, previews): no choice, nothing kept. */
const NO_LANDING_PREFERENCE: LandingPreferenceValue = { landing: null, settled: true, setLanding: () => {} };

/** The person's landing choice, and the write that keeps a new one. */
export function useLandingPreference(): LandingPreferenceValue {
  return useContext(LandingPreferenceContext) ?? NO_LANDING_PREFERENCE;
}
