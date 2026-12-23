/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Helpers for turning a failed data-source read or write into user-facing
 * feedback.
 *
 * Different DataSource adapters throw differently shaped errors:
 *   - the ObjectStack adapter (`@object-ui/data-objectstack`) decorates the
 *     thrown Error with `httpStatus` + a machine-readable `code` and puts the
 *     server text on `.message` (sometimes also a parsed body on `.details`);
 *   - `ApiDataSource` appends the raw JSON response body as a tail on the
 *     message string (`… — {"error":…,"code":…}`).
 *
 * These helpers normalise across both so a caller's `catch` can surface the
 * real reason (e.g. a row-level-security denial) instead of swallowing it.
 */

import { isApiAccessDeniedError, isExternalWriteRefusal } from '@object-ui/core';
import { errorCodeIs } from '@object-ui/types';
import type { TranslateFn } from '@object-ui/i18n';
import type { ApiError } from '@objectstack/spec/api';
import { isNotExecutedAnswer } from './notExecutedAnswer.js';

/**
 * The producer-side user-facing marking, taken from the SPEC's own declaration
 * rather than a key name typed out here.
 *
 * `ApiError` is `z.input<typeof ApiErrorSchema>` in `@objectstack/spec/api`, so
 * this `Pick` stops compiling the moment the contract renames the field or
 * changes its type — the pin test below it (`error-message.test.ts`) makes the
 * same assertion at RUNTIME against `ApiErrorSchema.shape`, because a type-only
 * check passes against a stale `.d.ts`.
 */
type MarkedRefusal = Pick<ApiError, 'userMessage'>;

function firstString(...vals: unknown[]): string | null {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v;
  }
  return null;
}

/**
 * Pull a clean, human-readable message out of a failed write. Strips noisy
 * backend prefixes (`[Security] `, `PERMISSION_DENIED: `) so it reads well in a
 * toast — mirrors `plugin-detail`'s `cleanError`. Returns `null` when nothing
 * usable can be extracted, so callers fall back to a generic localized string.
 */
export function extractWriteErrorMessage(err: unknown): string | null {
  const e = err as Record<string, any> | null | undefined;

  // 1) Structured server body, when the adapter attaches one.
  let msg =
    e && typeof e === 'object'
      ? firstString(e.details?.error, e.details?.message, e.error)
      : null;

  // 2) Otherwise the Error message itself. ApiDataSource embeds the raw JSON
  //    response body as a tail — parse it out when present.
  if (!msg) {
    const raw =
      err instanceof Error
        ? err.message
        : typeof err === 'string'
          ? err
          : typeof e?.message === 'string'
            ? e.message
            : '';
    const brace = raw.indexOf('{');
    if (brace >= 0) {
      try {
        const body = JSON.parse(raw.slice(brace));
        msg = firstString(body?.error, body?.message);
      } catch {
        /* tail wasn't JSON — fall through to the raw message */
      }
    }
    if (!msg && raw.trim()) msg = raw;
  }

  if (!msg) return null;
  const clean = msg
    .replace(/^\[[^\]]+\]\s*/, '')
    .replace(/^[A-Z][A-Z0-9_]+:\s*/, '')
    .trim();
  return clean || null;
}

/**
 * The refusal text the PRODUCER explicitly marked as addressed to the end user,
 * or `null` when the refusal carries no marking.
 *
 * `userMessage` is the opt-in channel added by objectstack `79c46da90` (maintainer
 * ruling 2026-08-19 on objectui#5210), declared on `ApiErrorSchema` /
 * `EnhancedApiErrorSchema` in the pinned `@objectstack/spec`.
 * Three properties of the contract decide this reader's whole shape:
 *
 *   - **Presence IS the marking.** The mark and the marked text are ONE value —
 *     a field carrying the text, not a boolean beside `message` — so no boundary
 *     that rewraps or substitutes `message` can promote platform prose into the
 *     marked channel. Platform and driver code never set it.
 *   - **Status-agnostic.** Not a 403 special case; any refusal status may carry
 *     it. Callers must not gate this read on a status.
 *   - **Verbatim.** The author wrote it for their user, already localized. It is
 *     returned untouched — none of {@link extractWriteErrorMessage}'s prefix
 *     stripping applies, because there is no machine prefix to strip.
 *
 * Read from the two places the adapter boundary parks the envelope, both under
 * the SAME declared key: the error itself (`@objectstack/client` lifts a marked
 * body onto `err.userMessage`, from either wire dialect) and `details`, which
 * the client falls back to the whole response body — the identical pair
 * {@link isPermissionError} reads `code` from. Deliberately NOT read: the raw
 * JSON tail `ApiDataSource` bakes into its message string. Scraping a marking
 * out of a transport's prose is the consumer-side guessing objectstack#3821
 * exists to prevent; a transport that flattens the envelope should carry the
 * field instead.
 *
 * Everything unmarked answers `null`, so callers keep their generic localized
 * substitution and objectstack#3821's protection holds BY CONSTRUCTION: this
 * function can never return text the producer did not opt in.
 */
