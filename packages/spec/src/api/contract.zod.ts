// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { QuerySchema } from '../data/query.zod';
import { DurationMs } from '../shared/duration.zod';
import { ErrorCode } from './error-code-ledger.zod';
import { RetryStrategy, StandardErrorCode } from './errors.zod';
import { retiredStandardErrorCodeMessage } from './retired-error-codes';

// ==========================================
// 1. Base Envelopes
// ==========================================

import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
export const ApiErrorSchema = lazySchema(() => z.object({
  /**
   * Machine-readable semantic code (ADR-0112): a `StandardErrorCode` member or
   * a code the SERVING side has registered in its ledger. A closed set on
   * purpose — an unregistered code fails parse, so the envelope conformance
   * suites catch invented codes instead of letting a new dialect grow (#3841).
   *
   * The ledger is federated (#4805): this schema unions the standard catalog
   * with `ERROR_CODE_LEDGER`, which registers FRAMEWORK packages only. A
   * downstream product repo maintains its own ledger and validates against
   * `StandardErrorCode ∪ <its own ledger>` — see {@link makeApiErrorSchema},
   * which is that union as a single parse.
   */
  code: ErrorCode.describe('Error code (e.g. VALIDATION_ERROR; StandardErrorCode ∪ the ledger the serving side registers — ERROR_CODE_LEDGER for framework packages)'),
  /**
   * The producer's own code, verbatim, when it is NOT a member of the closed
   * `code` vocabulary above — the open, author-authored channel (#9106,
   * ADR-0112 amendment 2026-08-17).
   *
   * `code` is closed at every door: a thrown code outside `StandardErrorCode ∪
   * <the serving side's ledger>` is DEMOTED here, and `code` carries the
   * member the HTTP status derives instead (`resolveThrownHttpError` in
   * `@objectstack/types` is the one rule both doors read). This is how a
   * metadata app's own `throw Object.assign(new Error(msg), { code })` still
   * reaches the wire — #7867's capability, preserved — without opening the
   * closed set consumers branch on exhaustively: platform conditions are
   * matched on `code`; app-specific spellings ride here.
   *
   * ABSENT whenever the producer's code IS a vocabulary member (it is already
   * in `code`, and repeating it would make every registered refusal carry two
   * spellings of one fact) and whenever the producer declared none. Presence
   * therefore MEANS demotion: a consumer that sees this field knows the
   * producer spelled a code the serving side's ledger does not know.
   */
  declaredCode: z.string().optional().describe('The producer-declared code, verbatim, when it is not a member of the closed `code` vocabulary — the open, author-authored channel (app-specific spellings; ADR-0112)'),
  message: z.string().describe('Readable error message'),
  /**
   * The producer's user-facing refusal text, verbatim — the producer-side
   * opt-in channel for "this exact text is addressed to the END USER" (commit 79c46da90;
   * maintainer ruling 2026-08-19 on objectui#5210, option 1).
   *
   * ## The problem it solves
   *
   * The platform gave an application hook no way to distinguish author-written
   * user guidance from platform diagnostics, so the console form deliberately
   * discards the server `message` on 403 and substitutes a generic string —
   * the recorded #3821 fix for raw platform diagnostics leaking to end users.
   * That substitution also suppressed every deliberate, localized refusal a
   * hook author wrote, and incentivized misusing 400 (whose messages render)
   * for permission refusals. This field is the distinction, declared ONCE at
   * the contract level.
   *
   * ## Semantics
   *
   *  - **Producer-side opt-in, at throw time.** A hook (or any producer) sets
   *    `userMessage` on the thrown error; the boundaries carry it to the wire
   *    (`declaredUserMessage` in `@objectstack/types` is the one read).
   *  - **Presence IS the marking.** A consumer that sees this field renders it
   *    verbatim in user-facing surfaces; when it is absent the consumer keeps
   *    its generic substitution — the default is unmarked, so #3821's
   *    protection is preserved by construction.
   *  - **Status-agnostic.** Not a 403 special case: any refusal status may
   *    carry it.
   *  - **A field carrying the text, not a boolean beside `message`.** The mark
   *    and the marked text are one value, so a boundary that rewraps or
   *    substitutes `message` (sanitisation, truncation, the sandbox debug
   *    wrapper) can never accidentally promote platform prose into the marked
   *    channel. It is set only by a producer that authors end-user text with
   *    no host state: an application hook, or a platform refusal that carries
   *    static guidance (the packaged-permission-set lock's refusals in
   *    `@objectstack/plugin-security`). Platform and driver diagnostics never
   *    set it. Same audience-split precedent as `developerMessage` on the
   *    DELETE_RESTRICTED envelope (#7307), pointed the other way.
   *
   * ## Language
   *
   * The text is in the REQUEST's locale (ruling record 6819749037, option C:
   * text addressed to the end user comes back in the request's language,
   * composed where it is produced). How a producer reaches that language
   * depends on who wrote the text.
   *
   * PLATFORM-COMPOSED text, a sentence the platform authors per locale (an
   * authoring rule's advisory, the finding twin of this field:
   * `RuntimeAuthoringIssueSchema.userMessage` in `protocol.zod.ts`), follows
   * one ladder over the platform locale table (`PLATFORM_LOCALES`,
   * `@objectstack/spec/system`):
   *
   *  1. the locale the request names — its `Accept-Language`, or `?locale` on
   *     the REST door;
   *  2. else the workspace default — the `localization` settings' locale;
   *  3. else `en`, which every platform-composed catalog carries.
   *
   * Each rung's code is read through `platformLocaleTagOf`, the whole code
   * first and then one subtag shorter at a time (`fr-FR` → `fr`, `en-GB` →
   * `en`, `zh-Hant-US` → `zh-Hant`, `pt-PT` → `pt` → `pt-BR`). The first table
   * language a prefix names is that rung's language, and no shorter prefix is
   * tried after it, so a Traditional Chinese code never reads as `zh` and is
   * never handed Simplified text. The platform's other table-keyed copy reads a
   * caller's language the same way (`driverCatalogLocaleOf`,
   * `storageTestCopyLocaleOf`). A rung that names no table language, or whose
   * language the producer has no text for, is passed over for the next one.
   *
   * A producer needs rungs 1 and 2 as TWO values. `ExecutionContext.locale` is
   * not them: it is their fold (the request's locale when the request names
   * one, else the workspace default), so once a request names any locale the
   * workspace default is gone from it, and a producer with no text in the
   * request's language would skip rung 2 and land on `en`. The operation
   * refusals composed by `renderOperationMessage` (`@objectstack/spec/system`)
   * take one locale value today, so a request in a language that neither
   * their built-in catalog nor a deployment translation holds reads `en`
   * there, not the workspace default.
   *
   * APP-AUTHORED text, such as a hook's catalogued refusal (`HookRefusalSchema`),
   * is not on this ladder: it is served through
   * `hooks.<hook>.refusals.<CODE>.message` in the caller's locale, negotiated
   * over whatever locales the app's translations hold, and otherwise as
   * declared, in the app's own source language. No `en` floor is supplied for
   * it.
   *
   * Either way the producer composes the text, and a consumer renders it as
   * received and keeps no per-code translation table of its own. "Verbatim" is
   * unchanged by this: it binds the consumer, which never rewrites the text,
   * not the producer's choice of language.
   *
   * It never replaces `message` — the diagnostic channel keeps its own wording
   * for logs and developers.
   */
  userMessage: z.string().optional().describe(
    'Producer-marked user-facing refusal text, verbatim, in the request\'s locale: platform-composed text '
    + 'falls back to the workspace default locale, then `en`; an app-authored refusal falls back to its '
    + 'declared wording. Present exactly when the producer opted in at throw time; consumers render it to '
    + 'end users as received and keep their generic substitution for anything unmarked. Status-agnostic; '
    + 'never replaces `message`.',
  ),
  /**
   * The producer's declaration that the 5xx it named is a deliberate REFUSAL
   * whose `message` is authored for the caller — so the boundary keeps that
   * message verbatim instead of withholding it (#16335; director ruling,
   * decision batch #58, 2026-09-06, option C: the refusal/fault distinction
   * is a producer-side declaration on this envelope, not a status heuristic
   * and not a second allow-list).
   *
   * ## The three cases, side by side
   *
   * The 5xx message discipline (#5811 / #5667 / #5437) has one rule per
   * case. This field adds the third row; the first two are unchanged, and
   * the second is still the DEFAULT:
   *
   * | the throw declares | `message` on the wire |
   * |---|---|
   * | **undeclared 5xx** — no `status`; the boundary's fallback 500 | HEURISTIC: `looksLikeInternalErrorLeak` (`@objectstack/types`) decides per message — our own bare `Error` stays legible (#5667), driver prose is withheld |
   * | **declared fault** — `status >= 500`, with or without a `code`, nothing here | WITHHELD at every arm that reads the declaration (three, named below): `INTERNAL_ERROR_MESSAGE` in the body, `code` survives when declared, the full text reaches the operator's log (`logWithheldServerFault`, #5811) |
   * | **declared refusal** — `status >= 500`, a `code`, and `refusal: true` | KEPT verbatim, bounded exactly as a 4xx message is (#5423), and not logged as an unhandled fault — once the three arms below read the field |
   *
   * A 4xx is addressed to the caller already, so the field is redundant on
   * it and boundaries ignore it there. A throw that declares no `status`
   * qualifies nothing — the field qualifies a DECLARED status, it never
   * invents one — so the heuristic row runs.
   *
   * ## Semantics
   *
   *  - **Producer-side, at throw time.** The producer that composes a 5xx
   *    refusal for its caller sets `refusal: true` on the thrown error beside
   *    `status` and `code`. The measured case is the
   *    `/meta/:type/:name/references` door's ADR-0110 D3 `501` ("Ask the
   *    owning object instead: …"), which reached the wire as
   *    `"Internal server error"` until the route-local patch in PR #16143,
   *    which #16146 retires. Platform and driver code never sets it on a
   *    fault.
   *  - **Presence IS the declaration.** `true` is the only value. A fault has
   *    its own spelling already (`status` + `code`, nothing here), so
   *    `refusal: false` fails parse rather than becoming a third state every
   *    consumer would have to interpret.
   *  - **Read once, at the withhold arms — THREE, and not all in one
   *    package.** Measured on the tree at #16335, the arms that withhold a
   *    declared 5xx's prose BECAUSE it was declared are:
   *      1. `@objectstack/rest` `declaredServerFaultAnswer`
   *         (`error-response.ts`; its only two callers are the `/data`
   *         classifier, #11718, which wraps it in `withDeclaredUserMessage`,
   *         and the analytics dataset door, which calls it bare — so
   *         `userMessage` rides the first and not the second);
   *      2. `@objectstack/rest` `resolveErrorResponse`'s own 5xx passthrough
   *         arm, reached through `handleRouteError` / `sendThrownError`. The
   *         `/references` throw spells `status`, so it takes that function's
   *         status passthrough into this arm; a `statusCode`-spelled 5xx
   *         falls to `mapDataError` and arm 1 instead. Arms 1 and 2 compose
   *         the same bytes;
   *      3. `@objectstack/runtime` `errorResponseBase`
   *         (`dispatcher-plugin.ts`), the kernel dispatcher plugin's thrown
   *         exit, gated on `serverFaultProvenance(thrown) === 'declared'`
   *         (`@objectstack/types`): any 5xx with a declared `status` or
   *         `statusCode`, `code` or not. `objectstack serve` mounts it
   *         (`createDispatcherPlugin`), it answers `POST /analytics/query`
   *         among the dispatcher's routes, and it emits `ErrorResponseSchema`
   *         — the envelope `EnhancedApiErrorSchema` describes. It never
   *         consults arm 1, so moving the REST pair leaves it withholding.
   *    Every other 5xx door on the tree (`HttpDispatcher`'s returned exit,
   *    `endpointErrorAnswer`, `package-routes`' `sendThrownError`, the hono
   *    auth door) reads no declaration and withholds by the leak heuristic
   *    alone — the second row of the table above is the rule at these three
   *    arms, not a platform-wide invariant. Each of the three keeps `message`
   *    when the field is present and withholds it otherwise; the relay half
   *    must move ALL THREE — #16146 for the REST pair, its sub-issue #17153
   *    for the runtime exit. Until they land, a declared refusal is still
   *    withheld at the wire, and this key is the contract they land against.
   *
   * ## Why a flag beside `message` is the right shape HERE, when
   * ## `userMessage` above refused exactly that shape
   *
   * `userMessage` is a text-carrying field rather than a boolean because its
   * consumer is the END-USER renderer — across the wire and every boundary
   * in between — and #3821's protection (generic substitution unless marked)
   * has to hold against a boundary that rewraps or substitutes `message` on
   * the way: a mark separated from its text could be promoted onto platform
   * prose. This field marks something else, and that argument does not
   * transfer:
   *
   *  - **It qualifies the STATUS declaration, not a text.** It says "the
   *    5xx I declared is a refusal", the way `code` already qualifies
   *    `status` for `declaresServerFault`. Its only consumers are the three
   *    withhold arms named above, each of which reads `status`, `code` and
   *    this flag off the SAME thrown object in ONE read, before it composes a
   *    body — the mark and the message it releases are never apart. There is no second channel to
   *    promote prose into: the flag only switches the withhold off, and what
   *    then reaches the wire is the same `message` a declared 4xx already
   *    discloses.
   *  - **A rewrap is fail-closed.** A boundary that rewraps `message` into a
   *    NEW error drops the flag with it, and the 5xx is withheld as a fault.
   *    The one rewrap that could carry the flag is one that also copies
   *    `status` onto the rewrapped text — and a copied 4xx `status` already
   *    discloses that text today, so this field adds no exposure a declared
   *    status does not have. Measured on the tree at #16335: the QuickJS door
   *    carries a CLOSED list of fields out of the VM
   *    (`SANDBOX_ERROR_PASSTHROUGH`, `quickjs-runner.ts`) and this field is
   *    not on it, so a sandboxed body's flag never leaves the VM and its 5xx
   *    stays withheld; of the `Object.assign` error-composition sites under
   *    `packages/**` (non-test), the ones that copy anything off a caught
   *    error copy only `code` and/or `cause` (`drivers/driver-sql/src/sql-driver.ts`,
   *    `objectql/src/engine.ts`'s autonumber-collision rewrap) and never
   *    `status`, so the withhold still applies to them; the two overlay-delete
   *    rewraps in `metadata-protocol/src/protocol.ts` DO copy `status` (with
   *    a 500 fallback) onto a rewritten `message` and carry `code` and
   *    `userMessage` through `carryCatalogedErrorCode` /
   *    `carryDeclaredUserMessage` — nothing carries this flag, so a refusal
   *    crossing them is withheld as a fault, and ⛔ the relay must not add a
   *    `carryRefusal` there: that would put `overlayDeleteFailureMessage`'s
   *    platform prose on the flag channel, the promotion the `userMessage`
   *    note above refused;
   *    and the one in-place rewrite of `message` on an error that keeps its
   *    `status` and `code` (`runtime/src/domains/actions.ts`, installing the
   *    sandbox `innerMessage`) is on a `SandboxError`, which cannot carry
   *    the flag.
   *  - **`userMessage` is orthogonal, not a fourth row.** Its audience is the
   *    end user, it never replaces `message`, and it already rides a withheld
   *    5xx at the `/data` and passthrough arms (`withDeclaredUserMessage`;
   *    the analytics dataset door calls arm 1 bare). A producer may set both —
   *    `userMessage` for the console, `refusal` to keep `message` for the
   *    caller — and neither read consults the other.
   */
  refusal: z.literal(true).optional().describe(
    'Producer-declared: the 5xx this envelope carries is a deliberate refusal whose `message` is '
    + 'authored for the caller, so a boundary that reads the declaration keeps it verbatim (until the '
    + 'withhold arms read it, a declared refusal is still withheld). Absent (the default) on a '
    + 'declared fault, whose '
    + '`message` is withheld from the body and logged for the operator; redundant on a 4xx. Presence '
    + 'is the declaration — `true` is the only value.',
  ),
  category: z.string().optional().describe('Error category (e.g. validation, authorization)'),
  /**
   * Whether the same request may be sent again. Absent when the server makes no
   * statement; no default is filled in, so absence never reads as "no".
   *
   * On a `503` that also carries `retryAfterSeconds`, this says the environment
   * is not ready yet and the request was NOT executed, so sending it again
   * after the wait is safe for a write as well as a read. The response repeats
   * the wait in its `Retry-After` header.
   *
   * "Not executed" is the producer's promise. A server-side error is answered
   * this way when it declares status `503` and a positive `retryAfterSeconds`;
   * ⛔ code that may already have written something must not throw that shape.
   * A `503` without these members (a store that cannot be read) promises nothing.
   *
   * On the `409` of an atomic batch it says the same of the batch: the database
   * was busy, or ended the transaction, and nothing of the batch was stored.
   */
  retryable: z.boolean().optional().describe('Whether the same request may be sent again. On a 503 with retryAfterSeconds: the server is not ready yet and the request was not executed'),
  retryStrategy: RetryStrategy.optional().describe('Recommended retry strategy'),
  retryAfterSeconds: z.number().int().positive().optional().describe('Whole seconds to wait before sending the request again; the Retry-After response header carries the same number'),
  /**
   * The numeric HTTP status, when a producer chooses to mirror it into the body.
   *
   * Declared (#3842) because the runtime dispatcher had nowhere to put it and
   * used `code` — the semantic slot above — instead, handing callers `403` where
   * the contract promises a string and forcing the real code into `details`.
   * `EnhancedApiErrorSchema.httpStatus` set the precedent; this is the same
   * field on the base envelope.
   *
   * Optional and redundant on purpose: the response status is authoritative, so
   * a producer that emits only the semantic `code` is fully conformant. Callers
   * should branch on `code`, not on this.
   *
   * ABSENCE means the producer declared no status of its own — read it as "no
   * claim made", never as a status of its own and never as 200 (#8570). It is
   * load-bearing where this envelope rides response DATA rather than the
   * response line: on a `BatchOperationResult` row, present = the throw behind
   * that row declared a status, absent = an undeclared server-side fault the
   * caller should treat as a 500.
   */
  httpStatus: z.number().int().optional().describe('HTTP status of the response carrying this error'),
  details: z.unknown().optional().describe('Additional error context (e.g. field validation errors)'),
  requestId: z.string().optional().describe('Request ID for tracking'),
}));

