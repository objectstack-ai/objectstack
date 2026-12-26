// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createHash } from 'node:crypto';
import { recordNotFoundError } from '@objectstack/core';
import type { StandardErrorCode } from '@objectstack/spec/api';
import { resolveDisplayField, type DisplayNameObjectMeta } from '@objectstack/spec/data';
import type { EngineSchemaRegistryView, IDataEngine, IPrintDoorService } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { defaultRecordPageObject } from '@objectstack/spec/ui';
import type { PrintLocale } from './caller-locale.js';
import { isPrintEngineUnreachable, type ChromiumDriver } from './chromium-driver.js';
import { describeEndpoint, type PrintPlacement, type PrintPlacementResolution } from './config.js';
import type { PrincipalSessionMinter, PrintSession } from './principal-session.js';

/**
 * The print service: render a record's print page in headless Chromium, as
 * the requesting user, and hand the PDF back to the caller. A print writes
 * nothing: no file and no attachment. The record page's "generate PDF" is a
 * download, and keeping the PDF on the record is a separate, explicit act
 * (the maintainer's ruling on the print-download card, which supersedes the
 * archive half of the record-print ruling).
 *
 * ## The order — every refusal before anything is minted or launched
 *
 * A call is judged in this order, and each step refuses with `code` and
 * `status` (ADR-0112) before the next one runs. Nothing is minted and no
 * browser is launched or connected until every step has passed:
 *
 *  1. **The principal.** A human user acting for themselves: a context with a
 *     user, not the system, `principalKind` absent or `human`, and no
 *     authentication-policy hold (`authGate`). Anything else answers
 *     `PERMISSION_DENIED` / `403`. There is no system principal to fall back
 *     to: the PDF is what this user may see, rendered as this user.
 *  2. **The engine.** {@link PrintService.status} must be `ready`. Otherwise
 *     `SERVICE_UNAVAILABLE` / `503`, carrying the reason `status()` gives.
 *     One exception keeps an engine recoverable without a restart: an engine
 *     that failed its last probe, with everything else composed, is probed
 *     once more AFTER step 4 — so even that probe never starts a browser
 *     before every other refusal has had its say. An engine nobody has contacted yet,
 *     on a host that composed the plugin with `probeAtStart: false`, reads
 *     `unprobed` and prints: the render's own open is its first contact, so a
 *     first print opens one browser and not two.
 *  3. **The page.** The request names the page it expects. Where two installed
 *     apps each ship a page of that name, it is the page of the request's own
 *     app ({@link requestedPage}). It must exist
 *     (`RESOURCE_NOT_FOUND` / `404`), be a record page of the record's object,
 *     and declare `print` (`VALIDATION_ERROR` / `400` for each). Any print page
 *     of the object prints, the default record page or another one: the
 *     default renders on the console's record route, any other page on its
 *     named record-page route ({@link printPageUrl}).
 *  4. **The record, read AS THE CALLER.** A record the caller cannot read and
 *     a record that does not exist answer the same `RECORD_NOT_FOUND` / `404`,
 *     so the answer says nothing about a record the caller may not see. Read
 *     access is the whole permission a print asks: a user who may read the
 *     record may print it, whether or not they may edit it. The row this read
 *     answers is the one the default file name is built from
 *     ({@link defaultPrintFilename}), so the name never shows a value the
 *     caller may not read.
 *
 * Then the caller's language and time zone are read (`caller-locale.ts`; a
 * failed read never refuses the print), the session is minted for the caller's
 * own principal, the page is rendered with both, and the session is revoked in a `finally` — after a failed
 * render as much as after a success. A render whose browser cannot be opened
 * (the driver's `PrintEngineUnreachableError`: an endpoint that answered an
 * earlier probe and has gone away, an executable that no longer launches) is
 * the engine becoming unavailable, not a failed print: it is recorded as the
 * engine's last probe, so {@link PrintService.status} reads `unavailable` with
 * the reason (redacted as a probe's is), and the print answers
 * `SERVICE_UNAVAILABLE` / `503`. The next print re-probes it as step ② says,
 * so the engine is `ready` again, with no restart, once the browser answers. A revoke that itself fails never replaces
 * the print's outcome: it is logged at `error` by a fingerprint of the session
 * (never its token), and the session's 60 s TTL ends it. The rendered bytes go
 * back to the caller ({@link PrintedRecordPdf}); the HTTP door answers them as
 * a download (`print-routes.ts`).
 */

