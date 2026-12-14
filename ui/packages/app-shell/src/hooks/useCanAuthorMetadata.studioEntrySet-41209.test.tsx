// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack-ai/objectstack#41209 — inside Studio, `useCanAuthorMetadata`
 * answers from the set Studio's entry gate LOADED.
 *
 * The console draws `/studio/*` outside the session's permission provider on
 * purpose, so there the session's answer is unknown and fails open. The entry
 * gate's set (`StudioEntryPermissionsProvider`) is the loaded answer in that
 * place: a set without `manage_metadata` answers `false`, so every Studio
 * write gated on the hook (the package ⋯ menu and Export, rollbacks, New
 * similar) is withheld from a `studio.access`-only reader.
 *
 * Outside Studio no entry set is provided and the fail-open doctrine for an
 * unknown answer stands unchanged (the CONTROL cases).
 */

import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { StudioEntryPermissionsProvider } from '../views/studio-design/studioEntryPermissions';
import { useCanAuthorMetadata, useCanReadAuthoringTrail, useCanReadPendingDrafts } from './useCanAuthorMetadata';

/** `/me/permissions` for a persona; `undefined` = a backend that reports none. */
function mePermissions(systemPermissions: string[] | undefined): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'u1',
    tenantId: 'org_1',
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: [],
    ...(systemPermissions ? { systemPermissions } : {}),
    objects: {},
    fields: {},
  };
}

const READER = ['studio.access'] as const;
const AUTHOR = ['studio.access', 'manage_metadata'] as const;

/** Studio as the console mounts it: the entry gate's set, and no session provider. */
function inStudio(entrySet: readonly string[]) {
  return ({ children }: { children: React.ReactNode }) => (
    <StudioEntryPermissionsProvider value={entrySet}>{children}</StudioEntryPermissionsProvider>
  );
}

afterEach(cleanup);

describe('useCanAuthorMetadata inside Studio reads the entry gate’s loaded set (objectstack#41209)', () => {
  it('a studio.access-only reader, with no session provider mounted, cannot author', () => {
    const { result } = renderHook(() => useCanAuthorMetadata(), { wrapper: inStudio(READER) });
    expect(result.current).toBe(false);
  });

  it('a manage_metadata holder can author', () => {
    const { result } = renderHook(() => useCanAuthorMetadata(), { wrapper: inStudio(AUTHOR) });
    expect(result.current).toBe(true);
  });

  it('a session answer without manage_metadata still withholds, whatever the entry set lists', () => {
    const { result } = renderHook(() => useCanAuthorMetadata(), {
      wrapper: ({ children }) => (
        <MePermissionsProvider initialPermissions={mePermissions(['studio.access'])}>
          <StudioEntryPermissionsProvider value={AUTHOR}>{children}</StudioEntryPermissionsProvider>
        </MePermissionsProvider>
      ),
    });
    expect(result.current).toBe(false);
  });

  // The read-side gates admit `studio.access`, so a reader keeps History,
  // Audit and the drafts ledger: nothing on the read side is withdrawn.
  it('CONTROL: the reader keeps the authoring trail and the pending-drafts ledger', () => {
    const { result } = renderHook(() => [useCanReadAuthoringTrail(), useCanReadPendingDrafts()], {
      wrapper: inStudio(READER),
    });
    expect(result.current).toEqual([true, true]);
  });
});

describe('CONTROL — outside Studio the session’s answer stands alone (fail-open doctrine unchanged)', () => {
  it('no provider at all: unknown fails open', () => {
    const { result } = renderHook(() => useCanAuthorMetadata());
    expect(result.current).toBe(true);
  });

  it('a session provider whose backend never reported systemPermissions: fails open', () => {
    const { result } = renderHook(() => useCanAuthorMetadata(), {
      wrapper: ({ children }) => (
        <MePermissionsProvider initialPermissions={mePermissions(undefined)}>{children}</MePermissionsProvider>
      ),
    });
    expect(result.current).toBe(true);
  });

  it('a reported session set without manage_metadata: gates closed', () => {
    const { result } = renderHook(() => useCanAuthorMetadata(), {
      wrapper: ({ children }) => (
        <MePermissionsProvider initialPermissions={mePermissions(['setup.access'])}>{children}</MePermissionsProvider>
      ),
    });
    expect(result.current).toBe(false);
  });
});
