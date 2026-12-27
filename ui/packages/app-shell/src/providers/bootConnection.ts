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

/** Why the first connection failed. Facts, not a sentence: the frame that draws it knows the language. */
export type BootFailure =
  /** No usable answer within the retry window; `status` when the last try was answered. */
  | { kind: 'notAnswering'; seconds: number; status?: number }
  /** A 4xx: the server decided. */
  | { kind: 'refused'; status: number }
  /** Discovery answered, and the console could not use the answer. */
  | { kind: 'unreadable' };

/** The `console.error` texts a {@link BootFailure} is written with. */
export interface BootFailureStrings {
  error: { notAnswering: string; notAnsweringStatus: string; refusedStatus: string; unreadable: string };
}

/**
 * The sentence the error block draws for `failure`. The texts are handed in
 * already resolved, because the boot reads its copy off the resident pack and
 * not through `t()` (`LoadingScreen.tsx`, "NO ENGLISH BEFORE THE LOCALE").
 */
export function bootFailureText(failure: BootFailure, strings: BootFailureStrings): string {
  switch (failure.kind) {
    case 'notAnswering':
      return failure.status === undefined
        ? fill(strings.error.notAnswering, { seconds: failure.seconds })
        : fill(strings.error.notAnsweringStatus, { seconds: failure.seconds, status: failure.status });
    case 'refused':
      return fill(strings.error.refusedStatus, { status: failure.status });
    case 'unreadable':
      return strings.error.unreadable;
  }
}

function fill(text: string, values: Record<string, number>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (hole, name: string) => (name in values ? String(values[name]) : hole));
}

export interface BootConnection {
  /** Where the first connection stands. `error` is final: only `retry` leaves it. */
  adapter: BootConnectionSource;
  /** Why the connection failed, once it has, else `null`. */
  error: BootFailure | null;
  /** Starts the first connection again (a new adapter and a fresh retry window), without a page reload. */
  retry: () => void;
}

export const BootConnectionCtx = createContext<BootConnection | null>(null);

/** The first connection while it is out (see the module note), else `null`. */
export function useBootConnection(): BootConnection | null {
  return useContext(BootConnectionCtx);
}