/** A request to print one record. */
export interface PrintRecordRequest {
  /**
   * The app the console opens the record in (its route segment: the package id
   * or the app name). Well-formed text: a lone UTF-16 surrogate is refused.
   */
  app: string;
  /** The record's object. */
  object: string;
  /** The record's id. */
  recordId: string;
  /** The print page the caller expects the record to print on. */
  page: string;
  /**
   * The PDF's file name, used as given (at most
   * {@link PRINT_FILENAME_MAX_CHARS} characters, and well-formed text: a lone
   * UTF-16 surrogate is refused). Defaults to the record's
   * display name (ADR-0079) as a safe file name plus `.pdf`, or to
   * `<page>-<recordId>.pdf` when the record has no display value.
   */
  filename?: string;
}

/**
 * What a print answers: the rendered PDF, handed back to the caller. Nothing
 * is stored — no `sys_file`, no `sys_attachment`.
 */
export interface PrintedRecordPdf {
  /** The PDF's bytes. */
  pdf: Uint8Array;
  /** The PDF's size in bytes. */
  size: number;
  /** The file name the download is offered under. */
  filename: string;
  /** Always `application/pdf`. */
  contentType: 'application/pdf';
}

/**
 * The print engine's state.
 *
 *  - `ready` — a placement is configured, the engine answered its probe, and
 *    every service a print needs is registered. The first contact is the
 *    start-up probe, or the first print where the host skips that probe.
 *  - `unprobed` — the host skips the start-up probe, and no print has opened
 *    the engine yet: everything a print needs is configured and registered,
 *    and whether the browser answers is not known. A print is not refused.
 *  - `unconfigured` — no placement is configured. Printing is off.
 *  - `misconfigured` — a placement is configured but cannot be used as given.
 *  - `unavailable` — configured, but the engine did not answer its probe, a
 *    render could not open the browser, or a service a print needs is missing.
 */
export interface PrintEngineStatus {
  state: 'ready' | 'unprobed' | 'unconfigured' | 'misconfigured' | 'unavailable';
  /** Where the engine runs, when one is configured. */
  placement: PrintPlacement | null;
  /** The Chromium version the last probe read. Absent when the engine was first reached by a print, which reads none. */
  version?: string;
  /** Why the engine is not `ready`, with the remedy where there is one. Absent when `ready`. */
  reason?: string;
}

/** The public face of the `print` service. */
export interface IPrintService {
  /** The engine's state, read now. */
  status(): PrintEngineStatus;
  /** Print one record to a PDF as the caller and hand the PDF back. Nothing is stored. */
  printRecordToPdf(request: PrintRecordRequest, context: ExecutionContext): Promise<PrintedRecordPdf>;
}

/**
 * The data engine a print reads through: the record, read as the caller, and
 * the engine's schema registry — the pages and objects the console itself is
 * served, so the page judged here is the page the browser renders.
 */
export type PrintEngine = Pick<IDataEngine, 'findOne'> & {
  readonly registry: Pick<EngineSchemaRegistryView, 'getItem' | 'getObject'>;
};

/** What {@link PrintService} is composed over — each service read at call time. */
export interface PrintServiceDeps {
  placement: PrintPlacementResolution;
  /** The engine for the configured placement; `null` exactly when none is configured. */
  driver: ChromiumDriver | null;
  /**
   * Whether the composition probes the engine at start. `false`: an engine
   * nobody has contacted reads `unprobed`, and the first print opens it.
   * Absent: `true`.
   */
  probeAtStart?: boolean;
  getEngine(): PrintEngine | undefined;
  getMinter(): PrincipalSessionMinter | undefined;
  /**
   * The language and time zone the caller's page is opened in
   * (`resolvePrintLocale`), read per print. Absent: the browser's own.
   */
  resolveLocale?(context: ExecutionContext): Promise<PrintLocale>;
  /** Where a failed revoke is reported. */
  logger?: { error(message: string): void };
  /**
   * [#36840] The print door for a kernel with no `http.server` (a hosted
   * tenant kernel): the member {@link PrintService.handlePrintDoor} is, built
   * by the plugin over the same registration its `http.server` mount runs.
   * Absent: the service has no such member, and the dispatcher's `/print`
   * domain answers `501`.
   */
  printDoor?: (request: Request) => Promise<Response>;
}