/**
 * The error envelope with a CALLER-SUPPLIED code vocabulary:
 * `StandardErrorCode ∪ extraCodes` (#4805).
 *
 * For a downstream product repo — one whose packages are not registered in
 * `ERROR_CODE_LEDGER`, which by rule holds framework packages only — checking
 * a response body used to mean two separate assertions: `envelopeViolations`
 * for the shape, then a hand-written membership test for the code. This is
 * both in one parse, so a conformance suite gets ONE verdict with a Zod issue
 * path pointing at the offending field.
 *
 * ```ts
 * const CloudApiError = makeApiErrorSchema(CLOUD_ERROR_CODES);
 * CloudApiError.safeParse(body);   // shape + vocabulary, one verdict
 * ```
 *
 * The envelope shape is `ApiErrorSchema`'s, reused rather than restated, so a
 * field added to the base envelope reaches every downstream ledger with it.
 *
 * `ERROR_CODE_LEDGER`'s own entries are deliberately NOT included: they are
 * the framework packages' vocabulary, and a downstream service that also
 * relays framework-produced errors states so explicitly by passing them in —
 * `makeApiErrorSchema([...REGISTERED_ERROR_CODES, ...MY_CODES])`.
 *
 * `ApiErrorSchema` itself is unchanged: this is additive, and a code neither
 * standard nor supplied here still fails parse. Federating the ledger does not
 * open the vocabulary, it only moves where the other half of it is declared.
 */
