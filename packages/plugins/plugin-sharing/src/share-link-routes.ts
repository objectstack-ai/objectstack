// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * REST surface for ShareLinkService.
 *
 *   POST   /api/v1/share-links                 → create a link      → data: link
 *   GET    /api/v1/share-links                 → list links         → data: link[]
 *                                                (?object, ?recordId, ?includeRevoked)
 *   DELETE /api/v1/share-links/:idOrToken      → revoke             → data: { ok: true }
 *   GET    /api/v1/share-links/:token/resolve  → resolve token      → data: { record, link, redactFields, fields }
 *   GET    /api/v1/share-links/:token/messages → conversation rows  → data: ai_messages[]
 *   *      /api/v1/share-links/*               → every other verb and path: refused
 *                                                (anonymous 401, signed-in 404)
 *
 * Every body is the declared `{ success: true, data }` / `{ success: false,
 * error: { code, message } }` envelope, written by the shared `sendOk` /
 * `sendError` (`@objectstack/types`). Read the note below on why `data` carries
 * the payload bare: the shapes above are the dispatcher twin's, which this module
 * converged onto in #3983, and the `success` flag they used to omit is why two
 * `client.shareLinks.*` methods were broken here.
 *
 * The resolve route is intentionally public — it's the only endpoint
 * holders of a token need. It does:
 *
 *   1. Look up the row by token (via ShareLinkService.resolveToken,
 *      which gates audience / expiry / password and stamps usage).
 *   2. Fetch the underlying record with a SYSTEM context (so the read
 *      bypasses normal RLS — the token IS the authorisation).
 *   3. Strip `redactFields` from the record before returning, and describe
 *      the fields it still carries (`fields`: label, type, option labels,
 *      currency and lookup display bits, the hidden flag —
 *      `buildShareLinkResolveAnswer`), with the object's label in the
 *      request's locale (`link.object_label`).
 *
 * For browser-rendered share pages, the front-end calls this endpoint
 * and renders the response read-only.
 */

import type { IHttpServer, IHttpRequest, IHttpResponse, RouteHandler } from '@objectstack/spec/contracts';
// ADR-0138 D2 — the platform's one anonymous decision and its one refusal: the
// same predicate and the same three constants every dispatcher domain answers
// with, so this family's 401 is the dispatcher twin's byte for byte.
import {
  shouldDenyAnonymous, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE,
  resolveFoundUserSecurityContext, keepWhileSessionHolds, type AdmittingSessionAsk,
} from '@objectstack/core';
// The declared envelope is written in ONE place for the whole platform (#3973).
// [#23174] The door's catch-all fault answers through `sendServerFault`: the
// route's `failure` text on the wire, the caught error with its stack in the
// fault log.
import { sendOk, sendError, sendServerFault } from '@objectstack/types';
// [#22049] The one reading of the password header pair, shared with the
// dispatcher twin — see `presentedPassword` below.
import { readSharePasswordHeader, SHARE_LINK_PUBLIC_VARY, type SharePasswordHeaderReading } from '@objectstack/types';
// [#26991] The resolve answer — redaction and the field display projection
// included — from the ONE builder the dispatcher twin serves it with.
import { buildShareLinkResolveAnswer, readSharedRecordUnitLabels, type ShareLinkLabelI18n, type ShareLinkLabelProtocol } from '@objectstack/types';
// The public answers' field shape — capped to what the link's owner may read,
// shaped for a reader who holds nothing — read and applied by the ONE helper
// the dispatcher twin uses too.
import {
  readShareLinkFieldShape, shapeSharedRecord, shareLinkOwnerOf,
  type ShareLinkFieldShape, type ShareLinkShapeSecurity,
} from '@objectstack/types';
import type { ShareLinkExecutionContext } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ErrorCode } from '@objectstack/spec/api';
// [#14637 -> #14935] `isPublicSharingEnabled` is the CANONICAL reading of the
// standing switch, imported rather than restated here. A second spelling of
// `publicSharing.enabled` at this layer is how the probe below came to
// contradict the gate inside `resolveToken` in the first place. It now comes
// from the package that DECLARES the key, which is the same predicate
// `share-link-service.ts` gates redemption with — one definition, not a
// service-local one this layer re-exports.
import { isPublicSharingEnabled } from '@objectstack/spec/data';
import { readShareLinkInternalColumn, type ShareLinkService } from './share-link-service.js';
import type { SharingEngine } from './sharing-service.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