export function declaredUserMessage(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as Partial<MarkedRefusal> & { details?: unknown };
  // Non-empty after trimming, returned untrimmed — the same predicate
  // `@objectstack/client` applies when it lifts the field off the wire.
  if (typeof e.userMessage === 'string' && e.userMessage.trim()) return e.userMessage;
  const details = e.details as Partial<MarkedRefusal> | null | undefined;
  if (details && typeof details === 'object'
      && typeof details.userMessage === 'string' && details.userMessage.trim()) {
    return details.userMessage;
  }
  return null;
}

/**
 * The ADR-0112 code a delegated administrator's write answers when it falls
 * outside the caller's OWN `adminScope` (the ledger row registered under
 * `@objectstack/plugin-security`, thrown as `DelegationScopeViolationError`).
 */
const DELEGATION_SCOPE_VIOLATION = 'DELEGATION_SCOPE_VIOLATION';

/**
 * The server's reason for a delegated-admin scope refusal, or `null` when the
 * refusal is anything else.
 *
 * A `403 DELEGATION_SCOPE_VIOLATION` names which boundary of the caller's own
 * delegated scope refused the write (a business unit outside the delegated
 * subtree, a permission set outside the allowlist, a target user outside the
 * subtree). That text describes only the caller's own scope, so it is safe to
 * show, and it tells the delegate what to fix (ruling on objectstack#26059, Q3).
 * Every other denial stays opaque: `PERMISSION_DENIED`, `FORBIDDEN`, a bare 403
 * or a row-level-security refusal answers `null` here, and callers keep their
 * fixed localized line (ruling B′ on objectstack#24914, unchanged).
 *
 * Callers must ask this BEFORE {@link isPermissionError}: that predicate answers
 * true for any 403, so a scope refusal read after it is flattened into the
 * plain denial. The code is read from the same pair {@link isPermissionError}
 * reads (`code`, then `details.code`); the text is
 * {@link extractWriteErrorMessage}'s, without the `[Security] ` machine prefix.
 * A scope refusal that carries no usable text answers `null`, so the caller
 * still says something.
 */
export function delegationScopeMessage(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const details = (err as { details?: unknown }).details;
  if (!errorCodeIs(err, DELEGATION_SCOPE_VIOLATION) && !errorCodeIs(details, DELEGATION_SCOPE_VIOLATION)) {
    return null;
  }
  return extractWriteErrorMessage(err);
}

/**
 * `@object-ui/core`'s `isExternalWriteRefusal`, beside the other write-refusal
 * readers: a write the object's external datasource does not admit
 * (`EXTERNAL_WRITE_FORBIDDEN`). Ask it before {@link isPermissionError}.
 */
export { isExternalWriteRefusal };

/**
 * The ADR-0112 code the data door answers (405) for an operation the object's
 * API does not serve (`enable.apiMethods` leaves it out).
 */
const OBJECT_API_METHOD_NOT_ALLOWED = 'OBJECT_API_METHOD_NOT_ALLOWED';

/**
 * The kind of change a write surface attempted, as the person sees it. The
 * caller names it: the refusal body carries the object and the operations it
 * DOES serve (`allowed`), never the refused one as a field, and the operation
 * named inside the server's English sentence is not read back out of prose.
 * `link` is the related list's Add: existing records attached to the parent.
 */
