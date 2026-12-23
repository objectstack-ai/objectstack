/**
 * How the load of a grouped grid that fetches for this list stands
 * (objectstack#42687). `ListView` sends no window for a grid that groups on the
 * server, so the grid's own answer (`hostedFetch.onLoadChange`) is what the
 * list draws its empty state, its error panel and its busy marks from.
 */

import * as React from 'react';
import type { ObjectGridComponentProps } from '@object-ui/plugin-grid';

export type GroupedGridHostedFetch = NonNullable<ObjectGridComponentProps['hostedFetch']>;
type GroupedGridLoad = Parameters<GroupedGridHostedFetch['onLoadChange']>[0];

export interface GroupedGridLoadState {
  /** The grid is asking, for the first time or again. */
  busy: boolean;
  /** The grid is asking again and its last answer stays drawn: the list draws its refresh bar over it. */
  refreshing: boolean;
  /** The grid answered that the query matches nothing: the list draws its empty state. */
  empty: boolean;
  /** What the grid told. */
  report: (status: GroupedGridLoad['status']) => void;
  /** The list asks again: a grid whose empty or failed answer replaced it is drawn anew. */
  askAgain: () => void;
}

/**
 * @param owned The grid fetches for the list (`gridOwnsGroupedFetch`).
 * @param onHandedBack The list fetches for itself again, with no rows in hand.
 * Called during render, when `owned` changes, so no frame draws an empty list
 * between the two; it may only set the caller's own state.
 */
export function useGroupedGridLoad(owned: boolean, onHandedBack: () => void): GroupedGridLoadState {
  const [status, setStatus] = React.useState<GroupedGridLoad['status']>('loading');
  const [wasOwned, setWasOwned] = React.useState(owned);
  if (wasOwned !== owned) {
    setWasOwned(owned);
    setStatus('loading');
    if (!owned) onHandedBack();
  }
  const report = React.useCallback((next: GroupedGridLoad['status']) => setStatus(next), []);
  const askAgain = React.useCallback(
    () => setStatus((held) => (held === 'empty' || held === 'failed' ? 'loading' : held)),
    [],
  );
  return {
    busy: owned && (status === 'loading' || status === 'refreshing'),
    refreshing: owned && status === 'refreshing',
    empty: owned && status === 'empty',
    report,
    askAgain,
  };
}
