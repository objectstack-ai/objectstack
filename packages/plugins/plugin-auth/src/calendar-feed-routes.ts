// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The calendar feed doors: a person's private calendar subscription link for
 * one calendar view (`sys_calendar_feed`, the maintainer's 2026-12-06 scope on
 * the card: a personal private link only, read with its owner's access,
 * revoked as API keys are, `404` for every link that does not serve).
 *
 *   POST   /api/v1/calendar-feeds                      create a link (signed-in session)
 *   POST   /api/v1/calendar-feeds/:id/reset            replace a link's secret (signed-in session)
 *   DELETE /api/v1/calendar-feeds/:id                  delete a link (the own-row delete door)
 *   GET    /api/v1/calendar-feeds/:token/calendar.ics  the feed (PUBLIC: the token is the credential)
 *
 * ## Managing a link
 *
 * Create and reset hand out the raw link exactly once; only `sha256(raw)` is
 * stored. Both need an INTERACTIVE SESSION, as minting an API key does: a
 * request an API key authenticates cannot make a credential. The owner is the
 * caller, and the link's organization is the caller's active organization;
 * neither is read from the body. Create refuses a view that is not a calendar
 * view the caller reads now, and a second link for the same view
 * (`409 RESOURCE_CONFLICT`: reset the existing one instead). Both are refused
 * while the organization has calendar subscriptions switched off. Every write
 * is a row write under a system context attributed to the caller, so the
 * audit writers record each create, reset and delete.
 *
 * ## Reading a link
 *
 * A calendar app cannot sign in, so the feed door takes no session and no
 * key: the token in the path is the whole credential, and it admits a read of
 * ONE view as its owner (a class-2-shaped capability door). Every refusal
 * answers the same `404 RESOURCE_NOT_FOUND` and says nothing about why:
 *  1. the token is not a calendar feed token, or no link carries its hash
 *     (deleted, or replaced by a reset);
 *  2. the link's organization has calendar subscriptions switched off;
 *  3. the owner no longer exists, or is banned (a directory deactivation
 *     bans), the rule the API-key door applies (`isUserBanInForce`);
 *  4. the owner is no longer a member of the link's organization
 *     (`vetOrganizationClaim`, the membership rule every credential meets);
 *  5. an `account`-scope authentication policy holds the owner in the link's
 *     organization (ADR-0069, `accountScopeAuthGate`), the rule the API-key
 *     door applies: a hold, not a revocation, so the link serves again once
 *     the owner meets the policy;
 *  6. the view is gone, is no longer a calendar view, or is out of the owner's
 *     reach (a package view whose name is ambiguous between packages counts
 *     as gone, and so does one whose package is disabled or uninstalled); or
 *     the read of its records is refused.
 * Each is judged on every read, so no removal path needs a hook to revoke a
 * link. A read that fails is a fault, never an empty or a reduced calendar:
 * `503` when the authorization store cannot be read or the authentication
 * policy's computation rejects, `500` when the link, the organization's
 * setting, the owner's row, the view, the object's metadata or the records
 * cannot be read. The auth service's own computation answers a lookup
 * that failed with no hold, so step 5 then holds no one.
 *
 * The words the feed writes itself and the calendar's name
 * (`calendar-feed-words.ts`) are in the owner's language (`sys_user.locale`,
 * else the organization's language, else the app's default): the calendar app
 * that fetches the feed names no reader. The name is the view's label as the
 * console shows it in that language. Create, reset and the hourly
 * `last_used_at` write store it on the link, which is what the list of
 * subscriptions shows.
 *
 * Each token has a budget of its own (`calendar-feed-rate-limit.ts`): past it
 * the door answers `429 RATE_LIMIT_EXCEEDED` with `Retry-After`. It is spent
 * once a link carries the token, before 2 to 6 are judged, so a token no link
 * carries always answers the `404`, and a link over its budget answers the
 * `429` whether or not it serves.
 */

import { createHash, randomBytes } from 'node:crypto';

