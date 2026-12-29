/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, expect, it } from 'vitest';
import { endedApprovalOutcome } from './endedApprovalOutcome.js';

const CLOSED = { status: ['cancelled', 'paid'], approval_status: ['approved', 'rejected'] };

describe('endedApprovalOutcome: what the record header still says of the latest request (objectstack#45520)', () => {
  it.each([
    ['open record, rejected', 'rejected', { status: 'draft' }, CLOSED, 'rejected'],
    ['open record, returned', 'returned', { status: 'draft' }, CLOSED, 'returned'],
    ['cancelled after a rejection', 'rejected', { status: 'cancelled', approval_status: 'rejected' }, CLOSED, null],
    ['cancelled after a return', 'returned', { status: 'cancelled' }, CLOSED, null],
    ['closed by the rejection itself', 'rejected', { status: 'draft', approval_status: 'rejected' }, CLOSED, 'rejected'],
  ])('%s', (_label, request, record, closedStates, expected) => {
    expect(endedApprovalOutcome(request, record, closedStates)).toBe(expected);
  });

  it.each(['pending', 'approved', 'recalled', 'cancelled', null, undefined])('a %s request has no such tag', (status) => {
    expect(endedApprovalOutcome(status, { status: 'draft' }, CLOSED)).toBeNull();
  });

  it.each([
    ['the object declares no closed state', { status: 'cancelled' }, undefined],
    ['the reader is not served the state field', { name: 'March' }, CLOSED],
    ['the record has not been read', null, CLOSED],
    ['a declaration in another shape', { status: 'cancelled' }, ['status']],
    ['a value list in another shape', { status: 'cancelled' }, { status: 'cancelled' }],
  ])('keeps the tag when %s', (_label, record, closedStates) => {
    expect(endedApprovalOutcome('rejected', record, closedStates)).toBe('rejected');
  });
});
