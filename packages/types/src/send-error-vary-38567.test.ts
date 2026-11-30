// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38567] `sendError`'s envelope write says `Vary: Accept-Language` when the
 * body it writes carries a `userMessage` (`answerVariesByLanguage`), so every
 * door that re-sends a classified answer through it is covered at once.
 */

import { describe, it, expect } from 'vitest';
import { sendError } from './response-envelope.js';
import { LOCALIZED_ANSWER_VARY } from './localized-answer-vary.js';

function res(withHeader = true) {
  const r: any = { headers: [] as unknown[] };
  if (withHeader) r.header = (name: string, value: string | string[]) => { r.headers.push([name, value]); return r; };
  r.status = (code: number) => { r.statusCode = code; return r; };
  r.json = (body: unknown) => { r.body = body; return r; };
  return r;
}

describe('[#38567] sendError and Vary: Accept-Language', () => {
  it('a userMessage on the body appends Vary: Accept-Language', () => {
    const r = res();
    sendError(r, 404, 'RECORD_NOT_FOUND', 'Record not found', { userMessage: 'Enregistrement introuvable.' });
    expect(r.statusCode).toBe(404);
    expect(r.body).toEqual({ success: false, error: { code: 'RECORD_NOT_FOUND', message: 'Record not found', userMessage: 'Enregistrement introuvable.' } });
    expect(r.headers).toEqual([['Vary', [LOCALIZED_ANSWER_VARY]]]);
  });

  it('CONTROL: no userMessage, no header', () => {
    const r = res();
    sendError(r, 404, 'RECORD_NOT_FOUND', 'Record not found');
    expect(r.headers).toEqual([]);
  });

  it('a capturing sink with no header() still gets the body', () => {
    const r = res(false);
    sendError(r, 400, 'VALIDATION_ERROR', 'Bad', { userMessage: 'Mauvais.' });
    expect(r.statusCode).toBe(400);
    expect(r.body.error.userMessage).toBe('Mauvais.');
  });
});
