// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39927 — what a route skeleton says once the route has been
 * loading for about {@link ROUTE_SLOW_LOAD_MS}.
 *
 * Before the threshold it says nothing. Past it, a quiet line under the
 * skeleton:
 * - 「Loading slowly, retrying…」 only while the data adapter reports a retry
 *   (`reconnecting`: its retry window is open, the state the chrome's banner
 *   already names 「Reconnecting…」);
 * - otherwise the neutral 「Still loading」.
 * When the adapter reports `error` (its retry window is spent and the server
 * still does not answer), the skeleton gives way to an error state with Retry,
 * which reloads the page: every read of the route is asked again. No copy is
 * drawn that does not match one of these states.
 *
 * Before the adapter has connected the console provides none (the provider
 * publishes it once `connect()` resolves). The boot frame then reads the first
 * connection (`BootConnectionCtx`, objectstack#40028): the same lines over the
 * boot's discovery retries, and once those are over an error state whose Retry
 * starts that connection again without a page reload. That error is final and
 * has done its own waiting, so it is drawn at once, threshold or not, in the
 * words of `LoadingScreen`'s error block, with the sentence for what failed
 * (objectstack#42717).
 */

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button, DataErrorState } from '@object-ui/components';
import { useAdapter } from '@object-ui/react';
import { useObjectTranslation } from '@object-ui/i18n';
import type { ConnectionState } from '@object-ui/types';
import { getStartupStrings } from '../chrome/LoadingScreen.js';
import { bootFailureText, useBootConnection, type BootConnectionSource, type BootFailure } from '../providers/bootConnection.js';

/** How long a route loads before its skeleton says so. */
export const ROUTE_SLOW_LOAD_MS = 10_000;

/**
 * The data adapter's connection state: the provided adapter's, else the one
 * still making the first connection (objectstack#40028); `undefined` with
 * neither. `retry` is what the error state's Retry does: a page reload for a
 * connected adapter, a new first connection for one that never connected.
 * `bootError` is what a failed first connection reports, else `null`.
 */
function useAdapterConnectionState(): {
  state: ConnectionState | undefined;
  retry: () => void;
  bootError: BootFailure | null;
} {
  const provided = useAdapter() as BootConnectionSource | null;
  const boot = useBootConnection();
  const adapter = provided ?? boot?.adapter ?? null;
  const subscribe = useCallback(
    (onChange: () => void) => adapter?.onConnectionStateChange?.(() => onChange()) ?? (() => {}),
    [adapter],
  );
  const read = useCallback(() => adapter?.getConnectionState?.(), [adapter]);
  const state = useSyncExternalStore(subscribe, read, read);
  const first = provided ? null : boot;
  return { state, retry: first?.retry ?? reloadPage, bootError: first?.error ?? null };
}

function reloadPage() {
  window.location.reload();
}

/** True once {@link ROUTE_SLOW_LOAD_MS} has passed since the first mount. */
function useSlowLoad(): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), ROUTE_SLOW_LOAD_MS);
    return () => clearTimeout(id);
  }, []);
  return slow;
}

/** The quiet line under a skeleton (see the module note). */
export function RouteSlowLoadLine({ retrying }: { retrying: boolean }) {
  const { t } = useObjectTranslation();
  return (
    <p
      role="status"
      aria-live="polite"
      data-testid="route-slow-load-line"
      data-retrying={retrying ? '' : undefined}
      className="px-4 py-3 text-center text-xs text-muted-foreground"
    >
      {retrying
        ? t('console.routeLoad.retrying', { defaultValue: 'Loading slowly, retrying…' })
        : t('console.routeLoad.stillLoading', { defaultValue: 'Still loading' })}
    </p>
  );
}

/**
 * A route skeleton with what it says past the threshold: `children` (the
 * skeleton) and, once slow, the line under it — or, once the adapter reports
 * `error` or the first connection has failed, the error state in its place.
 */
export function RouteSlowLoad({ children }: { children: ReactNode }) {
  const { t, language } = useObjectTranslation();
  const slow = useSlowLoad();
  const { state, retry, bootError } = useAdapterConnectionState();
  if (bootError !== null || (slow && state === 'error')) {
    return (
      <DataErrorState
        data-testid="route-load-failed"
        className="h-full min-h-[200px] p-8"
        title={
          bootError !== null
            ? t('console.error.connectionFailed', { defaultValue: 'Cannot connect to server' })
            : t('console.routeLoad.failed', {
                defaultValue: 'The server did not answer, so this page could not be loaded.',
              })
        }
        message={bootError === null ? undefined : bootFailureText(bootError, getStartupStrings(language))}
      >
        <Button variant="outline" size="sm" data-testid="route-load-failed-retry" onClick={retry}>
          {t('common.retry', { defaultValue: 'Retry' })}
        </Button>
      </DataErrorState>
    );
  }
  return (
    <>
      {children}
      {slow && <RouteSlowLoadLine retrying={state === 'reconnecting'} />}
    </>
  );
}