export type RefusedChangeKind = 'create' | 'update' | 'delete' | 'link';

/** The pack key of each kind's sentence; each takes `{{object}}`. */
const API_METHOD_REFUSAL_KEYS: Record<RefusedChangeKind, string> = {
  create: 'errors.apiMethodRefused.create',
  update: 'errors.apiMethodRefused.update',
  delete: 'errors.apiMethodRefused.delete',
  link: 'detail.addRefusedApiMethod',
};

/** The English of each kind's sentence, for a `t` that has no pack loaded. */
const API_METHOD_REFUSAL_DEFAULTS: Record<RefusedChangeKind, string> = {
  create: 'New {{object}} records cannot be created here: the app does not allow creating {{object}} records. Ask your administrator if you need it.',
  update: '{{object}} records cannot be changed here: the app does not allow editing {{object}} records. Ask your administrator if you need it.',
  delete: '{{object}} records cannot be deleted here: the app does not allow deleting {{object}} records. Ask your administrator if you need it.',
  link: 'Existing {{object}} records cannot be linked here: the app does not allow this kind of change to {{object}}. Ask your administrator if you need it.',
};

/** What {@link apiMethodRefusalMessage} needs from the surface that wrote. */
export interface ApiMethodRefusalInput {
  /** The kind of change the surface attempted. */
  change: RefusedChangeKind;
  /** The API name of the object the surface wrote. */
  object: string;
  /**
   * The display label for an object name, already in the user's language
   * (the surface's `objectLabel`). Absent, the name itself is shown.
   */
  label?: (name: string) => string;
}

/**
 * The sentence a person reads when an object's API refuses the write a
 * surface sent (`405 OBJECT_API_METHOD_NOT_ALLOWED`), or `null` when the
 * refusal is anything else.
 *
 * The server's own text for this refusal is an English sentence for
 * developers (`API operation 'create' is not allowed on object 'task'`). The
 * person reads instead, in their language, which kind of change could not be
 * made to which object and that the app does not allow it, followed by any
 * sentence the app marked for them ({@link declaredUserMessage}). This is the
 * one reader every write surface shares, so the wording cannot drift between
 * them.
 *
 * The object is the one the refusal names (`details.object`, the flat body
 * the client parks there, else the error's own `object`), else the one the
 * surface wrote; it is shown through `input.label`. The code is read from the
 * same pair {@link isPermissionError} reads (`code`, then `details.code`). Ask
 * it before {@link extractWriteErrorMessage}, which would show the English.
 */
export function apiMethodRefusalMessage(
  err: unknown,
  t: TranslateFn,
  input: ApiMethodRefusalInput,
): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { details?: unknown; object?: unknown };
  if (!errorCodeIs(err, OBJECT_API_METHOD_NOT_ALLOWED) && !errorCodeIs(e.details, OBJECT_API_METHOD_NOT_ALLOWED)) {
    return null;
  }
  const details = e.details && typeof e.details === 'object' ? (e.details as { object?: unknown }) : undefined;
  const name = firstString(details?.object, e.object) ?? input.object;
  const object = input.label ? input.label(name) : name;
  const sentence = t(API_METHOD_REFUSAL_KEYS[input.change], {
    object,
    defaultValue: API_METHOD_REFUSAL_DEFAULTS[input.change],
  });
  const hint = declaredUserMessage(err);
  return hint ? `${sentence} ${hint}` : sentence;
}

/** The ADR-0112 code a write answers (409) when a unique index refuses it. */
const UNIQUE_VIOLATION = 'UNIQUE_VIOLATION';

/** One field the server rejected, normalised for `form.setError`. */
export interface WriteFieldError {
  /** Field name, matching the form control's `name`. */
  field: string;
  /** Human-readable reason, already localized by the server when it can be. */
  message: string;
}