export function makeApiErrorSchema<const TExtra extends readonly string[]>(extraCodes: TExtra) {
  const vocabulary: string[] = [...StandardErrorCode.options, ...extraCodes];
  return ApiErrorSchema.extend({
    // The retired-spelling prescription rides this door too: `.options` above
    // carries the catalogue's members, not its error map (`retired-error-codes.ts`).
    // [#19920] Both `z.ZodType` parameters are named, as on `ErrorCode`: naming
    // the output alone left this schema's INPUT `code` typed `unknown`.
    code: (z.enum(vocabulary as [string, ...string[]], { error: retiredStandardErrorCodeMessage }) as z.ZodType<StandardErrorCode | TExtra[number], StandardErrorCode | TExtra[number]>)
      .describe('Error code (StandardErrorCode ∪ the ledger this consumer registered)'),
  });
}

/**
 * The envelope SKELETON — deliberately not the whole response contract.
 *
 * It does not declare `data`: each response type adds its own via
 * `BaseResponseSchema.extend({ data: … })` (see `export.zod.ts`,
 * `automation-api.zod.ts`). It is also a plain `z.object`, so unknown keys are
 * stripped and pass rather than failing.
 *
 * Both are intentional, and both mean `safeParse` alone does NOT prove a body is
 * envelope-conformant. It catches the big one — a missing or non-boolean
 * `success`, which is what `ObjectStackClient.unwrapResponse` keys on and what
 * #3675 / #3689 / #3843 were about — but it accepts `{ success: true }` with no
 * payload at all, and it accepts a payload duplicated into a stray top-level key
 * (`{ success: true, data: link, link }`, the drift #4038 / #4049 removed).
 *
 * Use {@link envelopeViolations} when you mean "is this actually the declared
 * envelope"; use this schema when you mean "does it parse as one".
 */
