// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  ANONYMOUS_DENY_CODE,
  ANONYMOUS_DENY_MESSAGE,
  ANONYMOUS_DENY_STATUS,
  apiKeyLifecyclePolicySourceOf,
  assembleExecutionContext,
  evaluateAuthGate,
  isApiKeyLifecycleRefusalError,
  isAuthzStoreUnavailableError,
  operationUserMessage,
  resolveAuthzContext,
  shouldDenyAnonymous,
  userAuthGateSourceOf,
  credentialUseClientFor,
} from '@objectstack/core';
import type { ErrorCode } from '@objectstack/spec/api';
import type { AuthSessionApi, IAuthService, IHttpRequest, IHttpResponse, IHttpServer } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { TenancyPosture } from '@objectstack/spec/security';
import { preferredLocaleFromHeader } from '@objectstack/spec/system';
import {
  declaredRefusalMessage,
  demotedDeclaredCode,
  inProcessSessionReadInput,
  resolveThrownHttpError,
  sendError,
  sendServerFault,
} from '@objectstack/types';
import {
  toWellFormedText,
  type IPrintService,
  type PrintEngineStatus,
  type PrintedRecordPdf,
  type PrintRecordRequest,
} from './print-service.js';

/**
 * The print door: `POST /api/v1/print/records`, the one HTTP route of
 * `@objectstack/service-print`. The record's print page is rendered as the
 * caller by the in-process `print` service (`IPrintService.printRecordToPdf`)
 * and the PDF is answered as a download. A print stores nothing: no file and no
 * attachment. Keeping the PDF on the record is a separate, explicit act.
 *
 * The door adds no print rule of its own beyond who may ask. It resolves the
 * caller, refuses the callers it must, and hands the service the request and
 * the caller's execution context. The service decides everything about the
 * page, the record and the PDF.
 *
 * ## The request
 *
 * A JSON body with exactly the fields of {@link PrintRecordRequest}: `app`,
 * `object`, `recordId`, `page`, and an optional `filename`. A body field
 * outside that set, or any query parameter, is refused (`VALIDATION_ERROR` /
 * `400`) and never ignored: a misspelled `fileName` would otherwise print under
 * the default name and answer success. The fields' values are judged by the
 * service, which refuses a malformed one the same way.
 *
 * ## The order — every door refusal before the service is asked
 *
 *  1. **The caller**, resolved by the platform's one authorization resolver
 *     (`resolveAuthzContext`) from the request's session, bearer or API key,
 *     and assembled into an `ExecutionContext` the way the REST face assembles
 *     one (`assembleExecutionContext`). A permission store that cannot be read
 *     answers its own `SERVICE_UNAVAILABLE` / `503`, and an API key its
 *     lifecycle refuses answers its own `403` and code: both are relayed as
 *     they are declared, never folded into a denial.
 *  2. **Anonymous** — the platform's one anonymous floor (ADR-0056 D2):
 *     `UNAUTHENTICATED` / `401`.
 *  3. **A held sign-in** (ADR-0069: an expired password, enforced MFA not yet
 *     enrolled): `403` with the authentication policy's own code, the answer
 *     every other door gives it.
 *  4. **An impersonation session** — an administrator signed in as the user
 *     through the auth service's impersonation: `PERMISSION_DENIED` / `403`,
 *     saying so. A print mints a session in the session user's own name and
 *     renders the page as them, so printing under an impersonation would sign
 *     that user in for something they never asked for. The session the request
 *     resolved through is the one read, and the mark is the one the auth
 *     service writes on it (`session.impersonatedBy`, stored as
 *     `sys_session.impersonated_by`). Only a session credential can carry it:
 *     a request admitted by an API key is judged by the key alone.
 *  5. **The request**: no query parameter, and a body with the closed field
 *     set above.
 *
 * Nothing is minted and no browser is started before all five have passed, and
 * the service then applies its own refusals, in its own order, before it mints
 * anything either (`print-service.ts`).
 *
 * ## What the door answers
 *
 *  - **Success:** `200` with the PDF itself as the body, never a JSON envelope:
 *    `Content-Type: application/pdf`, `Content-Disposition: attachment` with
 *    the file name in both the ASCII `filename=` and the RFC 5987
 *    `filename*=UTF-8''…` forms ({@link pdfContentDisposition}), and
 *    `Cache-Control: no-store`, since the document is what this one user may
 *    read. A browser saves it as a download.
 *  - **A refusal the service declares** (`code` and `status` on the thrown
 *    error, ADR-0112) is relayed with that `code` and `status` unchanged. A
 *    4xx carries the service's own message. A 5xx carries this door's own
 *    sentence for its status instead, unless the producer declared the text
 *    for its caller (`refusal: true`, `declaredRefusalMessage`), and the
 *    service's text goes to the server fault log with the error: the same rule
 *    every door applies to a declared 5xx, since a 5xx text can carry what
 *    the engine said about the host.
 *  - **Anything else** is a fault: `500` / `INTERNAL_ERROR`, the door's generic
 *    sentence, and the error in the fault log.
 *
 * The door's own 5xx sentences are entries of the platform's operation-message
 * catalog (the `print_*` keys of `BUILTIN_OPERATION_MESSAGES`), written in the
 * request's language: its top `Accept-Language` tag, English when the catalog
 * carries no text for it. A print that fails in a Chinese console is answered
 * in Chinese. A refusal relayed with its producer's own text keeps that text.
 *
 * ## What is not recorded
 *
 * The door writes no audit row of its own. A print signs a session in and out
 * for the caller, which the auth service records as it records any sign-in.
 * That is the whole attribution a print gets.
 */