/**
 * Per-field errors from a rejected write, or `null` when the failure was not
 * field-scoped.
 *
 * The server has always sent these. `@objectstack/objectql`'s validators throw
 * `{ code: 'VALIDATION_FAILED', fields: [{ field, code, message }] }`, and both
 * the REST layer and the runtime dispatcher serve that as a 400 with `fields[]`
 * intact. What was missing was the last hop: every form caught the rejection,
 * showed one generic toast, and dropped `fields[]` on the floor — so a user told
 * "Validation failed" had to guess WHICH input was wrong, on a surface that
 * already knows how to mark it.
 *
 * Reads three shapes, because the error can arrive from either side of the
 * adapter boundary:
 *   - `validationErrors` — a `ValidationError` from `@object-ui/data-objectstack`;
 *   - `details.fields` — the raw `@objectstack/client` error, whose `details`
 *     falls back to the whole response body;
 *   - `fields` — a hand-rolled error of the same shape (the server duck-types
 *     these identically, so we do too).
 *
 * Entries without a usable `field` are dropped rather than guessed at: a wrong
 * mark on an innocent input is worse than the generic toast we already show.
 *
 * One refusal is field-scoped without a list: a `409 UNIQUE_VIOLATION` names
 * the ONE field whose unique index refused the write, on a single string
 * `field` (`details.field` on the raw client error, `field` on a hand-rolled
 * one), with the server's end-user sentence on `error`. It becomes a single
 * entry carrying that sentence. The server omits `field` whenever it cannot
 * tell which column collided (an index name, a composite key), and the same
 * rule holds here: no `field`, no entry, and the caller keeps its banner.
 */
export function extractFieldErrors(err: unknown): WriteFieldError[] | null {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return null;

  const raw = fieldEntries(e);
  if (!raw) {
    if (!errorCodeIs(e, UNIQUE_VIOLATION) && !errorCodeIs(e.details, UNIQUE_VIOLATION)) return null;
    const field = firstString(e.details?.field, e.field);
    return field ? [{ field, message: extractWriteErrorMessage(err) ?? '' }] : null;
  }

  const out: WriteFieldError[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const field = firstString(rec.field, rec.name, rec.path);
    if (!field) continue;
    // `code` is the machine enum (`required`, `invalid_option`, …). It is a
    // last resort only: the server builds `message` to be shown verbatim, and
    // an untranslated enum in the UI reads as a bug.
    const message = firstString(rec.message, rec.error, rec.code) ?? '';
    out.push({ field, message });
  }
  return out.length > 0 ? out : null;
}

/**
 * The `fields[]` list of a rejected write, from whichever side of the adapter
 * boundary it arrives on — the three shapes {@link extractFieldErrors} reads.
 */
function fieldEntries(e: Record<string, any>): unknown[] | null {
  return (
    (Array.isArray(e.validationErrors) && e.validationErrors) ||
    (Array.isArray(e.details?.fields) && e.details.fields) ||
    (Array.isArray(e.fields) && e.fields) ||
    null
  );
}

/**
 * The form-level lines of a rejected write: one per `fields[]` entry the
 * caller could NOT show under an input, in the order the server sent them.
 *
 * The server keeps one entry per failed rule — located on the field the rule
 * names, else on `_record` — and only its top-level `message` joins them with
 * `; `. A banner that shows that joined text reads two broken rules as one
 * run-on sentence, and repeats whatever is already written under an input. So
 * a caller marks what it can (`extractFieldErrors` → its inputs) and says the
 * rest here, one line per entry.
 *
 * `isShownInline` answers, per entry's field, whether the caller drew that
 * entry's message under a visible input. An entry with no usable field is
 * never shown inline.
 *
 * Answers `null` — the caller keeps the envelope's top-level message — when
 * the refusal carries no entry list, or when an entry it would have to say
 * carries no human-readable `message`: the server builds the top-level text
 * for such an entry, and an untranslated enum on its own line reads as a bug.
 * Answers `[]` when every entry is shown inline.
 */
export function unmarkedRefusalLines(
  err: unknown,
  isShownInline: (field: string) => boolean,
): string[] | null {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return null;
  const raw = fieldEntries(e);
  if (!raw) return null;

  const lines: string[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const field = firstString(rec.field, rec.name, rec.path);
    if (field && isShownInline(field)) continue;
    const message = firstString(rec.message, rec.error);
    if (!message) return null;
    lines.push(message);
  }
  return lines;
}

