/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40179 — `FilterScopeProvider`'s `resolving` flag reaches the
 * scope as `sessionResolving: true`, and only when set. Omitted or `false`, the
 * scope is exactly the two session members it always was, so a host that never
 * says it keeps today's behaviour. Resolution itself ignores the flag.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import { FilterScopeProvider, useFilterScope } from '../useFilterScope';
import { useResolvedFilter } from '../useResolvedFilter';

afterEach(() => cleanup());

function scopeWith(resolving: boolean | undefined) {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <FilterScopeProvider currentUserId="u-1" currentOrgId={null} {...(resolving === undefined ? {} : { resolving })}>
      {children}
    </FilterScopeProvider>
  );
  return renderHook(() => useFilterScope(), { wrapper }).result.current;
}

describe('FilterScopeProvider `resolving` (objectstack#40179)', () => {
  it('omitted → the scope carries no `sessionResolving`, as before', () => {
    expect(scopeWith(undefined)).toEqual({ currentUserId: 'u-1', currentOrgId: null });
  });

  it('false → the same settled scope', () => {
    expect(scopeWith(false)).toEqual({ currentUserId: 'u-1', currentOrgId: null });
  });

  it('true → `sessionResolving: true` beside the session members', () => {
    expect(scopeWith(true)).toEqual({ currentUserId: 'u-1', currentOrgId: null, sessionResolving: true });
  });

  it('the flag changes nothing about resolution: an unknown org id is left as written', () => {
    const filter = [{ field: 'id', operator: 'equals', value: '{current_org_id}' }];
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <FilterScopeProvider currentUserId="u-1" currentOrgId={null} resolving>
        {children}
      </FilterScopeProvider>
    );
    const { result } = renderHook(() => useResolvedFilter(filter, { ...useFilterScope(), onUnresolved: null }), { wrapper });
    expect(result.current).toEqual(filter);
  });
});
