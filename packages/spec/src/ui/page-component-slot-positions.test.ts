// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { pageComponentSlotPositions } from './component.zod';
import { PAGE_COMPONENT_SLOT_POSITIONS } from './page-component-slot-positions';

describe('PAGE_COMPONENT_SLOT_POSITIONS — the zod-free twin of pageComponentSlotPositions() (#40029)', () => {
  it('equals the derivation from the ComponentPropsMap slot rows, entry by entry and in order', () => {
    // The derivation is the authority; a slot row added, removed or retired in
    // `component.zod.ts` reds this line until the twin says the same.
    expect(PAGE_COMPONENT_SLOT_POSITIONS).toStrictEqual(pageComponentSlotPositions());
  });

  it('is frozen, list and entries, like the derivation', () => {
    expect(Object.isFrozen(PAGE_COMPONENT_SLOT_POSITIONS)).toBe(true);
    for (const position of PAGE_COMPONENT_SLOT_POSITIONS) expect(Object.isFrozen(position)).toBe(true);
  });
});