/** The whole render's time budget. */
export const PRINT_RENDER_TIMEOUT_MS = 30_000;
/**
 * The minted session's life: twice the render budget, so a render that runs
 * its full budget still holds a live session, and no longer. Revoked in a
 * `finally` well before it would expire on its own.
 */
export const PRINT_SESSION_TTL_SECONDS = 60;
/** The engine probe's time budget. */
export const PRINT_PROBE_TIMEOUT_MS = 15_000;

const PDF_MIME_TYPE = 'application/pdf';

/**
 * The most characters a request's own `filename` may carry. The name travels
 * in the download's `Content-Disposition` header, so it is bounded; 255 is the
 * longest name a common file system stores.
 */
export const PRINT_FILENAME_MAX_CHARS = 255;

/**
 * A lone UTF-16 surrogate: a high surrogate with no low one after it, or a low
 * one with no high one before it. A string holding one is not well-formed text:
 * it has no UTF-8 spelling, so `encodeURIComponent` throws on it.
 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const LONE_SURROGATES = new RegExp(LONE_SURROGATE.source, 'g');

/** Whether `text` holds a lone UTF-16 surrogate ({@link LONE_SURROGATE}). */
export function hasLoneSurrogate(text: string): boolean {
  return LONE_SURROGATE.test(text);
}

/**
 * `text` with every lone UTF-16 surrogate replaced by U+FFFD, the replacement
 * character: well-formed text that every encoder accepts
 * (`String.prototype.toWellFormed`, spelled out for the ES2020 library).
 */
export function toWellFormedText(text: string): string {
  return text.replace(LONE_SURROGATES, '\uFFFD');
}

/**
 * An ADR-0112-shaped refusal: an `Error` carrying `code` and `status`. Every
 * code the print service answers is from the standard catalog: it adds no wire
 * vocabulary of its own.
 */