import {
  accountScopeAuthGate,
  admittingSessionAsk,
  AuthzStoreUnavailableError,
  evaluateAuthGate,
  isAuthzStoreUnavailableError,
  isUserBanInForce,
  keepWhileSessionHolds,
  readOrganizationTextLocale,
  registerOwnRowDeleteRoute,
  resolveRequestExecutionContext,
  resolveUserSecurityContext,
  shouldDenyAnonymous,
  userAuthGateSourceOf,
  vetOrganizationClaim,
  ANONYMOUS_DENY_CODE,
  ANONYMOUS_DENY_MESSAGE,
  ANONYMOUS_DENY_STATUS,
  USER_BAN_FIELDS,
  type AdmittingSessionAsk,
  type OwnRowDeleteDoor,
  type OwnRowDeleteRoutesDeps,
  type RequestAuthService,
  type TenancyServiceResolver,
} from '@objectstack/core';
import type { ErrorCode } from '@objectstack/spec/api';
import type { IHttpRequest, IHttpResponse, IHttpServer } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { resolveThrownHttpError, sendError, sendOk, sendServerFault } from '@objectstack/types';

import { CALENDAR_FEED_CONTENT_TYPE, renderCalendarFeed } from './calendar-feed-ics.js';
import type { CalendarFeedRateLimiter } from './calendar-feed-rate-limit.js';
import { calendarFeedLanguage, calendarFeedObject, calendarFeedOpenLabel, calendarViewName } from './calendar-feed-words.js';
import { serializePerKey } from './per-key-serial.js';
import {
  readCalendarFeedEvents,
  resolveCalendarView,
  type CalendarFeedEngine,
  type CalendarFeedMetadata,
  type CalendarFeedServedRead,
  type CalendarFeedViewSource,
  type ResolvedCalendarView,
} from './calendar-feed-source.js';

/** The object the links are rows of. */
export const CALENDAR_FEED_OBJECT = 'sys_calendar_feed';

/** The routes, as mounted. */
export const CALENDAR_FEED_CREATE_ROUTE = '/api/v1/calendar-feeds';
export const CALENDAR_FEED_RESET_ROUTE = '/api/v1/calendar-feeds/:id/reset';
export const CALENDAR_FEED_DELETE_ROUTE = '/api/v1/calendar-feeds/:id';
export const CALENDAR_FEED_READ_ROUTE = '/api/v1/calendar-feeds/:token/calendar.ics';

/** The settings an organization switches its calendar subscriptions off with (scope `tenant`). */
export const CALENDAR_FEED_SETTINGS_NAMESPACE = 'calendar_feeds';
export const CALENDAR_FEED_SETTINGS_ENABLED_KEY = 'enabled';

/** The visible prefix of every feed token. Never `osk_`: the API-key door never admits a feed token. */
export const CALENDAR_FEED_TOKEN_PREFIX = 'osc_';

/** Bytes of entropy in a token (256 bits). */
const TOKEN_ENTROPY_BYTES = 32;

/** The characters of a token kept, to tell links apart (`token_prefix`). */
const VISIBLE_PREFIX_LEN = 10;

/** A well-formed token: the prefix and 43 base64url characters. */
const TOKEN_SHAPE = /^osc_[A-Za-z0-9_-]{43}$/;

/** At most one `last_used_at` stamp per link per hour. */
export const CALENDAR_FEED_LAST_USED_STAMP_INTERVAL_MS = 60 * 60 * 1000;

/** The body keys the create door reads — the whole accepted set. */
export const CALENDAR_FEED_CREATE_BODY_KEYS: readonly string[] = ['object', 'view', 'recordUrlBase'];

/** The one answer every link that does not serve gets. */
const NOT_FOUND_MESSAGE = 'This calendar link does not exist or no longer works. Ask its owner for a new link.';

const SYSTEM_CONTEXT = { isSystem: true } as const;

/** `sha256(raw)` hex: the at-rest form of a token. */
export function hashCalendarFeedToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

/** A fresh token: the raw secret (shown once), its hash and its visible prefix. */
export function generateCalendarFeedToken(): { raw: string; hash: string; prefix: string } {
  const raw = `${CALENDAR_FEED_TOKEN_PREFIX}${randomBytes(TOKEN_ENTROPY_BYTES).toString('base64url')}`;
  return { raw, hash: hashCalendarFeedToken(raw), prefix: raw.slice(0, VISIBLE_PREFIX_LEN) };
}

/** The settings read the doors make. */
export interface CalendarFeedSettings {
  get(namespace: string, key: string, options?: { tenantId?: string }): Promise<{ value?: unknown } | undefined>;
}

/** The data engine slice the doors read and write through. */
export interface CalendarFeedDoorEngine extends CalendarFeedEngine {
  insert(object: string, data: Record<string, unknown>, options: { context: unknown }): Promise<unknown>;
  update(object: string, data: Record<string, unknown>, options: { context: unknown }): Promise<unknown>;
  delete(object: string, options: { where: Record<string, unknown>; context: ExecutionContext }): Promise<unknown>;
}

