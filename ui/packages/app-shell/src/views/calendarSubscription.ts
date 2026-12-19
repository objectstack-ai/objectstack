// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A member's private calendar subscription link for one calendar view
 * (objectstack#39920).
 *
 * The server side is plugin-auth's `calendar-feed-routes.ts`:
 * - `POST /api/v1/calendar-feeds` `{ object, view, recordUrlBase? }` makes the
 *   caller's link for the view and answers the raw link ONCE
 *   (`201 { id, label, token_prefix, url, path }`). A second link for the same
 *   view answers `409 RESOURCE_CONFLICT` with the existing row's id in
 *   `error.details.id`: the dialog then offers a reset.
 * - `POST /api/v1/calendar-feeds/:id/reset` replaces the secret and answers
 *   the new link the same way; the old link stops working at once.
 *
 * The link itself is `GET …/calendar-feeds/<token>/calendar.ics`, which a
 * calendar app polls with no session. Only its hash is stored, so a link that
 * was not copied when it was shown can only be replaced (reset), never shown
 * again.
 */

/** The doors' base path. */
export const CALENDAR_FEEDS_PATH = '/api/v1/calendar-feeds';

/** The link the server answered: the row's id and the raw feed address. */
export interface CalendarFeedLink {
  id: string;
  url: string;
}

/** What a create answered: the link, or the existing link's id to reset. */
export type CalendarFeedCreateResult =
  | { kind: 'created'; link: CalendarFeedLink }
  | { kind: 'exists'; id: string | undefined };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** The answer's payload: the envelope's `data`, or the body itself. */
function payloadOf(body: unknown): Record<string, unknown> | undefined {
  if (!isRecord(body)) return undefined;
  return isRecord(body.data) ? body.data : body;
}

/** The server's own words for a refused call, else its status. */
async function refusalOf(res: Response, body?: unknown): Promise<Error> {
  let parsed = body;
  if (parsed === undefined) {
    try {
      parsed = await res.json();
    } catch {
      parsed = undefined;
    }
  }
  const error = isRecord(parsed) ? parsed.error : undefined;
  const message = isRecord(error) && typeof error.message === 'string'
    ? error.message
    : isRecord(parsed) && typeof parsed.message === 'string' ? parsed.message : undefined;
  return new Error(message ?? `HTTP ${res.status}`);
}

/** The link in an accepted answer; an answer without one is refused. */
function linkOf(body: unknown, origin: string): CalendarFeedLink {
  const data = payloadOf(body);
  const id = typeof data?.id === 'string' ? data.id : undefined;
  const raw = typeof data?.url === 'string' && data.url
    ? data.url
    : typeof data?.path === 'string' ? data.path : undefined;
  if (!id || !raw) throw new Error('The server answered no calendar link.');
  // A server with no public origin configured answers the path alone: the
  // console's own server origin completes it.
  const url = /^https?:\/\//i.test(raw) ? raw : `${origin.replace(/\/+$/, '')}${raw.startsWith('/') ? '' : '/'}${raw}`;
  return { id, url };
}

/**
 * Make the caller's link for `object`'s calendar view `view`.
 *
 * `serverBase` is the configured server URL (`VITE_SERVER_URL`, empty for the
 * page's own origin); `origin` completes a link answered as a path.
 */
export async function createCalendarFeed(
  fetchImpl: Fetch,
  {
    serverBase,
    origin,
    object,
    view,
    recordUrlBase,
  }: { serverBase: string; origin: string; object: string; view: string; recordUrlBase?: string },
): Promise<CalendarFeedCreateResult> {
  const res = await fetchImpl(`${serverBase}${CALENDAR_FEEDS_PATH}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(recordUrlBase ? { object, view, recordUrlBase } : { object, view }),
  });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  if (res.status === 409) {
    const error = isRecord(body) ? body.error : undefined;
    const details = isRecord(error) ? error.details : undefined;
    const id = isRecord(details) && typeof details.id === 'string' ? details.id : undefined;
    return { kind: 'exists', id };
  }
  if (!res.ok) throw await refusalOf(res, body);
  return { kind: 'created', link: linkOf(body, origin || serverBase) };
}

/** Replace the secret of the caller's link `id`; the old link stops working. */
export async function resetCalendarFeed(
  fetchImpl: Fetch,
  { serverBase, origin, id }: { serverBase: string; origin: string; id: string },
): Promise<CalendarFeedLink> {
  const res = await fetchImpl(`${serverBase}${CALENDAR_FEEDS_PATH}/${encodeURIComponent(id)}/reset`, {
    method: 'POST',
    credentials: 'include',
  });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  if (!res.ok) throw await refusalOf(res, body);
  return linkOf(body, origin || serverBase);
}

/**
 * Where an event's 「Open in the platform」 link points: this console's record
 * page of the list's object, `…/<objectName>/record`, read off the list's own
 * address (`…/apps/<app>/<objectName>[/view/<id>]`). `undefined` when the
 * address does not name the object (the server then links its own default).
 */
export function recordUrlBaseOf(href: string, objectName: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  const segments = url.pathname.split('/');
  const at = segments.lastIndexOf(encodeURIComponent(objectName));
  if (at < 0) return undefined;
  return `${url.origin}${segments.slice(0, at + 1).join('/')}/record`;
}

/** The link as a `webcal://` address: Apple Calendar (and Outlook desktop) subscribe from it. */
export function webcalUrlOf(feedUrl: string): string {
  return feedUrl.replace(/^https?:\/\//i, 'webcal://');
}

/** Google Calendar's 「add by URL」 page for the link. */
export function googleCalendarUrlOf(feedUrl: string): string {
  return `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrlOf(feedUrl))}`;
}

/** Outlook on the web's 「subscribe from web」 page for the link. */
export function outlookCalendarUrlOf(feedUrl: string, name: string): string {
  return `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(feedUrl)}&name=${encodeURIComponent(name)}`;
}
