// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39920] Calendar feed route ledger — the audited disposition of every HTTP
 * route `registerCalendarFeedRoutes` (`calendar-feed-routes.ts`) mounts.
 *
 * `AuthPlugin` registers the calendar subscription doors straight on
 * `IHttpServer`, so neither the dispatcher ledger nor the REST ledger sees
 * them, the same shape as the personal-view family.
 * `calendar-feed-route-ledger.conformance.test.ts` fails when the registrar
 * mounts a route with no row here, and when a row names a route it no longer
 * mounts.
 *
 * This module is package-internal (not exported from the index): it is the
 * guard's data, not public API. It stays import-free, so a guard in another
 * package can read it as a relative SOURCE file.
 */

/** Disposition of a single route. Same vocabulary as the REST ledger. */
export type CalendarFeedRouteDisposition = 'sdk' | 'gap' | 'server-only' | 'public' | 'mismatch';

export interface CalendarFeedRouteLedgerEntry {
  /** `VERB /api/v1/...` — the full wire path. */
  route: string;
  /** Registrar family, for grouping and diff messages. */
  family: string;
  disposition: CalendarFeedRouteDisposition;
  /** Dotted method path on `ObjectStackClient` — required when disposition is `sdk`. */
  client?: string;
  /** One-line rationale. Required for every non-`sdk` disposition. */
  note?: string;
}

export const CALENDAR_FEED_ROUTE_LEDGER: readonly CalendarFeedRouteLedgerEntry[] = [
  { route: 'POST /api/v1/calendar-feeds', family: 'calendar-feeds', disposition: 'gap',
    note: "make the signed-in caller's private subscription link for one calendar view (session only, the raw link answered once); the Console's subscribe dialog is the consumer and the SDK has no method yet" },
  { route: 'POST /api/v1/calendar-feeds/:id/reset', family: 'calendar-feeds', disposition: 'gap',
    note: "replace the secret of the caller's own link, so the old link stops working at once; the Console's calendar subscriptions page is the consumer and the SDK has no method yet" },
  { route: 'DELETE /api/v1/calendar-feeds/:id', family: 'calendar-feeds', disposition: 'gap',
    note: "delete the caller's own link with no object delete grant (the own-row delete door); the Console's calendar subscriptions page is the consumer and the SDK has no method yet" },
  { route: 'GET /api/v1/calendar-feeds/:token/calendar.ics', family: 'calendar-feeds', disposition: 'public',
    note: 'the iCal feed a calendar app polls: no session and no key, the token in the path is the whole credential and admits a read of one view as its owner; every link that does not serve answers the same 404' },
];