/** What the doors are composed over — every service read when a request arrives. */
export interface CalendarFeedRoutesDeps {
  getEngine(): CalendarFeedDoorEngine | undefined;
  /** The `protocol` service's by-name read, a package view's one authority; `undefined` where the kernel has none. */
  getServedRead(): CalendarFeedServedRead | undefined;
  /** The object's definition for the records step, and a package view's where there is no {@link getServedRead}. */
  getMetadata(): CalendarFeedMetadata | undefined;
  /** `undefined` when no settings service is registered: subscriptions are on. */
  getSettings(): CalendarFeedSettings | undefined;
  /** The `i18n` service: the translations of a view's name, and the default language, the last one asked for a feed's words. `undefined` when there is none. */
  getI18n(): unknown;
  /**
   * The deployment's public origin, read when a link is built: what the
   * kernel's `public-origin` resolver answers (`publicOriginService`,
   * `@objectstack/core`; ADR-0043, URL clause as amended), `undefined` when it
   * answers none. ⛔ Never derived from the request.
   */
  getPublicOrigin(): string | undefined;
  /** The auth service sessions, and the policies that hold a link's owner, are read through. */
  getAuth(): RequestAuthService | undefined;
  tenancy: TenancyServiceResolver | undefined;
  /** The caller resolution of the delete door (session or API key). */
  resolveDeleteCaller: OwnRowDeleteRoutesDeps['resolveCaller'];
  /** The feed door's per-token budget: one instance for every face that serves the door. */
  getRateLimiter(): CalendarFeedRateLimiter;
  now?(): Date;
}

/** The delete door's part of the shared own-row delete door. */
export const CALENDAR_FEED_DOOR: OwnRowDeleteDoor = {
  route: CALENDAR_FEED_DELETE_ROUTE,
  object: CALENDAR_FEED_OBJECT,
  ownerField: 'user_id',
  words: { noun: 'calendar link', shortNoun: 'link', owner: 'user' },
};

function headersOf(req: IHttpRequest): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers ?? {})) {
    if (value == null) continue;
    headers.set(name, Array.isArray(value) ? value.join(',') : String(value));
  }
  return headers;
}

/**
 * Who a create or reset is recorded against: the member, and, on an
 * impersonation session, the administrator at the keyboard beside them
 * (`impersonatedBy`, attribution only), so the audit row of a link minted
 * while impersonating names who minted it.
 */
function writerOf(context: ExecutionContext): { attributedUserId: string | undefined; impersonatedBy?: string } {
  const by = (context as { impersonatedBy?: unknown }).impersonatedBy;
  return {
    attributedUserId: context.userId,
    ...(typeof by === 'string' && by ? { impersonatedBy: by } : {}),
  };
}

/** The signed-in caller of a create or reset: a session only, never an API key. */
function resolveSessionCaller(req: IHttpRequest, deps: CalendarFeedRoutesDeps): Promise<ExecutionContext | undefined> {
  return resolveRequestExecutionContext({
    headers: headersOf(req),
    ql: deps.getEngine(),
    authService: deps.getAuth(),
    tenancy: deps.tenancy,
    anonymous: 'fail-closed',
    authGate: 'resolved',
    credentials: 'session-only',
    sessionApi: 'optional',
    session: 'request',
    localization: 'withhold',
    requestLocale: undefined,
    accessToken: 'withhold',
    oauth: undefined,
    onAdmission: undefined,
    transport: undefined,
  }) as Promise<ExecutionContext | undefined>;
}

/**
 * The origin the link is built on: the deployment's public origin, the one
 * every link that leaves the Console is built under, else none.
 *
 * ⛔ Never the request's `Host` / `X-Forwarded-Host`: whoever sends the request
 * names those, so a link built on them points wherever the sender chose, and
 * the resolver's contract is "else none, never a guessed address". With no
 * origin the answer carries the path alone, and the Console completes it with
 * its own server's origin.
 */
function originOf(deps: CalendarFeedRoutesDeps): string | undefined {
  return deps.getPublicOrigin()?.replace(/\/+$/, '') || undefined;
}

/** The link a token reads at: absolute when an origin is known. */
function feedUrl(deps: CalendarFeedRoutesDeps, raw: string): { url: string; path: string } {
  const path = CALENDAR_FEED_READ_ROUTE.replace(':token', raw);
  const origin = originOf(deps);
  return { path, url: origin ? `${origin}${path}` : path };
}