export const BaseResponseSchema = lazySchema(() => z.object({
  success: z.boolean().describe('Operation success status'),
  error: ApiErrorSchema.optional().describe('Error details if success is false'),
  meta: z.object({
    timestamp: z.string(),
    duration: DurationMs.optional().describe('Server-side processing duration in milliseconds'),
    requestId: z.string().optional(),
    traceId: z.string().optional(),
  }).optional().describe('Response metadata'),
}));

/** The only keys a declared REST body may carry at its top level. */
const ENVELOPE_KEYS = new Set(['success', 'data', 'error', 'meta']);

/**
 * Every way `body` departs from the declared envelope, as readable reasons.
 * Empty array ⇒ conformant.
 *
 * This is the check {@link BaseResponseSchema} cannot express on its own, and it
 * exists because the gap was not theoretical: the `/share-links` dispatcher
 * domain shipped `{ success: true, data: link, link }` for as long as nobody
 * looked, and `safeParse` passed it the whole time (#4038). The conformance
 * suites each hand-wrote their own version of the missing assertions; this is
 * that check, once, so a new module inherits it instead of depending on whoever
 * writes the suite remembering to.
 *
 * The rules, and why each one:
 *
 *   • `success` must be a **boolean** — the flag `unwrapResponse` keys on. A body
 *     without it is handed to callers raw, which is how one SDK method returned
 *     two different shapes depending on which surface served the route (#3636).
 *   • a success body must carry `data` — `{ success: true }` alone tells a caller
 *     nothing and parses fine today.
 *   • a failure body must carry `error` with a string `code` and `message` — the
 *     nested form, not the pre-#3675 bare string.
 *   • no top-level key outside `success` / `data` / `error` / `meta` — this is the
 *     general form of the duplicate-payload drift. A second spelling of the
 *     payload beside `data` is how a producer keeps two dialects alive at once.
 *
 * Deliberately NOT checked: the shape of `data` itself. That is each route's own
 * payload schema, and conflating the two is what let `SettingsNamespacePayload`
 * describe a whole body before #3843 and only `data` after it.
 */
