// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40028 — the console's FIRST connection to the server, while it
 * is still out.
 *
 * `AdapterProvider` publishes the data adapter (`AdapterCtx`) only once its
 * `connect()` resolves: everything that reads it may assume a connected
 * adapter, and the console's readiness gate waits on it in the boot frame.
 * The state of the connection being made rides here instead, with a way to
 * start it again, so the boot frame (its route skeleton, or `LoadingScreen`)
 * can say what that connection is doing: its retry window
 * (`./bootDiscovery.ts`), and the error once the retries are spent. Nothing
 * else sees an unconnected adapter.
 *
 * `null` once connected, and in a host with no `AdapterProvider`.
 */

import { createContext, useContext } from 'react';
import type { ConnectionState } from '@object-ui/types';

/** What the boot frame reads of a connection: a connected adapter has the same two members. */
export interface BootConnectionSource {
  getConnectionState?: () => ConnectionState;
  onConnectionStateChange?: (listener: (event: { state: ConnectionState }) => void) => () => void;
}

export interface BootConnection {
  /** Where the first connection stands. `error` is final: only `retry` leaves it. */
  adapter: BootConnectionSource;
  /** What the error block says once the connection failed, else `null`. */
  error: string | null;
  /** Starts the first connection again (a new adapter and a fresh retry window), without a page reload. */
  retry: () => void;
}

export const BootConnectionCtx = createContext<BootConnection | null>(null);

/** The first connection while it is out (see the module note), else `null`. */
export function useBootConnection(): BootConnection | null {
  return useContext(BootConnectionCtx);
}
