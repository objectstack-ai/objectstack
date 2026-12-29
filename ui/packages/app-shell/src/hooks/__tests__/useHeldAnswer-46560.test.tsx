// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `useHeldAnswer` (objectstack#46560): what one person was last served in one
 * organization, from one data source, is handed back to nobody else.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

let adapter: object | null = null;
let auth: { user: { id: string } | null; activeOrganization: { id: string } | null };
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => adapter }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => auth,
}));

import { useHeldAnswer } from '../useHeldAnswer';

const read = () => renderHook(() => useHeldAnswer<string>('tasks')).result.current;

beforeEach(() => {
  adapter = {};
  auth = { user: { id: 'u1' }, activeOrganization: { id: 'o1' } };
  read().set('for u1 in o1');
});

describe('useHeldAnswer', () => {
  it('answers the same person, organization and data source', () => {
    expect(read().get()).toBe('for u1 in o1');
  });

  it.each([
    ['another person', () => (auth = { ...auth, user: { id: 'u2' } })],
    ['another organization', () => (auth = { ...auth, activeOrganization: { id: 'o2' } })],
    ['nobody signed in', () => (auth = { user: null, activeOrganization: null })],
    ['another data source', () => (adapter = {})],
    ['no data source', () => (adapter = null)],
  ])('answers nothing to %s', (_who, change) => {
    change();
    expect(read().get()).toBeUndefined();
  });

  it('forgets one person\'s answers once another person\'s are kept', () => {
    auth = { ...auth, user: { id: 'u2' } };
    read().set('for u2');
    auth = { ...auth, user: { id: 'u1' } };
    expect(read().get()).toBeUndefined();
  });
});
