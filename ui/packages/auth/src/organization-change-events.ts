/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Client side of "the server moved this session's active organization"
 * (objectstack#40210).
 *
 * `AuthProvider` moves the active organization itself when the console's own
 * switcher asks (`switchOrganization`, over the auth lane). Six calls move it
 * on the server without the provider: better-auth's `organization/create`
 * (makes the new organization active unless the body says
 * `keepCurrentActiveOrganization`), `organization/set-active` and
 * `organization/accept-invitation` (both make the named organization active),
 * and `organization/leave`, `organization/delete` and
 * `organization/remove-member` (each clears the session's active organization
 * when it was the one left, deleted, or the caller removed themselves from;
 * objectstack#41383: after 「离开组织」 the account footer kept naming the
 * organization the person had just left).
 * A metadata `type: 'api'` action that posts to one of them runs over the DATA
 * lane (`createAuthenticatedFetch`), so the provider never heard of it and the
 * console kept the old organization, its `X-Tenant-ID` stamp and its sidebar
 * until a reload. better-auth's create writes the session row and sets no
 * cookie, so no token rotation announces it either.
 *
 * The wrapper reports a successful one here; `AuthProvider` subscribes, reads
 * the session and the organization list once, and adopts the organization the
 * server now names. The report is a hint, never the verdict: the server's
 * answer decides, so a create that kept the current organization changes
 * nothing, and a leave, delete or removal of another organization (or of
 * another member) moves nothing either. Every other organization call
 * (invitations sent, role changes) leaves the active organization where it is
 * and is not reported.
 *
 * `organization/update` moves nothing but changes what an organization is
 * called (objectstack#43980: after 「重命名组织」 the account row kept the old
 * name until a reload). It has a report of its own, `organizationDetailsEvents`,
 * which `useOrganizationDetailsFollow` answers with one read of the
 * organization list: no session and no member row.
 *
 * Same module-level emitter shape as `session-end-events.ts`, which keeps the
 * plain fetch wrapper free of React.
 */

/**
 * The better-auth organization endpoints whose success moves the session's
 * active organization, as the last path segments after `/organization/`.
 */
export const ACTIVE_ORGANIZATION_MOVING_ENDPOINTS = [
  'create',
  'set-active',
  'accept-invitation',
  'leave',
  'delete',
  'remove-member',
] as const;

const MOVING_PATH = new RegExp(
  `/auth/organization/(?:${ACTIVE_ORGANIZATION_MOVING_ENDPOINTS.join('|')})/?$`,
  'i',
);

/** The methods that can change server state; `GET`, `HEAD` and `OPTIONS` never move anything. */
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Whether a request to `url` with `method` is one of the calls whose success
 * may move the session's active organization. The query string and fragment
 * are ignored; only a mutating method (`MUTATING_METHODS`) reports.
 */
export function movesActiveOrganization(url: string, method: string | undefined): boolean {
  if (!MUTATING_METHODS.has((method ?? 'GET').toUpperCase())) return false;
  const path = url.split(/[?#]/, 1)[0];
  return MOVING_PATH.test(path);
}

const DETAILS_PATH = /\/auth\/organization\/update\/?$/i;

/**
 * Whether a request to `url` with `method` is the call that changes an
 * organization's own details (name, slug, logo): better-auth's
 * `organization/update`, the one door for the three. Read as
 * {@link movesActiveOrganization} reads a URL.
 */
export function changesOrganizationDetails(url: string, method: string | undefined): boolean {
  if (!MUTATING_METHODS.has((method ?? 'GET').toUpperCase())) return false;
  return DETAILS_PATH.test(url.split(/[?#]/, 1)[0]);
}

type Listener = () => void;

function createEmitter() {
  const listeners = new Set<Listener>();
  return {
    emit(): void {
      for (const l of Array.from(listeners)) {
        try { l(); } catch { /* a listener throwing must not break others */ }
      }
    },
    /** Subscribe; returns an unsubscribe fn. */
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** `emit` reports that a call which may move the active organization succeeded. */
export const organizationChangeEvents = createEmitter();

/** `emit` reports that a call which changes an organization's details succeeded. */
export const organizationDetailsEvents = createEmitter();

/**
 * Report that a call which may have moved the session's active organization
 * succeeded, for a caller outside this package (the action door in
 * `@object-ui/app-shell`, objectstack#41383). Emit-only: the emitter itself
 * stays package-internal, so nothing outside `@object-ui/auth` can subscribe
 * to or fake its listeners. The report is a hint; `AuthProvider` reads the
 * session and adopts what the server now names.
 */
export function notifyActiveOrganizationMayHaveMoved(): void {
  organizationChangeEvents.emit();
}

/**
 * Report that a call which changes an organization's details succeeded, for the
 * same outside caller and under the same rule: emit-only, a hint. `AuthProvider`
 * reads the organization list and takes what the server now says.
 */
export function notifyOrganizationDetailsMayHaveChanged(): void {
  organizationDetailsEvents.emit();
}
