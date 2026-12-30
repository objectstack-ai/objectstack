/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it, vi } from 'vitest';
import { interpretActionResponse } from '../../actions/actionResponse.js';
import { serverFaultMessage } from '../server-fault.js';

/** A `t` with no pack: the English of the key. */
const t = vi.fn((_key: string, options: { defaultValue: string }) => options.defaultValue);
const EN = 'The action did not finish because of an error on the server. Try again. If it keeps happening, contact your administrator.';
const PHRASE = 'Internal server error';

/** The error `@objectstack/client` throws for a refused write: the flat body is under `details`. */
const crash = (error: string = PHRASE, code = 'INTERNAL_ERROR', httpStatus = 500, more: object = {}) =>
  Object.assign(new Error(error), { httpStatus, code, details: { error, code, ...more } });

describe('serverFaultMessage — a write the server crashed on (objectstack#46557)', () => {
  it.each([
    ['the flat data-door error', crash()],
    ['the database phrase', crash('Internal data error', 'DATABASE_ERROR')],
    ['the phrase under another code and status', crash(PHRASE, 'SERVICE_UNAVAILABLE', 503)],
    ['an enveloped body', Object.assign(new Error('HTTP 500'), { status: 500, details: { success: false, error: { code: 'INTERNAL_ERROR', message: PHRASE } } })],
    ['a body at the end of the message', new Error(`HTTP 500 Internal Server Error — {"error":"${PHRASE}","code":"INTERNAL_ERROR"}`)],
  ])('reads %s as the shared sentence', (_name, err) => {
    expect(serverFaultMessage(err, t)).toBe(EN);
    expect(t).toHaveBeenLastCalledWith('actions.serverFault', { defaultValue: EN });
  });

  it.each([
    ['a sentence the server wrote', crash('The nightly import is running; saving is paused until 06:00.')],
    ['a sentence that contains the phrase', crash(`${PHRASE} in the tax service. Save again without the tax code.`)],
    ['a 4xx', crash(PHRASE, 'VALIDATION_FAILED', 400)],
    ['text marked for the person', crash(PHRASE, 'INTERNAL_ERROR', 500, { userMessage: 'Stored, but the invoice was not sent.' })],
    ['a lost connection', new TypeError('Failed to fetch')],
    ['a brace that opens no JSON', new Error('HTTP 500 {oops')],
    ['a string', PHRASE],
    ['nothing', null],
  ])('leaves %s to the caller', (_name, err) => {
    expect(serverFaultMessage(err, t)).toBeNull();
  });

  it.each([
    ['on the error', crash(PHRASE, 'ERR_TRANSACTION_OUTCOME_UNKNOWN')],
    ['in an enveloped body', Object.assign(new Error('HTTP 500'), { status: 500, details: { error: { code: 'ERR_TRANSACTION_OUTCOME_UNKNOWN', message: PHRASE } } })],
    ['at the end of the message', new Error(`HTTP 500 — {"error":"${PHRASE}","code":"ERR_TRANSACTION_OUTCOME_UNKNOWN"}`)],
  ])('a commit whose answer was lost, named %s, says to check first: it may be stored', (_name, err) => {
    expect(serverFaultMessage(err, t)).toMatch(/not known whether this was saved/);
    expect(t).toHaveBeenLastCalledWith('form.saveOutcome.unconfirmedList', expect.anything());
  });

  it('is the sentence a crashed action reads', () => {
    const outcome = interpretActionResponse({ ok: false, status: 500 }, { success: false, error: { code: 'INTERNAL_ERROR', message: PHRASE } }, 'Action');
    expect(outcome).toMatchObject({ error: serverFaultMessage(crash(), t), errorKey: 'actions.serverFault' });
  });
});