/** The route the door is mounted at. Not configurable: callers name it, and the runtime dispatcher's `/print` domain forwards to it. */
export const PRINT_RECORDS_ROUTE = '/api/v1/print/records';

/** The body fields the door reads: exactly {@link PrintRecordRequest}'s. */
const REQUEST_FIELDS = ['app', 'object', 'recordId', 'page', 'filename'] as const satisfies readonly (keyof PrintRecordRequest)[];

/** What the door is composed over — every service read when a request arrives. */
export interface PrintRoutesDeps {
  /** The print service the door relays to. */
  print: IPrintService;
  /** The data engine the caller's grants are read through; `undefined` when none is registered. */
  getEngine(): unknown;
  /** The auth service the caller's session is read through; `undefined` when none is registered. */
  getAuth(): IAuthService | undefined;
  /**
   * The tenancy posture in force, for the resolver's posture-conditional API-key
   * refusals; `undefined` on a kernel that enforces no organization wall. A
   * posture that cannot be read rejects, and the door answers that outage.
   */
  resolveTenancyPosture(): Promise<TenancyPosture | undefined>;
}

/** Mount the print door on `http`. Nothing on `deps` is called until a request arrives. */
export function registerPrintRoutes(http: IHttpServer, deps: PrintRoutesDeps): void {
  http.post(PRINT_RECORDS_ROUTE, (req, res) => handlePrintRecord(req, res, deps));
}

/** The caller, as the door resolved it: the context, and the session read that admitted it. */
/** What the auth service's in-process session read answers, as `AuthSessionApi` declares it. */
type SessionRead = Awaited<ReturnType<NonNullable<AuthSessionApi['getSession']>>>;

interface ResolvedCaller {
  context: ExecutionContext | undefined;
  /** The session payload the auth service returned, when a session (not an API key) admitted the caller. */
  session: SessionRead;
  authGate: ReturnType<typeof evaluateAuthGate>;
}

async function handlePrintRecord(req: IHttpRequest, res: IHttpResponse, deps: PrintRoutesDeps): Promise<void> {
  // ① The caller.
  let caller: ResolvedCaller;
  try {
    caller = await resolveCaller(req, deps);
  } catch (err) {
    if (isAuthzStoreUnavailableError(err) || isApiKeyLifecycleRefusalError(err)) {
      sendError(res, err.status, err.code, err.message);
      return;
    }
    sendServerFault(res, 500, 'INTERNAL_ERROR', operationUserMessage('print_caller_unresolved', { locale: requestLocaleOf(req) }), err, {
      method: 'POST',
      path: PRINT_RECORDS_ROUTE,
    });
    return;
  }
  const { context } = caller;

  // ② Anonymous.
  if (!context || shouldDenyAnonymous({ userId: context.userId, method: req.method })) {
    sendError(res, ANONYMOUS_DENY_STATUS, ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_MESSAGE);
    return;
  }

  // ③ A held sign-in.
  if (caller.authGate) {
    sendError(res, 403, caller.authGate.code as ErrorCode, caller.authGate.message);
    return;
  }

  // ④ An impersonation session.
  if (impersonatorOf(caller.session) !== undefined) {
    sendError(
      res,
      403,
      'PERMISSION_DENIED',
      'This print was refused because the session is an impersonation: a printed PDF is rendered under a session ' +
        'minted for the signed-in user, and in an impersonation session that user is not the one asking. Stop ' +
        'impersonating, or ask the user to print the record themselves.',
    );
    return;
  }

  // ⑤ The request. The body is read here, never guarded: a body the transport
  // cannot parse is refused by the transport itself, and the door must not
  // carry on after it.
  const query = Object.keys(req.query ?? {});
  if (query.length > 0) {
    sendError(
      res,
      400,
      'VALIDATION_ERROR',
      `The print door takes no query parameter, and this request carries ${query.map((q) => `'${q}'`).join(', ')}. ` +
        `Send the print request as the JSON body: ${REQUEST_FIELDS.join(', ')}.`,
    );
    return;
  }
  const request = printRequestOf(req.body);
  if (typeof request === 'string') {
    sendError(res, 400, 'VALIDATION_ERROR', request);
    return;
  }

  let printed: PrintedRecordPdf;
  try {
    printed = await deps.print.printRecordToPdf(request, context);
  } catch (err) {
    relayPrintFailure(res, err, requestLocaleOf(req), engineStateOf(deps.print));
    return;
  }
  sendPdf(res, printed);
}