function printRefusal(code: StandardErrorCode, status: number, message: string): never {
  const err = new Error(message) as Error & { code: string; status: number };
  err.code = code;
  err.status = status;
  throw err;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * True when `page` is a record page of `object`: its `type` is `'record'` and
 * its `object` names that object.
 *
 * The same reading as the console's `isRecordPageOf` (`@object-ui/react`,
 * `ui/packages/react/src/hooks/usePageAssignment.ts`), which is what the
 * console's named record-page route asks before it draws the named page and
 * what its record route filters the object's pages with. The console refuses
 * every other name with a not-found state, so a page this function accepts is
 * one the console draws, and a page it refuses is one a print could only put a
 * not-found state (or no page at all) on paper for. No wider and no narrower:
 * `type` is read exactly, as the console reads it, so a body that carries no
 * `type` is not a record page here either (every door that parses or serves a
 * page fills `PageSchema`'s declared default in).
 */
function isRecordPageOf(page: Record<string, unknown>, object: string): boolean {
  return page.type === 'record' && page.object === object;
}

/** The package a registered item belongs to (`_packageId`), when it names one. */
function packageOf(item: unknown): string | undefined {
  const id = (item as { _packageId?: unknown } | null | undefined)?._packageId;
  return nonEmptyString(id) ? id : undefined;
}

/**
 * The page the request names, as its app has it. Page names are unique within
 * a package, not across packages, so a read by bare name answers the page of
 * the app installed first.
 *
 * `req.app` is a package id or an app name (the console's `matchAppBySegment`
 * takes both). An app's name is read from the registry, whose item states the
 * package it belongs to; a segment that names no app is taken as a package id.
 *
 * The console draws a named page from the pages bound to the record's object,
 * so a page of that name on another object never stands in its way. Hence the
 * first of these that is a record page of the object:
 *
 *  1. the app's own page. This read answers the environment's page, or the
 *     app's customized one, before the shipped one, and another package's when
 *     the app's package holds none of the name;
 *  2. the page of the package that ships the object, for an app that opens
 *     another app's records;
 *  3. the page read by bare name.
 *
 * With none, the first answer is returned for the caller to refuse. A record
 * page of the object that declares no `print` is an answer, not a miss: the
 * app's page is refused rather than another app's printed in its place.
 */
function requestedPage(registry: PrintEngine['registry'], req: ValidRequest): Record<string, unknown> | undefined {
  const read = (packageId?: string) => registry.getItem<Record<string, unknown>>('page', req.page, packageId);
  const own = read(packageOf(registry.getItem('app', req.app)) ?? req.app);
  for (const page of [own, read(packageOf(registry.getObject(req.object))), read()]) {
    if (page && typeof page === 'object' && isRecordPageOf(page, req.object)) return page;
  }
  return own;
}

/**
 * The console URL a record prints from on `page`, a record page of its object
 * that declares `print` (checked before this is asked).
 *
 *  - The object's default record page renders on the console's record route,
 *    `CONSOLE/apps/APP/OBJECT/record/ID`, which draws a record on that page.
 *  - Any other print page renders on the console's named record-page route,
 *    `CONSOLE/apps/APP/OBJECT/record/ID/page/PAGE` (`RECORD_NAMED_PAGE_ROUTE`,
 *    `ui/packages/app-shell/src/console/AppContent.tsx`), which draws the named
 *    page and never falls back to the default one.
 *
 * Every segment is encoded on its own, so a name carrying `/` or `?` stays the
 * one segment it is.
 */
function printPageUrl(consoleUrl: string, req: ValidRequest, page: Record<string, unknown>): string {
  const record =
    `${consoleUrl}/apps/${encodeURIComponent(req.app)}/` +
    `${encodeURIComponent(req.object)}/record/${encodeURIComponent(req.recordId)}`;
  return defaultRecordPageObject(page) === req.object ? record : `${record}/page/${encodeURIComponent(req.page)}`;
}

/** The most characters a default file name keeps before its `.pdf`. */
const DEFAULT_FILENAME_MAX_CHARS = 100;

/**
 * A display name made a safe file name, without its extension: control
 * characters become spaces, the path and reserved characters
 * (`/ \ : * ? " < > |`) become `_`, whitespace runs collapse to one space,
 * leading dots and spaces are dropped (no hidden file, no `..`), a trailing
 * `.pdf` is dropped so it is not doubled, and the name is cut to
 * {@link DEFAULT_FILENAME_MAX_CHARS} characters, never inside a character,
 * with trailing dots and spaces dropped after the cut. `''` when nothing is
 * left.
 *
 * The download header encodes the name (RFC 5987), so this keeps the name
 * readable and storable on the user's own disk, well inside
 * {@link PRINT_FILENAME_MAX_CHARS}.
 */
function safeFileBase(name: string): string {
  const cleaned = toWellFormedText(name)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/^[.\s]+/, '');
  return Array.from(cleaned).slice(0, DEFAULT_FILENAME_MAX_CHARS).join('').replace(/[.\s]+$/, '');
}

/**
 * The name a print is downloaded under when the request names none: the
 * record's display name (ADR-0079), made safe by {@link safeFileBase}, plus
 * `.pdf` — `Q-2026-0042.pdf` rather than `quote_print-<recordId>.pdf`.
 *
 * The display value is read as `resolveRecordDisplayName` reads it (the
 * object's primary title field, `resolveDisplayField`), from the row the
 * caller's own read answered. A record with no display value — no title
 * field, an empty value, a value the caller's field-level security left out
 * of that row, a value that is not text or a number, or one that is empty once
 * made safe — keeps `<page>-<recordId>.pdf`, never the `Record #<id>` floor.
 *
 * Two prints of one record carry the same name: the browser that saves both
 * decides how to tell them apart.
 */