/** Is calendar subscription on for `organizationId`? A read that fails rejects. */
async function subscriptionsEnabled(deps: CalendarFeedRoutesDeps, organizationId: string): Promise<boolean> {
  const settings = deps.getSettings();
  if (!settings) return true;
  const entry = await settings.get(CALENDAR_FEED_SETTINGS_NAMESPACE, CALENDAR_FEED_SETTINGS_ENABLED_KEY, { tenantId: organizationId });
  return !(entry?.value === false || entry?.value === 'false' || entry?.value === 0);
}

/** The language the feeds of an owner whose stored language is `ownerLocale` are written in. */
function languageOf(deps: CalendarFeedRoutesDeps, ownerLocale: unknown, organizationId: string | undefined): Promise<string | undefined> {
  return calendarFeedLanguage(ownerLocale, () => readOrganizationTextLocale(
    (name) => (name === 'settings' ? deps.getSettings() : name === 'i18n' ? deps.getI18n() : undefined),
    organizationId,
  ));
}

/** The name of `view` in the language of its link's owner, for a door that has not read the owner's row. */
async function nameForOwner(
  deps: CalendarFeedRoutesDeps,
  engine: CalendarFeedDoorEngine,
  view: ResolvedCalendarView,
  userId: string | undefined,
  organizationId: string | undefined,
): Promise<string> {
  const [owner] = rowsOf(await engine.find('sys_user', { where: { id: userId }, fields: ['locale'], limit: 1, context: SYSTEM_CONTEXT }));
  return calendarViewName(view.naming, await languageOf(deps, owner?.locale, organizationId), deps);
}

function rowsOf(result: unknown): Record<string, any>[] {
  if (Array.isArray(result)) return result as Record<string, any>[];
  const value = (result as { value?: unknown } | null | undefined)?.value;
  return Array.isArray(value) ? (value as Record<string, any>[]) : [];
}

/** Steps ① to ③ of a managing door: the caller, anonymous, a held sign-in. `undefined` when answered. */
async function sessionCallerOrAnswer(req: IHttpRequest, res: IHttpResponse, deps: CalendarFeedRoutesDeps, path: string): Promise<ExecutionContext | undefined> {
  let context: ExecutionContext | undefined;
  try {
    context = await resolveSessionCaller(req, deps);
  } catch (err) {
    if (isAuthzStoreUnavailableError(err)) {
      sendError(res, err.status, err.code, err.message);
      return undefined;
    }
    sendServerFault(res, 500, 'INTERNAL_ERROR', 'The caller of this request could not be resolved.', err, { method: req.method, path });
    return undefined;
  }
  if (!context || shouldDenyAnonymous({ userId: context.userId, method: req.method })) {
    sendError(res, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE,
      `${ANONYMOUS_DENY_MESSAGE} Calendar links are made from a signed-in session; a request authenticated with an API key cannot make one.`);
    return undefined;
  }
  const gate = evaluateAuthGate(context, '');
  if (gate) {
    sendError(res, 403, gate.code as ErrorCode, gate.message);
    return undefined;
  }
  const query = Object.keys(req.query ?? {});
  if (query.length > 0) {
    sendError(res, 400, 'VALIDATION_ERROR',
      `This request takes no query parameter, and it carries ${query.map((q) => `'${q}'`).join(', ')}. Nothing was changed.`);
    return undefined;
  }
  return context;
}

function readBody(req: IHttpRequest): unknown {
  const body = req.body;
  if (typeof body === 'string') {
    try { return JSON.parse(body); } catch { return Symbol.for('unparseable'); }
  }
  return body;
}

function validRecordUrlBase(value: unknown): string | undefined | false {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 1000) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : false;
  } catch {
    return false;
  }
}