export function envelopeViolations(body: unknown): string[] {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return [`body is ${Array.isArray(body) ? 'an array' : String(body === null ? 'null' : typeof body)}, not an envelope object`];
  }
  const b = body as Record<string, unknown>;
  const out: string[] = [];

  if (typeof b.success !== 'boolean') {
    out.push(`success is ${b.success === undefined ? 'missing' : `\`${typeof b.success}\``}, must be a boolean`);
  } else if (b.success) {
    if (b.data === undefined) out.push('success body carries no `data`');
    if (b.error !== undefined) out.push('success body carries an `error`');
  } else {
    const err = b.error;
    if (err === undefined || typeof err !== 'object' || err === null) {
      out.push(`failure body's \`error\` is ${err === undefined ? 'missing' : `a ${typeof err}`}, must be an object`);
    } else {
      const e = err as Record<string, unknown>;
      if (typeof e.code !== 'string') out.push('error.code is missing or not a string');
      if (typeof e.message !== 'string') out.push('error.message is missing or not a string');
    }
  }

  for (const key of Object.keys(b)) {
    if (!ENVELOPE_KEYS.has(key)) {
      out.push(`stray top-level key \`${key}\` — the payload belongs under \`data\``);
    }
  }
  return out;
}

// ==========================================
// 2. Request Payloads (Inputs)
// ==========================================

