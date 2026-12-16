// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { WellKnownCapabilitiesSchema, WELL_KNOWN_CAPABILITY_KEYS as SERVED } from './discovery.zod';
import { WELL_KNOWN_CAPABILITY_KEYS } from './well-known-capability-keys';

describe('WELL_KNOWN_CAPABILITY_KEYS — the zod-free key list of WellKnownCapabilitiesSchema (#40029)', () => {
  it('is Object.keys(WellKnownCapabilitiesSchema.shape), in order', () => {
    expect([...WELL_KNOWN_CAPABILITY_KEYS]).toStrictEqual(Object.keys(WellKnownCapabilitiesSchema.shape));
  });

  it('is the very object discovery.zod.ts serves, frozen', () => {
    expect(SERVED).toBe(WELL_KNOWN_CAPABILITY_KEYS);
    expect(Object.isFrozen(WELL_KNOWN_CAPABILITY_KEYS)).toBe(true);
  });
});