function defaultPrintFilename(
  objectDef: DisplayNameObjectMeta | undefined,
  row: Record<string, unknown>,
  req: ValidRequest,
): string {
  const field = resolveDisplayField(objectDef);
  const value = field ? row[field] : undefined;
  const text = typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? String(value) : '';
  const base = safeFileBase(text);
  return base ? `${base}.pdf` : `${req.page}-${req.recordId}.pdf`;
}

/** What the engine's last contact answered: a probe, or a render that settled it. */
type ProbeResult = { ok: true; version?: string } | { ok: false; reason: string };

export class PrintService implements IPrintService, IPrintDoorService {
  private lastProbe: ProbeResult | undefined;

  /**
   * [#36840] `IPrintDoorService.handlePrintDoor`: the print door for a kernel
   * with no `http.server`, reached through the runtime dispatcher's `/print`
   * domain. Present exactly when the composition supplied
   * {@link PrintServiceDeps.printDoor}.
   */
  readonly handlePrintDoor?: (request: Request) => Promise<Response>;

  constructor(private readonly deps: PrintServiceDeps) {
    if (deps.printDoor) this.handlePrintDoor = deps.printDoor;
  }

  /**
   * Probe the engine: open the browser, read its version, close it. Records
   * the answer for {@link status}, and returns it.
   */
  async probe(): Promise<PrintEngineStatus> {
    const { driver } = this.deps;
    if (driver) {
      try {
        const { version } = await driver.probe(PRINT_PROBE_TIMEOUT_MS);
        this.lastProbe = { ok: true, version };
      } catch (err) {
        this.recordUnreachable(err);
      }
    }
    return this.status();
  }

  /**
   * Record that the engine could not be reached — by a probe, or by a render
   * whose browser could not be opened — so {@link status} reads `unavailable`
   * with the reason, and the next print re-probes it.
   */
  private recordUnreachable(err: unknown): void {
    // The driver redacts its own errors; this is the second line, so the
    // reason `status()` answers can never carry the endpoint or the token.
    const { placement } = this.deps;
    // A local executable's path is no secret, and the driver names it on
    // purpose. A remote endpoint is secret only beyond its scheme and host:
    // the driver's own prefix names it by exactly that, so an endpoint that
    // IS scheme and host (`ws://chrome:9222`) is left in place, or the
    // reason would lose the one fact an operator needs.
    const secrets =
      placement.state === 'configured' && placement.resolved.placement === 'remote'
        ? [
            placement.resolved.target === describeEndpoint(placement.resolved.target)
              ? undefined
              : placement.resolved.target,
            placement.resolved.token,
          ]
        : [];
    const reason = secrets.reduce<string>(
      (text, secret) => (secret ? text.split(secret).join('[redacted]') : text),
      String((err as Error)?.message ?? err),
    );
    this.lastProbe = { ok: false, reason };
  }

  status(): PrintEngineStatus {
    const { placement } = this.deps;
    if (placement.state === 'unconfigured') {
      return { state: 'unconfigured', placement: null, reason: placement.reason };
    }
    if (placement.state === 'misconfigured') {
      return { state: 'misconfigured', placement: placement.placement, reason: placement.reason };
    }
    const where = placement.resolved.placement;
    if (!this.lastProbe) {
      if (this.deps.probeAtStart === false) {
        const absent = this.missingService();
        if (absent) return { state: 'unavailable', placement: where, reason: absent };
        return {
          state: 'unprobed',
          placement: where,
          reason: 'The print engine has not been contacted yet: this host skips the start-up probe, and the first print opens it.',
        };
      }
      return { state: 'unavailable', placement: where, reason: 'The print engine has not been probed yet.' };
    }
    if (!this.lastProbe.ok) {
      return { state: 'unavailable', placement: where, reason: this.lastProbe.reason };
    }
    const version = this.lastProbe.version;
    const missing = this.missingService();
    const read = version === undefined ? {} : { version };
    if (missing) return { state: 'unavailable', placement: where, ...read, reason: missing };
    return { state: 'ready', placement: where, ...read };
  }

