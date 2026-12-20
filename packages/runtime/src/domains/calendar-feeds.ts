// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `/calendar-feeds` domain — the calendar subscription doors, reached through
 * the dispatcher on a kernel with no `http.server` (#39920; ruling A on
 * #22438, applied to this member of the class). The bridge itself is
 * `own-door-bridge.ts`; this file names what it forwards.
 *
 * A self-hosted kernel serves the doors already: plugin-auth mounts them on
 * the kernel's `http.server`. A hosted tenant kernel owns no `http.server`, so
 * this domain forwards the request to the request kernel's `calendar-feeds`
 * slot, the transport-neutral `ICalendarFeedDoorsService.handleCalendarFeedDoor`,
 * and returns its `Response` as it is. Only the four doors' method and path
 * shapes are claimed; every other one under `/calendar-feeds` keeps the
 * ordinary miss.
 *
 * The feed door (`GET …/:token/calendar.ics`) is read by calendar apps, which
 * send no credential: the token in the path is the whole credential, judged
 * by the member. The dispatcher's membership gate skips that one path (as it
 * skips the public share-link resolve), so a browser that happens to carry a
 * session for another environment is judged by the token alone, as the
 * self-hosted mount judges it; the dispatcher's other preamble gates still run.
 */

import type { DomainHandlerDeps, DomainRoute } from '../domain-handler-registry.js';
import { createOwnDoorBridgeDomain, type OwnDoorBridge } from './own-door-bridge.js';

/** What the bridge forwards, and to whom. */
export const CALENDAR_FEEDS_BRIDGE: OwnDoorBridge = Object.freeze({
    prefix: '/calendar-feeds',
    doors: Object.freeze([
        { method: 'POST', pattern: '/calendar-feeds' },
        { method: 'POST', pattern: '/calendar-feeds/:id/reset' },
        { method: 'GET', pattern: '/calendar-feeds/:token/calendar.ics' },
        { method: 'DELETE', pattern: '/calendar-feeds/:id' },
    ] as const),
    slot: 'calendar-feeds',
    member: 'handleCalendarFeedDoor',
    producer: '@objectstack/plugin-auth (AuthPlugin)',
    noun: 'the calendar subscription doors',
    // The catalog key of `noun`: the bridge's `501` follows the request's language.
    nounKey: 'own_door_calendar_feed',
    // Four doors: the `501` says "are".
    nounPlural: true,
    tag: 'calendar-feeds',
});

/** The feed door's clean path (API prefix stripped), environment-scoped spelling included. */
export function isCalendarFeedReadPath(path: string): boolean {
    // Exactly the route, or its environment-scoped spelling: never the same
    // segments under another prefix.
    return /^\/calendar-feeds\/[^/]+\/calendar\.ics$/.test(path.replace(/^\/environments\/[^/]+(?=\/)/, ''));
}

export function createCalendarFeedsDomain(deps: DomainHandlerDeps): DomainRoute {
    return createOwnDoorBridgeDomain(deps, CALENDAR_FEEDS_BRIDGE);
}
