/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39255 — the served auth config can be read again in the same
 * signed-in stretch.
 *
 * ## What was broken
 *
 * The client caches `GET /config` for the whole signed-in stretch and the
 * console reads it once per mount, keyed on `getAuthConfig`'s identity. So
 * after an administrator set up mail, the invite dialogs kept the "no email
 * will go out" notice (`features.emailDelivery` not true) until a reload.
 *
 * ## What is driven here
 *
 * The real client over a stubbed fetch whose `/config` answers
 * `emailDelivery: false` first and `true` afterwards, and the real provider
 * with a reader shaped like the console's `features` effect (keyed on
 * `getAuthConfig`, never remounted).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import React, { useEffect, useState } from 'react';
import { AuthProvider } from '../AuthProvider';
import { createAuthClient } from '../createAuthClient';
import { useAuth } from '../useAuth';
import type { AuthContextValue } from '../AuthContext';

afterEach(cleanup);

/** `/config` answers mail off until `mailOn()` is called; every request is counted. */
function serverWithMail() {
  let delivered = false;
  const configReads = { count: 0 };
  const fetchFn = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/config')) {
      configReads.count += 1;
      return new Response(JSON.stringify({ data: { features: { emailDelivery: delivered } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/get-session')) {
      return new Response(
        JSON.stringify({
          user: { id: 'u1', name: 'Admin', email: 'admin@example.com' },
          session: { token: 'tok', id: 's1', userId: 'u1', expiresAt: '2999-01-01' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
  });
  const client = createAuthClient({ baseURL: 'http://localhost/api/v1/auth', fetchFn });
  return { client, configReads, mailOn: () => { delivered = true; } };
}

describe('client.refreshConfig (objectstack#39255)', () => {
  it('control: getConfig keeps the first answer for the signed-in stretch', async () => {
    const { client, configReads, mailOn } = serverWithMail();
    expect((await client.getConfig()).features?.emailDelivery).toBe(false);
    mailOn();
    expect((await client.getConfig()).features?.emailDelivery).toBe(false);
    expect(configReads.count).toBe(1);
  });

  it('drops the cached answer, reads once more, and later getConfig calls share it', async () => {
    const { client, configReads, mailOn } = serverWithMail();
    await client.getConfig();
    mailOn();
    expect((await client.refreshConfig!()).features?.emailDelivery).toBe(true);
    expect((await client.getConfig()).features?.emailDelivery).toBe(true);
    expect(configReads.count).toBe(2);
  });
});

/** Reads `features` the way the console's AppContent does: once per `getAuthConfig` identity. */
function FeaturesReader({ onAuth }: { onAuth: (auth: AuthContextValue) => void }) {
  const auth = useAuth();
  onAuth(auth);
  const { getAuthConfig } = auth;
  const [emailDelivery, setEmailDelivery] = useState<string>('pending');
  useEffect(() => {
    let cancelled = false;
    getAuthConfig().then((cfg) => {
      if (!cancelled) setEmailDelivery(String(cfg?.features?.emailDelivery));
    });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);
  return <output data-testid="email-delivery">{emailDelivery}</output>;
}

describe('AuthProvider refreshAuthConfig (objectstack#39255)', () => {
  it('a reader keyed on getAuthConfig sees the new answer without a remount', async () => {
    const { client, configReads, mailOn } = serverWithMail();
    let auth: AuthContextValue | undefined;
    render(
      <AuthProvider authUrl="/api/v1/auth" client={client}>
        <FeaturesReader onAuth={(a) => { auth = a; }} />
      </AuthProvider>,
    );
    expect((await screen.findByText('false')).dataset.testid).toBe('email-delivery');

    // Mail is set up on the server; without a refresh the reader keeps "false".
    mailOn();
    const before = configReads.count;

    await act(async () => {
      await auth!.refreshAuthConfig!();
    });

    expect(await screen.findByText('true')).toBeTruthy();
    // One new read: the reader's re-run shares the refresh's answer.
    expect(configReads.count).toBe(before + 1);
  });
});
