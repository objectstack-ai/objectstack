/**
 * ObjectUI Layout
 * Copyright (c) 2024-present ObjectStack Inc.
 */

/**
 * A navigation group's open state, remembered per user in the browser
 * (objectstack#39054, rulings 4 and D3 of the Setup navigation epic
 * objectstack#39050).
 *
 * What decides whether a group is open, in this order:
 *
 * 1. The group holds the current route: it opens. On first view that is
 *    `groupOpensOnFirstView`'s rule 1 (objectui#13336); afterwards, every time
 *    the active entry changes to one inside a closed group (a link, Back, a
 *    jump from the command palette), the group opens again. Opening it for the
 *    route is not the user's choice, so it is never written down: reload on a
 *    page outside the group and it is as the user last left it.
 * 2. The user's own toggle, remembered for this user, this app and this group.
 *    It wins over the author's `expanded` (and the legacy `defaultOpen`), in
 *    either direction.
 * 3. Otherwise the author's declaration, then open (`groupOpensOnFirstView`'s
 *    rules 2 and 3). A group's length never decides: count-based collapse stays
 *    removed (objectui#13336).
 *
 * The key is built only from what the renderer is already handed, so nothing
 * here widens `@object-ui/layout`'s public surface (this module is not exported
 * from the package index):
 *
 * - the user is `templateContext.currentUserId`, the signed-in user the shell
 *   passes for nav templates;
 * - the app is the renderer's `basePath`, the app's address (`/apps/<segment>`
 *   in the console; the empty path is the Home sidebar);
 * - the group is its navigation `id`.
 *
 * With no signed-in user there is no key, and nothing is read or written: the
 * group follows the route and the author, as it did before. The user is never
 * dropped from a key, so one person's choice never reaches another person on a
 * shared browser.
 *
 * Storage that throws (a private window, blocked site data, a full quota) is
 * read as "nothing remembered" and a failed write is dropped: the sidebar
 * draws with the author's defaults and toggles still work for the session.
 * Browser-local by ruling: no server preference, no sync between devices.
 */

import { useCallback, useState } from 'react';

/** The localStorage key family this module owns. */
export const NAV_GROUP_OPEN_STORAGE_PREFIX = 'nav-group-open';

const OPEN = 'open';
const CLOSED = 'closed';

/**
 * The localStorage key of one user's open state for one group of one app;
 * `null` with no signed-in user or no group id, which keeps no entry.
 */
export function navGroupOpenStorageKey(
  userId: string | null | undefined,
  basePath: string,
  groupId: string | undefined,
): string | null {
  if (!userId || !groupId) return null;
  return `${NAV_GROUP_OPEN_STORAGE_PREFIX}:${userId}:${basePath || '/'}:${groupId}`;
}

/** The remembered state under `key`: `null` when none is, or storage cannot be read. */
export function readRememberedGroupOpen(key: string | null): boolean | null {
  if (!key || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === OPEN) return true;
    if (raw === CLOSED) return false;
    return null;
  } catch {
    // Private mode / blocked storage: nothing remembered, the author's default applies.
    return null;
  }
}

/** Remembers `open` under `key`; a storage failure drops the write and nothing else. */
export function rememberGroupOpen(key: string | null, open: boolean): void {
  if (!key || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, open ? OPEN : CLOSED);
  } catch {
    // Private mode / quota: the choice holds for this session only.
  }
}

export interface RememberedGroupOpenInput {
  /** Whether the row is a group at all; every other row keeps no open state. */
  isGroup: boolean;
  /** {@link navGroupOpenStorageKey} for the group, `null` when nothing is kept. */
  storageKey: string | null;
  /** Whether the group holds the active entry. */
  holdsActive: boolean;
  /** `groupOpensOnFirstView` for the group: the route's and the author's answer. */
  firstView: boolean;
  /** The active entry's id: a change of it is a change of route. */
  activeNavId: string | null;
}

/**
 * A group's open state and the toggle that remembers it, decided in the order
 * this module's header gives.
 *
 * The route and the key are followed by comparing them with the values the
 * state was last decided for, during render (React's "adjusting state when a
 * prop changes"), not in an effect: an effect would paint the group closed for
 * one frame before opening it. Only a group tracks them, so a route change
 * costs no second render on the leaf rows.
 */
export function useRememberedGroupOpen({
  isGroup,
  storageKey,
  holdsActive,
  firstView,
  activeNavId,
}: RememberedGroupOpenInput): [boolean, (open: boolean) => void] {
  const decide = () => holdsActive || (readRememberedGroupOpen(storageKey) ?? firstView);
  const [isOpen, setIsOpen] = useState(decide);
  const [decidedFor, setDecidedFor] = useState({ storageKey, activeNavId });

  if (isGroup && decidedFor.storageKey !== storageKey) {
    // Another user signed in, or the same group id in another app: that key's
    // own answer, from scratch.
    setDecidedFor({ storageKey, activeNavId });
    setIsOpen(decide());
  } else if (isGroup && decidedFor.activeNavId !== activeNavId) {
    // The route moved. Into this group: open it, without writing anything down.
    // Anywhere else: leave the group as the user has it.
    setDecidedFor({ storageKey, activeNavId });
    if (holdsActive && !isOpen) setIsOpen(true);
  }

  const onOpenChange = useCallback(
    (open: boolean) => {
      setIsOpen(open);
      rememberGroupOpen(storageKey, open);
    },
    [storageKey],
  );

  return [isOpen, onOpenChange];
}
