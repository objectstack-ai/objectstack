/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46121, objectstack#46319 — `fileDownloadsRestricted` and
 * `watermarkedCopiesOffered` are the server's word, and absent without it.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MePermissionsProvider } from '../MePermissionsProvider';
import { usePermissions } from '../usePermissions';

function Probe() {
  const { fileDownloadsRestricted, watermarkedCopiesOffered, isLoaded } = usePermissions();
  return <span data-testid="said">{`${isLoaded} ${fileDownloadsRestricted} ${watermarkedCopiesOffered}`}</span>;
}
afterEach(() => vi.restoreAllMocks());

describe('MePermissionsProvider — fileDownloadsRestricted (objectstack#46121)', () => {
  it.each([
    [{ fileDownloadsRestricted: true }, 'true true undefined'],
    [{ watermarkedCopiesOffered: true }, 'true undefined true'],
    [{}, 'true undefined undefined'],
  ])('answer %j reads %s', async (extra, said) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({
        authenticated: true, userId: 'u1', tenantId: 't1', positions: [], hasAnyQueue: false,
        objectsUsingQueues: [], permissionSets: [], objects: {}, fields: {}, ...extra,
      })),
    );
    render(<MePermissionsProvider endpoint="/x"><Probe /></MePermissionsProvider>);
    await waitFor(() => expect(screen.getByTestId('said').textContent).toBe(said));
  });

  it('with no provider nothing is restricted', () => {
    render(<Probe />);
    expect(screen.getByTestId('said').textContent).toContain('undefined undefined');
  });
});
