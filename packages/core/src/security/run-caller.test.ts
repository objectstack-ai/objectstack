// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The run-caller mark (`run-caller.ts`): the caller a flow run's data context
 * names wherever the run's own user is not its caller — a user id, the guest
 * with the guest's organization facts, or none.
 */

import { describe, it, expect } from 'vitest';
import { RUN_CALLER, isRunCallerGuest, markRunCaller, runCallerGuest, runCallerOf } from './run-caller.js';

describe('the run-caller mark', () => {
  it('names a user, none, or no mark at all', () => {
    expect(runCallerOf(markRunCaller({ userId: 'u_decider' }, 'u_alice'))).toBe('u_alice');
    expect(runCallerOf(markRunCaller({ userId: 'u_decider' }, null))).toBeNull();
    expect(runCallerOf({ userId: 'u_decider' })).toBeUndefined();
  });

  it('names the guest with the guest’s organization facts, as a fresh frozen value', () => {
    const facts = { tenantId: 'org_a', accessible_org_ids: ['org_a'] };
    const caller = runCallerOf(markRunCaller({ userId: 'u_decider' }, runCallerGuest(facts)));
    expect(caller).toEqual({ guest: true, tenantId: 'org_a', accessible_org_ids: ['org_a'] });
    expect(isRunCallerGuest(caller)).toBe(true);
    expect(Object.isFrozen(caller)).toBe(true);
    facts.accessible_org_ids.push('org_b');
    expect(isRunCallerGuest(caller) && caller.accessible_org_ids).toEqual(['org_a']);
  });

  it('keeps only well-formed organization facts on the guest', () => {
    expect(runCallerGuest({ tenantId: '', accessible_org_ids: ['org_a', 7] })).toEqual({ guest: true });
    expect(runCallerGuest()).toEqual({ guest: true });
  });

  it('reads only an explicit null under the key as no caller', () => {
    expect(runCallerOf({ [RUN_CALLER]: null })).toBeNull();
  });

  it('reads any other value under the key as the guest with no organization facts: an unreadable mark fails closed', () => {
    for (const malformed of [{ guest: 'yes' }, '', undefined, 0, false, ['u_alice'], { userId: 'u_alice' }]) {
      const caller = runCallerOf({ [RUN_CALLER]: malformed });
      expect(caller, JSON.stringify(malformed)).toEqual({ guest: true });
      expect(isRunCallerGuest(caller)).toBe(true);
    }
  });
});
