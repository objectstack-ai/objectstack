/**
 * AdapterProvider
 *
 * Creates and provides an ObjectStackAdapter instance to the component tree.
 * Also exposes a `useAdapter` hook for consuming the adapter in child components.
 *
 * @module
 */

import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { createAuthenticatedFetch, TokenStorage } from '@object-ui/auth';
import { AdapterCtx } from '@object-ui/react';
import { clearServedObjects, recordServedObjects, useObjectTranslation, useSafeFieldLabel } from '@object-ui/i18n';
import { installSettleSignalGlobal, withSettleSignal } from '../observability/settleSignal.js';
import { emitWriteWarning, type TranslateFn } from './writeWarningToast.js';
import { emitSaveAdvisories } from './saveAdvisoryToast.js';
import { emitMetadataReadWarning } from './metadataReadWarningToast.js';
import type { ConnectionState } from '@object-ui/types';
import { BootConnectionCtx, type BootConnection, type BootFailure } from './bootConnection.js';
import { BootDiscoveryError, readBootDiscovery } from './bootDiscovery.js';

export { useAdapter } from '@object-ui/react';

interface AdapterProviderProps {
  children: ReactNode;
  /** Optional pre-created adapter (useful for testing). */
  adapter?: ObjectStackAdapter | null;
}

/**
 * Creates an ObjectStackAdapter, connects to the API, then provides it to children.
 * Provides no adapter until it is connected; while that first connection is
 * out, its state and a retry ride `BootConnectionCtx` instead
 * (objectstack#40028), so the boot frame can say the connection failed.
 *
 * The first connection waits out a waking environment through
 * `readBootDiscovery` (objectstack#42717): the adapter's `connect()` runs once
 * discovery has answered and joins that answer, so its own discovery retries
 * never run beside it. `maxReconnectAttempts` below is the window the adapter
 * counts for the requests made after that.
 */
