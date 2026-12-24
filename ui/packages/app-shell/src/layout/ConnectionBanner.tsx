// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ConnectionBanner — the content area's notice that the console is offline or
 * has lost its server connection (objectstack#36112: the desktop's top bar,
 * which carried the two chips, is gone). Silent while the browser is online
 * and the connection is up, and while the first connection is being made, so
 * an ordinary page load draws nothing.
 *
 * It also speaks for an environment that is still starting (objectstack#43217),
 * once for every view: the adapter sends their reads again meanwhile.
 * - Once the wait passes {@link ROUTE_SLOW_LOAD_MS}, the boot's own line,
 *   「Waking up your system」. A shorter wait draws nothing.
 * - Once the adapter gives up, that the environment cannot be reached, with
 *   Retry and the server's error code behind Details. Retry waits again and
 *   then has every view read its data again, and every reader of metadata its
 *   metadata (objectstack#44285); the page is not reloaded, so what a form
 *   holds stays.
 * @module
 */

import { useCallback, useEffect, useState } from 'react';
import { Button, cn } from '@object-ui/components';
import { Loader2, WifiOff } from 'lucide-react';
import { notifyDataChanged, useAdapter, useOffline } from '@object-ui/react';
import { useObjectTranslation } from '@object-ui/i18n';
import type { ConnectionState, EnvironmentStartFailure } from '@object-ui/data-objectstack';
import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { ROUTE_SLOW_LOAD_MS } from '../skeletons/RouteSlowLoadLine.js';

/** What the banner asks of the data adapter; another data source has neither member. */
interface StartingEnvironmentSource {
  getEnvironmentStartFailure?: () => EnvironmentStartFailure | undefined;
  retryEnvironment?: () => Promise<boolean>;
}

/** True once `state` has read `waking` for {@link ROUTE_SLOW_LOAD_MS}. */
function useSlowWaking(state: ConnectionState | undefined): boolean {
  const waking = state === 'waking';
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waking) return;
    const id = setTimeout(() => setSlow(true), ROUTE_SLOW_LOAD_MS);
    return () => {
      clearTimeout(id);
      setSlow(false);
    };
  }, [waking]);
  return waking && slow;
}

export interface ConnectionBannerProps {
  state?: ConnectionState;
  /** Draw the starting environment only: the host names a lost connection elsewhere (a phone's app bar). */
  startingOnly?: boolean;
  /** The host's bar already draws an Offline chip (Home's); a lost connection is still named here. */
  offlineInBar?: boolean;
}

export function ConnectionBanner({ state, startingOnly = false, offlineInBar = false }: ConnectionBannerProps) {
  const { t } = useObjectTranslation();
  const { isOnline } = useOffline();
  const adapter = useAdapter() as StartingEnvironmentSource | null;
  const slowWaking = useSlowWaking(state);
  // A person who pressed Retry is told at once that the wait goes on.
  const [retrying, setRetrying] = useState(false);
  const retry = useCallback(async () => {
    setRetrying(true);
    try {
      if (await adapter?.retryEnvironment?.()) {
        emitMetadataRefresh();
        notifyDataChanged({ objectName: '*' });
      }
    } finally {
      setRetrying(false);
    }
  }, [adapter]);
  const failure = state === 'error' ? adapter?.getEnvironmentStartFailure?.() : undefined;

  let label: string | undefined;
  let tone: 'warn' | 'error' = 'warn';
  let busy = false;
  if (!isOnline) {
    label = startingOnly || offlineInBar ? undefined : t('topbar.offline', { defaultValue: 'Offline' });
  } else if (state === 'waking') {
    if (slowWaking || retrying) {
      label = t('console.wakingEnvironment', {
        defaultValue: 'Waking up your system — the first open can take about half a minute…',
      });
      busy = true;
    }
  } else if (failure) {
    label = t('console.environmentUnreachable', { defaultValue: 'The system cannot be reached right now' });
    tone = 'error';
  } else if (startingOnly) {
    label = undefined;
  } else if (state === 'reconnecting') {
    label = t('topbar.connection.reconnecting', { defaultValue: 'Reconnecting…' });
    busy = true;
  } else if (state === 'disconnected') {
    label = t('topbar.connection.disconnected', { defaultValue: 'Disconnected' });
  } else if (state === 'error') {
    label = t('topbar.connection.error', { defaultValue: 'Connection Error' });
    tone = 'error';
  }
  if (!label) return null;
  const Icon = busy ? Loader2 : WifiOff;
  return (
    <div
      role="status"
      data-testid="console-connection-banner"
      className={cn(
        'flex items-center gap-2 border-b px-4 py-1.5 text-xs font-medium',
        tone === 'error'
          ? 'border-destructive/30 bg-destructive/10 text-destructive'
          : 'border-yellow-500/30 bg-yellow-50 text-yellow-900 dark:bg-yellow-900/30 dark:text-yellow-100',
      )}
    >
      <Icon className={cn('h-3.5 w-3.5 shrink-0', busy && 'animate-spin')} aria-hidden />
      {/* The two starting-environment sentences wrap on a phone; the short labels keep one line. */}
      <span className={cn('min-w-0', !failure && state !== 'waking' && 'truncate')}>{label}</span>
      {isOnline && failure && (
        <>
          <Button
            variant="outline"
            size="sm"
            className="h-6 shrink-0 px-2 text-xs text-foreground"
            data-testid="console-connection-banner-retry"
            onClick={() => void retry()}
          >
            {t('common.retry', { defaultValue: 'Retry' })}
          </Button>
          {failure.code && (
            <details className="min-w-0" data-testid="console-connection-banner-details">
              <summary className="cursor-pointer select-none">{t('detail.details', { defaultValue: 'Details' })}</summary>
              <code className="break-all font-mono">{failure.code}</code>
            </details>
          )}
        </>
      )}
    </div>
  );
}
