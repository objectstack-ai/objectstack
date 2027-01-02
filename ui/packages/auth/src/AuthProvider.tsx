/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { authGateEvents } from './auth-gate-events.js';
import { askBootSessionNow, readBootSession, readSessionInTime, type BootSessionWait, type SessionReadFailure } from './bootSession.js';
import { sessionEndEvents } from './session-end-events.js';
import { keepSameUser, useServerOrganizationAdoption } from './useServerOrganizationAdoption.js';
import { useOrganizationDetailsFollow } from './useOrganizationDetailsFollow.js';
import { sendsAsHeldSession, useOwedSessionRead } from './useOwedSessionRead.js';
import { runBeforeSignOut } from './beforeSignOut.js';
import type { AuthUser, AuthClient, AuthProviderOptions, PreviewModeOptions, AuthOrganization, AuthOrganizationMember, AuthInvitation, AuthInvitationPreview, AuthInvitationOneStepInput, AuthInvitationOneStepOutcome, AuthPublicConfig, SignInWithProviderOptions, SignOutOptions, SignInTwoFactorCodeKind, TwoFactorChallenge } from './types.js';
import { TWO_FACTOR_CHALLENGE_ENDED_CODES } from './two-factor-codes.js';
import { AuthCtx, type AuthContextValue } from './AuthContext.js';
import { createAuthClient, sessionReadWasInconclusive, sessionReadWasUnjudged, takePreflightSession, TokenStorage } from './createAuthClient.js';
import { ActiveOrganizationStorage, SessionUserScope, purgeSignedOutUserClientState } from './ActiveOrganizationStorage.js';
import { notifyActiveOrganizationMayHaveMoved } from './organization-change-events.js';
import { clearSignOutRoundTrip, readSignOutReturnTo, readSignOutRoundTrip } from './signOutRoundTrip.js';

/**
 * Sign-out leaves none of the signed-out user's client state in this browser
 * (objectui#5198 for the metadata seed cache and the active org).
 *
 * `sessionStorage` is per-TAB, not per-session, `localStorage` is per-origin,
 * and no sign-out call site reloads the page — `AppHeader`, `UserMenu` and
 * `RemediationOverlay` all just call `signOut()` and let the SPA keep running.
 * Even a sign-out that follows a provider-logout redirect comes back to this
 * SPA in the same tab. Neither store ends with the session, so what the
 * session wrote into them is removed here.
 *
 * The removal is `purgeSignedOutUserClientState` (`ActiveOrganizationStorage.ts`),
 * the same allowlist sweep a change of session user runs: every key goes but the
 * few that describe the device, so a key added later is covered without being
 * named. It runs on every sign-out path: `signOut()` below, and every session
 * read the server answers with "no session" on a browser that has held one
 * (`loadSession`). A read the server did not answer clears nothing.
 *
 * `MetadataProvider` additionally keys the seed entry by session fingerprint,
 * so an entry that escapes the sweep is unreadable rather than merely
 * undeleted. The two halves are deliberately independent.
 */
function purgeSignedOutClientCaches(): void {
  purgeSignedOutUserClientState();
}

export interface AuthProviderProps extends AuthProviderOptions {
  children: React.ReactNode;
  /**
   * Whether authentication is enabled.
   * When false, the provider will skip authentication checks and treat all users as authenticated.
   * Useful for development or demo environments where the server doesn't have authentication enabled.
   * @default true
   */
  enabled?: boolean;
  /**
   * Preview mode configuration.
   * When provided, the auth provider auto-logs in a simulated user and bypasses
   * login/registration screens. Useful for marketplace demos and app showcases.
   */
  previewMode?: PreviewModeOptions;
}

/**
 * Authentication context provider.
 *
 * Wraps the application to provide authentication state and methods
 * to all child components via the useAuth hook.
 *
 * @example
 * ```tsx
 * <AuthProvider authUrl="/api/v1/auth">
 *   <App />
 * </AuthProvider>
 * ```
 * 
 * @example With disabled auth (development mode)
 * ```tsx
 * <AuthProvider authUrl="/api/v1/auth" enabled={false}>
 *   <App />
 * </AuthProvider>
 * ```
 * @example With preview mode (marketplace demo)
 * ```tsx
 * <AuthProvider authUrl="/api/v1/auth" previewMode={{ simulatedRole: 'admin', bannerMessage: 'Demo mode' }}>
 *   <App />
 * </AuthProvider>
 * ```
 */