export function AdapterProvider({ children, adapter: externalAdapter }: AdapterProviderProps) {
  const [adapter, setAdapter] = useState<ObjectStackAdapter | null>(externalAdapter ?? null);
  // objectstack#40028 — where the first connection stands while it is out, and
  // the attempt number a retry bumps to run `init()` again with a new adapter.
  const [connecting, setConnecting] = useState<{ state: ConnectionState; error: BootFailure | null } | null>(null);
  const [connectAttempt, setConnectAttempt] = useState(0);
  const retryConnect = useCallback(() => setConnectAttempt((n) => n + 1), []);
  // The warning listener is registered ONCE (the adapter outlives a language
  // switch), so read `t` through a ref instead of capturing it — otherwise a
  // user who switches language mid-session keeps getting the old locale, and
  // adding `t` to the effect deps would tear down and rebuild the adapter.
  const { t, i18n } = useObjectTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const i18nRef = useRef(i18n);
  i18nRef.current = i18n;
  // Same one-time-registration reasoning as `t` above: read the label resolver
  // through a ref so a language switch relabels the next toast without
  // rebuilding the adapter.
  const { fieldLabel } = useSafeFieldLabel();
  const fieldLabelRef = useRef(fieldLabel);
  fieldLabelRef.current = fieldLabel;

  useEffect(() => {
    // The label lookups read the served definitions (objectstack#46634).
    // Subscribed before anyone holds the adapter, so no read goes unheard.
    // The i18n store outlives this provider, so what was kept goes with the subscription.
    const keepServedObjects = (a: ObjectStackAdapter) => {
      const clear = () => clearServedObjects(i18nRef.current);
      const unsubscribe = a.onObjectsServed?.(
        ({ language, objects }) => recordServedObjects(i18nRef.current, language, objects),
        clear,
      );
      return () => {
        unsubscribe?.();
        clear();
      };
    };

    if (externalAdapter) {
      const unsubscribe = keepServedObjects(externalAdapter);
      setAdapter(externalAdapter);
      return unsubscribe;
    }

    const abandoned = new AbortController();
    let unsubscribeWriteWarning: (() => void) | undefined;
    let unsubscribeSaveAdvisory: (() => void) | undefined;
    let unsubscribeMetadataReadWarning: (() => void) | undefined;
    let unsubscribeObjectsServed: (() => void) | undefined;
    const readWarningToasts: Array<string | number> = [];

    // Expose window.__objectui.{pendingRequests,idle,whenIdle} so an automated
    // (AI) browser driver has one "is the app settled?" predicate (ADR-0054 C5).
    installSettleSignalGlobal();

    async function init() {
      try {
        const baseUrl: string = import.meta.env.VITE_SERVER_URL || '';
        // Count every outbound request in the global in-flight signal (C5).
        const send = withSettleSignal(createAuthenticatedFetch());
        const a = new ObjectStackAdapter({
          baseUrl,
          fetch: send,
          autoReconnect: true,
          maxReconnectAttempts: 5,
          reconnectDelay: 1000,
          cache: { maxSize: 50, ttl: 300_000 },
        });
        // Published before the first try so the boot frame reads the retry
        // window and, once it is spent, the error (objectstack#40028).
        setConnecting({ state: 'connecting', error: null });

        // Surface silently-stripped write fields (objectstack-ai/objectstack#3431 / objectstack-ai/objectstack#3455) as a toast so a
        // read-only value the user typed doesn't just vanish on save. The sink
        // is passed in rather than imported by the message builder — see
        // `WriteWarningSink`.
        unsubscribeWriteWarning = a.onWriteWarning((ev) => {
          void emitWriteWarning(ev, tRef.current as TranslateFn, a, fieldLabelRef.current, toast);
        });

        // Surface the runtime authoring gate's advisory findings for metadata
        // saves that went through THIS adapter's `ObjectStackClient.meta`
        // (#4237) — `MetadataService`, `useNavigationSync`, plugin-designer's
        // app wizard, and the adapter's own view/dashboard save paths all take
        // that client from `getClient()`, so this one subscription covers every
        // one of them. The renderer is the same `emitSaveAdvisories` the other
        // client class already uses (#4133/#4236): one wording, two doors. `t`
        // rides the same ref as the write-warning channel above, and for the
        // same reason — the adapter outlives a language switch.
        unsubscribeSaveAdvisory = a.onSaveAdvisory((ev) => {
          emitSaveAdvisories(ev, tRef.current as TranslateFn, toast);
        });

        // Surface a metadata READ that could not be answered and was degraded
        // to an empty result anyway (objectui#7741). Without this the import
        // wizard's saved-mapping selector is hidden identically whether the
        // deployment registered no mapping or the server refused the read —
        // the ambiguity that produced the objectstack#14026 misdiagnosis. The
        // supported "this server does not serve that kind" case never reaches
        // here: the adapter classifies it and emits nothing, so an older
        // deployment stays quiet. `t` rides the same ref as the two channels
        // above, and for the same reason.
        unsubscribeMetadataReadWarning = a.onMetadataReadWarning((ev) => {
          const id = emitMetadataReadWarning(ev, tRef.current as TranslateFn, toast);
          if (id !== undefined) readWarningToasts.push(id);
        });

        unsubscribeObjectsServed = keepServedObjects(a);

        await readBootDiscovery({
          baseUrl,
          fetch: send,
          signal: abandoned.signal,
          onRetry: () => setConnecting({ state: 'reconnecting', error: null }),
        });
        if (abandoned.signal.aborted) return;
        await a.connect();

        if (!abandoned.signal.aborted) {
          setAdapter(a);
          setConnecting(null);
        }
      } catch (err) {
        if (!abandoned.signal.aborted) {
          console.error('[Console] Failed to initialize:', err);
          setConnecting({
            state: 'error',
            // Anything past the discovery read failed on what the server answered.
            error: err instanceof BootDiscoveryError ? err.failure : { kind: 'unreadable' },
          });
        }
      }
    }

    init();
    return () => {
      abandoned.abort();
      unsubscribeWriteWarning?.();
      unsubscribeSaveAdvisory?.();
      unsubscribeMetadataReadWarning?.();
      unsubscribeObjectsServed?.();
      // The warning is about the page this provider served. When the session
      // ends, the same 401 that raised it takes the visitor to the login page,
      // where it would cover the sign-in card.
      for (const id of readWarningToasts) toast.dismiss(id);
    };
  }, [externalAdapter, connectAttempt]);

  // objectstack#43826 — the session is the browser's, not this tab's. When
  // another tab signs out or signs somebody else in, this tab still draws the
  // first person's page, but the rows held for a returned-to list were theirs
  // and must not be shown to whoever comes back to it.
  useEffect(() => {
    if (!adapter) return;
    let token = TokenStorage.get();
    const onStorage = () => {
      const current = TokenStorage.get();
      if (current === token) return;
      token = current;
      adapter.heldListReads?.clear();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [adapter]);

  const bootConnection = useMemo<BootConnection | null>(
    () => {
      if (!connecting || adapter) return null;
      const { state, error } = connecting;
      return { adapter: { getConnectionState: () => state }, error, retry: retryConnect };
    },
    [connecting, adapter, retryConnect],
  );

  return (
    <BootConnectionCtx.Provider value={bootConnection}>
      <AdapterCtx.Provider value={adapter}>
        {children}
      </AdapterCtx.Provider>
    </BootConnectionCtx.Provider>
  );
}