/**
 * True when a failed write was rejected for authorization reasons (HTTP 403 /
 * `PERMISSION_DENIED` / `FORBIDDEN` / a row-level-security denial). Lets a
 * caller show a friendly "you don't have permission" toast rather than dumping
 * the raw server text.
 *
 * A delegated-admin scope refusal is a 403 too, so this answers true for it:
 * a caller that shows that refusal's reason asks
 * {@link delegationScopeMessage} first.
 *
 * The text match below is the last resort for a refusal its producer did not
 * classify. A refusal that names BOTH a client-error status other than 401 and
 * 403 AND a machine code has been classified by its producer, and that code
 * decides: it is not a denial, whatever its sentence says. A file-field
 * `400 ERR_FILE_CONSTRAINT` reads "File type 'text/plain' is not permitted by
 * the accept list declared for 'invoice_file' …", and matching "not permitted"
 * in it told the submitter they lacked permission when the file type was the
 * problem. Every denial the server answers is a `403` (or carries
 * `PERMISSION_DENIED` / `FORBIDDEN`), which the two reads above it already
 * answer true for, so a real denial still reads as one (ruling B′ on
 * objectstack#24914). A refusal with no code, a 401 or a 5xx keeps the text
 * match as before.
 */
export function isPermissionError(err: unknown): boolean {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return false;
  const status = e.httpStatus ?? e.status ?? e.statusCode;
  if (status === 403) return true;
  const code = firstString(e.code, e.details?.code) ?? '';
  if (code === 'PERMISSION_DENIED' || code === 'FORBIDDEN') return true;
  if (code && typeof status === 'number' && status >= 400 && status < 500 && status !== 401) {
    return false;
  }
  const text = `${typeof e.message === 'string' ? e.message : ''} ${
    e.details?.error ?? e.error ?? ''
  }`;
  return /row-level security|access denied|permission denied|not permitted/i.test(
    text,
  );
}

/** 400-class error codes the data API returns for a request it will never accept. */
const REJECTED_REQUEST_CODES = new Set([
  'INVALID_FILTER',
  'UNSUPPORTED_QUERY_PARAM',
  'INVALID_QUERY',
]);

/** What {@link classifyLoadError} answers. */
export type LoadErrorKind = 'api-disabled' | 'forbidden' | 'unauthorized' | 'rejected' | 'network';

/**
 * Classify a failed data FETCH (as opposed to a failed write, above) by HTTP
 * status / error code, so an error panel can say what actually happened. A
 * 403 rendered as "check your connection" is indistinguishable from a real
 * outage — users were told to debug their network when the server had
 * (correctly) denied them access.
 *
 * Originally `ListView`'s module-local `classifyLoadError`
 * (`packages/plugin-list/src/ListView.tsx`); lifted here (objectui#4693) so
 * `RecordAttachmentsPanel` can reuse the same "is this retry-invariant"
 * verdict for the `sys_attachment` list read instead of re-deriving it. Both
 * `@object-ui/plugin-list` and `@object-ui/app-shell` already depend on this
 * package, so the lift adds no new dependency edge to either.
 *
 * Purely a classifier — it returns a KIND, never rendered text. Each caller
 * owns its own copy for what a kind means on its surface (`ListView` shows a
 * title + message per kind and a Retry for every kind but `api-disabled`;
 * `RecordAttachmentsPanel` only distinguishes `api-disabled` from everything
 * else, folding `forbidden`/`unauthorized`/`rejected`/`network` into its own
 * coarser `denied`/`unavailable` split via {@link isPermissionError}) — so
 * lifting this function does not couple the two surfaces' i18n or copy.
 */
