// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MetadataHmrReloader
 *
 * On a development server, keeps the open page at what is published. It listens
 * to the server's metadata-events stream (SSE) and, when definitions changed,
 * sends the Console's own refresh signal, the one a publish in this tab sends:
 * the menu, pages, dashboards, lists, forms and Studio read again in place, and
 * what was typed and not saved stays (objectstack#48074). So a change that an
 * AI agent pushes with `os sync` shows on the page a person has open.
 *
 * Which Console listens
 *   - One served by Vite, and any other whose server answers
 *     `environment: 'development'` in the discovery document, which the Console
 *     has read already. Production opens no stream: an open page there keeps
 *     what it read until it is opened again.
 *   - SSR-safe: no-op when `EventSource` is unavailable.
 *
 * One connection per visible tab
 *   A browser keeps six connections to a host over HTTP/1.1, counted over all
 *   its tabs, and each stream holds one. A hidden tab closes its own, and opens
 *   it again when it is shown. What changed meanwhile, and what changed while
 *   the server restarted, is known from the `revision` in the stream's first
 *   frame (`ready`): another one than the last seen refreshes the page.
 *
 * Give-up-after-first-failure (objectui#7257)
 *   Neither sign above is a hard guarantee that the server mounts
 *   `/api/v1/dev/metadata-events`: it does so under the literal
 *   `NODE_ENV=development` only, while a Console build can have
 *   `import.meta.env.DEV` baked in, and the discovery document says
 *   "development" for a spelling it does not know (`qa`). Treat the very first
 *   `connect()` attempt as the real capability probe: if the stream is closed
 *   before it ever reaches `open`, the server doesn't support it (a 404, most
 *   likely), and retrying on a fixed interval would just recreate that 404
 *   every `reconnectDelayMs` forever, so this gives up permanently instead of
 *   retrying or backing off. A stream that HAS opened at least once and later
 *   drops (dev server restart, network blip) keeps reconnecting: the route
 *   genuinely exists, so it is ordinary dev-time churn.
 */

import { useEffect, useState } from 'react';
import { emitMetadataRefresh } from '@object-ui/app-shell';
import { readConsoleDiscovery } from '../lib/early-discovery';

const SERVER_BASE = (import.meta.env.VITE_SERVER_URL || '').replace(/\/+$/, '');

export interface MetadataHmrReloaderProps {
  /** Listen or not. Left out: where the Console or its server is a development one. */
  enabled?: boolean;
  /** SSE endpoint. Defaults to the standard dev route. */
  url?: string;
  /** Debounce window in ms — coalesces bursts from one edit. */
  debounceMs?: number;
  /** Reconnect delay after the connection drops. */
  reconnectDelayMs?: number;
}

/** Whether this Console is served by Vite or by a development server; asked only when `ask`. */
function useDevelopmentServer(ask: boolean): boolean {
  const [development, setDevelopment] = useState<boolean>(import.meta.env.DEV ?? false);
  useEffect(() => {
    if (!ask || development) return;
    let cancelled = false;
    readConsoleDiscovery(SERVER_BASE).then(
      (answer) => {
        const { environment } = (answer ?? {}) as { environment?: unknown };
        if (!cancelled && environment === 'development') setDevelopment(true);
      },
      () => undefined, // Not read: no sign of a development server.
    );
    return () => { cancelled = true; };
  }, [ask, development]);
  return development;
}

/** What the server had announced when it sent this frame; `undefined` for one that does not say. */
function revisionOf(event: Event): unknown {
  try {
    return (JSON.parse((event as MessageEvent<string>).data) as { revision?: unknown }).revision;
  } catch {
    return undefined;
  }
}

export function MetadataHmrReloader({
  enabled,
  url = `${SERVER_BASE}/api/v1/dev/metadata-events`,
  debounceMs = 150,
  reconnectDelayMs = 2000,
}: MetadataHmrReloaderProps) {
  const development = useDevelopmentServer(enabled === undefined);
  const listen = enabled ?? development;

  useEffect(() => {
    if (!listen || typeof EventSource === 'undefined') return;

    let stream: EventSource | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    // Set once the stream has ever reached `open`; `gaveUp` once it was closed
    // before that. See the give-up-after-first-failure note in the file header.
    let hasOpenedOnce = false;
    let gaveUp = false;
    // The revision this page shows. A tab opened in the background has been
    // deaf since it loaded, so whatever its first `ready` says is another one.
    let seen: unknown = document.hidden ? null : undefined;

    const onChange = (event: Event) => {
      seen = revisionOf(event);
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(emitMetadataRefresh, debounceMs);
    };

    const onReady = (event: Event) => {
      // The first one is the state the page has just been opened in.
      if (seen !== undefined && revisionOf(event) !== seen) onChange(event);
      else seen = revisionOf(event);
    };

    const disconnect = () => {
      clearTimeout(retryTimer);
      stream?.close();
      stream = undefined;
    };

    const connect = () => {
      disconnect();
      const opened = new EventSource(url);
      stream = opened;
      opened.addEventListener('open', () => { hasOpenedOnce = true; });
      opened.addEventListener('ready', onReady);
      opened.addEventListener('metadata-change', onChange);
      opened.addEventListener('reload', onChange);
      opened.addEventListener('error', () => {
        // A browser that is connecting again by itself is left to it.
        if (stream !== opened || opened.readyState !== EventSource.CLOSED) return;
        if (hasOpenedOnce) retryTimer = setTimeout(connect, reconnectDelayMs);
        else gaveUp = true;
      });
    };

    const onVisibility = () => {
      if (document.hidden) disconnect();
      else if (!gaveUp) connect();
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearTimeout(refreshTimer);
      disconnect();
    };
  }, [listen, url, debounceMs, reconnectDelayMs]);

  return null;
}