export function AuthProvider({
  authUrl,
  client: externalClient,
  onAuthStateChange,
  enabled = true,
  previewMode,
  children,
}: AuthProviderProps) {
  const client = useMemo<AuthClient>(
    () => externalClient ?? createAuthClient({ baseURL: authUrl }),
    [externalClient, authUrl],
  );

  // objectui#12808 — the console's pre-React preflight already asked
  // `get-session` with the stored Bearer, or with none the cookie session's
  // question (objectstack#35455). When that answer is still the one we would
  // get, it IS the first state — a signed-out one included — and the mount
  // below does not ask again.
  // Taken once per page load, in an initializer so it runs once per instance
  // (StrictMode keeps the first call's result). Only for a provider that builds
  // its own client from `authUrl`: an injected client may talk to another server.
  const [bootSession] = useState(() =>
    (enabled && previewMode == null && !externalClient ? takePreflightSession(authUrl) : null),
  );
  const [user, setUser] = useState<AuthUser | null>(() => bootSession?.user ?? null);
  const [session, setSession] = useState<AuthContextValue['session']>(() => bootSession?.session ?? null);
  const [isLoading, setIsLoading] = useState(() => bootSession === null);
  // What the boot answer was taken for. The mount effect skips its load while
  // it still holds (a StrictMode effect replay included); the first run that
  // finds anything else drops it for good, so every later run loads as before.
  const bootSessionFor = useRef<string | null>(bootSession ? authUrl : null);
  const [error, setError] = useState<Error | null>(null);
  // objectstack#30125 — the session in this tab was ended by `signOut()`, and
  // nobody has signed in since. Raised in the same batch that clears `user`, so
  // the first render without a session already reads it; lowered as soon as a
  // session exists again (below), whoever it belongs to. A session
  // that ends any other way (expired, revoked, signed out in another tab)
  // leaves it `false`.
  //
  // objectstack#33183 — a sign-out that left through the identity provider's
  // logout comes back to the sign-in page as a full page load, which this
  // state does not survive: the tab's note (`./signOutRoundTrip`) carries it,
  // and the first mount after the round trip starts raised. The initializer
  // only reads; the mount effect below drops the note, so it is read once.
  const [sessionEndedBySignOut, setSessionEndedBySignOut] = useState(() => readSignOutRoundTrip());
  // objectstack#42893 — the page that sign-out asked for, off the same note,
  // held here until the landing page takes it over.
  const [signOutReturnTo, setSignOutReturnTo] = useState(() => readSignOutReturnTo());
  const clearSignOutReturnTo = useCallback(() => setSignOutReturnTo(null), []);
  useEffect(() => {
    clearSignOutRoundTrip();
  }, []);
  const [remediationRequired, setRemediationRequired] = useState<{ code: string; message: string } | null>(null);
  // objectstack#29105 — a password sign-in waiting for its second factor.
  const [twoFactorChallenge, setTwoFactorChallenge] = useState<TwoFactorChallenge | null>(null);

  // Organization / workspace state
  const [organizations, setOrganizations] = useState<AuthOrganization[]>([]);
  const [activeOrganization, setActiveOrganization] = useState<AuthOrganization | null>(null);
  const [activeMember, setActiveMember] = useState<AuthOrganizationMember | null>(null);
  const [isOrganizationsLoading, setIsOrganizationsLoading] = useState(false);
  // objectstack#40336 — raised by `useServerOrganizationAdoption` while it
  // re-reads for a provider with no active organization; see the context value.
  const [adoptionPending, setAdoptionPending] = useState(false);
  // objectui#5619 — the two halves of "the membership answer has landed".
  // Kept as POSITIVE resolution flags rather than another `isLoading`: a
  // loading flag reads `false` both before the request starts and after it
  // finishes, and that is precisely the ambiguity this card exists to remove.
  const [organizationsResolved, setOrganizationsResolved] = useState(false);
  const [activeMemberResolved, setActiveMemberResolved] = useState(false);

  // Determine if we're in preview mode
  const isPreviewMode = previewMode != null;

  // If auth is disabled or in preview mode, automatically set as authenticated
  const isAuthenticated = (enabled && !isPreviewMode)
    ? user !== null && session !== null
    : true;

  // Any session, a new sign-in or a re-resolved one, ends "signed out".
  // Adjusted during render (React's "storing information from previous
  // renders"), so no render ever pairs a session with a raised flag.
  if (sessionEndedBySignOut && user !== null) setSessionEndedBySignOut(false);

  // True while `loadSession` is awaiting the server. Read by the rotation
  // subscription below: a rotation the server performs INSIDE our own
  // `getSession` is already reflected in the answer we are about to apply, and
  // re-entering on it would loop this provider against the server forever.
  const sessionLoadInFlight = useRef(false);

  // objectui#5750 — the org id `switchOrganization` last resolved to, tracked
  // independently of React state so a switch that starts before the PREVIOUS
  // switch's render has committed still compares against a value, not a stale
  // closure. Kept in sync with every path that can move `activeOrganization`
  // (not just `switchOrganization` itself — `refreshOrganizations`'
  // single-membership repair also does), via the effect below.
  const activeOrgIdRef = useRef<string | null>(null);
  // Bumped by every `switchOrganization` call that decides to re-resolve
  // identity. Lets an EARLIER switch's still-in-flight `getSession()` notice
  // a LATER switch superseded it and discard its answer instead of applying
  // stale, previous-organization data over the newer one (see
  // `switchOrganization`).
  const sessionLoadGeneration = useRef(0);
  // objectui#12809 — the member row asked for at the same time as
  // `organization/list`, when the session already names its active
  // organization. `get-active-member` answers for the session's active
  // organization, so it does not have to wait for the list. Held with the org
  // and user it was asked for and taken once, by the first
  // `refreshActiveMember` for that same organization; anything else drops it
  // (a switch, a sign-out, an active organization the list did not confirm).
  // Not a cache: the answer is used for the moment it was asked in, never for
  // a later question.
  const bootMemberRef = useRef<{
    orgId: string;
    userId: string;
    answer: Promise<AuthOrganizationMember | null>;
  } | null>(null);

  // objectstack#46346 — a session read after boot was not answered, and none
  // since has been. `useOwedSessionRead` below asks again while it is up.
  const [sessionReadOwed, setSessionReadOwed] = useState(false);
  // objectstack#48244 — why the page load's read has no answer, while it has none.
  const [bootReadFailure, setBootReadFailure] = useState<SessionReadFailure | null>(null);
  // The boot read that is running, for `retrySessionRead` to hurry.
  const bootWait = useRef<BootSessionWait | null>(null);
  // The token of the session on screen, for `loadSession` to compare.
  const heldSessionToken = useRef<string | null>(null);
  useEffect(() => { heldSessionToken.current = session?.token ?? null; }, [session]);

  /**
   * The ONE session loader. Runs on mount (below) and on every later
   * re-resolution — `refreshSession` on the context, and the rotation
   * subscription — so "how the console learns who it is" has a single
   * implementation rather than one per caller.
   *
   * `isCancelled` mirrors `refreshOrganizations` further down: an unmount or a
   * superseding call must not write state, and must not clear the loading flag
   * on behalf of a newer load.
   *
   * `atBoot` marks the mount's load: while a stored token waits for a server
   * that cannot answer yet, it keeps asking and `isLoading` stays up, so the
   * loading frame shows and not the sign-in page (objectstack#43338).
   *
   * One it gives up on leaves the token and says why (`sessionReadFailure`),
   * which holds the route guard where it is (objectstack#48244).
   *
   * After boot, a read the server could not answer, or not in time
   * (`readSessionInTime`), changes nothing on screen:
   * it is not a sign-out (objectstack#46346). It is owed, and asked again. The
   * exception is a stored token of another session: it may be another person's,
   * and the page must not go on under the first one's name.
   */
  const loadSession = useCallback(async (isCancelled?: () => boolean, atBoot = false) => {
    sessionLoadInFlight.current = true;
    const wait: BootSessionWait = {};
    if (atBoot) bootWait.current = wait;
    try {
      const result = atBoot
        ? await readBootSession(
            client,
            () => isCancelled?.() ?? false,
            (failure) => { if (!isCancelled?.()) setBootReadFailure(failure); },
            wait,
          )
        : await readSessionInTime(client);
      if (isCancelled?.()) return;
      // Nobody signed in or out: the question is still open.
      if (!result && atBoot && TokenStorage.get() && sessionReadWasUnjudged(client)) return;
      setBootReadFailure(null);
      if (!result && !atBoot && sessionReadWasUnjudged(client) && sendsAsHeldSession(heldSessionToken.current)) {
        setSessionReadOwed(true);
        return;
      }
      setSessionReadOwed(false);
      if (result) {
        // objectstack#42904 — a renewed session token re-reads the session at
        // any moment, for a person who has not changed. The held object stays,
        // so the page they are typing in is not replaced and mounted again.
        const read = result.user;
        setUser((held) => keepSameUser(held, read));
        setSession(result.session);
      } else {
        // A re-resolution that comes back empty means the session ENDED
        // (revoked, expired, signed out in another tab). On mount both are
        // already null, so this changes nothing there.
        setUser(null);
        setSession(null);
        // The server says there is no session, on a browser that has held
        // one: the boot of an expired or revoked session, or one ended
        // elsewhere. That is a sign-out too, so the signed-out user's client
        // state goes before the sign-in page is shown. A read the server did
        // not answer is not a sign-out, and a browser that never held a
        // session has nothing to drop.
        if (SessionUserScope.current() !== null && !sessionReadWasInconclusive(client)) {
          purgeSignedOutClientCaches();
        }
      }
    } catch (err) {
      if (isCancelled?.()) return;
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      sessionLoadInFlight.current = false;
      if (bootWait.current === wait) bootWait.current = null;
      if (!isCancelled?.()) {
        setIsLoading(false);
      }
    }
  }, [client]);

  // A sign-in answers the question by itself, for good: the sign-out after it
  // is a sign-out. Adjusted during render, as `sessionEndedBySignOut` is above.
  if (bootReadFailure !== null && user !== null) setBootReadFailure(null);
  const sessionReadFailure = user === null ? bootReadFailure : null;
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => { unmounted.current = true; };
  }, []);

  /**
   * objectstack#48244 — asks for the page load's session again, now, with a
   * fresh budget. ⛔ Only for the frame that shows the failure, never from here
   * by itself: it raises `isLoading`, which disables the form of the sign-in
   * page under a person who is typing in it.
   */
  const retrySessionRead = useCallback(() => {
    if (sessionReadFailure === null) return;
    setBootReadFailure(null);
    if (bootWait.current) {
      askBootSessionNow(bootWait.current);
      return;
    }
    setIsLoading(true);
    void loadSession(() => unmounted.current, true);
  }, [sessionReadFailure, loadSession]);

  /**
   * objectui#4467 — re-resolve identity in place. Never raises `isLoading`:
   * the console stays on screen while the answer is fetched (`loadSession`
   * only ever lowers the flag). Guest / preview identities are synthetic and
   * have no server to ask, so this is a no-op there.
   */
  const refreshSession = useCallback(async () => {
    if (!enabled || isPreviewMode) return;
    await loadSession();
  }, [enabled, isPreviewMode, loadSession]);

  /**
   * objectui#4467 — an OWNERLESS session rotation re-resolves identity.
   *
   * `TokenStorage` notifies only when a token we already held is replaced by a
   * different one (see its header). Sign-in / sign-out do not qualify: those
   * callers update identity themselves. What does qualify is a rotation
   * observed on the wire by code that has no idea it just changed who the user
   * is — `createAuthenticatedFetch` capturing `set-auth-token` from a generic
   * metadata action, which is exactly how the console starts and stops
   * impersonation.
   *
   * This is the honest seam for the refresh. The console's action runtime
   * executes `type: 'api'` actions generically; it cannot know that one
   * particular endpoint was auth-relevant without hard-coding that endpoint
   * into a generic runtime. The rotation IS the signal, and it is the server's
   * own declaration rather than our guess about the URL.
   */
  useEffect(() => {
    if (!enabled || isPreviewMode) return;
    return TokenStorage.subscribeRotation(() => {
      if (sessionLoadInFlight.current) return;
      void loadSession();
    });
  }, [enabled, isPreviewMode, loadSession]);

  /**
   * objectstack#32138 — a `401` on an API call re-checks the session.
   *
   * The session can end on the server while the tab still holds it (signed
   * out elsewhere, expired, revoked). Every later API call then answers `401`,
   * and without this the shell stayed signed in and read each one as a missing
   * page or a network fault. `createAuthenticatedFetch` reports each `401`;
   * while a session is held, this asks the server once whether it still is.
   *
   *   - The server says no session: identity clears the way `loadSession`
   *     clears it, so the route guard sends the visitor to the login page with
   *     the current page as the return link, as a reload would.
   *   - The server says the session is live: nothing changes. That endpoint
   *     refused this one request for its own reasons.
   *   - The read was not answered (transport error, another status): nothing
   *     changes either. A read nobody answered is not a sign-out.
   *
   * No session held (the login page, a signed-out visitor): a `401` is the
   * expected answer and is ignored, so there is no loop. A burst of `401`s from
   * one navigation collapses to one read, and a read already in flight (the
   * mount, a rotation, `refreshSession`) answers for all of them.
   */
  const sessionEndCheckInFlight = useRef(false);
  const holdsSession = user !== null && session !== null;

  useOwedSessionRead({
    owed: enabled && !isPreviewMode && sessionReadOwed,
    userId: holdsSession ? user.id : null,
    sessionLoadInFlight,
    sessionLoadGeneration,
    readSession: loadSession,
  });

  useEffect(() => {
    if (!enabled || isPreviewMode || !holdsSession) return;
    // Cleared when the session this subscription was made for changes (a
    // sign-out, a sign-in as someone else): a late answer must not end THAT.
    let cancelled = false;
    const unsubscribe = sessionEndEvents.subscribe(() => {
      if (sessionEndCheckInFlight.current || sessionLoadInFlight.current) return;
      sessionEndCheckInFlight.current = true;
      void (async () => {
        try {
          const result = await readSessionInTime(client);
          if (cancelled || result || sessionReadWasInconclusive(client)) return;
          setUser(null);
          setSession(null);
          if (SessionUserScope.current() !== null) purgeSignedOutClientCaches();
        } catch {
          /* an unanswered read is not a sign-out */
        } finally {
          sessionEndCheckInFlight.current = false;
        }
      })();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [enabled, isPreviewMode, holdsSession, client]);

  // Load session on mount (only if auth is enabled and not in preview mode)
  useEffect(() => {
    if (isPreviewMode || !enabled || externalClient || bootSessionFor.current !== authUrl) {
      bootSessionFor.current = null;
    }
    if (isPreviewMode) {
      // Preview mode: simulate a user based on previewMode config
      const role = previewMode.simulatedRole ?? 'admin';
      const name = previewMode.simulatedUserName ?? 'Preview User';
      const expiresInSeconds = previewMode.expiresInSeconds ?? 0;
      setUser({
        id: 'preview-user',
        email: 'preview@preview.local',
        name,
        role,
        // `positions` is the published spelling (framework ADR-0090 D3); this
        // line was the LAST producer of the retired `roles` key
        // (objectui#5424, maintainer ruling 2026-08-22). Emitting the position
        // keeps every `positions` consumer — `AuthGuard`'s `requiredRoles`,
        // the approver-identity derivations, workspace-admin leg 3 — seeing a
        // preview identity shaped like a protocol-17 session.
        positions: [role],
      });
      setSession({
        token: 'preview-token',
        expiresAt: expiresInSeconds > 0
          ? new Date(Date.now() + expiresInSeconds * 1000)
          : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      });
      setIsLoading(false);
      return;
    }

    if (!enabled) {
      // When auth is disabled, set a guest user with admin role and mark as loaded.
      // Admin role ensures all features are accessible in demo/dev environments.
      setUser({
        id: 'guest',
        email: 'guest@local',
        name: 'Guest User',
        role: 'admin',
      });
      setSession({
        token: 'guest-token',
        expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // 1 year
      });
      setIsLoading(false);
      return;
    }

    // The first state already holds the preflight's answer (see `bootSession`).
    if (bootSessionFor.current !== null) {
      // A handed-on signed-out answer is the server saying there is no
      // session, as `loadSession` reads it: a browser that held one drops the
      // signed-out user's client state before the sign-in page shows.
      if (bootSession?.user === null && SessionUserScope.current() !== null) {
        purgeSignedOutClientCaches();
      }
      return;
    }

    let cancelled = false;
    loadSession(() => cancelled, true);
    return () => { cancelled = true; };
  }, [client, enabled, isPreviewMode, previewMode, loadSession, authUrl, externalClient, bootSession]);

  // Notify on auth state changes
  useEffect(() => {
    onAuthStateChange?.({
      user,
      session,
      isAuthenticated,
      isLoading,
      sessionReadFailure,
      error,
    });
  }, [user, session, isAuthenticated, isLoading, sessionReadFailure, error, onAuthStateChange]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const result = await client.signIn({ email, password });
        if (result.twoFactor) {
          // Password accepted, no session yet: the account has two-factor
          // sign-in on. The sign-in page asks for the code (objectstack#29105).
          setTwoFactorChallenge(result.twoFactor);
          return { twoFactorRequired: true };
        }
        setTwoFactorChallenge(null);
        setUser(result.user);
        setSession(result.session);
        return { twoFactorRequired: false };
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      } finally {
        setIsLoading(false);
      }
    },
    [client],
  );

  const verifySignInTwoFactor = useCallback(
    async (code: string, kind: SignInTwoFactorCodeKind) => {
      setError(null);
      try {
        const result = await client.verifySignInTwoFactor(code, kind);
        setTwoFactorChallenge(null);
        setUser(result.user);
        setSession(result.session);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        // The server has dropped the pending sign-in: too many wrong codes, or
        // its cookie expired. Another code can never succeed, so the challenge
        // ends here and the user signs in with their password again.
        const code = (authError as Error & { code?: string }).code;
        if (code && TWO_FACTOR_CHALLENGE_ENDED_CODES.has(code)) setTwoFactorChallenge(null);
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  const cancelTwoFactorChallenge = useCallback(() => {
    setTwoFactorChallenge(null);
    setError(null);
  }, []);

  const signUp = useCallback(
    async (
      name: string,
      email: string,
      password: string,
      callbackURL?: string,
      captchaToken?: string,
      invitationId?: string,
    ) => {
      setIsLoading(true);
      setError(null);
      try {
        const result = await client.signUp({
          name,
          email,
          password,
          ...(callbackURL ? { callbackURL } : {}),
          ...(captchaToken ? { captchaToken } : {}),
          ...(invitationId ? { invitationId } : {}),
        });
        if (result.requiresVerification) {
          // No session was created — the user must verify their email before
          // they can sign in. Leave auth state untouched so the caller can
          // render a "check your inbox" UI without bouncing through guards.
          return { requiresVerification: true };
        }
        setUser(result.user);
        setSession(result.session);
        return { requiresVerification: false };
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      } finally {
        setIsLoading(false);
      }
    },
    [client],
  );

  const signOut = useCallback(async (options?: SignOutOptions) => {
    setIsLoading(true);
    try {
      // Steps that need the session (a push device's unregister) run while it
      // still exists. Bounded, and never rejects: it cannot hold sign-out back.
      await runBeforeSignOut();
      // Only a `returnTo` goes on: `onClick={signOut}` hands an event here.
      const returnTo = options?.returnTo;
      await (typeof returnTo === 'string' ? client.signOut({ returnTo }) : client.signOut());
      setUser(null);
      setSession(null);
      setSessionEndedBySignOut(true);
      setError(null);
      setTwoFactorChallenge(null);
      // The organization block is the previous principal's data too: the list
      // is the workspaces THAT user belongs to (the switcher renders it), and
      // a lingering `activeOrganization` would additionally suppress the
      // re-resolution below — `refreshOrganizations` only asks the server for
      // the active org `if (orgs.length > 0 && !activeOrganization)`, so the
      // next sign-in in this tab would inherit the previous user's active
      // workspace in context while storage had (correctly) forgotten it.
      // `activeMember` follows from the effect that watches `activeOrganization`.
      // Same pairing `deleteOrganization` / `leaveOrganization` already use in
      // this file: drop the in-memory reference and the stored id together.
      setOrganizations([]);
      setActiveOrganization(null);
      bootMemberRef.current = null;
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      // Unconditional: `createAuthClient.signOut` clears `TokenStorage` BEFORE
      // it rethrows a server error, so a failed call still leaves this tab
      // without a session — the caches it authenticated for must go with it.
      // When the sign-out answered a provider-logout redirect, the client has
      // already started that navigation; this still runs first, because the
      // page unloads in a later task. It matters there too: `sessionStorage`
      // survives the round trip, since the provider sends the browser back to
      // this SPA's sign-in page in the same tab.
      purgeSignedOutClientCaches();
      setIsLoading(false);
    }
  }, [client]);

  const updateUser = useCallback(
    async (data: Partial<AuthUser>) => {
      setError(null);
      try {
        await client.updateUser(data);
        // The write's answer is NOT the user: better-auth's `/update-user`
        // answers `{ status: true }`. Installed as the session user, it was a
        // user with no `id`, `name` or `email` until the rotation re-read below
        // landed, and every consumer keyed on the identity (the console's
        // `/auth/me/permissions` request key among them) dropped its children
        // and remounted them: the page blanked and lost its local state, the
        // profile card's "saved" confirmation included (objectstack#36972).
        // So the same user keeps its identity and takes the fields it just
        // wrote, which is how better-auth itself builds the stored row
        // (the session user spread with the written fields). A later
        // re-resolution (`loadSession`) replaces it with the server's copy.
        setUser((prev) => (prev ? { ...prev, ...data } : prev));
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  const forgotPassword = useCallback(
    async (email: string) => {
      setError(null);
      try {
        await client.forgotPassword(email);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  const sendVerificationEmail = useCallback(
    async (email: string, callbackURL?: string) => {
      setError(null);
      try {
        await client.sendVerificationEmail(email, callbackURL);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  const resetPassword = useCallback(
    async (token: string, newPassword: string) => {
      setError(null);
      try {
        await client.resetPassword(token, newPassword);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  // --- Phone-number OTP (framework#2780) --------------------------------

  const sendPhoneOtp = useCallback(
    async (phoneNumber: string) => {
      setError(null);
      try {
        await client.sendPhoneOtp(phoneNumber);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  const signInWithPhoneOtp = useCallback(
    async (phoneNumber: string, code: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const result = await client.signInWithPhoneOtp(phoneNumber, code);
        if (result.twoFactor) {
          // The code was accepted for an account with an enrolled second
          // factor: no session yet, the code step follows.
          setTwoFactorChallenge(result.twoFactor);
          return { twoFactorRequired: true };
        }
        setTwoFactorChallenge(null);
        setUser(result.user);
        setSession(result.session);
        return { twoFactorRequired: false };
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      } finally {
        setIsLoading(false);
      }
    },
    [client],
  );

  const signInWithPhonePassword = useCallback(
    async (phoneNumber: string, password: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const result = await client.signInWithPhonePassword(phoneNumber, password);
        if (result.twoFactor) {
          // Same answer as the email path: the code step follows (objectstack#32107).
          setTwoFactorChallenge(result.twoFactor);
          return { twoFactorRequired: true };
        }
        setTwoFactorChallenge(null);
        setUser(result.user);
        setSession(result.session);
        return { twoFactorRequired: false };
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      } finally {
        setIsLoading(false);
      }
    },
    [client],
  );

  const requestPhonePasswordReset = useCallback(
    async (phoneNumber: string) => {
      setError(null);
      try {
        await client.requestPhonePasswordReset(phoneNumber);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  const resetPasswordWithPhoneOtp = useCallback(
    async (phoneNumber: string, otp: string, newPassword: string) => {
      setError(null);
      try {
        await client.resetPasswordWithPhoneOtp(phoneNumber, otp, newPassword);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  // ADR-0069 — the API fetch interceptor emits an auth-policy gate; raise the
  // remediation overlay. Don't override an already-shown gate.
  useEffect(() => {
    return authGateEvents.subscribe((gate) => {
      setRemediationRequired((prev) => prev ?? gate);
    });
  }, []);

  const enrollTotp = useCallback((password: string) => client.enrollTotp(password), [client]);
  const verifyTotp = useCallback((code: string) => client.verifyTotp(code), [client]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string, options?: { revokeOtherSessions?: boolean }) => {
      setError(null);
      // Ending the other sessions replaces this one too, and the server opens
      // the new one in the account's default organization. The person stays in
      // the one they are working in: it is set active again, then the new
      // session is read. The held user stays, since only its stamps moved and
      // a new object would mount the page again and drop its confirmation.
      const keepOrgId = options?.revokeOtherSessions ? activeOrgIdRef.current : null;
      const generation = keepOrgId ? ++sessionLoadGeneration.current : null;
      if (keepOrgId) sessionLoadInFlight.current = true;
      try {
        await client.changePassword(currentPassword, newPassword, options);
      } catch (err) {
        if (keepOrgId) sessionLoadInFlight.current = false;
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
      if (!keepOrgId) return;
      try {
        await client.setActiveOrganization(keepOrgId);
        const reading = await readSessionInTime(client);
        if (reading && sessionLoadGeneration.current === generation) setSession(reading.session);
        sessionLoadInFlight.current = false;
      } catch {
        // The password IS changed, so this is not its failure. Adopt the
        // organization the server put the new session in instead; the flag is
        // lowered first, for that re-read to hold it.
        sessionLoadInFlight.current = false;
        notifyActiveOrganizationMayHaveMoved();
      }
    },
    [client],
  );

  const setInitialPassword = useCallback(
    async (newPassword: string) => {
      setError(null);
      try {
        await client.setInitialPassword(newPassword);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  const hasLocalPassword = useCallback(
    (): Promise<boolean> => client.hasLocalPassword(),
    [client],
  );

  // objectstack#39255 — bumped by `refreshAuthConfig` once the re-read is in,
  // so `getAuthConfig` gets a new identity and the effects keyed on it read
  // the new answer (the client already holds it: no second request).
  const [authConfigGeneration, setAuthConfigGeneration] = useState(0);
  const getAuthConfig = useCallback(
    (): Promise<AuthPublicConfig> => {
      // Read so the generation is a real dependency of this callback.
      void authConfigGeneration;
      return client.getConfig();
    },
    [client, authConfigGeneration],
  );

  const refreshAuthConfig = useCallback(async (): Promise<AuthPublicConfig> => {
    const config = typeof client.refreshConfig === 'function'
      ? await client.refreshConfig()
      : await client.getConfig();
    setAuthConfigGeneration((n) => n + 1);
    return config;
  }, [client]);

  const signInWithProvider = useCallback(
    async (providerId: string, options?: SignInWithProviderOptions) => {
      setError(null);
      try {
        await client.signInWithProvider(providerId, options);
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client],
  );

  // --- Organization methods ---

  /**
   * `sessionActiveOrgId` — objectui#12809. Passed only by the load that follows
   * a `get-session` answer (the effect below), and only when that answer
   * carries the organization plugin's `activeOrganizationId`. The session
   * already names the server's active organization, so it is named from that
   * id and the list answer: no `get-full-organization` round trip, whose extra
   * fields (members, invitations) nothing the console reads. Every other caller
   * (a mutation, `refreshOrganizations()` on the context) asks the server, as
   * before: the session in hand may predate what that mutation changed.
   */
  const refreshOrganizations = useCallback(async (
    isCancelled?: () => boolean,
    sessionActiveOrgId?: string | null,
  ) => {
    if (!enabled || isPreviewMode) return;
    setIsOrganizationsLoading(true);
    try {
      const orgs = await client.listOrganizations();
      if (isCancelled?.()) return orgs;
      setOrganizations(orgs);
      // If no active org is set but orgs exist, try to get active from server
      if (orgs.length > 0 && !activeOrganization) {
        let active: AuthOrganization | null = null;
        if (sessionActiveOrgId !== undefined) {
          // An id the list does not carry is no membership of this user's: the
          // server's full-organization read refuses it the same way.
          active = (sessionActiveOrgId && orgs.find((o) => o.id === sessionActiveOrgId)) || null;
        } else {
          try {
            active = await client.getActiveOrganization();
          } catch {
            // No active org set — that's fine
            active = null;
          }
        }
        // Single-membership repair (ADR-0081): a session created before the
        // server-side active-org stamp existed carries no active org even
        // though the user belongs to exactly one — activate it so org-scoped
        // UI ({current_org_id} nav links, org endpoints) works without a
        // re-login. With multiple orgs the choice stays with the user.
        if (!active && orgs.length === 1) {
          try {
            active = await client.setActiveOrganization(orgs[0].id);
          } catch {
            active = null;
          }
        }
        if (isCancelled?.()) return orgs;
        if (bootMemberRef.current && bootMemberRef.current.orgId !== active?.id) {
          bootMemberRef.current = null;
        }
        if (active) {
          setActiveOrganization(active);
          ActiveOrganizationStorage.set(active.id);
        } else if (activeOrgIdRef.current === null) {
          // objectui#12698 — the server answered "no active organization"
          // (and, at one membership, refused the repair above). The stored id
          // is a cache of a SERVER-owned fact, so it goes with that answer:
          // left in place it keeps stamping `X-Tenant-ID` and keying the
          // metadata seed cache for an organization this session does not
          // hold — e.g. the one a refused `set-active` cleared server-side
          // (better-auth nulls the session's active org before it refuses a
          // non-member). The `activeOrgIdRef` guard keeps a user switch that
          // landed while this request was in flight from being wiped.
          ActiveOrganizationStorage.clear();
        }
      }
      return orgs;
    } catch (err) {
      // A route change / unmount racing the in-flight request is not a real
      // failure — only warn when this call is still the one that matters.
      if (!isCancelled?.()) {
        console.warn('[AuthProvider] Failed to load organizations:', err);
      }
    } finally {
      if (!isCancelled?.()) {
        setIsOrganizationsLoading(false);
        // In `finally`, so a failed `listOrganizations` still counts as an
        // answer. It is not a good answer, but leaving it unresolved would
        // strand every gate that waits on it (objectui#5619).
        setOrganizationsResolved(true);
      }
    }
  }, [client, enabled, isPreviewMode, activeOrganization]);

  // Refresh the active member row whenever the active org changes. Used by
  // role-gated UI (e.g. the marketplace install entries). Preview / no-auth
  // modes are treated as admin so dev/demo workflows keep all features.
  // Keyed on the organization's id: a rename (objectstack#43980) is the same
  // organization and the same member row.
  const activeOrgId = activeOrganization?.id ?? null;
  const refreshActiveMember = useCallback(async () => {
    if (!enabled || isPreviewMode) {
      const role = isPreviewMode ? (previewMode?.simulatedRole ?? 'admin') : 'admin';
      setActiveMember({
        id: 'preview-member',
        organizationId: activeOrgId ?? 'preview-org',
        userId: 'preview-user',
        role,
      } as AuthOrganizationMember);
      // Neither mode runs `refreshOrganizations` (its effect requires a real
      // `user`, and the callback itself returns early), so this is the one
      // place that can close BOTH halves for them (objectui#5619).
      setOrganizationsResolved(true);
      setActiveMemberResolved(true);
      return;
    }
    if (activeOrgId === null) {
      // "No active organization" is a real answer about the member row — but
      // only once the org list itself has come back, which is what
      // `organizationsResolved` below contributes. On mount this branch runs
      // with the pipeline not yet started, and the combined flag stays false.
      setActiveMember(null);
      setActiveMemberResolved(true);
      return;
    }
    // A switch re-opens the question: until `getActiveMember()` answers for the
    // NEW org, `activeMember` still holds the OLD org's row.
    setActiveMemberResolved(false);
    const boot = bootMemberRef.current;
    bootMemberRef.current = null;
    try {
      const member = boot && boot.orgId === activeOrgId
        ? await boot.answer
        : await client.getActiveMember();
      setActiveMember(member);
    } catch (err) {
      console.warn('[AuthProvider] Failed to load active member:', err);
      setActiveMember(null);
    } finally {
      setActiveMemberResolved(true);
    }
  }, [client, enabled, isPreviewMode, previewMode, activeOrgId]);

  /**
   * objectui#5664 — the session-user-change invariant.
   *
   * Declared BEFORE the two effects below on purpose: effects run in the order
   * their hooks were called, so this settles "whose browser is this" before
   * `refreshActiveMember` and `refreshOrganizations` read or write anything
   * org-scoped. `refreshOrganizations` in particular calls
   * `ActiveOrganizationStorage.set()`, which resolves its key through the
   * pointer this establishes.
   *
   * Keyed on the session user ID rather than wired into each of the five
   * places that set `user` (mount / `refreshSession` / rotation, sign-in,
   * sign-up, and the two provider flows). One implementation, and a sign-in
   * path added later is covered without being told to be.
   *
   * Preview and auth-disabled mounts are excluded because their identities are
   * SYNTHETIC — a fixed `preview-user` / `guest` id. Adopting one would read as
   * a user change and purge a real user's state on any browser that opened a
   * marketplace demo.
   *
   * What "purge" means, and why it is wholesale rather than key-by-key, is in
   * `ActiveOrganizationStorage.ts`: it is an allowlist sweep, so the NEXT
   * un-namespaced key is covered before anyone writes it.
   */
  useEffect(() => {
    if (!enabled || isPreviewMode) return;
    const sessionUserId = user?.id;
    if (!sessionUserId) return;
    SessionUserScope.adopt(sessionUserId);
  }, [user?.id, enabled, isPreviewMode]);

  useEffect(() => {
    refreshActiveMember();
  }, [refreshActiveMember]);

  // Load organizations once user is authenticated
  //
  // objectui#12809 — a session answer that carries the organization plugin's
  // `activeOrganizationId` already names the server's active organization, so
  // the member row is asked for now, beside `organization/list`, instead of
  // after the active organization lands. A StrictMode effect replay finds the
  // same question already asked and does not ask again.
  useEffect(() => {
    if (!(user && enabled && !isPreviewMode)) return;
    let cancelled = false;
    const sessionActiveOrgId = session?.activeOrganizationId;
    if (typeof sessionActiveOrgId === 'string' && !activeOrganization) {
      const asked = bootMemberRef.current;
      if (!asked || asked.orgId !== sessionActiveOrgId || asked.userId !== user.id) {
        const answer = client.getActiveMember();
        // Taken later, or dropped: either way it must not surface as unhandled.
        answer.catch(() => undefined);
        bootMemberRef.current = { orgId: sessionActiveOrgId, userId: user.id, answer };
      }
    }
    refreshOrganizations(() => cancelled, sessionActiveOrgId);
    return () => { cancelled = true; };
  }, [user, enabled, isPreviewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // objectui#5750 — keep `activeOrgIdRef` current for every path that can
  // move `activeOrganization`, not only `switchOrganization` (e.g.
  // `refreshOrganizations`' single-membership repair calls
  // `client.setActiveOrganization` directly). `switchOrganization` also
  // writes it synchronously on its own success, below — this effect is the
  // fallback for every OTHER path, and re-affirms after commit.
  useEffect(() => {
    activeOrgIdRef.current = activeOrganization?.id ?? null;
  }, [activeOrganization]);

  /**
   * objectui#5750 — `switchOrganization` now DECLARES the re-resolution
   * instead of relying on the objectui#4467 rotation subscription noticing
   * one by accident.
   *
   * Why that accident cannot be trusted here: `POST /organization/set-active`
   * always returns the SIGNED `token.signature` spelling in `set-auth-token`
   * (better-auth's `bearer()` fires for any response that stages a session
   * cookie), which differs from the UNSIGNED `session.token` spelling the
   * client normally holds — so `TokenStorage.set` reads the flip as a
   * rotation and the objectui#4467 subscription re-resolves identity. That
   * accidental rotation is deterministic on the RAW token, not on the
   * organization — so a SECOND switch whose response lands before the FIRST
   * switch's follow-up `get-session` has re-armed it (re-stored the unsigned
   * spelling) writes the SAME signed value already in storage. No value
   * change, no notification, no re-resolution — `user.positions` is left
   * answering for the organization the FIRST switch targeted, while
   * `activeOrganization` already reads as the new one. Measured in #5749/#5750.
   *
   * The fix does not add a second call on the common path: it SUPPRESSES the
   * accidental one (via `sessionLoadInFlight`, the same flag that already
   * suppresses the rotation observed inside `loadSession`'s own
   * `getSession()` call) and re-resolves explicitly instead, so a switch that
   * changes the active organization still spends exactly one `get-session` —
   * now unconditionally, so it does not depend on which spelling happened to
   * already be in storage.
   */
  const switchOrganization = useCallback(
    async (orgId: string) => {
      setError(null);
      const previousOrgId = activeOrgIdRef.current;
      bootMemberRef.current = null;
      sessionLoadInFlight.current = true;
      // objectstack#40210: claim the generation before the switch round-trip.
      // An adoption of a server-moved organization (useServerOrganizationAdoption)
      // that started before this point then drops its reading, and none,
      // earlier or later, lowers this switch's in-flight flag.
      ++sessionLoadGeneration.current;
      try {
        const org = await client.setActiveOrganization(orgId);
        setActiveOrganization(org);
        // Persist for header injection
        if (org) {
          ActiveOrganizationStorage.set(org.id);
        } else {
          ActiveOrganizationStorage.clear();
        }
        const newOrgId = org?.id ?? null;
        if (newOrgId !== previousOrgId) {
          activeOrgIdRef.current = newOrgId;
          // A LATER switch may already be in flight by the time this
          // `getSession()` answer comes back (no debounce guards repeat
          // switches — see the WorkspaceSwitcher/OrganizationLayout callers).
          // Discard this answer if a newer switch has since claimed the
          // generation, rather than clobber fresher, later-organization data
          // with a stale, earlier one.
          const generation = ++sessionLoadGeneration.current;
          await loadSession(() => sessionLoadGeneration.current !== generation);
        }
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      } finally {
        sessionLoadInFlight.current = false;
      }
    },
    [client, loadSession],
  );

  // objectstack#40210 — follow an active organization the server moved
  // (a metadata action's create / set-active / invitation accept over the
  // data lane); see `useServerOrganizationAdoption`.
  useServerOrganizationAdoption({
    active: enabled && !isPreviewMode && holdsSession,
    client,
    activeOrgIdRef,
    sessionLoadInFlight,
    sessionLoadGeneration,
    onActiveOrganizationMoving: () => { bootMemberRef.current = null; },
    setUser,
    setSession,
    setOrganizations,
    setActiveOrganization,
    setAdoptionPending,
  });

  // objectstack#43980 — follow a rename the server made (a metadata action's
  // `organization/update`).
  useOrganizationDetailsFollow({
    active: enabled && !isPreviewMode && holdsSession,
    client,
    setOrganizations,
    setActiveOrganization,
  });

  const createOrganization = useCallback(
    async (data: {
      name: string;
      slug: string;
      logo?: string;
      timezone?: string;
      edition?: string;
    }): Promise<AuthOrganization> => {
      setError(null);
      try {
        const org = await client.createOrganization(data);
        // Refresh the list and set as active
        await refreshOrganizations();
        await switchOrganization(org.id);
        return org;
      } catch (err) {
        const authError = err instanceof Error ? err : new Error(String(err));
        setError(authError);
        throw authError;
      }
    },
    [client, refreshOrganizations, switchOrganization],
  );

  const updateOrganization = useCallback(
    async (orgId: string, data: Partial<Pick<AuthOrganization, 'name' | 'slug' | 'logo' | 'metadata'>>) => {
      const updated = await client.updateOrganization(orgId, data);
      // Refresh local list & active org reference if it matches
      await refreshOrganizations();
      if (activeOrganization?.id === orgId) {
        setActiveOrganization(updated);
      }
      return updated;
    },
    [client, refreshOrganizations, activeOrganization],
  );

  const deleteOrganization = useCallback(
    async (orgId: string) => {
      await client.deleteOrganization(orgId);
      if (activeOrganization?.id === orgId) {
        setActiveOrganization(null);
        ActiveOrganizationStorage.clear();
      }
      await refreshOrganizations();
    },
    [client, activeOrganization, refreshOrganizations],
  );

  const leaveOrganization = useCallback(
    async (orgId: string) => {
      await client.leaveOrganization(orgId);
      if (activeOrganization?.id === orgId) {
        setActiveOrganization(null);
        ActiveOrganizationStorage.clear();
      }
      await refreshOrganizations();
    },
    [client, activeOrganization, refreshOrganizations],
  );

  const getMembers = useCallback(
    (orgId: string): Promise<AuthOrganizationMember[]> => client.getMembers(orgId),
    [client],
  );

  const inviteMember = useCallback(
    (data: {
      organizationId: string;
      email: string;
      role: string;
      businessUnitId?: string;
      positions?: string[];
    }): Promise<AuthInvitation> => client.inviteMember(data),
    [client],
  );

  /**
   * [framework ADR-0090 D12 / ADR-0105 D8] What the caller may delegate — the
   * narrowing input for the scoped-invitation placement pickers. `null` when
   * the deployment doesn't expose it, so consumers hide placement entirely.
   */
  const describeDelegableScope = useCallback(
    () => client.describeDelegableScope(),
    [client],
  );

  const removeMember = useCallback(
    (data: { organizationId: string; memberIdOrEmail: string }): Promise<void> =>
      client.removeMember(data),
    [client],
  );

  const updateMemberRole = useCallback(
    (data: { organizationId: string; memberId: string; role: string }): Promise<void> =>
      client.updateMemberRole(data),
    [client],
  );

  const listInvitations = useCallback(
    (orgId: string): Promise<AuthInvitation[]> => client.listInvitations(orgId),
    [client],
  );

  const cancelInvitation = useCallback(
    (invitationId: string): Promise<void> => client.cancelInvitation(invitationId),
    [client],
  );

  const getInvitation = useCallback(
    (invitationId: string): Promise<AuthInvitation> => client.getInvitation(invitationId),
    [client],
  );

  const getInvitationPreview = useCallback(
    (invitationId: string): Promise<AuthInvitationPreview | null> =>
      client.getInvitationPreview(invitationId),
    [client],
  );

  const acceptInvitation = useCallback(
    async (invitationId: string): Promise<void> => {
      await client.acceptInvitation(invitationId);
      await refreshOrganizations();
    },
    [client, refreshOrganizations],
  );

  const acceptInvitationOneStep = useCallback(
    (input: AuthInvitationOneStepInput): Promise<AuthInvitationOneStepOutcome> =>
      client.acceptInvitationOneStep(input),
    [client],
  );

  const rejectInvitation = useCallback(
    (invitationId: string): Promise<void> => client.rejectInvitation(invitationId),
    [client],
  );

  const listUserInvitations = useCallback(
    (): Promise<AuthInvitation[]> => client.listUserInvitations(),
    [client],
  );

  // Real auth is "enabled" only when the prop is true AND we're not in preview mode.
  // Guest mode (enabled=false) and preview mode both have hardcoded `isAuthenticated`
  // and a no-op signOut backend, so consumers should hide sign-out UIs.
  const isAuthEnabled = enabled && !isPreviewMode;

  // objectui#5619 — see `AuthContext.isMembershipResolved` for the contract.
  //
  // Three modes, three reasons:
  //  - preview / auth-disabled: no pipeline runs; `refreshActiveMember`'s first
  //    branch closes both halves on its own effect.
  //  - no user: there is no membership to fetch, so the question is answered.
  //    Without this the flag would sit false forever on an unauthenticated
  //    visitor and hang any gate that waits on it. Consumers that must also
  //    wait for the SESSION read `isLoading` alongside this (the hook does).
  //  - signed in: both halves, because "no active organization" only means
  //    "no member row" once the org list has actually come back.
  const isMembershipResolved = !isAuthEnabled
    ? activeMemberResolved
    : user == null
      ? true
      : organizationsResolved && activeMemberResolved;

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      isAuthenticated,
      sessionEndedBySignOut,
      signOutReturnTo,
      clearSignOutReturnTo,
      isAuthEnabled,
      isLoading,
      sessionReadFailure,
      retrySessionRead,
      error,
      isPreviewMode,
      previewMode: isPreviewMode ? previewMode : null,
      signIn,
      twoFactorChallenge,
      verifySignInTwoFactor,
      cancelTwoFactorChallenge,
      signUp,
      signOut,
      refreshSession,
      updateUser,
      forgotPassword,
      sendVerificationEmail,
      resetPassword,
      sendPhoneOtp,
      signInWithPhoneOtp,
      signInWithPhonePassword,
      requestPhonePasswordReset,
      resetPasswordWithPhoneOtp,
      changePassword,
      remediationRequired,
      setRemediationRequired,
      enrollTotp,
      verifyTotp,
      setInitialPassword,
      hasLocalPassword,
      // ADR-0166 D5 — the client's own closures (`./linkedAccounts`), passed through.
      listLinkedAccounts: client.listLinkedAccounts,
      unlinkAccount: client.unlinkAccount,
      linkSocialAccount: client.linkSocialAccount,
      getAuthConfig,
      refreshAuthConfig,
      signInWithProvider,
      organizations,
      activeOrganization,
      activeMember,
      // objectstack#40336 — a server-moved adoption read with no active
      // organization holds the gate too, apart from the list read's flag.
      isOrganizationsLoading: isOrganizationsLoading || adoptionPending,
      isMembershipResolved,
      switchOrganization,
      createOrganization,
      refreshOrganizations,
      updateOrganization,
      deleteOrganization,
      leaveOrganization,
      getMembers,
      inviteMember,
      describeDelegableScope,
      removeMember,
      updateMemberRole,
      listInvitations,
      cancelInvitation,
      getInvitation,
      getInvitationPreview,
      acceptInvitation,
      acceptInvitationOneStep,
      rejectInvitation,
      listUserInvitations,
    }),
    [
      user, session, isAuthenticated, sessionEndedBySignOut, signOutReturnTo, clearSignOutReturnTo, isAuthEnabled, isLoading, sessionReadFailure, retrySessionRead, error, isPreviewMode, previewMode,
      signIn, twoFactorChallenge, verifySignInTwoFactor, cancelTwoFactorChallenge, signUp, signOut, refreshSession, updateUser, forgotPassword, sendVerificationEmail, resetPassword, changePassword, setInitialPassword, hasLocalPassword, client, getAuthConfig, refreshAuthConfig, signInWithProvider,
      sendPhoneOtp, signInWithPhoneOtp, signInWithPhonePassword, requestPhonePasswordReset, resetPasswordWithPhoneOtp,
      remediationRequired, enrollTotp, verifyTotp,
      organizations, activeOrganization, activeMember, isOrganizationsLoading, adoptionPending, isMembershipResolved, switchOrganization, createOrganization, refreshOrganizations,
      updateOrganization, deleteOrganization, leaveOrganization,
      getMembers, inviteMember, describeDelegableScope, removeMember, updateMemberRole,
      listInvitations, cancelInvitation, getInvitation, getInvitationPreview, acceptInvitation, acceptInvitationOneStep, rejectInvitation, listUserInvitations,
    ],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
