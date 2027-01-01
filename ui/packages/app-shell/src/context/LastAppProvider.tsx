/**
 * LastAppProvider
 *
 * The app this person last had open (objectstack#35881): where a sign-in
 * lands, on a phone and, since objectstack#36732, on a desktop. On a phone it comes first, ahead of the app the product
 * declares as default, which applies only when there is no record yet (ruling
 * 7045309332, 「上次用的优先」). Stored per person, so it follows them to
 * another device: one `sys_user_preference` row, `ui.app.last`, holding the
 * app's key (`appIdentityKey`: its `name`, or its address where another app
 * shares that name, objectstack#43614), through the same adapter channel and the same one shared read
 * the favorites and the recent items use (objectui#12187). The browser keeps a
 * copy, scoped to the user, for the first frame and for a session with no
 * adapter.
 *
 * Written whenever an app is open, at any width: it is the person's last app,
 * not their last phone app. Read by the landing at every width
 * (`RootLandingRedirect` in the console app; from 768 px up also the retired
 * `/home` address, objectstack#36732) and by the desktop chrome's Home
 * (`useHomePath`).
 *
 * The row is written only when it does not hold the open app already, so a
 * write waits for the first read of the row (objectstack#46925, {@link
 * createLastAppWriter}).
 *
 * @module
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from '@object-ui/auth';
import {
  USER_STATE_WRITE_MAX_WAIT_MS,
  createDebouncedFlush,
  readScopedCopy,
  scopedKey,
  useOrganizationScope,
  useStorageSync,
  useUserStateAdapter,
  type UserDataAdapter,
} from './UserStateAdapters.js';

/** The preference row's key, and the browser copy's base key. */
export const LAST_APP_PREFERENCE_KEY = 'ui.app.last';

interface LastAppValue {
  /** The last app's key, or `null` when none is known. */
  lastApp: string | null;
  /**
   * Whether `lastApp` is an answer: the person's row has been read, or the
   * browser already held a copy. Before that, a landing waits rather than
   * showing the app list to someone who has a last app on the server.
   */
  settled: boolean;
  /** Record `name`, the open app's key, as the app now open. */
  rememberApp: (name: string) => void;
}

function sanitize(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first ? first : null;
}

function loadLocal(userId: string | null, orgId: string | null): string | null {
  try {
    const raw = readScopedCopy(LAST_APP_PREFERENCE_KEY, userId, orgId);
    return raw ? sanitize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveLocal(name: string, userId: string | null, orgId: string | null) {
  try {
    localStorage.setItem(scopedKey(LAST_APP_PREFERENCE_KEY, userId, orgId), JSON.stringify([name]));
  } catch {
    // storage full / privacy mode: the server row still carries it
  }
}

/**
 * The writes of one person's row, in one organization, through one adapter.
 *
 * A pick is compared with what the row holds, and written only when it differs
 * (objectstack#46925). Until the row's first read answers, that is unknown, so
 * a due write waits for the answer; the newest pick is the one compared. A read
 * that fails answers "no row", and one that stays out is waited for no longer
 * than `USER_STATE_WRITE_MAX_WAIT_MS`: either way the pick is written.
 */
function createLastAppWriter(adapter: UserDataAdapter<string> | null) {
  /** What the row holds, once read or written; `null` while unknown. */
  let stored: { name: string | null } | null = null;
  let wanted: string | null = null;
  let dropped = false;
  let announce: () => void = () => {};
  const known = new Promise<void>((resolve) => {
    announce = resolve;
  });

  const flusher = createDebouncedFlush<string>(async (name) => {
    if (!stored) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waitedEnough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, USER_STATE_WRITE_MAX_WAIT_MS);
      });
      await Promise.race([known, waitedEnough]);
      clearTimeout(timer);
    }
    // A newer pick has its own write; an equal one may have gone out meanwhile.
    if (!adapter || dropped || name !== wanted || stored?.name === name) return;
    stored = { name };
    await adapter.save([name]);
  }, 500);

  return {
    /** The first read's answer. A write, or another tab's, is newer than it. */
    answered(name: string | null) {
      stored ??= { name };
      announce();
    },
    /** Another tab recorded `name`: it writes the row, so the row holds it. */
    movedTo(name: string | null) {
      stored = { name };
      announce();
    },
    pick(name: string) {
      wanted = name;
      if (stored?.name === name) flusher.cancel();
      else if (adapter) flusher.schedule(name);
    },
    flush: flusher.flush,
    /** Write nothing more: the person or the organization is another one now. */
    drop() {
      dropped = true;
      flusher.cancel();
    },
  };
}

