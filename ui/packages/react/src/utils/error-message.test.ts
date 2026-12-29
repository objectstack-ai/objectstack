/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect } from 'vitest';

import { ApiErrorSchema } from '@objectstack/spec/api';

import { extractFieldErrors, classifyLoadError, answeredLoadFailure, declaredUserMessage, delegationScopeMessage, isPermissionError } from './error-message';

describe('extractFieldErrors', () => {
  // The wire shape the server actually sends: `@objectstack/rest` serves a
  // thrown `VALIDATION_FAILED` as 400 with `fields[]` passed through verbatim,
  // and `@objectstack/client` puts the whole body on `error.details` (the
  // envelope has no `details` key of its own, so the fallback applies).
  const serverEnvelope = {
    error: 'Name is required; Stage is not a valid option',
    code: 'VALIDATION_FAILED',
    fields: [
      { field: 'name', code: 'required', message: 'Name is required' },
      { field: 'stage', code: 'invalid_option', message: 'Stage is not a valid option', options: ['won', 'lost'] },
    ],
    object: 'crm_opportunity',
  };

  it('reads the raw client error, whose details carry the response body', () => {
    const err = Object.assign(new Error(serverEnvelope.error), {
      code: 'VALIDATION_FAILED',
      httpStatus: 400,
      details: serverEnvelope,
    });
    expect(extractFieldErrors(err)).toEqual([
      { field: 'name', message: 'Name is required' },
      { field: 'stage', message: 'Stage is not a valid option' },
    ]);
  });

  it('reads a normalised ValidationError from the ObjectStack adapter', () => {
    const err = Object.assign(new Error('Name is required'), {
      name: 'ValidationError',
      validationErrors: [{ field: 'name', message: 'Name is required' }],
    });
    expect(extractFieldErrors(err)).toEqual([{ field: 'name', message: 'Name is required' }]);
  });

  it('reads a hand-rolled error carrying `fields` directly', () => {
    // The server duck-types these identically (a hook may throw the shape
    // without going through objectql's class), so the client does too.
    const err = Object.assign(new Error('nope'), {
      fields: [{ field: 'amount', message: 'Amount must be positive' }],
    });
    expect(extractFieldErrors(err)).toEqual([{ field: 'amount', message: 'Amount must be positive' }]);
  });

  it('falls back to the machine code when an entry carries no message', () => {
    const err = { details: { fields: [{ field: 'name', code: 'required' }] } };
    expect(extractFieldErrors(err)).toEqual([{ field: 'name', message: 'required' }]);
  });

  it('drops entries with no field rather than guessing which input to mark', () => {
    const err = {
      details: { fields: [{ message: 'something is wrong' }, { field: 'name', message: 'Name is required' }] },
    };
    // Marking an innocent input is worse than the generic toast we already show.
    expect(extractFieldErrors(err)).toEqual([{ field: 'name', message: 'Name is required' }]);
  });

  it('returns null when the failure is not field-scoped', () => {
    const forbidden = Object.assign(new Error('insufficient privileges'), {
      code: 'FORBIDDEN',
      httpStatus: 403,
      details: { error: 'insufficient privileges', code: 'FORBIDDEN' },
    });
    expect(extractFieldErrors(forbidden)).toBeNull();
  });

  it('returns null for an empty fields array — a 400 with nothing to attribute', () => {
    expect(extractFieldErrors({ code: 'VALIDATION_FAILED', details: { fields: [] } })).toBeNull();
  });

  it('returns null for junk input', () => {
    expect(extractFieldErrors(null)).toBeNull();
    expect(extractFieldErrors(undefined)).toBeNull();
    expect(extractFieldErrors('a string')).toBeNull();
    expect(extractFieldErrors(new Error('plain'))).toBeNull();
  });

  // A unique-index refusal names ONE field on a single string `field`, not a
  // list: `@objectstack/rest` answers 409 `{ error, code: 'UNIQUE_VIOLATION',
  // developerMessage, field, object }`, and `@objectstack/client` puts that flat
  // body on `error.details`.
  function uniqueViolation(field?: string) {
    const error = field ? 'A record with this SKU already exists' : 'A record with this value already exists';
    return Object.assign(new Error(error), {
      code: 'UNIQUE_VIOLATION',
      httpStatus: 409,
      details: {
        error,
        code: 'UNIQUE_VIOLATION',
        developerMessage: 'Duplicate value for sku on product',
        ...(field ? { field } : {}),
        object: 'product',
      },
    });
  }

  it("marks the field a UNIQUE_VIOLATION names, with the server's sentence", () => {
    const err = uniqueViolation('sku');
    expect(err.code).toBe('UNIQUE_VIOLATION');
    expect(err.httpStatus).toBe(409);
    expect(extractFieldErrors(err)).toEqual([
      { field: 'sku', message: 'A record with this SKU already exists' },
    ]);
  });

  it('reads a hand-rolled UNIQUE_VIOLATION carrying `field` directly', () => {
    const err = { code: 'UNIQUE_VIOLATION', field: 'name', error: 'A record with this Name already exists' };
    expect(extractFieldErrors(err)).toEqual([
      { field: 'name', message: 'A record with this Name already exists' },
    ]);
  });

  it('returns null for a UNIQUE_VIOLATION without `field` — the server could not tell which column', () => {
    const err = uniqueViolation();
    expect(err.code).toBe('UNIQUE_VIOLATION');
    expect(err.httpStatus).toBe(409);
    expect(extractFieldErrors(err)).toBeNull();
  });

  it('reads a single `field` only on a UNIQUE_VIOLATION', () => {
    // `INVALID_FIELD` also carries `field`, but it names a field the request
    // referenced that does not exist — there is no input to mark.
    const invalid = { code: 'INVALID_FIELD', httpStatus: 400, details: { code: 'INVALID_FIELD', field: 'skuu' } };
    expect(extractFieldErrors(invalid)).toBeNull();
  });
});

