// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39920] The calendar subscription doors, served transport-neutrally:
 * `ICalendarFeedDoorsService.handleCalendarFeedDoor`
 * (`@objectstack/spec/contracts`), the occupant of the `calendar-feeds` slot.
 *
 * `AuthPlugin` mounts the doors on the kernel's `http.server` only under
 * `registerRoutes`. A hosted tenant kernel owns no socket, so the dispatcher's
 * `/calendar-feeds` domain forwards the request to this member on the request
 * kernel. The member runs the SAME registrar the self-hosted mount runs
 * (`registerCalendarFeedRoutes`) over the SAME deps, on a private route table
 * that never listens (`createDoorTableMember`), so every answer is the
 * mount's own.
 */

import type { ICalendarFeedDoorsService, IHttpServer } from '@objectstack/spec/contracts';
import { createDoorTableMember, type DoorTableRoute } from '@objectstack/plugin-hono-server';

import {
  CALENDAR_FEED_CREATE_ROUTE,
  CALENDAR_FEED_DELETE_ROUTE,
  CALENDAR_FEED_READ_ROUTE,
  CALENDAR_FEED_RESET_ROUTE,
  registerCalendarFeedRoutes,
  type CalendarFeedRoutesDeps,
} from './calendar-feed-routes.js';

/** The four doors, as the self-hosted mount registers them. */
export const CALENDAR_FEED_DOOR_ROUTES: readonly DoorTableRoute[] = Object.freeze([
  { method: 'POST', route: CALENDAR_FEED_CREATE_ROUTE },
  { method: 'POST', route: CALENDAR_FEED_RESET_ROUTE },
  { method: 'GET', route: CALENDAR_FEED_READ_ROUTE },
  { method: 'DELETE', route: CALENDAR_FEED_DELETE_ROUTE },
] as const);

/** The `calendar-feeds` service over `deps`, the deps the self-hosted mount is composed over. */
export function createCalendarFeedDoorsService(deps: () => CalendarFeedRoutesDeps): Required<ICalendarFeedDoorsService> {
  const member = createDoorTableMember(CALENDAR_FEED_DOOR_ROUTES, (http: IHttpServer) =>
    registerCalendarFeedRoutes(http, deps()),
  );
  return { handleCalendarFeedDoor: member };
}