/**
 * Answer the printed PDF as a download: the bytes as the body, typed
 * `application/pdf`, offered under the print's file name, never cached.
 */
function sendPdf(res: IHttpResponse, printed: PrintedRecordPdf): void {
  res
    .status(200)
    .header('Content-Type', printed.contentType)
    .header('Content-Disposition', pdfContentDisposition(printed.filename))
    .header('Cache-Control', 'no-store')
    .header('X-Content-Type-Options', 'nosniff');
  res.send(printed.pdf);
}

/**
 * The `Content-Disposition` value a print is downloaded under: `attachment`,
 * an ASCII `filename=` fallback (every character outside printable ASCII, and
 * `"` and `\`, become `_`, so the quoted string cannot be broken out of), and
 * the RFC 5987 `filename*=UTF-8''…` form a browser prefers, which keeps a
 * non-ASCII name such as `报价单.pdf` intact. The same spelling the storage
 * service's stored-bytes doors write.
 *
 * Total: a lone UTF-16 surrogate, which `encodeURIComponent` throws on, is
 * written as U+FFFD first ({@link toWellFormedText}). A request's own name
 * holding one is refused before the render; this covers every other name.
 */
export function pdfContentDisposition(filename: string): string {
  const name = toWellFormedText(filename);
  const asciiFallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Resolve the caller through the platform's one resolver, keeping the session
 * read that admitted them. The read is the auth service's own in-process
 * session read (`inProcessSessionReadInput`, so a cookie-carrying request is
 * read without renewing the session behind a cookie nobody re-issues), made
 * once, by the resolver.
 */
async function resolveCaller(req: IHttpRequest, deps: PrintRoutesDeps): Promise<ResolvedCaller> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers ?? {})) {
    if (value == null) continue;
    headers.set(name, Array.isArray(value) ? value.join(',') : String(value));
  }
  const auth = deps.getAuth();
  let sessionRead: SessionRead;
  const getSession = auth
    ? async (h: Headers): Promise<SessionRead> => {
        const api = auth.api ?? (await auth.getApi?.());
        sessionRead = await api?.getSession?.(inProcessSessionReadInput(h));
        return sessionRead;
      }
    : undefined;
  const authz = await resolveAuthzContext({
    ql: deps.getEngine(),
    headers,
    getSession,
    tenancyPosture: await deps.resolveTenancyPosture(),
    userAuthGates: userAuthGateSourceOf(auth),
    apiKeyLifecycle: apiKeyLifecyclePolicySourceOf(auth),
    // [#31898] Where the request came from, for the `credential_use` row an
    // admitted API key writes; the auth service applies the trust rule.
    client: credentialUseClientFor(auth, { headers, remoteAddress: req.remoteAddress || undefined }),
  });
  const context = assembleExecutionContext({
    authz,
    // No OAuth access token is accepted here: those are honoured at the MCP door alone.
    oauth: undefined,
    // The print service reads the caller's saved language and the
    // organization's defaults itself, for every caller (`caller-locale.ts`);
    // what only this request knows is the language it was made in.
    localization: undefined,
    requestLocale: requestLocaleOf(req),
    // The REST face's choice: the session bearer is not carried onto the envelope.
    accessToken: undefined,
    authGate: authz.authGate,
  });
  return {
    context,
    session: authz.credential === 'session' ? sessionRead : undefined,
    authGate: evaluateAuthGate(context, ''),
  };
}

/**
 * The administrator an impersonation session was started by, or `undefined`
 * for any other session. The mark is the auth service's: better-auth's admin
 * plugin writes `impersonatedBy` on the session it mints for an impersonation,
 * and `@objectstack/plugin-auth` stores it as `sys_session.impersonated_by`.
 */