/**
 * `classifyLoadError` — lifted from `ListView`'s module scope (objectui#4693)
 * so `RecordAttachmentsPanel` can reuse the same "is this retry-invariant"
 * verdict. This is the unit-level pin at the shared home; `ListView` and
 * `RecordAttachmentsPanel` each pin their own consumption of it end-to-end in
 * their own test suites (`ListView.loadErrorKind.test.tsx`,
 * `RecordAttachmentsPanel.test.tsx`).
 */
describe('classifyLoadError', () => {
  it('classifies the enable-block denials as api-disabled, on the code alone', () => {
    expect(
      classifyLoadError(
        Object.assign(new Error('disabled'), { httpStatus: 404, code: 'OBJECT_API_DISABLED' }),
      ),
    ).toBe('api-disabled');
    expect(
      classifyLoadError(
        Object.assign(new Error('not allowed'), {
          httpStatus: 405,
          code: 'OBJECT_API_METHOD_NOT_ALLOWED',
        }),
      ),
    ).toBe('api-disabled');
    // No numeric status at all — the code alone must carry the verdict.
    expect(classifyLoadError(Object.assign(new Error('x'), { code: 'OBJECT_API_DISABLED' }))).toBe(
      'api-disabled',
    );
  });

  it('classifies 403 / PERMISSION_DENIED / FORBIDDEN as forbidden', () => {
    expect(classifyLoadError(Object.assign(new Error('x'), { httpStatus: 403 }))).toBe('forbidden');
    expect(classifyLoadError(Object.assign(new Error('x'), { code: 'PERMISSION_DENIED' }))).toBe(
      'forbidden',
    );
    expect(classifyLoadError(Object.assign(new Error('x'), { code: 'FORBIDDEN' }))).toBe('forbidden');
  });

  it('classifies 401 / UNAUTHORIZED / UNAUTHENTICATED as unauthorized', () => {
    expect(classifyLoadError(Object.assign(new Error('x'), { httpStatus: 401 }))).toBe(
      'unauthorized',
    );
    expect(classifyLoadError(Object.assign(new Error('x'), { code: 'UNAUTHENTICATED' }))).toBe(
      'unauthorized',
    );
  });

  it('classifies 400 and the known malformed-request codes as rejected', () => {
    expect(classifyLoadError(Object.assign(new Error('x'), { httpStatus: 400 }))).toBe('rejected');
    expect(classifyLoadError(Object.assign(new Error('x'), { code: 'INVALID_FILTER' }))).toBe(
      'rejected',
    );
    expect(
      classifyLoadError(Object.assign(new Error('x'), { code: 'UNSUPPORTED_QUERY_PARAM' })),
    ).toBe('rejected');
  });

  it('falls back to network for a bare failure or an unrecognized 404', () => {
    expect(classifyLoadError(new TypeError('Failed to fetch'))).toBe('network');
    // A bare 404 (missing record / unprovisioned collection) is NOT an
    // enable-block denial — status alone must never reach `api-disabled`.
    expect(classifyLoadError(Object.assign(new Error('x'), { httpStatus: 404 }))).toBe('network');
  });

  it('reads a status embedded in the message text ("HTTP 403 …")', () => {
    expect(classifyLoadError(new Error('ApiDataSource: HTTP 403 Forbidden — {}'))).toBe(
      'forbidden',
    );
  });

  it('prefers 403/401 over the 400 branch', () => {
    expect(
      classifyLoadError(Object.assign(new Error('x'), { httpStatus: 403, code: 'INVALID_FILTER' })),
    ).toBe('forbidden');
  });
});