  /** The first service a print needs that is not registered, as a reason; `undefined` when all are. */
  private missingService(): string | undefined {
    if (!this.deps.getMinter()) {
      return (
        'The registered auth service offers no principal-session mint (IAuthService.mintPrincipalSession), so ' +
        "a page cannot be rendered as the requesting user. Compose an auth plugin that provides it."
      );
    }
    if (!this.deps.getEngine()) return 'No data engine is registered, so a page or a record cannot be read.';
    return undefined;
  }

  async printRecordToPdf(request: PrintRecordRequest, context: ExecutionContext): Promise<PrintedRecordPdf> {
    // ① The principal.
    this.refuseUnlessHumanCaller(context);

    // ② The engine, as configured and composed. An engine whose last probe
    // failed is probed once more — but only after step ④, so no browser is
    // launched or connected before every other refusal has had its say.
    const status = this.status();
    const reprobe = status.state === 'unavailable' && this.lastProbe?.ok === false && !this.missingService();
    if (status.state !== 'ready' && status.state !== 'unprobed' && !reprobe) {
      printRefusal('SERVICE_UNAVAILABLE', 503, `Records cannot be printed to a PDF: ${status.reason}`);
    }
    const driver = this.deps.driver!;
    const engine = this.deps.getEngine()!;
    const minter = this.deps.getMinter()!;
    const placement = this.deps.placement as Extract<PrintPlacementResolution, { state: 'configured' }>;

    // ③ The page.
    const req = validateRequest(request);
    const page = this.refuseUnlessPrintPage(engine, req);

    // ④ The record, read as the caller: the whole permission a print asks.
    const row = await this.readAsCaller(engine, req, context);

    // ② again, for an engine that failed its last probe: probe it now, so an
    // endpoint that came up after boot serves without a restart.
    if (reprobe) {
      const probed = await this.probe();
      if (probed.state !== 'ready') {
        printRefusal('SERVICE_UNAVAILABLE', 503, `Records cannot be printed to a PDF: ${probed.reason}`);
      }
    }

    // Mint, render — and revoke, whatever happened. Nothing is stored.
    const filename =
      req.filename ?? defaultPrintFilename(engine.registry.getObject(req.object) as DisplayNameObjectMeta | undefined, row, req);
    const url = printPageUrl(placement.resolved.consoleUrl, req, page);
    const locale = (await this.deps.resolveLocale?.(context)) ?? {};
    const session: PrintSession = await minter.mint(context, PRINT_SESSION_TTL_SECONDS);
    try {
      const pdf = await driver.renderPdf({ url, cookie: session.cookie, ...locale, timeoutMs: PRINT_RENDER_TIMEOUT_MS });
      // An engine first reached by this print has answered.
      this.lastProbe ??= { ok: true };
      return { pdf, size: pdf.byteLength, filename, contentType: PDF_MIME_TYPE };
    } catch (err) {
      // The browser could not be opened: the engine has gone away since it
      // last answered. Recorded, and answered as any unavailable engine is.
      // Every other failure is the print's own, passed on unchanged.
      if (!isPrintEngineUnreachable(err)) throw err;
      this.recordUnreachable(err);
      const unavailable = this.status();
      printRefusal('SERVICE_UNAVAILABLE', 503, `Records cannot be printed to a PDF: ${unavailable.reason}`);
    } finally {
      await this.revokeQuietly(session, context);
    }
  }

  /**
   * End the minted session. A revoke that fails never replaces the print's own
   * outcome — the rendered PDF or the refusal — and is not silent either:
   * it is logged at `error`, naming the session by a fingerprint of its token
   * (never the token or the cookie), and the session's own TTL ends it.
   */
  private async revokeQuietly(session: PrintSession, context: ExecutionContext): Promise<void> {
    try {
      await session.revoke();
    } catch (err) {
      const fingerprint = createHash('sha256').update(session.token).digest('hex').slice(0, 12);
      const why = [session.token, session.cookie.value].reduce(
        (text, secret) => (secret ? text.split(secret).join('[redacted]') : text),
        String((err as Error)?.message ?? err),
      );
      this.deps.logger?.error(
        `[print] the session minted for user ${String(context.userId)} (fingerprint ${fingerprint}) could not be ` +
          `revoked: ${why}. It stays valid until it expires, at most ${PRINT_SESSION_TTL_SECONDS} s after the mint.`,
      );
    }
  }