export const RecordDataSchema = lazySchema(() => z.record(z.string(), z.unknown()).describe('Key-value map of record data'));

/**
 * Standard Create Request
 */
export const CreateRequestSchema = lazySchema(() => z.object({
  data: RecordDataSchema.describe('Record data to insert'),
}));

/**
 * Standard Update Request
 */
export const UpdateRequestSchema = lazySchema(() => z.object({
  data: RecordDataSchema.describe('Partial record data to update'),
}));

/**
 * Standard Bulk Request
 */
export const BulkRequestSchema = lazySchema(() => z.object({
  records: z.array(RecordDataSchema).describe('Array of records to process'),
  allOrNone: z.boolean().default(true).describe('If true, rollback entire transaction on any failure'),
}));

/**
 * Export Request
 */
export const ExportRequestSchema = lazySchema(() => z.intersection(
  QuerySchema,
  z.object({
    format: z.enum(['csv', 'json', 'xlsx']).default('csv'),
  })
));

// ==========================================
// 3. Response Payloads (Outputs)
// ==========================================

/**
 * Single Record Response (Get/Create/Update)
 */
export const SingleRecordResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: RecordDataSchema.describe('The requested or modified record'),
}));

/**
 * List/Query Response
 */
export const ListRecordResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.array(RecordDataSchema).describe('Array of matching records'),
  pagination: z.object({
    total: z.number().optional().describe('Total matching records count'),
    limit: z.number().optional().describe('Page size'),
    offset: z.number().optional().describe('Page offset'),
    cursor: z.string().optional().describe('Cursor for next page'),
    nextCursor: z.string().optional().describe('Next cursor for pagination'),
    hasMore: z.boolean().describe('Are there more pages?'),
  }).describe('Pagination info'),
}));