const LastAppContext = createContext<LastAppValue | null>(null);

export function LastAppProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  // The browser copy is kept per organization, like the server row it mirrors
  // (objectstack#36244): an app of one organization is no landing in another.
  const orgId = useOrganizationScope();
  // A list-shaped adapter, like every slot: the list holds the one name.
  const attached = useUserStateAdapter<string>('lastApp');
  // An adapter is its person's. On a sign-in as somebody else the former one
  // stays attached for a render or two, and it is not the new person's to use.
  const [owner, setOwner] = useState({ adapter: attached, userId });
  if (owner.adapter !== attached) setOwner({ adapter: attached, userId });
  const adapter = owner.adapter === attached && owner.userId === userId ? attached : null;

  const [local, setLocal] = useState<{ userId: string | null; orgId: string | null; name: string | null }>(() => ({
    userId,
    orgId,
    name: loadLocal(userId, orgId),
  }));
  const [remote, setRemote] = useState<{ adapter: unknown; name: string | null } | null>(null);
  // A pick made in this session beats any read that lands after it.
  const picked = useRef<string | null>(null);

  if (local.userId !== userId || local.orgId !== orgId) {
    // Adjusted while rendering, on the signed-in user or organization changing.
    setLocal({ userId, orgId, name: loadLocal(userId, orgId) });
    picked.current = null;
  }

  // One writer per person, organization and adapter: what it knows of the row,
  // and a pick it still holds, belong to that row alone.
  const scope = scopedKey(LAST_APP_PREFERENCE_KEY, userId, orgId);
  const writer = useMemo(() => ({ scope, ...createLastAppWriter(adapter) }), [adapter, scope]);

  useStorageSync<string[]>(scope, (value) => {
    const name = sanitize(value);
    setLocal({ userId, orgId, name });
    writer.movedTo(name);
  });

  // Set in the layout phase, so the cleanup below already reads the new scope.
  const currentScope = useRef(scope);
  useLayoutEffect(() => {
    currentScope.current = scope;
  }, [scope]);
  useEffect(
    () => () => {
      // Another person or organization: a late write would go out as theirs.
      // The pick is still in the former scope's browser copy.
      if (currentScope.current !== writer.scope) writer.drop();
      else void writer.flush();
    },
    [writer],
  );

  useEffect(() => {
    if (!adapter) return;
    let cancelled = false;
    void adapter
      .load()
      .catch(() => [])
      .then((items) => {
        const name = sanitize(items);
        // Also after a cleanup: a flushed pick may be waiting for the answer.
        writer.answered(name);
        if (cancelled) return;
        setRemote({ adapter, name });
        if (name && !picked.current) saveLocal(name, userId, orgId);
      });
    return () => {
      cancelled = true;
    };
  }, [adapter, writer, userId, orgId]);

  const rememberApp = useCallback(
    (name: string) => {
      if (!name) return;
      picked.current = name;
      setLocal((prev) =>
        prev.name === name && prev.userId === userId && prev.orgId === orgId ? prev : { userId, orgId, name },
      );
      if (loadLocal(userId, orgId) !== name) saveLocal(name, userId, orgId);
      writer.pick(name);
    },
    [userId, orgId, writer],
  );

  const remoteName = remote && remote.adapter === adapter ? remote.name : null;
  const remoteRead = !!remote && remote.adapter === adapter;
  const lastApp = picked.current ?? remoteName ?? local.name;
  const settled = remoteRead || local.name !== null || picked.current !== null;

  const value = useMemo<LastAppValue>(
    () => ({ lastApp, settled, rememberApp }),
    [lastApp, settled, rememberApp],
  );
  return <LastAppContext.Provider value={value}>{children}</LastAppContext.Provider>;
}

/** Outside a provider (unit tests, previews): nothing known, nothing kept. */
const NO_LAST_APP: LastAppValue = { lastApp: null, settled: true, rememberApp: () => {} };

/** The person's last app, and the write that records the app now open. */
export function useLastApp(): LastAppValue {
  return useContext(LastAppContext) ?? NO_LAST_APP;
}
