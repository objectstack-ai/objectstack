// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40028 — the console's FIRST connection to the server, while it
 * is still out.
 *
 * `AdapterProvider` publishes the data adapter (`AdapterCtx`) only once its
 * `connect()` resolves: everything that reads it may assume a connected
 * adapter, and the console's readiness gate waits on it in the boot frame.
 * The adapter that is still connecting rides here instead, with a way to
 * start the connection again, so the boot frame's route skeleton can say what
 * that connection is doing (its retry window, and the error once the retries
 * are spent) without anything else seeing an unconnected adapter.
 *
 * `null` once connected, and in a host with no `AdapterProvider`.
 */

import { createContext, useContext } from 'react';
import type { ConnectionState } from '@object-ui/types';

/** What the boot frame reads off the adapter that is still connecting. */
export interface BootConnectionSource {
  getConnectionState?: () => ConnectionState;
  onConnectionStateChange?: (listener: (event: { state: ConnectionState }) => void) => () => void;
}

export interface BootConnection {
  /** The adapter whose first `connect()` has not resolved. */
  adapter: BootConnectionSource;
  /** Starts the first connection again (a new adapter), without a page reload. */
  retry: () => void;
}

export const BootConnectionCtx = createContext<BootConnection | null>(null);

/** The first connection while it is out (see the module note), else `null`. */
export function useBootConnection(): BootConnection | null {
  return useContext(BootConnectionCtx);
}