function impersonatorOf(sessionRead: SessionRead): string | undefined {
  const by = sessionRead?.session?.impersonatedBy;
  return typeof by === 'string' && by.trim() !== '' ? by : undefined;
}

/** The body as a print request, or the reason it is not one. */
function printRequestOf(body: unknown): PrintRecordRequest | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return `A print request is a JSON object with the fields ${REQUEST_FIELDS.join(', ')}.`;
  }
  const known = new Set<string>(REQUEST_FIELDS);
  const unknown = Object.keys(body).filter((key) => !known.has(key));
  if (unknown.length > 0) {
    return (
      `${unknown.map((k) => `'${k}'`).join(', ')} ${unknown.length === 1 ? 'is not a field' : 'are not fields'} of a ` +
      `print request. Its fields are ${REQUEST_FIELDS.join(', ')}.`
    );
  }
  const fields = body as Record<string, unknown>;
  const request: Record<string, unknown> = {};
  for (const key of REQUEST_FIELDS) {
    if (key in fields) request[key] = fields[key];
  }
  // The values are judged by the service (`VALIDATION_ERROR` / `400` for a
  // missing or malformed one), never coerced here.
  return request as unknown as PrintRecordRequest;
}

/**
 * The language the request was made in: its top `Accept-Language` tag. This
 * door's own 5xx sentences are written in it, and the caller's context carries
 * it, so the PDF is rendered in it when the user has saved no language. The console sends its UI language on every call, and
 * the `/actions` door's in-process forward of a `type: 'api'` action carries
 * the caller's header across, so a print clicked as an action is answered in
 * the same language. The door reads no query parameter, so `?locale` is no
 * source here.
 */
function requestLocaleOf(req: IHttpRequest): string | undefined {
  const header = req.headers?.['accept-language'] ?? req.headers?.['Accept-Language'];
  const value = Array.isArray(header) ? header[0] : header;
  return preferredLocaleFromHeader(typeof value === 'string' ? value : undefined);
}

/** The engine's state as the service reads it now, or `undefined` when the service cannot say. */
function engineStateOf(print: IPrintService): PrintEngineStatus['state'] | undefined {
  try {
    return print.status().state;
  } catch {
    return undefined;
  }
}

/**
 * The catalog key of this door's own sentence for a 5xx whose producer declared
 * no text for its caller: the platform's operation-message catalog
 * (`BUILTIN_OPERATION_MESSAGES`, `@objectstack/spec/system`), never a second one.
 * A `503` from a deployment where no engine was ever configured says so, and
 * says to ask an administrator; any other `503` is an engine set up and not
 * ready. The code and status are the same for both, so the console's
 * browser-print fallback reads them alike.
 */
function serverAnswerKeyFor(
  status: number,
  engineState: PrintEngineStatus['state'] | undefined,
): 'print_engine_unconfigured' | 'print_engine_unavailable' | 'print_timed_out' | 'print_failed' {
  if (status === 503) return engineState === 'unconfigured' ? 'print_engine_unconfigured' : 'print_engine_unavailable';
  if (status === 504) return 'print_timed_out';
  return 'print_failed';
}

/** This door's own sentence for a 5xx whose producer declared no text for its caller, in the request's language. */
function serverAnswerFor(
  status: number,
  locale: string | undefined,
  engineState: PrintEngineStatus['state'] | undefined,
): string {
  return operationUserMessage(serverAnswerKeyFor(status, engineState), { locale });
}

/** Relay a failed print: a declared refusal with its own `code` and `status`, anything else as a fault. */
function relayPrintFailure(
  res: IHttpResponse,
  err: unknown,
  locale: string | undefined,
  engineState?: PrintEngineStatus['state'],
): void {
  const thrown = resolveThrownHttpError(err, 500);
  if (thrown.status < 500) {
    const declaredCode = demotedDeclaredCode(thrown);
    sendError(res, thrown.status, thrown.code, thrown.message, {
      ...(thrown.details ? { details: thrown.details } : {}),
      ...(declaredCode !== undefined ? { declaredCode } : {}),
      ...(thrown.userMessage !== undefined ? { userMessage: thrown.userMessage } : {}),
    });
    return;
  }
  const refusal = declaredRefusalMessage(err);
  if (refusal !== undefined) {
    sendError(res, thrown.status, thrown.code, refusal);
    return;
  }
  sendServerFault(res, thrown.status, thrown.code, serverAnswerFor(thrown.status, locale, engineState), err, {
    method: 'POST',
    path: PRINT_RECORDS_ROUTE,
  });
}
