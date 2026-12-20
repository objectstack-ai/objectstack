// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @objectstack/spec/contracts/calendar-feed-doors-service
 *
 * Cross-package contract for the calendar subscription doors' service slot
 * (#39920). The implementation lives in `@objectstack/plugin-auth`, which registers
 * the `sys_calendar_feed` object (declared in `@objectstack/platform-objects`), and is registered as the `calendar-feeds`
 * service.
 *
 * The doors are a person's private calendar subscription link for one
 * calendar view:
 *
 *   POST   /api/v1/calendar-feeds                      make a link
 *   POST   /api/v1/calendar-feeds/:id/reset            replace a link's secret
 *   DELETE /api/v1/calendar-feeds/:id                  delete a link
 *   GET    /api/v1/calendar-feeds/:token/calendar.ics  the iCal feed
 *
 * A self-hosted kernel serves them from the plugin's own mount on the
 * kernel's `http.server`. A hosted tenant kernel owns no socket, so the runtime
 * dispatcher's `/calendar-feeds` domain forwards to this slot instead, as it
 * does for the `personal-views` and `task-notes` slots.
 */

/**
 * The calendar subscription doors' service: the occupant of the
 * `calendar-feeds` slot.
 *
 * Every member is optional. A kernel without `@objectstack/plugin-auth` leaves
 * the slot empty, and a caller probes for the member it needs before calling
 * it.
 */
export interface ICalendarFeedDoorsService {
  /**
   * **The calendar subscription doors, served transport-neutrally.**
   *
   * Every answer is exactly the self-hosted mount's (one body, two faces):
   *  - The three management doors resolve the caller from the request's own
   *    credentials (`401` with none). Making or resetting a link needs an
   *    interactive session.
   *  - The feed door takes no credential but the token in its path. Every
   *    link that does not serve (unknown, reset or deleted, owner banned or no
   *    longer a member, subscriptions switched off, view gone) answers the
   *    same `404 RESOURCE_NOT_FOUND`.
   *  - A request whose method and path are not a door's answers
   *    `404 ENDPOINT_NOT_FOUND`; the dispatcher never forwards one.
   *
   * A web-standard `Request` goes in and a `Response` comes out. An empty slot
   * or an absent member answers a typed `501`, ⛔ never the dispatcher's
   * `404 ROUTE_NOT_FOUND`.
   *
   * @param request - The forwarded request, its URL path the door's own wire path
   * @returns The door's answer
   */
  handleCalendarFeedDoor?(request: Request): Promise<Response>;
}