async function handleCreate(req: IHttpRequest, res: IHttpResponse, deps: CalendarFeedRoutesDeps): Promise<void> {
  const where = { method: 'POST', path: CALENDAR_FEED_CREATE_ROUTE };
  const context = await sessionCallerOrAnswer(req, res, deps, CALENDAR_FEED_CREATE_ROUTE);
  if (!context) return;

  const body = readBody(req) as Record<string, unknown> | symbol | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Send { object, view } naming the calendar view to subscribe to. Nothing was created.');
    return;
  }
  const unread = Object.keys(body).filter((k) => !CALENDAR_FEED_CREATE_BODY_KEYS.includes(k));
  if (unread.length > 0) {
    sendError(res, 400, 'VALIDATION_ERROR',
      `Unknown key${unread.length > 1 ? 's' : ''} ${unread.map((k) => `'${k}'`).join(', ')}: a calendar link is made from `
        + '{ object, view, recordUrlBase? } only. It always belongs to the signed-in caller, in their active organization. Nothing was created.');
    return;
  }
  const objectName = typeof body.object === 'string' ? body.object.trim() : '';
  const viewName = typeof body.view === 'string' ? body.view.trim() : '';
  const recordUrlBase = validRecordUrlBase(body.recordUrlBase);
  if (!objectName || !viewName || recordUrlBase === false) {
    sendError(res, 400, 'VALIDATION_ERROR',
      'Name the calendar view by `object` and `view`; `recordUrlBase`, when sent, is an absolute http(s) address. Nothing was created.');
    return;
  }
  const organizationId = context.tenantId;
  if (!organizationId) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Switch to an organization first: a calendar link reads the records of the organization it was made in. Nothing was created.');
    return;
  }

  const engine = deps.getEngine();
  if (!engine) {
    sendError(res, 503, 'SERVICE_UNAVAILABLE', 'Calendar links cannot be made right now: no data engine is registered.');
    return;
  }
  try {
    if (!(await subscriptionsEnabled(deps, organizationId))) {
      sendError(res, 403, 'PERMISSION_DENIED', 'Calendar subscriptions are switched off for this organization. An administrator can turn them on in the organization\'s settings. Nothing was created.');
      return;
    }
    const ownerContext = context as unknown as Record<string, any>;
    // A personal view is named by its row id; anything else names a package view.
    let source: CalendarFeedViewSource = 'personal';
    const reads = { engine, served: deps.getServedRead(), metadata: deps.getMetadata() };
    let view = await resolveCalendarView({ source, viewName, objectName, ...reads, ownerContext });
    if (!view) {
      source = 'package';
      view = await resolveCalendarView({ source, viewName, objectName, ...reads, ownerContext });
    }
    if (!view) {
      sendError(res, 400, 'VALIDATION_ERROR',
        `'${viewName}' is not a calendar view of '${objectName}' that you can open. A calendar link is made from a calendar view. Nothing was created.`);
      return;
    }
    const label = await nameForOwner(deps, engine, view, context.userId, organizationId);
    const token = generateCalendarFeedToken();
    // One at a time per owner and view, so of several creates sent together one
    // finds no link and the others find that one.
    const { existing, inserted } = await serializePerKey(
      `calendar-feed:${JSON.stringify([organizationId, context.userId, objectName, viewName])}`,
      async () => {
        const [found] = rowsOf(await engine.find(CALENDAR_FEED_OBJECT, {
          where: { user_id: context.userId, object_name: objectName, view_name: viewName },
          fields: ['id'],
          limit: 1,
          context,
        }));
        if (found) return { existing: found, inserted: undefined };
        return {
          existing: undefined,
          inserted: await engine.insert(CALENDAR_FEED_OBJECT, {
            user_id: context.userId,
            label,
            object_name: objectName,
            view_source: source,
            view_name: viewName,
            record_url_base: recordUrlBase ?? null,
            token_prefix: token.prefix,
            token_hash: token.hash,
          }, { context: { ...SYSTEM_CONTEXT, ...writerOf(context), tenantId: organizationId } }),
        };
      },
    );
    if (existing) {
      sendError(res, 409, 'RESOURCE_CONFLICT',
        'You already have a calendar link for this view. Reset it to get a new link (the old one stops working), or delete it first. Nothing was created.',
        { details: { id: existing.id } });
      return;
    }
    const id = (inserted as { id?: unknown } | undefined)?.id;
    await keepWhileSessionHolds(sessionHolds(req, deps, context), () =>
      engine.delete(CALENDAR_FEED_OBJECT, { where: { id }, context: { ...SYSTEM_CONTEXT, tenantId: organizationId } as ExecutionContext }));
    sendOk(res, { id, label, token_prefix: token.prefix, ...feedUrl(deps, token.raw) }, 201);
  } catch (err) {
    answerThrown(res, err, 'The calendar link could not be made because of an error on the server.', where);
  }
}