export function classifyLoadError(err: unknown): LoadErrorKind {
  const e = err as any;
  // The ObjectStack client decorates errors with `httpStatus`; raw fetch
  // wrappers surface `status` / `statusCode`; some adapters only embed the
  // status in the message ("HTTP 403 Forbidden — …").
  let status = [e?.httpStatus, e?.status, e?.statusCode]
    .find((s: unknown): s is number => typeof s === 'number');
  if (status === undefined) {
    const m = /HTTP (\d{3})\b/.exec(String(e?.message ?? ''));
    if (m) status = Number(m[1]);
  }
  const code = typeof e?.code === 'string' ? e.code.toUpperCase() : '';
  // The object's `enable` block withholds this operation — checked FIRST, on
  // the CODE alone (delegated to the shared `@object-ui/core` predicate, which
  // `@object-ui/data-objectstack` re-exports, so the two cannot drift on which
  // codes count). Status cannot carry this verdict: the denial is a 404, the
  // same status a missing collection and a missing record answer with, and its
  // 405 sibling is the same status any other method rejection uses. Unlike
  // every kind below it this one is not about the request, the session or the
  // network — it is a permanent property of the object, identical for every
  // persona and every retry (objectui#4408).
  if (isApiAccessDeniedError(err)) return 'api-disabled';
  if (status === 403 || code === 'PERMISSION_DENIED' || code === 'FORBIDDEN') return 'forbidden';
  if (status === 401 || code === 'UNAUTHORIZED' || code === 'UNAUTHENTICATED') return 'unauthorized';
  // The server understood the request and refused it as malformed. Retrying
  // sends the identical bad request, so "check your connection and try again"
  // is the same wrong advice this function exists to stop giving — one status
  // code over. The server now rejects a `$filter` that is not a filter AST
  // (objectstack#4121) and an unsupported `$`-parameter, both as 400.
  if (status === 400 || REJECTED_REQUEST_CODES.has(code)) return 'rejected';
  return 'network';
}

/** What {@link answeredLoadFailure} answers: the server's own words for a failed read. */
export interface AnsweredLoadFailure {
  /** The machine code the server named (`OBJECT_NOT_FOUND`), or `null` when it named none. */
  code: string | null;
  /** The server's sentence, cleaned as {@link extractWriteErrorMessage} cleans it. */
  message: string;
}

/**
 * The server's code and sentence for a failed data READ, or `null` when no
 * server answered (objectstack#29704).
 *
 * {@link classifyLoadError} folds every failure it has no special verdict for
 * into `'network'`, so a 404 `OBJECT_NOT_FOUND` or a 500 the server explained
 * in words used to be shown as "check your connection and try again" — advice
 * about a request that had, in fact, been answered. This is the one rule the
 * list page, the record page, the app page and the related list share for
 * telling the two apart:
 *
 *  - **Answered** = the error carries a numeric `httpStatus` / `status` /
 *    `statusCode`, or its message carries `HTTP <three digits>` — the same
 *    status read {@link classifyLoadError} makes. A request that got no answer
 *    (a dropped connection, a CORS failure) carries neither, and its message is
 *    the browser's prose, not the server's, so it answers `null` and the caller
 *    keeps its network sentence.
 *  - **Sentence** from {@link extractWriteErrorMessage} (structured body first,
 *    then the message, with machine prefixes stripped; a wrapped `{ error: {
 *    code, message } }` body under `details` first); **code** from the
 *    error's `code`, else the body's (`details.code`).
 *
 * One answered failure reads as unanswered: "the environment is still
 * starting, nothing was executed" (`isNotExecutedAnswer`, objectstack#43217).
 * It reaches a view only once the adapter has sent the read again for its whole
 * budget, and the console's connection banner then says so once for every view,
 * with the code behind its details. Each view keeps its own sentence.
 *
 * It returns text, never a verdict: callers still decide by kind which
 * surfaces may show it (a refused read keeps its fixed no-access sentence).
 */
export function answeredLoadFailure(err: unknown): AnsweredLoadFailure | null {
  if (!err || typeof err !== 'object' || isNotExecutedAnswer(err)) return null;
  const e = err as Record<string, any>;
  const numeric = [e.httpStatus, e.status, e.statusCode].some((s) => typeof s === 'number');
  const answered = numeric || /HTTP \d{3}\b/.test(String(e.message ?? ''));
  if (!answered) return null;
  // The wrapped envelope (`{ error: { code, message } }`) when a transport
  // parked the whole body under `details` without lifting it.
  const envelope =
    e.details?.error && typeof e.details.error === 'object' ? (e.details.error as Record<string, unknown>) : null;
  const message =
    (typeof envelope?.message === 'string' ? extractWriteErrorMessage(envelope.message) : null)
    ?? extractWriteErrorMessage(err);
  if (!message) return null;
  const code = firstString(e.code, envelope?.code, e.details?.code);
  return { code: code ? code.trim() : null, message };
}
