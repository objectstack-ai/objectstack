// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `serve` and the core public-origin resolver read the deployment's address
 * from the same variables, in the same order.
 *
 * `serve` hands `resolveAuthBaseUrl`'s value to `AuthPlugin` as its `baseUrl`,
 * which the plugin registers as the deployment's public origin; the resolver
 * (`resolveEnvPublicOrigin`, `@objectstack/core`) reads the variables itself
 * where nothing registered. If the two chains drifted — a variable added,
 * renamed or reordered in one — a served kernel and a host that leaves auth
 * unconfigured would name different addresses for the same environment. Every row drives both over the same
 * environment; the e-mail template's `{{baseUrl}}` and the Slack DM read the
 * resolver, so this is the one parity left to pin.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { normalizePublicOrigin, resolveEnvPublicOrigin } from '@objectstack/core';
import { resolveAuthBaseUrl } from './serve.js';
// `serve.ts` loads these inside function bodies; paid here, at collection, not inside a clocked case.
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/spec/migrations';

const TOUCHED = ['OS_AUTH_URL', 'BETTER_AUTH_URL', 'OS_BASE_URL', 'OS_PORT', 'PORT'] as const;
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(TOUCHED.map((k) => [k, process.env[k]]));
  for (const k of TOUCHED) delete process.env[k];
});

afterEach(() => {
  for (const k of TOUCHED) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const ROWS: Array<[string, Partial<Record<(typeof TOUCHED)[number], string>>, string | undefined]> = [
  ['OS_BASE_URL alone', { OS_BASE_URL: 'https://base.example.com/app/', OS_PORT: '4100' }, 'https://base.example.com/app'],
  ['legacy BETTER_AUTH_URL over OS_BASE_URL',
    { BETTER_AUTH_URL: 'https://legacy.example.com', OS_BASE_URL: 'https://base.example.com' }, 'https://legacy.example.com'],
  ['OS_AUTH_URL over everything',
    { OS_AUTH_URL: 'https://auth.example.com/', BETTER_AUTH_URL: 'https://legacy.example.com', OS_BASE_URL: 'https://base.example.com' },
    'https://auth.example.com'],
  ['a set-but-empty OS_AUTH_URL is the answer in both, and names no origin',
    { OS_AUTH_URL: '', OS_BASE_URL: 'https://base.example.com' }, undefined],
];

describe('serve resolveAuthBaseUrl ↔ core resolveEnvPublicOrigin — one deployment address', () => {
  it.each(ROWS)('%s', (_name, env, expected) => {
    Object.assign(process.env, env);
    const served = resolveAuthBaseUrl(process.env.OS_PORT ?? '3000');
    const resolved = resolveEnvPublicOrigin(process.env);
    expect(normalizePublicOrigin(served.value)).toBe(expected);
    expect(resolved.origin).toBe(expected);
    // The same variable answered both.
    expect(expected === undefined ? 'OS_AUTH_URL' : resolved.source).toBe(served.source);
  });

  it('nothing set: serve falls back to its own listener, which the resolver never names', () => {
    expect(resolveAuthBaseUrl('4100')).toMatchObject({ source: null, value: 'http://localhost:4100' });
    expect(resolveEnvPublicOrigin(process.env)).toMatchObject({ origin: undefined, source: 'none' });
  });
});