/**
 * ID Request (Get/Delete)
 */
export const IdRequestSchema = lazySchema(() => z.object({
  id: z.string().describe('Record ID'),
}));

/**
 * Modification Result (for Batch/Bulk operations)
 */
export const ModificationResultSchema = lazySchema(() => z.object({
  id: z.string().optional().describe('Record ID if processed'),
  success: z.boolean(),
  errors: z.array(ApiErrorSchema).optional(),
  index: z.number().optional().describe('Index in original request'),
  data: z.unknown().optional().describe('Result data (e.g. created record)'),
}));

/**
 * Bulk Operation Response
 */
export const BulkResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.array(ModificationResultSchema).describe('Results for each item in the batch'),
}));

/**
 * Delete Response
 */
export const DeleteResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  id: z.string().describe('ID of the deleted record'),
}));

// ==========================================
// 4. API Contract Registry
// ==========================================

/**
 * Standard API Contracts map
 * Used for generating SDKs and Documentation
 */
export const StandardApiContracts = {
  create: {
    input: CreateRequestSchema,
    output: SingleRecordResponseSchema
  },
  delete: {
    input: IdRequestSchema,
    output: DeleteResponseSchema
  },
  get: {
    input: IdRequestSchema,
    output: SingleRecordResponseSchema
  },
  update: {
    input: UpdateRequestSchema,
    output: SingleRecordResponseSchema
  },
  list: {
    input: QuerySchema,
    output: ListRecordResponseSchema
  },
  bulkCreate: {
    input: BulkRequestSchema,
    output: BulkResponseSchema
  },
  bulkUpdate: {
    input: BulkRequestSchema,
    output: BulkResponseSchema
  },
  bulkUpsert: {
    input: BulkRequestSchema,
    output: BulkResponseSchema
  },
  bulkDelete: {
    input: z.object({ ids: z.array(z.string()) }),
    output: BulkResponseSchema
  }
};

// ==========================================
// 5. DataLoader / N+1 Query Prevention
// ==========================================

/**
 * DataLoader Configuration Schema
 * Batch loading configuration to prevent N+1 query problems
 */
export const DataLoaderConfigSchema = lazySchema(() => z.object({
  maxBatchSize: z.number().int().default(100).describe('Maximum number of keys per batch load'),
  batchScheduleFn: z.enum(['microtask', 'timeout', 'manual']).default('microtask')
    .describe('Scheduling strategy for collecting batch keys'),
  cacheEnabled: z.boolean().default(true).describe('Enable per-request result caching'),
  cacheKeyFn: z.string().optional().describe('Name or identifier of the cache key function'),
  // Renamed from `cacheTtl` (#15677, #14478 ruling B): the unit lived only in
  // the describe prose, on a surface whose neighbouring TTLs are milliseconds.
  cacheTtlSeconds: z.number().min(0).optional().describe('Cache time-to-live in seconds (0 = no expiration)'),

  /** Tombstone for the rename above (#15677, ruling B on #14478). */
  cacheTtl: retiredKey(
    '`DataLoaderConfig.cacheTtl` was renamed to `cacheTtlSeconds` in @objectstack/spec 17 — '
    + 'the unit of a duration-shaped number lives in the key name, not only '
    + 'in the describe prose. Rename the key to `cacheTtlSeconds`; the value (seconds) is unchanged.',
  ),
  coalesceRequests: z.boolean().default(true).describe('Deduplicate identical requests within a batch window'),
  maxConcurrency: z.number().int().optional().describe('Maximum parallel batch requests'),
}));

/**
 * Batch Loading Strategy Schema
 * Defines how batched data loading is orchestrated
 */
export const BatchLoadingStrategySchema = lazySchema(() => z.object({
  strategy: z.enum(['dataloader', 'windowed', 'prefetch']).describe('Batch loading strategy type'),
  windowMs: z.number().optional().describe('Collection window duration in milliseconds (for windowed strategy)'),
  prefetchDepth: z.number().int().optional().describe('Depth of relation prefetching (for prefetch strategy)'),
  associationLoading: z.enum(['lazy', 'eager', 'batch']).default('batch')
    .describe('How to load related associations'),
}));

