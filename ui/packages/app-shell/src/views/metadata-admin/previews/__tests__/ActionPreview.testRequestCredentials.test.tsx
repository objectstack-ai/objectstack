// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An `api` action preview's test request carries the session credentials to
 * this server alone.
 *
 * The preview's "Send test request" button sends the request to the action's
 * author-written `target`, which may name any host. The request goes out the
 * way the click does in the running app: through `createAuthenticatedFetch`
 * with `sameOriginOnly`, so the stored bearer is attached when the target
 * resolves to this server, and a target on any other origin gets the bare
 * global fetch with no Authorization header.
 *
 * What is pinned:
 *   - a target on another origin carries no Authorization header;
 *   - a scheme-relative target on another host carries no Authorization header;
 *   - a relative `/api/` target, and an absolute one on the page's own origin,
 *     carry the stored bearer (the control: the test request still works for
 *     this server);
 *   - an absolute target on the configured server origin, which differs from
 *     the page origin, carries the stored bearer (the control that pins the
 *     call site's `trustedOrigin` wiring).
 *
 * The configured server origin is a build-time constant, so the module that
 * reads it is replaced with a fixed origin that is not the page's.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TokenStorage } from '@object-ui/auth';

import { ActionPreview } from '../ActionPreview';

const SERVER_ORIGIN = 'https://api.configured-server.example';

vi.mock('../../../../console/configuredServerOrigin', () => ({
  CONFIGURED_SERVER_ORIGIN: 'https://api.configured-server.example',
}));

const TOKEN = 'preview-session-token';

let calls: Array<{ url: string; init?: RequestInit }>;

beforeEach(() => {
  calls = [];
  TokenStorage.set(TOKEN);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, init });
      return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  TokenStorage.clear();
});

/** The Authorization header the one request carried, read from either header shape. */
function authorizationSent(): string | null {
  expect(calls).toHaveLength(1);
  return new Headers(calls[0].init?.headers).get('Authorization');
}

async function sendTestRequest(target: string) {
  render(<ActionPreview type="action" name="ping" draft={{ name: 'ping', label: 'Ping', type: 'api', method: 'POST', target }} />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Send test request/ }));
  });
  await screen.findByText(/HTTP 200/);
}

describe('an api action preview test request carries credentials to this server alone', () => {
  it('a target on another origin carries no Authorization header', async () => {
    await sendTestRequest('https://third-party.example.com/api/v1/hook');
    expect(calls[0]?.url).toBe('https://third-party.example.com/api/v1/hook');
    expect(authorizationSent()).toBeNull();
  });

  it('a scheme-relative target on another host carries no Authorization header', async () => {
    await sendTestRequest('//other-host.example.net/api/v1/hook');
    expect(calls[0]?.url).toBe('//other-host.example.net/api/v1/hook');
    expect(authorizationSent()).toBeNull();
  });

  it('CONTROL: an absolute target on the configured server origin carries the stored bearer', async () => {
    expect(SERVER_ORIGIN).not.toBe(window.location.origin);
    const target = `${SERVER_ORIGIN}/api/v1/ping`;
    await sendTestRequest(target);
    expect(calls[0]?.url).toBe(target);
    expect(authorizationSent()).toBe(`Bearer ${TOKEN}`);
  });

  it('CONTROL: a relative target on this server carries the stored bearer', async () => {
    await sendTestRequest('/api/v1/ping');
    expect(authorizationSent()).toBe(`Bearer ${TOKEN}`);
  });

  it('CONTROL: an absolute target on the page origin carries the stored bearer', async () => {
    const target = `${window.location.origin}/api/v1/ping`;
    await sendTestRequest(target);
    expect(calls[0]?.url).toBe(target);
    expect(authorizationSent()).toBe(`Bearer ${TOKEN}`);
  });
});