export interface ShareLinkRoutesOptions {
  basePath?: string;
  /**
   * Derive the VERIFIED caller identity for the authenticated routes
   * (create / list / revoke). Production wiring (`SharingServicePlugin`) passes
   * a resolver backed by `resolveAuthzContext` (session / API key / OAuth).
   *
   * [Finding-2] The default is SECURE: it trusts NO identity header and yields
   * an anonymous context (the authenticated routes then 401). The old default
   * trusted `x-user-id` / `x-tenant-id`, which let a client forge attribution
   * and enumerate/revoke other users' links.
   *
   * [commit 8e13ca876 / #6430] It returns the FULL {@link ExecutionContext} — the whole
   * `resolveAuthzContext` envelope — because this module forwards it unchanged
   * into `createLink` / `listLinks` / `revokeLink`, every one of which
   * ADJUDICATES access. A resolver that rebuilds a subset here silently changes
   * those verdicts: `accessible_org_ids` is the `group`-posture Layer 0 wall
   * (ADR-0105 D2) and denies when absent. The routes' OWN decision — is this
   * request authenticated at all? — is the only thing they read off it
   * themselves, via {@link refuseAnonymous}.
   */
  contextFromRequest?: (req: IHttpRequest) => ExecutionContext | Promise<ExecutionContext>;
  /**
   * Does the session that admitted this caller still hold in the store? Asked
   * once a link is written, which outlives the request; a link whose session
   * does not hold is revoked and never answered. `undefined` for a caller no
   * session admitted (an API key).
   */
  sessionHolds?: (req: IHttpRequest, context: ExecutionContext) => AdmittingSessionAsk | undefined;
  /**
   * The deployment's i18n service, resolved per request (the i18n plugin may
   * register after this one). The resolve answer's `link.object_label` is
   * translated through it into the request's locale; absent, or answering
   * `undefined`, the object's declared label is served.
   */
  i18n?: () => ShareLinkLabelI18n | undefined;
  /**
   * The metadata protocol (`'protocol'` service), resolved per request: the
   * object label reads the object's packaged base through it, as the meta
   * door does, so a renamed object keeps its rename. Absent, or answering
   * `undefined`, no packaged base is known.
   */
  protocol?: () => ShareLinkLabelProtocol | undefined;
  /**
   * The security service (`'security'`), resolved per request. The public
   * answers (`/resolve`, `/messages`) are shaped through it: capped to what
   * the link's owner may read, and shaped for a reader who holds nothing
   * (`readShareLinkFieldShape`, `@objectstack/types`). Absent, or answering
   * `undefined`, the shape the object's own declarations give is applied.
   */
  security?: () => ShareLinkShapeSecurity | undefined;
}

/** A request header's value as one string — the first of a repeated header. */
function headerText(value: unknown): string | undefined {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : undefined;
  return typeof value === 'string' ? value : undefined;
}

// [Finding-2] Secure default: anonymous (no identity read from headers). A
// deployment that wants authenticated share-link management must wire a
// verified `contextFromRequest` (the plugin does).
const defaultContext = (_req: IHttpRequest): ExecutionContext => ({});

/**
 * ADR-0138 D2 — the family's anonymous floor. Returns `true` when the refusal
 * was answered and the request must stop.
 *
 * The decision is the platform's shared one (`shouldDenyAnonymous`), asked
 * about the user id alone, as the dispatcher twin (`runtime/src/domains/
 * share-links.ts`) asks it: a link is managed BY a user, so no system-context
 * arm is read. The method rides along for the preflight pass; the request PATH
 * deliberately does not, since the family's base path is the host's option and
 * a base moved under an allow-listed prefix must not inherit an exemption this
 * family never declared.
 *
 * The answer is the twin's too, byte for byte: the dispatcher's standard
 * envelope, `{ success: false, error: { code: 'UNAUTHENTICATED', message,
 * httpStatus: 401 } }`, with the shared message every dispatcher domain answers
 * with. This family used to answer each management face with its own sentence
 * ("Sign in to list share links") and no `httpStatus`, so the same anonymous
 * request read differently depending on which of the two mounts served it.
 *
 * [commit 8e13ca876, full-envelope ruling] Authenticated vs anonymous, and
 * nothing more. Typed to {@link ShareLinkExecutionContext} deliberately: that
 * is the shape the contract retains for exactly this decision, and narrowing
 * HERE (at the read) rather than at the resolver (at the production site) is
 * the whole point of the ruling. The gate reads no authorization dimension, so
 * it needs no authorization envelope — while the object the routes hand on to
 * the service stays the complete one.
 */
