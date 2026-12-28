// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43834] The data door states why the engine refused a condition on a related
 * record's field, in `details`; every other `INVALID_FILTER` answers as before.
 */

import { describe, it, expect } from 'vitest';
import { mapDataError } from './data-error-classification.js';
import { resolveThrownHttpError } from './thrown-http-error.js';

const thrown = (refusal?: unknown, code = 'INVALID_FILTER') =>
    Object.assign(new Error('the filter was NOT applied'), { code, status: 400, ...(refusal ? { refusal } : {}) });
/** `details` at the two resolvers every door answers from. */
const detailsOf = (error: unknown) => [mapDataError(error, 'crm_contact').body.details, resolveThrownHttpError(error).details];

const LIMIT = { reason: 'relation_filter_limit', field: 'account', limit: 1000 };
const DRIVER = { reason: 'relation_filter_unsupported', field: 'account' };

describe('[#43834] a refused condition on a related record\'s field', () => {
    it('is told apart by a reason, beside every member the answer already carried', () => {
        expect(mapDataError(thrown(LIMIT), 'crm_contact')).toEqual({
            status: 400,
            body: { error: 'the filter was NOT applied', code: 'INVALID_FILTER', object: 'crm_contact', details: LIMIT },
        });
        expect(detailsOf(thrown(LIMIT))).toEqual([LIMIT, LIMIT]);
        expect(detailsOf(thrown(DRIVER))).toEqual([DRIVER, DRIVER]);
    });

    it('names no member the producer adds beyond the three (the related object is not the caller\'s to be told)', () => {
        expect(detailsOf(thrown({ ...LIMIT, target: 'crm_account' }))).toEqual([LIMIT, LIMIT]);
        expect(detailsOf(thrown({ ...DRIVER, target: 'crm_account', limit: 5 }))).toEqual([DRIVER, DRIVER]);
    });

    it('CONTROL: no refusal, a part of one, an unknown reason and another code carry no details', () => {
        for (const other of [
            thrown(),
            thrown({ reason: 'relation_filter_limit', field: 'account' }),
            thrown({ reason: 'relation_filter_unsupported' }),
            thrown({ reason: 'other', field: 'account' }),
            thrown(LIMIT, 'INVALID_SORT'),
        ]) expect(detailsOf(other)).toEqual([undefined, undefined]);
    });
});
