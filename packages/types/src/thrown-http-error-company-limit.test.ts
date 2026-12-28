// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D9] Every door answers a refused company with the numbers beside
 * the sentence, in `details`.
 */

import { describe, expect, it } from 'vitest';
import { mapDataError } from './data-error-classification.js';
import { resolveThrownHttpError } from './thrown-http-error.js';

const thrown = (refusal?: unknown, code = 'COMPANY_LIMIT_REACHED') =>
  Object.assign(new Error('one company'), { code, status: 403, ...(refusal ? { refusal } : {}) });
/** `details` at the two resolvers every door answers from. */
const detailsOf = (error: unknown) => [mapDataError(error, 'sys_business_unit').body.details, resolveThrownHttpError(error).details];

const LIMIT = { reason: 'company_limit', allowed: 1, current: 3 };
const ENDED = { reason: 'license_ended', allowed: 1, current: 3 };
const UNCONFIRMED = { reason: 'license_unconfirmed', current: 1 };

describe('a company that was not added', () => {
  it('carries how many are allowed and how many there are, or that nobody could say', () => {
    expect(detailsOf(thrown(LIMIT))).toEqual([LIMIT, LIMIT]);
    expect(detailsOf(thrown(ENDED))).toEqual([ENDED, ENDED]);
    expect(detailsOf(thrown(UNCONFIRMED))).toEqual([UNCONFIRMED, UNCONFIRMED]);
    expect(mapDataError(thrown(LIMIT), 'sys_business_unit')).toMatchObject({ status: 403, body: { code: 'COMPANY_LIMIT_REACHED', error: 'one company' } });
  });

  it('carries no other member', () => {
    expect(detailsOf(thrown({ ...LIMIT, companies: ['Acme'] }))).toEqual([LIMIT, LIMIT]);
  });

  it('CONTROL: no refusal, a part of one, an unknown reason and another code carry no details', () => {
    for (const other of [
      thrown(), thrown({ reason: 'company_limit', current: 1 }), thrown({ reason: 'license_unconfirmed' }),
      thrown({ ...LIMIT, reason: 'other' }), thrown(LIMIT, 'PERMISSION_DENIED'),
    ]) expect(detailsOf(other)).toEqual([undefined, undefined]);
  });
});
