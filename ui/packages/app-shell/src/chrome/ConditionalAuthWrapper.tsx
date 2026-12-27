/**
 * ObjectUI Console - Conditional Auth Wrapper
 *
 * This component fetches discovery information from the server and conditionally
 * enables/disables authentication based on the server's auth service status.
 */

import { useState, useEffect, ReactNode } from 'react';
import { AuthProvider } from '@object-ui/auth';
import { LoadingScreen } from './LoadingScreen.js';
import { BootConnectionCtx, type BootConnectionSource, type BootFailure } from '../providers/bootConnection.js';
import { BootDiscoveryError, readBootDiscovery } from '../providers/bootDiscovery.js';
import { isServiceUsable, type DiscoveryInfo } from '@object-ui/react';

interface ConditionalAuthWrapperProps {
  children: ReactNode;
  authUrl: string;
}

// Bootstrap-critical UI: must render before i18n is loaded (especially when the
// server is unreachable, which is also when i18n can't load translations).
// We deliberately do NOT use useObjectTranslation here — it suspends on first
// render and would prevent the discovery fetch from ever running. The failure
// goes to LoadingScreen as facts, through the context it already reads, and
// LoadingScreen writes it in the reader's language.
const FAILED: BootConnectionSource = { getConnectionState: () => 'error' };

/**
 * Wrapper component that conditionally enables authentication based on server discovery.
 *
 * On startup it:
 * 1. Reads `/api/v1/discovery` through the boot's one retry loop
 *    (`readBootDiscovery`, objectstack#42717): each try is bounded at 10 s, and
 *    a try with no usable answer is repeated quietly for about a minute while
 *    the loading frame stays as it is
 * 2. Reads the auth service's availability from the response
 * 3. Once the retries are spent, or at once on a 4xx answer, shows the
 *    LoadingScreen in error mode with a Retry button, which starts the read
 *    again with a fresh minute (no silent fallback to "auth enabled" — the user
 *    is told the server is not answering)
 */
export function ConditionalAuthWrapper({ children, authUrl }: ConditionalAuthWrapperProps) {
  const [authEnabled, setAuthEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<BootFailure | null>(null);
  // The Retry button bumps this, which runs the read below again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abandoned = new AbortController();
    setError(null);

    async function runDiscovery() {
      try {
        const discovery = (await readBootDiscovery({
          baseUrl: (import.meta.env.VITE_SERVER_URL as string | undefined) || '',
          fetch: (url, init) => fetch(url, { ...init, credentials: 'include' }),
          signal: abandoned.signal,
        })) as DiscoveryInfo | null;
        if (abandoned.signal.aborted) return;

        // Defensive: an empty/undefined discovery means the server didn't actually
        // respond with usable data (e.g. an upstream adapter swallowed the error).
        // Treat it as a failure so the user sees the error UI instead of being
        // silently dropped onto a "auth enabled" code path against a non-existent
        // server.
        if (!discovery) {
          throw new Error('empty discovery response');
        }

        // ADR-0076 D12 (honest capabilities): trust the 15.1+ signals when
        // present — a `stub` or `handlerReady:false` auth service must NOT
        // wrap the app in a real AuthProvider (login against a dev fake).
        // Pre-15.1 servers carry none of these fields → historical default
        // (enabled) is preserved by isServiceUsable.
        //
        // This reading is the ONLY thing that decides it. `discovery.mode` used
        // to be consulted first: `'preview'` turned auth off outright and
        // simulated an identity out of `discovery.previewMode`. `@objectstack/spec`
        // retired that whole wire surface (objectstack `0c2334f6c`), so this consumer
        // is retired with it (objectui#6654) — a deployment still emitting it
        // falls back to this reading, i.e. it requires login.
        const isAuthEnabled = isServiceUsable(discovery?.services?.auth);
        if (discovery?.services?.auth?.status === 'degraded') {
          console.warn('[ConditionalAuthWrapper] auth service reports degraded — keeping auth enabled (it still serves).');
        }
        setAuthEnabled(isAuthEnabled);
      } catch (e) {
        if (abandoned.signal.aborted) return;
        const err = e as Error;
        console.warn('[ConditionalAuthWrapper] Discovery failed:', err);
        setError(err instanceof BootDiscoveryError ? err.failure : { kind: 'unreadable' });
      }
    }

    void runDiscovery();
    return () => abandoned.abort();
  }, [attempt]);

  if (authEnabled === null) {
    return (
      <BootConnectionCtx.Provider value={error && { adapter: FAILED, error, retry: () => setAttempt((n) => n + 1) }}>
        <LoadingScreen />
      </BootConnectionCtx.Provider>
    );
  }

  // If auth is enabled, wrap with AuthProvider
  if (authEnabled) {
    return (
      <AuthProvider authUrl={authUrl}>
        {children}
      </AuthProvider>
    );
  }

  // If auth is disabled, wrap with a disabled AuthProvider (guest mode)
  return (
    <AuthProvider authUrl={authUrl} enabled={false}>
      {children}
    </AuthProvider>
  );
}