function refuseAnonymous(res: IHttpResponse, method: string | undefined, ctx: ShareLinkExecutionContext): boolean {
  if (!shouldDenyAnonymous({ userId: ctx.userId, method })) return false;
  sendError(res, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE, { httpStatus: ANONYMOUS_DENY_STATUS });
  return true;
}

/**
 * ADR-0069 — refuse a session the authentication policy HOLDS (an expired
 * password, enforced MFA not yet enrolled), which is gated out of every
 * protected resource until it remediates. Returns `true` when the refusal was
 * answered and the request must stop.
 *
 * The posture is the envelope's declared `authGate`, put there by the context
 * resolver from the session it read (`normalizeAuthGate`, `@objectstack/core`,
 * in `SharingServicePlugin`), and read here exactly as REST's `enforceAuth`
 * reads `context.authGate`. The answer is REST's too: `403` with the gate's
 * own `code` and `message`, in this family's declared envelope.
 *
 * No request path is asked of the shared allow-list. Its exemptions are the
 * remediation and bootstrap routes, and no route of this family is one; the
 * family's base path is the host's option, so passing it would let a family
 * mounted under an allow-listed prefix inherit an exemption it never
 * declared. The two token routes are no exception: they are not on the
 * allow-list, and the dispatcher's twin of the same routes already refuses a
 * held session there.
 *
 * `code` is a member of the closed posture vocabulary (`AuthGateCodeSchema`,
 * `@objectstack/spec/kernel`), every member of which is registered in the
 * error-code vocabulary.
 */
function refuseHeldSession(res: IHttpResponse, ctx: ExecutionContext): boolean {
  const gate = ctx.authGate;
  if (!gate) return false;
  sendError(res, 403, gate.code as ErrorCode, gate.message);
  return true;
}

/**
 * One route of the share-link family, split at the seam the family door needs.
 *
 * - `serve` is the route's own work, handed the caller's resolved context. It
 *   runs only for a caller the door admitted.
 * - `failure` is the message of the route's own `catch` arm, which the door
 *   writes for a throw — by the context resolver or by `serve` — that declares
 *   no status of its own, in place of the caught error's text (#23174).
 * - `publicRoute` marks a token route: its no-store response headers are set
 *   on every outcome, the door's own refusal included, and it is the one kind
 *   of route the door's anonymous floor ({@link refuseAnonymous}) admits — the
 *   capability token is what authorizes it (ADR-0138 D2 class 2).
 */
interface ShareLinkFamilyRoute {
  serve(req: IHttpRequest, res: IHttpResponse, ctx: ExecutionContext): Promise<void>;
  failure: string;
  publicRoute?: boolean;
}

/**
 * ## Why `data` carries the payload bare on this module's five routes
 *
 * `sendOk(res, links)`, not `sendOk(res, { links })`.
 *
 * These five routes have a twin: `runtime/src/domains/share-links.ts` serves
 * the same paths off the dispatcher, and for cloud's per-environment kernels
 * that twin is the DESIGNED PRIMARY surface (`registerShareLinkRoutes: false`).
 * It has always answered in the declared envelope with `data` as the payload —
 * `data: link`, `data: links`, `data: { ok: true }`, `data: { record, link,
 * redactFields }`, `data: rows`. This module answered `{ link }`, `{ links }`,
 * `{ ok: true }`, `{ record, link, redactFields, fields }`, `{ data: rows }`. Same
 * routes, two shapes, decided by which surface happened to mount them — the
 * asymmetry #3636 fixed for `/i18n`, one domain over.
 *
 * That was not cosmetics. Three of these routes are `disposition: 'sdk'` in
 * `runtime/src/route-ledger.ts` (`shareLinks.create` / `.list` / `.revoke`), and
 * `ObjectStackClient.unwrapResponse` keys on a boolean `success`. With no flag
 * it returns the body verbatim, so against THIS surface `shareLinks.create()`
 * handed back `{ link: … }` (making the documented `.token` `undefined`) and
 * `shareLinks.list()` handed back `{ links: [] }`, so any `.map()` on it threw.
 * `packages/client/src/admin-surfaces.test.ts` mocks all three as
 * `{ success: true, data: <payload> }`: the SDK was written and tested against
 * the dispatcher's shape (#3983).
 *
 * So passing the payload bare is what makes `unwrapResponse` return the same
 * value on both surfaces, and it is what the consumers already read
 * (`body.links ?? body.data`, `created.link ?? created.data`, `body?.data ?? []`)
 * — they carry that tolerance precisely BECAUSE both shapes existed in the
 * fleet. Prime Directive #12: the shim goes once the producer agrees.
 */