/**
 * Query Optimization Configuration Schema
 * Top-level configuration for N+1 prevention and query optimization
 */
export const QueryOptimizationConfigSchema = lazySchema(() => z.object({
  preventNPlusOne: z.boolean().describe('Enable N+1 query detection and prevention'),
  dataLoader: DataLoaderConfigSchema.optional().describe('DataLoader batch loading configuration'),
  batchStrategy: BatchLoadingStrategySchema.optional().describe('Batch loading strategy configuration'),
  maxQueryDepth: z.number().int().describe('Maximum depth for nested relation queries'),
  queryComplexityLimit: z.number().optional().describe('Maximum allowed query complexity score'),
  enableQueryPlan: z.boolean().default(false).describe('Log query execution plans for debugging'),
}));

export type ApiError = z.input<typeof ApiErrorSchema>;
/** Post-parse shape of {@link ApiError} — defaults applied, transforms run (ADR-0122). */
export type ApiErrorParsed = z.infer<typeof ApiErrorSchema>;
export type BaseResponse = z.input<typeof BaseResponseSchema>;
/** Post-parse shape of {@link BaseResponse} — defaults applied, transforms run (ADR-0122). */
export type BaseResponseParsed = z.infer<typeof BaseResponseSchema>;
export type RecordData = z.input<typeof RecordDataSchema>;
export type CreateRequest = z.input<typeof CreateRequestSchema>;
export type UpdateRequest = z.input<typeof UpdateRequestSchema>;
export type BulkRequest = z.input<typeof BulkRequestSchema>;
/** Post-parse shape of {@link BulkRequest} — defaults applied, transforms run (ADR-0122). */
export type BulkRequestParsed = z.infer<typeof BulkRequestSchema>;
export type ExportRequest = z.input<typeof ExportRequestSchema>;
/** Post-parse shape of {@link ExportRequest} — defaults applied, transforms run (ADR-0122). */
export type ExportRequestParsed = z.infer<typeof ExportRequestSchema>;
export type SingleRecordResponse = z.input<typeof SingleRecordResponseSchema>;
/** Post-parse shape of {@link SingleRecordResponse} — defaults applied, transforms run (ADR-0122). */
export type SingleRecordResponseParsed = z.infer<typeof SingleRecordResponseSchema>;
export type ListRecordResponse = z.input<typeof ListRecordResponseSchema>;
/** Post-parse shape of {@link ListRecordResponse} — defaults applied, transforms run (ADR-0122). */
export type ListRecordResponseParsed = z.infer<typeof ListRecordResponseSchema>;
export type IdRequest = z.input<typeof IdRequestSchema>;
export type ModificationResult = z.input<typeof ModificationResultSchema>;
/** Post-parse shape of {@link ModificationResult} — defaults applied, transforms run (ADR-0122). */
export type ModificationResultParsed = z.infer<typeof ModificationResultSchema>;
export type BulkResponse = z.input<typeof BulkResponseSchema>;
/** Post-parse shape of {@link BulkResponse} — defaults applied, transforms run (ADR-0122). */
export type BulkResponseParsed = z.infer<typeof BulkResponseSchema>;
export type DeleteResponse = z.input<typeof DeleteResponseSchema>;
/** Post-parse shape of {@link DeleteResponse} — defaults applied, transforms run (ADR-0122). */
export type DeleteResponseParsed = z.infer<typeof DeleteResponseSchema>;
export type DataLoaderConfig = z.input<typeof DataLoaderConfigSchema>;
/** Post-parse shape of {@link DataLoaderConfig} — defaults applied, transforms run (ADR-0122). */
export type DataLoaderConfigParsed = z.infer<typeof DataLoaderConfigSchema>;
export type BatchLoadingStrategy = z.input<typeof BatchLoadingStrategySchema>;
/** Post-parse shape of {@link BatchLoadingStrategy} — defaults applied, transforms run (ADR-0122). */
export type BatchLoadingStrategyParsed = z.infer<typeof BatchLoadingStrategySchema>;
export type QueryOptimizationConfig = z.input<typeof QueryOptimizationConfigSchema>;
/** Post-parse shape of {@link QueryOptimizationConfig} — defaults applied, transforms run (ADR-0122). */
export type QueryOptimizationConfigParsed = z.infer<typeof QueryOptimizationConfigSchema>;
