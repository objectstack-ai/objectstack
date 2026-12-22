// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import { LIST_VIEW_DECLARED_KEYS } from './list-view-declared-keys';
import { ListViewSchema } from './view.zod';

describe('LIST_VIEW_DECLARED_KEYS', () => {
  it('is what ListViewSchema declares, in its order: a key the schema gains or loses reds this until the list follows', () => {
    expect([...LIST_VIEW_DECLARED_KEYS]).toEqual(Object.keys(ListViewSchema.shape));
  });

  it('is frozen, and names each key once', () => {
    expect(Object.isFrozen(LIST_VIEW_DECLARED_KEYS)).toBe(true);
    expect(new Set(LIST_VIEW_DECLARED_KEYS).size).toBe(LIST_VIEW_DECLARED_KEYS.length);
  });
});
