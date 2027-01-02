// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** ADR-0166 D8 rule 12: what counts as another source that creates people. */

import { describe, expect, it } from 'vitest';
import { creatingSources, type CreatingSourceConfig } from './directory-creating-sources.js';

const config = (over: Partial<CreatingSourceConfig> = {}): CreatingSourceConfig => ({
  oidcProviders: [],
  audience: { posture: 'invite_only' } as never,
  scimWired: false,
  ssoEnabled: false,
  ssoDomainVerification: false,
  ...over,
});
const reader = (rows: Record<string, Array<Record<string, unknown>>>) => ({ find: async (object: string) => rows[object] ?? [] });
const labels = async (rows: Record<string, Array<Record<string, unknown>>>, over: Partial<CreatingSourceConfig>) =>
  (await creatingSources(reader(rows), config(over))).map((s) => `${s.kind}:${s.label}`);

describe('creatingSources', () => {
  it('SCIM only while mounted and with a credential in force', async () => {
    const live = { sys_scim_connection_credential: [{ id: '1', active: true, expires_at: null }] };
    const dead = { sys_scim_connection_credential: [{ id: '1', active: false }, { id: '2', active: true, expires_at: '2020-01-01T00:00:00Z' }] };
    expect(await labels(live, { scimWired: true })).toEqual(['scim:SCIM']);
    expect(await labels(live, {})).toEqual([]);
    expect(await labels(dead, { scimWired: true })).toEqual([]);
  });

  it('a configured provider unless it declares disableSignUp: true', async () => {
    const oidcProviders = [{ providerId: 'a' }, { providerId: 'b', disableSignUp: true }, { providerId: 'c', disableSignUp: 'true' }];
    expect(await labels({}, { oidcProviders })).toEqual(['oidc:a', 'oidc:c']);
  });

  it('single sign-on by its just-in-time switch, or by the posture, once its domain may be used', async () => {
    const rows = {
      sys_sso_provider: [
        { id: '1', provider_id: 'jit', allow_jit: 1, domain_verified: false },
        { id: '2', provider_id: 'plain', allow_jit: 0, domain_verified: true },
      ],
    };
    expect(await labels(rows, {})).toEqual([]);
    expect(await labels(rows, { ssoEnabled: true })).toEqual(['sso:jit']);
    expect(await labels(rows, { ssoEnabled: true, ssoDomainVerification: true })).toEqual([]);
    expect(await labels(rows, { ssoEnabled: true, audience: { posture: 'open' } as never })).toEqual(['sso:jit', 'sso:plain']);
  });

  it('throws when a store it needs cannot be read', async () => {
    await expect(creatingSources({ find: async () => { throw new Error('down'); } }, config({ ssoEnabled: true }))).rejects.toThrow('down');
  });
});