/**
 * `declaredUserMessage` — the producer-side user-facing marking
 * (objectstack#9934, maintainer ruling 2026-08-19 on objectui#5210).
 *
 * The whole value of the channel is that it CANNOT be satisfied by accident:
 * objectstack#3821's generic substitution stays in force for every refusal the
 * author did not opt in, so the "unmarked" cases below are not padding — they
 * are the control that stops this fix from becoming the leak #3821 removed.
 */
describe('declaredUserMessage', () => {
  it('reads the marking off the error, verbatim', () => {
    const err = Object.assign(new Error('FORBIDDEN: insufficient privileges to update showcase_private_note pi-TgoJ4_DM55Fqz'), {
      code: 'FORBIDDEN',
      httpStatus: 403,
      userMessage: '该记录需要财务审批,请联系你的主管。',
    });
    expect(declaredUserMessage(err)).toBe('该记录需要财务审批,请联系你的主管。');
  });

  it('reads it from `details` — where the adapter parks the whole response body', () => {
    // `@objectstack/client` sets `details` to the body's `details`, falling
    // back to the WHOLE body; the same pair `isPermissionError` reads `code`
    // from. Still the declared key — nothing unmarked can arrive this way.
    expect(declaredUserMessage({ httpStatus: 403, details: { userMessage: 'Ask the records owner.' } }))
      .toBe('Ask the records owner.');
  });

  it('prefers the error-level marking over the one in `details`', () => {
    expect(declaredUserMessage({ userMessage: 'lifted', details: { userMessage: 'body' } })).toBe('lifted');
  });

  it('returns null for an unmarked refusal — #3821 keeps the surface', () => {
    expect(declaredUserMessage(Object.assign(new Error('FORBIDDEN: insufficient privileges'), {
      code: 'FORBIDDEN',
      httpStatus: 403,
    }))).toBeNull();
  });

  it('never promotes `message` into the marked channel', () => {
    // The mark and the marked text are ONE value. A boundary that rewraps or
    // substitutes `message` therefore cannot leak platform prose in here.
    expect(declaredUserMessage({ message: 'PERMISSION_DENIED: row-level security' })).toBeNull();
  });

  it('treats a blank or non-string marking as absent', () => {
    expect(declaredUserMessage({ userMessage: '   ' })).toBeNull();
    expect(declaredUserMessage({ userMessage: '' })).toBeNull();
    expect(declaredUserMessage({ userMessage: 42 })).toBeNull();
    expect(declaredUserMessage({ userMessage: { text: 'nope' } })).toBeNull();
  });

  it('does not scrape a marking out of the ApiDataSource message tail', () => {
    // A transport that flattens the envelope into prose should carry the field
    // instead; guessing one out of a string is the consumer-side heuristic the
    // ruling rejected.
    expect(declaredUserMessage(new Error(
      'ApiDataSource: HTTP 403 Forbidden — {"error":"denied","userMessage":"Ask finance"}',
    ))).toBeNull();
  });

  it('returns null for junk input', () => {
    expect(declaredUserMessage(null)).toBeNull();
    expect(declaredUserMessage(undefined)).toBeNull();
    expect(declaredUserMessage('a string')).toBeNull();
    expect(declaredUserMessage(403)).toBeNull();
  });

  /**
   * The key name is NOT hand-typed against a remembered contract: the reader is
   * typed through `Pick<ApiError, 'userMessage'>` at compile time, and this pins
   * the same name at RUNTIME against the installed spec's own declaration — a
   * type-only check is satisfied by a stale `.d.ts`, this one is not.
   */
  it('keys off the field the installed @objectstack/spec actually declares', () => {
    const shape = (ApiErrorSchema as unknown as { shape: Record<string, unknown> }).shape;
    expect(Object.keys(shape)).toContain('userMessage');
    // And the marking is what the spec says it is: an OPTIONAL string, so
    // absence is the default and presence is the opt-in.
    const parsedMarked = ApiErrorSchema.parse({ code: 'FORBIDDEN', message: 'denied', userMessage: 'Ask finance' });
    expect(declaredUserMessage(parsedMarked)).toBe('Ask finance');
    const parsedUnmarked = ApiErrorSchema.parse({ code: 'FORBIDDEN', message: 'denied' });
    expect(declaredUserMessage(parsedUnmarked)).toBeNull();
  });
});