async function handleReset(req: IHttpRequest, res: IHttpResponse, deps: CalendarFeedRoutesDeps): Promise<void> {
  const where = { method: 'POST', path: CALENDAR_FEED_RESET_ROUTE };
  const context = await sessionCallerOrAnswer(req, res, deps, CALENDAR_FEED_RESET_ROUTE);
  if (!context) return;
  const id = typeof req.params?.id === 'string' ? req.params.id.trim() : '';
  if (!id) {
    sendError(res, 400, 'VALIDATION_ERROR', 'Name the calendar link to reset by its id in the path.');
    return;
  }
  const engine = deps.getEngine();
  if (!engine) {
    sendError(res, 503, 'SERVICE_UNAVAILABLE', 'Calendar links cannot be reset right now: no data engine is registered.');
    return;
  }
  try {
    // Read as the caller: a link the caller cannot read and an unknown id answer alike.
    const row = (await engine.findOne(CALENDAR_FEED_OBJECT, { where: { id }, context })) as Record<string, any> | null | undefined;
    if (!row) {
      sendError(res, 404, 'RECORD_NOT_FOUND', `Calendar link ${id} was not found. Nothing was changed.`);
      return;
    }
    if (row.user_id !== context.userId) {
      sendError(res, 403, 'PERMISSION_DENIED', `Calendar link ${id} is another user's link, and a user resets only their own. Nothing was changed.`);
      return;
    }
    const organizationId = typeof row.organization_id === 'string' && row.organization_id ? row.organization_id : context.tenantId;
    if (organizationId && !(await subscriptionsEnabled(deps, organizationId))) {
      sendError(res, 403, 'PERMISSION_DENIED', 'Calendar subscriptions are switched off for this organization. Nothing was changed.');
      return;
    }
    const label = await currentLabel(deps, engine, row, context, organizationId);
    const token = generateCalendarFeedToken();
    // Before the write: a reset replaces the old secret, which cannot be put back.
    await sessionHolds(req, deps, context)();
    await engine.update(CALENDAR_FEED_OBJECT, { id, label, token_hash: token.hash, token_prefix: token.prefix, last_used_at: null }, {
      context: { ...SYSTEM_CONTEXT, ...writerOf(context), ...(organizationId ? { tenantId: organizationId } : {}) },
    });
    sendOk(res, { id, label, token_prefix: token.prefix, ...feedUrl(deps, token.raw) });
  } catch (err) {
    answerThrown(res, err, 'The calendar link could not be reset because of an error on the server.', where);
  }
}

/** Does the session that admitted the caller still hold in the store? */
function sessionHolds(req: IHttpRequest, deps: CalendarFeedRoutesDeps, context: ExecutionContext): AdmittingSessionAsk {
  return admittingSessionAsk({ authService: deps.getAuth(), headers: headersOf(req), userId: context.userId as string });
}

/**
 * The name a reset stores and answers: the view's as it is now, or the stored
 * one when the view no longer serves or could not be read. A reset is how a
 * link is taken back, so no read of its name ever stops one.
 */
async function currentLabel(
  deps: CalendarFeedRoutesDeps,
  engine: CalendarFeedDoorEngine,
  row: Record<string, any>,
  context: ExecutionContext,
  organizationId: string | undefined,
): Promise<unknown> {
  try {
    const view = await resolveCalendarView({
      source: row.view_source === 'personal' ? 'personal' : 'package',
      viewName: String(row.view_name ?? ''),
      objectName: String(row.object_name ?? ''),
      engine,
      served: deps.getServedRead(),
      metadata: deps.getMetadata(),
      ownerContext: context as unknown as Record<string, any>,
    });
    return view ? await nameForOwner(deps, engine, view, context.userId, organizationId) : row.label;
  } catch (err) {
    console.warn(`[calendar-feed] the name of calendar link ${String(row.id)} could not be read, so it was reset under its stored name: ${String((err as Error)?.message ?? err)}`);
    return row.label;
  }
}

function answerThrown(res: IHttpResponse, err: unknown, faultMessage: string, where: { method: string; path: string }): void {
  if (isAuthzStoreUnavailableError(err)) {
    sendError(res, err.status, err.code, err.message);
    return;
  }
  const thrown = resolveThrownHttpError(err, 500);
  if (thrown.status < 500) {
    sendError(res, thrown.status, thrown.code, thrown.message);
    return;
  }
  sendServerFault(res, thrown.status, thrown.code, faultMessage, err, where);
}

/** The feed's answer for every link that does not serve. */
function notFound(res: IHttpResponse): void {
  res.header('Cache-Control', 'no-store');
  sendError(res, 404, 'RESOURCE_NOT_FOUND', NOT_FOUND_MESSAGE);
}

