/**
 * Which of a line grid's `defaultHidden` columns a person switched on in its
 * column chooser, remembered in this browser (objectstack#46578).
 *
 * It is the object list's own column store (`@object-ui/plugin-grid`,
 * `objectGridColumnState.ts`) with the part a line grid needs: a
 * `grid-columns-` entry in `localStorage`, holding column names only. The rules
 * are that store's. A sign-out keeps the entry for the same person while it
 * holds nothing but `shown`, and a different person signing in on this browser
 * clears it (`@object-ui/auth`, `ActiveOrganizationStorage.ts`), so the key
 * names no person. An entry that cannot be read counts as no choice.
 *
 * A stored name decides nothing by itself: the grid asks for it only on a
 * column it has, that starts hidden and that its `visibleWhen` lets in.
 */
import React from 'react';

/** The document lines a grid draws: the relationship, seen from its parent. */
export interface LineGridOf {
  parentObject: string | undefined;
  childObject: string | undefined;
  relationshipField: string | undefined;
}

/**
 * One entry per parent object and relationship, so the create form, the edit
 * form and the record page of one kind of document share a choice and two grids
 * of one child do not. `lines:` keeps it apart from a list's `OBJECT-VIEW` key.
 */
function storageKeyOf(of: LineGridOf | undefined): string | undefined {
  if (!of?.parentObject || !of.childObject || !of.relationshipField) return undefined;
  return `grid-columns-${of.parentObject}-lines:${of.childObject}.${of.relationshipField}`;
}

function readShown(key: string | undefined): ReadonlySet<string> {
  if (!key) return new Set();
  try {
    const shown = (JSON.parse(localStorage.getItem(key) ?? 'null') as { shown?: unknown } | null)?.shown;
    return new Set(Array.isArray(shown) ? shown.filter((name) => typeof name === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeShown(key: string, shown: ReadonlySet<string>): void {
  try {
    if (shown.size > 0) localStorage.setItem(key, JSON.stringify({ shown: [...shown] }));
    else localStorage.removeItem(key);
  } catch (e) {
    console.warn('Failed to persist column state:', e);
  }
}

type Listener = (key: string, shown: ReadonlySet<string>) => void;
/** The mounted grids: a record page keeps its grid while the edit form is open over it. */
const listeners = new Set<Listener>();

/**
 * The names switched on, and the toggle the chooser calls. Without `of` the
 * choice lasts as long as the grid is mounted.
 */
export function useShownColumns(of: LineGridOf | undefined): [ReadonlySet<string>, (name: string) => void] {
  const key = storageKeyOf(of);
  const [state, setState] = React.useState(() => ({ key, shown: readShown(key) }));
  let current = state;
  if (state.key !== key) {
    current = { key, shown: readShown(key) };
    setState(current);
  }
  React.useEffect(() => {
    if (!key) return;
    const listener: Listener = (changed, shown) => {
      if (changed === key) setState({ key, shown });
    };
    // The same lines in another tab; `null` when that tab cleared the store.
    const onStorage = (e: StorageEvent) => {
      if (e.key === key || e.key === null) setState({ key, shown: readShown(key) });
    };
    listeners.add(listener);
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
    };
  }, [key]);

  const { shown } = current;
  const toggle = React.useCallback(
    (name: string) => {
      const next = new Set(shown);
      if (!next.delete(name)) next.add(name);
      if (!key) return setState({ key, shown: next });
      writeShown(key, next);
      // This grid listens too.
      listeners.forEach((listener) => listener(key, next));
    },
    [key, shown],
  );
  return [shown, toggle];
}