// objectstack#26059 Q3: the one denial whose server reason a surface shows.
describe('delegationScopeMessage', () => {
  const REASON =
    "Outside your delegated scope: delegated 'update' on sys_user_permission_set rejected — permission set 'finance_admin' is not in the scope's allowlist (scope from 'regional_admin').";

  it("answers the server's reason, without the machine prefix, for a 403 DELEGATION_SCOPE_VIOLATION", () => {
    const err = Object.assign(new Error(`[Security] ${REASON}`), {
      code: 'DELEGATION_SCOPE_VIOLATION',
      httpStatus: 403,
    });
    expect(delegationScopeMessage(err)).toBe(REASON);
    // The reason it must be asked first: the permission predicate claims it too.
    expect(isPermissionError(err)).toBe(true);
  });

  it('reads the code from `details` too, the pair isPermissionError reads', () => {
    const err = Object.assign(new Error(`[Security] ${REASON}`), {
      httpStatus: 403,
      details: { code: 'DELEGATION_SCOPE_VIOLATION' },
    });
    expect(delegationScopeMessage(err)).toBe(REASON);
  });

  it('CONTROL: every other denial answers null, so its text stays withheld', () => {
    const denied = (code: string | undefined) =>
      Object.assign(new Error("[Security] Access denied: delegated 'update' on sys_user_position rejected — no scope."), {
        code,
        httpStatus: 403,
      });
    expect(delegationScopeMessage(denied('PERMISSION_DENIED'))).toBeNull();
    expect(delegationScopeMessage(denied('FORBIDDEN'))).toBeNull();
    expect(delegationScopeMessage(denied(undefined))).toBeNull();
    expect(delegationScopeMessage(new Error('row-level security policy violation'))).toBeNull();
    expect(delegationScopeMessage(null)).toBeNull();
  });

  it('answers null for a scope refusal with no usable text, so the caller still says something', () => {
    expect(delegationScopeMessage({ code: 'DELEGATION_SCOPE_VIOLATION', httpStatus: 403, message: '' })).toBeNull();
  });
});

/**
 * objectstack#29704 — the one rule the list page, the record page, the app page
 * and the related list share for "did a server answer this failed read?".
 */
