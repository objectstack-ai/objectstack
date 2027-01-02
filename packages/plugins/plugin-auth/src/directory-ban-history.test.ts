// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** ADR-0166 D8 rule 10: what each write of the ban state leaves for the directory door. */

import { describe, expect, it } from 'vitest';
import { banHistoryPatch } from './directory-ban-history.js';

const NOW = new Date('2027-01-04T08:00:00Z');
const PAST = new Date('2027-01-03T08:00:00Z');
const FUTURE = new Date('2027-01-05T08:00:00Z');
const LIFT = { banned: false, ban_reason: null, ban_expires: null, ban_cause: null };
const byHand = (expires: Date | null) => ({ banned: true, ban_reason: 'x', ban_expires: expires, ban_cause: null });
const SYNCS = { banned: true, ban_reason: null, ban_expires: null, ban_cause: 'directory_sync_disabled' };
const SCIMS = { banned: true, ban_reason: null, ban_expires: null, ban_cause: 'scim_deactivated' };

describe('banHistoryPatch', () => {
  it('a write that touches no ban column, and one that changes nothing, leave nothing', () => {
    expect(banHistoryPatch({ banned: false }, { name: 'x' }, undefined, NOW)).toBeUndefined();
    expect(banHistoryPatch({ banned: false }, LIFT, 'administrator', NOW)).toBeUndefined();
  });

  it('a ban that is not the sync\'s records its end and clears every earlier mark, over the sync\'s own too', () => {
    const cleared = { ban_lifted_at: null, directory_disable_lifted_at: null };
    expect(banHistoryPatch({ banned: false }, byHand(null), undefined, NOW)).toEqual({ ban_ended_at: null, ...cleared });
    expect(banHistoryPatch({ banned: false }, byHand(FUTURE), undefined, NOW)).toEqual({ ban_ended_at: FUTURE, ...cleared });
    expect(banHistoryPatch(SYNCS, byHand(FUTURE), undefined, NOW)).toEqual({ ban_ended_at: FUTURE, ...cleared });
    expect(banHistoryPatch({ banned: false }, SCIMS, 'identity-provider', NOW)).toEqual({ ban_ended_at: null, ...cleared });
  });

  it('the sync\'s own records nothing, and keeps the end of one that ran out under it', () => {
    expect(banHistoryPatch({ banned: false }, SYNCS, undefined, NOW)).toBeUndefined();
    expect(banHistoryPatch(byHand(PAST), SYNCS, undefined, NOW)).toEqual({ ban_ended_at: PAST });
  });

  it('a lift of a ban in force is by hand, but for the identity provider\'s', () => {
    for (const stored of [byHand(null), byHand(FUTURE), SCIMS]) {
      expect(banHistoryPatch(stored, LIFT, undefined, NOW)).toEqual({ ban_ended_at: NOW, ban_lifted_at: NOW });
      expect(banHistoryPatch(stored, LIFT, 'administrator', NOW)).toEqual({ ban_ended_at: NOW, ban_lifted_at: NOW });
      expect(banHistoryPatch(stored, LIFT, 'identity-provider', NOW)).toEqual({ ban_ended_at: NOW });
    }
  });

  it('clearing one that ran out is by hand only at an administrator\'s door', () => {
    expect(banHistoryPatch(byHand(PAST), LIFT, undefined, NOW)).toEqual({ ban_ended_at: PAST });
    expect(banHistoryPatch(byHand(PAST), LIFT, 'administrator', NOW)).toEqual({ ban_ended_at: PAST, ban_lifted_at: NOW });
  });

  it('a lift of the sync\'s own leaves its own mark, and the door\'s restore none', () => {
    expect(banHistoryPatch(SYNCS, LIFT, 'administrator', NOW)).toEqual({ directory_disable_lifted_at: NOW });
    expect(banHistoryPatch(SYNCS, LIFT, 'directory-restore', NOW)).toBeUndefined();
  });
});