  private refuseUnlessHumanCaller(context: ExecutionContext): void {
    const deny = (why: string): never =>
      printRefusal('PERMISSION_DENIED', 403, `A record can be printed to a file only by a signed-in user acting for themselves: ${why}.`);
    if (!context || typeof context !== 'object') deny('the call carries no execution context');
    if (context.isSystem === true) deny('the system context has no user to render the page as');
    if (!nonEmptyString(context.userId)) deny('the call carries no user');
    if (context.principalKind !== undefined && context.principalKind !== 'human') {
      deny(`the caller is a ${context.principalKind} principal, not a user`);
    }
    if (context.authGate) deny(`the user's sign-in is held by an authentication policy (${context.authGate.code})`);
  }

  private refuseUnlessPrintPage(engine: PrintEngine, req: ValidRequest): Record<string, unknown> {
    const page = requestedPage(engine.registry, req);
    if (!page || typeof page !== 'object') {
      printRefusal('RESOURCE_NOT_FOUND', 404, `There is no page named '${req.page}'.`);
    }
    if (!isRecordPageOf(page, req.object)) {
      printRefusal(
        'VALIDATION_ERROR',
        400,
        `The page '${req.page}' is not a record page of '${req.object}' (type: 'record', object: '${req.object}'), ` +
          `so it cannot print a ${req.object} record.`,
      );
    }
    const print = page.print;
    if (!print || typeof print !== 'object' || Array.isArray(print)) {
      printRefusal(
        'VALIDATION_ERROR',
        400,
        `The page '${req.page}' does not declare 'print', so it is not a print page. Declare print on the page to print records on it.`,
      );
    }
    return page;
  }

  /** The record as the caller reads it, or the one `RECORD_NOT_FOUND` / `404` for absent and unreadable alike. */
  private async readAsCaller(
    engine: PrintEngine,
    req: ValidRequest,
    context: ExecutionContext,
  ): Promise<Record<string, unknown>> {
    let row: Record<string, unknown> | null;
    try {
      row = await engine.findOne(req.object, { where: { id: req.recordId } }, { context });
    } catch (err) {
      // A read the caller is refused answers exactly as a record that does not
      // exist: never a 403 that tells the two apart.
      if ((err as { status?: unknown })?.status === 403) throw recordNotFoundError(req.object, req.recordId, context);
      throw err;
    }
    if (!row) throw recordNotFoundError(req.object, req.recordId, context);
    return row;
  }
}

type ValidRequest = Required<Omit<PrintRecordRequest, 'filename'>> & { filename?: string };

/** The request, checked field by field: a JavaScript caller can hand anything. */
function validateRequest(request: PrintRecordRequest): ValidRequest {
  const fail = (message: string): never => printRefusal('VALIDATION_ERROR', 400, `printRecordToPdf: ${message}`);
  if (!request || typeof request !== 'object') fail('the request must be an object');
  for (const field of ['app', 'object', 'recordId', 'page'] as const) {
    if (!nonEmptyString(request[field])) fail(`'${field}' must be a non-empty string`);
  }
  // `app` is the one segment of the print page's URL that nothing looks up
  // first ({@link printPageUrl}), so it is the one that must be judged here:
  // `encodeURIComponent` throws on a lone surrogate.
  if (hasLoneSurrogate(request.app)) {
    fail("'app' must be well-formed text: it holds a lone UTF-16 surrogate, which no URL can carry");
  }
  if (request.filename !== undefined && !nonEmptyString(request.filename)) {
    fail("'filename' must be a non-empty string when given");
  }
  if (request.filename !== undefined && Array.from(request.filename).length > PRINT_FILENAME_MAX_CHARS) {
    fail(`'filename' must be at most ${PRINT_FILENAME_MAX_CHARS} characters`);
  }
  if (request.filename !== undefined && hasLoneSurrogate(request.filename)) {
    fail("'filename' must be well-formed text: it holds a lone UTF-16 surrogate, which no download header can carry");
  }
  return request as ValidRequest;
}