/**
 * Does an `account`-scope authentication policy hold `userId` in
 * `organizationId`? The question the API-key door asks of a key's owner
 * (`resolveApiKeyAdmission`), asked of the same computation: a
 * `credential`-scope posture (an expired password) holds password sign-in
 * alone, and a service that computes none holds no one. A computation that
 * rejects is no admission: it throws the branded outage, answered `503`.
 */
async function ownerHeld(deps: CalendarFeedRoutesDeps, userId: string, organizationId: string): Promise<boolean> {
  const gatesOf = userAuthGateSourceOf(deps.getAuth());
  if (!gatesOf) return false;
  try {
    return accountScopeAuthGate(await gatesOf(userId, { organizationId })) !== null;
  } catch (err) {
    throw new AuthzStoreUnavailableError('auth_gate', err);
  }
}

/**
 * What the feed door reads for one token: the feed, `retryAfterSeconds` when
 * the token is over its budget, or `undefined` when the link does not serve.
 * Throws only on a store that cannot be read or a policy computation that
 * rejects.
 */
export async function readCalendarFeed(
  deps: CalendarFeedRoutesDeps,
  raw: string,
  recordUrlFallback?: (row: Record<string, any>, id: string) => string | undefined,
): Promise<{ body: string; label: string } | { retryAfterSeconds: number } | undefined> {
  if (!TOKEN_SHAPE.test(raw)) return undefined;
  const engine = deps.getEngine();
  if (!engine) throw new Error('no data engine is registered');
  const now = deps.now?.() ?? new Date();

  // ① The link.
  const tokenHash = hashCalendarFeedToken(raw);
  const rows = rowsOf(await engine.find(CALENDAR_FEED_OBJECT, {
    where: { token_hash: tokenHash },
    limit: 1,
    context: SYSTEM_CONTEXT,
  }));
  const row = rows[0];
  const userId = row?.user_id;
  const organizationId = row?.organization_id;
  if (!row || typeof userId !== 'string' || !userId || typeof organizationId !== 'string' || !organizationId) return undefined;

  // The token's budget, spent before any further read.
  const rate = await deps.getRateLimiter().take(tokenHash, now.getTime());
  if (!rate.admitted) return { retryAfterSeconds: rate.retryAfterSeconds };

  // ② The organization's switch.
  if (!(await subscriptionsEnabled(deps, organizationId))) return undefined;

  // ③ The owner exists and is not banned. Their language comes with the row.
  const owners = rowsOf(await engine.find('sys_user', {
    where: { id: userId },
    fields: [...USER_BAN_FIELDS, 'locale'],
    limit: 1,
    context: SYSTEM_CONTEXT,
  }));
  if (!owners[0] || isUserBanInForce(owners[0], now.getTime())) return undefined;

  // ④ The owner is still a member of the link's organization.
  const ownerContext = await resolveUserSecurityContext(engine, userId, { tenantId: organizationId, nowMs: now.getTime() });
  if (vetOrganizationClaim(organizationId, (ownerContext.accessible_org_ids as string[] | undefined) ?? []) === undefined) return undefined;

  // ⑤ No account-scope authentication policy holds the owner there.
  if (await ownerHeld(deps, userId, organizationId)) return undefined;

  // ⑥ The view, and its records, as the owner reads them.
  const metadata = deps.getMetadata();
  const view = await resolveCalendarView({
    source: row.view_source === 'personal' ? 'personal' : 'package',
    viewName: String(row.view_name ?? ''),
    objectName: String(row.object_name ?? ''),
    engine,
    served: deps.getServedRead(),
    metadata,
    ownerContext,
  });
  if (!view) return undefined;
  const language = await languageOf(deps, owners[0].locale, organizationId);
  const base = typeof row.record_url_base === 'string' && row.record_url_base ? row.record_url_base : undefined;
  let events;
  try {
    events = await readCalendarFeedEvents({
      view,
      engine,
      metadata,
      ownerContext,
      now,
      recordUrl: (id) => (base ? `${base.replace(/\/+$/, '')}/${encodeURIComponent(id)}` : recordUrlFallback?.(row, id)),
      translateObject: (object) => calendarFeedObject(object, language, deps),
    });
  } catch (err) {
    if (isAuthzStoreUnavailableError(err)) throw err;
    const thrown = resolveThrownHttpError(err, 500);
    if (thrown.status < 500) return undefined; // the owner's read is refused: the link does not serve
    throw err;
  }
  if (!events) return undefined;

  const label = await calendarViewName(view.naming, language, deps);

  await stampLastUsed(engine, row, label, now);

  return {
    label,
    body: renderCalendarFeed({
      name: label,
      objectName: view.objectName,
      uidHost: 'objectstack',
      openLabel: calendarFeedOpenLabel(language),
      generatedAt: now,
      events,
    }),
  };
}

