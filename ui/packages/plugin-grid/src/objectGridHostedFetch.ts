/**
 * The hand-off between a host list and a grid that runs its own fetch
 * (objectstack#42687): `ListView` hands a server-grouped grid no rows and sends
 * no window of its own, so the grid's answer is the only one there is. The list
 * needs it to draw its own empty state (which knows the reader's search and
 * filters) and its own error panel, and the grid needs the list's refresh.
 */

import { useEffect } from 'react';

/**
 * How the grid's own load stands:
 * - `loading`: nothing in hand to draw yet;
 * - `refreshing`: asked again, the last answer stays on screen;
 * - `ready`: rows or groups are drawn;
 * - `empty`: answered, and the query matched nothing;
 * - `failed`: refused or failed, with its `error`.
 */
export type ObjectGridHostedLoad =
  | { status: 'loading' | 'refreshing' | 'ready' | 'empty'; error: null }
  | { status: 'failed'; error: Error };

/** What a host list hands a grid that fetches for it. A RUNTIME prop, never authored metadata. */
export interface ObjectGridHostedFetch {
  /** The host's refresh signal: any change asks the grid's queries again. */
  reloadKey: string;
  /**
   * How the grid's load stands, told after every render of the grid. The host
   * keeps its own state when the report equals the one it holds.
   */
  onLoadChange: (load: ObjectGridHostedLoad) => void;
}

/** The {@link ObjectGridHostedLoad} the grid's own state amounts to. */
export function hostedLoadOf({ error, firstLoad, asking, drawsNothing }: {
  error: Error | null;
  /** The grid draws its first-load spinner. */
  firstLoad: boolean;
  /** A read is in flight. */
  asking: boolean;
  /** No row (no group, when grouped) to draw. */
  drawsNothing: boolean;
}): ObjectGridHostedLoad {
  if (error) return { status: 'failed', error };
  if (firstLoad) return { status: 'loading', error: null };
  if (asking) return { status: 'refreshing', error: null };
  return { status: drawsNothing ? 'empty' : 'ready', error: null };
}

/**
 * Tells the host how the load stands. After EVERY render, on purpose: a host
 * that dropped an answer (it asked again in the commit the answer landed in)
 * renders the grid again and is told again, where a report keyed on its own
 * content would leave it waiting for a change that never comes.
 */
export function useHostedLoadReport(hostedFetch: ObjectGridHostedFetch | undefined, load: ObjectGridHostedLoad): void {
  useEffect(() => {
    hostedFetch?.onLoadChange(load);
  });
}
