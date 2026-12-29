/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { organizationChangeEvents } from './organization-change-events.js';
import { ActiveOrganizationStorage } from './ActiveOrganizationStorage.js';
import { readSessionInTime } from './bootSession.js';
import type { AuthClient, AuthClientSession, AuthOrganization, AuthUser } from './types.js';

/**
 * What the server says after a call that may have moved the active
 * organization: who is signed in, the organizations the session belongs to,
 * and the one it names active (`null` when it names none, or one the list does
 * not carry). `null` when the server answered no session.
 */
export interface ServerOrganizationReading {
  user: AuthUser;
  session: AuthClientSession;
  organizations: AuthOrganization[];
  active: AuthOrganization | null;
}

/** Read the session and the organization list once, and name the active organization from them. */
export async function readServerOrganizations(client: AuthClient): Promise<ServerOrganizationReading | null> {
  const result = await readSessionInTime(client);
  if (!result) return null;
  const organizations = await client.listOrganizations();
  const activeId = result.session?.activeOrganizationId;
  const active = (typeof activeId === 'string' && organizations.find((o) => o.id === activeId)) || null;
  return { user: result.user, session: result.session, organizations, active };
}

export interface ServerOrganizationAdoptionOptions {
  /** On only while a real session is held (not preview, not signed out). */
  active: boolean;
  client: AuthClient;
  /** The provider's own record of the active organization id, written synchronously. */
  activeOrgIdRef: MutableRefObject<string | null>;
  /** Raised while this re-read runs, so the token-rotation subscription does not re-read again. */
  sessionLoadInFlight: MutableRefObject<boolean>;
  /** Bumped by every re-resolution; an older answer that lost the race is dropped. */
  sessionLoadGeneration: MutableRefObject<number>;
  /** Called before the active organization moves (the provider drops its boot member answer). */
  onActiveOrganizationMoving: () => void;
  /**
   * The provider's own `user` setter. objectstack#40352 — called with an
   * updater that keeps the held object when the reading names the same person
   * with the same fields, so the provider's effects keyed on `user` (the
   * organization-list load among them) do not run again for that person.
   */
  setUser: Dispatch<SetStateAction<AuthUser | null>>;
  setSession: (session: AuthClientSession) => void;
  setOrganizations: (organizations: AuthOrganization[]) => void;
  /** `null` when the server cleared the session's active organization (objectstack#41383). */
  setActiveOrganization: (organization: AuthOrganization | null) => void;
  /**
   * objectstack#40336 — the provider's own `adoptionPending` state, which the
   * context folds into `isOrganizationsLoading`. Raised while a re-read runs
   * for a provider that holds NO active organization, so the console's
   * organization gate (`RequireOrganization`) waits for the answer instead of
   * judging a person with no organization yet: a page action's post-success
   * hop (`onSuccess.navigate`) lands while this re-read is still in flight. A
   * provider that already holds one is left alone: its gate passes either way,
   * and a loading flag would only blank the page. It is a state of its own,
   * not the list read's flag, so a `refreshOrganizations` settling first does
   * not release the gate this re-read holds (nor the other way round).
   */
  setAdoptionPending: (pending: boolean) => void;
}

/**
 * objectstack#40210 — the console follows an active organization the SERVER
 * moved: a metadata action that created an organization, set one active or
 * accepted an invitation over the data lane (`organization-change-events.ts`).
 *
 * On each report it reads the session and the list once. The list is always
 * taken (a create adds a row the switcher must show, a leave drops one). The
 * active organization moves when the server names one, it is on the list, and
 * it differs from the provider's; it is dropped when the session's own field
 * says the server holds none (objectstack#41383: a leave, a delete, removing
 * oneself). A create that kept the current organization changes nothing, and a
 * reading the server did not answer changes nothing either.
 * The member row follows through the provider's own effect on
 * `activeOrganization`.
 *
 * While it reads for a provider that holds no active organization (a person
 * creating their first one), it holds the provider's organizations loading
 * flag (objectstack#40336, through its own `adoptionPending` state), so the hop to the created organization's page
 * waits for this answer instead of being sent to `/organizations`.
 */
