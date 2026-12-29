/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The single construction point for {@link MetadataClient} in the console.
 *
 * Authentication is a cross-cutting concern, but `MetadataClient` is a
 * framework-agnostic HTTP client that defaults its `fetch` to the bare
 * `globalThis.fetch` (no `Authorization` header). The console authenticates
 * to `/api/v1/*` with a **Bearer token** kept in `localStorage`
 * (`auth-session-token`) — there is no session cookie — so any client built on
 * the raw global fetch is *unauthenticated* and every `/api/v1/meta/*` request
 * comes back `401 unauthenticated`. That failure only surfaces in the
 * token-based console (a same-origin cookie deployment masks it), which is why
 * two construction sites silently regressed.
 *
 * Funnelling every console client through this factory bakes in the shared
 * authenticated fetch (Bearer token + `X-Tenant-ID` + `Accept-Language`, via
 * {@link createAuthenticatedFetch}) so a caller can no longer *forget* to
 * authenticate. `metadata-client-auth.ratchet.test.ts` forbids a bare
 * `new MetadataClient(` anywhere else in app-shell so this stays the one source
 * of truth. This is additive for cookie deployments — `createAuthenticatedFetch`
 * never touches `credentials`, so a same-origin session cookie still flows.
 */

import { MetadataClient, type MetadataSaveAdvisoryListener, type ObjectStackAdapter } from '@object-ui/data-objectstack';
import { createAuthenticatedFetch } from '@object-ui/auth';

/**
 * One authenticated fetch shared by every console metadata client, and by the
 * package and deployment-notice reads that are no `MetadataClient` call
 * (objectstack#44401): a read met by a starting system waits, a write is sent
 * once. For this package's own modules; `@object-ui/app-shell` does not export it.
 *
 * `createAuthenticatedFetch()` returns a stateless wrapper — it reads the
 * Bearer token and active organization from storage *lazily on each call* — so
 * a single shared instance is both correct (always current) and cheaper than
 * re-allocating the closure per client. It is made on first use, not at module
 * load: importing this module (now reached from record-page modules through the
 * object refusal, objectstack#39459) must not call into `@object-ui/auth`.
 */
let sharedFetch: ReturnType<typeof createAuthenticatedFetch> | undefined;
export function consoleApiFetch(): ReturnType<typeof createAuthenticatedFetch> {
  if (!sharedFetch) {
    const send = createAuthenticatedFetch();
    // ⛔ One function for the whole session, whatever the adapter: the clients
    // share their in-flight reads by its identity (objectui#11797).
    sharedFetch = (input, init) => (sender ? sender.sendRequest(send, input, init) : send(input, init));
  }
  return sharedFetch;
}

/** The current adapter, when it can send for others; `null` until there is one. */
let sender: Pick<ObjectStackAdapter, 'sendRequest'> | null = null;

/**
 * Send every console metadata request through `adapter` from now on
 * (objectstack#44285), so a read met by a system that is still starting waits,
 * and moves the connection state, as the adapter's own reads do. Called by
 * `MetadataProvider`, for the adapter it is given. Returns the undo, which
 * leaves a later adapter alone.
 */
export function sendMetadataThrough(adapter: unknown): () => void {
  const next = adapter as typeof sender;
  const mine = typeof next?.sendRequest === 'function' ? next : null;
  sender = mine;
  return () => {
    if (sender === mine) sender = null;
  };
}

/**
 * Resolve the metadata API base URL. `VITE_SERVER_URL` targets a split-origin
 * backend (the `pnpm dev` setup: SPA on :5180, API on :3000); when unset it
 * falls back to `''` (relative → current origin) for same-origin production,
 * matching every other client in the app (see `apps/console/src/main.tsx`).
 */
export function resolveMetadataBaseUrl(): string {
  return (
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: Record<string, string | undefined> }).env
        ?.VITE_SERVER_URL) ||
    ''
  );
}

export interface ConsoleMetadataClientOptions {
  /**
   * ADR-0037 Live Canvas — when true, reads overlay pending drafts on the
   * active registry (`?preview=draft`). Writes are unaffected.
   */
  previewDrafts?: boolean;
  /** Scope reads/writes to a tenant environment (`withEnvironment`). */
  environmentId?: string;
  /**
   * #4133 — sink for the runtime authoring gate's advisory findings on a
   * SUCCESSFUL save (objectstack#7435). Passed straight through to
   * {@link MetadataClient}; `useMetadataClient` supplies the console's toast
   * renderer, which is what puts one wiring in front of every save call site
   * in the app. Omitted for read-only clients (`MetadataProvider`), which
   * never write and so can never receive one.
   */
  onSaveAdvisory?: MetadataSaveAdvisoryListener;
}

/**
 * Build an authenticated {@link MetadataClient} for the console. This is the
 * only sanctioned way to construct one inside app-shell — see the module doc.
 */
export function createConsoleMetadataClient(
  options: ConsoleMetadataClientOptions = {},
): MetadataClient {
  const { previewDrafts = false, environmentId, onSaveAdvisory } = options;
  const client = new MetadataClient({
    baseUrl: resolveMetadataBaseUrl(),
    previewDrafts,
    fetch: consoleApiFetch(),
    ...(onSaveAdvisory ? { onSaveAdvisory } : {}),
  });
  return environmentId ? client.withEnvironment(environmentId) : client;
}