describe('answeredLoadFailure', () => {
  it("answers a 404 OBJECT_NOT_FOUND's code and sentence (the adapter's raw read shape)", () => {
    const err = Object.assign(new Error("Object 'qazh_q_zh' is not registered"), {
      status: 404,
      code: 'OBJECT_NOT_FOUND',
    });
    expect(answeredLoadFailure(err)).toEqual({
      code: 'OBJECT_NOT_FOUND',
      message: "Object 'qazh_q_zh' is not registered",
    });
  });

  it('reads the body the client parks under `details`: {error:{code,message}} lifted to code + sentence', () => {
    const err = Object.assign(new Error('Request failed'), {
      httpStatus: 500,
      details: { code: 'INTERNAL_ERROR', message: 'The database is restarting' },
    });
    expect(answeredLoadFailure(err)).toEqual({ code: 'INTERNAL_ERROR', message: 'The database is restarting' });
  });

  it('reads a wrapped {error:{code,message}} body a transport parked under `details` unlifted', () => {
    const err = Object.assign(new Error('Request failed with status 404'), {
      status: 404,
      details: { success: false, error: { code: 'OBJECT_NOT_FOUND', message: "Object 'qazh_q_zh' is not registered" } },
    });
    expect(answeredLoadFailure(err)).toEqual({
      code: 'OBJECT_NOT_FOUND',
      message: "Object 'qazh_q_zh' is not registered",
    });
  });

  it('counts `HTTP <status>` in the message as answered and reads the JSON tail', () => {
    const err = new Error('ApiDataSource: HTTP 500 Internal Server Error — {"error":"The database is restarting"}');
    expect(answeredLoadFailure(err)).toEqual({ code: null, message: 'The database is restarting' });
  });

  it('CONTROL: a request that got no answer answers null, whatever its message says', () => {
    expect(answeredLoadFailure(new TypeError('Failed to fetch'))).toBeNull();
    expect(answeredLoadFailure(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))).toBeNull();
  });

  it('CONTROL: junk input answers null', () => {
    for (const junk of [null, undefined, 'HTTP 500', 42]) expect(answeredLoadFailure(junk)).toBeNull();
  });

  it('CONTROL: it is not a classifier — the kind of an answered 404 is still `network`', () => {
    const err = Object.assign(new Error('missing'), { status: 404, code: 'OBJECT_NOT_FOUND' });
    expect(classifyLoadError(err)).toBe('network');
  });
});

/**
 * objectstack#32684 — a coded client refusal that is not a denial no longer
 * reads as one because its sentence says "not permitted".
 */
describe('isPermissionError — a coded non-denial refusal', () => {
  /** The server's answer for a file outside a field's `accept`, as the client attaches it. */
  const FILE_CONSTRAINT = {
    error:
      "File type 'text/plain' is not permitted by the accept list declared for 'invoice_file' (.pdf, .ofd, .png, .jpg, .jpeg)",
    code: 'ERR_FILE_CONSTRAINT',
  };
  const clientError = (status: number, body: Record<string, unknown>) =>
    Object.assign(new Error(String(body.error)), { httpStatus: status, code: body.code, details: body });

  it('a 400 ERR_FILE_CONSTRAINT is not a denial', () => {
    expect(isPermissionError(clientError(400, FILE_CONSTRAINT))).toBe(false);
  });

  it('reads the code from `details` and the status from `status` too', () => {
    expect(isPermissionError({ status: 400, message: FILE_CONSTRAINT.error, details: FILE_CONSTRAINT })).toBe(false);
    expect(isPermissionError({ statusCode: 422, message: 'Install mode not permitted', code: 'INSTALL_MODE_NOT_PERMITTED' }))
      .toBe(false);
  });

  it('CONTROL: a 403 or a denial code is a denial whatever else it carries', () => {
    expect(isPermissionError(clientError(403, { ...FILE_CONSTRAINT, code: 'PERMISSION_DENIED' }))).toBe(true);
    expect(isPermissionError(clientError(403, FILE_CONSTRAINT))).toBe(true);
    expect(isPermissionError(clientError(400, { error: 'Nope', code: 'PERMISSION_DENIED' }))).toBe(true);
    expect(isPermissionError(clientError(400, { error: 'Nope', code: 'FORBIDDEN' }))).toBe(true);
  });

  it('CONTROL: a refusal its producer did not classify keeps the text match', () => {
    // No code: the sentence is all there is.
    expect(isPermissionError({ httpStatus: 400, message: 'permission denied for table invoices' })).toBe(true);
    expect(isPermissionError({ httpStatus: 400, message: 'Writing this field is not permitted' })).toBe(true);
    // No status.
    expect(isPermissionError({ code: 'ERR_FILE_CONSTRAINT', message: FILE_CONSTRAINT.error })).toBe(true);
    expect(isPermissionError(new Error('row-level security policy violation'))).toBe(true);
    // A 401 and a 5xx are not classified by this rule.
    expect(isPermissionError({ httpStatus: 401, code: 'UNAUTHORIZED', message: 'Access denied' })).toBe(true);
    expect(isPermissionError({ httpStatus: 500, code: 'INTERNAL_ERROR', message: 'permission denied' })).toBe(true);
  });

  it('CONTROL: a coded 400 with no denial text was never a denial', () => {
    expect(isPermissionError(clientError(400, { error: 'Validation failed', code: 'VALIDATION_FAILED' }))).toBe(false);
  });
});