export function useServerOrganizationAdoption(options: ServerOrganizationAdoptionOptions): void {
  const { active, client } = options;
  // The options object is rebuilt every render; the subscription reads the
  // latest one through this holder so it is made once per session.
  const latest = useLatest(options);
  // The generation of the adoption that holds `sessionLoadInFlight`, or null
  // when no adoption holds it (a switch or a boot read may).
  const flagOwner = useRef<number | null>(null);
  // The generation of the adoption that raised the provider's adoptionPending
  // state (objectstack#40336), or null. The latest report made with no
  // active organization holds it, and only the holder lowers it, so an older
  // answer settling first does not release a newer read, and every raise is
  // lowered by a `finally` (a failed read lowers it too, and the gate decides).
  const loadingOwner = useRef<number | null>(null);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const unsubscribe = organizationChangeEvents.subscribe(() => {
      const o = latest.current;
      const before = o.sessionLoadGeneration.current;
      const generation = ++o.sessionLoadGeneration.current;
      // This reading holds the flag when nobody did, or when it supersedes the
      // adoption that held it (that one will not lower it: its generation
      // moved). A switch or a boot read holding the flag lowers it itself.
      if (!o.sessionLoadInFlight.current || flagOwner.current === before) {
        flagOwner.current = generation;
      }
      o.sessionLoadInFlight.current = true;
      if (o.activeOrgIdRef.current === null || loadingOwner.current !== null) {
        loadingOwner.current = generation;
        o.setAdoptionPending(true);
      }
      void (async () => {
        try {
          const reading = await readServerOrganizations(client);
          if (cancelled || !reading || o.sessionLoadGeneration.current !== generation) return;
          // objectstack#40352 — the wire hands back a fresh object on every
          // read. Keep the held one when it says the same thing: a new object
          // for the same person re-runs the provider's organization-list load,
          // whose loading flag blanks the console's organization gate and
          // remounts the page. A different person, or a changed field, is set.
          const nextUser = reading.user;
          o.setUser((held) => keepSameUser(held, nextUser));
          o.setSession(reading.session);
          o.setOrganizations(reading.organizations);
          const next = reading.active;
          if (next && next.id !== o.activeOrgIdRef.current) {
            o.onActiveOrganizationMoving();
            o.activeOrgIdRef.current = next.id;
            ActiveOrganizationStorage.set(next.id);
            o.setActiveOrganization(next);
          } else if (!next && o.activeOrgIdRef.current !== null && namesNoActiveOrganization(reading)) {
            // objectstack#41383 — a leave (or a delete, or removing oneself)
            // of the active organization: the server cleared it. The console
            // drops it too, so nothing (the account footer among them) goes
            // on naming an organization the session no longer holds, and the
            // `X-Tenant-ID` stamp goes with it, as a reload's boot would.
            o.onActiveOrganizationMoving();
            o.activeOrgIdRef.current = null;
            ActiveOrganizationStorage.clear();
            o.setActiveOrganization(null);
          }
        } catch {
          /* an unanswered read moves nothing */
        } finally {
          if (loadingOwner.current === generation) {
            loadingOwner.current = null;
            o.setAdoptionPending(false);
          }
          if (flagOwner.current === generation) {
            flagOwner.current = null;
            if (o.sessionLoadGeneration.current === generation) o.sessionLoadInFlight.current = false;
          }
        }
      })();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [active, client, latest]);
}

/**
 * The `user` to hold after a session read: the held object when the read names
 * the same person with the same fields, else the read's own. The provider's
 * effects key on this object, the organization-list load among them, and that
 * load's flag makes the console's organization gate replace the whole page.
 */
export function keepSameUser(held: AuthUser | null, read: AuthUser): AuthUser {
  return held && sameValue(held, read) ? held : read;
}

/**
 * objectstack#41383 — whether the server's answer SAYS there is no active
 * organization: the session carries the organization plugin's field, and it
 * names none, or names one the list no longer carries (a membership gone). A
 * session without the field says nothing about it, and moves nothing.
 */
function namesNoActiveOrganization(reading: ServerOrganizationReading): boolean {
  const session = reading.session;
  return !!session && Object.prototype.hasOwnProperty.call(session, 'activeOrganizationId') && reading.active === null;
}

/**
 * Structural equality over what a session answer carries: primitives, `Date`s,
 * arrays and plain objects (key order ignored). Anything else compares by
 * identity, so an unfamiliar value reads as changed and is set.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** A ref that always holds the latest value (stable identity). */
function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