/**
 * Record the read, at most once an hour, and with it the name the feed was
 * served under when the stored one is another; a failed stamp never fails the
 * read.
 */
async function stampLastUsed(engine: CalendarFeedDoorEngine, row: Record<string, any>, label: string, now: Date): Promise<void> {
  const last = row.last_used_at ? new Date(row.last_used_at).getTime() : Number.NaN;
  if (Number.isFinite(last) && now.getTime() - last < CALENDAR_FEED_LAST_USED_STAMP_INTERVAL_MS) return;
  try {
    await engine.update(CALENDAR_FEED_OBJECT, { id: row.id, last_used_at: now.toISOString(), ...(row.label === label ? {} : { label }) }, {
      context: { ...SYSTEM_CONTEXT, tenantId: row.organization_id },
    });
  } catch (err) {
    console.warn(`[calendar-feed] the last-used time of calendar link ${String(row.id)} was not recorded: ${String((err as Error)?.message ?? err)}`);
  }
}

async function handleRead(req: IHttpRequest, res: IHttpResponse, deps: CalendarFeedRoutesDeps): Promise<void> {
  const query = Object.keys(req.query ?? {});
  if (query.length > 0) {
    res.header('Cache-Control', 'no-store');
    sendError(res, 400, 'VALIDATION_ERROR',
      `A calendar link takes no query parameter, and this request carries ${query.map((q) => `'${q}'`).join(', ')}. Subscribe with the link exactly as it was given.`);
    return;
  }
  const raw = typeof req.params?.token === 'string' ? req.params.token : '';
  let feed: Awaited<ReturnType<typeof readCalendarFeed>>;
  try {
    feed = await readCalendarFeed(deps, raw);
  } catch (err) {
    res.header('Cache-Control', 'no-store');
    if (isAuthzStoreUnavailableError(err)) {
      sendError(res, 503, 'SERVICE_UNAVAILABLE', 'The calendar cannot be read right now. Try again later.');
      return;
    }
    sendServerFault(res, 500, 'INTERNAL_ERROR', 'The calendar could not be read because of an error on the server.', err,
      { method: 'GET', path: CALENDAR_FEED_READ_ROUTE });
    return;
  }
  if (!feed) {
    notFound(res);
    return;
  }
  if ('retryAfterSeconds' in feed) {
    const { retryAfterSeconds } = feed;
    res.header('Cache-Control', 'no-store');
    res.header('Retry-After', String(retryAfterSeconds));
    sendError(res, 429, 'RATE_LIMIT_EXCEEDED',
      'This calendar link was read too often. Try again after the interval in the Retry-After header.',
      { httpStatus: 429, details: { retryAfterSeconds } });
    return;
  }
  res.status(200);
  res.header('Content-Type', CALENDAR_FEED_CONTENT_TYPE);
  res.header('Cache-Control', 'no-store');
  res.header('Content-Disposition', 'inline; filename="calendar.ics"');
  res.header('X-Content-Type-Options', 'nosniff');
  // Bytes, not a string: the Hono adapter sends a string as `text/html`,
  // replacing the content type set above (measured at the wire by
  // calendar-feed.dogfood.test.ts); bytes keep the headers as written.
  await res.send(new TextEncoder().encode(feed.body));
}

/** Mount the calendar feed doors on `http`. Nothing on `deps` is called until a request arrives. */
export function registerCalendarFeedRoutes(http: IHttpServer, deps: CalendarFeedRoutesDeps): void {
  http.post(CALENDAR_FEED_CREATE_ROUTE, (req, res) => handleCreate(req, res, deps));
  http.post(CALENDAR_FEED_RESET_ROUTE, (req, res) => handleReset(req, res, deps));
  http.get(CALENDAR_FEED_READ_ROUTE, (req, res) => handleRead(req, res, deps));
  registerOwnRowDeleteRoute(http, CALENDAR_FEED_DOOR, {
    getEngine: () => deps.getEngine(),
    resolveCaller: deps.resolveDeleteCaller,
  });
}