/**
 * [#21839] The password a share-link holder presented, read the ONE way both
 * public routes (`/resolve` and `/messages`) read it.
 *
 * The `x-share-password` request header is the preferred form: a header is
 * not part of the request URL, so it stays out of browser history, referrers
 * and any access log that records URLs. The `?password=` query parameter is
 * still accepted for compatibility with clients that send it today, and is
 * read first when present, exactly as the dispatcher twin
 * (`runtime/src/domains/share-links.ts`) reads it — two mounts of the same
 * routes must not answer the same request differently. `/messages` read the
 * query parameter alone until this helper; it now takes the header too, as
 * its twin always has.
 *
 * [#22049] The header's encoding is SIGNALLED by a companion header,
 * `X-Share-Password-Encoding`, and read through `readSharePasswordHeader`
 * (`@objectstack/types`) — the same reading the dispatcher twin uses:
 *
 *  - absent, `X-Share-Password` is read raw, exactly as before — any value a
 *    client sent until now resolves unchanged;
 *  - `utf-8` (any case), `X-Share-Password` carries the password's UTF-8 bytes
 *    percent-encoded (`encodeURIComponent(password)`), so a password with a
 *    character above U+00FF, or one that begins or ends with a space, can be
 *    sent from a browser, whose `Headers` refuses the first and strips the
 *    second;
 *  - any other encoding, or a value that does not decode under `utf-8`, is a
 *    refusal both routes answer `400 VALIDATION_FAILED`, before the token is
 *    looked up. ⛔ Never compared raw instead.
 *
 * The `?password=` query parameter is a URL and needs no declared encoding; when
 * it wins, the header pair is not read at all.
 *
 * Nothing on this path logs either form: the routes write no log line, and
 * the service's log lines name the link, never the presented password.
 */
function presentedPassword(req: IHttpRequest): SharePasswordHeaderReading {
  const q: any = req.query ?? {};
  if (typeof q.password === 'string') return { ok: true, password: q.password };
  return readSharePasswordHeader(req.headers?.['x-share-password'], req.headers?.['x-share-password-encoding']);
}

/**
 * [#21839] Response headers both public routes (`/resolve` and `/messages`)
 * answer with, on every outcome.
 *
 * `Cache-Control: no-store` — the body is a record released by a capability
 * token (and, for a protected link, by a password); no browser or shared cache
 * may keep a copy of it, nor of a refusal that would be replayed after the
 * link changes. `Vary: X-Share-Password, X-Share-Password-Encoding,
 * Accept-Language` — the answer depends on that request header, on the one
 * declaring its encoding (#22049), and on the request's language, which the
 * resolve answer's object label is read in (#33552), so any cache that does
 * not honour `no-store` must at least never serve one presenter's or one
 * language's answer to another. The dispatcher twin
 * (`runtime/src/domains/share-links.ts`) sends the same value, from the same
 * `SHARE_LINK_PUBLIC_VARY` constant.
 */
const SHARE_LINK_PUBLIC_RESPONSE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Cache-Control': 'no-store',
  Vary: SHARE_LINK_PUBLIC_VARY,
});

function setPublicResponseHeaders(res: IHttpResponse): void {
  for (const [name, value] of Object.entries(SHARE_LINK_PUBLIC_RESPONSE_HEADERS)) res.header(name, value);
}

