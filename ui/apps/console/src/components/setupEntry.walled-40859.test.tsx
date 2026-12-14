// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40859 — `/setup` opens no first-run wizard under a walled tenancy
 * posture (ruling 7618467217 on #39047, item 12), and decides nothing before the
 * posture is read, so the wizard never flashes on a walled boot.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { BootstrapStatus } from '@object-ui/app-shell';

let posture: string | undefined;
let configRead: 'answer' | 'fail' | 'none' = 'answer';
let status: BootstrapStatus = 'fresh';

const getAuthConfig = vi.fn(async () => {
  if (configRead === 'fail') throw new Error('config unavailable');
  return { features: posture === undefined ? {} : { tenancyPosture: posture } };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    isAuthenticated: false,
    isLoading: false,
    ...(configRead === 'none' ? {} : { getAuthConfig }),
  }),
}));

// The real surface is inherited (check:vi-mock-inherit); only the owner probe
// is stubbed, and `postureHasOrgWall` stays the real rule under test.
vi.mock('@object-ui/app-shell', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useBootstrapStatus: () => status,
}));

import { decideSetupEntry, useSetupEntryMode } from './setupEntry';

const SIGNED_OUT = { isAuthenticated: false, isLoading: false };

describe('decideSetupEntry — the walled gate (objectstack#40859)', () => {
  it('a fresh deployment under a walled posture is the settings link, not the wizard', () => {
    expect(decideSetupEntry('fresh', SIGNED_OUT, 'closed')).toBe('settings');
  });

  it('a fresh deployment decides nothing until the posture is read', () => {
    expect(decideSetupEntry('fresh', SIGNED_OUT, 'pending')).toBe('pending');
  });

  it('CONTROL: a fresh deployment under single opens the wizard, as before', () => {
    expect(decideSetupEntry('fresh', SIGNED_OUT, 'open')).toBe('first-run');
    expect(decideSetupEntry('fresh', SIGNED_OUT)).toBe('first-run');
  });

  it('CONTROL: a deployment with an owner is the settings link whatever the posture', () => {
    expect(decideSetupEntry('bootstrapped', SIGNED_OUT, 'open')).toBe('settings');
    expect(decideSetupEntry('bootstrapped', SIGNED_OUT, 'closed')).toBe('settings');
  });
});

describe('useSetupEntryMode reads the posture from the public auth config (objectstack#40859)', () => {
  beforeEach(() => {
    configRead = 'answer';
    status = 'fresh';
    getAuthConfig.mockClear();
  });

  it.each([['group'], ['isolated']])('under %s, a fresh /setup settles on the settings link', async (p) => {
    posture = p;
    const { result } = renderHook(() => useSetupEntryMode());
    expect(result.current).toBe('pending');
    await waitFor(() => expect(result.current).toBe('settings'));
    expect(getAuthConfig).toHaveBeenCalled();
  });

  it.each([['single'], [undefined]])('under %s, a fresh /setup opens the wizard', async (p) => {
    posture = p;
    const { result } = renderHook(() => useSetupEntryMode());
    await waitFor(() => expect(result.current).toBe('first-run'));
  });

  it('a config read that fails keeps the wizard, as /setup did before the gate', async () => {
    configRead = 'fail';
    const { result } = renderHook(() => useSetupEntryMode());
    await waitFor(() => expect(result.current).toBe('first-run'));
  });

  it('a provider with no getAuthConfig decides at once and keeps the wizard, reading nothing', () => {
    configRead = 'none';
    posture = 'group';
    const { result } = renderHook(() => useSetupEntryMode());
    expect(result.current).toBe('first-run');
    expect(getAuthConfig).not.toHaveBeenCalled();
  });
});
