// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { useCallback, useSyncExternalStore } from 'react';
import type { ConnectionState } from '@object-ui/data-objectstack';

/**
 * The data adapter's connection state, for a frame that draws
 * `ConnectionBanner`: its current answer, then each change it reports.
 * `undefined` with no adapter, or one that reports none.
 */
export function useAdapterConnectionState(dataSource: unknown): ConnectionState | undefined {
  const adapter = dataSource as {
    getConnectionState?: () => ConnectionState;
    onConnectionStateChange?: (listener: (event: { state: ConnectionState }) => void) => () => void;
  } | null;
  const subscribe = useCallback(
    (onChange: () => void) => adapter?.onConnectionStateChange?.(() => onChange()) ?? (() => {}),
    [adapter],
  );
  const read = useCallback(() => adapter?.getConnectionState?.(), [adapter]);
  return useSyncExternalStore(subscribe, read, read);
}