export function registerShareLinkRoutes(
  http: IHttpServer,
  service: ShareLinkService,
  engine: SharingEngine,
  opts: ShareLinkRoutesOptions = {},
): void {
  const base = opts.basePath ?? '/api/v1/share-links';
  const ctxOf = opts.contextFromRequest ?? defaultContext;

  // The link owner's context, resolved when asked; `null` only for an owner who
  // cannot be found.
  const ownerContextOf = async (link: unknown) => {
    const owner = shareLinkOwnerOf(link);
    // A found owner caps the answer whatever they hold, read on the object
    // included. The owner is resolved in the link's organization only while a
    // current membership backs it (`vetMembership`), as a session's
    // organization is.
    return owner
      ? resolveFoundUserSecurityContext(engine, owner.userId, owner.tenantId ? { tenantId: owner.tenantId, vetMembership: true } : {})
      : null;
  };

  /**
   * The field shape a public answer on `object` is served in, for the link
   * `link`: capped to what the link's owner may read, resolved now, and shaped
   * for a reader who holds nothing. The token admits the row; it confers no
   * field access of its own. The dispatcher twin reads it through the same
   * helper.
   */
  const fieldShapeOf = (object: string, link: unknown): Promise<ShareLinkFieldShape> =>
    readShareLinkFieldShape({
      object,
      schema: engine.getSchema?.(object),
      security: opts.security?.(),
      // The organization the owner is judged in: an owner the membership rule
      // no longer places there is served no field.
      organization: shareLinkOwnerOf(link)?.tenantId,
      owner: () => ownerContextOf(link),
    });

  /**
   * The family's ONE door — every route below is mounted through it, so the
   * ADR-0069 gate is consulted once for the family rather than copied into each
   * handler. A route registered on `http` directly would skip it, which is why
   * the gate's pins enumerate the routes off the registration itself.
   *
   * In order, for every request: the token routes' response headers; the
   * caller's context (`contextFromRequest`); the held-session refusal
   * ({@link refuseHeldSession}); the anonymous floor ({@link refuseAnonymous})
   * on every route but the two token routes; then the route's own work with
   * that context. A throw from any of them is answered by the route's own
   * `catch` arm, as before — an authorization-store outage the resolver raises
   * keeps its declared status and code. A throw that declares no status
   * answers `500 INTERNAL` with the route's `failure` text, never its own text
   * or code (#23174).
   *
   * [#24024] The anonymous decision is the DOOR's, taken once for the family
   * (ADR-0138 D2: once per domain, never face by face). It used to be three
   * per-face checks inside create, list and revoke, each with its own
   * sentence, and a route added later had to remember its own.
   */
  const mountFamilyRoute = (
    verb: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    route: ShareLinkFamilyRoute,
  ): void => {
    http[verb](path, (async (req, res) => {
      if (route.publicRoute) setPublicResponseHeaders(res);
      try {
        const ctx = await ctxOf(req);
        if (refuseHeldSession(res, ctx)) return;
        if (!route.publicRoute && refuseAnonymous(res, req.method, ctx)) return;
        await route.serve(req, res, ctx);
      } catch (err: any) {
        // [#23174] A throw that declares its own status keeps the envelope its
        // producer declared: a coded 4xx refusal, the branded authorization-
        // store outage, an authored 5xx. A throw that declares none is the
        // catch-all fault, and neither its text nor its `code` is the caller's
        // to read: the route's `failure` text and the family's `INTERNAL` go on
        // the wire, and the caught error, with its stack, to the fault log.
        //
        // The code is the literal, never `err.code`. The throws that reach
        // this arm are engine and driver throws, whose string `code` names the
        // backend (`42P01`, `SQLITE_ERROR`, `ECONNREFUSED`) and lies outside
        // the closed `error.code` vocabulary (ADR-0112) — `err` is `any`, so
        // the parameter type cannot refuse it. Nor `resolveThrownHttpError`'s
        // code: it keeps a registered spelling, and a caught `NOT_IMPLEMENTED`
        // or `SERVICE_UNAVAILABLE` passed here would take `logServerFault`'s
        // capability-absence branch and cost the fault its `error` line.
        if (err?.status === undefined || err?.status === null) {
          sendServerFault(res, 500, 'INTERNAL', route.failure, err);
          return;
        }
        sendError(res, err.status, err?.code ?? 'INTERNAL', err?.message ?? route.failure);
      }
    }) satisfies RouteHandler);
  };

  // ── CREATE ─────────────────────────────────────────────────────
  mountFamilyRoute('post', base, {
    async serve(req, res, ctx) {
      // [Finding-2] Managing links requires a verified principal: the door's
      // anonymous floor refused every caller without one before this ran.
      const body: any = req.body ?? {};
      if (!body.object || !body.recordId) {
        return sendError(res, 400, 'VALIDATION_FAILED', 'object and recordId are required');
      }
      const link = await service.createLink(
        {
          object: body.object,
          recordId: body.recordId,
          permission: body.permission,
          audience: body.audience,
          expiresAt: body.expiresAt ?? null,
          emailAllowlist: body.emailAllowlist,
          password: body.password,
          redactFields: body.redactFields,
          label: body.label,
        },
        ctx,
      );
      await keepWhileSessionHolds(opts.sessionHolds?.(req, ctx), () => service.revokeLink(link.id, { isSystem: true }));
      // Echo the token in the create response only — the listing
      // endpoint also returns it (admins need to copy/recreate URLs),
      // but downstream API consumers typically derive the public URL
      // from `link.token` immediately.
      sendOk(res, link, 201);
    },
    failure: 'Failed to create link',
  });

  // ── LIST ───────────────────────────────────────────────────────
  mountFamilyRoute('get', base, {
    async serve(req, res, ctx) {
      const q = req.query ?? {};
      const links = await service.listLinks(
        {
          object: typeof q.object === 'string' ? q.object : undefined,
          recordId: typeof q.recordId === 'string' ? q.recordId : undefined,
          // [Finding-2] Force the caller's own id — a client can no longer pass
          // `?createdBy=<victim>` to enumerate another user's link tokens.
          createdBy: ctx.userId,
          includeRevoked: q.includeRevoked === 'true' || q.includeRevoked === '1',
        },
        ctx,
      );
      sendOk(res, links);
    },
    failure: 'Failed to list links',
  });

  // ── REVOKE ─────────────────────────────────────────────────────
  mountFamilyRoute('delete', `${base}/:idOrToken`, {
    async serve(req, res, ctx) {
      await service.revokeLink(req.params.idOrToken, ctx);
      // `{ ok: true }` moves from BEING the body to being its `data`. It was a
      // second word for `success` at the top level (#3689 retired that from
      // storage); inside `data` it is just the payload, and it is the payload the
      // dispatcher twin and `admin-surfaces.test.ts` both already use.
      sendOk(res, { ok: true });
    },
    failure: 'Failed to revoke link',
  });

  // ── PUBLIC RESOLVE ────────────────────────────────────────────
  //
  // The token IS the authorisation. The door still resolves the caller, so
  // audience=signed_in is satisfiable and a held session is refused (ADR-0069).
  mountFamilyRoute('get', `${base}/:token/resolve`, {
    publicRoute: true,
    async serve(req, res, ctx) {
      const q = req.query ?? {};
      // [Finding-2] The `audience: 'signed_in'` gate must key off the VERIFIED
      // session, not a spoofable `x-user-id` header — otherwise anyone can pass
      // the "must be signed in" check by inventing a user id.
      const signedInUserId = ctx.userId;
      const recipientEmail = typeof q.email === 'string' ? q.email : undefined;
      const presented = presentedPassword(req);
      if (!presented.ok) return sendError(res, 400, 'VALIDATION_FAILED', presented.message);
      const providedPassword = presented.password;

      const resolved = await service.resolveToken(req.params.token, {
        signedInUserId,
        recipientEmail,
        providedPassword,
      });
      if (!resolved) {
        // The ONE generic refusal this route answers with. Written once so the
        // arms that fall through to it are byte-identical to it by
        // construction rather than by three copies staying in step (#14637).
        const invalidOrExpired = () =>
          sendError(res, 404, 'INVALID_OR_EXPIRED', 'Share link is invalid, expired, or revoked');

        // Probe row to give a more useful status code (401 vs 404 vs 410).
        const probe = await engine.find('sys_share_link', {
          where: { token: req.params.token },
          limit: 1,
          context: SYSTEM_CTX,
        } as any);
        const row = Array.isArray(probe) && probe[0] ? (probe[0] as any) : null;
        // [#14637 — maintainer ruling 2026-09-03, decision batch #17 item 1,
        // verbatim 「同意」 — option A] The standing policy is read BEFORE this
        // probe answers from the row.
        //
        // `resolveToken` refuses a link whose object has `publicSharing.enabled`
        // off, and refuses it with the undifferentiated `null` that revoked /
        // expired / unknown / ineligible tokens get, because — in its own words
        // — for a caller who may hold nothing but a token, a distinguishable
        // "sharing is off for this object" is an existence oracle. This probe
        // then re-opened exactly that oracle one layer up: it answered from the
        // ROW, with no knowledge of the object's block, so a `password_hash`
        // row still drew `401 NEEDS_PASSWORD` / `WRONG_PASSWORD` and an
        // `audience: 'signed_in'` row still drew `401 SIGN_IN_REQUIRED` — a
        // real-but-switched-off token, told apart from an unknown one by an
        // anonymous caller. A security property stated in one layer and
        // defeated in the layer above it is worse than one never claimed,
        // because the next reader believes the comment.
        //
        // EVERY arm falls through, the 410 included: gating only the two 401s
        // was option C and was rejected as proliferation — it would leave a
        // third class of link answer and a rule about which arms are gated.
        // The accepted product consequence: on a switched-off object the viewer
        // sees "link invalid" rather than a password prompt, which is correct,
        // since a correct password on such a link yields nothing.
        //
        // Fail-closed on an unreadable policy is deliberate and costs nothing
        // real: `getPolicy` calls a schema the engine cannot return
        // `enabled: false` by the same definition, so `resolveToken` on this
        // same engine has already refused every token on that object.
        if (row && !isPublicSharingEnabled(engine.getSchema?.(row.object_name))) {
          return invalidOrExpired();
        }
        if (row && !row.revoked_at && (!row.expires_at || Date.parse(row.expires_at) > Date.now())) {
          // [#23328] The audience is judged BEFORE the password. Before sign-in
          // the probe asks the audience and never the password: `resolveToken`
          // refuses an anonymous caller of a `signed_in` link on the audience
          // before it verifies any password, so the password arm below knows
          // only whether a password was SENT — answered first, it told the
          // holder of the CORRECT password `WRONG_PASSWORD`, and the console
          // never offered sign-in. Asked first, an anonymous caller reads one
          // answer whatever it sent, so nothing here can tell it whether a
          // guessed password is right. A signed-in caller keeps the password
          // arms. The dispatcher twin (`runtime/src/domains/share-links.ts`)
          // carries the same order — it cannot import this package, which is
          // a dev dependency there — and one table holds both mounts to it:
          // `runtime/src/domains/share-links-refusal-order.test.ts`.
          if (row.audience === 'signed_in' && !signedInUserId) {
            return sendError(res, 401, 'SIGN_IN_REQUIRED', 'Please sign in to view this link');
          }
          // [#23372] An `email` audience is judged before the password too, and
          // its refusal is the generic one, for every caller the link did not
          // resolve for. Its satisfaction is the caller's own `?email=` claim,
          // not a verified identity, and this probe deliberately never reads
          // it: an answer that differed for an allowlisted email — a password
          // prompt for it, the generic refusal for any other — would let
          // anyone holding the token test addresses against the allowlist.
          // Nor may the password arm below answer: `resolveToken` refuses the
          // audience before it verifies any password, so that arm knows only
          // whether one was SENT, and told the holder of the CORRECT password
          // `WRONG_PASSWORD`. So the caller reads what a password-less `email`
          // link and an unknown token answer, whatever email and password it
          // sent, signed in or not; only the record itself — an allowlisted
          // email AND the right password — differs. Same arm in the dispatcher
          // twin, held to this order by the same table.
          if (row.audience === 'email') return invalidOrExpired();
          // [#21197] `password_hash` is `internal`, so the probe row comes back
          // without it; read off the row, every protected link would answer
          // "invalid" here instead of prompting for its password. Recovered
          // through the same fail-closed accessor redemption uses.
          const [passwordHash] = await readShareLinkInternalColumn(engine, [row], 'password_hash');
          if (passwordHash) {
            return sendError(
              res,
              401,
              providedPassword ? 'WRONG_PASSWORD' : 'NEEDS_PASSWORD',
              providedPassword ? 'Incorrect password' : 'This link requires a password',
            );
          }
        }
        if (row && (row.revoked_at || (row.expires_at && Date.parse(row.expires_at) <= Date.now()))) {
          return sendError(res, 410, 'EXPIRED_OR_REVOKED', 'Share link has expired or been revoked');
        }
        return invalidOrExpired();
      }

      // Fetch the underlying record with system context — the token
      // gates access to the row, RLS does not. Its fields are served in the
      // link's field shape below (`fieldShapeOf`).
      const rows = await engine.find(resolved.link.object_name, {
        where: { id: resolved.link.record_id },
        limit: 1,
        context: SYSTEM_CTX,
      } as any);
      const record = Array.isArray(rows) && rows[0] ? rows[0] : null;
      if (!record) {
        return sendError(res, 410, 'RECORD_GONE', 'The shared record no longer exists');
      }

      // [#26991] The record in the link's field shape and redacted, the link,
      // and the display projection of exactly the fields that record carries
      // (`fields`). The object's label is read in the request's locale
      // (`Accept-Language`), as the dispatcher twin reads it.
      const shape = await fieldShapeOf(resolved.link.object_name, resolved.link);
      const schema = engine.getSchema?.(resolved.link.object_name);
      // The names of the organization's own units the record shows, read as the
      // link's owner.
      const unitLabels = await readSharedRecordUnitLabels({
        record, resolved, schema, shape, engine, owner: () => ownerContextOf(resolved.link),
      });
      sendOk(res, buildShareLinkResolveAnswer(record, resolved, schema, {
        acceptLanguage: headerText(req.headers?.['accept-language']),
        i18n: opts.i18n?.(),
        protocol: opts.protocol?.(),
      }, shape, unitLabels));
    },
    failure: 'Failed to resolve link',
  });

  // ──────────────────────────────────────────────────────────────
  // Object-specific related-records lookup.
  //
  // Some objects only make sense alongside their children — most
  // notably `ai_conversations` and the `ai_messages` they own. Rather
  // than baking every relationship into the resolver, we expose a
  // narrow, opt-in `GET /:token/messages` route that:
  //
  //   1. Re-validates the capability token (so revocation / expiry
  //      kicks in even after the original resolve).
  //   2. Confirms the shared record really is an `ai_conversations`.
  //   3. Returns the conversation's messages, ordered by creation.
  //
  // Other object kinds can register additional public endpoints
  // following the same pattern.
  //
  // [#23371] Step 1 hands `resolveToken` every audience input the resolve
  // route above hands it, read from the same sources: the signed-in user from
  // the context the family door already resolved (never a second read of the
  // session), the recipient email from `?email=`. So this route opens for a
  // caller exactly when resolve opens the same link for that caller. Without
  // them it refused a signed-in recipient of a `signed_in` link, and an
  // allowlisted recipient of an `email` link, that resolve serves. The
  // dispatcher twin (`runtime/src/domains/share-links.ts`) forwards the same
  // three, and `runtime/src/domains/share-links-messages-audience.test.ts`
  // holds both mounts, and both routes, to one answer per audience.
  // ──────────────────────────────────────────────────────────────
  mountFamilyRoute('get', `${base}/:token/messages`, {
    publicRoute: true,
    async serve(req, res, ctx) {
      const q = req.query ?? {};
      const signedInUserId = ctx.userId;
      const recipientEmail = typeof q.email === 'string' ? q.email : undefined;
      const presented = presentedPassword(req);
      if (!presented.ok) return sendError(res, 400, 'VALIDATION_FAILED', presented.message);
      const resolved = await service.resolveToken(req.params.token, {
        signedInUserId,
        recipientEmail,
        providedPassword: presented.password,
      });
      if (!resolved) {
        sendError(res, 404, 'NOT_FOUND', 'Share link not found');
        return;
      }
      if (resolved.link.object_name !== 'ai_conversations') {
        sendError(res, 400, 'UNSUPPORTED', 'This share link does not expose messages');
        return;
      }
      const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;
      const rows = await engine.find('ai_messages', {
        where: { conversation_id: resolved.link.record_id },
        orderBy: [{ field: 'created_at', order: 'asc' }],
        limit: 500,
        context: SYSTEM_CTX,
      } as any);
      // The messages are served in the link's field shape on their own object,
      // as the shared record is on its.
      const shape = await fieldShapeOf('ai_messages', resolved.link);
      // Already had a `data` key, but no `success` flag — so `unwrapResponse`
      // returned the WRAPPER `{ data: rows }` rather than `rows`. Adding the flag
      // is what makes the same read (`body.data`) work through the SDK too.
      sendOk(res, shapeSharedRecord(rows ?? [], shape));
    },
    failure: 'Failed to load messages',
  });

  // ── EVERY OTHER VERB AND PATH ─────────────────────────────────
  //
  // [#24024] The published v18 text (changeset
  // `23225-domain-floor-anonymous-deny`) answers an anonymous caller `401
  // UNAUTHENTICATED` "on the create, list and revoke faces and on every path the
  // domain does not serve". The dispatcher twin keeps that by matching the whole
  // `/share-links` segment. On a standalone server THIS family is the surface,
  // and with only the five routes above registered, every other verb or path
  // matched no route: the adapter answered first, `405` naming the allowed
  // methods or `404`, to an anonymous caller as well.
  //
  // So one catch-all per verb, mounted through the same door and registered
  // LAST: the router hands a request to the first registration that matches, so
  // the five routes above keep every request they serve (the two token routes
  // included), and the catch-all takes the rest, the bare base path under the
  // three verbs it does not serve among them. The door refuses an anonymous
  // caller before `serve` runs; a signed-in caller is told no route serves the
  // request, with the status its twin answers (`404`), from this family rather
  // than from the adapter.
  //
  // The body is never read, so a body the transport cannot parse costs nobody
  // a `400` ahead of the door's answer.
  const notServed: ShareLinkFamilyRoute = {
    async serve(req, res) {
      sendError(res, 404, 'ENDPOINT_NOT_FOUND', `No share-link route serves ${req.method} ${req.path}`);
    },
    failure: 'Failed to answer the request',
  };
  for (const verb of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    mountFamilyRoute(verb, `${base}/*`, notServed);
  }
}
